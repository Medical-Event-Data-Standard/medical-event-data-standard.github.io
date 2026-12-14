import { loadMedsDevResults } from './load';

import { BenchmarkEntryWithId, Metrics, RunStatus } from './types';

export async function getFilteredResults(
  dataset: string | null = null,
  task: string | null = null,
  model: string | null = null
): Promise<BenchmarkEntryWithId[]> {
  let results: BenchmarkEntryWithId[] = await loadMedsDevResults();

  if (dataset) {
    results = results.filter(r => r.dataset === dataset);
  }

  if (task) {
    results = results.filter(r => r.task === task);
  }

  if (model) {
    results = results.filter(r => r.model === model);
  }

  return results;
}

/**
 * One row of the benchmark views: a task on one dataset. Results are only comparable within a row, so
 * the views must never merge two datasets into one cell.
 */
export interface BenchmarkRow {
  key: string;
  task: string;
  dataset: string;
}

export function rowKeyOf(entry: { dataset: string; task: string }): string {
  return `${entry.dataset}|${entry.task}`;
}

/** The distinct (dataset, task) rows of a set of results, sorted by task, then dataset. */
export function benchmarkRows(results: { dataset: string; task: string }[]): BenchmarkRow[] {
  const rows = new Map<string, BenchmarkRow>();
  for (const r of results) {
    const key = rowKeyOf(r);
    if (!rows.has(key)) rows.set(key, { key, task: r.task, dataset: r.dataset });
  }
  return [...rows.values()].sort(
    (a, b) => a.task.localeCompare(b.task) || a.dataset.localeCompare(b.dataset)
  );
}

/** True when the rows span more than one dataset, so labels must name the dataset. */
export function spansDatasets(rows: BenchmarkRow[]): boolean {
  return new Set(rows.map(r => r.dataset)).size > 1;
}

/** Why a result has no metrics: MEDS-DEV's `status` block says the run was unsupported or failed. */
export type NoMetricsReason = 'unsupported' | 'failed';

export function noMetricsReason(entry: { status?: RunStatus }): NoMetricsReason | null {
  if (entry.status?.unsupported) return 'unsupported';
  if (entry.status?.failed) return 'failed';
  return null;
}

export const NO_METRICS_LABEL: Record<NoMetricsReason, string> = {
  unsupported: 'n/a',
  failed: 'failed',
};

export const NO_METRICS_DESCRIPTION: Record<NoMetricsReason, string> = {
  unsupported: 'Unsupported: the model cannot do this task, so it was not run',
  failed: 'Failed: the run broke (a bug, a crash, or running out of time or memory)',
};

/**
 * The score a model with no prediction gets in rankings and summary statistics, per metric: chance level.
 * A model that cannot do a task, or whose run failed, is no better than guessing on it, and leaving the task
 * out would reward models for the tasks they skip. Only metrics whose chance level does not depend on the
 * data are listed (an AUROC of 0.5 for any label prevalence); for the others such results stay unscored.
 */
export const CHANCE_SCORE: Partial<Record<keyof Metrics, number>> = {
  roc_auc_score: 0.5,
};

/** A score for comparing models: the metric when the run has it, else chance level for a run without metrics. */
export interface ComparableScore {
  score: number;
  /** True when the run has no metrics and the score is chance level. */
  imputed: boolean;
}

export function comparableScore(
  value: number | null,
  entry: { status?: RunStatus },
  metricKey: keyof Metrics
): ComparableScore | null {
  if (value !== null) return { score: value, imputed: false };
  const chance = CHANCE_SCORE[metricKey];
  if (noMetricsReason(entry) !== null && chance !== undefined) return { score: chance, imputed: true };
  return null;
}

/**
 * Ranks the models of one (dataset, task) row. Tied scores share the average of the ranks they span, so two
 * models at chance level are not ordered arbitrarily. A model wins the row when it has the best score and that
 * score is a real one; ties share the win. Returns null when the row is not a contest: fewer than two models
 * scored, or no real score in it (every model at chance level).
 */
export function rankRow(
  scores: { model: string; score: ComparableScore }[]
): { ranks: Record<string, number>; winners: string[] } | null {
  if (scores.length < 2 || scores.every(s => s.score.imputed)) return null;
  const sorted = [...scores].sort((a, b) => b.score.score - a.score.score);
  const ranks: Record<string, number> = {};
  let i = 0;
  while (i < sorted.length) {
    let j = i;
    while (j + 1 < sorted.length && sorted[j + 1].score.score === sorted[i].score.score) j += 1;
    const rank = (i + 1 + (j + 1)) / 2;
    for (let k = i; k <= j; k += 1) ranks[sorted[k].model] = rank;
    i = j + 1;
  }
  const best = sorted[0].score.score;
  const winners = sorted.filter(s => s.score.score === best && !s.score.imputed).map(s => s.model);
  return { ranks, winners };
}
