import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Alert, Box, Typography, useMediaQuery } from '@mui/material';
import { usePluginData } from '@docusaurus/useGlobalData';
import Heading from '@theme/Heading';
import {
  AGE_FOLLOW_UP_METRICS,
  type Axis,
  type AxisScale,
  type AxisScales,
  BREADTH_MEASURES,
  type BreadthMeasure,
  type ChartModel,
  DESCRIPTION_THRESHOLD,
  ICD_GROUP,
  MAPPING_COLUMNS,
  MISSING_CODES_VIEWS,
  type MissingCodesView,
  NO_MAPPING,
  OMOP_MARK,
  PACE_LABEL,
  type PerSubjectMetric,
  PER_SUBJECT_METRICS,
  codeTailChart,
  coverageChart,
  datasetName,
  ageFollowUpChart,
  demoParents,
  depthBreadthChart,
  formatDate,
  formatPercent,
  githubRepoUrl,
  healthCheck,
  orderDatasets,
  paceChart,
  perSubjectChart,
  schemaDescription,
  sizeChart,
  statsFileUrl,
  vocabularyChart,
} from '@site/src/lib/etlSummaryStats/charts';
import {
  type DatasetLocations as DatasetLocationsConfig,
  ETL_SUMMARY_STATS_PLUGIN,
  type EtlStatsEntry,
  type EtlStatsPageData,
} from '@site/src/lib/etlSummaryStats/types';
import { type LiveStats, isLiveTracked, loadLiveStats } from '@site/src/lib/etlSummaryStats/live';
import DatasetLocations from './DatasetLocations';
import {
  BubbleKey,
  COMPACT_TABLE,
  ChartSection,
  DatasetLabel,
  DatasetSelect,
  type DemoTree,
  ExternalLink,
  HealthTable,
  MetricToggle,
  Plot,
  RowChart,
  RowLabels,
  ScaleToggle,
  anyWithDemos,
} from './parts';

// The "Dataset statistics" page: charts of the `meds_summary_stats` files that dataset ETLs publish, and of those
// committed to this site's repository, collected at build time by plugins/etlSummaryStats.ts. Once the page is open,
// the ETLs' files are reloaded from their repositories' default branches, so the page shows their current versions
// (see src/lib/etlSummaryStats/live.ts). A summary table with each file's provenance, then one section per chart.
// Demo datasets are listed under their full datasets, hidden until an arrow beside the full dataset's name in a
// chart or table shows them there; the charts without rows (the bubble chart and the tail curves) each have a
// toggle instead.

/**
 * Screens up to this width get the phone layouts: smaller bubbles and labels laid out for a narrow plot in the
 * bubble chart, and a taller tail plot, whose legend takes a line per dataset.
 */
const NARROW_SCREEN = '(max-width: 760px)';

/** The page's sections, in order: their heading and its anchor. */
export const SECTIONS = {
  files: { id: 'stats-files', title: 'Datasets and their stats files' },
  locations: { id: 'dataset-locations', title: 'Where the datasets come from' },
  size: { id: 'dataset-size', title: 'Dataset size' },
  depth: { id: 'depth-breadth', title: 'Depth vs. breadth' },
  perSubject: { id: 'per-subject', title: 'How much data each subject has' },
  pace: { id: 'pace', title: 'Pace of events' },
  followUp: { id: 'follow-up', title: 'Follow-up' },
  age: { id: 'age', title: 'Age' },
  coverage: { id: 'record-coverage', title: 'Record coverage' },
  tail: { id: 'code-tail', title: 'How long the tail of codes is' },
  vocabularies: { id: 'vocabularies', title: 'Mapping to vocabularies' },
  health: { id: 'health-check', title: 'Health check' },
} as const;

/**
 * The sections' entries in the page's table of contents. Headings rendered by a component don't reach the table of
 * contents by themselves, so the MDX page exports these as part of its `toc`.
 */
export const DATASET_STATISTICS_TOC = Object.values(SECTIONS).map(({ id, title }) => ({
  value: title,
  id,
  level: 2,
}));

/** "A", "A and B", "A, B and C". */
const listOf = (items: string[]): string =>
  items.length < 2 ? items.join('') : `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`;

/** What a chart's axes are, for its description. */
function axesSentence(log: Record<Axis, boolean>): string {
  const minorGrid = 'with fainter gridlines at 2 to 9 times each power of ten';
  if (log.x && log.y) return `Both axes are logarithmic, ${minorGrid}.`;
  if (!log.x && !log.y) return 'Both axes are linear.';
  return log.x
    ? `The horizontal axis is logarithmic, ${minorGrid}, and the vertical axis linear.`
    : `The vertical axis is logarithmic, ${minorGrid}, and the horizontal axis linear.`;
}

/** What the value axis of a bar or box chart is, for its description. */
const valueAxisSentence = (log: boolean): string =>
  log
    ? 'The axis is logarithmic: each labelled gridline is ten times the last, and the fainter gridlines between them mark 2 to 9 times.'
    : 'The axis is linear, from zero.';

/** Which `meds_summary_stats` writes the follow-ups and ages, for their charts' descriptions. */
const schemaThreeSentence = (
  <>
    <code>meds_summary_stats</code> writes it from version 0.1.0 (stats schema version 3) on, so files written
    by earlier versions don&apos;t have it.
  </>
);

/** How a box chart ranked by median draws each dataset, for its description. */
const boxSentence =
  'Each box runs from the 25th to the 75th percentile of subjects, with the median marked inside, and the whiskers reach the 5th and 95th percentiles. The datasets are ranked by their median.';

/** The axis title of the follow-up or age chart, for its label. */
const ageFollowUpAxis = (key: (typeof AGE_FOLLOW_UP_METRICS)[number]['key']): string =>
  (AGE_FOLLOW_UP_METRICS.find(m => m.key === key) as (typeof AGE_FOLLOW_UP_METRICS)[number]).axis;

/** The charts whose logarithmic axes can be switched to linear. */
type ScaledChart = 'size' | 'depth' | 'perSubject' | 'pace' | 'followUp' | 'age' | 'tail';

/** The scale an axis starts out on: logarithmic, except for ages, which span decades rather than magnitudes. */
const INITIAL_SCALE: Partial<Record<ScaledChart, AxisScale>> = { age: 'linear' };

/** The sections whose rows list datasets, each of which shows the demos of the full datasets opened in it. */
type NestedSection =
  | 'files'
  | 'size'
  | 'perSubject'
  | 'pace'
  | 'followUp'
  | 'age'
  | 'coverage'
  | 'vocabularies'
  | 'health';

/** The charts without rows, which show all demo datasets or none, by a toggle. */
type DemoToggleChart = 'depth' | 'tail';

/** The choices of the toggle that shows or hides demo datasets in a chart without rows. */
const DEMO_CHOICES: { key: 'hide' | 'show'; label: string }[] = [
  { key: 'hide', label: 'Hide' },
  { key: 'show', label: 'Show' },
];

/**
 * Builds a chart of the datasets `shown`, plus every hidden demo whose full dataset the chart doesn't draw (it has
 * no arrow there to show it by), which are then drawn on their own rows.
 */
function withUnnestedDemos<T>(
  all: EtlStatsEntry[],
  shown: EtlStatsEntry[],
  parents: ReadonlyMap<string, string>,
  build: (entries: EtlStatsEntry[]) => T,
  rowsOf: (model: T) => readonly string[]
): T {
  const model = build(shown);
  const drawn = new Set(rowsOf(model));
  const unnested = all.filter(entry => {
    const parent = parents.get(entry.label);
    return parent !== undefined && !shown.includes(entry) && !drawn.has(parent);
  });
  return unnested.length === 0 ? model : build(all.filter(e => shown.includes(e) || unnested.includes(e)));
}

/** The rows of a chart with one row per dataset. */
const chartRows = (model: ChartModel): readonly string[] => model.rows ?? [];

/** No full dataset's demos shown. */
const NONE_OPEN: readonly string[] = [];

/** Every full dataset's demos shown. */
const ALL_OPEN = 'all';

/**
 * The datasets a section shows: every full dataset, demos without one, and the demos of those in `open` (all, for
 * `ALL_OPEN`). The list is the same object until one of these changes.
 */
function useShown(
  entries: EtlStatsEntry[],
  parents: ReadonlyMap<string, string>,
  open: readonly string[] | typeof ALL_OPEN = NONE_OPEN
): EtlStatsEntry[] {
  return useMemo(
    () =>
      entries.filter(entry => {
        const parent = parents.get(entry.label);
        return parent === undefined || open === ALL_OPEN || open.includes(parent);
      }),
    [entries, parents, open]
  );
}

/** Below this width the summary table stacks each dataset's cells, each after its heading, rather than scrolling. */
const STACKED = '@media (max-width: 599.95px)';

/** Styles of the summary table: cells wrap, so it fits beside the table of contents, and it stacks on a phone. */
const SUMMARY_TABLE = {
  ...COMPACT_TABLE,
  '& th, & td': { ...COMPACT_TABLE['& th, & td'], whiteSpace: 'normal' },
  '& thead th': { verticalAlign: 'bottom' },
  // Long versions break anywhere rather than widening their column.
  '& td.dataset-name': { minWidth: '9em', overflowWrap: 'anywhere' },
  '& td.extracted': { whiteSpace: 'nowrap' },
  [STACKED]: {
    '& table, & tbody, & tr': { display: 'block' },
    // The headings stay for screen readers; each cell shows its own.
    '& thead': {
      position: 'absolute',
      width: '1px',
      height: '1px',
      overflow: 'hidden',
      clipPath: 'inset(50%)',
      whiteSpace: 'nowrap',
    },
    '& tr': { py: 0.75 },
    // Each dataset's heading heads its block rather than staying in view, on its row's shading. (These selectors
    // match those that make the heading stay in view, so that they win over them.)
    '& tr > th:first-of-type, & tbody tr:nth-of-type(2n) > th:first-of-type': {
      position: 'static',
      boxShadow: 'none',
      background: 'none',
    },
    '& th, & td': { display: 'block', border: 0, py: 0.25, px: 1.25, textAlign: 'left' },
    '& td, & td.extracted': {
      display: 'grid',
      gridTemplateColumns: '8.5em minmax(0, 1fr)',
      columnGap: 1,
      whiteSpace: 'normal',
    },
    '& td.dataset-name': { minWidth: 0 },
    '& td::before': { content: 'attr(data-label)', color: 'text.secondary' },
  },
} as const;

/** The columns of the summary table after the dataset's label. */
const SUMMARY_COLUMNS = ['Dataset name and version', 'Stats file', 'Extracted', 'Schema'] as const;

/** Which dataset, file and repository each dataset's numbers come from, and when they were extracted. */
function SummaryTable({ entries, tree }: { entries: EtlStatsEntry[]; tree: DemoTree }): React.JSX.Element {
  const [nameColumn, fileColumn, extractedColumn, schemaColumn] = SUMMARY_COLUMNS;
  const indent = anyWithDemos(
    entries.map(entry => entry.label),
    tree
  );
  return (
    <Box sx={SUMMARY_TABLE}>
      <table aria-label="Datasets and their stats files">
        <thead>
          <tr>
            <th scope="col">Dataset</th>
            {SUMMARY_COLUMNS.map(header => (
              <th key={header} scope="col">
                {header}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {entries.map(entry => (
            <tr key={entry.id}>
              <th scope="row">
                <DatasetLabel label={entry.label} tree={tree} indent={indent} />
              </th>
              {/* Each cell holds one element, the second column of its row when the table is stacked. */}
              <td className="dataset-name" data-label={nameColumn}>
                <span>
                  {datasetName(entry)}
                  {entry.datasetOverride && <sup>{OVERRIDE_MARK}</sup>}
                </span>
              </td>
              <td data-label={fileColumn}>
                <div>
                  <ExternalLink href={statsFileUrl(entry)}>{entry.path.split('/').pop()}</ExternalLink>
                  <Box component="span" sx={{ display: 'block', color: 'text.secondary' }}>
                    {entry.host === 'site' ? (
                      "in this site's repository"
                    ) : (
                      <>
                        in{' '}
                        <ExternalLink href={githubRepoUrl(entry.githubRepo)}>{entry.githubRepo}</ExternalLink>
                      </>
                    )}
                  </Box>
                </div>
              </td>
              <td className="extracted" data-label={extractedColumn}>
                {formatDate(entry.extractedAt)}
              </td>
              <td data-label={schemaColumn}>{schemaDescription(entry)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </Box>
  );
}

/** No recorded locations, for global data without them. */
const NO_LOCATIONS: DatasetLocationsConfig = { locations: [], unplaced: [] };

/** Marks a dataset name and version set in this site's configuration rather than taken from the stats file. */
const OVERRIDE_MARK = '†';

/** Whether the current versions of the ETLs' files are being loaded, were loaded, or can't be. */
export type LiveState =
  | { status: 'checking' }
  | { status: 'done'; live: LiveStats }
  | { status: 'unavailable' };

/**
 * Loads the current versions of the ETLs' stats files from GitHub once the page is open (see
 * src/lib/etlSummaryStats/live.ts). Until then, and wherever that fails, the page shows the versions the build
 * collected. Where the browser has no `fetch` (and when rendering at build time), it does nothing.
 */
function useLiveStats(data: EtlStatsPageData | undefined): LiveState {
  const [state, setState] = useState<LiveState>({ status: 'checking' });
  useEffect(() => {
    if (!data) return undefined;
    if (typeof fetch !== 'function') {
      setState({ status: 'unavailable' });
      return undefined;
    }
    let cancelled = false;
    setState({ status: 'checking' });
    loadLiveStats(data.datasets, (url, init) => fetch(url, init)).then(live => {
      if (!cancelled) setState({ status: 'done', live });
    });
    return () => {
      cancelled = true;
    };
  }, [data]);
  return state;
}

/** "A", "A and B", "A, B and C". */
const listNames = (names: string[]): string =>
  names.length <= 1 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;

/** What the page says about loading the current versions of the ETLs' files, of which it tracks `tracked`. */
export function liveNote(state: LiveState, tracked: number): string {
  if (tracked === 0) return '';
  if (state.status === 'checking')
    return ' Checking the ETLs’ repositories for newer versions of their files…';
  if (state.status === 'unavailable' || state.live.loaded === 0) {
    return (
      ' Their current versions could not be loaded from GitHub, so the page shows the versions this site ' +
      'collected.'
    );
  }
  const { loaded, changed, failed } = state.live;
  const files =
    failed.length === 0
      ? loaded === 1
        ? 'the ETL’s file'
        : `the ${loaded} ETL files`
      : `${loaded} of the ${tracked} ETL files`;
  const since =
    changed === 0
      ? `${loaded === 1 ? 'it is the same as the version' : 'they are the same as the versions'} this site collected`
      : `${changed} ${changed === 1 ? 'has' : 'have'} changed since this site collected ${changed === 1 ? 'it' : 'them'}`;
  const missed =
    failed.length === 0
      ? ''
      : ` ${listNames(failed)} could not be loaded, so ${failed.length === 1 ? 'it shows the version' : 'they show the versions'} this site collected.`;
  return ` The page loaded the current version${loaded === 1 ? '' : 's'} of ${files} from GitHub when you opened it; ${since}.${missed}`;
}

export default function DatasetStatistics(): React.JSX.Element {
  const data = usePluginData(ETL_SUMMARY_STATS_PLUGIN) as EtlStatsPageData | undefined;
  const liveState = useLiveStats(data);
  // The full datasets whose demos each section shows, and whether the charts without rows show demos.
  const [openDemos, setOpenDemos] = useState<Partial<Record<NestedSection, string[]>>>({});
  const [demosShown, setDemosShown] = useState<Partial<Record<DemoToggleChart, boolean>>>({});
  const [perSubjectMetric, setPerSubjectMetric] = useState<PerSubjectMetric>('events');
  const [breadth, setBreadth] = useState<BreadthMeasure>('subjects');
  const [bubbleSize, setBubbleSize] = useState<BreadthMeasure>('uniqueCodes');
  const [missingCodes, setMissingCodes] = useState<MissingCodesView>('share');
  const [highlight, setHighlight] = useState<string | null>(null);
  // Each chart's axis scales; every axis that can be logarithmic starts out so.
  const [scales, setScales] = useState<Partial<Record<ScaledChart, AxisScales>>>({});
  const narrow = useMediaQuery(NARROW_SCREEN);

  // The current versions of the ETLs' files once they are loaded, else those the build collected.
  const datasets = liveState.status === 'done' ? liveState.live.datasets : data?.datasets;
  const allEntries = useMemo(() => orderDatasets(datasets ?? []), [datasets]);
  const parents = useMemo(() => demoParents(allEntries), [allEntries]);
  const demos = useMemo(() => {
    const byParent = new Map<string, string[]>();
    for (const [demo, parent] of parents) byParent.set(parent, [...(byParent.get(parent) ?? []), demo]);
    return byParent;
  }, [parents]);
  const toggleDemos = useCallback(
    (section: NestedSection, parent: string) =>
      setOpenDemos(prev => {
        const open = prev[section] ?? NONE_OPEN;
        return {
          ...prev,
          [section]: open.includes(parent) ? open.filter(label => label !== parent) : [...open, parent],
        };
      }),
    []
  );
  // Each section's tree. Each section's datasets stay the same list until its own demos are opened or closed, so
  // only its chart is redrawn.
  const treeOf = (section: NestedSection): DemoTree => ({
    parents,
    demos,
    open: openDemos[section] ?? NONE_OPEN,
    onToggle: parent => toggleDemos(section, parent),
  });
  const filesEntries = useShown(allEntries, parents, openDemos.files);
  const sizeEntries = useShown(allEntries, parents, openDemos.size);
  const perSubjectEntries = useShown(allEntries, parents, openDemos.perSubject);
  const paceEntries = useShown(allEntries, parents, openDemos.pace);
  const followUpEntries = useShown(allEntries, parents, openDemos.followUp);
  const ageEntries = useShown(allEntries, parents, openDemos.age);
  const coverageEntries = useShown(allEntries, parents, openDemos.coverage);
  const vocabularyEntries = useShown(allEntries, parents, openDemos.vocabularies);
  const healthEntries = useShown(allEntries, parents, openDemos.health);
  const depthEntries = useShown(allEntries, parents, demosShown.depth ? ALL_OPEN : NONE_OPEN);
  const tailEntries = useShown(allEntries, parents, demosShown.tail ? ALL_OPEN : NONE_OPEN);
  const scaleOf = (chart: ScaledChart, axis: Axis): AxisScale =>
    scales[chart]?.[axis] ?? INITIAL_SCALE[chart] ?? 'log';
  const size = useMemo(
    () => withUnnestedDemos(allEntries, sizeEntries, parents, e => sizeChart(e, scales.size?.x), chartRows),
    [allEntries, sizeEntries, parents, scales.size]
  );
  const depth = useMemo(
    () => depthBreadthChart(depthEntries, { narrow, breadth, size: bubbleSize, scales: scales.depth }),
    [depthEntries, narrow, breadth, bubbleSize, scales.depth]
  );
  const perSubject = useMemo(
    () =>
      withUnnestedDemos(
        allEntries,
        perSubjectEntries,
        parents,
        e => perSubjectChart(e, perSubjectMetric, scales.perSubject?.x),
        chartRows
      ),
    [allEntries, perSubjectEntries, parents, perSubjectMetric, scales.perSubject]
  );
  const pace = useMemo(
    () => withUnnestedDemos(allEntries, paceEntries, parents, e => paceChart(e, scales.pace?.x), chartRows),
    [allEntries, paceEntries, parents, scales.pace]
  );
  const followUpScale = scales.followUp?.x;
  const followUp = useMemo(
    () =>
      withUnnestedDemos(
        allEntries,
        followUpEntries,
        parents,
        e => ageFollowUpChart(e, 'followUpDays', followUpScale),
        chartRows
      ),
    [allEntries, followUpEntries, parents, followUpScale]
  );
  const ageScale = scales.age?.x ?? INITIAL_SCALE.age;
  const age = useMemo(
    () =>
      withUnnestedDemos(
        allEntries,
        ageEntries,
        parents,
        e => ageFollowUpChart(e, 'ageYears', ageScale),
        chartRows
      ),
    [allEntries, ageEntries, parents, ageScale]
  );
  const coverage = useMemo(
    () => withUnnestedDemos(allEntries, coverageEntries, parents, coverageChart, chartRows),
    [allEntries, coverageEntries, parents]
  );
  const datasetLabels = useMemo(() => allEntries.map(entry => entry.label), [allEntries]);
  const codeTail = useMemo(
    () => codeTailChart(tailEntries, highlight, datasetLabels, { narrow, scales: scales.tail }),
    [tailEntries, highlight, datasetLabels, narrow, scales.tail]
  );
  const vocabularies = useMemo(
    () =>
      withUnnestedDemos(
        allEntries,
        vocabularyEntries,
        parents,
        vocabularyChart,
        model => model.rowLabels.labels
      ),
    [allEntries, vocabularyEntries, parents]
  );
  const health = useMemo(() => healthCheck(healthEntries, { missingCodes }), [healthEntries, missingCodes]);

  if (!data || data.datasets.length === 0) {
    return (
      <Alert severity="warning">
        No dataset statistics could be collected when this site was built. Each ETL&apos;s stats file is
        linked from its repository on GitHub.
      </Alert>
    );
  }

  /** Whether a chart's axis is drawn logarithmic: it can be, and its toggle is on log. */
  const isLog = (chart: ScaledChart, model: ChartModel, axis: Axis = 'x'): boolean =>
    model.logAxes.includes(axis) && scaleOf(chart, axis) === 'log';
  /** A log/linear toggle for each axis of the chart that can be logarithmic. */
  const scaleToggles = (chart: ScaledChart, model: ChartModel): React.ReactNode[] =>
    model.logAxes.map(axis => (
      <ScaleToggle
        key={axis}
        axis={axis}
        value={scaleOf(chart, axis)}
        onChange={scale => setScales(prev => ({ ...prev, [chart]: { ...prev[chart], [axis]: scale } }))}
      />
    ));

  const nestedDemos = [...parents.keys()];
  const minCellSizes = [...new Set(allEntries.map(entry => entry.minCellSize).filter(n => n !== null))];
  const problems = filesEntries.filter(entry => entry.problem);
  const caveats = filesEntries.filter(entry => entry.caveat);
  const missing = data.reposWithoutStats;
  const overridden = filesEntries.some(entry => entry.datasetOverride);
  /** The toggle that shows or hides the demo datasets in a chart without rows. */
  const demoToggle = (chart: DemoToggleChart): React.ReactNode =>
    nestedDemos.length > 0 && (
      <MetricToggle
        key="demos"
        label="Demo datasets"
        options={DEMO_CHOICES}
        value={demosShown[chart] ? 'show' : 'hide'}
        onChange={choice => setDemosShown(prev => ({ ...prev, [chart]: choice === 'show' }))}
      />
    );
  /** A chart with one row per dataset, with an arrow on each full dataset that shows its demos below it. */
  const rowChart = (section: NestedSection, model: ChartModel, label: string): React.ReactNode =>
    model.figure && (
      <RowChart figure={model.figure} rows={model.rows ?? []} label={label} tree={treeOf(section)} />
    );
  const measure = (key: BreadthMeasure) =>
    BREADTH_MEASURES.find(option => option.key === key) as (typeof BREADTH_MEASURES)[number];
  const across = measure(breadth);
  const sizedBy = measure(bubbleSize);
  const tailLog = { x: isLog('tail', codeTail, 'x'), y: isLog('tail', codeTail, 'y') };
  const tailAxes =
    tailLog.x === tailLog.y
      ? `both ${tailLog.x ? 'logarithmic' : 'linear'}`
      : `${tailLog.x ? 'logarithmic' : 'linear'} across and ${tailLog.y ? 'logarithmic' : 'linear'} up`;

  return (
    <div>
      <Alert severity="info" variant="outlined" sx={{ mb: 2 }}>
        {allEntries.some(entry => entry.host === 'site') ? (
          <>
            Every number here comes from a stats file that <code>meds_summary_stats</code> computed on a copy
            of the dataset. ETL maintainers publish these files in their repositories, and some are committed
            to this site&apos;s repository; the table links to each file and gives the date it was extracted.
          </>
        ) : (
          <>
            Every number here comes from the stats file that an ETL&apos;s maintainers computed on their own
            copy of the data and published in their repository; the table links to each file and gives the
            date it was extracted.
          </>
        )}
        {data.updatedAt ? ` This site collected the files on ${formatDate(data.updatedAt)}.` : ''}
        <span aria-live="polite">{liveNote(liveState, data.datasets.filter(isLiveTracked).length)}</span>{' '}
        Cells backed by
        {minCellSizes.length === 1 ? ` fewer than ${minCellSizes[0]} subjects` : ' too few subjects'} are
        suppressed by <code>meds_summary_stats</code>, and are shown as suppressed, never filled in. Every row
        of a dataset counts as one event, including rows that share a subject and time.
      </Alert>

      {nestedDemos.length > 0 && (
        <Typography variant="body2" color="text.secondary" component="p" sx={{ mb: 2 }}>
          Demo datasets, small and openly available samples of a full dataset ({listOf(nestedDemos)}), are
          listed under their full dataset in each chart and table. Click the arrow beside the full
          dataset&apos;s name to show its demo below it; the charts without one row per dataset have a toggle
          instead.
        </Typography>
      )}

      <Box component="section" aria-labelledby={SECTIONS.files.id} sx={{ mb: 5 }}>
        <Heading as="h2" id={SECTIONS.files.id}>
          {SECTIONS.files.title}
        </Heading>
        <SummaryTable entries={filesEntries} tree={treeOf('files')} />
        {overridden && (
          <Typography variant="body2" color="text.secondary" component="p" sx={{ mt: 1 }}>
            {OVERRIDE_MARK} Set in this site&apos;s configuration (
            <code>static/data/etl_summary_stats.yaml</code>) rather than taken from the stats file.
          </Typography>
        )}
        {problems.map(entry => (
          <Alert key={entry.id} severity="warning" sx={{ mt: 1 }}>
            <strong>{entry.label}</strong>: {entry.problem} It is listed here but left out of the charts.
          </Alert>
        ))}
        {caveats.map(entry => (
          <Alert key={entry.id} severity="info" sx={{ mt: 1 }}>
            <strong>{entry.label}</strong>: {entry.caveat}
          </Alert>
        ))}
        {missing.length > 0 && (
          <Typography variant="body2" color="text.secondary" component="p" sx={{ mt: 1 }}>
            No stats file yet in {missing.length === 1 ? 'this ETL repository' : 'these ETL repositories'}{' '}
            from the ecosystem:{' '}
            {missing.map((repo, i) => (
              <React.Fragment key={repo.githubRepo}>
                {i > 0 && ', '}
                <ExternalLink href={githubRepoUrl(repo.githubRepo)}>{repo.name}</ExternalLink>
              </React.Fragment>
            ))}
            .
          </Typography>
        )}
      </Box>

      <DatasetLocations
        {...SECTIONS.locations}
        config={data.locations ?? NO_LOCATIONS}
        labels={datasetLabels}
      />

      <ChartSection
        {...SECTIONS.size}
        description={`Events (rows) and distinct codes in each dataset, side by side, with the most events first. ${valueAxisSentence(isLog('size', size))} The table below also lists each dataset's subjects.`}
        controls={scaleToggles('size', size)}
        skipped={size.skipped}
        table={size.table}
      >
        {rowChart('size', size, 'Events and unique codes per dataset, grouped bars, most events first')}
      </ChartSection>

      <ChartSection
        {...SECTIONS.depth}
        description={`One bubble per dataset. Across is its breadth: the number of ${across.noun} it has. Up is its depth: the median number of events per subject. The bubble's area shows the number of ${sizedBy.noun}${bubbleSize === breadth ? ', as the horizontal axis does' : ''}. ${axesSentence({ x: isLog('depth', depth, 'x'), y: isLog('depth', depth, 'y') })} Datasets further right are broader, and those higher up are deeper.`}
        controls={
          depth.figure && [
            <MetricToggle
              key="breadth"
              label="Breadth"
              options={BREADTH_MEASURES}
              value={breadth}
              onChange={setBreadth}
            />,
            <MetricToggle
              key="size"
              label="Bubble size"
              options={BREADTH_MEASURES}
              value={bubbleSize}
              onChange={setBubbleSize}
            />,
            ...scaleToggles('depth', depth),
            demoToggle('depth'),
          ]
        }
        skipped={depth.skipped}
        table={depth.table}
      >
        {depth.figure && (
          <>
            <Plot
              figure={depth.figure}
              label={`${across.label} against median events per subject, one bubble per dataset, sized by ${sizedBy.noun}`}
            />
            <BubbleKey model={depth} />
          </>
        )}
      </ChartSection>

      <ChartSection
        {...SECTIONS.perSubject}
        description={`The spread across subjects: each box runs from the 25th to the 75th percentile with the median marked inside, and the whiskers reach the 5th and 95th percentiles. The stats files publish no minimum or maximum, by design. ${valueAxisSentence(isLog('perSubject', perSubject))}`}
        controls={[
          <MetricToggle
            key="metric"
            label="Per-subject measure"
            options={PER_SUBJECT_METRICS}
            value={perSubjectMetric}
            onChange={setPerSubjectMetric}
          />,
          ...scaleToggles('perSubject', perSubject),
        ]}
        notes={perSubject.notes}
        skipped={perSubject.skipped}
        table={perSubject.table}
      >
        {rowChart(
          'perSubject',
          perSubject,
          `${(PER_SUBJECT_METRICS.find(m => m.key === perSubjectMetric) as { axis: string }).axis}, box chart per dataset`
        )}
      </ChartSection>

      <ChartSection
        {...SECTIONS.pace}
        description={
          <>
            How densely each dataset records data: each subject&apos;s own rate, their timed events divided by
            the days from their earliest to their latest one, as <code>per_subject.measurements_per_day</code>{' '}
            in a stats file gives it. <code>meds_summary_stats</code> writes this from version 0.0.4 (stats
            schema version 2) on, so files written by earlier versions don&apos;t have it. Birth and death
            records are left out, so that birth dates and registry deaths don&apos;t stretch the span, and
            subjects with fewer than two distinct timestamps have no rate and aren&apos;t counted. Each box
            runs from the 25th to the 75th percentile of subjects, with the median marked inside, and the
            whiskers reach the 5th and 95th percentiles. Very short records give very large rates, so the
            chart shows these percentiles rather than the mean. The datasets are ranked by their median.
            {pace.figure ? ` ${valueAxisSentence(isLog('pace', pace))}` : ''}
          </>
        }
        controls={scaleToggles('pace', pace)}
        notes={pace.notes}
        skipped={pace.skipped}
        table={pace.table}
      >
        {rowChart('pace', pace, `${PACE_LABEL}, box chart per dataset`)}
      </ChartSection>

      <ChartSection
        {...SECTIONS.followUp}
        description={
          <>
            How long each dataset observed its subjects: each subject&apos;s follow-up, the days from their
            earliest to their latest timed event, as <code>per_subject.follow_up_days</code> in a stats file
            gives it. Unlike the record span above, it leaves out birth and death records, so that birth dates
            and registry deaths don&apos;t stretch it. A subject whose events all share one time has a
            follow-up of zero. {schemaThreeSentence} {boxSentence}
            {followUp.figure
              ? ` ${valueAxisSentence(isLog('followUp', followUp))}${isLog('followUp', followUp) ? '' : ' It is labelled in years of 365.25 days.'}`
              : ''}
          </>
        }
        controls={scaleToggles('followUp', followUp)}
        notes={followUp.notes}
        skipped={followUp.skipped}
        table={followUp.table}
      >
        {rowChart('followUp', followUp, `${ageFollowUpAxis('followUpDays')}, box chart per dataset`)}
      </ChartSection>

      <ChartSection
        {...SECTIONS.age}
        description={
          <>
            How old each dataset&apos;s subjects were: each subject&apos;s age in years halfway through their
            follow-up, counted from their birth record, as <code>per_subject.age_years</code> in a stats file
            gives it. Subjects without a birth record have no age and aren&apos;t counted. Ages of 90 or more
            are counted as 90, as HIPAA&apos;s Safe Harbor method requires, so a percentile of 90 means 90 or
            older. {schemaThreeSentence} {boxSentence}
            {age.figure ? ` ${valueAxisSentence(isLog('age', age))}` : ''}
          </>
        }
        controls={scaleToggles('age', age)}
        notes={age.notes}
        skipped={age.skipped}
        table={age.table}
      >
        {rowChart('age', age, `${ageFollowUpAxis('ageYears')}, box chart per dataset`)}
      </ChartSection>

      <ChartSection
        {...SECTIONS.coverage}
        description="Birth, Death and Static: the share of subjects with a birth record, a death record and static (time-less) data. Numeric: the share of events that carry a numeric value. Darker cells are higher shares."
        skipped={coverage.skipped}
      >
        {rowChart('coverage', coverage, 'Record coverage per dataset, heatmap')}
      </ChartSection>

      <ChartSection
        {...SECTIONS.tail}
        description={
          <>
            For each dataset, the share of events whose code is not among its N most frequent codes (up),
            against N (across). {axesSentence(tailLog)}{' '}
            {tailLog.x && tailLog.y
              ? "As in a power-law plot, a curve that falls in a straight line means that code frequencies fall off as a power of their rank, as in Zipf's law. The steeper a curve falls, the faster its tail thins out. One that drops a labelled gridline (ten times fewer events outside) for every labelled gridline across (ten times as many codes) has a slope of −1; a flatter one has a longer tail of rarer codes. Curves bend down as they near a dataset's number of codes, where the tail runs out."
              : 'With both axes logarithmic, the chart is a power-law plot, on which a straight curve means that code frequencies fall off as a power of their rank.'}{' '}
            No line is fitted: the points are the published figures, joined by lines. They are the shares of
            the top 10, 100 and 1,000 codes, and how many codes it takes to cover 50%, 90% and 99% of events
            (leaving 50%, 10% and 1% outside).{' '}
            {tailLog.y
              ? "A point that leaves nothing outside, such as all of a dataset's codes, can't go on a logarithmic axis and is left out. "
              : ''}
            Each dataset has its own colour, line style and marker; click a legend entry to hide that dataset,
            double-click it to show only that one, or highlight one to compare it against the rest.
          </>
        }
        controls={
          codeTail.options.length > 0 && [
            <DatasetSelect
              key="highlight"
              label="Highlight"
              emptyOption="None"
              options={codeTail.options}
              value={codeTail.highlighted ?? ''}
              onChange={value => setHighlight(value || null)}
            />,
            ...scaleToggles('tail', codeTail),
            demoToggle('tail'),
          ]
        }
        skipped={codeTail.skipped}
        table={codeTail.table}
      >
        {codeTail.figure && (
          <Plot
            figure={codeTail.figure}
            label={`Share of events outside the most frequent codes against the number of codes, ${tailAxes}, one curve per dataset${
              codeTail.highlighted
                ? `, ${codeTail.highlighted} highlighted`
                : ', each in its own colour and line style'
            }`}
          />
        )}
      </ChartSection>

      <ChartSection
        {...SECTIONS.vocabularies}
        description={
          <>
            How each dataset&apos;s codes map to vocabularies such as LOINC or ICD-10, through the parent
            codes in its code metadata. Every cell is a share, printed and shaded on a logarithmic scale
            (darker is larger) so that small shares still show. The first two columns count each event and
            code once: <strong>{MAPPING_COLUMNS[0].label}</strong> is the share of events whose code maps to
            any vocabulary, de-duplicated, and <strong>{MAPPING_COLUMNS[1].label}</strong> the share of the
            distinct codes in the data that have a parent code. After the gap, each column is one vocabulary
            {vocabularies.icdVocabularies.length > 0 ? ` (${ICD_GROUP} groups several, see below)` : ''}: the
            share of events whose code has a parent in it. A code can map into several vocabularies, so a
            row&apos;s vocabulary shares can add up to more than its {MAPPING_COLUMNS[0].label} share.
            Vocabularies used by the most datasets come first, and a blank grey cell means the dataset
            doesn&apos;t use that vocabulary. Datasets whose code metadata maps no codes show 0% and &ldquo;
            {NO_MAPPING}&rdquo;.
          </>
        }
        skipped={vocabularies.skipped}
      >
        {vocabularies.figure && (
          <>
            {/* Its width is queried, so that the hint shows only when the heatmap is wider than the space. */}
            <Box sx={{ containerType: 'inline-size' }}>
              <Typography
                variant="body2"
                color="text.secondary"
                component="p"
                sx={{
                  display: 'none',
                  mt: 0,
                  mb: 1,
                  [`@container (max-width: ${vocabularies.rowLabels.width + vocabularies.minWidth - 1}px)`]: {
                    display: 'block',
                  },
                }}
              >
                Scroll the heatmap sideways to see every vocabulary.
              </Typography>
              <Box sx={{ display: 'flex' }}>
                <RowLabels {...vocabularies.rowLabels} tree={treeOf('vocabularies')} />
                <Box sx={{ flex: 1, minWidth: 0 }}>
                  <Plot
                    figure={vocabularies.figure}
                    minWidth={vocabularies.minWidth}
                    label="Share of events mapped to any vocabulary and to each vocabulary, per dataset, heatmap"
                  />
                </Box>
              </Box>
            </Box>
            {vocabularies.anyRecognized && (
              <Typography variant="body2" color="text.secondary" component="p" sx={{ mt: 1, mb: 0 }}>
                {OMOP_MARK} A standard OMOP CDM vocabulary, as recognised by <code>meds_summary_stats</code>.
              </Typography>
            )}
            {vocabularies.icdVocabularies.length > 0 && (
              <Typography variant="body2" color="text.secondary" component="p" sx={{ mt: 1, mb: 0 }}>
                <strong>{ICD_GROUP}</strong> groups the vocabularies whose names start with ICD:{' '}
                {listOf(vocabularies.icdVocabularies)}. Its cell is the share of events whose code has a
                parent in at least one of them. Where the stats file reports that no code has parents in more
                than one vocabulary, that is the sum of their shares. Otherwise a code can count in several,
                and the file only bounds the share: from below by the largest ICD share, and by the share
                mapped to any vocabulary minus the shares of all other vocabularies (including suppressed
                ones, and parent codes that name none, where the file gives these); from above by the sum of
                the ICD shares, and by the share mapped to any vocabulary. The cell gives one value where the
                bounds round alike, and the range otherwise
                {vocabularies.icdRanges.length > 0 ? ` (${listOf(vocabularies.icdRanges)})` : ''}.
                {vocabularies.icdWithSuppressed
                  ? ' Suppressed vocabularies are not named, so none of them is counted as ICD.'
                  : ''}{' '}
                Hover over a cell for each ICD vocabulary&apos;s own share.
              </Typography>
            )}
          </>
        )}
      </ChartSection>

      <ChartSection
        {...SECTIONS.health}
        description={`Invariants every MEDS dataset should meet, from each stats file. A check mark means the check passes, a warning sign that it needs a look, and a question mark that the stats file doesn't report it. Codes with a description pass at ${formatPercent(DESCRIPTION_THRESHOLD)} or more. The versions, and codes listed in codes.parquet but not used, are information without a verdict.`}
        controls={
          health.anyMissingCodes && (
            <MetricToggle
              label="Missing codes"
              options={MISSING_CODES_VIEWS}
              value={missingCodes}
              onChange={setMissingCodes}
            />
          )
        }
        skipped={health.skipped}
      >
        <HealthTable model={health} tree={treeOf('health')} />
      </ChartSection>
    </div>
  );
}
