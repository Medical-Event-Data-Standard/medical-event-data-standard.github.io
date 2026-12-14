import {
  benchmarkRows,
  comparableScore,
  noMetricsReason,
  rankRow,
  rowKeyOf,
  spansDatasets,
} from '@site/src/lib/MEDS-DEV/benchmark';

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

describe('noMetricsReason', () => {
  it('reads the status block', () => {
    expect(noMetricsReason({ status: { unsupported: true } })).toBe('unsupported');
    expect(noMetricsReason({ status: { failed: true } })).toBe('failed');
    expect(noMetricsReason({ status: { converged: false } })).toBeNull();
    expect(noMetricsReason({})).toBeNull();
  });
});

describe('comparableScore', () => {
  const unsupported = { status: { unsupported: true } };
  const failed = { status: { failed: true } };

  it('keeps a real score', () => {
    expect(comparableScore(0.8, {}, 'roc_auc_score')).toEqual({ score: 0.8, imputed: false });
  });

  it('scores a run without metrics at chance level on AUROC', () => {
    expect(comparableScore(null, unsupported, 'roc_auc_score')).toEqual({ score: 0.5, imputed: true });
    expect(comparableScore(null, failed, 'roc_auc_score')).toEqual({ score: 0.5, imputed: true });
  });

  it('leaves metrics without a data-independent chance level unscored', () => {
    expect(comparableScore(null, unsupported, 'average_precision_score')).toBeNull();
    expect(comparableScore(null, unsupported, 'f1_score')).toBeNull();
  });

  it('leaves a result missing only this metric unscored', () => {
    expect(comparableScore(null, {}, 'roc_auc_score')).toBeNull();
  });
});

describe('rankRow', () => {
  const real = (score: number) => ({ score, imputed: false });
  const chance = { score: 0.5, imputed: true };

  it('ranks an unsupported model at chance level instead of dropping the row', () => {
    const r = rankRow([
      { model: 'a', score: real(0.8) },
      { model: 'b', score: chance },
    ]);
    expect(r).toEqual({ ranks: { a: 1, b: 2 }, winners: ['a'] });
  });

  it('ranks a model below chance under one at chance', () => {
    const r = rankRow([
      { model: 'a', score: real(0.45) },
      { model: 'b', score: chance },
    ]);
    expect(r?.ranks).toEqual({ b: 1, a: 2 });
    expect(r?.winners).toEqual([]);
  });

  it('gives tied scores the average of their ranks', () => {
    const r = rankRow([
      { model: 'a', score: real(0.9) },
      { model: 'b', score: chance },
      { model: 'c', score: chance },
    ]);
    expect(r?.ranks).toEqual({ a: 1, b: 2.5, c: 2.5 });
  });

  it('shares a win between real scores tied at the top', () => {
    const r = rankRow([
      { model: 'a', score: real(0.7) },
      { model: 'b', score: real(0.7) },
      { model: 'c', score: real(0.6) },
    ]);
    expect(r?.winners).toEqual(['a', 'b']);
    expect(r?.ranks).toEqual({ a: 1.5, b: 1.5, c: 3 });
  });

  it('is not a contest with one model, or with every model at chance level', () => {
    expect(rankRow([{ model: 'a', score: real(0.8) }])).toBeNull();
    expect(
      rankRow([
        { model: 'a', score: chance },
        { model: 'b', score: chance },
      ])
    ).toBeNull();
  });
});
