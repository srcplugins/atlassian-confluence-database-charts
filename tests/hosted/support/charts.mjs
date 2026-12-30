// A journaled run for Database Charts' journeys: disposable pages in the marked fixture space, each
// holding the macro with its settings. Every page is in the run's FixtureRun journal before the
// request that makes it, and cleanup rechecks each page's marker and space and purges it.
//
// The databases are kept fixtures in the same space, found by their marked titles: Confluence has
// no REST write for fields, so they were made once by browser imports of the CSVs in fixtures/
// (spec, Results; the newer ones by ../prepare-databases.mjs, which also checks them). The
// journeys only read them.
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { FixtureRun, isRunMarker, markers } from '@srcplugins/atlassian-forge-test-framework/core';
import {
  confluenceTarget,
  findSpace,
  installation,
  journalFile,
  pageAdapter,
} from '@srcplugins/atlassian-forge-test-framework/confluence';

const app = 'database-charts';
const moduleKey = 'database-chart';
/** The kept fixture databases, by title. */
export const databases = {
  shared: 'srcplugins acceptance dbc: PoC 300',
  /** Private to the administrator, and as Confluence made it: 5 rows never set. */
  private: 'srcplugins acceptance dbc: PoC private',
  dates: 'srcplugins acceptance dbc: dates',
  /** View-restricted to the administrator: the member can't read it. */
  restricted: 'srcplugins acceptance dbc: restricted',
  /** 5,100 entries, about 1.7 MB: past Confluence's 1 MB limit, refused with 413 (DC-09). */
  large: 'srcplugins acceptance dbc: large',
};

/** The rows of a fixture CSV (tests/hosted/fixtures), as { [column]: text }; blank cells are ''. */
export function csvRows(name) {
  const [head, ...lines] = readFileSync(new URL(`../fixtures/${name}`, import.meta.url), 'utf8')
    .trim()
    .split('\n');
  const names = head.split(',');
  return lines.map((line) => Object.fromEntries(line.split(',').map((v, i) => [names[i], v])));
}

/** The rows imported into the shared database, read from the CSV it was made from. */
export const fixtureRows = () => csvRows('entries.csv');

/** ADF for a page holding the macro with the given settings (`guestParams`, as the dialog saves). */
function macroAdf(config) {
  const { appId, environmentId } = installation(app);
  const key = `${appId}/${environmentId}/static/${moduleKey}`;
  return {
    type: 'doc',
    version: 1,
    content: [
      { type: 'paragraph', content: [{ type: 'text', text: 'Synthetic data only.' }] },
      {
        type: 'extension',
        attrs: {
          extensionType: 'com.atlassian.ecosystem',
          extensionKey: key,
          parameters: {
            localId: randomUUID(),
            extensionId: `ari:cloud:ecosystem::extension/${key}`,
            extensionTitle: 'Database chart',
            ...(config ? { guestParams: config } : {}),
          },
          layout: 'default',
          localId: randomUUID(),
        },
      },
    ],
  };
}

/** The framework's page adapter, but creating the page with the macro in an ADF body. */
function macroPages(call, space, runId) {
  const base = pageAdapter(call, space, runId);
  return {
    ...base,
    async create(expected) {
      if (
        !isRunMarker(expected?.marker, runId) ||
        !expected.title.startsWith(`${expected.marker} `)
      )
        throw Error('Unmarked page fixture.');
      const { status, body } = await call('/wiki/api/v2/pages', 'POST', {
        spaceId: space.id,
        status: 'current',
        title: expected.title,
        body: {
          representation: 'atlas_doc_format',
          value: JSON.stringify(macroAdf(expected.config)),
        },
      });
      if (status < 200 || status > 299) {
        throw Object.assign(Error(`Confluence page create refused (HTTP ${status}).`), {
          definitiveRejection: [400, 401, 403, 404, 409].includes(status),
        });
      }
      return { id: body?.id };
    },
  };
}

/** Opens a run as the administrator (`admin`, a `confluenceCall`). */
export async function chartsRun({ admin }) {
  const runId = randomUUID();
  const journal = journalFile(runId);
  const space = await findSpace(admin, app);
  if (!space) throw Error('Fixture space missing: run forge-test prepare.');
  const run = FixtureRun.create({
    app,
    site: confluenceTarget().host,
    projectId: space.id,
    save: journal.save,
    adapters: { macroPage: macroPages(admin, space, runId) },
    runId,
  });
  let count = 0;
  const self = {
    run,
    space,
    /** The fixture space's name, as Confluence's search names a database's space. */
    spaceName: markers.browserProjectName(app),
    /** A kept fixture database's ID, found by its title in the fixture space. */
    async database(title) {
      const cql = `type = database and space = "${space.key}" and title = "${title}"`;
      const { status, body } = await admin(
        `/wiki/rest/api/search?${new URLSearchParams({ cql, limit: '5' })}`,
      );
      const ids = (body?.results ?? [])
        .filter((r) => r.content?.type === 'database' && r.title === title)
        .map((r) => String(r.content.id));
      if (status !== 200 || ids.length !== 1)
        throw Error(`Fixture database "${title}" missing (spec, Results).`);
      return ids[0];
    },
    /** A database's fields as the administrator reads them: { [name]: { id, options } }. */
    async fields(databaseId) {
      const { status, body } = await admin(`/wiki/api/v2/databases/${databaseId}/fields?limit=250`);
      if (status !== 200) throw Error(`Fields unreadable (HTTP ${status}).`);
      return Object.fromEntries(
        body.results.map((f) => [
          f.name,
          {
            id: f.id,
            options: Object.fromEntries((f.settings?.options ?? []).map((o) => [o.label, o.id])),
            order: (f.settings?.options ?? []).map((o) => o.label),
          },
        ]),
      );
    },
    /** A page holding the macro with these settings (none: a macro not yet configured). */
    async host(name, config) {
      const marker = markers.runMarker(runId, ++count);
      const entry = await run.create('macroPage', {
        marker,
        title: `${marker} ${name}`,
        ...(config ? { config } : {}),
      });
      return { id: entry.id, title: entry.expected.title };
    },
    cleanup: () => run.cleanup(),
  };
  return self;
}
