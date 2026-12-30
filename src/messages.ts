// Texts, limits and option values the resolver and both UI resources share, so all sides agree.

export const limits = {
  /** Entries read per request: the API's maximum. */
  pageSize: 250,
  /** Entry pages per chart: 5,000 entries. */
  entryPages: 20,
  /** Field pages per database: 1,000 fields, far above any real database. */
  fieldPages: 4,
  /** Groups the resolver returns; the rest are summed into "Other". */
  groups: 50,
  /** Filter conditions per chart. */
  filters: 3,
  /** The longest group label, field name, title or option label shown. */
  label: 100,
  /** The longest chart title an editor may set. */
  title: 200,
  /** The longest database ID: the digits of the largest one. */
  databaseId: 19,
  /** The longest field or option ID the API gives (UUIDs are 36). */
  fieldId: 64,
  /** The longest text the dialog's database search sends. */
  search: 100,
  /** The words of that text the search matches, common words aside; the rest are ignored. */
  searchWords: 5,
  /** Databases one search returns, best match first. */
  searchResults: 20,
} as const;

/** The largest database ID: Confluence takes a content ID as a 64-bit whole number. */
const largestDatabaseId = '9223372036854775807';
/**
 * Whether the text is a database ID: a whole number from 1 to the largest, with no leading zero.
 * The resolver and the dialog both ask here, so neither takes an ID the other refuses.
 */
export const isDatabaseId = (text: string) =>
  /^[1-9]\d*$/.test(text) &&
  (text.length < limits.databaseId ||
    // Numbers of the same length are in order as text.
    (text.length === limits.databaseId && text <= largestDatabaseId));

/** The most entries one chart reads: `pageSize` × `entryPages`. */
export const entryLimit = limits.pageSize * limits.entryPages;

export const displays = ['table', 'bar', 'pie'] as const;
export type Display = (typeof displays)[number];

/** Field types a chart can group by, and those a filter can test. */
export const groupTypes = ['select', 'checkbox', 'text', 'date'] as const;
export const filterTypes = ['select', 'checkbox'] as const;
export type GroupType = (typeof groupTypes)[number];
export type FilterType = (typeof filterTypes)[number];

/** The group of entries with no value, always listed last. */
export const emptyLabel = '(empty)';
/** The group that sums everything past the groups shown. */
export const otherLabel = 'Other';
export const checkboxLabels = { true: 'Yes', false: 'No' } as const;

export const notConfigured = 'Edit the macro and choose a database.';
export const unavailable =
  "This database isn't available to you. It may be restricted, archived or deleted.";
export const fieldRemoved =
  'A field or option this chart uses no longer exists. Edit the macro to choose another.';
export const invalidOptions = "This macro's settings aren't valid. Edit the macro to fix them.";
export const signIn = 'Sign in to Confluence to see this chart.';
export const unlicensed =
  'Database Charts for Confluence has no active subscription on this site. A site administrator can subscribe in Atlassian Administration.';
export const tooLarge = 'This database is too large for Confluence to return its entries.';
/** A database with fields past the pages read: a chart of some of its fields would mislead. */
export const tooManyFields = `This database has more fields than this app can read. It reads up to ${(limits.pageSize * limits.fieldPages).toLocaleString('en-US')}.`;
export const unreadable = 'Confluence returned unreadable data.';
/** A read Confluence didn't answer in time, with nothing to show yet. */
export const slow = 'Confluence is taking too long to answer. Try again.';
/** A pie of a sum where no group is above zero. */
export const nothingToDraw = 'No group has a positive total to draw.';

/** Refusals that reading again can't change: the macro shows them without "Try again". */
export const finalRefusals: readonly string[] = [
  unavailable,
  fieldRemoved,
  invalidOptions,
  signIn,
  unlicensed,
  tooLarge,
  tooManyFields,
];
