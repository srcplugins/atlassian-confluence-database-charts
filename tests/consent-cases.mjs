// Inputs for the shared needs-consent contract (tests/consent.test.mjs): what reaches each request
// the plugin makes as the user. Give every new resolver and exported function its inputs here, or
// an exemption with the reason.
import { database, entriesPage, fieldsPage } from './support/databases.mjs';

const config = {
  database: '42',
  groupBy: 'f-status',
  measure: 'count',
  display: 'table',
  title: '',
  filters: [],
};
export const context = { extension: { type: 'macro', content: { id: '7' }, config } };
// The answers walk each resolver to its last request: the database, its fields, then entries;
// the search makes one request.
const answers = [{ body: database }, { body: fieldsPage() }, { body: entriesPage([]) }];
export const resolvers = {
  chart: { answers },
  fields: { payload: { database: '42' }, answers },
  databases: { payload: { query: 'requ' }, answers: [{ body: { results: [] } }] },
};
