// The macro's settings dialog: the editor finds a database by name (or pastes its link or ID), the
// dialog reads its fields as the editor, and the editor picks what to group by, what to measure, filters and the
// display. Saving stores only IDs and choices in the page; the chart reads everything as its viewer.
import React, { useEffect, useRef, useState } from 'react';
import ForgeReconciler, {
  Box,
  Button,
  ButtonGroup,
  Heading,
  Inline,
  Label,
  LoadingButton,
  RadioGroup,
  SectionMessage,
  Select,
  Stack,
  Text,
  Textfield,
} from '@forge/react';
import { invoke, view } from '@forge/bridge';
import {
  databaseIdOf,
  readDatabases,
  readFields,
  type DatabaseFields,
  type Field,
  type FoundDatabase,
} from './client';
import { checkboxLabels, displays, limits, type Display } from './messages';
import { isRecord, PublicResponseError } from './shared/response.mjs';

interface Choice {
  label: string;
  value: string;
}
interface Condition {
  field: string;
  value: string;
}

const displayLabels: Record<Display, string> = {
  table: 'Table',
  bar: 'Bar chart',
  pie: 'Pie chart',
};
const displayChoices: Choice[] = displays.map((d) => ({ label: displayLabels[d], value: d }));
const groupable = (f: Field) => f.type !== 'number';
/** A select field with no options has no value a filter could test. */
const filterable = (f: Field) =>
  f.type === 'checkbox' || (f.type === 'select' && Boolean(f.options?.length));
const checkboxChoices: Choice[] = [
  { label: checkboxLabels.true, value: 'true' },
  { label: checkboxLabels.false, value: 'false' },
];

const choice = (choices: Choice[], value: string) => choices.find((c) => c.value === value) ?? null;
const text = (value: unknown, max: number) =>
  typeof value === 'string' && value.length <= max ? value : '';
/** "Group by", "Group by and Measure", "Group by, Measure and a filter". */
const listed = (names: string[]) =>
  names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names.at(-1)}` : (names[0] ?? '');

function valueChoices(field: Field | undefined): Choice[] {
  if (!field) return [];
  if (field.type === 'checkbox') return checkboxChoices;
  return (field.options ?? []).map((o) => ({ label: o.label, value: o.id }));
}

/** A problem shown in the dialog's alert region. */
interface Problem {
  text: string;
  /** New for each problem shown, so the same text met again is a new alert, announced again. */
  n: number;
}
let problems = 0;
/** How long typing pauses before the dialog searches, so a search isn't sent for every key. */
const searchPause = 300;
const foundLabel = (d: FoundDatabase) => (d.space ? `${d.title} (${d.space})` : d.title);
const said = (message: string | null): Problem | null =>
  message === null ? null : { text: message, n: ++problems };

function Config() {
  const [input, setInput] = useState('');
  // New for each ID the dialog itself puts in the link field, which starts again with it.
  const [fills, setFills] = useState(0);
  const [loaded, setLoaded] = useState<DatabaseFields | null>(null);
  // New for each load answered, so a note about the database loaded is announced again.
  const [loads, setLoads] = useState(0);
  const [loading, setLoading] = useState(false);
  const [problem, setProblem] = useState<Problem | null>(null);
  // Saved choices a reload replaced because the database no longer has them.
  const [reset, setReset] = useState<string | null>(null);
  const [groupBy, setGroupBy] = useState('');
  const [measure, setMeasure] = useState('count');
  const [display, setDisplay] = useState<Display>('table');
  const [title, setTitle] = useState('');
  const [filters, setFilters] = useState<Condition[]>([]);
  // What the link and title fields show. A press can come before the last key's render reaches the
  // page, whose buttons then still hold the render before it: Load fields and Save read this.
  const onPage = useRef({ input: '', title: '', fills: 0 });
  const [saving, setSaving] = useState(false);
  // A save in flight: a second press before the next render must not submit again.
  const savingNow = useRef(false);
  // Where keyboard focus goes after Add filter or Remove filter takes the pressed button away.
  // `n` remounts Add filter so its autoFocus applies again.
  const [focus, setFocus] = useState<{ on: string; n: number } | null>(null);
  // Only the latest read may set the fields: the editor can load again before one answers.
  const latest = useRef(0);
  // The database the current choices belong to: the saved one until another loads. Loading it
  // again (a retry, a refresh) keeps the choices it still has; loading another starts afresh.
  const choicesFor = useRef<string | null>(null);
  // The chart as the page holds it. Its database loaded again after another gets these choices
  // back, as when the dialog opened: Save must not publish a different chart with nothing said.
  const stored = useRef<{
    database: string;
    groupBy: string;
    measure: string;
    filters: Condition[];
  } | null>(null);
  // The choices as last rendered, for a load's answer to compare with what the database has.
  const chosen = useRef({ groupBy, measure, filters });
  chosen.current = { groupBy, measure, filters };
  // The database search: its matches, whether one is running, and the text last answered. The text
  // itself is only in its field, which has no `value` (see there). The matches are radio buttons,
  // not a select's menu: a select would hide every match whose name doesn't contain the typed text
  // as written, words out of order included.
  const [found, setFound] = useState<FoundDatabase[]>([]);
  // Confluence has more matches than `found` lists.
  const [more, setMore] = useState(false);
  const [searching, setSearching] = useState(false);
  const [searched, setSearched] = useState<string | null>(null);
  // Only the latest search may set the matches; a pause in typing starts it.
  const latestSearch = useRef(0);
  const searchTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  // The alert a failed search showed, which a later search's answer takes away.
  const searchAlert = useRef<Problem | null>(null);

  function search(typed: string) {
    if (searchTimer.current) clearTimeout(searchTimer.current);
    const request = ++latestSearch.current;
    const query = typed.trim().slice(0, limits.search);
    if (!query) {
      setSearching(false);
      setFound([]);
      setMore(false);
      setSearched(null);
      return;
    }
    setSearching(true);
    searchTimer.current = setTimeout(() => {
      void (async () => {
        let answer: ReturnType<typeof readDatabases> = { databases: [], more: false };
        let message: string | null = null;
        try {
          answer = readDatabases(await invoke<unknown>('databases', { query }));
        } catch (error) {
          message =
            error instanceof PublicResponseError
              ? error.message
              : "The search couldn't be completed. Try again.";
        }
        if (request !== latestSearch.current) return;
        setSearching(false);
        setFound(answer.databases);
        setMore(answer.more);
        setSearched(message ? null : query);
        const alert = said(message);
        // Only the search's own alert goes: a refusal from Load fields or Save stays.
        setProblem((shown) => alert ?? (shown === searchAlert.current ? null : shown));
        searchAlert.current = alert;
      })();
    }, searchPause);
  }

  /** Starts the link field again with a database's ID. */
  function fill(id: string) {
    onPage.current.input = id;
    setInput(id);
    setFills(++onPage.current.fills);
  }

  function choose(id: string) {
    fill(id);
    void load(id);
  }

  async function load(entered: string) {
    const id = databaseIdOf(entered);
    // Focus was moved for the filter just added or removed, not for whatever renders next.
    setFocus(null);
    setReset(null);
    if (!id) {
      // A load still running belongs to the database typed before: its answer is dropped, and
      // the database shown is no longer the one named.
      latest.current++;
      setLoading(false);
      setLoaded(null);
      setProblem(said('Paste a link to the database, or its ID.'));
      return;
    }
    const request = ++latest.current;
    setLoading(true);
    setProblem(null);
    let next: DatabaseFields | null = null;
    let message: string | null = null;
    try {
      next = readFields(await invoke<unknown>('fields', { database: id }));
    } catch (error) {
      message =
        error instanceof PublicResponseError
          ? error.message
          : "The database's fields couldn't be loaded. Try again.";
    }
    if (request !== latest.current) return;
    setLoading(false);
    setProblem(said(message));
    setLoaded(next);
    setLoads((n) => n + 1);
    if (!next) return;
    const back =
      choicesFor.current !== next.database.id && stored.current?.database === next.database.id
        ? stored.current
        : null;
    const keep = back !== null || choicesFor.current === next.database.id;
    choicesFor.current = next.database.id;
    const fields = next.fields;
    // Saved choices stay while the database still has them; otherwise the first that fits.
    const was = back ?? chosen.current;
    const group =
      keep && fields.some((f) => f.id === was.groupBy && groupable(f))
        ? was.groupBy
        : (fields.find(groupable)?.id ?? '');
    const sum =
      keep &&
      (was.measure === 'count' || fields.some((f) => f.id === was.measure && f.type === 'number'))
        ? was.measure
        : 'count';
    const complete = was.filters.filter((c) => c.field && c.value);
    const fitting = keep
      ? was.filters.filter((c) => {
          const f = fields.find((x) => x.id === c.field);
          return f && filterable(f) && valueChoices(f).some((v) => v.value === c.value);
        })
      : [];
    setGroupBy(group);
    setMeasure(sum);
    setFilters(fitting);
    if (!keep) return;
    // One press of Save would publish a different chart: say what was replaced.
    const gone = complete.length - fitting.length;
    const replaced = [
      ...(was.groupBy && group !== was.groupBy ? ['Group by'] : []),
      ...(sum !== was.measure ? ['Measure'] : []),
    ];
    const changes = [
      ...(replaced.length
        ? [`${listed(replaced)} ${replaced.length > 1 ? 'were' : 'was'} reset`]
        : []),
      ...(gone > 1 ? [`${gone} filters were removed`] : gone === 1 ? ['a filter was removed'] : []),
    ].join(' and ');
    if (changes)
      setReset(
        `${changes.charAt(0).toUpperCase()}${changes.slice(1)}: a field or option this chart used no longer exists.`,
      );
  }

  useEffect(() => {
    void view.getContext().then((context: unknown) => {
      const extension = isRecord(context) && isRecord(context.extension) ? context.extension : {};
      const saved = isRecord(extension.config) ? extension.config : {};
      const database = text(saved.database, limits.databaseId);
      const choices = {
        groupBy: text(saved.groupBy, limits.fieldId),
        measure: text(saved.measure, limits.fieldId) || 'count',
        filters: (Array.isArray(saved.filters) ? saved.filters : [])
          .filter(isRecord)
          .slice(0, limits.filters)
          .map((f) => ({
            field: text(f.field, limits.fieldId),
            value: text(f.value, limits.fieldId),
          })),
      };
      setGroupBy(choices.groupBy);
      setMeasure(choices.measure);
      if (displays.includes(saved.display as Display)) setDisplay(saved.display as Display);
      onPage.current.title = text(saved.title, limits.title);
      setTitle(onPage.current.title);
      setFilters(choices.filters);
      if (database) {
        stored.current = { database, ...choices };
        choicesFor.current = database;
        fill(database);
        void load(database);
      }
    });
    // Runs once, when the dialog opens.
  }, []);

  const foundChoices = found.map((d) => ({ label: foundLabel(d), value: d.id }));
  const foundChosen = found.some((d) => d.id === databaseIdOf(input)) ? databaseIdOf(input) : null;
  const fields = loaded?.fields ?? [];
  const groupChoices = fields.filter(groupable).map((f) => ({ label: f.name, value: f.id }));
  const measureChoices = [
    { label: 'Count of entries', value: 'count' },
    ...fields
      .filter((f) => f.type === 'number')
      .map((f) => ({ label: `Sum of ${f.name}`, value: f.id })),
  ];
  const filterFields = fields.filter(filterable);
  const freeFilterField = filterFields.find((f) => !filters.some((c) => c.field === f.id));

  // Save stores the database whose fields are shown, so one typed but not loaded can't be saved.
  const named = databaseIdOf(input);
  const current = loaded !== null && named === loaded.database.id;
  // A Save refused for its filters stops being true once they change.
  const change = (next: Condition[]) => {
    setFilters(next);
    setProblem(null);
  };

  async function save() {
    if (!loaded || databaseIdOf(onPage.current.input) !== loaded.database.id) return;
    if (!groupBy || savingNow.current) return;
    // A filter still without a value would be left out: the chart would count every entry.
    const unfinished = filters.findIndex((c) => !c.field || !c.value);
    if (unfinished >= 0) {
      setProblem(said(`Choose a value for filter ${unfinished + 1}, or remove it.`));
      return;
    }
    savingNow.current = true;
    setSaving(true);
    setProblem(null);
    try {
      await view.submit({
        config: {
          database: loaded.database.id,
          groupBy,
          measure,
          display,
          title: onPage.current.title.trim().slice(0, limits.title),
          filters,
        },
      });
    } catch {
      savingNow.current = false;
      setSaving(false);
      setProblem(said("The settings couldn't be saved. Try again."));
    }
  }

  return (
    <Stack space="space.200">
      <Stack space="space.050">
        <Label labelFor="database-search">Find a database</Label>
        {/*
          No text field here has a `value`: UI Kit puts one that does back to its last rendered text
          after each key, until the next render crosses the bridge, so a key pressed meanwhile would
          lose letters. `defaultValue` is only the text a field starts with.
        */}
        <Textfield
          id="database-search"
          maxLength={limits.search}
          placeholder="Type part of its name"
          onChange={(event) => search(event.target.value)}
        />
        {found.length && !searching ? (
          <Stack space="space.050">
            <Heading as="h3" size="xxsmall" id="database-matches-label">
              Matching databases
            </Heading>
            <RadioGroup
              name="database-matches"
              aria-labelledby="database-matches-label"
              isDisabled={saving}
              options={foundChoices}
              value={foundChosen}
              onChange={(event: unknown) => {
                const target = isRecord(event) && isRecord(event.target) ? event.target : {};
                if (typeof target.value === 'string') choose(target.value);
              }}
            />
          </Stack>
        ) : null}
        {/*
          A status region, so a screen reader hears the search running, finding nothing, and
          listing only the first of its matches. It follows the matches: the note is about them.
        */}
        <Box role="status">
          {searching ? <Text testId="config-searching">Searching…</Text> : null}
          {searched !== null && !searching && !found.length && !more ? (
            <Text testId="config-no-matches">No database you can view has a name like that.</Text>
          ) : null}
          {more && !searching ? (
            <Text testId="config-more-matches">
              More databases match than the ones listed. Type more of the name to narrow them, or
              paste the database's link or ID.
            </Text>
          ) : null}
        </Box>
      </Stack>
      <Stack space="space.050">
        <Label labelFor="database">Or paste the database's link or ID</Label>
        <Inline space="space.100" alignBlock="center">
          <Textfield
            key={fills}
            id="database"
            defaultValue={input}
            placeholder="A link to the database, or its ID"
            onChange={(event) => {
              // A key in a field since started again with another database's ID isn't shown.
              if (fills !== onPage.current.fills) return;
              onPage.current.input = event.target.value;
              setInput(event.target.value);
            }}
          />
          <LoadingButton
            isLoading={loading}
            isDisabled={saving}
            onClick={() => void load(onPage.current.input)}
          >
            Load fields
          </LoadingButton>
        </Inline>
        {loaded ? <Text testId="config-database">{loaded.database.title}</Text> : null}
      </Stack>
      {/* An alert region, so a screen reader announces each problem as it appears. */}
      <Box role="alert">
        {problem ? (
          <SectionMessage key={problem.n} appearance="error">
            <Text testId="config-problem">{problem.text}</Text>
          </SectionMessage>
        ) : null}
        {loaded && !groupChoices.length ? (
          <Text key={loads} testId="config-no-groups">
            This database has no field a chart can group by.
          </Text>
        ) : null}
        {reset ? <Text testId="config-reset">{reset}</Text> : null}
        {/* Save stores the database whose fields are shown: say why it is off for another. */}
        {loaded && named !== null && !current && !loading ? (
          <Text testId="config-not-loaded">Select Load fields to use this database.</Text>
        ) : null}
      </Box>
      {loaded && groupChoices.length ? (
        <Stack space="space.150">
          <Stack space="space.050">
            <Label labelFor="group-by">Group by</Label>
            <Select
              inputId="group-by"
              options={groupChoices}
              value={choice(groupChoices, groupBy)}
              onChange={(c: Choice) => setGroupBy(c.value)}
            />
          </Stack>
          <Stack space="space.050">
            <Label labelFor="measure">Measure</Label>
            <Select
              inputId="measure"
              options={measureChoices}
              value={choice(measureChoices, measure)}
              onChange={(c: Choice) => setMeasure(c.value)}
            />
          </Stack>
          <Stack space="space.050">
            <Label labelFor="display">Display</Label>
            <Select
              inputId="display"
              options={displayChoices}
              value={choice(displayChoices, display)}
              onChange={(c: Choice) => setDisplay(c.value as Display)}
            />
          </Stack>
          <Stack space="space.050">
            <Label labelFor="title">Title (optional)</Label>
            <Textfield
              id="title"
              defaultValue={title}
              maxLength={limits.title}
              placeholder={loaded.database.title}
              onChange={(event) => {
                onPage.current.title = event.target.value;
                setTitle(event.target.value);
              }}
            />
          </Stack>
          <Stack space="space.100">
            <Text>Only entries matching every filter are counted.</Text>
            {filters.map((condition, i) => {
              const fieldChoices = filterFields
                .filter((f) => f.id === condition.field || !filters.some((c) => c.field === f.id))
                .map((f) => ({ label: f.name, value: f.id }));
              const values = valueChoices(filterFields.find((f) => f.id === condition.field));
              const update = (next: Condition) =>
                change(filters.map((c, j) => (j === i ? next : c)));
              return (
                <Inline key={i} space="space.100" alignBlock="end" shouldWrap>
                  <Stack space="space.050">
                    <Label labelFor={`filter-field-${i}`}>Filter {i + 1} field</Label>
                    <Select
                      inputId={`filter-field-${i}`}
                      autoFocus={focus?.on === `field-${i}`}
                      options={fieldChoices}
                      value={choice(fieldChoices, condition.field)}
                      onChange={(c: Choice) => update({ field: c.value, value: '' })}
                    />
                  </Stack>
                  <Stack space="space.050">
                    <Label labelFor={`filter-value-${i}`}>Filter {i + 1} value</Label>
                    <Select
                      inputId={`filter-value-${i}`}
                      options={values}
                      value={choice(values, condition.value)}
                      onChange={(c: Choice) => update({ ...condition, value: c.value })}
                    />
                  </Stack>
                  <Button
                    appearance="subtle"
                    onClick={() => {
                      change(filters.filter((_, j) => j !== i));
                      setFocus({ on: 'add', n: (focus?.n ?? 0) + 1 });
                    }}
                  >
                    Remove filter {i + 1}
                  </Button>
                </Inline>
              );
            })}
            {filters.length < limits.filters && freeFilterField ? (
              <Inline>
                <Button
                  key={focus?.on === 'add' ? `add-${focus.n}` : 'add'}
                  autoFocus={focus?.on === 'add'}
                  onClick={() => {
                    change([...filters, { field: freeFilterField.id, value: '' }]);
                    setFocus({ on: `field-${filters.length}`, n: focus?.n ?? 0 });
                  }}
                >
                  Add filter
                </Button>
              </Inline>
            ) : null}
          </Stack>
        </Stack>
      ) : null}
      <ButtonGroup>
        <LoadingButton
          appearance="primary"
          isLoading={saving}
          isDisabled={!current || !groupBy || loading}
          onClick={() => void save()}
        >
          Save
        </LoadingButton>
        <Button appearance="subtle" isDisabled={saving} onClick={() => void view.close()}>
          Cancel
        </Button>
      </ButtonGroup>
    </Stack>
  );
}

ForgeReconciler.render(<Config />);
