// Database Charts' feature journeys on the development installation: a viewer opens a page holding
// the macro and sees the chart of the kept fixture database as they can read it. Expected values
// are counted from fixtures/entries.csv, the file the database was imported from; group order is
// the field's option order as Confluence lists it to the administrator.
import { test, expect } from './support/fixture.mjs';
import { csvRows, databases, fixtureRows } from './support/charts.mjs';
import { openChart } from './support/app.mjs';
import { confluenceTarget } from '@srcplugins/atlassian-forge-test-framework/confluence';

const unavailable =
  "This database isn't available to you. It may be restricted, archived or deleted.";
const rows = fixtureRows();
const format = (n) => new Intl.NumberFormat('en-US', { maximumFractionDigits: 2 }).format(n);
/**
 * [label, value] per option in `order`, counting (or summing `sum` over) the rows that match.
 * @param {string[]} order
 * @param {string} by
 * @param {{ sum?: string, where?: (row: Record<string, string>) => boolean }} [options]
 */
function expected(order, by, { sum, where = () => true } = {}) {
  return order.map((label) => {
    const matching = rows.filter((r) => r[by] === label && where(r));
    const value = sum ? matching.reduce((n, r) => n + Number(r[sum]), 0) : matching.length;
    return [label, format(value)];
  });
}

test.describe.configure({ mode: 'serial' });

test('DC-01: a count by a select field reads all 300 entries over two pages, in option order', async ({
  page,
  charts,
}) => {
  const id = await charts.database(databases.shared);
  const fields = await charts.fields(id);
  const host = await charts.host('count by status', {
    database: id,
    groupBy: fields.Status.id,
    measure: 'count',
    display: 'table',
    title: '',
    filters: [],
  });
  const view = await openChart(page, charts.space.key, host.id);
  expect(view.error).toBeNull();
  expect(view.heading).toBe(databases.shared);
  expect(view.rows).toEqual([...expected(fields.Status.order, 'Status'), ['All entries', '300']]);
  // Every status has 75 entries in the fixture (the spec's acceptance scenario).
  expect(new Set(view.rows.slice(0, -1).map((r) => r[1]))).toEqual(new Set(['75']));
  expect(view.totals).toBe('300 entries');
  expect(view.note).toBeNull();
});

test('DC-02: the member sees a filtered sum read as them: Points by team, billable entries only', async ({
  pages,
  charts,
}) => {
  const id = await charts.database(databases.shared);
  const fields = await charts.fields(id);
  const host = await charts.host('billable points by team', {
    database: id,
    groupBy: fields.Team.id,
    measure: fields.Points.id,
    display: 'table',
    title: 'Billable points',
    filters: [{ field: fields.Billable.id, value: 'true' }],
  });
  const where = (r) => r.Billable === 'true';
  const billable = rows.filter(where);
  const total = billable.reduce((n, r) => n + Number(r.Points), 0);
  const view = await openChart(pages.member, charts.space.key, host.id);
  expect(view.error).toBeNull();
  expect(view.heading).toBe('Billable points');
  expect(view.rows).toEqual([
    ...expected(fields.Team.order, 'Team', { sum: 'Points', where }),
    ['All entries', format(total)],
  ]);
  expect(view.totals).toBe(`${billable.length} entries · Total ${format(total)}`);
});

test('DC-03: bar and pie charts draw the groups and write their values under the chart', async ({
  page,
  charts,
}) => {
  const id = await charts.database(databases.shared);
  const fields = await charts.fields(id);
  for (const display of ['bar', 'pie']) {
    const host = await charts.host(`${display} by team`, {
      database: id,
      groupBy: fields.Team.id,
      measure: 'count',
      display,
      title: '',
      filters: [{ field: fields.Status.id, value: fields.Status.options.Done }],
    });
    const done = rows.filter((r) => r.Status === 'Done').length;
    const view = await openChart(page, charts.space.key, host.id);
    expect(view.error, display).toBeNull();
    expect(view.svg, display).toBeGreaterThan(0);
    expect(view.chartText, display).toContain('Entries by Team');
    expect(view.totals, display).toBe(`${done} entries`);
    const teams = expected(fields.Team.order, 'Team', { where: (r) => r.Status === 'Done' });
    // The drawing itself holds every team's mark with its value (a bar is named ", x: Beta, y: 25"
    // and a slice "Beta, 25"): it is a chart of these groups, not an empty frame.
    for (const [label, value] of teams)
      expect(view.drawn, `${display} ${label}`).toContain(
        display === 'bar' ? `x: ${label}, y: ${value}` : `${label}, ${value}`,
      );
    // The values are written under the chart too, as the chart draws them: in the field's order.
    expect(view.values, display).toBe(
      teams.map(([label, value]) => `${label}: ${value}`).join(' · '),
    );
    expect(view.rows, display).toEqual([]);
  }
});

test('DC-04: a database only the administrator can read: the administrator sees the chart, the member on the same page sees nothing of it', async ({
  page,
  pages,
  charts,
}) => {
  const id = await charts.database(databases.restricted);
  const fields = await charts.fields(id);
  const host = await charts.host('restricted database', {
    database: id,
    groupBy: fields.Status.id,
    measure: 'count',
    display: 'table',
    title: '',
    filters: [],
  });
  const locked = csvRows('restricted.csv');
  // The positive control: the same page, read as the one person the database is open to.
  const admin = await openChart(page, charts.space.key, host.id);
  expect(admin.error).toBeNull();
  expect(admin.heading).toBe(databases.restricted);
  // Status imported as a text field: groups are largest first.
  expect(admin.rows).toEqual([
    ['Open', String(locked.filter((r) => r.Status === 'Open').length)],
    ['Done', String(locked.filter((r) => r.Status === 'Done').length)],
    ['All entries', String(locked.length)],
  ]);
  const view = await openChart(pages.member, charts.space.key, host.id);
  expect(view.message).toBe(unavailable);
  expect(view.rows).toEqual([]);
  expect(await pages.member.getByText(databases.restricted).count()).toBe(0);
});

test('DC-05: a macro without settings asks the editor to choose a database', async ({
  page,
  charts,
}) => {
  const host = await charts.host('not configured');
  const view = await openChart(page, charts.space.key, host.id);
  expect(view.message).toBe('Edit the macro and choose a database.');
});

/**
 * Opens a page holding the macro in the editor and its settings dialog, until the saved database's
 * fields show; returns the Group by select. The toolbar can miss a click made while the editor is
 * still settling, so the macro is selected again until the dialog opens.
 */
async function openSettings(page, spaceKey, pageId) {
  await page.goto(`${confluenceTarget().site}/wiki/spaces/${spaceKey}/pages/edit-v2/${pageId}`, {
    waitUntil: 'domcontentloaded',
  });
  const chart = page.locator('[data-testid="database-chart"]').first();
  await expect(chart).toBeVisible({ timeout: 90_000 });
  const groupBy = page.getByRole('combobox', { name: 'Group by' });
  await expect(async () => {
    await chart.click();
    await page
      .getByRole('button', { name: /^edit$/i })
      .first()
      .click({ timeout: 10_000 });
    await expect(groupBy).toBeVisible({ timeout: 30_000 });
  }).toPass({ timeout: 150_000 });
  return groupBy;
}

/**
 * Replaces the text of one of the settings dialog's fields with the keyboard, as a person does, and
 * checks that the field holds every key and the focus. Typed once, with a 40 ms key delay on a page
 * slowed 30 times: when the fields had a `value`, the title and the link lost letters there in 12
 * of 12 tries each, and at 20 times in 0 and 1 of 36 (the search in 12 of 12).
 */
async function typeFast(page, input, text) {
  await input.click();
  await input.press('ControlOrMeta+a');
  await input.press('Backspace');
  await expect(input).toHaveValue('');
  const devtools = await page.context().newCDPSession(page);
  await devtools.send('Emulation.setCPUThrottlingRate', { rate: 30 });
  try {
    // On a slowed page a slower machine needs longer than one action's usual limit for every key.
    await input.pressSequentially(text, { delay: 40, timeout: 90_000 });
  } finally {
    await devtools.send('Emulation.setCPUThrottlingRate', { rate: 1 });
    await devtools.detach();
  }
  // Read once the last key's round trip has settled: right after typing, a late write isn't in yet.
  await page.waitForTimeout(500);
  expect(await input.inputValue(), 'the field holds every key typed').toBe(text);
  await expect(input).toBeFocused();
}

/** Saves the open settings dialog and publishes the page. */
async function saveAndPublish(page, groupBy) {
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(groupBy).toBeHidden({ timeout: 30_000 });
  await page.getByRole('button', { name: 'Update', exact: true }).click();
  await page.waitForURL((u) => !String(u).includes('/edit-v2/'), { timeout: 60_000 });
}

/** The macro's settings as Confluence stored them in the page. */
async function storedSettings(confluence, pageId) {
  const { status, body } = await confluence(
    `/wiki/api/v2/pages/${pageId}?body-format=atlas_doc_format`,
  );
  expect(status).toBe(200);
  const adf = JSON.parse(body.body.atlas_doc_format.value);
  return adf.content.find((node) => node.type === 'extension')?.attrs?.parameters?.guestParams;
}

test('DC-06: the editor changes the chart in the settings dialog, and the page shows the new chart', async ({
  page,
  charts,
  confluence,
}) => {
  const id = await charts.database(databases.shared);
  const fields = await charts.fields(id);
  const host = await charts.host('edited in the dialog', {
    database: id,
    groupBy: fields.Status.id,
    measure: 'count',
    display: 'table',
    title: 'Requests by status',
    filters: [],
  });
  const groupBy = await openSettings(page, charts.space.key, host.id);
  // The dialog loaded the saved database's fields as the editor and kept the saved choices.
  await expect(page.getByText(databases.shared).last()).toBeVisible();
  const link = page.locator('input[id$="database"]');
  const title = page.locator('input[id$="title"]');
  await expect(link).toHaveValue(id);
  await expect(title).toHaveValue('Requests by status');
  const control = (input) =>
    page.locator(`[id$="${input}"]`).locator('xpath=ancestor::*[contains(@class, "control")][1]');
  await expect(control('group-by')).toContainText('Status');
  await expect(control('measure')).toContainText('Count of entries');
  await groupBy.click();
  await page.getByRole('option', { name: 'Team', exact: true }).click();
  await page.getByRole('button', { name: 'Add filter' }).click();
  // The first free filter field is Status; choose the Billable field and Yes instead.
  await page.locator('[id$="filter-field-0"]').click();
  await page.getByRole('option', { name: 'Billable', exact: true }).click();
  await page.locator('[id$="filter-value-0"]').click();
  await page.getByRole('option', { name: 'Yes', exact: true }).click();
  // The same database by its link: with a digit of its ID lost, Save would be off.
  await typeFast(
    page,
    link,
    `${confluenceTarget().site}/wiki/spaces/${charts.space.key}/database/${id}`,
  );
  const typed = 'Billable requests by team';
  await typeFast(page, title, typed);
  await saveAndPublish(page, groupBy);

  // What Confluence stored: the dialog's settings, title and filters included, as they were shown.
  expect(await storedSettings(confluence, host.id)).toEqual({
    database: id,
    groupBy: fields.Team.id,
    measure: 'count',
    display: 'table',
    title: typed,
    filters: [{ field: fields.Billable.id, value: 'true' }],
  });

  const where = (r) => r.Billable === 'true';
  const view = await openChart(page, charts.space.key, host.id);
  expect(view.error).toBeNull();
  expect(view.heading).toBe(typed);
  expect(view.rows).toEqual([
    ...expected(fields.Team.order, 'Team', { where }),
    ['All entries', String(rows.filter(where).length)],
  ]);
});

/**
 * A page's meta.hasMore and its next link agree. The reader ends on hasMore false whatever the link
 * says and refuses true without a link, so a disagreement here is the early warning of a short count.
 */
function agree(body, where) {
  expect(typeof body.meta?.hasMore, where).toBe('boolean');
  expect(body.meta.hasMore, where).toBe(body._links?.next !== undefined);
}

test('DC-07: the experimental databases API still answers in the shapes the chart reads', async ({
  charts,
  confluence,
}) => {
  // Read directly as the administrator, not through the app, so a change in Confluence's answer
  // shows here as the shape that moved (spec, Verified APIs; owner's decision to accept the
  // experimental API with a shape check).
  const id = await charts.database(databases.shared);
  const base = `/wiki/api/v2/databases/${id}`;
  const database = await confluence(base);
  expect(database.status).toBe(200);
  expect(database.body).toMatchObject({ id, title: databases.shared });

  const fields = await confluence(`${base}/fields?limit=250`);
  expect(fields.status).toBe(200);
  const types = Object.fromEntries(fields.body.results.map((f) => [f.name, f.type]));
  expect(types).toEqual({
    Name: 'text',
    Status: 'select',
    Team: 'select',
    Points: 'number',
    Due: 'text',
    Billable: 'checkbox',
  });
  for (const f of fields.body.results) {
    expect(f.id, f.name).toMatch(/^[\w-]{1,64}$/);
    if (f.type === 'select')
      for (const o of f.settings.options) {
        expect(o.id, f.name).toMatch(/^[\w-]{1,64}$/);
        expect(typeof o.label, f.name).toBe('string');
      }
  }
  const byId = Object.fromEntries(fields.body.results.map((f) => [f.id, f]));

  const first = await confluence(`${base}/entries?limit=250`);
  expect(first.status).toBe(200);
  expect(first.body.results).toHaveLength(250);
  // The next page is a link back into the same collection, carrying a cursor.
  const next = new URL(first.body._links.next, 'https://example.invalid');
  expect(next.pathname).toBe(`${base}/entries`);
  expect(next.searchParams.get('cursor')).toBeTruthy();
  // A page's meta.hasMore and its next link agree, on the first page and the last (see agree), and
  // each entry ID comes once across both.
  expect(first.body.meta.hasMore).toBe(true);
  expect(fields.body.meta.hasMore).toBe(false);
  expect(fields.body._links.next).toBeUndefined();
  const last = await confluence(`${next.pathname}${next.search}`);
  expect(last.status).toBe(200);
  expect(last.body.results).toHaveLength(50);
  expect(last.body.meta.hasMore).toBe(false);
  expect(last.body._links.next).toBeUndefined();
  const ids = [...first.body.results, ...last.body.results].map((e) => e.id);
  expect(ids.every((e) => typeof e === 'string' && e.length > 0)).toBe(true);
  expect(new Set(ids).size).toBe(300);
  // A last page that is exactly full is where the two are likeliest to part: 300 entries in pages
  // of 150. Confluence may end with an empty page, as long as its meta and link still agree.
  const full = [];
  let path = `${base}/entries?limit=150`;
  for (let i = 0; path && i < 4; i++) {
    const read = await confluence(path);
    expect(read.status).toBe(200);
    agree(read.body, path);
    // Two full pages, then perhaps an empty one: Confluence must honour the limit asked for.
    expect(read.body.results.length, path).toBe(i < 2 ? 150 : 0);
    full.push(...read.body.results.map((e) => e.id));
    const link = read.body._links.next && new URL(read.body._links.next, 'https://example.invalid');
    path = link ? `${link.pathname}${link.search}` : null;
  }
  expect(path).toBeNull();
  expect(new Set(full).size).toBe(300);
  expect(full).toHaveLength(300);
  for (const entry of first.body.results)
    for (const [fieldId, cell] of Object.entries(entry.values)) {
      const field = byId[fieldId];
      expect(field, fieldId).toBeTruthy();
      expect(cell.type, field.name).toBe(field.type);
      if (field.type === 'text') expect(typeof cell.plain, field.name).toBe('string');
      if (field.type === 'select') {
        expect(Array.isArray(cell.value), field.name).toBe(true);
        for (const o of cell.value)
          expect(Object.keys(o).sort(), field.name).toEqual(['id', 'label']);
      }
      if (field.type === 'number')
        expect(cell.value, field.name).toMatch(/^-?\d+(\.\d+)?([eE][+-]?\d+)?$/);
      if (field.type === 'checkbox') expect(typeof cell.value, field.name).toBe('boolean');
    }

  // A filter is applied by Confluence: only matching entries come back.
  const status = fields.body.results.find((f) => f.name === 'Status');
  const done = status.settings.options.find((o) => o.label === 'Done');
  const query = new URLSearchParams({ limit: '250', [`filter[${status.id}]`]: `eq:${done.id}` });
  const filtered = await confluence(`${base}/entries?${query}`);
  expect(filtered.status).toBe(200);
  const doneRows = rows.filter((r) => r.Status === 'Done').length;
  expect(filtered.body.results).toHaveLength(doneRows);
  agree(filtered.body, 'filtered');
  // The same filter in one exactly full page.
  query.set('limit', String(doneRows));
  const exact = await confluence(`${base}/entries?${query}`);
  expect(exact.status).toBe(200);
  expect(exact.body.results).toHaveLength(doneRows);
  agree(exact.body, 'filtered, one full page');
  if (exact.body._links.next) {
    const link = new URL(exact.body._links.next, 'https://example.invalid');
    const after = await confluence(`${link.pathname}${link.search}`);
    expect(after.status).toBe(200);
    expect(after.body.results).toHaveLength(0);
    agree(after.body, 'filtered, after the full page');
    expect(after.body._links.next).toBeUndefined();
  }
  for (const entry of filtered.body.results)
    expect(entry.values[status.id].value.map((o) => o.id)).toEqual([done.id]);

  // Cells never set (the private database, as Confluence made it: 5 blank rows) are null, text
  // included. A database the viewer can't read is DC-04's, through the app.
  const blank = await charts.database(databases.private);
  const blankEntries = await confluence(`/wiki/api/v2/databases/${blank}/entries?limit=250`);
  expect(blankEntries.status).toBe(200);
  expect(blankEntries.body.results).toHaveLength(5);
  agree(blankEntries.body, 'private');
  for (const entry of blankEntries.body.results)
    expect(Object.values(entry.values).sort((a, b) => (a.type < b.type ? -1 : 1))).toEqual([
      { type: 'select', value: null },
      { type: 'text', plain: null, rich: null },
      { type: 'user', value: null },
    ]);

  // A date field, and unset cells: a date is YYYY-MM-DD; unset select, number and date cells are
  // null, and an unset checkbox reads false (measured 2026-12-12; the dates database).
  const dated = await charts.database(databases.dates);
  const datedFields = await confluence(`/wiki/api/v2/databases/${dated}/fields?limit=250`);
  expect(datedFields.status).toBe(200);
  const datedTypes = Object.fromEntries(datedFields.body.results.map((f) => [f.name, f.type]));
  expect(datedTypes).toEqual({
    Name: 'text',
    Team: 'select',
    Points: 'number',
    Billable: 'checkbox',
    Due: 'date',
  });
  const datedNames = Object.fromEntries(datedFields.body.results.map((f) => [f.id, f.name]));
  const datedEntries = await confluence(`/wiki/api/v2/databases/${dated}/entries?limit=250`);
  expect(datedEntries.status).toBe(200);
  const csv = csvRows('dates.csv');
  expect(datedEntries.body.results).toHaveLength(csv.length);
  for (const [i, entry] of datedEntries.body.results.entries()) {
    const cells = Object.fromEntries(
      Object.entries(entry.values).map(([fieldId, cell]) => [datedNames[fieldId], cell]),
    );
    const row = csv[i];
    expect(cells.Due, row.Name).toEqual({ type: 'date', value: row.Due || null });
    expect(cells.Points, row.Name).toEqual({ type: 'number', value: row.Points || null });
    expect(cells.Billable, row.Name).toEqual({ type: 'checkbox', value: row.Billable === 'true' });
    if (row.Team)
      expect(
        cells.Team.value.map((o) => o.label),
        row.Name,
      ).toEqual([row.Team]);
    else expect(cells.Team, row.Name).toEqual({ type: 'select', value: null });
  }
});

test('DC-08: a real date field groups by month in date order; unset cells are (empty), No, or add nothing', async ({
  page,
  charts,
}) => {
  const id = await charts.database(databases.dates);
  const fields = await charts.fields(id);
  const dated = csvRows('dates.csv');
  const months = [...new Set(dated.filter((r) => r.Due).map((r) => r.Due.slice(0, 7)))].sort();
  const byMonth = await charts.host('count by month', {
    database: id,
    groupBy: fields.Due.id,
    measure: 'count',
    display: 'table',
    title: '',
    filters: [],
  });
  const view = await openChart(page, charts.space.key, byMonth.id);
  expect(view.error).toBeNull();
  expect(view.rows).toEqual([
    ...months.map((m) => [m, String(dated.filter((r) => r.Due.startsWith(m)).length)]),
    ['(empty)', String(dated.filter((r) => !r.Due).length)],
    ['All entries', String(dated.length)],
  ]);

  // Billable is No takes in the unset checkboxes; an unset team is "(empty)", last; an unset
  // Points adds nothing.
  const unbilled = dated.filter((r) => r.Billable !== 'true');
  const points = (list) => list.reduce((n, r) => n + Number(r.Points || 0), 0);
  const byTeam = await charts.host('unbilled points by team', {
    database: id,
    groupBy: fields.Team.id,
    measure: fields.Points.id,
    display: 'table',
    title: '',
    filters: [{ field: fields.Billable.id, value: 'false' }],
  });
  const sums = await openChart(page, charts.space.key, byTeam.id);
  expect(sums.error).toBeNull();
  expect(sums.rows).toEqual([
    ...fields.Team.order.map((t) => [t, format(points(unbilled.filter((r) => r.Team === t)))]),
    ['(empty)', format(points(unbilled.filter((r) => !r.Team)))],
    ['All entries', format(points(unbilled))],
  ]);
  expect(sums.totals).toBe(`${unbilled.length} entries · Total ${format(points(unbilled))}`);
});

// The full suite's large database (forge-test.mjs sets DATABASE_CHARTS_LARGE there): 5,100 entries
// of two short fields, which Confluence measures at about 1.7 MB and refuses (413
// DATABASE_TOO_LARGE, "exceeding the 1 MB limit", measured 2026-12-20), so the chart's own
// 5,000-entry stop can't be reached through a real database. Not in features: its fixture costs
// minutes to import on a new site.
test("DC-09: a database past Confluence's 1 MB limit shows the too-large message, never a partial chart", async ({
  page,
  charts,
  confluence,
}) => {
  test.skip(!process.env.DATABASE_CHARTS_LARGE, 'The full suite reads the large database.');
  const id = await charts.database(databases.large);
  // Confluence's own answer, read as the administrator: the refusal the chart turns into a message.
  const entries = await confluence(`/wiki/api/v2/databases/${id}/entries?limit=250`);
  expect(entries.status).toBe(413);
  expect(entries.body.errors[0].code).toBe('DATABASE_TOO_LARGE');
  // Its fields are refused too, so the page holds settings saved by ID alone.
  const host = await charts.host('too large', {
    database: id,
    groupBy: 'status',
    measure: 'count',
    display: 'table',
    title: '',
    filters: [],
  });
  const view = await openChart(page, charts.space.key, host.id);
  expect(view.message).toBe('This database is too large for Confluence to return its entries.');
  expect(view.rows).toEqual([]);
  expect(view.note).toBeNull();
});

/**
 * Types into the dialog's database search and returns the databases it lists, by name, once the
 * list holds a database named `until`.
 */
async function search(page, text, until) {
  await typeFast(page, page.locator('[id$="database-search"]'), text);
  // The matches are radio buttons, each named by its label.
  const names = async () =>
    (
      await page
        .getByRole('radio')
        .evaluateAll((radios) => radios.map((r) => r.labels?.[0]?.innerText ?? ''))
    ).map((t) => t.replace(/\s+/g, ' ').trim());
  await expect
    .poll(async () => (await names()).some((n) => n.startsWith(until)), {
      timeout: 30_000,
    })
    .toBe(true);
  return names();
}

test("DC-10: the editor finds a database by name; the member's matches leave out the administrator's own", async ({
  page,
  pages,
  charts,
  confluence,
}) => {
  const shared = await charts.database(databases.shared);
  const dates = await charts.database(databases.dates);
  const fields = await charts.fields(shared);
  const settings = {
    database: shared,
    groupBy: fields.Status.id,
    measure: 'count',
    display: 'table',
    title: '',
    filters: [],
  };
  // Words every kept database's name shares, the second by its start only.
  const words = 'acceptance dbc';
  const named = (names, title) => names.some((n) => n.startsWith(`${title} (`));

  // The positive control: the administrator's search lists the databases only they can read.
  const own = await charts.host('found by the administrator', settings);
  await openSettings(page, charts.space.key, own.id);
  const theirs = await search(page, words, databases.restricted);
  for (const title of Object.values(databases))
    expect(named(theirs, title), `administrator: ${title}`).toBe(true);

  // The member's search, in the same space: the same words, without what they can't open.
  const host = await charts.host('found by the member', settings);
  const groupBy = await openSettings(pages.member, charts.space.key, host.id);
  const listed = await search(pages.member, words, databases.dates);
  expect(named(listed, databases.shared)).toBe(true);
  expect(named(listed, databases.restricted)).toBe(false);
  expect(named(listed, databases.private)).toBe(false);
  // Each match names its space, which tells apart databases with the same name.
  expect(listed).toContain(`${databases.dates} (${charts.spaceName})`);

  // Words in another order, the last one whole, find the same database: nothing hides a match.
  const reordered = await search(pages.member, 'dates dbc', databases.dates);
  expect(reordered).toContain(`${databases.dates} (${charts.spaceName})`);

  // Choosing one loads its fields, and its ID is what the page stores.
  const match = pages.member.getByRole('radio', {
    name: `${databases.dates} (${charts.spaceName})`,
    exact: true,
  });
  await match.click();
  await expect(match).toBeChecked();
  await expect(pages.member.locator('[id$="database"]')).toHaveValue(dates);
  await expect(pages.member.getByTestId('config-database')).toHaveText(databases.dates);
  await expect(pages.member.locator('[id$="database-search"]')).toHaveValue('dates dbc');
  await saveAndPublish(pages.member, groupBy);
  const stored = await storedSettings(confluence, host.id);
  expect(stored?.database).toBe(dates);
  const datesFields = await charts.fields(dates);
  expect(Object.values(datesFields).map((f) => f.id)).toContain(stored?.groupBy);
});
