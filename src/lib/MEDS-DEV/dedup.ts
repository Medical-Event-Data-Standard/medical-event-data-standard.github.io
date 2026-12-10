import { BenchmarkEntryWithId } from './types';

/**
 * Position of a submission among all of them: its issue number, then its index within a batch issue.
 * Ids are "<issue>" for a single result and "<issue>/<k>" for entry k of a batch submission.
 */
export function submissionOrder(id: string): [number, number] {
  const [issue, k] = id.split('/');
  const n = Number(issue);
  const i = k === undefined ? 0 : Number(k);
  return [Number.isFinite(n) ? n : -1, Number.isFinite(i) ? i : 0];
}

/** Whether `a` was submitted after `b`. */
function submittedAfter(a: string, b: string): boolean {
  const [ia, ka] = submissionOrder(a);
  const [ib, kb] = submissionOrder(b);
  return ia !== ib ? ia > ib : ka > kb;
}

/**
 * Deduplicate benchmark entries by (dataset, task, model), keeping the entry with the most recent
 * timestamp for each combination. On equal timestamps the later submission wins (higher issue number,
 * then higher batch index): a result submitted again to add metadata, such as the jobs' compute time and
 * memory, keeps the original timestamp and must replace the original. The order of `entries` does not
 * matter, which also covers JavaScript listing integer-like keys ("548") before others ("547/0").
 */
export function deduplicateResults(entries: BenchmarkEntryWithId[]): BenchmarkEntryWithId[] {
  const best = new Map<string, BenchmarkEntryWithId>();

  for (const entry of entries) {
    const key = `${entry.dataset}|${entry.task}|${entry.model}`;
    const existing = best.get(key);

    if (
      !existing ||
      entry.timestamp > existing.timestamp ||
      (entry.timestamp === existing.timestamp && submittedAfter(entry.id, existing.id))
    ) {
      best.set(key, entry);
    }
  }

  return Array.from(best.values());
}
