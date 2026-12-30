import './support/typescript-loader.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { confluenceContract } from './support/confluence-contract.mjs';
import { licenseStates } from './support/license-states.mjs';
import { answers, config, context, entriesPage } from './support/databases.mjs';
const { registerResolvers } = await import('../src/resolvers.ts');

const refusal = /has no active subscription on this site\. A site administrator can subscribe/;

test('both resolvers run only for a licensed installation, and check before they read', async () => {
  for (const [state, app, allowed] of licenseStates)
    for (const [name, payload] of [
      ['chart', undefined],
      ['fields', { database: '42' }],
    ]) {
      const sdk = confluenceContract(...answers(entriesPage([])));
      const result = await registerResolvers({
        ...sdk,
        appContext: () => structuredClone(app),
      })[name]({ context: context(config()), payload });
      if (allowed) assert.equal(result.ok, true, state);
      else {
        assert.equal(result.ok, false, state);
        assert.match(result.error, refusal, state);
        assert.equal(sdk.calls.length, 0, state);
      }
    }
});
