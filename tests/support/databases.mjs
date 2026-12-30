// Synthetic Confluence databases API answers, in the shapes the published schema and the proof of
// concept on development show (spec, Verified APIs and Results): a database, its fields and pages
// of entries. Field IDs and option IDs are made up; only their shape matters.

const databaseId = '42';
export const base = `/wiki/api/v2/databases/${databaseId}`;
export const context = (config) => ({
  accountId: 'synthetic-user',
  extension: { type: 'macro', content: { id: '7', type: 'page' }, config },
});

export const database = { id: databaseId, type: 'database', title: 'Requests', spaceId: '9' };

const option = (id, label) => ({ id, label });
export const options = {
  open: option('opt-open', 'Open'),
  doing: option('opt-doing', 'In progress'),
  done: option('opt-done', 'Done'),
  red: option('opt-red', 'Red'),
  blue: option('opt-blue', 'Blue'),
};
const fields = [
  { id: 'f-name', name: 'Name', type: 'text', description: null, settings: {} },
  {
    id: 'f-status',
    name: 'Status',
    type: 'select',
    description: null,
    settings: { options: [options.open, options.doing, options.done] },
  },
  {
    id: 'f-tags',
    name: 'Tags',
    type: 'select',
    description: null,
    settings: { options: [options.red, options.blue] },
  },
  { id: 'f-points', name: 'Points', type: 'number', description: null, settings: {} },
  { id: 'f-billable', name: 'Billable', type: 'checkbox', description: null, settings: {} },
  {
    id: 'f-due',
    name: 'Due',
    type: 'date',
    description: null,
    settings: { includesTime: false },
  },
  { id: 'f-owner', name: 'Owner', type: 'user', description: null, settings: {} },
  { id: 'f-link', name: 'Link', type: 'hyperlink', description: null, settings: {} },
];

const links = (path, next) => ({
  base: 'https://example.atlassian.net/wiki',
  self: path,
  ...(next ? { next: `${path}?cursor=${next}&limit=250` } : {}),
});
export const fieldsPage = (results = fields, next) => ({
  results,
  _links: links(`${base}/fields`, next),
  meta: { pageSize: 250, hasMore: Boolean(next) },
});
export const entriesPage = (results, next) => ({
  results,
  _links: links(`${base}/entries`, next),
  meta: { pageSize: 250, hasMore: Boolean(next) },
});

/** Cell values by type, as the entries endpoint returns them. */
export const cell = {
  text: (plain) => ({ type: 'text', plain, rich: null }),
  select: (...chosen) => ({ type: 'select', value: chosen.length ? chosen : null }),
  number: (value) => ({ type: 'number', value }),
  checkbox: (value) => ({ type: 'checkbox', value }),
  date: (value) => ({ type: 'date', value }),
  user: (...accountIds) => ({
    type: 'user',
    value: accountIds.length ? accountIds.map((accountId) => ({ accountId })) : null,
  }),
};

let entries = 0;
/** An entry with every field set to empty except those given. */
export function entry(values = {}) {
  return {
    id: `entry-${++entries}`,
    databaseId,
    values: {
      'f-name': cell.text(null),
      'f-status': cell.select(),
      'f-tags': cell.select(),
      'f-points': cell.number(null),
      'f-billable': cell.checkbox(null),
      'f-due': cell.date(null),
      'f-owner': cell.user(),
      'f-link': { type: 'hyperlink', value: null },
      ...values,
    },
  };
}

/** The SDK answers for a chart: the database, its fields, then each page of entries. */
export const answers = (...pages) => [
  { body: database, expect: { path: base } },
  { body: fieldsPage(), expect: { path: `${base}/fields?limit=250` } },
  ...pages.map((body) => ({ body, expect: { path: new RegExp(`^${base}/entries\\?`) } })),
];

export const config = (more = {}) => ({
  database: databaseId,
  groupBy: 'f-status',
  measure: 'count',
  display: 'table',
  title: '',
  filters: [],
  ...more,
});
