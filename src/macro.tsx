import React, { useEffect, useRef, useState } from 'react';
import ForgeReconciler, {
  BarChart,
  DynamicTable,
  Heading,
  Inline,
  LoadingButton,
  PieChart,
  SectionMessage,
  Spinner,
  Stack,
  Text,
  useProductContext,
} from '@forge/react';
import { events, invoke } from '@forge/bridge';
import { readChart, type Chart } from './client';
import { charted, distinct, fold } from './fold';
import { finalRefusals, nothingToDraw, notConfigured } from './messages';
import { PublicResponseError } from './shared/response.mjs';

type Ready = Extract<Chart, { state: 'chart' }>;
type View =
  | { step: 'loading' }
  | { step: 'failed'; message: string; retrying: boolean }
  | { step: 'done'; chart: Chart };

/** A settings change in the editor reads again once the author pauses. */
const settingsPause = 500;

function numberFormat(locale: unknown) {
  const language = typeof locale === 'string' && locale ? locale.replaceAll('_', '-') : undefined;
  try {
    return new Intl.NumberFormat(language, { maximumFractionDigits: 2 });
  } catch {
    return new Intl.NumberFormat(undefined, { maximumFractionDigits: 2 });
  }
}

function Message({ text }: { text: string }) {
  return <Text testId="database-chart-message">{text}</Text>;
}

function Summary({ chart, format }: { chart: Ready; format: Intl.NumberFormat }) {
  const measure = chart.sumOf === null ? 'Entries' : `Sum of ${chart.sumOf}`;
  const subtitle = `${measure} by ${chart.groupBy}`;
  const heading = chart.title || chart.database;
  if (chart.entries === 0)
    return (
      <Stack space="space.100" testId="database-chart">
        <Heading as="h3" size="small">
          {heading}
        </Heading>
        {/* A read that stopped early knows nothing of the entries it didn't reach. */}
        <Message
          text={
            chart.partial
              ? 'The chart stopped reading before it found a matching entry.'
              : 'No entries match.'
          }
        />
      </Stack>
    );
  const entries = `${format.format(chart.entries)} ${chart.entries === 1 ? 'entry' : 'entries'}`;
  const totals =
    chart.sumOf === null ? entries : `${entries} · Total ${format.format(chart.total)}`;
  let body: React.JSX.Element;
  // Under a bar or pie chart: the values it draws, then the groups a pie can't draw.
  let written: { label: string; value: number }[] = [];
  if (chart.display === 'table') {
    const rows = distinct(fold(chart.groups, chart.other, Infinity));
    body = (
      <DynamicTable
        testId="database-chart-table"
        label={subtitle}
        head={{
          cells: [
            { key: 'group', content: chart.groupBy },
            { key: 'value', content: measure },
          ],
        }}
        rows={[
          ...rows.map((g, i) => ({
            key: `g${i}`,
            cells: [
              { key: 'group', content: g.label },
              { key: 'value', content: format.format(g.value) },
            ],
          })),
          {
            key: 'total',
            cells: [
              { key: 'group', content: 'All entries' },
              {
                key: 'value',
                content: format.format(chart.sumOf === null ? chart.entries : chart.total),
              },
            ],
          },
        ]}
      />
    );
  } else if (chart.display === 'bar') {
    const bars = charted('bar', chart.groups, chart.other);
    written = bars.drawn;
    body = <BarChart title={subtitle} data={bars.drawn} xAccessor="label" yAccessor="value" />;
  } else {
    // A slice has no size below zero: only positive groups are drawn.
    const pie = charted('pie', chart.groups, chart.other);
    const slices = pie.drawn;
    written = [...pie.drawn, ...pie.undrawn];
    body = !slices.length ? (
      <Message text={nothingToDraw} />
    ) : (
      <PieChart
        title={subtitle}
        data={slices}
        colorAccessor="label"
        valueAccessor="value"
        labelAccessor="label"
        showMarkLabels
      />
    );
  }
  return (
    <Stack space="space.100" testId="database-chart">
      <Heading as="h3" size="small">
        {heading}
      </Heading>
      {body}
      {chart.display === 'table' ? null : (
        // The values a chart draws, as text: screen readers can't read a chart, and a reader may
        // want the exact numbers. Groups a pie can't draw are listed too.
        <Text testId="database-chart-values">
          {written.map((g) => `${g.label}: ${format.format(g.value)}`).join(' · ')}
        </Text>
      )}
      <Text testId="database-chart-totals">{totals}</Text>
      {chart.partial ? (
        <Text testId="database-chart-note">
          {chart.entries === 1
            ? 'Showing the first entry only.'
            : `Showing the first ${format.format(chart.entries)} entries.`}
        </Text>
      ) : null}
    </Stack>
  );
}

function Macro() {
  const context = useProductContext();
  const [view, setView] = useState<View>({ step: 'loading' });
  const [reads, setReads] = useState(0);
  // Only the latest read may set the view: a settings change can start one while another runs.
  const latest = useRef(0);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const subscription = events.on('FORGE_CORE_MACRO_CONFIG_CHANGED', () => {
      clearTimeout(timer);
      timer = setTimeout(() => setReads((n) => n + 1), settingsPause);
    });
    return () => {
      clearTimeout(timer);
      void subscription.then((s) => s.unsubscribe());
    };
  }, []);
  useEffect(() => {
    const request = ++latest.current;
    // Try again keeps its button, busy, so keyboard focus stays on it.
    setView((current) =>
      current.step === 'failed' && current.retrying ? current : { step: 'loading' },
    );
    invoke<unknown>('chart').then(
      (response) => {
        if (request !== latest.current) return;
        try {
          setView({ step: 'done', chart: readChart(response) });
        } catch (error) {
          setView({
            step: 'failed',
            retrying: false,
            message:
              error instanceof PublicResponseError
                ? error.message
                : 'Confluence returned an unexpected answer.',
          });
        }
      },
      () => {
        if (request === latest.current)
          setView({ step: 'failed', retrying: false, message: 'Connection failed. Try again.' });
      },
    );
  }, [reads]);

  if (view.step === 'loading') return <Spinner label="Loading the chart…" />;
  if (view.step === 'failed') {
    // Settings, access, license and size refusals are states of their own, not load failures.
    if (finalRefusals.includes(view.message)) return <Message text={view.message} />;
    return (
      <Stack space="space.100">
        <SectionMessage appearance="error" title="The chart couldn't be loaded.">
          <Text testId="database-chart-error">{view.message}</Text>
        </SectionMessage>
        <Inline>
          <LoadingButton
            isLoading={view.retrying}
            onClick={() => {
              setView({ ...view, retrying: true });
              setReads((n) => n + 1);
            }}
          >
            Try again
          </LoadingButton>
        </Inline>
      </Stack>
    );
  }
  if (view.chart.state === 'unconfigured') return <Message text={notConfigured} />;
  return <Summary chart={view.chart} format={numberFormat(context?.locale)} />;
}

ForgeReconciler.render(<Macro />);
