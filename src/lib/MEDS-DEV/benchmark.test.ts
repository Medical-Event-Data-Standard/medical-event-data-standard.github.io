import { benchmarkRows, rowKeyOf, spansDatasets } from '@site/src/lib/MEDS-DEV/benchmark';

const entry = (dataset: string, task: string, model: string) => ({ dataset, task, model });

describe('benchmarkRows', () => {
  it('keeps one row per dataset for the same task', () => {
    const rows = benchmarkRows([
      entry('MIMIC-IV', 'mortality/in_icu/first_24h', 'a'),
      entry('eICU', 'mortality/in_icu/first_24h', 'a'),
      entry('MIMIC-IV', 'mortality/in_icu/first_24h', 'b'),
    ]);
    expect(rows.map(r => r.key)).toEqual([
      'eICU|mortality/in_icu/first_24h',
      'MIMIC-IV|mortality/in_icu/first_24h',
    ]);
    expect(spansDatasets(rows)).toBe(true);
  });

  it('sorts by task, then dataset', () => {
    const rows = benchmarkRows([entry('B', 't2', 'm'), entry('A', 't2', 'm'), entry('B', 't1', 'm')]);
    expect(rows.map(r => [r.task, r.dataset])).toEqual([
      ['t1', 'B'],
      ['t2', 'A'],
      ['t2', 'B'],
    ]);
  });

  it('reports a single dataset', () => {
    const rows = benchmarkRows([entry('A', 't1', 'm'), entry('A', 't2', 'n')]);
    expect(spansDatasets(rows)).toBe(false);
    expect(rowKeyOf(rows[0])).toBe('A|t1');
  });
});
