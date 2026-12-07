import { loadMedsDevResults } from './load';

import { BenchmarkEntryWithId } from './types';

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
