// The resolvers at the SDK boundary: what each reads, as whom, with which path, and what each
// refusal and failure becomes. Expected texts come from the spec's States and messages.
import './support/typescript-loader.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { confluenceContract } from './support/confluence-contract.mjs';
import { assertEnvelopeReader, assertResolversCalled } from './support/contracts.mjs';
import {
  answers,
  base,
  cell,
  config,
  context,
  database,
  entriesPage,
  entry,
  fieldsPage,
  options,
} from './support/databases.mjs';
const { registerResolvers: register } = await import('../src/resolvers.ts');
const { readChart, readDatabases, readFields } = await import('../src/client.ts');
// A development installation without a license object; tests/license.test.mjs covers every state.
const development = { environmentType: 'DEVELOPMENT' };
const registerResolvers = (sdk) => register({ ...sdk, appContext: () => development });

const unavailable =
  "This database isn't available to you. It may be restricted, archived or deleted.";
const invalidOptions = "This macro's settings aren't valid. Edit the macro to fix them.";
const fieldRemoved =
  'A field or option this chart uses no longer exists. Edit the macro to choose another.';
const get = (path) => ({
  actor: 'asUser',
  path,
  method: 'GET',
  headers: { Accept: 'application/json' },
});

test('the chart reads the database, its fields and every page of entries as the viewer', async () => {
  const sdk = confluenceContract(
    ...answers(
      entriesPage(
        [
          entry({ 'f-status': cell.select(options.open) }),
          entry({ 'f-status': cell.select(options.done) }),
        ],
        'page-2',
      ),
      entriesPage([entry({ 'f-status': cell.select(options.open) })]),
    ),
  );
  const result = await registerResolvers(sdk).chart({ context: context(config()) });
  assert.deepEqual(result, {
    ok: true,
    value: {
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
    },
  });
  assert.deepEqual(sdk.calls, [
    get(base),
    get(`${base}/fields?limit=250`),
    get(`${base}/entries?limit=250`),
    get(`${base}/entries?limit=250&cursor=page-2`),
  ]);
  sdk.assertDrained();
});

test('filters are sent to Confluence, on every page, so only matching entries are read', async () => {
  const filters = [
    { field: 'f-status', value: 'opt-done' },
    { field: 'f-billable', value: 'true' },
  ];
  const sdk = confluenceContract(
    ...answers(entriesPage([entry()], 'next-one'), entriesPage([entry()])),
  );
  const result = await registerResolvers(sdk).chart({ context: context(config({ filters })) });
  assert.equal(result.ok, true);
  const filter = 'filter%5Bf-status%5D=eq%3Aopt-done&filter%5Bf-billable%5D=eq%3Atrue';
  assert.deepEqual(
    sdk.calls.slice(2).map((c) => c.path),
    [`${base}/entries?limit=250&${filter}`, `${base}/entries?limit=250&cursor=next-one&${filter}`],
  );
});

test('a macro with no database chosen reads nothing', async () => {
  for (const saved of [undefined, null, {}, { database: '' }]) {
    const sdk = confluenceContract();
    assert.deepEqual(await registerResolvers(sdk).chart({ context: context(saved) }), {
      ok: true,
      value: { state: 'unconfigured' },
    });
    assert.equal(sdk.calls.length, 0);
  }
});

test('tampered or invalid settings and payloads are refused before any read', async () => {
  const tampered = [
    'not settings',
    config({ database: '../42' }),
    config({ database: '42/fields' }),
    config({ database: 'abc' }),
    config({ database: '0' }),
    config({ database: '1'.repeat(21) }),
    config({ database: 42 }),
    config({ groupBy: '../f' }),
    config({ groupBy: '' }),
    config({ groupBy: 'f'.repeat(65) }),
    config({ measure: 'f-points&x=1' }),
    config({ display: 'line' }),
    config({ title: 'T'.repeat(201) }),
    config({ filters: 'f-status' }),
    config({ filters: {} }),
    config({ filters: [{ field: 'f-status' }] }),
    config({ filters: [{ field: '../f', value: 'true' }] }),
    config({ filters: [{ field: 'f'.repeat(65), value: 'true' }] }),
    config({ filters: [{ field: 'f-status', value: 'eq:opt-done' }] }),
    config({ filters: [{ field: 'f-status', value: 'a,b' }] }),
    config({
      filters: [
        { field: 'f-status', value: 'opt-done' },
        { field: 'f-status', value: 'opt-open' },
      ],
    }),
    config({ filters: [1, 2, 3, 4].map((n) => ({ field: `f-${n}`, value: 'true' })) }),
  ];
  for (const saved of tampered) {
    const sdk = confluenceContract();
    const result = await registerResolvers(sdk).chart({ context: context(saved) });
    assert.deepEqual(result, { ok: false, error: invalidOptions }, JSON.stringify(saved));
    assert.equal(sdk.calls.length, 0);
  }
  // The chart takes nothing from the browser; the fields resolver only a database ID.
  for (const [name, payload] of [
    ['chart', { database: '43' }],
    ['chart', null],
    ['fields', undefined],
    ['fields', {}],
    ['fields', { database: '../42' }],
    ['fields', { database: '42', cursor: 'x' }],
    ['fields', { database: 42 }],
  ]) {
    const sdk = confluenceContract();
    const result = await registerResolvers(sdk)[name]({ context: context(config()), payload });
    assert.deepEqual(result, { ok: false, error: invalidOptions }, `${name} ${payload}`);
    assert.equal(sdk.calls.length, 0);
  }
});

test('a database ID is a whole number from 1 to 9223372036854775807, the largest Confluence takes', async () => {
  // 2^63 - 1 = 9223372036854775807, 19 digits. One more, a larger 19 digits and 20 digits are out.
  const largest = '9223372036854775807';
  const past = ['9223372036854775808', '9999999999999999999', '10000000000000000000'];
  const gone = { status: 404, body: { errors: [{ status: 404, code: 'DATABASE_NOT_FOUND' }] } };
  for (const [name, request] of [
    ['chart', (id) => ({ context: context(config({ database: id })) })],
    ['fields', (id) => ({ context: context(undefined), payload: { database: id } })],
  ]) {
    // The largest is asked of Confluence, which here has no such database.
    const sdk = confluenceContract(gone);
    assert.deepEqual(await registerResolvers(sdk)[name](request(largest)), {
      ok: false,
      error: unavailable,
    });
    assert.deepEqual(sdk.calls, [get(`/wiki/api/v2/databases/${largest}`)]);
    for (const id of past) {
      const none = confluenceContract();
      assert.deepEqual(
        await registerResolvers(none)[name](request(id)),
        { ok: false, error: invalidOptions },
        `${name} ${id}`,
      );
      assert.equal(none.calls.length, 0, `${name} ${id}`);
    }
  }

  // A search offers only databases the dialog could load.
  const cql = 'type = database and (title ~ "requests" or title ~ "requests*")';
  const sdk = confluenceContract({
    body: {
      results: [db(largest, 'Largest'), ...past.map((id) => db(id, 'Past'))].map((content) =>
        searchResult(content, 'Operations'),
      ),
    },
  });
  const found = await registerResolvers(sdk).databases({
    context: context(undefined),
    payload: { query: 'requests' },
  });
  assert.deepEqual(found, {
    ok: true,
    value: { databases: [{ id: largest, title: 'Largest', space: 'Operations' }], more: false },
  });
  assert.deepEqual(sdk.calls, [get(searchPath(cql))]);

  // The dialog reads the same IDs from the resolvers, and no others.
  const fields = (id) => ({ ok: true, value: { database: { id, title: 'Requests' }, fields: [] } });
  const matches = (id) => ({
    ok: true,
    value: { databases: [{ id, title: 'Requests', space: '' }], more: false },
  });
  assert.equal(readFields(fields(largest)).database.id, largest);
  assert.equal(readDatabases(matches(largest)).databases[0].id, largest);
  for (const id of past) {
    assert.throws(() => readFields(fields(id)), id);
    assert.throws(() => readDatabases(matches(id)), id);
  }
});

test('without a signed-in viewer nothing is read', async () => {
  for (const request of [null, {}, { context: { extension: { config: config() } } }]) {
    for (const name of ['chart', 'fields', 'databases']) {
      const sdk = confluenceContract();
      const result = await registerResolvers(sdk)[name]({
        ...request,
        payload: { database: '42' },
      });
      assert.deepEqual(result, { ok: false, error: 'Sign in to Confluence to see this chart.' });
      assert.equal(sdk.calls.length, 0);
    }
  }
});

test('a refusal at any read means the database is unavailable, and nothing about it is shown', async () => {
  for (const status of [401, 403, 404]) {
    for (const at of [0, 1, 2]) {
      const queue = answers(entriesPage([entry()])).slice(0, at + 1);
      queue[at] = { status, body: { errors: [{ status, code: 'DATABASE_NOT_FOUND' }] } };
      const sdk = confluenceContract(...queue);
      const result = await registerResolvers(sdk).chart({ context: context(config()) });
      assert.deepEqual(result, { ok: false, error: unavailable }, `${status} at ${at}`);
      sdk.assertDrained();
    }
  }
});

test('each other failure is reported as its own outcome, once, and never as an empty chart', async () => {
  for (const [response, expected] of [
    [{ status: 413 }, /^This database is too large for Confluence to return its entries\.$/],
    [{ status: 429 }, /^Confluence is busy \(HTTP 429\)\. Try again later\.$/],
    [{ status: 429, headers: { 'Retry-After': '120' } }, /Try again in 2 minutes\.$/],
    [{ status: 503 }, /^Confluence is unavailable \(HTTP 503\)\. Try again later\.$/],
    [{ status: 400 }, /^Confluence request failed \(HTTP 400\)\.$/],
    [{ invalidJson: true }, /^Confluence returned unreadable data\.$/],
    [Error('PRIVATE'), /^Confluence connection failed\. Try again\.$/],
    [{ body: null }, /^Confluence returned unreadable data\.$/],
    [{ body: { results: {} } }, /^Confluence returned unreadable data\.$/],
    [{ body: entriesPage([null]) }, /^Confluence returned unreadable data\.$/],
    // A page that doesn't say whether another follows is never taken as the last.
    [{ body: { results: [entry()] } }, /^Confluence returned unreadable data\.$/],
    [
      { body: entriesPage(Array.from({ length: 251 }, () => entry())) },
      /^Confluence returned unreadable data\.$/,
    ],
    // A next link that leaves the collection, or carries no cursor, is never followed.
    [
      { body: { ...entriesPage([entry()]), _links: { next: '/wiki/api/v2/pages?cursor=x' } } },
      /^Confluence returned unreadable data\.$/,
    ],
    [
      { body: { ...entriesPage([entry()]), _links: { next: `${base}/entries?limit=250` } } },
      /^Confluence returned unreadable data\.$/,
    ],
  ]) {
    const sdk = confluenceContract(...answers().slice(0, 2), response);
    const result = await registerResolvers(sdk).chart({ context: context(config()) });
    assert.equal(result.ok, false, JSON.stringify(response));
    assert.match(result.error, expected, JSON.stringify(response));
    assert.doesNotMatch(result.error, /PRIVATE/);
    assert.equal(sdk.calls.length, 3);
    sdk.assertDrained();
  }
  // The database read must be the database asked for.
  for (const body of [{ ...database, id: '43' }, { ...database, title: 7 }, null]) {
    const sdk = confluenceContract({ body });
    const result = await registerResolvers(sdk).chart({ context: context(config()) });
    assert.deepEqual(result, { ok: false, error: 'Confluence returned unreadable data.' });
  }
});

test('a field or option removed since the macro was set up is named as such, before entries are read', async () => {
  for (const saved of [
    config({ groupBy: 'f-gone' }),
    config({ groupBy: 'f-points' }),
    config({ measure: 'f-gone' }),
    config({ measure: 'f-status' }),
    config({ filters: [{ field: 'f-gone', value: 'true' }] }),
    config({ filters: [{ field: 'f-name', value: 'true' }] }),
    config({ filters: [{ field: 'f-status', value: 'opt-gone' }] }),
    config({ filters: [{ field: 'f-billable', value: 'yes' }] }),
  ]) {
    const sdk = confluenceContract(...answers());
    const result = await registerResolvers(sdk).chart({ context: context(saved) });
    assert.deepEqual(result, { ok: false, error: fieldRemoved }, JSON.stringify(saved));
    assert.equal(sdk.calls.length, 2);
    sdk.assertDrained();
  }
});

test('the entry limit stops the read after 20 pages, with a partial note and no 21st request', async () => {
  const pages = Array.from({ length: 20 }, (_, i) =>
    entriesPage([entry({ 'f-status': cell.select(options.doing) })], `c${i + 1}`),
  );
  const sdk = confluenceContract(...answers(...pages));
  const result = await registerResolvers(sdk).chart({ context: context(config()) });
  assert.equal(result.ok, true);
  assert.equal(result.value.partial, true);
  assert.equal(result.value.entries, 20);
  assert.deepEqual(result.value.groups, [{ label: 'In progress', value: 20 }]);
  assert.equal(sdk.calls.length, 22);
  assert.equal(sdk.calls[21].path, `${base}/entries?limit=250&cursor=c19`);
  sdk.assertDrained();
});

test('the fields resolver reads the database and every page of fields, and offers only chartable ones', async () => {
  const sdk = confluenceContract(
    { body: database },
    { body: fieldsPage(fieldsPage().results.slice(0, 4), 'more') },
    {
      body: fieldsPage([
        ...fieldsPage().results.slice(4),
        { id: 'bad id/..', name: 'Odd', type: 'text' },
      ]),
    },
  );
  const result = await registerResolvers(sdk).fields({
    context: context(undefined),
    payload: { database: '42' },
  });
  assert.deepEqual(result, {
    ok: true,
    value: {
      database: { id: '42', title: 'Requests' },
      fields: [
        { id: 'f-name', name: 'Name', type: 'text' },
        {
          id: 'f-status',
          name: 'Status',
          type: 'select',
          options: [
            { id: 'opt-open', label: 'Open' },
            { id: 'opt-doing', label: 'In progress' },
            { id: 'opt-done', label: 'Done' },
          ],
        },
        {
          id: 'f-tags',
          name: 'Tags',
          type: 'select',
          options: [
            { id: 'opt-red', label: 'Red' },
            { id: 'opt-blue', label: 'Blue' },
          ],
        },
        { id: 'f-points', name: 'Points', type: 'number' },
        { id: 'f-billable', name: 'Billable', type: 'checkbox' },
        { id: 'f-due', name: 'Due', type: 'date' },
      ],
    },
  });
  assert.deepEqual(
    sdk.calls.map((c) => c.path),
    [base, `${base}/fields?limit=250`, `${base}/fields?limit=250&cursor=more`],
  );
  // A database the editor can't see is unavailable to them too.
  const denied = confluenceContract({ status: 404 });
  assert.deepEqual(
    await registerResolvers(denied).fields({
      context: context(undefined),
      payload: { database: '42' },
    }),
    { ok: false, error: unavailable },
  );
});

test("Forge's missing-access error leaves both resolvers so Forge can prompt for access", async () => {
  // Shape from @forge/api: NeedsAuthenticationError sets this name (out/api/errors.js).
  const consent = Object.assign(new Error('Authentication Required'), {
    name: 'NEEDS_AUTHENTICATION_ERR',
  });
  for (const [name, request] of [
    ['chart', { context: context(config()) }],
    ['fields', { context: context(undefined), payload: { database: '42' } }],
    ['databases', { context: context(undefined), payload: { query: 'work' } }],
  ]) {
    const sdk = confluenceContract(consent);
    await assert.rejects(registerResolvers(sdk)[name](request), (error) => error === consent);
  }
});

test('the UI reads only well-formed envelopes', () => {
  const chart = {
    state: 'chart',
    database: 'Requests',
    title: 'Open work',
    display: 'bar',
    groupBy: 'Status',
    sumOf: 'Points',
    groups: [{ label: 'Open', value: 2.5 }],
    other: null,
    total: 2.5,
    entries: 1,
    partial: false,
  };
  assertEnvelopeReader(readChart, chart, { display: 'line' });
  assert.deepEqual(readChart({ ok: true, value: { state: 'unconfigured' } }), {
    state: 'unconfigured',
  });
  for (const invalid of [
    { groups: [{ label: '', value: 1 }] },
    { groups: [{ label: 'x', value: Infinity }] },
    { groups: Array.from({ length: 51 }, () => ({ label: 'x', value: 1 })) },
    { entries: 5001 },
    { entries: 1.5 },
    { sumOf: '' },
    { partial: 'no' },
    { database: 'D'.repeat(101) },
  ])
    assert.throws(() => readChart({ ok: true, value: { ...chart, ...invalid } }));

  const fields = {
    database: { id: '42', title: 'Requests' },
    fields: [
      { id: 'f-status', name: 'Status', type: 'select', options: [{ id: 'o', label: 'Open' }] },
      { id: 'f-points', name: 'Points', type: 'number' },
    ],
  };
  assertEnvelopeReader(readFields, fields, { database: { id: '../42', title: 'Requests' } });
  for (const invalid of [
    [{ id: 'f', name: 'N', type: 'user' }],
    [{ id: 'f/x', name: 'N', type: 'text' }],
    [{ id: 'f', name: 'N', type: 'select' }],
  ])
    assert.throws(() => readFields({ ok: true, value: { ...fields, fields: invalid } }));
});

test('the dialog reads only well-formed search answers', () => {
  const found = [{ id: '42', title: 'Requests', space: 'Operations' }];
  for (const more of [false, true])
    assert.deepEqual(readDatabases({ ok: true, value: { databases: found, more } }), {
      databases: found,
      more,
    });
  for (const invalid of [
    null,
    { databases: null, more: false },
    { databases: [{ id: '../42', title: 'Requests', space: '' }], more: false },
    { databases: [{ id: '42', title: '', space: '' }], more: false },
    { databases: [{ id: '42', title: 'Requests' }], more: false },
    {
      databases: Array.from({ length: 21 }, (_, i) => ({ id: `${i + 1}`, title: 'R', space: '' })),
      more: true,
    },
    // Whether there are more is said, never guessed.
    { databases: found },
    { databases: found, more: 'true' },
    { databases: found, more: 1 },
    { databases: found, more: null },
  ])
    assert.throws(() => readDatabases({ ok: true, value: invalid }), JSON.stringify(invalid));
  assert.throws(
    () => readDatabases({ ok: false, error: 'Controlled denial.' }),
    /Controlled denial/,
  );
});

test('every resolver has a UI caller', () => {
  assertResolversCalled(Object.keys(registerResolvers(confluenceContract())), [
    readFileSync(new URL('../src/macro.tsx', import.meta.url), 'utf8'),
    readFileSync(new URL('../src/config.tsx', import.meta.url), 'utf8'),
  ]);
});

test('a slow Confluence stops the read in time, with a partial note, before Forge ends it', async () => {
  const pages = Array.from({ length: 20 }, (_, i) =>
    entriesPage([entry({ 'f-status': cell.select(options.doing) })], `c${i + 1}`),
  );
  const sdk = confluenceContract(...answers(...pages));
  // Each request takes a second: the database, the fields and 13 entry pages fill 15 seconds.
  const result = await register({
    ...sdk,
    appContext: () => development,
    now: () => sdk.calls.length * 1000,
  }).chart({ context: context(config()) });
  assert.equal(result.ok, true);
  assert.equal(result.value.partial, true);
  assert.equal(result.value.entries, 13);
  assert.equal(sdk.calls.length, 15);
});

test('a next link that repeats a cursor is unreadable data, never a count of the same page twice', async () => {
  const sdk = confluenceContract(
    ...answers(
      entriesPage([entry({ 'f-status': cell.select(options.doing) })], 'c1'),
      entriesPage([entry({ 'f-status': cell.select(options.doing) })], 'c1'),
    ),
  );
  const result = await registerResolvers(sdk).chart({ context: context(config()) });
  assert.deepEqual(result, { ok: false, error: 'Confluence returned unreadable data.' });
  sdk.assertDrained();
});

test('a page whose meta says there is no more ends the read, whatever its next link says', async () => {
  const last = entriesPage([entry({ 'f-status': cell.select(options.done) })], 'c2');
  last.meta.hasMore = false;
  const sdk = confluenceContract(
    ...answers(entriesPage([entry({ 'f-status': cell.select(options.open) })], 'c1'), last),
  );
  const result = await registerResolvers(sdk).chart({ context: context(config()) });
  assert.equal(result.ok, true);
  assert.equal(result.value.entries, 2);
  assert.equal(result.value.partial, false);
  // No third read: the contract holds only these answers and refuses any other request.
  assert.equal(sdk.calls.length, 4);
  sdk.assertDrained();
});

test('a page whose meta says there is more but gives no next link is unreadable data, never a short count', async () => {
  const cut = entriesPage([entry({ 'f-status': cell.select(options.open) })]);
  cut.meta.hasMore = true;
  const sdk = confluenceContract(...answers(cut));
  const result = await registerResolvers(sdk).chart({ context: context(config()) });
  assert.deepEqual(result, { ok: false, error: 'Confluence returned unreadable data.' });
  sdk.assertDrained();
});

test("a page whose meta isn't an object, or whose hasMore isn't true or false, is unreadable data", async () => {
  for (const meta of [null, 'more', { hasMore: 'true' }, { hasMore: 1 }, { hasMore: null }]) {
    const page = { ...entriesPage([entry({ 'f-status': cell.select(options.open) })]), meta };
    const sdk = confluenceContract(...answers(page));
    const result = await registerResolvers(sdk).chart({ context: context(config()) });
    assert.deepEqual(
      result,
      { ok: false, error: 'Confluence returned unreadable data.' },
      JSON.stringify(meta),
    );
    sdk.assertDrained();
  }
  // A page without meta, or meta without hasMore, ends on its next link alone.
  for (const meta of [undefined, { pageSize: 250 }]) {
    const page = { ...entriesPage([entry({ 'f-status': cell.select(options.open) })]), meta };
    if (meta === undefined) delete page.meta;
    const sdk = confluenceContract(...answers(page));
    const result = await registerResolvers(sdk).chart({ context: context(config()) });
    assert.equal(result.ok, true, JSON.stringify(meta));
    assert.equal(result.value.entries, 1);
    sdk.assertDrained();
  }
});

test("a fields page whose meta says there is more but gives no next link is unreadable data, never a field list that's short", async () => {
  for (const [name, request] of [
    ['chart', { context: context(config()) }],
    ['fields', { context: context(undefined), payload: { database: '42' } }],
  ]) {
    for (const meta of [{ hasMore: true }, { hasMore: 'false' }, null]) {
      const page = { ...fieldsPage(fieldsPage().results.slice(0, 4)), meta };
      const sdk = confluenceContract({ body: database }, { body: page });
      const result = await registerResolvers(sdk)[name](request);
      assert.deepEqual(
        result,
        { ok: false, error: 'Confluence returned unreadable data.' },
        `${name} ${JSON.stringify(meta)}`,
      );
      sdk.assertDrained();
    }
  }
});

test('a fields page whose meta says there is no more ends the field list, whatever its next link says', async () => {
  const page = fieldsPage(fieldsPage().results, 'more');
  page.meta.hasMore = false;
  const sdk = confluenceContract({ body: database }, { body: page });
  const result = await registerResolvers(sdk).fields({
    context: context(undefined),
    payload: { database: '42' },
  });
  assert.equal(result.ok, true);
  assert.equal(sdk.calls.length, 2);
  sdk.assertDrained();
});

test('a database Confluence refuses as too large at its fields read says so, in the chart and the dialog', async () => {
  // Measured: past 1 MB Confluence answers 413 to the fields read before any entries read (DC-09).
  for (const [name, request] of [
    ['chart', { context: context(config()) }],
    ['fields', { context: context(undefined), payload: { database: '42' } }],
  ]) {
    const sdk = confluenceContract(
      { body: database },
      { status: 413, body: { errors: [{ status: 413, code: 'DATABASE_TOO_LARGE' }] } },
    );
    const result = await registerResolvers(sdk)[name](request);
    assert.deepEqual(
      result,
      { ok: false, error: 'This database is too large for Confluence to return its entries.' },
      name,
    );
    sdk.assertDrained();
  }
});

test('an entry returned on two pages (the database edited between reads) is counted once', async () => {
  const moved = entry({ 'f-status': cell.select(options.open) });
  const sdk = confluenceContract(
    ...answers(
      entriesPage([moved, entry({ 'f-status': cell.select(options.done) })], 'c1'),
      entriesPage([moved, entry({ 'f-status': cell.select(options.open) })]),
    ),
  );
  const result = await registerResolvers(sdk).chart({ context: context(config()) });
  assert.equal(result.ok, true);
  assert.equal(result.value.entries, 3);
  assert.deepEqual(result.value.groups, [
    { label: 'Open', value: 2 },
    { label: 'Done', value: 1 },
  ]);
  sdk.assertDrained();
});

test('an entry without an ID is unreadable data: it could not be told from one already counted', async () => {
  const anonymous = entry({ 'f-status': cell.select(options.open) });
  delete anonymous.id;
  const sdk = confluenceContract(...answers(entriesPage([anonymous])));
  const result = await registerResolvers(sdk).chart({ context: context(config()) });
  assert.deepEqual(result, { ok: false, error: 'Confluence returned unreadable data.' });
  sdk.assertDrained();
});

test('the settings dialog learns nothing of a database whose fields the editor is refused', async () => {
  // Confluence can answer the database read while it refuses the fields (measured: a new database).
  for (const status of [401, 403, 404]) {
    for (const queue of [
      [{ body: database }, { status }],
      [
        { body: database },
        { body: fieldsPage(fieldsPage().results.slice(0, 4), 'more') },
        { status },
      ],
    ]) {
      const sdk = confluenceContract(...queue);
      const result = await registerResolvers(sdk).fields({
        context: context(undefined),
        payload: { database: '42' },
      });
      assert.deepEqual(result, { ok: false, error: unavailable }, `${status} at ${queue.length}`);
      assert.doesNotMatch(JSON.stringify(result), /Requests|Status|Open/);
      sdk.assertDrained();
    }
  }
});

test('a fields page that repeats a cursor is unreadable data, never the same fields twice', async () => {
  for (const [name, request] of [
    ['chart', { context: context(config()) }],
    ['fields', { context: context(undefined), payload: { database: '42' } }],
  ]) {
    const sdk = confluenceContract(
      { body: database },
      { body: fieldsPage(fieldsPage().results.slice(0, 4), 'again') },
      { body: fieldsPage(fieldsPage().results.slice(4), 'again') },
    );
    const result = await registerResolvers(sdk)[name](request);
    assert.deepEqual(result, { ok: false, error: 'Confluence returned unreadable data.' }, name);
    sdk.assertDrained();
  }
});

test('a database with more fields than four pages hold is refused as such, never read as a partial field list', async () => {
  const tooManyFields =
    'This database has more fields than this app can read. It reads up to 1,000.';
  // Four full pages: Status (the field the chart groups by) on the first, 999 text fields after.
  const extra = Array.from({ length: 999 }, (_, i) => ({
    id: `f-extra-${i + 1}`,
    name: `Extra ${i + 1}`,
    type: 'text',
    description: null,
    settings: {},
  }));
  const thousand = [fieldsPage().results[1], ...extra];
  const pages = (after) =>
    [0, 1, 2, 3].map((page) => ({
      body: fieldsPage(
        thousand.slice(page * 250, page * 250 + 250),
        page < 3 ? `p${page + 2}` : after,
      ),
    }));
  const fieldPaths = [
    `${base}/fields?limit=250`,
    ...[2, 3, 4].map((page) => `${base}/fields?limit=250&cursor=p${page}`),
  ];
  for (const [name, request] of [
    ['fields', { context: context(undefined), payload: { database: '42' } }],
    ['chart', { context: context(config()) }],
  ]) {
    // Exactly 1,000 fields, and Confluence says there are no more: every one is read.
    const whole = confluenceContract(
      { body: database },
      ...pages(undefined),
      ...(name === 'chart'
        ? [{ body: entriesPage([entry({ 'f-status': cell.select(options.open) })]) }]
        : []),
    );
    const read = await registerResolvers(whole)[name](request);
    assert.equal(read.ok, true, name);
    if (name === 'fields') assert.equal(read.value.fields.length, 1000);
    else assert.deepEqual(read.value.groups, [{ label: 'Open', value: 1 }]);
    whole.assertDrained();

    // A fifth page waiting: the fields read are not all of them, so none are used.
    const cut = confluenceContract({ body: database }, ...pages('p5'));
    const result = await registerResolvers(cut)[name](request);
    assert.deepEqual(result, { ok: false, error: tooManyFields }, name);
    // No fifth fields page is asked for, and no entries are read.
    assert.deepEqual(
      cut.calls.map((c) => c.path),
      [base, ...fieldPaths],
      name,
    );
    cut.assertDrained();
  }
});

/**
 * An SDK whose request number `hung` (1-based) never answers. `late` stands in for the clock: the
 * service's timer, fired by hand once the hung request is out.
 */
function hanging(responses, hung) {
  const sdk = confluenceContract(...responses);
  const inner = sdk.api.asUser().requestConfluence;
  let requests = 0;
  const waiting = [];
  const reached = new Promise((resolve) => {
    sdk.api = {
      ...sdk.api,
      asUser: () => ({
        requestConfluence(path, init) {
          if (++requests !== hung) return inner(path, init);
          sdk.calls.push({ actor: 'asUser', path, ...init });
          resolve();
          return new Promise(() => undefined);
        },
      }),
    };
  });
  // Every timer armed ends cancelled or fired: none is left to run after the answer.
  const timers = { armed: 0, cancelled: 0, fired: 0 };
  const timer = (ms, fire) => {
    const armed = { ms, fire };
    waiting.push(armed);
    timers.armed++;
    return () => {
      const at = waiting.indexOf(armed);
      if (at < 0) return;
      waiting.splice(at, 1);
      timers.cancelled++;
    };
  };
  const late = async () => {
    await reached;
    await new Promise((r) => setImmediate(r));
    // Only the hung read's timer is still armed: the earlier reads cancelled theirs.
    assert.equal(waiting.length, 1);
    for (const { fire } of waiting.splice(0)) {
      timers.fired++;
      fire();
    }
  };
  return { sdk, timer, late, timers };
}

test('a read Confluence never answers ends in time: a partial chart of the pages read, or a failure to try again', async () => {
  const pages = Array.from({ length: 3 }, (_, i) =>
    entriesPage([entry({ 'f-status': cell.select(options.doing) })], `c${i + 1}`),
  );
  // The third entries page (the fifth request) never answers: the two pages read are the chart.
  const slow = hanging(answers(...pages).slice(0, 4), 5);
  const pending = register({
    ...slow.sdk,
    appContext: () => development,
    now: () => 4000,
    timer: slow.timer,
  }).chart({ context: context(config()) });
  // Each read is given what is left of 20 seconds from the chart's start.
  await slow.late();
  const result = await pending;
  assert.equal(result.ok, true);
  assert.equal(result.value.partial, true);
  assert.equal(result.value.entries, 2);
  assert.deepEqual(result.value.groups, [{ label: 'In progress', value: 2 }]);
  assert.equal(slow.sdk.calls.length, 5);
  // One timer per read: four cancelled when their reads answered, the fifth fired.
  assert.deepEqual(slow.timers, { armed: 5, cancelled: 4, fired: 1 });

  // Nothing read yet (the database, the fields or the first entries page): a failure, never an
  // empty chart; in the dialog too.
  for (const [name, request, hung] of [
    ['chart', { context: context(config()) }, 1],
    ['chart', { context: context(config()) }, 2],
    ['chart', { context: context(config()) }, 3],
    ['fields', { context: context(undefined), payload: { database: '42' } }, 2],
  ]) {
    const none = hanging(answers().slice(0, hung - 1), hung);
    const waitingFor = register({
      ...none.sdk,
      appContext: () => development,
      timer: none.timer,
    })[name](request);
    await none.late();
    assert.deepEqual(
      await waitingFor,
      { ok: false, error: 'Confluence is taking too long to answer. Try again.' },
      `${name} ${hung}`,
    );
    assert.deepEqual(
      none.timers,
      { armed: hung, cancelled: hung - 1, fired: 1 },
      `${name} ${hung}`,
    );
  }
});

test('each read gets what is left of 20 seconds, counted from the start of the chart', async () => {
  const given = [];
  const sdk = confluenceContract(...answers(entriesPage([entry()])));
  const result = await register({
    ...sdk,
    appContext: () => development,
    now: () => sdk.calls.length * 3000,
    timer: (ms) => {
      given.push(ms);
      return () => undefined;
    },
  }).chart({ context: context(config()) });
  assert.equal(result.ok, true);
  // The database read starts at 0 s, the fields at 3 s, the entries at 6 s.
  assert.deepEqual(given, [20_000, 17_000, 14_000]);
});

/** The search path for a CQL query, as Confluence's search endpoint takes it. */
// One more than the 20 a search lists, so a 21st result says there are more.
const searchPath = (cql) => `/wiki/rest/api/search?${new URLSearchParams({ cql, limit: '21' })}`;
const searchResult = (content, space = 'Operations') => ({
  content,
  title: content.title,
  resultGlobalContainer: { title: space, displayUrl: '/spaces/OPS' },
});
const db = (id, title) => ({ id, type: 'database', status: 'current', title });

test('the databases resolver searches database names as the editor, each word whole or by its start', async () => {
  const sdk = confluenceContract({
    body: {
      results: [
        searchResult(db('42', 'Work  tracker\n')),
        searchResult({ id: '7', type: 'page', title: 'Work tracker notes' }),
        searchResult(db('42', 'Work tracker')),
        searchResult(db('../9', 'Odd')),
        searchResult(db('43', 'Work tracker'), null),
        { content: db('44', 'Tracker of work') },
      ],
      size: 6,
    },
  });
  const result = await registerResolvers(sdk).databases({
    context: context(undefined),
    payload: { query: ' work, TR ' },
  });
  assert.deepEqual(result, {
    ok: true,
    value: {
      databases: [
        { id: '42', title: 'Work tracker', space: 'Operations' },
        { id: '43', title: 'Work tracker', space: '' },
        { id: '44', title: 'Tracker of work', space: '' },
      ],
      more: false,
    },
  });
  assert.deepEqual(sdk.calls, [
    get(
      searchPath(
        'type = database and (title ~ "work" or title ~ "work*") and (title ~ "tr" or title ~ "tr*")',
      ),
    ),
  ]);
});

test('only letters and digits of the search reach the query: quotes and operators are dropped', async () => {
  const sdk = confluenceContract({ body: { results: [] } });
  const result = await registerResolvers(sdk).databases({
    context: context(undefined),
    payload: { query: 'x" OR type = page or title ~ "b c d e' },
  });
  assert.deepEqual(result, { ok: true, value: { databases: [], more: false } });
  // In lower case, without the words Confluence doesn't index (an OR typed is a word, never an
  // operator), then five words at most: x, type, page, title, b, and not c, d or e.
  assert.deepEqual(sdk.calls, [
    get(
      searchPath(
        [
          'type = database',
          ...['x', 'type', 'page', 'title', 'b'].map((w) => `(title ~ "${w}" or title ~ "${w}*")`),
        ].join(' and '),
      ),
    ),
  ]);
  // Only such words: each is matched as the beginning of a word, which the index has.
  const common = confluenceContract({ body: { results: [] } });
  await registerResolvers(common).databases({
    context: context(undefined),
    payload: { query: 'The in' },
  });
  assert.equal(
    common.calls[0].path,
    searchPath('type = database and title ~ "the*" and title ~ "in*"'),
  );
  // Text without a letter or digit searches nothing.
  const none = confluenceContract();
  assert.deepEqual(
    await registerResolvers(none).databases({
      context: context(undefined),
      payload: { query: ' "-*" ' },
    }),
    { ok: true, value: { databases: [], more: false } },
  );
  assert.equal(none.calls.length, 0);
  // Words in other scripts are words too.
  const accented = confluenceContract({ body: { results: [] } });
  await registerResolvers(accented).databases({
    context: context(undefined),
    payload: { query: 'Café Ü' },
  });
  assert.equal(
    accented.calls[0].path,
    searchPath(
      'type = database and (title ~ "café" or title ~ "café*") and (title ~ "ü" or title ~ "ü*")',
    ),
  );
});

test('the five words searched are the first five Confluence indexes: common words are left out first', async () => {
  const sent = async (query) => {
    const sdk = confluenceContract({ body: { results: [] } });
    await registerResolvers(sdk).databases({ context: context(undefined), payload: { query } });
    assert.equal(sdk.calls.length, 1, query);
    return sdk.calls[0].path;
  };
  const either = (...words) =>
    ['type = database', ...words.map((w) => `(title ~ "${w}" or title ~ "${w}*")`)].join(' and ');
  // Five common words come first: the sixth is the only one Confluence can match.
  assert.equal(await sent('this is not to be confused'), searchPath(either('confused')));
  // Of seven indexed words among common ones, the first five are searched, in the order typed.
  assert.equal(
    await sent('the one of two in three a four an five six seven'),
    searchPath(either('one', 'two', 'three', 'four', 'five')),
  );
  // Only common words: the first five, each as the beginning of a word.
  assert.equal(
    await sent('the of in a an and are'),
    searchPath(
      ['type = database', ...['the', 'of', 'in', 'a', 'an'].map((w) => `title ~ "${w}*"`)].join(
        ' and ',
      ),
    ),
  );
});

test('a search says whether Confluence has more matches than the ones listed', async () => {
  const twenty = Array.from({ length: 20 }, (_, i) =>
    searchResult(db(String(100 + i), `Team OKRs ${i + 1}`)),
  );
  const another = searchResult(db('200', 'Team OKRs 21'));
  const links = { base: 'https://example.atlassian.net/wiki', context: '/wiki' };
  const next = '/rest/api/search?cql=type+%3D+database&cursor=c1&limit=21';
  for (const [name, body, more, listed] of [
    ['every match listed', { results: twenty.slice(0, 3), totalSize: 3, _links: links }, false, 3],
    ['exactly 20 matches', { results: twenty, totalSize: 20, _links: links }, false, 20],
    // The 21st result asked for is there: the first 20 are listed, and more exist.
    ['a 21st match', { results: [...twenty, another], _links: links }, true, 20],
    ['a 21st match and no links', { results: [...twenty, another] }, true, 20],
    ['a next link', { results: twenty, totalSize: 20, _links: { ...links, next } }, true, 20],
    ['a next link after 3 results', { results: twenty.slice(0, 3), _links: { next } }, true, 3],
    // The total says nothing by itself: what it counts for this user is unmeasured.
    ['a total above the results', { results: twenty.slice(0, 3), totalSize: 5 }, false, 3],
    ['a total above a full list', { results: twenty, totalSize: 57, _links: links }, false, 20],
    ['no total and no links', { results: twenty.slice(0, 3) }, false, 3],
  ]) {
    const sdk = confluenceContract({ body });
    const result = await registerResolvers(sdk).databases({
      context: context(undefined),
      payload: { query: 'okrs' },
    });
    assert.equal(result.ok, true, name);
    assert.equal(result.value.more, more, name);
    assert.equal(result.value.databases.length, listed, name);
  }
});

test('the databases resolver takes only a search text of at most 100 characters', async () => {
  for (const payload of [
    undefined,
    {},
    { query: 42 },
    { query: 'a'.repeat(101) },
    { query: 'a', database: '42' },
  ]) {
    const sdk = confluenceContract();
    const result = await registerResolvers(sdk).databases({ context: context(undefined), payload });
    assert.deepEqual(result, { ok: false, error: invalidOptions }, JSON.stringify(payload));
    assert.equal(sdk.calls.length, 0);
  }
});

test('a refused, failed or malformed search is said, never an empty list', async () => {
  for (const [answer, error] of [
    [{ status: 403 }, 'Confluence refused the request (HTTP 403). Check your Confluence access.'],
    [{ status: 503 }, 'Confluence is unavailable (HTTP 503). Try again later.'],
    [{ body: { size: 0 } }, 'Confluence returned unreadable data.'],
    [{ body: { results: [{ title: 'No content' }] } }, 'Confluence returned unreadable data.'],
    [
      { body: { results: [{ content: { id: '42', type: 'database' } }] } },
      'Confluence returned unreadable data.',
    ],
  ]) {
    const sdk = confluenceContract(answer);
    const result = await registerResolvers(sdk).databases({
      context: context(undefined),
      payload: { query: 'work' },
    });
    assert.deepEqual(result, { ok: false, error }, JSON.stringify(answer));
  }
});
