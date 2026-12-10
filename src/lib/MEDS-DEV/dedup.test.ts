import { deduplicateResults, submissionOrder } from '@site/src/lib/MEDS-DEV/dedup';
import { BenchmarkEntryWithId } from '@site/src/lib/MEDS-DEV/types';

const entry = (id: string, timestamp: string, model = 'm') =>
  ({ id, timestamp, dataset: 'D', task: 't', model }) as unknown as BenchmarkEntryWithId;

describe('submissionOrder', () => {
  it('reads the issue number and the batch index', () => {
    expect(submissionOrder('547/3')).toEqual([547, 3]);
    expect(submissionOrder('600')).toEqual([600, 0]);
  });
});

describe('deduplicateResults', () => {
  it('keeps the newest timestamp, whatever the issue number', () => {
    const out = deduplicateResults([
      entry('600', '2026-01-01T00:00:00'),
      entry('547/0', '2026-02-01T00:00:00'),
    ]);
    expect(out.map(e => e.id)).toEqual(['547/0']);
  });

  it('on equal timestamps keeps the later submission (a resubmission)', () => {
    const ts = '2026-01-01T00:00:00';
    expect(deduplicateResults([entry('547/0', ts), entry('600/4', ts)]).map(e => e.id)).toEqual(['600/4']);
    expect(deduplicateResults([entry('600/4', ts), entry('547/0', ts)]).map(e => e.id)).toEqual(['600/4']);
  });

  it('lets a single-result resubmission ("600") replace a batch original ("547/0")', () => {
    const ts = '2026-01-01T00:00:00';
    // JavaScript lists integer-like keys first, so "600" comes before "547/0" in Object.entries.
    expect(deduplicateResults([entry('600', ts), entry('547/0', ts)]).map(e => e.id)).toEqual(['600']);
  });

  it('keeps one entry per (dataset, task, model)', () => {
    const ts = '2026-01-01T00:00:00';
    expect(deduplicateResults([entry('1', ts, 'a'), entry('2', ts, 'b')]).map(e => e.id)).toEqual(['1', '2']);
  });
});
