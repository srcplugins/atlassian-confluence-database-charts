// A chart of one Confluence database: the macro's settings (editor input, stored in the page), the
// database's fields and entries read as the viewer, grouped by one field and counted or summed.
// Everything the browser gets is a group label and a number; entries never leave the resolver.
import { RefusedError, UserError } from './shared/confluence.mjs';
import { isRecord } from './shared/response.mjs';
import type { Condition, Confluence } from './integration';
import {
  checkboxLabels,
  displays,
  emptyLabel,
  fieldRemoved,
  filterTypes,
  groupTypes,
  invalidOptions,
  isDatabaseId,
  limits,
  signIn,
  slow,
  tooManyFields,
  unavailable,
  unreadable,
  type Display,
  type FilterType,
  type GroupType,
} from './messages';
import { ExactSum } from './sum';
export { UserError };

const fieldId = /^[\w-]{1,64}$/;
const numberValue = /^-?\d+(\.\d+)?([eE][+-]?\d+)?$/;
const dateValue = /^(\d{4})-(\d{2})-(\d{2})(?!\d)/;
/** The month (`2026-12`) of text that starts with a day the calendar has, or null. */
function monthOf(value: string) {
  const [, year, month, day] = dateValue.exec(value) ?? [];
  if (!year || !month || !day) return null;
  const date = new Date(0);
  date.setUTCFullYear(Number(year), Number(month) - 1, Number(day));
  const real = date.getUTCMonth() === Number(month) - 1 && date.getUTCDate() === Number(day);
  return real ? `${year}-${month}` : null;
}

interface Option {
  id: string;
  label: string;
}

/** A field as the config dialog offers it: only the types a chart can use. */
export interface Field {
  id: string;
  name: string;
  type: GroupType | 'number';
  /** A select field's options, in the database's order. */
  options?: Option[];
}

/** A database a search found: its ID, its name and its space's name ('' when not given). */
/** The common English words Confluence's search leaves out of the index. */
const unindexed = new Set(
  'a an and are as at be but by for if in into is it no not of on or such that the their then there these they this to was will with'.split(
    ' ',
  ),
);

interface Found {
  id: string;
  title: string;
  space: string;
}

export interface Options {
  database: string;
  groupBy: string;
  /** `count`, or the ID of the number field to sum. */
  measure: string;
  display: Display;
  title: string;
  filters: Condition[];
}

interface Group {
  label: string;
  value: number;
}

export type Chart =
  | { state: 'unconfigured' }
  | {
      state: 'chart';
      database: string;
      title: string;
      display: Display;
      groupBy: string;
      /** The sum's field name, or null for a count. */
      sumOf: string | null;
      groups: Group[];
      /** What the groups past the limit add up to, or null when every group is listed. */
      other: number | null;
      /** Every entry read counted once (a count), or every entry's value summed once. */
      total: number;
      entries: number;
      /** True when the entry limit stopped the read. */
      partial: boolean;
    };

const invalid = () => new UserError(invalidOptions);
const malformed = () => new UserError(unreadable);
/** At most the label limit, cut between characters: never through an emoji's two halves. */
function bounded(text: string) {
  if (text.length <= limits.label) return text;
  const cut = text.slice(0, limits.label - 1);
  return `${/[\ud800-\udbff]$/.test(cut) ? cut.slice(0, -1) : cut}…`;
}
/** Text as one line in composed Unicode, so texts that look the same are the same. */
const collapsed = (text: string) => text.normalize('NFC').replace(/\s+/g, ' ').trim();
const plain = (text: string) => bounded(collapsed(text));
/**
 * A sum as the page shows it: the exact sum to two decimals, halves rounded away from zero (0.125
 * and -0.125 alike); a count is whole already. A sum past what a number holds is unreadable.
 */
function rounded(sum: ExactSum) {
  const value = sum.rounded();
  if (!Number.isFinite(value)) throw malformed();
  return value;
}

/** A database read that Confluence refused is unavailable: 404 means missing or denied alike. */
async function asViewer<T>(read: () => Promise<T>): Promise<T> {
  try {
    return await read();
  } catch (error) {
    if (error instanceof RefusedError) throw new UserError(unavailable);
    throw error;
  }
}

function requireViewer(context: unknown) {
  if (!isRecord(context) || typeof context.accountId !== 'string' || !context.accountId.trim())
    throw new UserError(signIn);
}

/** The macro's saved settings. None, or none naming a database, is the not-configured state. */
function readOptions(config: unknown): Options | null {
  if (config === undefined || config === null) return null;
  if (!isRecord(config)) throw invalid();
  if (config.database === undefined || config.database === '') return null;
  const { database, groupBy, measure, display, title = '', filters = [] } = config;
  if (
    typeof database !== 'string' ||
    !isDatabaseId(database) ||
    typeof groupBy !== 'string' ||
    !fieldId.test(groupBy) ||
    typeof measure !== 'string' ||
    (measure !== 'count' && !fieldId.test(measure)) ||
    !displays.includes(display as Display) ||
    typeof title !== 'string' ||
    title.length > limits.title ||
    !Array.isArray(filters) ||
    filters.length > limits.filters
  )
    throw invalid();
  const conditions = filters.map((f: unknown): Condition => {
    if (
      !isRecord(f) ||
      typeof f.field !== 'string' ||
      !fieldId.test(f.field) ||
      typeof f.value !== 'string' ||
      !fieldId.test(f.value)
    )
      throw invalid();
    return { field: f.field, value: f.value };
  });
  if (new Set(conditions.map((c) => c.field)).size !== conditions.length) throw invalid();
  return {
    database,
    groupBy,
    measure,
    display: display as Display,
    title: title.trim(),
    filters: conditions,
  };
}

/** The cursor of a page's `next` link, which must point back at the same collection. */
function nextCursor(links: unknown, path: string): string | undefined {
  if (!isRecord(links)) throw malformed();
  if (links.next === undefined) return undefined;
  if (typeof links.next !== 'string' || !links.next.startsWith(`${path}?`)) throw malformed();
  const cursor = new URL(links.next, 'https://confluence.invalid').searchParams.get('cursor');
  if (!cursor) throw malformed();
  return cursor;
}

/**
 * The cursor of the page after this one, or none on the last page. `meta.hasMore: false` ends the
 * read whatever the next link says; `true` without a link would be a short count taken as whole.
 * A page without `meta.hasMore` ends on its link alone.
 */
function nextPage(page: Record<string, unknown>, path: string): string | undefined {
  const cursor = nextCursor(page._links, path);
  if (page.meta === undefined) return cursor;
  if (!isRecord(page.meta)) throw malformed();
  const more = page.meta.hasMore;
  if (more === undefined) return cursor;
  if (typeof more !== 'boolean' || (more && !cursor)) throw malformed();
  return more ? cursor : undefined;
}

function readField(value: unknown): Field | null {
  if (
    !isRecord(value) ||
    typeof value.id !== 'string' ||
    typeof value.name !== 'string' ||
    typeof value.type !== 'string'
  )
    throw malformed();
  // A field with an ID this app can't send back safely, or of a type it can't chart, is skipped.
  if (!fieldId.test(value.id)) return null;
  const name = plain(value.name) || '(unnamed)';
  if (value.type === 'select') {
    const settings = isRecord(value.settings) ? value.settings : {};
    if (!Array.isArray(settings.options)) throw malformed();
    const options = settings.options.map((o: unknown) => {
      if (!isRecord(o) || typeof o.id !== 'string' || typeof o.label !== 'string')
        throw malformed();
      return { id: o.id, label: plain(o.label) || emptyLabel };
    });
    return {
      id: value.id,
      name,
      type: 'select',
      options: options.filter((o) => fieldId.test(o.id)),
    };
  }
  if (value.type === 'number' || (groupTypes as readonly string[]).includes(value.type))
    return { id: value.id, name, type: value.type as Field['type'] };
  return null;
}

/**
 * How long a chart reads entries before it stops with what it has: well inside Forge's 25-second
 * resolver limit, so a slow Confluence gives a partial chart, not a connection failure.
 */
const readBudget = 15_000;
/**
 * How long after its start a chart, or the dialog's fields, stops waiting for a read: Forge ends
 * the resolver at 25 seconds whatever it holds, and the page would show a connection failure.
 */
const readDeadline = 20_000;

/** A read Confluence didn't answer in time. */
class Late extends UserError {
  constructor() {
    super(slow);
  }
}

/** Starts a timer and returns what cancels it. */
type Timer = (ms: number, fire: () => void) => () => void;
const systemTimer: Timer = (ms, fire) => {
  const id = setTimeout(fire, ms);
  return () => clearTimeout(id);
};

export function createService({
  confluence,
  now = Date.now,
  timer = systemTimer,
}: {
  confluence: Confluence;
  now?: (() => number) | undefined;
  timer?: Timer | undefined;
}) {
  /** Waits for reads until the deadline, counted from now; one still unanswered then is `Late`. */
  function untilDeadline() {
    const started = now();
    return <T>(read: () => Promise<T>): Promise<T> =>
      new Promise<T>((resolve, reject) => {
        const cancel = timer(Math.max(started + readDeadline - now(), 0), () => reject(new Late()));
        read().then(
          (value) => {
            cancel();
            resolve(value);
          },
          (error: unknown) => {
            cancel();
            reject(error instanceof Error ? error : new Error('Read failed'));
          },
        );
      });
  }
  type InTime = ReturnType<typeof untilDeadline>;

  async function database(id: string, inTime: InTime) {
    const value = await inTime(() => asViewer(() => confluence.database(id)));
    if (!isRecord(value) || value.id !== id || typeof value.title !== 'string') throw malformed();
    return { id, title: plain(value.title) || '(untitled)' };
  }

  async function fields(id: string, inTime: InTime): Promise<Field[]> {
    const found: Field[] = [];
    let cursor: string | undefined;
    const seen = new Set<string>();
    for (let page = 0; ; page++) {
      // More fields than are read: the missing ones would look removed, or never be offered.
      if (page === limits.fieldPages) throw new UserError(tooManyFields);
      const value = await inTime(() => asViewer(() => confluence.fields(id, cursor)));
      if (!isRecord(value) || !Array.isArray(value.results)) throw malformed();
      for (const f of value.results) {
        const field = readField(f);
        if (field) found.push(field);
      }
      cursor = nextPage(value, `/wiki/api/v2/databases/${id}/fields`);
      if (!cursor) break;
      // A cursor given twice would list the same fields again.
      if (seen.has(cursor)) throw malformed();
      seen.add(cursor);
    }
    return found;
  }

  return {
    /**
     * The databases the editor can view whose names match the text typed in the config dialog,
     * best match first. Each word matches a word of the name, whole or by its start, in any order;
     * only letters and digits are sent, so the text can't change the query. `more` says Confluence
     * has matches past the ones listed, so the dialog never shows a first page as every match.
     */
    async databases(
      context: unknown,
      payload: unknown,
    ): Promise<{ databases: Found[]; more: boolean }> {
      requireViewer(context);
      if (
        !isRecord(payload) ||
        Object.keys(payload).length !== 1 ||
        typeof payload.query !== 'string' ||
        payload.query.length > limits.search
      )
        throw invalid();
      const words = payload.query
        .normalize('NFC')
        .toLocaleLowerCase()
        .split(/[^\p{L}\p{M}\p{N}]+/u)
        .filter(Boolean);
      if (!words.length) return { databases: [], more: false };
      // Confluence leaves common words out of its title index, so a clause for one finds nothing
      // (measured): they are dropped, and when nothing else was typed, matched as a beginning.
      // The word limit counts what is left, so common words never use it up.
      const kept = words.filter((w) => !unindexed.has(w));
      const clauses = kept.length
        ? kept.slice(0, limits.searchWords).map((w) => `(title ~ "${w}" or title ~ "${w}*")`)
        : words.slice(0, limits.searchWords).map((w) => `title ~ "${w}*"`);
      const cql = ['type = database', ...clauses].join(' and ');
      const value = await untilDeadline()(() => confluence.search(cql));
      if (!isRecord(value) || !Array.isArray(value.results)) throw malformed();
      // One page is read, of one result more than are listed: that result, or a link to a next
      // page, means more exist. The answer's `totalSize` isn't used: what it counts is unmeasured.
      const more =
        value.results.length > limits.searchResults ||
        (isRecord(value._links) && Boolean(value._links.next));
      const found = new Map<string, Found>();
      for (const result of value.results.slice(0, limits.searchResults)) {
        if (!isRecord(result) || !isRecord(result.content)) throw malformed();
        const { content } = result;
        // Anything but a database, or an ID this app couldn't read back, isn't offered.
        if (content.type !== 'database' || typeof content.id !== 'string') continue;
        if (!isDatabaseId(content.id) || found.has(content.id)) continue;
        if (typeof content.title !== 'string') throw malformed();
        const space = isRecord(result.resultGlobalContainer)
          ? result.resultGlobalContainer.title
          : undefined;
        found.set(content.id, {
          id: content.id,
          title: plain(content.title) || '(untitled)',
          space: typeof space === 'string' ? plain(space) : '',
        });
      }
      return { databases: [...found.values()], more };
    },

    /** The config dialog's view of a database: its title and the fields a chart can use. */
    async fields(context: unknown, payload: unknown) {
      requireViewer(context);
      if (
        !isRecord(payload) ||
        Object.keys(payload).length !== 1 ||
        typeof payload.database !== 'string' ||
        !isDatabaseId(payload.database)
      )
        throw invalid();
      const inTime = untilDeadline();
      const found = await database(payload.database, inTime);
      return { database: found, fields: await fields(found.id, inTime) };
    },

    async chart(context: unknown, payload?: unknown): Promise<Chart> {
      requireViewer(context);
      const started = now();
      const inTime = untilDeadline();
      if (payload !== undefined && (!isRecord(payload) || Object.keys(payload).length))
        throw invalid();
      const extension = isRecord(context) && isRecord(context.extension) ? context.extension : {};
      const options = readOptions(extension.config);
      if (!options) return { state: 'unconfigured' };

      const found = await database(options.database, inTime);
      const all = await fields(found.id, inTime);
      const byId = new Map(all.map((f) => [f.id, f]));
      const group = byId.get(options.groupBy);
      if (!group || group.type === 'number') throw new UserError(fieldRemoved);
      let sum: Field | null = null;
      if (options.measure !== 'count') {
        sum = byId.get(options.measure) ?? null;
        if (sum?.type !== 'number') throw new UserError(fieldRemoved);
      }
      for (const { field, value } of options.filters) {
        const f = byId.get(field);
        if (!f || !(filterTypes as readonly string[]).includes(f.type))
          throw new UserError(fieldRemoved);
        const type = f.type as FilterType;
        if (type === 'select' && !f.options?.some((o) => o.id === value))
          throw new UserError(fieldRemoved);
        if (type === 'checkbox' && value !== 'true' && value !== 'false')
          throw new UserError(fieldRemoved);
      }

      const tally = new Tally(group, sum);
      const path = `/wiki/api/v2/databases/${found.id}/entries`;
      let cursor: string | undefined;
      let partial = false;
      const seen = new Set<string>();
      const counted = new Set<string>();
      for (let page = 0; ; page++) {
        if (page === limits.entryPages || (page > 0 && now() - started >= readBudget)) {
          partial = true;
          break;
        }
        let value: unknown;
        try {
          value = await inTime(() =>
            asViewer(() => confluence.entries(found.id, options.filters, cursor)),
          );
        } catch (error) {
          // The pages already read are the chart; with none, the failure stands.
          if (!(error instanceof Late) || page === 0) throw error;
          partial = true;
          break;
        }
        if (!isRecord(value) || !Array.isArray(value.results)) throw malformed();
        if (value.results.length > limits.pageSize) throw malformed();
        for (const entry of value.results) {
          if (!isRecord(entry) || typeof entry.id !== 'string' || !entry.id) throw malformed();
          // An entry moved between pages while they were read is counted once.
          if (counted.has(entry.id)) continue;
          counted.add(entry.id);
          tally.add(entry);
        }
        cursor = nextPage(value, path);
        if (!cursor) break;
        // A cursor given twice would count the same entries again.
        if (seen.has(cursor)) throw malformed();
        seen.add(cursor);
      }
      const { groups, other } = tally.groups();
      return {
        state: 'chart',
        database: found.title,
        title: options.title,
        display: options.display,
        groupBy: group.name,
        sumOf: sum?.name ?? null,
        groups,
        other,
        total: rounded(tally.total),
        entries: tally.entries,
        partial,
      };
    },
  };
}

/** Counts or sums entries per group of one field. */
class Tally {
  entries = 0;
  readonly total = new ExactSum();
  /** Group key → label, value and its place in the field's own order. */
  private readonly found = new Map<string, { label: string; value: ExactSum; rank: number }>();

  private readonly field: Field;
  private readonly sum: Field | null;

  constructor(field: Field, sum: Field | null) {
    this.field = field;
    this.sum = sum;
  }

  add(entry: unknown) {
    if (!isRecord(entry) || !isRecord(entry.values)) throw malformed();
    // Read as a decimal once, however many groups the entry falls in.
    const amount = new ExactSum().add(this.sum ? this.amount(entry.values[this.sum.id]) : 1);
    this.entries++;
    this.total.add(amount);
    for (const [key, label, rank] of this.keys(entry.values[this.field.id])) {
      const current = this.found.get(key) ?? { label, value: new ExactSum(), rank };
      current.value.add(amount);
      this.found.set(key, current);
    }
  }

  /** A number field's value: unset adds nothing; anything but a decimal string is malformed. */
  private amount(cell: unknown): number {
    if (cell === undefined) return 0;
    if (!isRecord(cell) || cell.type !== 'number') throw malformed();
    if (cell.value === null) return 0;
    if (typeof cell.value !== 'string' || !numberValue.test(cell.value)) throw malformed();
    const n = Number(cell.value);
    if (!Number.isFinite(n)) throw malformed();
    return n;
  }

  /** The groups one entry falls in: [key, label, rank]. Empty values rank last. */
  private keys(cell: unknown): [string, string, number][] {
    const empty: [string, string, number][] = [['', emptyLabel, Infinity]];
    // The API treats an unset checkbox, a missing cell included, as unchecked.
    if (cell === undefined && this.field.type === 'checkbox')
      return [['n', checkboxLabels.false, 1]];
    if (cell === undefined) return empty;
    if (!isRecord(cell) || cell.type !== this.field.type) throw malformed();
    const value = cell.value;
    switch (this.field.type) {
      case 'select': {
        if (value === null) return empty;
        if (!Array.isArray(value)) throw malformed();
        if (!value.length) return empty;
        const order = this.field.options ?? [];
        const seen = new Set<string>();
        return value.flatMap((o: unknown): [string, string, number][] => {
          if (!isRecord(o) || typeof o.id !== 'string' || typeof o.label !== 'string')
            throw malformed();
          // A multi-select value counts once in each of its options.
          if (seen.has(o.id)) return [];
          seen.add(o.id);
          const index = order.findIndex((x) => x.id === o.id);
          const known = order[index];
          return [
            [
              `o:${o.id}`,
              known?.label ?? (plain(o.label) || emptyLabel),
              index < 0 ? order.length : index,
            ],
          ];
        });
      }
      case 'checkbox':
        // The API treats an unset checkbox as unchecked.
        if (value !== null && typeof value !== 'boolean') throw malformed();
        return value === true ? [['y', checkboxLabels.true, 0]] : [['n', checkboxLabels.false, 1]];
      case 'date': {
        if (value === null) return empty;
        const month = typeof value === 'string' ? monthOf(value) : null;
        if (!month) throw malformed();
        return [[`d:${month}`, month, 0]];
      }
      case 'text': {
        if (!('plain' in cell)) throw malformed();
        if (cell.plain === null) return empty;
        if (typeof cell.plain !== 'string') throw malformed();
        // Grouped by the whole text; only the label is shortened.
        const text = collapsed(cell.plain);
        return text ? [[`t:${text}`, bounded(text), 0]] : empty;
      }
      case 'number':
        // Never a group field: the chart refuses one before reading entries.
        throw malformed();
    }
  }

  /**
   * Groups in the field's own order: select options as the database lists them, Yes before No,
   * months in date order, text by size (largest first) then label. "(empty)" comes last, and is
   * listed even past the limit. Past the limit the groups furthest from zero are kept (of equal
   * ones, the first in the field's order) and the rest are summed as one value, so that value
   * never hides a group larger than one listed.
   */
  groups(): { groups: Group[]; other: number | null } {
    const empty = this.found.get('');
    // Compared as shown: two sums that read the same on the page are a tie.
    const sorted = [...this.found.entries()]
      .filter(([key]) => key !== '')
      .map(([, g]) => ({ ...g, shown: rounded(g.value) }))
      .sort((a, b) => {
        if (a.rank !== b.rank) return a.rank - b.rank;
        if (this.field.type === 'text' && a.shown !== b.shown) return b.shown - a.shown;
        return a.label < b.label ? -1 : a.label > b.label ? 1 : 0;
      });
    const room = empty ? limits.groups - 1 : limits.groups;
    const kept = new Set(
      [...sorted.keys()]
        .sort((a, b) => Math.abs(sorted[b]?.shown ?? 0) - Math.abs(sorted[a]?.shown ?? 0) || a - b)
        .slice(0, room),
    );
    const rest = sorted.filter((_, i) => !kept.has(i));
    return {
      groups: [
        ...sorted.filter((_, i) => kept.has(i)).map((g) => ({ label: g.label, value: g.shown })),
        ...(empty ? [{ label: empty.label, value: rounded(empty.value) }] : []),
      ],
      other: rest.length
        ? rounded(rest.reduce((sum, g) => sum.add(g.value), new ExactSum()))
        : null,
    };
  }
}
