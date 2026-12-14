import React, { useEffect, useMemo, useState } from 'react';
import {
  Box,
  CircularProgress,
  FormControl,
  InputLabel,
  MenuItem,
  Select,
  Tab,
  Tabs,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  Paper,
  Typography,
  Chip,
  Tooltip,
} from '@mui/material';
import BrowserOnly from '@docusaurus/BrowserOnly';
import { Data, Layout } from 'plotly.js';

import { loadMedsDevResults } from '@site/src/lib/MEDS-DEV/load';
import {
  BenchmarkRow,
  CHANCE_SCORE,
  ComparableScore,
  NO_METRICS_DESCRIPTION,
  NO_METRICS_LABEL,
  benchmarkRows,
  comparableScore,
  noMetricsReason,
  rankRow,
  rowKeyOf,
  spansDatasets,
} from '@site/src/lib/MEDS-DEV/benchmark';
import { BenchmarkEntryWithId, Metrics, Result } from '@site/src/lib/MEDS-DEV/types';
import PlotlyWrapper from '@site/src/components/MEDS-DEV/plots/PlotlyWrapper';

// ─── Constants & Types ───────────────────────────────────────────

const METRIC_OPTIONS: { key: keyof Metrics; label: string; description: string }[] = [
  { key: 'roc_auc_score', label: 'AUROC', description: 'Area under ROC curve' },
  {
    key: 'average_precision_score',
    label: 'Avg Precision',
    description: 'Average precision (area under PR curve)',
  },
  { key: 'f1_score', label: 'F1 Score', description: 'F1 score at default threshold' },
  { key: 'binary_accuracy', label: 'Accuracy', description: 'Binary classification accuracy' },
];

const METRIC_SET_OPTIONS = [
  { key: 'samples_equally_weighted', label: 'Sample-weighted' },
  { key: 'subjects_equally_weighted', label: 'Subject-weighted' },
];

// Color palette for models (colorblind-friendly)
const MODEL_COLORS: Record<string, string> = {};
const PALETTE = [
  '#2563eb',
  '#dc2626',
  '#16a34a',
  '#9333ea',
  '#ea580c',
  '#0891b2',
  '#be185d',
  '#65a30d',
  '#7c3aed',
  '#d97706',
];

function getModelColor(model: string): string {
  if (!MODEL_COLORS[model]) {
    const idx = Object.keys(MODEL_COLORS).length % PALETTE.length;
    MODEL_COLORS[model] = PALETTE[idx];
  }
  return MODEL_COLORS[model];
}

// ─── Utility Functions ───────────────────────────────────────────

/** Extract short task name from full path, e.g. "mortality/in_icu/first_24h" → "In ICU (24h)" */
function shortTaskName(task: string): string {
  const parts = task.split('/');
  // Remove common suffixes like "first_24h"
  const timeframe = parts[parts.length - 1];
  const core = parts.slice(0, -1).join('/');
  const timeSuffix = timeframe === 'first_24h' ? '24h' : timeframe.replace(/_/g, ' ');
  const coreName = core
    .split('/')
    .slice(1)
    .map(p => p.replace(/_/g, ' '))
    .map(p => p.charAt(0).toUpperCase() + p.slice(1))
    .join(' → ');
  return `${coreName} (${timeSuffix})`;
}

/** Extract task family from full task path */
function taskFamily(task: string): string {
  return task
    .split('/')[0]
    .replace(/_/g, ' ')
    .replace(/\b\w/g, c => c.toUpperCase());
}

/** Row label: the task, plus the dataset when the rows span several datasets. */
function rowLabel(row: BenchmarkRow, withDataset: boolean): string {
  return withDataset ? `${shortTaskName(row.task)} · ${row.dataset}` : shortTaskName(row.task);
}

function getMetricValue(
  entry: BenchmarkEntryWithId,
  metricSet: string,
  metricKey: keyof Metrics
): number | null {
  const metrics = entry.result?.[metricSet as keyof Result];
  if (!metrics) return null;
  const val = (metrics as Metrics)[metricKey];
  return val ?? null;
}

/** The label of a result without metrics ("n/a", "failed"), or null when it has metrics or no status. */
function noMetricsLabel(entry: BenchmarkEntryWithId | undefined): string | null {
  const reason = entry ? noMetricsReason(entry) : null;
  return reason ? NO_METRICS_LABEL[reason] : null;
}

/** Get cell background color for a value given the range [0, 1], relative to the best in the row */
function cellColor(value: number | null, bestInRow: number | null): string {
  if (value === null) return 'transparent';
  if (bestInRow !== null && value === bestInRow) return 'rgba(22, 163, 74, 0.15)';
  if (value >= 0.7) return 'rgba(22, 163, 74, 0.07)';
  if (value >= 0.5) return 'rgba(234, 179, 8, 0.07)';
  return 'rgba(220, 38, 38, 0.05)';
}

// ─── Shared Filter Bar ──────────────────────────────────────────

interface FilterBarProps {
  allDatasets: string[];
  dataset: string;
  setDataset: (v: string) => void;
  metricSet: string;
  setMetricSet: (v: string) => void;
  metricKey: keyof Metrics;
  setMetricKey: (v: keyof Metrics) => void;
  showMetricSelector?: boolean;
}

function FilterBar({
  allDatasets,
  dataset,
  setDataset,
  metricSet,
  setMetricSet,
  metricKey,
  setMetricKey,
  showMetricSelector = true,
}: FilterBarProps) {
  return (
    <Box sx={{ display: 'flex', gap: '1rem', mb: 2, flexWrap: 'wrap', alignItems: 'center' }}>
      <FormControl size="small" sx={{ minWidth: 160 }}>
        <InputLabel>Dataset</InputLabel>
        <Select value={dataset} label="Dataset" onChange={e => setDataset(e.target.value)}>
          {allDatasets.length === 1 ? (
            <MenuItem value={allDatasets[0]}>{allDatasets[0]}</MenuItem>
          ) : (
            [
              <MenuItem key="__all" value="">
                <em>All</em>
              </MenuItem>,
              ...allDatasets.map(d => (
                <MenuItem key={d} value={d}>
                  {d}
                </MenuItem>
              )),
            ]
          )}
        </Select>
      </FormControl>

      <FormControl size="small" sx={{ minWidth: 180 }}>
        <InputLabel>Weighting</InputLabel>
        <Select value={metricSet} label="Weighting" onChange={e => setMetricSet(e.target.value)}>
          {METRIC_SET_OPTIONS.map(m => (
            <MenuItem key={m.key} value={m.key}>
              {m.label}
            </MenuItem>
          ))}
        </Select>
      </FormControl>

      {showMetricSelector && (
        <FormControl size="small" sx={{ minWidth: 160 }}>
          <InputLabel>Metric</InputLabel>
          <Select
            value={metricKey}
            label="Metric"
            onChange={e => setMetricKey(e.target.value as keyof Metrics)}
          >
            {METRIC_OPTIONS.map(m => (
              <MenuItem key={m.key} value={m.key}>
                {m.label}
              </MenuItem>
            ))}
          </Select>
        </FormControl>
      )}
    </Box>
  );
}

// ─── View 1: Leaderboard Table ──────────────────────────────────

interface LeaderboardViewProps {
  results: BenchmarkEntryWithId[];
  metricSet: string;
  metricKey: keyof Metrics;
}

function LeaderboardView({ results, metricSet, metricKey }: LeaderboardViewProps) {
  const models = useMemo(() => [...new Set(results.map(r => r.model))].sort(), [results]);
  const rows = useMemo(() => benchmarkRows(results), [results]);
  const withDataset = spansDatasets(rows);
  const families = useMemo(() => [...new Set(rows.map(r => taskFamily(r.task)))], [rows]);

  // Build lookup: (dataset, task) row → model → entry
  const lookup = useMemo(() => {
    const m = new Map<string, Map<string, BenchmarkEntryWithId>>();
    for (const r of results) {
      const key = rowKeyOf(r);
      if (!m.has(key)) m.set(key, new Map());
      m.get(key)!.set(r.model, r);
    }
    return m;
  }, [results]);

  if (rows.length === 0) {
    return <Typography color="textSecondary">No results match current filters.</Typography>;
  }

  return (
    <TableContainer component={Paper} variant="outlined" sx={{ maxWidth: '100%', overflowX: 'auto' }}>
      <Table size="small">
        <TableHead>
          <TableRow>
            <TableCell sx={{ fontWeight: 700, minWidth: 220 }}>Task</TableCell>
            {models.map(m => (
              <TableCell key={m} align="center" sx={{ fontWeight: 700, minWidth: 100 }}>
                <Chip
                  label={m}
                  size="small"
                  sx={{
                    backgroundColor: getModelColor(m),
                    color: '#fff',
                    fontWeight: 600,
                    fontSize: '0.75rem',
                  }}
                />
              </TableCell>
            ))}
          </TableRow>
        </TableHead>
        <TableBody>
          {families.map(family => {
            const familyRows = rows.filter(r => taskFamily(r.task) === family);
            return (
              <React.Fragment key={family}>
                <TableRow>
                  <TableCell
                    colSpan={models.length + 1}
                    sx={{
                      fontWeight: 700,
                      fontSize: '0.8rem',
                      textTransform: 'uppercase',
                      letterSpacing: '0.05em',
                      backgroundColor: 'rgba(0,0,0,0.03)',
                      color: 'text.secondary',
                      py: 0.75,
                    }}
                  >
                    {family}
                  </TableCell>
                </TableRow>
                {familyRows.map(row => {
                  const taskRow = lookup.get(row.key);
                  const entries = models.map(m => taskRow?.get(m));
                  const values = entries.map(e => (e ? getMetricValue(e, metricSet, metricKey) : null));
                  const validValues = values.filter((v): v is number => v !== null);
                  const best = validValues.length > 0 ? Math.max(...validValues) : null;

                  return (
                    <TableRow key={row.key} hover>
                      <TableCell sx={{ fontSize: '0.82rem', pl: 3 }}>
                        <Tooltip title={`${row.task} on ${row.dataset}`} placement="right" arrow>
                          <span>{rowLabel(row, withDataset)}</span>
                        </Tooltip>
                      </TableCell>
                      {models.map((m, i) => {
                        const val = values[i];
                        const isBest = val !== null && best !== null && val === best;
                        const entry = entries[i];
                        const reason = val === null && entry ? noMetricsReason(entry) : null;
                        if (reason) {
                          return (
                            <TableCell
                              key={m}
                              align="center"
                              sx={{ color: 'text.disabled', fontSize: '0.78rem', fontStyle: 'italic' }}
                            >
                              <Tooltip title={NO_METRICS_DESCRIPTION[reason]} arrow>
                                <span>{NO_METRICS_LABEL[reason]}</span>
                              </Tooltip>
                            </TableCell>
                          );
                        }
                        return (
                          <TableCell
                            key={m}
                            align="center"
                            sx={{
                              backgroundColor: cellColor(val, best),
                              fontWeight: isBest ? 700 : 400,
                              fontSize: '0.82rem',
                              fontFamily: 'monospace',
                              transition: 'background-color 0.2s',
                            }}
                          >
                            {val !== null ? val.toFixed(3) : '—'}
                          </TableCell>
                        );
                      })}
                    </TableRow>
                  );
                })}
              </React.Fragment>
            );
          })}
        </TableBody>
      </Table>
    </TableContainer>
  );
}

// ─── View 2: Heatmap ────────────────────────────────────────────

interface HeatmapViewProps {
  results: BenchmarkEntryWithId[];
  metricSet: string;
  metricKey: keyof Metrics;
}

function HeatmapView({ results, metricSet, metricKey }: HeatmapViewProps) {
  const models = useMemo(() => [...new Set(results.map(r => r.model))].sort(), [results]);
  const rows = useMemo(() => benchmarkRows(results), [results]);
  const withDataset = spansDatasets(rows);

  // z: the metric (NaN for a gap); text: what each cell says, including why a result has no metrics
  const { z, text } = useMemo(() => {
    const zArr: (number | typeof NaN)[][] = [];
    const textArr: string[][] = [];
    for (const row of rows) {
      const zRow: (number | typeof NaN)[] = [];
      const textRow: string[] = [];
      for (const model of models) {
        const entry = results.find(r => rowKeyOf(r) === row.key && r.model === model);
        const val = entry ? getMetricValue(entry, metricSet, metricKey) : null;
        zRow.push(val ?? NaN);
        textRow.push(val !== null ? val.toFixed(3) : (noMetricsLabel(entry) ?? ''));
      }
      zArr.push(zRow);
      textArr.push(textRow);
    }
    return { z: zArr, text: textArr };
  }, [results, models, rows, metricSet, metricKey]);

  if (rows.length === 0) {
    return <Typography color="textSecondary">No results match current filters.</Typography>;
  }

  const metricLabel = METRIC_OPTIONS.find(m => m.key === metricKey)?.label || metricKey;

  const plotData: Data[] = [
    {
      z,
      x: models,
      y: rows.map(r => rowLabel(r, withDataset)),
      // a heatmap takes one text per cell; plotly.js's types only allow a flat array
      text: text as unknown as string[],
      texttemplate: '%{text}',
      hovertemplate: '%{y}<br>%{x}: %{text}<extra></extra>',
      type: 'heatmap',
      colorscale: [
        [0, '#fee2e2'],
        [0.5, '#fef9c3'],
        [1, '#bbf7d0'],
      ],
      zmin: 0,
      zmax: 1,
      hoverongaps: true,
      colorbar: { title: { text: metricLabel } },
    } as Data,
  ];

  const layout: Partial<Layout> = {
    title: { text: `${metricLabel} by ${withDataset ? 'Task × Dataset' : 'Task'} × Model` },
    xaxis: { title: { text: 'Model' }, side: 'bottom' },
    yaxis: { automargin: true },
    margin: { l: 250, r: 80, t: 60, b: 60 },
    autosize: true,
  };

  return (
    <PlotlyWrapper
      data={plotData}
      layout={layout}
      style={{ width: '100%', height: Math.max(400, rows.length * 50 + 120) + 'px' }}
      useResizeHandler
      config={{ responsive: true }}
    />
  );
}

// ─── View 3: Model Rankings ─────────────────────────────────────

interface RankingsViewProps {
  results: BenchmarkEntryWithId[];
  metricSet: string;
  metricKey: keyof Metrics;
}

function RankingsView({ results, metricSet, metricKey }: RankingsViewProps) {
  const models = useMemo(() => [...new Set(results.map(r => r.model))].sort(), [results]);
  // Each (dataset, task) row is one contest: models are only ranked against results on the same dataset,
  // and only rows with at least two scored models count (a model alone on a row has not won anything).
  const rows = useMemo(() => benchmarkRows(results), [results]);
  const unit = spansDatasets(rows) ? 'task × dataset pairs' : 'tasks';

  // A run without metrics (unsupported or failed) counts at chance level where the metric has one (AUROC 0.5),
  // rather than leaving the row out: skipping a task must not help a model's rank.
  const { winCounts, avgRanks, chanceCounts, contests } = useMemo(() => {
    const wins: Record<string, number> = {};
    const rankSums: Record<string, number> = {};
    const rankCounts: Record<string, number> = {};
    const atChance: Record<string, number> = {};

    for (const m of models) {
      wins[m] = 0;
      rankSums[m] = 0;
      rankCounts[m] = 0;
      atChance[m] = 0;
    }

    let n = 0;
    for (const row of rows) {
      const taskResults = results.filter(r => rowKeyOf(r) === row.key);
      const scored = taskResults
        .map(r => ({
          model: r.model,
          score: comparableScore(getMetricValue(r, metricSet, metricKey), r, metricKey),
        }))
        .filter((s): s is { model: string; score: ComparableScore } => s.score !== null);
      const ranked = rankRow(scored);
      if (!ranked) continue;
      n += 1;

      for (const s of scored) {
        rankSums[s.model] = (rankSums[s.model] || 0) + ranked.ranks[s.model];
        rankCounts[s.model] = (rankCounts[s.model] || 0) + 1;
        if (s.score.imputed) atChance[s.model] = (atChance[s.model] || 0) + 1;
      }
      for (const w of ranked.winners) wins[w] = (wins[w] || 0) + 1;
    }

    const avg: Record<string, number> = {};
    for (const m of models) {
      avg[m] = rankCounts[m] > 0 ? rankSums[m] / rankCounts[m] : models.length;
    }

    return { winCounts: wins, avgRanks: avg, chanceCounts: atChance, contests: n };
  }, [results, models, rows, metricSet, metricKey]);

  if (rows.length === 0 || models.length === 0) {
    return <Typography color="textSecondary">No results match current filters.</Typography>;
  }
  if (contests === 0) {
    return (
      <Typography color="textSecondary">
        No {unit === 'tasks' ? 'task' : 'task × dataset pair'} has results from two or more models yet, so
        there is nothing to rank.
      </Typography>
    );
  }

  const metricLabel = METRIC_OPTIONS.find(m => m.key === metricKey)?.label || metricKey;
  const sortedModels = [...models].sort((a, b) => avgRanks[a] - avgRanks[b]);
  const chance = CHANCE_SCORE[metricKey];

  const plotData: Data[] = [
    {
      x: sortedModels,
      y: sortedModels.map(m => winCounts[m]),
      type: 'bar',
      marker: { color: sortedModels.map(getModelColor) },
      text: sortedModels.map(m => `${winCounts[m]}/${contests}`),
      textposition: 'auto',
      hovertemplate: '%{x}<br>Wins: %{y}/' + contests + '<br>Avg Rank: %{customdata:.2f}<extra></extra>',
      customdata: sortedModels.map(m => avgRanks[m]),
    } as Data,
  ];

  const layout: Partial<Layout> = {
    title: { text: `Win Count by ${metricLabel} (across ${contests} ${unit} with 2+ models)` },
    xaxis: { title: { text: 'Model' } },
    yaxis: {
      title: { text: unit === 'tasks' ? 'Tasks Won' : 'Pairs Won' },
      // one tick per win only while that stays readable; past that Plotly picks the ticks
      ...(contests <= 20 ? { dtick: 1 } : {}),
      range: [0, contests + 0.5],
    },
    autosize: true,
    margin: { t: 60, b: 60 },
    showlegend: false,
  };

  return (
    <Box>
      <PlotlyWrapper
        data={plotData}
        layout={layout}
        style={{ width: '100%', height: '400px' }}
        useResizeHandler
        config={{ responsive: true }}
      />

      <Typography variant="body2" color="textSecondary" sx={{ mt: 1 }}>
        Ties share the average of their ranks, and a model wins a {unit === 'tasks' ? 'task' : 'pair'} when
        its score is the best one (ties share the win).{' '}
        {chance !== undefined
          ? `A model whose run is unsupported or failed counts as chance level (${metricLabel} ${chance}) on that ${
              unit === 'tasks' ? 'task' : 'pair'
            }, rather than being left out.`
          : `${metricLabel} has no fixed chance level, so unsupported and failed runs are left out of this ranking.`}
      </Typography>

      <TableContainer component={Paper} variant="outlined" sx={{ mt: 2, maxWidth: 640 }}>
        <Table size="small">
          <TableHead>
            <TableRow>
              <TableCell sx={{ fontWeight: 700 }}>Model</TableCell>
              <TableCell align="center" sx={{ fontWeight: 700 }}>
                Wins
              </TableCell>
              <TableCell align="center" sx={{ fontWeight: 700 }}>
                Avg Rank
              </TableCell>
              {chance !== undefined && (
                <TableCell align="center" sx={{ fontWeight: 700 }}>
                  <Tooltip title="Unsupported or failed runs, counted at chance level" arrow>
                    <span>At chance (no metrics)</span>
                  </Tooltip>
                </TableCell>
              )}
            </TableRow>
          </TableHead>
          <TableBody>
            {sortedModels.map(m => (
              <TableRow key={m}>
                <TableCell>
                  <Chip
                    label={m}
                    size="small"
                    sx={{ backgroundColor: getModelColor(m), color: '#fff', fontWeight: 600 }}
                  />
                </TableCell>
                <TableCell align="center" sx={{ fontFamily: 'monospace' }}>
                  {winCounts[m]} / {contests}
                </TableCell>
                <TableCell align="center" sx={{ fontFamily: 'monospace' }}>
                  {avgRanks[m].toFixed(2)}
                </TableCell>
                {chance !== undefined && (
                  <TableCell align="center" sx={{ fontFamily: 'monospace' }}>
                    {chanceCounts[m]}
                  </TableCell>
                )}
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </TableContainer>
    </Box>
  );
}

// ─── View 4: Per-Task Detail ────────────────────────────────────

interface PerTaskViewProps {
  results: BenchmarkEntryWithId[];
  metricSet: string;
}

function PerTaskView({ results, metricSet }: PerTaskViewProps) {
  const rows = useMemo(() => benchmarkRows(results), [results]);
  const withDataset = spansDatasets(rows);
  const [selectedKey, setSelectedKey] = useState<string>(rows[0]?.key || '');

  useEffect(() => {
    if (rows.length > 0 && !rows.some(r => r.key === selectedKey)) {
      setSelectedKey(rows[0].key);
    }
  }, [rows, selectedKey]);

  const selectedRow = rows.find(r => r.key === selectedKey);
  const taskResults = useMemo(() => results.filter(r => rowKeyOf(r) === selectedKey), [results, selectedKey]);

  if (rows.length === 0 || !selectedRow) {
    return <Typography color="textSecondary">No results match current filters.</Typography>;
  }

  const withoutMetrics = taskResults
    .map(r => ({ model: r.model, reason: noMetricsReason(r) }))
    .filter(r => r.reason !== null)
    .sort((a, b) => a.model.localeCompare(b.model));
  const models = taskResults
    .filter(r => noMetricsReason(r) === null)
    .map(r => r.model)
    .sort();

  const plotData: Data[] = METRIC_OPTIONS.map(metric => ({
    x: models,
    y: models.map(m => {
      const entry = taskResults.find(r => r.model === m);
      return entry ? (getMetricValue(entry, metricSet, metric.key) ?? 0) : 0;
    }),
    type: 'bar',
    name: metric.label,
    hovertemplate: `%{x}<br>${metric.label}: %{y:.3f}<extra></extra>`,
  })) as Data[];

  const layout: Partial<Layout> = {
    barmode: 'group',
    title: { text: rowLabel(selectedRow, withDataset) },
    xaxis: { title: { text: 'Model' } },
    yaxis: { title: { text: 'Score' }, range: [0, 1] },
    autosize: true,
    margin: { t: 60, b: 80 },
    legend: { orientation: 'h', y: -0.2 },
  };

  return (
    <Box>
      <FormControl size="small" sx={{ minWidth: 400, mb: 2 }}>
        <InputLabel>Task</InputLabel>
        <Select value={selectedKey} label="Task" onChange={e => setSelectedKey(e.target.value)}>
          {rows.map(r => (
            <MenuItem key={r.key} value={r.key}>
              {rowLabel(r, withDataset)}
              <Typography component="span" variant="caption" sx={{ ml: 1, color: 'text.secondary' }}>
                ({taskFamily(r.task)})
              </Typography>
            </MenuItem>
          ))}
        </Select>
      </FormControl>

      <PlotlyWrapper
        data={plotData}
        layout={layout}
        style={{ width: '100%', height: '450px' }}
        useResizeHandler
        config={{ responsive: true }}
      />

      {withoutMetrics.length > 0 && (
        <Typography variant="body2" color="textSecondary" sx={{ mt: 1 }}>
          No metrics:{' '}
          {withoutMetrics
            .map(r => `${r.model} (${r.reason === 'unsupported' ? 'unsupported' : 'failed'})`)
            .join(', ')}
          .
        </Typography>
      )}
    </Box>
  );
}

// ─── Main Component ─────────────────────────────────────────────

interface BenchmarkPlotProps {
  datasetFilter?: string;
  modelFilter?: string;
  taskFilter?: string;
}

function BenchmarkInner({ datasetFilter, modelFilter, taskFilter }: BenchmarkPlotProps) {
  const [allResults, setAllResults] = useState<BenchmarkEntryWithId[]>([]);
  const [loading, setLoading] = useState<boolean>(true);
  const [tab, setTab] = useState<number>(0);

  // Filters
  const [dataset, setDataset] = useState<string>(datasetFilter || '');
  const [metricSet, setMetricSet] = useState<string>('samples_equally_weighted');
  const [metricKey, setMetricKey] = useState<keyof Metrics>('roc_auc_score');

  useEffect(() => {
    loadMedsDevResults()
      .then(setAllResults)
      .finally(() => setLoading(false));
  }, []);

  // Auto-select single dataset
  const allDatasets = useMemo(() => [...new Set(allResults.map(r => r.dataset))].sort(), [allResults]);
  useEffect(() => {
    if (allDatasets.length === 1 && !dataset) {
      setDataset(allDatasets[0]);
    }
  }, [allDatasets, dataset]);

  // Apply filters
  const filtered = useMemo(() => {
    let r = allResults;
    if (dataset) r = r.filter(x => x.dataset === dataset);
    if (modelFilter) r = r.filter(x => x.model === modelFilter);
    if (taskFilter) r = r.filter(x => x.task === taskFilter);
    return r;
  }, [allResults, dataset, modelFilter, taskFilter]);

  if (loading) {
    return (
      <Box sx={{ display: 'flex', justifyContent: 'center', py: 6 }}>
        <CircularProgress />
      </Box>
    );
  }

  const noMetricsCount = filtered.filter(r => noMetricsReason(r) !== null).length;
  const resultCount = filtered.length - noMetricsCount;
  const modelCount = new Set(filtered.map(r => r.model)).size;
  const taskCount = new Set(filtered.map(r => r.task)).size;

  return (
    <Box>
      <Typography variant="h4" gutterBottom sx={{ fontWeight: 700 }}>
        MEDS-DEV Benchmark
      </Typography>

      <Typography variant="body2" color="textSecondary" sx={{ mb: 2 }}>
        {resultCount} results across {modelCount} models and {taskCount} tasks
        {dataset ? ` on ${dataset}` : ''}
        {noMetricsCount > 0 ? `, plus ${noMetricsCount} runs without metrics (unsupported or failed)` : ''}
      </Typography>

      <FilterBar
        allDatasets={allDatasets}
        dataset={dataset}
        setDataset={setDataset}
        metricSet={metricSet}
        setMetricSet={setMetricSet}
        metricKey={metricKey}
        setMetricKey={setMetricKey}
        showMetricSelector={tab !== 3} // Per-task view shows all metrics
      />

      <Box sx={{ borderBottom: 1, borderColor: 'divider', mb: 2 }}>
        <Tabs value={tab} onChange={(_, v) => setTab(v)} variant="scrollable" scrollButtons="auto">
          <Tab label="Leaderboard" />
          <Tab label="Heatmap" />
          <Tab label="Model Rankings" />
          <Tab label="Per-Task Detail" />
        </Tabs>
      </Box>

      {tab === 0 && <LeaderboardView results={filtered} metricSet={metricSet} metricKey={metricKey} />}
      {tab === 1 && <HeatmapView results={filtered} metricSet={metricSet} metricKey={metricKey} />}
      {tab === 2 && <RankingsView results={filtered} metricSet={metricSet} metricKey={metricKey} />}
      {tab === 3 && <PerTaskView results={filtered} metricSet={metricSet} />}
    </Box>
  );
}

export default function BenchmarkPlot(props: BenchmarkPlotProps): React.JSX.Element {
  return (
    <BrowserOnly fallback={<div>Loading benchmark data...</div>}>
      {() => <BenchmarkInner {...props} />}
    </BrowserOnly>
  );
}
