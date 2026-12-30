// The real src/config.tsx through the real @forge/react reconciler against a fake host bridge: what
// the macro's settings dialog loads, offers and saves.
import './support/typescript-loader.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { deferred, mount, ok, refused, tick } from './support/ui-render.mjs';
const { databaseIdOf } = await import('../src/client.ts');

const fields = {
  database: { id: '42', title: 'Requests' },
  fields: [
    { id: 'f-name', name: 'Name', type: 'text' },
    {
      id: 'f-status',
      name: 'Status',
      type: 'select',
      options: [
        { id: 'opt-open', label: 'Open' },
        { id: 'opt-done', label: 'Done' },
      ],
    },
    { id: 'f-points', name: 'Points', type: 'number' },
    { id: 'f-billable', name: 'Billable', type: 'checkbox' },
  ],
};
const saved = (config) => ({
  locale: 'en_GB',
  timezone: 'UTC',
  extension: { type: 'macro', config },
});
function select(ui, id) {
  const [node] = ui
    .all('Select')
    .filter((s) => s.props.inputId === id || String(s.props.inputId).endsWith(`-${id}`));
  assert.ok(node, `no select ${id}`);
  return node.props;
}
const offered = (ui, id) => select(ui, id).options.map((o) => o.label);
const chosen = (ui, id) => select(ui, id).value?.label ?? null;
async function pick(ui, id, label) {
  const props = select(ui, id);
  const option = props.options.find((o) => o.label === label);
  assert.ok(option, `no option ${label} in ${id}`);
  props.onChange(option);
  await tick();
}
/** The text of the dialog's alert regions, which screen readers announce when they appear. */
const alerts = (ui) =>
  ui
    .all('Box')
    .filter((b) => b.props.role === 'alert')
    .map((b) => ui.textOf(b))
    .join(' | ');
const submitted = (ui) => ui.hostCalls.filter((c) => c.cmd === 'submit').map((c) => c.data);

test('a database link or ID names the database; anything else names none', () => {
  for (const [text, id] of [
    ['42', '42'],
    [' 42 ', '42'],
    ['https://example.atlassian.net/wiki/spaces/OPS/database/44040193', '44040193'],
    ['https://example.atlassian.net/wiki/spaces/OPS/database/44040193?atlOrigin=x', '44040193'],
    ['https://example.atlassian.net/wiki/spaces/OPS/pages/44040193', null],
    ['042', null],
    ['42/../7', null],
    ['', null],
    // The largest ID Confluence takes is 9223372036854775807 (2^63 - 1); nothing past it is one.
    ['9223372036854775807', '9223372036854775807'],
    ['9223372036854775808', null],
    ['9999999999999999999', null],
    ['10000000000000000000', null],
    [
      'https://example.atlassian.net/wiki/spaces/OPS/database/9223372036854775807',
      '9223372036854775807',
    ],
    ['https://example.atlassian.net/wiki/spaces/OPS/database/9223372036854775808', null],
    ['https://example.atlassian.net/wiki/spaces/OPS/database/10000000000000000000', null],
    // Never the first digits of a longer number.
    ['https://example.atlassian.net/wiki/spaces/OPS/database/922337203685477580712', null],
  ])
    assert.equal(databaseIdOf(text), id, text);
});

test('a new macro loads fields for the pasted database and saves the choices', async () => {
  const ui = await mount('config.tsx', { answer: () => ok(fields), productContext: saved({}) });
  assert.equal(ui.count('fields'), 0);
  assert.equal(ui.button('Save').disabled, true);
  await ui.type('database', 'https://example.atlassian.net/wiki/spaces/OPS/database/42');
  await ui.press('Load fields');
  assert.deepEqual(ui.invokes, [{ name: 'fields', payload: { database: '42' } }]);
  assert.match(ui.text(), /Requests/);
  // A number can be summed but not grouped by; a text field can be grouped by.
  assert.deepEqual(offered(ui, 'group-by'), ['Name', 'Status', 'Billable']);
  assert.deepEqual(offered(ui, 'measure'), ['Count of entries', 'Sum of Points']);
  assert.deepEqual(offered(ui, 'display'), ['Table', 'Bar chart', 'Pie chart']);
  assert.equal(chosen(ui, 'group-by'), 'Name');

  await pick(ui, 'group-by', 'Status');
  await pick(ui, 'measure', 'Sum of Points');
  await pick(ui, 'display', 'Pie chart');
  await ui.type('title', '  Points by status ');
  await ui.press('Add filter');
  // Only select and checkbox fields can filter.
  assert.deepEqual(offered(ui, 'filter-field-0'), ['Status', 'Billable']);
  await pick(ui, 'filter-field-0', 'Billable');
  assert.deepEqual(offered(ui, 'filter-value-0'), ['Yes', 'No']);
  await pick(ui, 'filter-value-0', 'Yes');
  await ui.press('Add filter');
  // A field already filtered on isn't offered again.
  assert.deepEqual(offered(ui, 'filter-field-1'), ['Status']);
  assert.deepEqual(offered(ui, 'filter-value-1'), ['Open', 'Done']);
  await pick(ui, 'filter-value-1', 'Done');
  assert.deepEqual(
    ui.labels().filter((l) => l === 'Add filter'),
    [],
  );

  await ui.press('Save');
  assert.deepEqual(submitted(ui), [
    {
      config: {
        database: '42',
        groupBy: 'f-status',
        measure: 'f-points',
        display: 'pie',
        title: 'Points by status',
        filters: [
          { field: 'f-billable', value: 'true' },
          { field: 'f-status', value: 'opt-done' },
        ],
      },
    },
  ]);
});

test('editing a macro reloads its database and keeps choices it still has', async () => {
  const ui = await mount('config.tsx', {
    answer: () => ok(fields),
    productContext: saved({
      database: '42',
      groupBy: 'f-billable',
      measure: 'f-gone',
      display: 'bar',
      title: 'Kept',
      filters: [
        { field: 'f-status', value: 'opt-open' },
        { field: 'f-status-old', value: 'x' },
        { field: 'f-billable', value: 'maybe' },
      ],
    }),
  });
  assert.deepEqual(ui.invokes, [{ name: 'fields', payload: { database: '42' } }]);
  assert.equal(chosen(ui, 'group-by'), 'Billable');
  // A summed field that is gone falls back to a count; filters that no longer fit are dropped.
  assert.equal(chosen(ui, 'measure'), 'Count of entries');
  assert.equal(chosen(ui, 'display'), 'Bar chart');
  await ui.press('Save');
  assert.deepEqual(submitted(ui)[0].config, {
    database: '42',
    groupBy: 'f-billable',
    measure: 'count',
    display: 'bar',
    title: 'Kept',
    filters: [{ field: 'f-status', value: 'opt-open' }],
  });
});

test('a filter without a value stops Save, naming the filter; a removed filter is gone', async () => {
  const ui = await mount('config.tsx', {
    answer: () => ok(fields),
    productContext: saved({
      database: '42',
      groupBy: 'f-status',
      measure: 'count',
      display: 'table',
      title: '',
      filters: [{ field: 'f-billable', value: 'false' }],
    }),
  });
  await ui.press('Remove filter 1');
  await ui.press('Add filter');
  await ui.press('Add filter');
  await pick(ui, 'filter-value-0', 'Open');
  // The chart would count every entry while its editor believes it filtered.
  await ui.press('Save');
  assert.deepEqual(submitted(ui), []);
  assert.match(alerts(ui), /Choose a value for filter 2, or remove it\./);
  // The refusal goes once the filters change: it no longer describes them.
  await ui.press('Remove filter 2');
  assert.equal(alerts(ui), '');
  await ui.press('Add filter');
  await ui.press('Save');
  assert.match(alerts(ui), /Choose a value for filter 2, or remove it\./);
  await pick(ui, 'filter-value-1', 'Yes');
  assert.equal(alerts(ui), '');
  await ui.press('Remove filter 2');
  await ui.press('Save');
  assert.deepEqual(submitted(ui)[0].config.filters, [{ field: 'f-status', value: 'opt-open' }]);
});

test('the same problem met again is announced again, as a new alert', async () => {
  const ui = await mount('config.tsx', {
    answer: () => ok(fields),
    productContext: saved({ database: '42', groupBy: 'f-status' }),
  });
  await ui.press('Add filter');
  await ui.press('Save');
  const [first] = ui.all('SectionMessage');
  assert.ok(first);
  await ui.press('Save');
  const [again] = ui.all('SectionMessage');
  assert.match(alerts(ui), /Choose a value for filter 1, or remove it\./);
  // A screen reader announces content inserted into an alert region, not content left as it was:
  // the message must be a new one, not the first left in place.
  assert.notEqual(again.key, first.key);
});

test('a second database without a field to group by is announced again, as a new alert', async () => {
  const ui = await mount('config.tsx', {
    answer: (_name, payload) =>
      ok({
        database: { id: payload.database, title: `DB ${payload.database}` },
        fields: [{ id: 'f-points', name: 'Points', type: 'number' }],
      }),
    productContext: saved({}),
  });
  const note = () => ui.all('Text').find((t) => t.props.testId === 'config-no-groups');
  await ui.type('database', '42');
  await ui.press('Load fields');
  const first = note();
  assert.ok(first);
  await ui.type('database', '43');
  await ui.press('Load fields');
  assert.match(alerts(ui), /This database has no field a chart can group by\./);
  // The database's title is outside the alert region: the note is all a screen reader hears.
  assert.notEqual(note().key, first.key);
});

test('a select field without options can be grouped by but not filtered on', async () => {
  const bare = { id: 'f-stage', name: 'Stage', type: 'select', options: [] };
  const ui = await mount('config.tsx', {
    answer: () => ok({ ...fields, fields: [...fields.fields, bare] }),
    productContext: saved({ database: '42', groupBy: 'f-status' }),
  });
  assert.equal(offered(ui, 'group-by').includes('Stage'), true);
  await ui.press('Add filter');
  // A filter on it could never be given a value.
  assert.deepEqual(offered(ui, 'filter-field-0'), ['Status', 'Billable']);
});

test('at most three filters, however many fields could filter', async () => {
  const more = ['f-a', 'f-b', 'f-c'].map((id) => ({ id, name: id, type: 'checkbox' }));
  const ui = await mount('config.tsx', {
    answer: () => ok({ ...fields, fields: [...fields.fields, ...more] }),
    productContext: saved({ database: '42', groupBy: 'f-status' }),
  });
  for (let n = 0; n < 3; n++) await ui.press('Add filter');
  assert.equal(ui.labels().includes('Add filter'), false);
  assert.equal(ui.labels().filter((l) => l.startsWith('Remove filter')).length, 3);
});

test('saved choices the database no longer has are named when they are reset', async () => {
  const ui = await mount('config.tsx', {
    answer: () => ok(fields),
    productContext: saved({
      database: '42',
      groupBy: 'f-gone',
      measure: 'f-gone-too',
      display: 'bar',
      title: '',
      filters: [
        { field: 'f-status', value: 'opt-open' },
        { field: 'f-status-old', value: 'x' },
      ],
    }),
  });
  // One press of Save would publish a different chart: the dialog says what it changed.
  assert.equal(chosen(ui, 'group-by'), 'Name');
  assert.equal(chosen(ui, 'measure'), 'Count of entries');
  assert.match(
    alerts(ui),
    /^Group by and Measure were reset and a filter was removed: a field or option this chart used no longer exists\.$/,
  );

  const filtered = await mount('config.tsx', {
    answer: () => ok(fields),
    productContext: saved({
      database: '42',
      groupBy: 'f-status',
      filters: [
        { field: 'f-gone', value: 'x' },
        { field: 'f-status', value: 'opt-gone' },
        { field: 'f-billable', value: 'true' },
      ],
    }),
  });
  assert.equal(
    alerts(filtered),
    '2 filters were removed: a field or option this chart used no longer exists.',
  );
  // Loading again, with nothing more gone, has nothing left to say.
  await filtered.press('Load fields');
  assert.equal(alerts(filtered), '');

  const kept = await mount('config.tsx', {
    answer: () => ok(fields),
    productContext: saved({
      database: '42',
      groupBy: 'f-status',
      measure: 'f-gone',
      // A filter saved without a value was never one: it isn't counted as removed.
      filters: [
        { field: 'f-status', value: 'opt-open' },
        { field: 'f-billable', value: '' },
      ],
    }),
  });
  assert.equal(
    alerts(kept),
    'Measure was reset: a field or option this chart used no longer exists.',
  );

  // Nothing is said when every saved choice is still there, or for a database chosen afresh.
  let answer = fields;
  const same = await mount('config.tsx', {
    answer: () => ok(answer),
    productContext: saved({ database: '42', groupBy: 'f-status', measure: 'f-points' }),
  });
  assert.equal(alerts(same), '');
  answer = {
    database: { id: '43', title: 'Other' },
    fields: [{ id: 'f-kind', name: 'Kind', type: 'text' }],
  };
  await same.type('database', '43');
  await same.press('Load fields');
  assert.equal(chosen(same, 'group-by'), 'Kind');
  assert.equal(alerts(same), '');
  // No saved Group by: the first field is a first choice, not a replacement.
  const fresh = await mount('config.tsx', {
    answer: () => ok(fields),
    productContext: saved({ database: '42' }),
  });
  assert.equal(chosen(fresh, 'group-by'), 'Name');
  assert.equal(alerts(fresh), '');
});

test('a database typed but not loaded says why Save is off', async () => {
  const ui = await mount('config.tsx', { answer: () => ok(fields), productContext: saved({}) });
  await ui.type('database', '42');
  await ui.press('Load fields');
  assert.equal(alerts(ui), '');
  await ui.type('database', '99');
  assert.equal(ui.button('Save').disabled, true);
  assert.equal(alerts(ui), 'Select Load fields to use this database.');
  await ui.type('database', ' 42 ');
  assert.equal(alerts(ui), '');
  // Text that names no database has no fields to load: the hint would point nowhere.
  for (const text of ['', 'abc']) {
    await ui.type('database', text);
    assert.equal(alerts(ui), '', text);
  }
});

test('text that names no database clears the one shown, and each problem has its own place', async () => {
  const ui = await mount('config.tsx', {
    answer: () => ok({ ...fields, fields: [{ id: 'f-points', name: 'Points', type: 'number' }] }),
    productContext: saved({}),
  });
  await ui.type('database', '42');
  await ui.press('Load fields');
  assert.match(alerts(ui), /This database has no field a chart can group by\./);
  await ui.type('database', 'not a link');
  await ui.press('Load fields');
  // The database loaded before is no longer the one named: nothing of it stays on screen.
  assert.equal(alerts(ui), 'Paste a link to the database, or its ID.');
  assert.doesNotMatch(ui.text(), /Requests/);
  const ids = ui
    .all('Text')
    .map((t) => t.props.testId)
    .filter(Boolean);
  assert.equal(new Set(ids).size, ids.length, ids.join());
});

test('loading again leaves focus alone: only Add filter and Remove filter move it', async () => {
  const ui = await mount('config.tsx', {
    answer: () => ok(fields),
    productContext: saved({ database: '42', groupBy: 'f-status' }),
  });
  await ui.press('Add filter');
  await pick(ui, 'filter-value-0', 'Open');
  await ui.press('Load fields');
  const focused = [...ui.all('Select'), ...ui.all('Button')].filter((n) => n.props.autoFocus);
  assert.equal(focused.length, 0);
});

test('what cannot be loaded is said, and Save stays off', async () => {
  const unknown = await mount('config.tsx', {
    answer: () => ok(fields),
    productContext: saved({}),
  });
  await unknown.type('database', 'my database');
  await unknown.press('Load fields');
  assert.equal(unknown.count('fields'), 0);
  assert.match(alerts(unknown), /Paste a link to the database, or its ID\./);

  for (const [answer, message] of [
    [
      () =>
        refused("This database isn't available to you. It may be restricted, archived or deleted."),
      /This database isn't available to you\./,
    ],
    [
      () => {
        throw Error('socket hang up');
      },
      /The database's fields couldn't be loaded\. Try again\./,
    ],
    [() => ok({ database: fields.database, fields: 'x' }), /couldn't be loaded/],
    [
      () => ok({ ...fields, fields: [{ id: 'f-points', name: 'Points', type: 'number' }] }),
      /This database has no field a chart can group by\./,
    ],
  ]) {
    const ui = await mount('config.tsx', { answer, productContext: saved({}) });
    await ui.type('database', '42');
    await ui.press('Load fields');
    assert.match(alerts(ui), message);
    assert.doesNotMatch(ui.text(), /socket/);
    assert.equal(ui.button('Save').disabled, true);
  }
});

test('only the latest load sets the fields, whichever answers last', async () => {
  const first = deferred();
  const second = deferred();
  const ui = await mount('config.tsx', {
    answer: (_name, _payload, n) => (n === 1 ? first.promise : second.promise),
    productContext: saved({}),
  });
  await ui.type('database', '41');
  await ui.press('Load fields');
  await ui.type('database', '42');
  await ui.press('Load fields');
  second.resolve(ok(fields));
  await tick();
  first.resolve(ok({ database: { id: '41', title: 'Old database' }, fields: fields.fields }));
  await tick();
  assert.match(ui.text(), /Requests/);
  assert.doesNotMatch(ui.text(), /Old database/);
  await ui.press('Save');
  assert.equal(submitted(ui)[0].config.database, '42');
});

test('a database typed after loading another must be loaded before it can be saved', async () => {
  const ui = await mount('config.tsx', { answer: () => ok(fields), productContext: saved({}) });
  await ui.type('database', '42');
  await ui.press('Load fields');
  assert.equal(ui.button('Save').disabled, false);
  await ui.type('database', '99');
  assert.equal(ui.button('Save').disabled, true);
  await ui.type('database', 'https://example.atlassian.net/wiki/spaces/OPS/database/42');
  assert.equal(ui.button('Save').disabled, false);
});

test('loading the saved database again after a failed reload keeps the saved choices', async () => {
  const ui = await mount('config.tsx', {
    answer: (_name, _payload, n) =>
      n === 1 ? refused('Confluence is busy (HTTP 429). Try again later.') : ok(fields),
    productContext: saved({
      database: '42',
      groupBy: 'f-billable',
      measure: 'f-points',
      display: 'pie',
      title: '',
      filters: [{ field: 'f-status', value: 'opt-done' }],
    }),
  });
  assert.match(ui.text(), /busy/);
  await ui.press('Load fields');
  await ui.press('Save');
  assert.deepEqual(submitted(ui)[0].config, {
    database: '42',
    groupBy: 'f-billable',
    measure: 'f-points',
    display: 'pie',
    title: '',
    filters: [{ field: 'f-status', value: 'opt-done' }],
  });
});

test('Save can be pressed again when the host refuses the first', async () => {
  const ui = await mount('config.tsx', {
    answer: () => ok(fields),
    productContext: saved({ database: '42', groupBy: 'f-status' }),
    host: (cmd, _data, n) => {
      if (cmd === 'submit' && n === 1) throw Error('host refused');
      return undefined;
    },
  });
  await ui.press('Save');
  assert.equal(ui.button('Save').loading, false);
  assert.match(alerts(ui), /couldn't be saved/);
  await ui.press('Save');
  assert.equal(submitted(ui).length, 2);
});

test('Cancel closes the dialog without saving', async () => {
  const ui = await mount('config.tsx', { answer: () => ok(fields), productContext: saved({}) });
  await ui.press('Cancel');
  assert.deepEqual(ui.host, ['close']);
});

test('a link typed while another database loads keeps its problem in view', async () => {
  const first = deferred();
  const ui = await mount('config.tsx', { answer: () => first.promise, productContext: saved({}) });
  await ui.type('database', '42');
  await ui.press('Load fields');
  await ui.type('database', 'not a link');
  await ui.press('Load fields');
  first.resolve(ok(fields));
  await tick();
  assert.match(ui.text(), /Paste a link to the database, or its ID\./);
  assert.doesNotMatch(ui.text(), /Requests/);
});

test('Save runs once however often it is pressed, and nothing else runs while it saves', async () => {
  const saving = deferred();
  const ui = await mount('config.tsx', {
    answer: () => ok(fields),
    productContext: saved({ database: '42', groupBy: 'f-status' }),
    host: (cmd) => (cmd === 'submit' ? saving.promise : undefined),
  });
  await ui.pressTwice('Save');
  assert.equal(submitted(ui).length, 1);
  assert.equal(ui.button('Save').loading, true);
  assert.equal(ui.button('Cancel').disabled, true);
  assert.equal(ui.button('Load fields').disabled, true);
  saving.resolve(undefined);
  await tick();
});

test('every field has a label, and each Remove filter names its filter', async () => {
  const ui = await mount('config.tsx', {
    answer: () => ok(fields),
    productContext: saved({
      database: '42',
      groupBy: 'f-status',
      filters: [
        { field: 'f-billable', value: 'false' },
        { field: 'f-status', value: 'opt-open' },
      ],
    }),
  });
  const labelled = new Set(ui.all('Label').map((l) => String(l.props.labelFor)));
  const inputs = [
    ...ui.all('Select').map((s) => String(s.props.inputId)),
    ...ui.all('Textfield').map((t) => String(t.props.id)),
  ];
  // The database search, the link or ID, group by, measure, display, title and two filters' two.
  assert.equal(inputs.length, 10);
  for (const id of inputs) assert.ok(labelled.has(id), `no label for ${id}`);
  assert.deepEqual(
    ui.labels().filter((l) => l.startsWith('Remove')),
    ['Remove filter 1', 'Remove filter 2'],
  );
});

test('focus moves to the new filter after Add filter, and to Add filter after a removal', async () => {
  const ui = await mount('config.tsx', {
    answer: () => ok(fields),
    productContext: saved({ database: '42', groupBy: 'f-status' }),
  });
  await ui.press('Add filter');
  const focused = () =>
    [...ui.all('Select'), ...ui.all('Button')]
      .filter((n) => n.props.autoFocus)
      .map((n) => (n.type === 'Select' ? String(n.props.inputId) : ui.textOf(n)));
  assert.equal(focused().length, 1);
  assert.match(focused()[0], /filter-field-0$/);
  await ui.press('Add filter');
  // Two filterable fields: the Add filter button is gone, and focus is on the second filter.
  assert.equal(ui.labels().includes('Add filter'), false);
  assert.match(focused()[0], /filter-field-1$/);
  await ui.press('Remove filter 2');
  assert.deepEqual(focused(), ['Add filter']);
});

/** Types into the database search, then waits out the typing pause. */
function type(ui, text) {
  const [field] = ui.all('Textfield').filter((t) => String(t.props.id).endsWith('database-search'));
  assert.ok(field, 'no database search');
  field.props.onChange({ target: { value: text } });
}
async function find(ui, text) {
  type(ui, text);
  await tick();
  await new Promise((r) => setTimeout(r, 350));
  await tick();
}
/** The matches, as radio buttons: no host filter can hide one the search found. */
const radios = (ui) => ui.all('RadioGroup').filter((r) => r.props.name === 'database-matches');
const listed = (ui) => radios(ui)[0]?.props.options.map((o) => o.label) ?? [];
async function choose(ui, label) {
  const [group] = radios(ui);
  const option = group?.props.options.find((o) => o.label === label);
  assert.ok(option, `no match ${label}`);
  group.props.onChange({ target: { value: option.value } });
  await tick();
}
const statusText = (ui) =>
  ui
    .all('Box')
    .filter((b) => b.props.role === 'status')
    .map((b) => ui.textOf(b))
    .join(' | ');
const matches = {
  databases: [
    { id: '42', title: 'Requests', space: 'Operations' },
    { id: '43', title: 'Requests archive', space: '' },
  ],
  more: false,
};

test('more matches than the dialog lists are said under them, in the status region', async () => {
  const twenty = Array.from({ length: 20 }, (_, i) => ({
    id: String(100 + i),
    title: `Team OKRs ${i + 1}`,
    space: `Team ${i + 1}`,
  }));
  const note =
    "More databases match than the ones listed. Type more of the name to narrow them, or paste the database's link or ID.";
  const ui = await mount('config.tsx', {
    answer: (_name, payload) =>
      ok(
        payload.query === 'okrs'
          ? { databases: twenty, more: true }
          : { databases: twenty.slice(0, 3), more: false },
      ),
    productContext: saved({}),
  });
  await find(ui, 'okrs');
  assert.equal(listed(ui).length, 20);
  assert.equal(statusText(ui), note);
  // A status, not an alert: nothing went wrong.
  assert.equal(alerts(ui), '');
  // The note comes after the matches it describes.
  const order = [];
  const walk = (node) => {
    if (node.type === 'RadioGroup') order.push('matches');
    if (node.type === 'Box' && node.props.role === 'status') order.push('status');
    for (const child of node.children ?? []) walk(child);
  };
  walk(ui.doc);
  assert.deepEqual(order, ['matches', 'status']);
  // A search that lists every match says nothing more; nor does the next search while it runs.
  type(ui, 'okrs 1');
  await tick();
  assert.equal(statusText(ui), 'Searching…');
  await find(ui, 'okrs 1');
  assert.equal(listed(ui).length, 3);
  assert.equal(statusText(ui), '');
  // Back to the long list, then no text at all: the note goes with the matches.
  await find(ui, 'okrs');
  assert.equal(statusText(ui), note);
  await find(ui, '');
  assert.equal(statusText(ui), '');
});

test('more matches are said however few are listed, and never as no matches', async () => {
  const note =
    "More databases match than the ones listed. Type more of the name to narrow them, or paste the database's link or ID.";
  const one = [{ id: '42', title: 'Requests', space: 'Operations' }];
  const ui = await mount('config.tsx', {
    answer: (_name, payload) =>
      ok({ databases: payload.query === 'requ' ? one : [], more: payload.query !== 'none' }),
    productContext: saved({}),
  });
  await find(ui, 'requ');
  assert.equal(listed(ui).length, 1);
  assert.equal(statusText(ui), note);
  // Results Confluence returned but this app couldn't offer, with more behind them.
  await find(ui, 'odd');
  assert.equal(listed(ui).length, 0);
  assert.equal(statusText(ui), note);
  await find(ui, 'none');
  assert.equal(statusText(ui), 'No database you can view has a name like that.');
});

test('choosing another match and then the saved database again brings its saved choices back', async () => {
  const config = {
    database: '42',
    groupBy: 'f-billable',
    measure: 'f-points',
    display: 'pie',
    title: 'Billable points',
    filters: [{ field: 'f-status', value: 'opt-done' }],
  };
  const archive = {
    database: { id: '43', title: 'Requests archive' },
    fields: [{ id: 'f-kind', name: 'Kind', type: 'text' }],
  };
  const ui = await mount('config.tsx', {
    answer: (name, payload) =>
      name === 'databases' ? ok(matches) : ok(payload.database === '42' ? fields : archive),
    productContext: saved(config),
  });
  await find(ui, 'requ');
  await choose(ui, 'Requests archive');
  // Another database has none of the saved fields: its choices start afresh.
  assert.equal(chosen(ui, 'group-by'), 'Kind');
  await choose(ui, 'Requests (Operations)');
  // Back on the database the macro was saved with: the chart as saved, not a first-field default.
  assert.equal(chosen(ui, 'group-by'), 'Billable');
  assert.equal(chosen(ui, 'measure'), 'Sum of Points');
  assert.equal(chosen(ui, 'filter-field-0'), 'Status');
  assert.equal(chosen(ui, 'filter-value-0'), 'Done');
  assert.equal(alerts(ui), '');
  // One fields read per choice: the saved database when the dialog opened, the other, the saved.
  assert.deepEqual(
    ui.invokes.filter((i) => i.name === 'fields').map((i) => i.payload.database),
    ['42', '43', '42'],
  );
  await ui.press('Save');
  assert.deepEqual(submitted(ui), [{ config }]);
});

test('a database found by name loads its fields and is the one saved', async () => {
  const ui = await mount('config.tsx', {
    answer: (name) => (name === 'databases' ? ok(matches) : ok(fields)),
    productContext: saved({}),
  });
  await find(ui, '  requ ');
  assert.deepEqual(ui.invokes, [{ name: 'databases', payload: { query: 'requ' } }]);
  // The space tells apart databases with the same name; one without a space shows its name alone.
  assert.deepEqual(listed(ui), ['Requests (Operations)', 'Requests archive']);
  assert.equal(statusText(ui), '');
  await choose(ui, 'Requests (Operations)');
  assert.deepEqual(ui.invokes.at(-1), { name: 'fields', payload: { database: '42' } });
  // The chosen match stays chosen, and the link or ID field names it.
  assert.equal(radios(ui)[0].props.value, '42');
  assert.match(ui.text(), /Requests/);
  await ui.press('Save');
  assert.equal(submitted(ui)[0].config.database, '42');
});

/**
 * One of the dialog's text fields as Confluence's page shows it, as measured there: a field given a
 * `value` is put back to the last one the page received after each key, until the render that key
 * caused arrives. Here that render always arrives one key late, as on a slow machine. A field
 * without a `value` keeps what was typed, unless the dialog replaces it with a new field (another
 * key), which starts with its `defaultValue`. A real browser proves the same in the hosted journeys
 * DC-06 (title) and DC-10 (search).
 */
function hostField(ui, id) {
  const bridge = ui.bridge;
  const field = () => ui.all('Textfield').find((t) => String(t.props.id).endsWith(id));
  // A field the dialog doesn't show has no text: null.
  const rendered = () => {
    const { key = null, props = null } = field() ?? {};
    return { key, props: props && { ...props } };
  };
  const initial = ({ props }) => props && (props.value ?? props.defaultValue ?? '');
  const onItsWay = [];
  let received = rendered();
  let shown = initial(received);
  ui.bridge = (cmd, data) => {
    const answered = bridge(cmd, data);
    if (cmd === 'reconcile') onItsWay.push(rendered());
    return answered;
  };
  const show = () => {
    if (received.props && 'value' in received.props) shown = received.props.value;
  };
  const arrive = (count) => {
    for (const next of onItsWay.splice(0, count)) {
      if (next.key !== received.key) shown = initial(next);
      received = next;
      show();
    }
  };
  return {
    shown: () => shown,
    maxLength: () => received.props.maxLength,
    async press(key) {
      const before = onItsWay.length;
      shown = key === 'Backspace' ? shown.slice(0, -1) : shown + key;
      field().props.onChange({ target: { value: shown } });
      show();
      await new Promise((r) => setImmediate(r));
      arrive(before);
    },
    settle: () => arrive(onItsWay.length),
  };
}

test('typing faster than the dialog renders loses no letter of the search', async () => {
  const ui = await mount('config.tsx', {
    answer: (name) => (name === 'databases' ? ok(matches) : ok(fields)),
    productContext: saved({}),
  });
  const field = hostField(ui, 'database-search');
  assert.equal(field.maxLength(), 100);
  for (const key of 'work tracker') await field.press(key);
  await tick();
  await new Promise((r) => setTimeout(r, 350));
  await tick();
  field.settle();
  assert.equal(field.shown(), 'work tracker');
  assert.deepEqual(ui.invokes, [{ name: 'databases', payload: { query: 'work tracker' } }]);
  // The matches, choosing one and its fields arriving leave the text as typed.
  await choose(ui, 'Requests (Operations)');
  field.settle();
  assert.equal(field.shown(), 'work tracker');
  // Deleting it key by key clears the matches.
  for (let i = 0; i < 'work tracker'.length; i++) await field.press('Backspace');
  await tick();
  field.settle();
  assert.equal(field.shown(), '');
  assert.deepEqual(listed(ui), []);
});

test('a title typed faster than the dialog renders is shown and saved whole', async () => {
  const ui = await mount('config.tsx', {
    answer: (_name, payload) =>
      payload.database === '42' ? ok(fields) : refused("This database isn't available to you."),
    productContext: saved({ database: '42', groupBy: 'f-status', title: 'Open' }),
  });
  const field = hostField(ui, 'title');
  // It starts with the saved title, and its limit is the page's.
  assert.equal(field.shown(), 'Open');
  assert.equal(field.maxLength(), 200);
  for (const key of ' work by status') await field.press(key);
  field.settle();
  assert.equal(field.shown(), 'Open work by status');
  // Changing something else, or loading the same database again, leaves the text as typed.
  await pick(ui, 'measure', 'Sum of Points');
  await ui.press('Load fields');
  field.settle();
  assert.equal(field.shown(), 'Open work by status');
  // A refused load takes the choices away; back with the database, the title is still the one typed.
  await ui.type('database', '99');
  await ui.press('Load fields');
  field.settle();
  assert.equal(field.shown(), null);
  await ui.type('database', '42');
  await ui.press('Load fields');
  field.settle();
  assert.equal(field.shown(), 'Open work by status');
  await ui.press('Save');
  assert.equal(submitted(ui)[0].config.title, 'Open work by status');
});

test('the link field keeps every letter typed fast, and only a chosen database replaces them', async () => {
  const archive = { ...fields, database: { id: '43', title: 'Requests archive' } };
  const ui = await mount('config.tsx', {
    answer: (name, payload) =>
      name === 'databases' ? ok(matches) : ok(payload.database === '43' ? archive : fields),
    productContext: saved({ database: '42', groupBy: 'f-status' }),
  });
  const field = hostField(ui, 'database');
  // It starts with the saved database's ID.
  assert.equal(field.shown(), '42');
  for (let i = 0; i < 2; i++) await field.press('Backspace');
  const link = 'https://example.atlassian.net/wiki/spaces/OPS/database/43';
  for (const key of link) await field.press(key);
  field.settle();
  assert.equal(field.shown(), link);
  // Loading what was typed, and searching, leave the text as typed.
  await ui.press('Load fields');
  assert.equal(ui.invokes.at(-1).payload.database, '43');
  await find(ui, 'requ');
  field.settle();
  assert.equal(field.shown(), link);
  // Choosing a match puts its ID there, also after the field was edited away from that same match.
  await choose(ui, 'Requests (Operations)');
  field.settle();
  assert.equal(field.shown(), '42');
  await field.press('0');
  field.settle();
  assert.equal(field.shown(), '420');
  assert.equal(ui.button('Save').disabled, true);
  await choose(ui, 'Requests (Operations)');
  field.settle();
  assert.equal(field.shown(), '42');
  await ui.press('Save');
  assert.equal(submitted(ui)[0].config.database, '42');
});

test('Save and Load fields pressed before the last key is rendered use what the fields show', async () => {
  const ui = await mount('config.tsx', {
    answer: () => ok(fields),
    productContext: saved({ database: '42', groupBy: 'f-status', title: 'Open' }),
  });
  const input = (id) =>
    ui.all('Textfield').find((t) => String(t.props.id).endsWith(id)).props.onChange;
  // The buttons the page still holds: the ones rendered before the last keys.
  const save = ui.button('Save').node.props.onClick;
  const load = ui.button('Load fields').node.props.onClick;
  input('database')({ target: { value: '420' } });
  save();
  await tick();
  // The database shown isn't the one loaded any more: nothing is saved.
  assert.deepEqual(submitted(ui), []);
  load();
  await tick();
  assert.equal(ui.invokes.at(-1).payload.database, '420');
  input('database')({ target: { value: '42' } });
  input('title')({ target: { value: 'Open work' } });
  save();
  await tick();
  assert.equal(submitted(ui)[0].config.title, 'Open work');
});

test('a key pressed in the link field as the dialog replaces it is not taken for its text', async ({
  mock,
}) => {
  // The saved settings arrive after the dialog is drawn, and after a key was pressed in it.
  const context = deferred();
  const clone = mock.method(globalThis, 'structuredClone', (value) => value);
  const ui = await mount('config.tsx', {
    answer: (name) => (name === 'databases' ? ok(matches) : ok(fields)),
    productContext: context.promise,
  });
  clone.mock.restore();
  const field = hostField(ui, 'database');
  await field.press('9');
  field.settle();
  assert.equal(field.shown(), '9');
  context.resolve(saved({ database: '42', groupBy: 'f-status' }));
  await tick();
  field.settle();
  assert.equal(field.shown(), '42');
  assert.equal(ui.button('Save').disabled, false);
  // The field the page still shows when a match is chosen.
  const replaced = ui.all('Textfield').find((t) => String(t.props.id).endsWith('database'));
  await find(ui, 'requ');
  await choose(ui, 'Requests (Operations)');
  replaced.props.onChange({ target: { value: '429' } });
  await tick();
  field.settle();
  assert.equal(field.shown(), '42');
  assert.equal(ui.button('Save').disabled, false);
  await ui.press('Load fields');
  assert.equal(ui.invokes.at(-1).payload.database, '42');
});

test('the search waits for a pause in typing, and only the latest answer is shown', async () => {
  const first = deferred();
  const ui = await mount('config.tsx', {
    answer: (_name, payload) =>
      payload.query === 'r'
        ? first.promise
        : ok({ databases: [{ id: '44', title: 'Roadmap', space: 'Product' }], more: false }),
    productContext: saved({}),
  });
  // Keys typed in quick succession send one search, for the text at the pause.
  type(ui, 're');
  assert.equal(statusText(ui), 'Searching…');
  type(ui, 'roa');
  await find(ui, 'road');
  assert.deepEqual(ui.invokes, [{ name: 'databases', payload: { query: 'road' } }]);
  assert.deepEqual(listed(ui), ['Roadmap (Product)']);
  // A slow search for older text can't replace the matches for newer text.
  await find(ui, 'r');
  await find(ui, 'roadm');
  first.resolve(ok(matches));
  await tick();
  assert.deepEqual(listed(ui), ['Roadmap (Product)']);
  // Words in any order: every match the search found is listed, none filtered out here.
  const shuffled = await mount('config.tsx', {
    answer: () =>
      ok({ databases: [{ id: '45', title: 'Work tracker', space: 'Ops' }], more: false }),
    productContext: saved({}),
  });
  await find(shuffled, 'tracker-work');
  assert.deepEqual(listed(shuffled), ['Work tracker (Ops)']);
  // Clearing the text clears the matches without a search.
  const sent = ui.invokes.length;
  await find(ui, '');
  assert.equal(ui.invokes.length, sent);
  assert.deepEqual(listed(ui), []);
});

test('a search that finds nothing says so in a status region; a failed one in the alert region', async () => {
  const ui = await mount('config.tsx', {
    answer: (_name, payload) =>
      payload.query === 'none'
        ? ok({ databases: [], more: false })
        : refused('Confluence is busy (HTTP 429). Try again later.'),
    productContext: saved({}),
  });
  await find(ui, 'none');
  assert.equal(statusText(ui), 'No database you can view has a name like that.');
  assert.equal(alerts(ui), '');
  await find(ui, 'busy');
  assert.equal(alerts(ui), 'Confluence is busy (HTTP 429). Try again later.');
  assert.equal(statusText(ui), '');
  assert.deepEqual(listed(ui), []);
  // A later search's answer takes the failed search's alert away.
  await find(ui, 'none');
  assert.equal(alerts(ui), '');
  // But not another action's: a refused Load fields stays until that is done again.
  const loading = await mount('config.tsx', {
    answer: (name) =>
      name === 'fields'
        ? refused('You can’t view that database.')
        : ok({ databases: [], more: false }),
    productContext: saved({}),
  });
  await loading.type('database', '42');
  await loading.press('Load fields');
  await find(loading, 'none');
  assert.equal(alerts(loading), 'You can’t view that database.');
  // An answer of the wrong shape is a failure, never a list of what it held.
  const odd = await mount('config.tsx', {
    answer: (_name, payload) =>
      ok(
        payload.query === 'requ'
          ? { databases: [{ id: '../42', title: 'Requests', space: '' }], more: false }
          : // Matches without a word on whether there are more aren't known to be all of them.
            { databases: matches.databases },
      ),
    productContext: saved({}),
  });
  for (const text of ['requ', 'unsaid']) {
    await find(odd, text);
    assert.equal(alerts(odd), "The search couldn't be completed. Try again.", text);
    assert.deepEqual(listed(odd), [], text);
  }
});
