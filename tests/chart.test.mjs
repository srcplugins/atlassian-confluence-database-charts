// What the chart counts: grouping, measures, ordering, empty values and the group limit, read
// through the chart resolver. Expected values are worked out by hand in each test.
import './support/typescript-loader.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { confluenceContract } from './support/confluence-contract.mjs';
import {
  answers,
  cell,
  config,
  context,
  entriesPage,
  entry,
  options,
} from './support/databases.mjs';
const { registerResolvers } = await import('../src/resolvers.ts');

async function chart(entries, more) {
  const sdk = confluenceContract(...answers(entriesPage(entries)));
  const result = await registerResolvers({
    ...sdk,
    appContext: () => ({ environmentType: 'DEVELOPMENT' }),
  }).chart({ context: context(config(more)) });
  sdk.assertDrained();
  return result;
}
const { open, doing, done, red, blue } = options;

test('select groups follow the field’s option order, with unset entries last as "(empty)"', async () => {
  const result = await chart([
    entry({ 'f-status': cell.select(done) }),
    entry({ 'f-status': cell.select(open) }),
    entry(),
    entry({ 'f-status': cell.select(done) }),
  ]);
  assert.deepEqual(result.value.groups, [
    { label: 'Open', value: 1 },
    { label: 'Done', value: 2 },
    { label: '(empty)', value: 1 },
  ]);
  assert.equal(result.value.entries, 4);
  assert.equal(result.value.total, 4);
});

test('a multi-select entry counts once in each of its options, and once in the total', async () => {
  const result = await chart(
    [
      entry({ 'f-tags': cell.select(blue, red, blue) }),
      entry({ 'f-tags': cell.select(blue) }),
      entry({ 'f-tags': cell.select({ id: 'opt-new', label: 'Added later' }) }),
    ],
    { groupBy: 'f-tags' },
  );
  assert.deepEqual(result.value.groups, [
    { label: 'Red', value: 1 },
    { label: 'Blue', value: 2 },
    { label: 'Added later', value: 1 },
  ]);
  assert.equal(result.value.entries, 3);
});

test('sums add a number field per group; unset numbers add nothing', async () => {
  const result = await chart(
    [
      entry({ 'f-status': cell.select(open), 'f-points': cell.number('2.5') }),
      entry({ 'f-status': cell.select(open), 'f-points': cell.number('-1') }),
      entry({ 'f-status': cell.select(doing), 'f-points': cell.number('1e2') }),
      entry({ 'f-status': cell.select(doing), 'f-points': cell.number(null) }),
      entry({ 'f-status': cell.select(done), 'f-points': cell.number('0.105') }),
      entry({ 'f-status': cell.select(done), 'f-points': cell.number('0.2') }),
    ],
    { measure: 'f-points' },
  );
  // Done: 0.105 + 0.2 = 0.305, shown to 2 decimals.
  assert.deepEqual(result.value.groups, [
    { label: 'Open', value: 1.5 },
    { label: 'In progress', value: 100 },
    { label: 'Done', value: 0.31 },
  ]);
  assert.equal(result.value.sumOf, 'Points');
  assert.equal(result.value.total, 101.81);
  assert.equal(result.value.entries, 6);
});

test('checkbox groups are Yes then No; an unset checkbox is No, as the API filters it', async () => {
  const result = await chart(
    [
      entry({ 'f-billable': cell.checkbox(false) }),
      entry({ 'f-billable': cell.checkbox(null) }),
      entry({ 'f-billable': cell.checkbox(true) }),
      // An entry without a cell for the field (one added after the entry) is unset: No.
      (() => {
        const e = entry();
        delete e.values['f-billable'];
        return e;
      })(),
    ],
    { groupBy: 'f-billable', display: 'pie' },
  );
  assert.deepEqual(result.value.groups, [
    { label: 'Yes', value: 1 },
    { label: 'No', value: 3 },
  ]);
});

test('date groups are months in date order, whether the field holds dates or times', async () => {
  const result = await chart(
    [
      entry({ 'f-due': cell.date('2026-03-31') }),
      entry({ 'f-due': cell.date('2025-12-01') }),
      entry({ 'f-due': cell.date('2026-03-01T23:30:00+10:00') }),
      entry(),
    ],
    { groupBy: 'f-due' },
  );
  assert.deepEqual(result.value.groups, [
    { label: '2025-12', value: 1 },
    { label: '2026-03', value: 2 },
    { label: '(empty)', value: 1 },
  ]);
});

test('text groups are the trimmed text, largest group first, then by label', async () => {
  const result = await chart(
    [
      entry({ 'f-name': cell.text('beta') }),
      entry({ 'f-name': cell.text('  alpha\n team ') }),
      entry({ 'f-name': cell.text('alpha team') }),
      entry({ 'f-name': cell.text('Gamma') }),
      entry({ 'f-name': cell.text('   ') }),
    ],
    { groupBy: 'f-name' },
  );
  // "Gamma" sorts before "beta": labels compare as written, upper case first.
  assert.deepEqual(result.value.groups, [
    { label: 'alpha team', value: 2 },
    { label: 'Gamma', value: 1 },
    { label: 'beta', value: 1 },
    { label: '(empty)', value: 1 },
  ]);
});

test('past 50 groups the rest are summed as one value, never dropped', async () => {
  const entries = [];
  // Item 1 … Item 60, with Item n appearing n times: 1830 entries in all.
  for (let n = 1; n <= 60; n++)
    for (let i = 0; i < n; i++) entries.push(entry({ 'f-name': cell.text(`Item ${n}`) }));
  const pages = [];
  for (let i = 0; i < entries.length; i += 250) pages.push(entries.slice(i, i + 250));
  const sdk = confluenceContract(
    ...answers(...pages.map((p, i) => entriesPage(p, i < pages.length - 1 ? `c${i}` : undefined))),
  );
  const result = await registerResolvers({
    ...sdk,
    appContext: () => ({ environmentType: 'DEVELOPMENT' }),
  }).chart({ context: context(config({ groupBy: 'f-name' })) });
  assert.equal(result.value.groups.length, 50);
  assert.deepEqual(result.value.groups[0], { label: 'Item 60', value: 60 });
  assert.deepEqual(result.value.groups[49], { label: 'Item 11', value: 11 });
  // Items 1 to 10 make up the rest: 55 entries.
  assert.equal(result.value.other, 55);
  assert.equal(result.value.entries, 1830);
  assert.equal(result.value.partial, false);
});

test('no matching entries is a chart with nothing in it, not a failure', async () => {
  const result = await chart([], { title: 'Blocked work' });
  assert.deepEqual(result.value, {
    state: 'chart',
    database: 'Requests',
    title: 'Blocked work',
    display: 'table',
    groupBy: 'Status',
    sumOf: null,
    groups: [],
    other: null,
    total: 0,
    entries: 0,
    partial: false,
  });
});

test('a cell of the wrong type or shape is unreadable data, never a wrong count', async () => {
  for (const [values, more] of [
    [{ 'f-status': cell.text('Open') }, {}],
    [{ 'f-status': { type: 'select', value: 'opt-open' } }, {}],
    [{ 'f-status': { type: 'select', value: [{ id: 1 }] } }, {}],
    [{ 'f-points': cell.number('12abc') }, { measure: 'f-points' }],
    [{ 'f-points': cell.number(12) }, { measure: 'f-points' }],
    [{ 'f-points': cell.number('1e999') }, { measure: 'f-points' }],
    [{ 'f-billable': cell.checkbox('true') }, { groupBy: 'f-billable' }],
    [{ 'f-due': cell.date('next week') }, { groupBy: 'f-due' }],
    [{ 'f-name': { type: 'text', plain: 5 } }, { groupBy: 'f-name' }],
  ]) {
    const result = await chart([entry(values)], more);
    assert.deepEqual(
      result,
      { ok: false, error: 'Confluence returned unreadable data.' },
      JSON.stringify(values),
    );
  }
});

test('texts are told apart by their whole text, not the shortened label, and by their characters', async () => {
  const long = 'x'.repeat(119);
  const result = await chart(
    [
      entry({ 'f-name': cell.text(`${long}a`) }),
      entry({ 'f-name': cell.text(`${long}b`) }),
      // "café" written with a combining accent is the same text as the composed one.
      entry({ 'f-name': cell.text('café') }),
      entry({ 'f-name': cell.text('café') }),
    ],
    { groupBy: 'f-name' },
  );
  const shortened = `${'x'.repeat(99)}…`;
  assert.deepEqual(result.value.groups, [
    { label: 'café', value: 2 },
    { label: shortened, value: 1 },
    { label: shortened, value: 1 },
  ]);
});

test('past 50 groups "(empty)" is still listed, after the first 49', async () => {
  const entries = [];
  // Name 1 … Name 55 once each, and 500 entries with no name.
  for (let n = 1; n <= 55; n++) entries.push(entry({ 'f-name': cell.text(`Name ${n}`) }));
  for (let i = 0; i < 500; i++) entries.push(entry());
  const pages = [];
  for (let i = 0; i < entries.length; i += 250) pages.push(entries.slice(i, i + 250));
  const sdk = confluenceContract(
    ...answers(...pages.map((p, i) => entriesPage(p, i < pages.length - 1 ? `c${i}` : undefined))),
  );
  const result = await registerResolvers({
    ...sdk,
    appContext: () => ({ environmentType: 'DEVELOPMENT' }),
  }).chart({ context: context(config({ groupBy: 'f-name' })) });
  assert.equal(result.value.groups.length, 50);
  assert.deepEqual(result.value.groups[49], { label: '(empty)', value: 500 });
  // 49 names are listed; the other 6 make up the rest.
  assert.equal(result.value.other, 6);
  assert.equal(result.value.entries, 555);
});

test('a sum too large to show is unreadable data, never an answer the page rejects', async () => {
  const twice = (n) =>
    chart(
      [
        entry({ 'f-status': cell.select(options.open), 'f-points': cell.number(n) }),
        entry({ 'f-status': cell.select(options.open), 'f-points': cell.number(n) }),
      ],
      { measure: 'f-points' },
    );
  // The largest number is about 1.8e308: twice 1e308 is past it, though each value is not.
  assert.deepEqual(await twice('1e308'), {
    ok: false,
    error: 'Confluence returned unreadable data.',
  });
  assert.deepEqual(await twice('-1e308'), {
    ok: false,
    error: 'Confluence returned unreadable data.',
  });
  // A sum a number holds is shown, however large.
  assert.equal((await twice('1e307')).value.total, 2e307);
});

test('unset cells as Confluence returns them (measured on development) are "(empty)" or add nothing', async () => {
  // Measured 2026-12-12: an imported blank date, select or number is { value: null }, an imported
  // blank text is plain "", a never-set text is plain null, and a blank checkbox reads false.
  const unset = {
    'f-due': { type: 'date', value: null },
    'f-status': { type: 'select', value: null },
    'f-points': { type: 'number', value: null },
    'f-billable': { type: 'checkbox', value: false },
  };
  const rows = [
    entry({ ...unset, 'f-name': { type: 'text', plain: '', rich: null } }),
    entry({ ...unset, 'f-name': { type: 'text', plain: null, rich: null } }),
    entry({
      'f-due': { type: 'date', value: '2025-11-07' },
      'f-status': cell.select(open),
      'f-points': { type: 'number', value: '2' },
      'f-billable': { type: 'checkbox', value: true },
      'f-name': { type: 'text', plain: 'Dated 1', rich: { version: 1, type: 'doc', content: [] } },
    }),
  ];
  const by = async (groupBy) => (await chart(rows, { groupBy, measure: 'f-points' })).value.groups;
  assert.deepEqual(await by('f-due'), [
    { label: '2025-11', value: 2 },
    { label: '(empty)', value: 0 },
  ]);
  assert.deepEqual(await by('f-status'), [
    { label: 'Open', value: 2 },
    { label: '(empty)', value: 0 },
  ]);
  assert.deepEqual(await by('f-name'), [
    { label: 'Dated 1', value: 2 },
    { label: '(empty)', value: 0 },
  ]);
  assert.deepEqual(await by('f-billable'), [
    { label: 'Yes', value: 2 },
    { label: 'No', value: 0 },
  ]);
});

/** A chart read through the resolver from entries split into pages of 250. */
async function paged(entries, more) {
  const pages = [];
  for (let i = 0; i < entries.length; i += 250) pages.push(entries.slice(i, i + 250));
  const sdk = confluenceContract(
    ...answers(...pages.map((p, i) => entriesPage(p, i < pages.length - 1 ? `c${i}` : undefined))),
  );
  const result = await registerResolvers({
    ...sdk,
    appContext: () => ({ environmentType: 'DEVELOPMENT' }),
  }).chart({ context: context(config(more)) });
  sdk.assertDrained();
  return result;
}

test('past 50 groups the largest are kept, in the field’s order, so "Other" holds the smallest', async () => {
  // 60 months, 2020-01 to 2024-12: one entry in each of the first 55, 100 in each of the last 5.
  const months = Array.from(
    { length: 60 },
    (_, i) => `${2020 + Math.floor(i / 12)}-${String((i % 12) + 1).padStart(2, '0')}`,
  );
  const entries = months.flatMap((month, i) =>
    Array.from({ length: i < 55 ? 1 : 100 }, () => entry({ 'f-due': cell.date(`${month}-15`) })),
  );
  const result = await paged(entries, { groupBy: 'f-due' });
  // The 5 newest months and, of the 55 months tied at 1, the first 45; the other 10 are the rest.
  assert.deepEqual(result.value.groups, [
    ...months.slice(0, 45).map((label) => ({ label, value: 1 })),
    ...months.slice(55).map((label) => ({ label, value: 100 })),
  ]);
  assert.equal(result.value.other, 10);
  assert.equal(result.value.entries, 555);
});

test('past 50 groups a sum keeps the groups furthest from zero, losses included', async () => {
  // Name 1 … Name 60 with sums 1 … 59, and Name 60 a loss of 500.
  const entries = Array.from({ length: 60 }, (_, i) =>
    entry({
      'f-name': cell.text(`Name ${i + 1}`),
      'f-points': cell.number(i === 59 ? '-500' : String(i + 1)),
    }),
  );
  const result = await paged(entries, { groupBy: 'f-name', measure: 'f-points' });
  const { groups, other } = result.value;
  assert.equal(groups.length, 50);
  // Text groups are listed largest first, so the loss is last; sums 1 to 10 are the rest.
  assert.deepEqual(groups[0], { label: 'Name 59', value: 59 });
  assert.deepEqual(groups[49], { label: 'Name 60', value: -500 });
  assert.equal(other, 55);
});

test('a multi-select entry’s number is summed in each of its options, and once in the total', async () => {
  const result = await chart(
    [
      entry({ 'f-tags': cell.select(red, blue), 'f-points': cell.number('5') }),
      entry({ 'f-tags': cell.select(blue), 'f-points': cell.number('1') }),
    ],
    { groupBy: 'f-tags', measure: 'f-points' },
  );
  assert.deepEqual(result.value.groups, [
    { label: 'Red', value: 5 },
    { label: 'Blue', value: 6 },
  ]);
  // 5 + 1, not the groups' 5 + 6.
  assert.equal(result.value.total, 6);
  assert.equal(result.value.entries, 2);
});

test('an entry without a cell for the grouped field is "(empty)"', async () => {
  for (const groupBy of ['f-status', 'f-name', 'f-due']) {
    const without = entry();
    delete without.values[groupBy];
    const result = await chart([without], { groupBy });
    assert.deepEqual(result.value.groups, [{ label: '(empty)', value: 1 }], groupBy);
  }
});

test('a shortened label never ends in half a character', async () => {
  // 98 letters, then an emoji (two UTF-16 units) where the label is cut.
  const result = await chart(
    [entry({ 'f-name': cell.text(`${'x'.repeat(98)}😀 and more text`) })],
    {
      groupBy: 'f-name',
    },
  );
  const [{ label }] = result.value.groups;
  assert.equal(label, `${'x'.repeat(98)}…`);
  assert.equal(label.isWellFormed(), true);
});

test('sums round half away from zero, the same for gains and losses', async () => {
  const sum = async (...numbers) =>
    (
      await chart(
        numbers.map((n) => entry({ 'f-status': cell.select(open), 'f-points': cell.number(n) })),
        { measure: 'f-points' },
      )
    ).value.groups[0].value;
  assert.equal(await sum('1.005'), 1.01);
  assert.equal(await sum('0.125'), 0.13);
  assert.equal(await sum('-0.125'), -0.13);
  assert.equal(await sum('-1.005'), -1.01);
  assert.equal(await sum('0.1', '0.2'), 0.3);
  assert.equal(await sum('0.004'), 0);
  // A whole number or a sum of 16 digits is kept as the number holds it.
  assert.equal(await sum('1234567890123456'), 1234567890123456);
  assert.equal(await sum('12345678901234.56'), 12345678901234.56);
});

test('a sum is added up exactly, then rounded: a half cent rounds away from zero whatever was added', async () => {
  const summed = async (...numbers) => {
    const result = await chart(
      numbers.map((n) => entry({ 'f-status': cell.select(open), 'f-points': cell.number(n) })),
      { measure: 'f-points' },
    );
    assert.equal(result.ok, true, numbers.slice(0, 3).join());
    // The group holds every entry, so the total is the same sum.
    assert.ok(Object.is(result.value.total, result.value.groups[0].value), numbers.slice(0, 3));
    return result.value.groups[0].value;
  };
  // 2.005 - 2 is 0.005: a half cent, up to 0.01. Added as binary fractions it is 0.00499999….
  assert.equal(await summed('2.005', '-2'), 0.01);
  // -2 + 1.985 is -0.015: a half cent, away from zero to -0.02.
  assert.equal(await summed('-2', '1.985'), -0.02);
  // 250 times 0.005 is 1.25, with nothing left over.
  assert.equal(await summed(...Array.from({ length: 250 }, () => '0.005')), 1.25);
  // A large value and its opposite cancel exactly, whatever was added between them.
  assert.equal(await summed('1e21', '0.005', '-1e21'), 0.01);
  assert.equal(await summed('1E+21', '5e-3', '-1000000000000000000000'), 0.01);
  // 1.5e21 - 1e21 - 5e20 is nothing: a digit after the point moves with the exponent.
  assert.equal(await summed('1.5e21', '-1e21', '-5e20', '0.005'), 0.01);
  // 0.00000015 is 1.5e-7 as a number: far below a cent.
  assert.equal(await summed('1.5e-7', '0.0049', '0.0001'), 0.01);
  assert.equal(await summed('1.5e-7', '0.0049'), 0);
  // The sum is exact, the number returned the nearest one: past 2^46 numbers are more than a cent
  // apart, so 99,999,999,999,999.99 comes back as the number below it.
  assert.equal(
    await summed('33333333333333.33', '33333333333333.33', '33333333333333.33'),
    99999999999999.98,
  );
  // Zero is never negative: sums that cancel, a loss too small to show, and a zero written as one.
  for (const numbers of [['0.3', '-0.1', '-0.2'], ['-0.004'], ['-0'], ['-0.0', '0'], ['-1e-7']])
    assert.ok(Object.is(await summed(...numbers), 0), numbers.join());
});

test('1,000 half cents over four pages are exactly 5', async () => {
  const pages = Array.from({ length: 4 }, (_, page) =>
    entriesPage(
      Array.from({ length: 250 }, () =>
        entry({ 'f-status': cell.select(open), 'f-points': cell.number('0.005') }),
      ),
      page < 3 ? `c${page + 1}` : undefined,
    ),
  );
  const sdk = confluenceContract(...answers(...pages));
  const result = await registerResolvers({
    ...sdk,
    appContext: () => ({ environmentType: 'DEVELOPMENT' }),
  }).chart({ context: context(config({ measure: 'f-points' })) });
  sdk.assertDrained();
  // 1,000 × 0.005 = 5.
  assert.deepEqual(result.value.groups, [{ label: 'Open', value: 5 }]);
  assert.equal(result.value.total, 5);
  assert.equal(result.value.entries, 1000);
});

test('past 50 groups the rest is added up exactly too', async () => {
  // 50 names with 10 each are kept; "x" and "y", 0.004 each, are the rest: 0.008, shown as 0.01.
  // Each shows as 0 by itself, so a rest added from the values as shown would be 0.
  const entries = [
    ...Array.from({ length: 50 }, (_, i) =>
      entry({ 'f-name': cell.text(`n${i}`), 'f-points': cell.number('10') }),
    ),
    entry({ 'f-name': cell.text('x'), 'f-points': cell.number('0.004') }),
    entry({ 'f-name': cell.text('y'), 'f-points': cell.number('0.004') }),
  ];
  const result = await chart(entries, { groupBy: 'f-name', measure: 'f-points' });
  assert.equal(result.value.groups.length, 50);
  assert.equal(result.value.other, 0.01);
  // 500 + 0.008.
  assert.equal(result.value.total, 500.01);
  // A half cent in the rest rounds away from zero: 2.005 - 2 is 0.005.
  const half = await chart(
    [
      ...entries.slice(0, 50),
      entry({ 'f-name': cell.text('x'), 'f-points': cell.number('2.005') }),
      entry({ 'f-name': cell.text('y'), 'f-points': cell.number('-2') }),
    ],
    { groupBy: 'f-name', measure: 'f-points' },
  );
  assert.equal(half.value.other, 0.01);
});

test('text groups with the same sum as shown are ordered by label', async () => {
  // 0.1 + 0.2 is 0.30000000000000004 as a number: the same 0.3 on the page as alpha's.
  const result = await chart(
    [
      entry({ 'f-name': cell.text('zeta'), 'f-points': cell.number('0.1') }),
      entry({ 'f-name': cell.text('zeta'), 'f-points': cell.number('0.2') }),
      entry({ 'f-name': cell.text('alpha'), 'f-points': cell.number('0.3') }),
    ],
    { groupBy: 'f-name', measure: 'f-points' },
  );
  assert.deepEqual(result.value.groups, [
    { label: 'alpha', value: 0.3 },
    { label: 'zeta', value: 0.3 },
  ]);
});

test('a date outside the calendar is unreadable data, never a month of its own', async () => {
  for (const value of [
    '2025-13-01',
    '2025-00-10',
    '2025-02-00',
    '2025-02-32',
    '2025-02-30',
    '2025-02-29',
    '2025-04-31',
    '2025-11-071',
  ]) {
    const result = await chart([entry({ 'f-due': cell.date(value) })], { groupBy: 'f-due' });
    assert.deepEqual(result, { ok: false, error: 'Confluence returned unreadable data.' }, value);
  }
});

test('a real day groups by its month, a leap day and a time after it included', async () => {
  const result = await chart(
    ['2024-02-29', '2025-11-07T10:00:00Z', '2025-11-07 10:00', '2025-11-30+02:00'].map((value) =>
      entry({ 'f-due': cell.date(value) }),
    ),
    { groupBy: 'f-due' },
  );
  assert.deepEqual(result.value.groups, [
    { label: '2024-02', value: 1 },
    { label: '2025-11', value: 3 },
  ]);
});
