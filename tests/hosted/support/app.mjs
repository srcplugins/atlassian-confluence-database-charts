// The macro as a viewer sees it. UI Kit macros render in Confluence's own page, not in a frame,
// so the chart and its messages are found by their test IDs.
import { confluenceTarget } from '@srcplugins/atlassian-forge-test-framework/confluence';

const shown =
  '[data-testid="database-chart"], [data-testid="database-chart-message"], [data-testid="database-chart-error"]';

/**
 * Opens a page holding the macro and reads what the macro shows once loaded:
 * `{ heading, rows: [[group, value]], totals, values, note, message, error, svg, drawn }`;
 * `drawn` is what the drawing itself names: each mark's accessible name (", x: Beta, y: 25" for a
 * bar) and any text inside it, not the lines around it.
 */
export async function openChart(page, spaceKey, pageId) {
  await page.goto(`${confluenceTarget().site}/wiki/spaces/${spaceKey}/pages/${pageId}`, {
    waitUntil: 'domcontentloaded',
  });
  await page.locator(shown).first().waitFor({ timeout: 60_000 });
  const text = async (id) => {
    const el = page.locator(`[data-testid="${id}"]`);
    return (await el.count()) ? (await el.first().innerText()).replace(/\s+/g, ' ').trim() : null;
  };
  const chart = page.locator('[data-testid="database-chart"]');
  const rows = [];
  if (await chart.count())
    for (const row of await chart.locator('tbody tr').all())
      rows.push((await row.locator('td').allInnerTexts()).map((t) => t.trim()));
  return {
    heading: (await chart.count())
      ? (await chart.getByRole('heading').first().innerText()).trim()
      : null,
    rows,
    totals: await text('database-chart-totals'),
    values: await text('database-chart-values'),
    note: await text('database-chart-note'),
    message: await text('database-chart-message'),
    error: await text('database-chart-error'),
    svg: (await chart.count()) ? await chart.locator('svg').count() : 0,
    drawn: (await chart.count())
      ? [
          ...(await chart
            .locator('svg [aria-label]')
            .evaluateAll((marks) => marks.map((mark) => mark.getAttribute('aria-label')))),
          ...(await chart.locator('svg').allTextContents()),
        ]
          .join(' | ')
          .replace(/\s+/g, ' ')
      : '',
    chartText: (await chart.count()) ? (await chart.innerText()).replace(/\s+/g, ' ') : '',
  };
}
