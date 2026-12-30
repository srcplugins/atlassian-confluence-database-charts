// The real src/macro.tsx through the real @forge/react reconciler against a fake host bridge: what
// a page shows for each answer of the chart resolver.
import './support/typescript-loader.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { deferred, mount, ok, refused, tick } from './support/ui-render.mjs';
const { fold } = await import('../src/fold.ts');

const chart = (more = {}) => ({
  state: 'chart',
  database: 'Requests',
  title: '',
  display: 'table',
  groupBy: 'Status',
  sumOf: null,
  groups: [
    { label: 'Open', value: 2 },
    { label: 'Done', value: 1 },
  ],
  other: null,
  total: 3,
  entries: 3,
  partial: false,
  ...more,
});
/** A DynamicTable as UI Kit sends it: its head cells, then each row's cells, as text. */
function table(ui) {
  const [node] = ui.all('DynamicTable');
  assert.ok(node, 'no table');
  const cells = (root) => ui.all('Cell', root).map((c) => ui.textOf(c));
  const [head, body] = node.children;
  return { head: cells(head), rows: ui.all('Row', body).map(cells) };
}
/** The line of values under a bar or pie chart. */
const values = (ui) => {
  const [node] = ui.all('Text').filter((t) => t.props.testId === 'database-chart-values');
  assert.ok(node, 'no values line');
  return ui.textOf(node);
};
const one = (type, ui) => {
  const [node] = ui.all(type);
  assert.ok(node, `no ${type}`);
  return node.props;
};

test('a table lists each group with its value and a total row, under the database name', async () => {
  const ui = await mount('macro.tsx', { answer: () => ok(chart()) });
  assert.deepEqual(ui.invokes, [{ name: 'chart', payload: undefined }]);
  assert.match(ui.text(), /^Requests/);
  assert.deepEqual(table(ui), {
    head: ['Status', 'Entries'],
    rows: [
      ['Open', '2'],
      ['Done', '1'],
      ['All entries', '3'],
    ],
  });
  assert.match(ui.text(), /3 entries/);
  assert.doesNotMatch(ui.text(), /Showing the first/);
  // A table lists its values already; no second copy.
  assert.equal(ui.all('Text').filter((t) => t.props.testId === 'database-chart-values').length, 0);
});

test('a sum names its field, shows the total, and the title replaces the database name', async () => {
  const ui = await mount('macro.tsx', {
    answer: () =>
      ok(
        chart({
          title: 'Points by status',
          sumOf: 'Points',
          groups: [{ label: 'Open', value: 1234.5 }],
          other: 10,
          total: 1244.5,
          entries: 1,
        }),
      ),
  });
  assert.match(ui.text(), /^Points by status/);
  assert.doesNotMatch(ui.text(), /Requests/);
  assert.deepEqual(table(ui), {
    head: ['Status', 'Sum of Points'],
    rows: [
      ['Open', '1,234.5'],
      ['Other', '10'],
      ['All entries', '1,244.5'],
    ],
  });
  assert.match(ui.text(), /1 entry · Total 1,244\.5/);
});

test('bar and pie charts draw the groups by label and value', async () => {
  const bar = await mount('macro.tsx', { answer: () => ok(chart({ display: 'bar' })) });
  const props = one('BarChart', bar);
  assert.deepEqual(props.data, chart().groups);
  assert.equal(props.xAccessor, 'label');
  assert.equal(props.yAccessor, 'value');
  assert.equal(props.title, 'Entries by Status');
  // The values drawn are also written under the chart, for screen readers and exact reading.
  assert.equal(values(bar), 'Open: 2 · Done: 1');

  const pie = await mount('macro.tsx', {
    answer: () =>
      ok(
        chart({
          display: 'pie',
          sumOf: 'Points',
          groups: [
            { label: 'Open', value: 5 },
            { label: 'Refund', value: -2 },
            { label: 'Done', value: 0 },
          ],
          total: 3,
        }),
      ),
  });
  const slices = one('PieChart', pie);
  // A pie can't draw a negative or empty slice.
  assert.deepEqual(slices.data, [{ label: 'Open', value: 5 }]);
  assert.equal(slices.valueAccessor, 'value');
  assert.equal(slices.labelAccessor, 'label');
  // Every group is written out, the ones a pie can't draw included, so nothing is hidden.
  assert.equal(values(pie), 'Open: 5 · Refund: -2 · Done: 0');
});

test('a chart folds the smallest groups into "Other" past what it can draw', () => {
  const groups = [5, 1, 9, 3, 7].map((value, i) => ({ label: `G${i}`, value }));
  assert.deepEqual(fold(groups, null, 3), [
    { label: 'G2', value: 9 },
    { label: 'G4', value: 7 },
    { label: 'Other', value: 9 },
  ]);
  assert.deepEqual(fold(groups, 2, 4), [
    { label: 'G0', value: 5 },
    { label: 'G2', value: 9 },
    { label: 'G4', value: 7 },
    { label: 'Other', value: 6 },
  ]);
  assert.deepEqual(fold(groups.slice(0, 2), null, 3), groups.slice(0, 2));
  // The resolver's own "Other" joins the folded rest: one "Other", never two.
  const many = Array.from({ length: 50 }, (_, i) => ({ label: `G${i}`, value: 10 }));
  const folded = fold(many, 100, 20);
  assert.equal(folded.length, 20);
  assert.deepEqual(
    folded.filter((g) => g.label === 'Other'),
    [{ label: 'Other', value: 600 - 19 * 10 }],
  );
  assert.equal(
    folded.reduce((n, g) => n + g.value, 0),
    600,
  );
});

test('the folded rest is added up exactly: gains and losses that cancel are 0, never "-0"', async () => {
  // 0.3 - 0.1 - 0.2 is nothing; added as binary fractions it is -2.8e-17, which rounds to -0.
  const groups = [9, 8, 0.3, -0.1, -0.2].map((value, i) => ({ label: `G${i}`, value }));
  const [, , other] = fold(groups, null, 3);
  assert.equal(other.label, 'Other');
  assert.ok(
    Object.is(other.value, 0),
    `Other is ${Object.is(other.value, -0) ? '-0' : other.value}`,
  );
  // The resolver's own rest joins it exactly: 2.005 - 1 - 1 is a half cent, 0.01.
  const losses = [-1, -1].map((value) => ({ label: 'Loss', value }));
  assert.deepEqual(fold([...groups.slice(0, 2), ...losses], 2.005, 3)[2], {
    label: 'Other',
    value: 0.01,
  });
  // On the page: 19 bars of 10 and an "Other" bar of 0, written under the chart as "Other: 0".
  const ui = await mount('macro.tsx', {
    answer: () =>
      ok(
        chart({
          display: 'bar',
          groupBy: 'Name',
          sumOf: 'Points',
          groups: [
            ...Array.from({ length: 19 }, (_, i) => ({ label: `N${i}`, value: 10 })),
            ...groups.slice(2),
          ],
          total: 190,
          entries: 22,
        }),
      ),
  });
  const bars = one('BarChart', ui).data;
  assert.equal(bars.length, 20);
  assert.ok(Object.is(bars[19].value, 0));
  assert.match(values(ui), / · N18: 10 · Other: 0$/);
});

test('a partial read says how many entries it shows; no entries says so', async () => {
  const partial = await mount('macro.tsx', {
    answer: () => ok(chart({ partial: true, entries: 5000 })),
  });
  assert.match(partial.text(), /5,000 entries/);
  assert.match(partial.text(), /Showing the first 5,000 entries\./);

  const empty = await mount('macro.tsx', {
    answer: () => ok(chart({ groups: [], total: 0, entries: 0 })),
  });
  assert.match(empty.text(), /No entries match\./);
  assert.equal(empty.all('DynamicTable').length, 0);
});

test('a macro without a database asks the editor to choose one', async () => {
  const ui = await mount('macro.tsx', { answer: () => ok({ state: 'unconfigured' }) });
  assert.equal(ui.text(), 'Edit the macro and choose a database.');
});

test('final refusals are shown as the chart, without a way to try again', async () => {
  for (const message of [
    "This database isn't available to you. It may be restricted, archived or deleted.",
    'A field or option this chart uses no longer exists. Edit the macro to choose another.',
    "This macro's settings aren't valid. Edit the macro to fix them.",
    'This database is too large for Confluence to return its entries.',
    'This database has more fields than this app can read. It reads up to 1,000.',
    'Sign in to Confluence to see this chart.',
    'Database Charts for Confluence has no active subscription on this site. A site administrator can subscribe in Atlassian Administration.',
  ]) {
    const ui = await mount('macro.tsx', { answer: () => refused(message) });
    assert.equal(ui.text(), message);
    assert.deepEqual(ui.labels(), []);
  }
});

test('other failures can be tried again, and a retry that works shows the chart', async () => {
  const ui = await mount('macro.tsx', {
    answer: (_name, _payload, n) =>
      n === 1 ? refused('Confluence is busy (HTTP 429). Try again later.') : ok(chart()),
  });
  assert.deepEqual(ui.messages(), [
    {
      appearance: 'error',
      title: "The chart couldn't be loaded.",
      text: 'Confluence is busy (HTTP 429). Try again later.',
    },
  ]);
  await ui.press('Try again');
  assert.equal(ui.count('chart'), 2);
  assert.ok(ui.all('DynamicTable').length);

  for (const answer of [
    () => {
      throw Error('socket hang up');
    },
    () => ok({ state: 'chart', groups: 'Requests' }),
  ]) {
    const failure = await mount('macro.tsx', { answer });
    assert.match(failure.text(), /Connection failed\. Try again\.|unexpected answer/);
    assert.doesNotMatch(failure.text(), /socket|Requests/);
    assert.deepEqual(failure.labels(), ['Try again']);
  }
});

test('Try again stays in place, busy, while the retry runs', async () => {
  const retry = deferred();
  const ui = await mount('macro.tsx', {
    answer: (_name, _payload, n) =>
      n === 1 ? refused('Confluence returned unreadable data.') : retry.promise,
  });
  await ui.press('Try again');
  assert.equal(ui.button('Try again').loading, true);
  retry.resolve(ok(chart()));
  await tick();
  assert.deepEqual(ui.labels(), []);
});

test('the partial note names the entries actually read', async () => {
  const ui = await mount('macro.tsx', {
    answer: () => ok(chart({ partial: true, entries: 1200 })),
  });
  assert.match(ui.text(), /Showing the first 1,200 entries\./);
  assert.doesNotMatch(ui.text(), /5,000/);
});

test('a pie with no positive group says so instead of drawing nothing', async () => {
  const ui = await mount('macro.tsx', {
    answer: () =>
      ok(
        chart({
          display: 'pie',
          sumOf: 'Points',
          groups: [
            { label: 'Open', value: 0 },
            { label: 'Done', value: -3 },
          ],
          total: -3,
        }),
      ),
  });
  assert.equal(ui.all('PieChart').length, 0);
  assert.match(ui.text(), /No group has a positive total to draw\./);
  assert.match(ui.text(), /3 entries · Total -3/);
});

test('groups that share a label are numbered, so a chart never draws two as one', async () => {
  // A select option called "Other" beside the folded rest, and two options with one label.
  const groups = [
    { label: 'Other', value: 9 },
    { label: 'Done', value: 8 },
    { label: 'Done', value: 7 },
    ...Array.from({ length: 9 }, (_, i) => ({ label: `G${i}`, value: 6 - i / 10 })),
  ];
  const ui = await mount('macro.tsx', { answer: () => ok(chart({ display: 'pie', groups })) });
  const labels = one('PieChart', ui).data.map((g) => g.label);
  assert.equal(new Set(labels).size, labels.length, labels.join());
  assert.deepEqual(labels.slice(0, 3), ['Other', 'Done', 'Done (2)']);
  assert.equal(labels.at(-1), 'Other (2)');
});

/** The values line as [label, value] pairs. */
const listed = (ui) =>
  values(ui)
    .split(' · ')
    .map((item) => {
      const at = item.lastIndexOf(': ');
      return [item.slice(0, at), item.slice(at + 2)];
    });
/** What a bar or pie chart draws, as [label, value] pairs with values as the page writes them. */
const drawnBy = (type, ui) => one(type, ui).data.map((g) => [g.label, String(g.value)]);

test('the values under a chart are the ones it draws: the same labels, numbers and "Other"', async () => {
  // 30 groups of 1 to 30 entries and 12 more in the resolver's rest: 477 entries.
  const groups = Array.from({ length: 30 }, (_, i) => ({ label: `G${i + 1}`, value: i + 1 }));
  const bar = await mount('macro.tsx', {
    answer: () => ok(chart({ display: 'bar', groups, other: 12, total: 477, entries: 477 })),
  });
  // The 19 largest in the field's order, then G1 to G11 (66) and the rest (12) as one "Other".
  const expected = [...groups.slice(11).map((g) => [g.label, String(g.value)]), ['Other', '78']];
  assert.deepEqual(drawnBy('BarChart', bar), expected);
  assert.deepEqual(listed(bar), expected);

  const pie = await mount('macro.tsx', {
    answer: () => ok(chart({ display: 'pie', groups, other: 12, total: 477, entries: 477 })),
  });
  // The 9 largest, then G1 to G21 (231) and the rest (12).
  const slices = [...groups.slice(21).map((g) => [g.label, String(g.value)]), ['Other', '243']];
  assert.deepEqual(drawnBy('PieChart', pie), slices);
  assert.deepEqual(listed(pie), slices);
});

test('groups that share a label keep one number each, in the chart and under it', async () => {
  // Two options named "Done": the first small enough to be folded away in a pie.
  const groups = [
    { label: 'Done', value: 1 },
    ...Array.from({ length: 10 }, (_, i) => ({ label: `G${i}`, value: 50 + i })),
    { label: 'Done', value: 100 },
  ];
  const pie = await mount('macro.tsx', { answer: () => ok(chart({ display: 'pie', groups })) });
  const slices = drawnBy('PieChart', pie);
  // The second "Done" is "Done (2)" wherever it shows, whether or not the first is drawn.
  assert.deepEqual(slices.at(-2), ['Done (2)', '100']);
  assert.deepEqual(listed(pie), slices);
  assert.equal(slices.filter(([label]) => label === 'Done').length, 0);

  // A loss can't be a slice: it is listed after the slices, under the name it has everywhere.
  const mixed = await mount('macro.tsx', {
    answer: () =>
      ok(
        chart({
          display: 'pie',
          sumOf: 'Points',
          groups: [
            { label: 'Done', value: -4 },
            { label: 'Open', value: 3 },
            { label: 'Done', value: 9 },
          ],
          other: -2,
          total: 6,
        }),
      ),
  });
  assert.deepEqual(drawnBy('PieChart', mixed), [
    ['Open', '3'],
    ['Done (2)', '9'],
  ]);
  assert.equal(values(mixed), 'Open: 3 · Done (2): 9 · Done: -4 · Other: -2');
});

test('a bar chart keeps the bars furthest from zero, so "Other" never hides the largest loss', () => {
  const groups = [-100, 1, 2, -50].map((value, i) => ({ label: `G${i}`, value }));
  assert.deepEqual(fold(groups, null, 3), [
    { label: 'G0', value: -100 },
    { label: 'G3', value: -50 },
    { label: 'Other', value: 3 },
  ]);
});

test('a read that stopped before any entry says so, and one entry is "the first entry"', async () => {
  const none = await mount('macro.tsx', {
    answer: () => ok(chart({ groups: [], total: 0, entries: 0, partial: true })),
  });
  // Nothing matched in what was read; the rest of the database is unknown.
  assert.doesNotMatch(none.text(), /No entries match\./);
  assert.match(none.text(), /The chart stopped reading before it found a matching entry\./);
  assert.equal(none.all('DynamicTable').length, 0);

  const single = await mount('macro.tsx', {
    answer: () =>
      ok(chart({ groups: [{ label: 'Open', value: 1 }], total: 1, entries: 1, partial: true })),
  });
  assert.match(single.text(), /Showing the first entry only\./);
});

test('a Confluence locale with a script and a region still formats numbers', async () => {
  const ui = await mount('macro.tsx', {
    answer: () => ok(chart({ groups: [{ label: 'Open', value: 1234.5 }], sumOf: 'Points' })),
    productContext: { locale: 'de_Latn_DE', timezone: 'UTC' },
  });
  assert.match(ui.text(), /1\.234,5/);
});

test('an option named "Other" keeps apart from the folded rest, in a bar chart and a pie', async () => {
  const groups = [
    { label: 'Other', value: 5 },
    ...Array.from({ length: 24 }, (_, i) => ({ label: `G${i}`, value: 100 + i })),
  ];
  const bar = await mount('macro.tsx', { answer: () => ok(chart({ display: 'bar', groups })) });
  // The option is small enough to be folded away; with it among the bars it is "Other" and the
  // folded rest "Other (2)".
  assert.deepEqual(drawnBy('BarChart', bar).at(-1), ['Other', '515']);
  const kept = await mount('macro.tsx', {
    answer: () =>
      ok(chart({ display: 'bar', groups: [{ label: 'Other', value: 500 }, ...groups.slice(1)] })),
  });
  assert.deepEqual(drawnBy('BarChart', kept)[0], ['Other', '500']);
  assert.equal(drawnBy('BarChart', kept).at(-1)[0], 'Other (2)');
  assert.deepEqual(listed(kept), drawnBy('BarChart', kept));

  // Two options named "Other" a pie can't draw, beside the pie's own folded "Other": each has
  // one number, never a number on a number.
  const pie = await mount('macro.tsx', {
    answer: () =>
      ok(
        chart({
          display: 'pie',
          sumOf: 'Points',
          groups: [
            { label: 'Other', value: -1 },
            { label: 'Other', value: -2 },
            ...Array.from({ length: 12 }, (_, i) => ({ label: `G${i}`, value: 10 + i })),
          ],
          total: 183,
        }),
      ),
  });
  const labels = listed(pie).map(([label]) => label);
  assert.equal(new Set(labels).size, labels.length);
  assert.deepEqual(labels.slice(-3), ['Other (3)', 'Other', 'Other (2)']);
  assert.deepEqual(drawnBy('PieChart', pie).at(-1), ['Other (3)', '33']);
});
