// The Playwright fixture for Database Charts' journeys. `charts` opens a journaled run
// (support/charts.mjs) and always cleans it up, also when an assertion failed.
//
// The test's own `page` and `confluence` act as the administrator (the API account);
// `pages.member` is the member's saved session as a browser page.
import {
  test as base,
  expect,
  confluenceTarget,
} from '@srcplugins/atlassian-forge-test-framework/confluence';
import { chartsRun } from './charts.mjs';

export const test = base.extend({
  sessions: async ({ browser }, use) => {
    const member = await browser.newContext({
      storageState: `${confluenceTarget().authDirectory}/member.json`,
      viewport: { width: 1440, height: 1100 },
    });
    try {
      await use({ member });
    } finally {
      await member.close();
    }
  },
  pages: async ({ sessions }, use) => {
    const member = await sessions.member.newPage();
    member.setDefaultTimeout(15_000);
    await use({ member });
  },
  charts: async ({ confluence, page }, use, info) => {
    const charts = await chartsRun({ admin: confluence });
    const started = Date.now();
    try {
      await use(charts);
    } finally {
      charts.run.state.title = info.title;
      charts.run.state.exerciseMs = Date.now() - started;
      charts.run.state.testStatus = info.status;
      charts.run.persist();
      if (info.status !== info.expectedStatus)
        await page
          .screenshot({ path: `${confluenceTarget().runs}/${charts.run.state.runId}-failure.png` })
          .catch(() => {});
      await charts.cleanup();
    }
  },
});
export { expect };
