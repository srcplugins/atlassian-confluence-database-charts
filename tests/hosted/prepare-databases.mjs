// Makes and checks the kept fixture databases the journeys read, in the marked fixture space, as
// the administrator: `node tests/hosted/prepare-databases.mjs`, also the hosted suites' step
// before the journeys, so a new site gets them with no step by hand. It is idempotent: a database
// already there (found by its marked title) is checked, not made again, and the run ends by
// comparing every cell with its CSV.
//
// Each write is journaled before it is made (.local, beside the run journals). A write whose
// outcome is unknown is never retried: the next run reads back what landed first, and stops if
// it can't tell.
//
// Confluence has no REST write for fields, and entry writes are early access, so a new database's
// data comes from a CSV import in its own page, driven here as the administrator: a database
// still as Confluence made it (5 blank rows) takes the CSV in place of everything. An import makes
// dates text fields in every format measured (ISO, US, "Nov 7, 2025", "7 Nov 2025", slashes), so
// `retype` then makes the dates database's Due a date field in its page, as a person would:
//   1. Due's column menu (the handle above its header) > Change field type > Date > Change field.
//      The page then shows the dates, but REST reads them as null, so the data is imported again:
//   2. select every entry but the first and delete them (Delete asks nothing; an empty database
//      would be replaced again by the next import, not added to);
//   3. ••• > Templates and import > Import > CSV, the same file, "Add data to existing fields":
//      the import maps the CSV's columns by position (the CSV is in the database's field order)
//      and reads the header as an entry, so that row is unticked before Confirm (Templates is a
//      button in the database only while it is nearly empty; the page's ••• menu always has it);
//   4. delete the first entry, left from step 2.
// Each step is journaled and read back through REST before the next; only the import adds
// anything, so an import whose outcome is unknown is settled by counting entries, never repeated.
//
// Databases made here:
//   shared      fixtures/entries.csv: the 300 entries most journeys chart
//   dates       fixtures/dates.csv: a date field, and blank cells in every field but Name
//   restricted  fixtures/restricted.csv, then view-restricted to the administrator alone
//   large       fixtures/large.csv: 5,100 entries, about 1.7 MB, past Confluence's 1 MB limit:
//               its fields and entries answer 413 once imported, so it is checked by that
//   private     no import: kept as Confluence made it (5 blank rows), view-restricted to the
//               administrator alone
import { dirname } from 'node:path';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { chromium } from '@playwright/test';
import {
  confluenceCall,
  confluenceTarget,
  findSpace,
  tokenRequest,
} from '@srcplugins/atlassian-forge-test-framework/confluence';
import { databases, csvRows } from './support/charts.mjs';

const wanted = {
  [databases.shared]: { csv: 'entries.csv' },
  [databases.dates]: { csv: 'dates.csv', types: { Due: 'date' } },
  [databases.restricted]: { csv: 'restricted.csv', restricted: true },
  [databases.private]: { csv: null, restricted: true },
  [databases.large]: { csv: 'large.csv', tooLarge: true },
};

const ok = (status) => status >= 200 && status < 300;
const definite = (status) => [400, 401, 403, 404, 409].includes(status);
const journalPath = `${dirname(confluenceTarget().runs)}/kept-fixtures/database-charts.json`;
const journal = existsSync(journalPath) ? JSON.parse(readFileSync(journalPath, 'utf8')) : {};
function note(title, step, state, more = {}) {
  journal[title] = { ...journal[title], ...more, [step]: { state, at: new Date().toISOString() } };
  mkdirSync(dirname(journalPath), { recursive: true, mode: 0o700 });
  writeFileSync(journalPath, `${JSON.stringify(journal, null, 2)}\n`, { mode: 0o600 });
}
const pending = (title, step) => journal[title]?.[step]?.state === 'pending';

const request = await tokenRequest();
const call = confluenceCall(request);
const space = await findSpace(call, 'database-charts');
if (!space) throw Error('Fixture space missing: run forge-test prepare.');

/** The database with this title in the fixture space, or null; throws on more than one. */
async function find(title) {
  const known = journal[title]?.id;
  if (known) {
    const { status, body } = await call(`/wiki/api/v2/databases/${known}`);
    if (status === 200 && body?.title === title && String(body.spaceId) === space.id) return known;
  }
  const cql = `type = database and space = "${space.key}" and title = "${title}"`;
  const { status, body } = await call(
    `/wiki/rest/api/search?${new URLSearchParams({ cql, limit: '5' })}`,
  );
  if (status !== 200) throw Error(`Database search refused (HTTP ${status}).`);
  const ids = (body?.results ?? [])
    .filter((r) => r.content?.type === 'database' && r.title === title)
    .map((r) => String(r.content.id));
  if (ids.length > 1) throw Error(`More than one database titled "${title}".`);
  return ids[0] ?? null;
}

async function create(title) {
  const found = await find(title);
  if (found) return found;
  if (pending(title, 'create'))
    throw Error(
      `"${title}" was being created when a run stopped and isn't found yet (search can lag): ` +
        'look again later, never create it twice.',
    );
  note(title, 'create', 'pending');
  let status;
  let body;
  try {
    ({ status, body } = await call('/wiki/api/v2/databases', 'POST', { spaceId: space.id, title }));
  } catch {
    status = null;
  }
  if (status !== null && ok(status) && body?.id) {
    note(title, 'create', 'done', { id: String(body.id) });
    return String(body.id);
  }
  if (status !== null && definite(status)) {
    note(title, 'create', `refused ${status}`);
    throw Error(`Database create refused (HTTP ${status}).`);
  }
  throw Error(`Database create uncertain (HTTP ${status}); rerun to reconcile, never retry.`);
}

async function fields(id) {
  const { status, body } = await call(`/wiki/api/v2/databases/${id}/fields?limit=250`);
  if (status !== 200) throw Object.assign(Error(`Fields unreadable (HTTP ${status}).`), { status });
  return body.results;
}

async function entries(id) {
  const all = [];
  let path = `/wiki/api/v2/databases/${id}/entries?limit=250`;
  while (path) {
    const { status, body } = await call(path);
    if (status !== 200) throw Error(`Entries unreadable (HTTP ${status}).`);
    all.push(...body.results);
    path = body._links?.next ? `/wiki/${body._links.next.replace(/^\/(wiki\/)?/, '')}` : null;
  }
  return all;
}

/** A database still as Confluence made it: its three starting fields and blank rows only. */
const untouched = (list, rows) =>
  list.map((f) => f.name).join() === 'Text,Tag,User' &&
  rows.every((r) => Object.values(r.values).every((v) => v.value == null && !v.plain));

/** Opens the database's page, which makes a new database's fields and entries readable. */
async function open(page, id) {
  await page.goto(`${confluenceTarget().site}/wiki/spaces/${space.key}/database/${id}`, {
    waitUntil: 'domcontentloaded',
  });
  return page.frameLocator('iframe[src*="/databases/standalone/"]');
}

/** Imports the CSV into an untouched database, in place of its blank rows. */
async function importCsv(page, id, csv) {
  const db = await open(page, id);
  await db.getByRole('button', { name: 'Templates', exact: true }).click({ timeout: 90_000 });
  await db.getByRole('tab', { name: 'Import', exact: true }).click();
  await db.getByText('CSV', { exact: true }).first().click();
  const [chooser] = await Promise.all([
    page.waitForEvent('filechooser'),
    db.getByRole('button', { name: 'Browse your files' }).click(),
  ]);
  await chooser.setFiles(new URL(`./fixtures/${csv}`, import.meta.url).pathname);
  await db.getByText('Imported successfully').waitFor({ timeout: 60_000 });
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** Reads the database until `done(fields, entries)` holds, for about two minutes; null if not. */
async function settle(id, done) {
  for (let i = 0; i < 24; i++) {
    const list = await fields(id).catch(() => null);
    const rows = list ? await entries(id) : [];
    if (list && done(list, rows)) return { list, rows };
    await sleep(5_000);
  }
  return null;
}

/** In the database's page, changes the field's type through its column menu. */
async function changeType(page, id, name, type) {
  const db = await open(page, id);
  const header = db.locator('th[data-field-id]').filter({ hasText: new RegExp(`^${name}$`) });
  await header.hover({ timeout: 90_000 });
  await header.getByTestId('field-select-button').click();
  await db.getByRole('menuitem', { name: 'Change field type', exact: true }).click();
  const label = { date: 'Date' }[type];
  if (!label) throw Error(`No menu entry known for the ${type} type.`);
  await db.getByRole('menuitem', { name: label, exact: true }).click();
  await db.getByRole('button', { name: 'Change field', exact: true }).click();
  await db.getByRole('dialog', { name: 'Change field type?' }).waitFor({ state: 'hidden' });
}

/**
 * In the database's page, deletes the entries `remove` names (entry IDs), checking that exactly
 * those are selected first. Confluence deletes a selection without asking.
 */
async function deleteEntries(page, id, remove, all) {
  const db = await open(page, id);
  await db.locator('tr[data-entry-id]').first().waitFor({ timeout: 90_000 });
  const tick = async (entry) => {
    const cell = db.locator(
      `tr[data-entry-id="${entry}"] td[data-databases-styled-entry-prefix-td]`,
    );
    await cell.hover();
    await cell.getByRole('checkbox').click();
  };
  const keep = all.filter((entry) => !remove.includes(entry));
  if (keep.length < remove.length) {
    await db
      .getByRole('columnheader', { name: 'Select all entries' })
      .getByRole('checkbox')
      .click();
    for (const entry of keep) await tick(entry);
  } else for (const entry of remove) await tick(entry);
  await expectSelected(db, remove.length);
  await db.getByRole('button', { name: 'Delete', exact: true }).click();
}

async function expectSelected(db, count) {
  const shown = db.getByText(/^\d+ selected$/);
  for (let i = 0; i < 20; i++) {
    if ((await shown.textContent().catch(() => '')) === `${count} selected`) return;
    await sleep(250);
  }
  throw Error(`Expected ${count} entries selected, found "${await shown.textContent()}".`);
}

/**
 * Imports the CSV into the database's existing fields, leaving out its header row, and calls
 * `confirming` just before the one write.
 */
async function importIntoFields(page, id, csv, confirming) {
  const db = await open(page, id);
  await db.locator('tr[data-entry-id]').first().waitFor({ timeout: 90_000 });
  await page.locator('#more-actions-trigger').click();
  await page.getByRole('menuitem', { name: 'Templates and import', exact: true }).click();
  await db.getByRole('tab', { name: 'Import', exact: true }).click();
  await db.getByText('CSV', { exact: true }).first().click();
  const [chooser] = await Promise.all([
    page.waitForEvent('filechooser'),
    db.getByRole('button', { name: 'Browse your files' }).click(),
  ]);
  await chooser.setFiles(new URL(`./fixtures/${csv}`, import.meta.url).pathname);
  await db.getByRole('button', { name: /^Add data to existing fields/ }).click();
  await db.getByRole('button', { name: 'Confirm', exact: true }).click();
  const mapping = db
    .getByRole('dialog')
    .filter({ has: db.getByRole('heading', { name: 'Import entries' }) });
  const header = mapping.locator('tbody tr').first();
  // The preview shows each cell as its field's type, so only a text field keeps the header's
  // name: the first column (a text field) and the count identify the header row.
  const [first] = Object.keys(csvRows(csv)[0]);
  const count = await mapping.getByText(/^Importing \d+ entr/).textContent();
  const cell = (await header.locator('td').nth(1).innerText()).trim();
  if (cell !== first || !count.startsWith(`Importing ${csvRows(csv).length + 1} entries `))
    throw Error(`The import's first row or count isn't ${csv}'s header ("${cell}", "${count}").`);
  await header.locator('td').first().getByRole('checkbox').click();
  confirming();
  await mapping.getByRole('button', { name: 'Confirm', exact: true }).click();
  await mapping.waitFor({ state: 'hidden', timeout: 60_000 });
}

/**
 * Makes the fields `plan.types` names their type, and the entries hold `plan.csv` again: an import
 * leaves dates as text, and a changed field reads null until imported again (the steps at the top).
 * Resumes from what the database reads as, with the journal for what REST can't show.
 */
async function retype(page, title, id, plan) {
  const want = csvRows(plan.csv).length;
  for (let pass = 0; pass < 8; pass++) {
    const { list, rows } = (await settle(id, () => true)) ?? {};
    if (!list) throw Error(`${title}: fields unreadable.`);
    const types = Object.fromEntries(list.map((f) => [f.name, f.type]));
    const wrong = Object.entries(plan.types).filter(([name, type]) => types[name] !== type);
    const kept = journal[title]?.kept;
    const ids = rows.map((r) => r.id);
    if (wrong.length) {
      if (rows.length !== want) throw Error(`${title}: ${rows.length} entries while retyping.`);
      note(title, 'retype', 'pending');
      for (const [name, type] of wrong) await changeType(page, id, name, type);
      const typed = await settle(id, (fresh) =>
        Object.entries(plan.types).every(([n, t]) => fresh.find((f) => f.name === n)?.type === t),
      );
      if (!typed) throw Error(`${title}: the new field types don't read back yet; run again.`);
      note(title, 'retype', 'done');
      console.log(`  retyped ${wrong.map(([n, t]) => `${n} to ${t}`).join(', ')}`);
    } else if (!compare(title, list, rows, plan.csv)) {
      if (kept) note(title, 'retype', 'done', { kept: null });
      return;
    } else if (rows.length === want && !kept) {
      // Typed, but its values read null: keep the first entry to import beside, delete the rest.
      note(title, 'trim', 'pending', { kept: ids[0] });
      await deleteEntries(page, id, ids.slice(1), ids);
      if (!(await settle(id, (_, fresh) => fresh.length === 1)))
        throw Error(`${title}: the deleted entries still read back; run again.`);
      note(title, 'trim', 'done');
    } else if (rows.length === 1 && ids[0] === kept) {
      if (pending(title, 'reimport')) {
        // The import may still be landing: give it time before calling it lost.
        const landed = await settle(id, (_, fresh) => fresh.length > 1);
        if (landed) continue;
        throw Error(
          `${title}: an import whose outcome is unknown hasn't landed; check the database ` +
            'in Confluence, and only if it holds the one kept entry, mark reimport failed.',
        );
      }
      await importIntoFields(page, id, plan.csv, () => note(title, 'reimport', 'pending'));
      note(title, 'reimport', 'done');
      if (!(await settle(id, (_, fresh) => fresh.length === want + 1)))
        throw Error(`${title}: the import doesn't read back yet; run again (never import twice).`);
      console.log(`  imported ${plan.csv} into the typed fields`);
    } else if (rows.length === want + 1 && ids[0] === kept) {
      if (pending(title, 'reimport')) note(title, 'reimport', 'done', { reconciled: 'entries' });
      note(title, 'untrim', 'pending');
      await deleteEntries(page, id, [kept], ids);
      if (!(await settle(id, (_, fresh) => !fresh.some((r) => r.id === kept))))
        throw Error(`${title}: the kept entry still reads back; run again.`);
      note(title, 'untrim', 'done', { kept: null });
    } else
      throw Error(
        `${title}: ${rows.length} entries, the kept one ${kept ? (ids.includes(kept) ? 'present' : 'gone') : 'unset'}; ` +
          'not a state this script made: check it in Confluence.',
      );
  }
  throw Error(`${title}: retyping didn't finish; run again.`);
}

/** Every entry, in order, holds its CSV row: blank select, number and date cells read null. */
function compare(title, list, rows, csv) {
  const names = Object.fromEntries(list.map((f) => [f.id, f]));
  const want = csvRows(csv);
  if (rows.length !== want.length) return `${rows.length} entries, ${want.length} in ${csv}`;
  for (const [i, entry] of rows.entries())
    for (const [fieldId, cell] of Object.entries(entry.values)) {
      const field = names[fieldId];
      const expected = want[i][field.name];
      const got =
        cell.type === 'text'
          ? cell.plain
          : cell.type === 'select'
            ? (cell.value?.map((o) => o.label).join('|') ?? '')
            : cell.type === 'checkbox'
              ? String(cell.value)
              : (cell.value ?? '');
      const blank = expected === '' && cell.type !== 'text' && cell.type !== 'checkbox';
      if (blank ? cell.value !== null : got !== (expected === '' ? 'false' : expected))
        return `${title}, entry ${i + 1}, ${field.name}: ${JSON.stringify(cell)}, not "${expected}"`;
    }
  return null;
}

async function restrict(title, id) {
  const state = await call(`/wiki/api/v2/databases/${id}/restriction-state`);
  if (state.status !== 200) throw Error(`Restriction unreadable (HTTP ${state.status}).`);
  if (state.body?.state === 'VIEW_RESTRICTED') return;
  if (pending(title, 'restrict')) console.log('  an earlier restriction may have landed; applying');
  const me = await call('/wiki/rest/api/user/current');
  if (me.status !== 200 || !me.body?.accountId) throw Error('Own account unreadable.');
  note(title, 'restrict', 'pending');
  // Both writes set a state, not add to one, so repeating them after an unknown outcome is safe.
  const grant = await call(`/wiki/api/v2/databases/${id}/permissions`, 'POST', {
    permissions: [
      {
        operation: 'update',
        principals: [{ principalType: 'user', principalId: me.body.accountId }],
      },
    ],
  });
  if (!ok(grant.status)) throw Error(`Own permission refused (HTTP ${grant.status}).`);
  const put = await call(`/wiki/api/v2/databases/${id}/restriction-state`, 'PUT', {
    state: 'VIEW_RESTRICTED',
  });
  if (!ok(put.status)) throw Error(`Restriction refused (HTTP ${put.status}).`);
  note(title, 'restrict', 'done');
}

// Google Chrome, as the framework's lanes use: CI installs it, not Playwright's own browsers.
const browser = await chromium.launch({ channel: 'chrome' });
const context = await browser.newContext({
  storageState: `${confluenceTarget().authDirectory}/admin.json`,
  viewport: { width: 1440, height: 1100 },
});
const page = await context.newPage();
let failed = false;
try {
  for (const [title, plan] of Object.entries(wanted)) {
    const id = await create(title);
    console.log(`${title}: ${id}`);
    // A new database's fields and entries answer 404 until its page is first opened in
    // Confluence, and for some minutes after (measured 2026-12-12); importing opens it.
    let tooLarge = false;
    let list = await fields(id).catch((error) => {
      if (error.status === 404) return null;
      if (error.status !== 413 || !plan.tooLarge) throw error;
      tooLarge = true;
      return null;
    });
    // Refused as Confluence's limit says: what the journey needs. A 413 proves the content landed,
    // so an import this run's journal holds as pending, or doesn't know of, is reconciled here.
    if (tooLarge) {
      const state = journal[title]?.import?.state;
      if (state !== 'done') {
        note(title, 'import', 'done', { reconciled: 'HTTP 413' });
        console.log(`  import ${state ?? 'not journaled here'}: Confluence's 413 shows it landed`);
      }
      console.log('  refused as too large (413), as intended');
      continue;
    }
    let rows = list ? await entries(id) : [];
    if (!plan.csv) {
      // Kept as Confluence made it: opening its page is all it needs, and nothing is written to
      // it. Restricted first, so it is never readable to the space while its page is waited on.
      if (plan.restricted) await restrict(title, id);
      if (!list) {
        await open(page, id);
        for (let i = 0; i < 36 && !list; i++) {
          await new Promise((resolve) => setTimeout(resolve, 5_000));
          list = await fields(id).catch(() => null);
        }
        if (!list) throw Error(`${title}: fields still unreadable after opening its page.`);
        rows = await entries(id);
      }
      if (!untouched(list, rows) || rows.length !== 5) {
        console.error(`  ${title} is no longer as Confluence made it (5 blank rows)`);
        failed = true;
      }
      console.log(
        `  ${list.map((f) => `${f.name}:${f.type}`).join(', ')}; ${rows.length} blank entries`,
      );
      continue;
    }
    // An import whose outcome is unknown is repeated only into a database seen untouched: a
    // second import into one the first reached would add every entry again.
    if (!list && pending(title, 'import'))
      throw Error(
        `"${title}" was being imported into when a run stopped, and it can't be read yet: ` +
          'open it in Confluence, wait some minutes and run this again; never import twice.',
      );
    if (list ? untouched(list, rows) : journal[title]?.import?.state !== 'done') {
      note(title, 'import', 'pending');
      await importCsv(page, id, plan.csv);
      note(title, 'import', 'done');
      console.log(`  imported ${plan.csv}`);
      // About two minutes for a few hundred entries, longer for thousands.
      const tries = 24 + Math.ceil(csvRows(plan.csv).length / 100);
      for (let i = 0; i < tries && rows.length !== csvRows(plan.csv).length; i++) {
        await new Promise((resolve) => setTimeout(resolve, 5_000));
        let refused = false;
        list = await fields(id).catch((error) => {
          refused = error.status === 413;
          return null;
        });
        // Past the limit no read will ever list the rows: the 413 is the import landing.
        if (refused && plan.tooLarge) break;
        rows = list ? await entries(id) : [];
      }
    }
    if (plan.tooLarge) {
      // Past the limit, every read answers 413 once the import lands.
      const refused = await fields(id).then(
        () => false,
        (error) => error.status === 413,
      );
      if (!refused) {
        console.error(`  ${title} is still readable: Confluence no longer refuses it as too large`);
        failed = true;
      }
      continue;
    }
    if (!list) throw Error(`${title}: fields still unreadable after the import.`);
    if (plan.types) {
      await retype(page, title, id, plan);
      list = await fields(id);
      rows = await entries(id);
    }
    const types = Object.fromEntries(list.map((f) => [f.name, f.type]));
    for (const [name, type] of Object.entries(plan.types ?? {}))
      if (types[name] !== type) {
        console.error(`  ${name} is ${types[name]}, not ${type}`);
        failed = true;
      }
    const mismatch = compare(title, list, rows, plan.csv);
    if (mismatch) {
      console.error(`  ${mismatch}`);
      failed = true;
    }
    if (plan.restricted) await restrict(title, id);
    console.log(
      `  ${Object.entries(types)
        .map(([n, t]) => `${n}:${t}`)
        .join(', ')}; ${rows.length} entries`,
    );
  }
} catch (error) {
  const shot = `${confluenceTarget().runs}/prepare-databases-failure.png`;
  await page.screenshot({ path: shot }).catch(() => {});
  console.error(`Stopped; the page as it was: ${shot}`);
  throw error;
} finally {
  await browser.close();
  await request.dispose();
}
if (failed) process.exitCode = 1;
