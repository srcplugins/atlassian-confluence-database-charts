import type { FetchAPI } from '@forge/api';
import { confluenceFailure, UserError } from './shared/confluence.mjs';
import { needsConsent } from './shared/resolver.mjs';
import { limits, tooLarge, unreadable } from './messages';

export interface ConfluenceDeps {
  api: Pick<FetchAPI, 'asUser'>;
  route: typeof import('@forge/api').route;
}

/** An entries filter: the field's ID and the `eq:` value the API compares. */
export interface Condition {
  field: string;
  value: string;
}

/**
 * The databases API, read as the viewer (`asUser`), GET only and never retried. Like the shared
 * reader, but a 413 (`DATABASE_TOO_LARGE`) is its own message: no smaller page gets around it.
 */
export function createConfluence({ api, route }: ConfluenceDeps) {
  async function read(path: import('@forge/api').Route): Promise<unknown> {
    let response;
    try {
      response = await api
        .asUser()
        .requestConfluence(path, { method: 'GET', headers: { Accept: 'application/json' } });
    } catch (error) {
      if (needsConsent(error)) throw error;
      throw new UserError('Confluence connection failed. Try again.');
    }
    if (response.status === 413) throw new UserError(tooLarge);
    if (!response.ok)
      throw confluenceFailure(response.status, response.headers?.get?.('Retry-After'));
    try {
      return await response.json();
    } catch {
      throw new UserError(unreadable);
    }
  }
  const page = (cursor: string | undefined) => {
    const query = new URLSearchParams({ limit: String(limits.pageSize) });
    if (cursor) query.set('cursor', cursor);
    return query;
  };
  return {
    database: (id: string) => read(route`/wiki/api/v2/databases/${id}`),
    /**
     * Confluence search: only what the user can view comes back. One result more than a search
     * lists is asked for, so a full list can say whether Confluence has more.
     */
    search: (cql: string) =>
      read(
        route`/wiki/rest/api/search?${new URLSearchParams({ cql, limit: String(limits.searchResults + 1) })}`,
      ),
    fields: (id: string, cursor?: string) =>
      read(route`/wiki/api/v2/databases/${id}/fields?${page(cursor)}`),
    entries(id: string, filters: readonly Condition[], cursor?: string) {
      const query = page(cursor);
      for (const { field, value } of filters) query.set(`filter[${field}]`, `eq:${value}`);
      return read(route`/wiki/api/v2/databases/${id}/entries?${query}`);
    },
  };
}

export type Confluence = ReturnType<typeof createConfluence>;
