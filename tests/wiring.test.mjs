// The deployed entry point, src/index.ts, with the real @forge/resolver dispatch and the real
// @forge/api over a fake Forge runtime. It pins what the other tests cannot, because they inject
// `appContext` and the SDK double: that each manifest handler exists, that the license checked is
// the one Forge reports for the invocation, and that the read leaves as the user with the exact
// paths. Keep it when the plugin grows: add each new handler and resolver here.
import './support/typescript-loader.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parse } from 'yaml';
import { licenseStates } from './support/license-states.mjs';
import { runtime } from './support/forge-entry.mjs';
import { cell, database, entriesPage, entry, fieldsPage, options } from './support/databases.mjs';

const manifest = parse(readFileSync(new URL('../manifest.yml', import.meta.url), 'utf8'));
const licensed = { environmentType: 'PRODUCTION', license: { active: true } };
const refusal = /has no active subscription on this site/;
// What Forge hands the function for the macro's `invoke('chart')`.
const invocation = {
  call: { functionKey: 'chart' },
  context: {
    extension: {
      type: 'macro',
      content: { id: '7', type: 'page' },
      config: {
        database: '42',
        groupBy: 'f-status',
        measure: 'count',
        display: 'table',
        title: '',
        filters: [{ field: 'f-billable', value: 'true' }],
      },
    },
  },
};
const signedIn = { principal: { accountId: 'synthetic-user' } };

// The runtime exists before the module loads, as in Forge.
runtime(licensed);
const handlers = await import('../src/index.ts');

test('every manifest function names an export of src/index.ts', () => {
  for (const fn of manifest.modules.function) {
    const [file, name] = fn.handler.split('.');
    assert.equal(file, 'index', fn.key);
    assert.equal(typeof handlers[name], 'function', `src/index.ts exports no ${name}`);
  }
});

test('the chart reads the database as the user, under the license Forge reports', async () => {
  for (const [state, app, allowed] of licenseStates) {
    const requests = runtime(
      app,
      { body: database },
      { body: fieldsPage() },
      { body: entriesPage([entry({ 'f-status': cell.select(options.done) })]) },
    );
    const result = await handlers.handler(structuredClone(invocation), signedIn);
    if (allowed) {
      assert.equal(result.ok, true, state);
      assert.deepEqual(result.value.groups, [{ label: 'Done', value: 1 }], state);
      const read = (path) => ({ provider: 'user', remote: 'confluence', path, method: 'GET' });
      assert.deepEqual(requests, [
        read('/wiki/api/v2/databases/42'),
        read('/wiki/api/v2/databases/42/fields?limit=250'),
        read('/wiki/api/v2/databases/42/entries?limit=250&filter%5Bf-billable%5D=eq%3Atrue'),
      ]);
    } else {
      assert.equal(result.ok, false, state);
      assert.match(result.error, refusal, state);
      assert.deepEqual(requests, [], state);
    }
  }
});

test('the database search leaves as the user, on the search path Confluence documents', async () => {
  const requests = runtime(licensed, {
    body: {
      results: [
        {
          content: { id: '42', type: 'database', title: 'Requests' },
          resultGlobalContainer: { title: 'Operations' },
        },
      ],
    },
  });
  const result = await handlers.handler(
    {
      call: { functionKey: 'databases', payload: { query: 'requ' } },
      context: { extension: { type: 'macro', content: { id: '7', type: 'page' } } },
    },
    signedIn,
  );
  assert.deepEqual(result, {
    ok: true,
    value: { databases: [{ id: '42', title: 'Requests', space: 'Operations' }], more: false },
  });
  assert.deepEqual(requests, [
    {
      provider: 'user',
      remote: 'confluence',
      path: '/wiki/rest/api/search?cql=type+%3D+database+and+%28title+%7E+%22requ%22+or+title+%7E+%22requ*%22%29&limit=21',
      method: 'GET',
    },
  ]);
});
