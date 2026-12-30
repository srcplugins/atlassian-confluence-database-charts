// Readers for resolver responses: the UI renders only values of the expected shape.
import { displays, entryLimit, isDatabaseId, limits, type Display } from './messages';
import { isRecord, isText, unwrapResponse } from './shared/response.mjs';

export interface Group {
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
      sumOf: string | null;
      groups: Group[];
      other: number | null;
      total: number;
      entries: number;
      partial: boolean;
    };

interface Option {
  id: string;
  label: string;
}

export interface Field {
  id: string;
  name: string;
  type: 'select' | 'checkbox' | 'text' | 'date' | 'number';
  options?: Option[];
}

export interface DatabaseFields {
  database: { id: string; title: string };
  fields: Field[];
}

const invalid = () => Error('Invalid response');
const isLabel = (value: unknown): value is string =>
  isText(value, limits.label) && value.trim() !== '';
const isId = (value: unknown): value is string =>
  isText(value, limits.fieldId) && /^[\w-]+$/.test(value);
const isAmount = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value);
const isCount = (value: unknown, max: number): value is number =>
  typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= max;

function readGroup(value: unknown): Group {
  if (!isRecord(value) || !isLabel(value.label) || !isAmount(value.value)) throw invalid();
  return { label: value.label, value: value.value };
}

/** The `chart` resolver's answer. A malformed envelope or value throws. */
export function readChart(response: unknown): Chart {
  const value = unwrapResponse(response);
  if (!isRecord(value)) throw invalid();
  if (value.state === 'unconfigured') return { state: 'unconfigured' };
  if (
    value.state !== 'chart' ||
    !isLabel(value.database) ||
    !isText(value.title, limits.title) ||
    !displays.includes(value.display as Display) ||
    !isLabel(value.groupBy) ||
    (value.sumOf !== null && !isLabel(value.sumOf)) ||
    !Array.isArray(value.groups) ||
    value.groups.length > limits.groups ||
    (value.other !== null && !isAmount(value.other)) ||
    !isAmount(value.total) ||
    !isCount(value.entries, entryLimit) ||
    typeof value.partial !== 'boolean'
  )
    throw invalid();
  return {
    state: 'chart',
    database: value.database,
    title: value.title,
    display: value.display as Display,
    groupBy: value.groupBy,
    sumOf: value.sumOf,
    groups: value.groups.map(readGroup),
    other: value.other,
    total: value.total,
    entries: value.entries,
    partial: value.partial,
  };
}

function readField(value: unknown): Field {
  if (
    !isRecord(value) ||
    !isId(value.id) ||
    !isLabel(value.name) ||
    !['select', 'checkbox', 'text', 'date', 'number'].includes(value.type as string)
  )
    throw invalid();
  const field: Field = { id: value.id, name: value.name, type: value.type as Field['type'] };
  if (value.type === 'select') {
    if (!Array.isArray(value.options)) throw invalid();
    field.options = value.options.map((o: unknown) => {
      if (!isRecord(o) || !isId(o.id) || !isLabel(o.label)) throw invalid();
      return { id: o.id, label: o.label };
    });
  }
  return field;
}

/** The `fields` resolver's answer. A malformed envelope or value throws. */
export function readFields(response: unknown): DatabaseFields {
  const value = unwrapResponse(response);
  if (
    !isRecord(value) ||
    !isRecord(value.database) ||
    typeof value.database.id !== 'string' ||
    !isDatabaseId(value.database.id) ||
    !isLabel(value.database.title) ||
    !Array.isArray(value.fields)
  )
    throw invalid();
  return {
    database: { id: value.database.id, title: value.database.title },
    fields: value.fields.map(readField),
  };
}

export interface FoundDatabase {
  id: string;
  title: string;
  /** The space's name, or '' when Confluence didn't give one. */
  space: string;
}

/**
 * The `databases` resolver's answer: the matches, and whether Confluence has more than these.
 * A malformed envelope or value throws.
 */
export function readDatabases(response: unknown): { databases: FoundDatabase[]; more: boolean } {
  const value = unwrapResponse(response);
  if (
    !isRecord(value) ||
    !Array.isArray(value.databases) ||
    value.databases.length > limits.searchResults ||
    typeof value.more !== 'boolean'
  )
    throw invalid();
  const databases = value.databases.map((d: unknown) => {
    if (
      !isRecord(d) ||
      typeof d.id !== 'string' ||
      !isDatabaseId(d.id) ||
      !isLabel(d.title) ||
      !isText(d.space, limits.label)
    )
      throw invalid();
    return { id: d.id, title: d.title, space: d.space };
  });
  return { databases, more: value.more };
}

/** A database's ID from what the editor pasted: the ID itself or a link to the database. */
export function databaseIdOf(text: string): string | null {
  const value = text.trim();
  const id = /\/database\/(\d+)(?:[/?#]|$)/.exec(value)?.[1] ?? value;
  return isDatabaseId(id) ? id : null;
}
