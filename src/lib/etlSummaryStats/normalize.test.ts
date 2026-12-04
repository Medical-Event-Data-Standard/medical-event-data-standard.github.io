import { describe, expect, it } from '@jest/globals';
import {
  isEtlStatsData,
  normalizeDistribution,
  normalizeKeyed,
  normalizeStats,
  normalizeStatsDocument,
  versionList,
} from './normalize';
import { statsDocument, statsDocumentV2, statsDocumentV3 } from './testFixtures';

describe('normalizeDistribution', () => {
  it('keeps the quantiles the page draws', () => {
    expect(
      normalizeDistribution({
        n: 30,
        mean: 3.5,
        std: 1,
        quantiles: { p5: 1, p25: 2, p50: 3, p75: 4, p95: 5, p99: 9 },
      })
    ).toEqual({
      suppressed: false,
      n: 30,
      mean: 3.5,
      p5: 1,
      p25: 2,
      p50: 3,
      p75: 4,
      p95: 5,
    });
  });

  it('keeps the quantiles of a distribution without a usable mean', () => {
    expect(
      normalizeDistribution({ n: 30, mean: 'x', quantiles: { p5: 1, p25: 2, p50: 3, p75: 4, p95: 5 } })
    ).toMatchObject({ suppressed: false, mean: null, p50: 3 });
  });

  it('leaves the 5th and 95th percentiles null where the file leaves them out', () => {
    // meds_summary_stats 0.0.4 leaves out the 5th and 95th percentiles of fewer than 21 values.
    expect(normalizeDistribution({ n: 20, mean: 3, std: 1, quantiles: { p25: 2, p50: 3, p75: 4 } })).toEqual({
      suppressed: false,
      n: 20,
      mean: 3,
      p5: null,
      p25: 2,
      p50: 3,
      p75: 4,
      p95: null,
    });
  });

  it('reads a distribution without its quartiles or median as withheld', () => {
    expect(normalizeDistribution({ n: 4, mean: 2, std: 1, quantiles: { p50: 2 } })).toEqual({
      suppressed: true,
      n: 4,
      extremes: true,
    });
    expect(normalizeDistribution({ n: 2, mean: 1.5, std: 0.7, quantiles: {} })).toEqual({
      suppressed: true,
      n: 2,
      extremes: true,
    });
  });

  it('keeps a suppressed distribution as suppressed, with only its count', () => {
    expect(normalizeDistribution({ n: 12, suppressed: true })).toEqual({ suppressed: true, n: 12 });
  });

  it('rejects malformed distributions', () => {
    expect(normalizeDistribution(null)).toBeNull();
    expect(normalizeDistribution([1, 2])).toBeNull();
    expect(normalizeDistribution({ quantiles: {} })).toBeNull();
    expect(normalizeDistribution({ n: 5 })).toBeNull();
    expect(
      normalizeDistribution({ n: 5, quantiles: { p5: 1, p25: 2, p50: '3', p75: 4, p95: 5 } })
    ).toBeNull();
    expect(normalizeDistribution({ n: Infinity, suppressed: true })).toBeNull();
    expect(normalizeDistribution({ n: 5, quantiles: [1, 2, 3] })).toBeNull();
    // A quantile that is there but not a number isn't taken for a withheld one.
    expect(normalizeDistribution({ n: 30, quantiles: { p5: null, p25: 2, p50: 3, p75: 4 } })).toBeNull();
  });
});

describe('normalizeKeyed', () => {
  const parse = (key: string, cell: unknown) => (typeof cell === 'number' ? { key, cell } : null);

  it('separates the suppressed rollup from the reported cells and drops cells the parser rejects', () => {
    expect(
      normalizeKeyed({ a: 1, b: 'x', '<suppressed>': { n_measurements: 4, n_things: 2 } }, parse, 'n_things')
    ).toEqual({ cells: [{ key: 'a', cell: 1 }], suppressed: { cells: 2, events: 4 } });
  });

  it('keeps unknown parts of a rollup as null, and ignores a malformed one', () => {
    expect(normalizeKeyed({ '<suppressed>': {} }, parse, 'n_things')).toEqual({
      cells: [],
      suppressed: { cells: null, events: null },
    });
    expect(normalizeKeyed({ '<suppressed>': 5 }, parse, 'n_things')).toEqual({ cells: [], suppressed: null });
  });

  it('returns null for a missing block', () => {
    expect(normalizeKeyed(undefined, parse, 'n')).toBeNull();
  });
});

describe('normalizeStats', () => {
  it('reduces a full document to the charted numbers', () => {
    const stats = normalizeStats(statsDocument());
    // Every row is an event: `n_measurements`, not `n_events` (distinct subject and time pairs, 9,000 here).
    expect(stats.counts).toEqual({
      subjects: 500,
      events: 40000,
      uniqueCodes: 300,
      subjectsWithBirth: 500,
      subjectsWithDeath: 50,
      subjectsWithStatic: 450,
      numericValues: 30000,
    });
    expect(stats.checks).toEqual({
      emptyCodes: 0,
      nullCodes: 3,
      nullSubjectIds: 0,
      nanValues: 2,
      infiniteValues: 1,
    });
    expect(stats.perSubject.spanDays).toEqual({
      suppressed: false,
      n: 500,
      mean: 300,
      p5: 100,
      p25: 200,
      p50: 300,
      p75: 400,
      p95: 500,
    });
    expect(stats.codeMetadata).toEqual({
      present: true,
      codes: 320,
      withDescription: 300,
      dataCodesMissing: 0,
      metadataCodesUnused: 20,
    });
    expect(stats.concentration).toEqual({
      top10: 0.5,
      top100: 0.9,
      top1000: 1,
      codesFor50: 10,
      codesFor90: 100,
      codesFor99: 250,
    });
    // Sorted by name; `<no-vocabulary>` is not a vocabulary, and a mistyped `recognized` is unknown.
    expect(stats.ontology).toEqual({
      eventsMapped: 0.4,
      codesWithParents: 0.2,
      vocabularies: [
        { name: 'ICD10CM', events: 5, recognized: null },
        { name: 'LOINC', events: 10, recognized: true },
      ],
      suppressed: { cells: 2, events: 3 },
      mappedEvents: 16000,
      noVocabularyEvents: 2,
      codesInMultipleVocabularies: 4,
    });
  });

  it('counts no events under no vocabulary when the file lists none, and unknown when it lists no count', () => {
    const ontology = (byVocabulary: unknown) =>
      normalizeStats(
        statsDocument({ code_metadata: { ontology: { present: true, by_vocabulary: byVocabulary } } })
      ).ontology;
    expect(ontology({ LOINC: { n_measurements: 10 } })?.noVocabularyEvents).toBe(0);
    expect(ontology({ '<no-vocabulary>': { n_subjects: 30 } })?.noVocabularyEvents).toBeNull();
    expect(ontology(undefined)).toMatchObject({
      noVocabularyEvents: null,
      mappedEvents: null,
      codesInMultipleVocabularies: null,
    });
  });

  it("reads each subject's rows as their events, and never the distinct subject and time pairs", () => {
    const { perSubject } = normalizeStats(statsDocument());
    // The fixture's per-subject rows are scaled by 10, its distinct timestamps by 5.
    expect(perSubject.events).toMatchObject({ suppressed: false, p50: 30 });
    expect(Object.keys(perSubject).sort()).toEqual([
      'ageYears',
      'events',
      'eventsPerDay',
      'followUpDays',
      'spanDays',
      'uniqueCodes',
    ]);
    expect(normalizeStats({ counts: { n_events: 9000 } }).counts.events).toBeNull();
    expect(
      normalizeStats({ per_subject: { n_events: { n: 5, suppressed: true } } }).perSubject.events
    ).toBeNull();
  });

  it("reads each subject's events per day where the file has them, quantiles or suppressed", () => {
    expect(normalizeStats(statsDocument()).perSubject.eventsPerDay).toBeNull();
    const perSubject = (eventsPerDay: unknown) =>
      normalizeStats(statsDocument({ per_subject: { measurements_per_day: eventsPerDay } })).perSubject;
    expect(
      perSubject({
        n: 400,
        mean: 2.5,
        std: 1,
        quantiles: { p1: 0.01, p5: 0.1, p25: 0.5, p50: 1.2, p75: 3, p95: 9, p99: 20 },
      }).eventsPerDay
    ).toEqual({ suppressed: false, n: 400, mean: 2.5, p5: 0.1, p25: 0.5, p50: 1.2, p75: 3, p95: 9 });
    expect(perSubject({ n: 12, suppressed: true }).eventsPerDay).toEqual({ suppressed: true, n: 12 });
  });

  it("reads each subject's follow-up and age where the file has them, quantiles or withheld", () => {
    const older = normalizeStats(statsDocumentV2()).perSubject;
    expect(older.followUpDays).toBeNull();
    expect(older.ageYears).toBeNull();
    const perSubject = (block: Record<string, unknown>) =>
      normalizeStats(statsDocument({ per_subject: block })).perSubject;
    expect(
      perSubject({
        follow_up_days: { n: 480, mean: 40, std: 90, quantiles: { p25: 2, p50: 6, p75: 30 } },
      }).followUpDays
    ).toEqual({ suppressed: false, n: 480, mean: 40, p5: null, p25: 2, p50: 6, p75: 30, p95: null });
    // A follow-up of zero (all of a subject's rows at one time) is a real observation, not a missing one.
    expect(
      perSubject({ follow_up_days: { n: 400, quantiles: { p5: 0, p25: 0, p50: 0.5, p75: 3, p95: 20 } } })
        .followUpDays
    ).toMatchObject({ suppressed: false, p5: 0, p25: 0 });
    expect(
      perSubject({ age_years: { n: 450, mean: 60, quantiles: { p25: 45, p50: 63, p75: 76, p95: 90 } } })
        .ageYears
    ).toEqual({ suppressed: false, n: 450, mean: 60, p5: null, p25: 45, p50: 63, p75: 76, p95: 90 });
    // Too few subjects with an age: version 3 leaves out the quartiles, so the box is withheld.
    expect(perSubject({ age_years: { n: 30, mean: 60, std: 10, quantiles: {} } }).ageYears).toEqual({
      suppressed: true,
      n: 30,
      extremes: true,
    });
  });

  it('drops calendar years, splits, digests, layout, config and dataset_digest', () => {
    const stats = normalizeStats(statsDocument());
    expect(Object.keys(stats).sort()).toEqual([
      'checks',
      'codeMetadata',
      'concentration',
      'counts',
      'ontology',
      'perSubject',
    ]);
    const json = JSON.stringify(stats);
    expect(json).not.toContain('sha256');
    expect(json).not.toContain('String');
    expect(json).not.toContain('2101');
    expect(json).not.toContain('train');
  });

  it('turns missing or mistyped fields into nulls rather than failing', () => {
    const stats = normalizeStats({
      counts: { n_subjects: '500', n_measurements: null, quality: { n_empty_code: 'none' } },
      per_subject: { n_measurements: { n: 10, suppressed: true } },
      codes: {},
      code_metadata: { present: false, ontology: { present: false } },
    });
    expect(stats.counts.subjects).toBeNull();
    expect(stats.counts.events).toBeNull();
    expect(stats.counts.numericValues).toBeNull();
    expect(stats.checks).toEqual({
      emptyCodes: null,
      nullCodes: null,
      nullSubjectIds: null,
      nanValues: null,
      infiniteValues: null,
    });
    expect(stats.perSubject).toEqual({
      events: { suppressed: true, n: 10 },
      uniqueCodes: null,
      spanDays: null,
      eventsPerDay: null,
      followUpDays: null,
      ageYears: null,
    });
    // A dataset without codes.parquet says so; its counts are unknown.
    expect(stats.codeMetadata).toEqual({
      present: false,
      codes: null,
      withDescription: null,
      dataCodesMissing: null,
      metadataCodesUnused: null,
    });
    expect(stats.concentration).toBeNull();
    expect(stats.ontology).toBeNull();
  });

  it('handles an entirely empty document', () => {
    const stats = normalizeStats({});
    expect(stats.codeMetadata).toBeNull();
    expect(stats.concentration).toBeNull();
    expect(stats.ontology).toBeNull();
  });

  it('keeps the coverage of an ontology without a by_vocabulary block, and unknown vocabulary sizes', () => {
    expect(
      normalizeStats(
        statsDocument({
          code_metadata: { ontology: { present: true, coverage: { frac_measurements_mapped: null } } },
        })
      ).ontology
    ).toEqual({
      eventsMapped: null,
      codesWithParents: null,
      vocabularies: [],
      suppressed: null,
      mappedEvents: null,
      noVocabularyEvents: null,
      codesInMultipleVocabularies: null,
    });
    expect(
      normalizeStats(
        statsDocument({
          code_metadata: { ontology: { present: true, by_vocabulary: { SNOMED: { recognized: false } } } },
        })
      ).ontology?.vocabularies
    ).toEqual([{ name: 'SNOMED', events: null, recognized: false }]);
  });
});

describe('normalizeStatsDocument', () => {
  it('normalises a supported document with its provenance', () => {
    const doc = normalizeStatsDocument(statsDocument());
    expect(doc).toMatchObject({
      extractedAt: '2026-11-04T22:16:51.111265',
      schemaVersion: 1,
      toolVersion: '0.0.3',
      minCellSize: 20,
      problem: null,
      dataset: {
        name: 'Example',
        version: '1.0',
        etlName: 'MEDS_transforms',
        etlVersion: '0.7.0',
        medsVersion: '0.4.0',
      },
    });
    expect(doc.stats?.counts.subjects).toBe(500);
  });

  it('normalises a schema-version-2 document, with its per-subject rate and withheld quantiles', () => {
    const doc = normalizeStatsDocument(statsDocumentV2());
    expect(doc).toMatchObject({ schemaVersion: 2, toolVersion: '0.0.4', minCellSize: 20, problem: null });
    expect(doc.stats?.perSubject.eventsPerDay).toEqual({
      suppressed: false,
      n: 480,
      mean: 2.5,
      p5: 0.05,
      p25: 0.4,
      p50: 1.1,
      p75: 3,
      p95: 9,
    });
    expect(doc.stats?.perSubject.spanDays).toEqual({
      suppressed: false,
      n: 20,
      mean: 300,
      p5: null,
      p25: 200,
      p50: 300,
      p75: 400,
      p95: null,
    });
    // The other blocks read as in version 1.
    const { perSubject: v2PerSubject, ...v2 } = doc.stats as NonNullable<typeof doc.stats>;
    const { perSubject: v1PerSubject, ...v1 } = normalizeStats(statsDocument());
    expect(v2).toEqual(v1);
    expect(v2PerSubject.events).toEqual(v1PerSubject.events);
  });

  it("normalises a schema-version-3 document, with each subject's follow-up and age", () => {
    const doc = normalizeStatsDocument(statsDocumentV3());
    expect(doc).toMatchObject({ schemaVersion: 3, toolVersion: '0.1.0', problem: null });
    expect(doc.stats?.perSubject.followUpDays).toEqual({
      suppressed: false,
      n: 480,
      mean: 40,
      p5: 0.5,
      p25: 2,
      p50: 6,
      p75: 30,
      p95: 400,
    });
    expect(doc.stats?.perSubject.ageYears).toEqual({
      suppressed: false,
      n: 450,
      mean: 60,
      p5: 21.5,
      p25: 45,
      p50: 63,
      p75: 76,
      p95: 90,
    });
    // Everything else reads as in version 2.
    const v2 = normalizeStats(statsDocumentV2());
    expect(doc.stats).toEqual({
      ...v2,
      perSubject: {
        ...v2.perSubject,
        followUpDays: doc.stats?.perSubject.followUpDays,
        ageYears: doc.stats?.perSubject.ageYears,
      },
    });
  });

  it('reads a newer schema version as the newest it knows, with a caveat, rather than leaving it out', () => {
    const newer = statsDocumentV3({ stats_schema_version: 4, meds_summary_stats_version: '0.2.0' });
    const doc = normalizeStatsDocument(newer);
    expect(doc).toMatchObject({ schemaVersion: 4, toolVersion: '0.2.0', problem: null });
    expect(doc.stats).toEqual(normalizeStatsDocument(statsDocumentV3()).stats);
    expect(doc.caveat).toBe(
      'Its stats schema version is 4, newer than this page knows (it reads versions 1, 2 and 3), so its ' +
        'numbers are read as in version 3. A field whose meaning changed in version 4 could be shown wrongly.'
    );
    // A version the page knows has no caveat.
    expect(normalizeStatsDocument(statsDocumentV3()).caveat).toBeNull();
  });

  it('keeps a document with a schema version below any it knows, without stats, and says why', () => {
    const doc = normalizeStatsDocument(statsDocument({ stats_schema_version: 0 }));
    expect(doc).toMatchObject({ schemaVersion: 0, stats: null, caveat: null });
    expect(doc.problem).toBe(
      'Its stats schema version is 0, which no meds_summary_stats release writes (this page reads versions 1, 2 ' +
        'and 3).'
    );
  });

  it('treats a missing or absent dataset block as unknown', () => {
    expect(normalizeStatsDocument(statsDocument({ dataset: { present: false } })).dataset).toBeNull();
    const doc = normalizeStatsDocument({ stats_schema_version: 1 });
    expect(doc).toMatchObject({ dataset: null, extractedAt: null, toolVersion: null, minCellSize: null });
  });

  it('throws for something that is not a stats document', () => {
    expect(() => normalizeStatsDocument([])).toThrow('not a JSON object');
    expect(() => normalizeStatsDocument({ counts: {} })).toThrow('no `stats_schema_version`');
    expect(() => normalizeStatsDocument({ stats_schema_version: '1' })).toThrow('no `stats_schema_version`');
    expect(() => normalizeStatsDocument({ stats_schema_version: 1.5 })).toThrow('no `stats_schema_version`');
  });
});

describe('versionList', () => {
  it('lists one or more versions', () => {
    expect(versionList([1])).toBe('version 1');
    expect(versionList([1, 2])).toBe('versions 1 and 2');
    expect(versionList([1, 2, 3])).toBe('versions 1, 2 and 3');
  });
});

describe('isEtlStatsData', () => {
  const entry = { id: 'o/r/f.json', label: 'L', githubRepo: 'o/r', path: 'f.json', stats: null };

  it('accepts well-formed data', () => {
    expect(
      isEtlStatsData({
        updatedAt: null,
        datasets: [entry],
        reposWithoutStats: [{ githubRepo: 'o/x', name: 'X' }],
      })
    ).toBe(true);
  });

  it('rejects malformed data', () => {
    expect(isEtlStatsData(null)).toBe(false);
    expect(isEtlStatsData({ updatedAt: 3, datasets: [], reposWithoutStats: [] })).toBe(false);
    expect(isEtlStatsData({ updatedAt: null, datasets: {}, reposWithoutStats: [] })).toBe(false);
    expect(
      isEtlStatsData({ updatedAt: null, datasets: [{ ...entry, label: 1 }], reposWithoutStats: [] })
    ).toBe(false);
    expect(
      isEtlStatsData({ updatedAt: null, datasets: [{ ...entry, stats: 'x' }], reposWithoutStats: [] })
    ).toBe(false);
    expect(isEtlStatsData({ updatedAt: null, datasets: [], reposWithoutStats: [{}] })).toBe(false);
    expect(isEtlStatsData({ updatedAt: null, datasets: [] })).toBe(false);
  });
});
