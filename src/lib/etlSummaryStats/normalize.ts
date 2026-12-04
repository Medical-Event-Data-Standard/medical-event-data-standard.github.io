import {
  type DatasetInfo,
  type Distribution,
  type EtlStats,
  type EtlStatsData,
  type EtlStatsEntry,
  type SuppressedRollup,
  type VocabularyCell,
  NO_VOCABULARY_KEY,
  SUPPORTED_SCHEMA_VERSIONS,
  SUPPRESSED_KEY,
} from './types';

// Validates a `meds_summary_stats` document and reduces it to the compact `EtlStats` shape the page charts. The
// files are written by tools we don't control, so every field is read defensively: a missing or mistyped field
// becomes null, and the chart that needs it skips that dataset with a note, rather than failing the build.
//
// Nothing here derives a number the document doesn't state: suppressed cells stay suppressed (only the published
// `<suppressed>` rollup is kept), and nothing is back-computed from totals.
//
// The page counts every row as an event, so what `meds_summary_stats` calls measurements (`n_measurements`,
// `frac_measurements_mapped`, ...) are read as events here. Its own `n_events` (distinct subject and time pairs) is
// not read.

type JsonObject = Record<string, unknown>;

const isObject = (value: unknown): value is JsonObject =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

const num = (value: unknown): number | null =>
  typeof value === 'number' && Number.isFinite(value) ? value : null;

const str = (value: unknown): string | null =>
  typeof value === 'string' && value.trim() ? value.trim() : null;

/** Follows `keys` into nested objects, returning undefined as soon as one is missing. */
function dig(value: unknown, ...keys: string[]): unknown {
  let current = value;
  for (const key of keys) {
    if (!isObject(current)) return undefined;
    current = current[key];
  }
  return current;
}

/** The quantiles the page reads. */
const QUANTILES = ['p5', 'p25', 'p50', 'p75', 'p95'] as const;

/**
 * Reads a `{n, mean, std, quantiles}` summary, or `{n, suppressed: true}` when its quantiles were withheld. From
 * `meds_summary_stats` 0.0.4 on, a quantile that would depend on the smallest or largest value is left out of
 * `quantiles`: a missing 5th or 95th percentile is then null, and a summary without its quartiles or median, which a
 * box needs, is read as withheld (`extremes`). One of these quantiles that is there but not a number makes the
 * summary unreadable.
 */
export function normalizeDistribution(value: unknown): Distribution | null {
  if (!isObject(value)) return null;
  const n = num(value.n);
  if (n === null) return null;
  if (value.suppressed === true) return { suppressed: true, n };
  const q = value.quantiles;
  if (!isObject(q)) return null;
  if (QUANTILES.some(key => key in q && num(q[key]) === null)) return null;
  const [p5, p25, p50, p75, p95] = QUANTILES.map(key => num(q[key]));
  if (p25 === null || p50 === null || p75 === null) return { suppressed: true, n, extremes: true };
  return { suppressed: false, n, mean: num(value.mean), p5, p25, p50, p75, p95 };
}

/**
 * Reads a keyed block such as `ontology.by_vocabulary`, whose entries backed by too few subjects were replaced by a
 * `<suppressed>` rollup. Entries that `parse` rejects are left out.
 */
export function normalizeKeyed<T>(
  value: unknown,
  parse: (key: string, cell: unknown) => T | null,
  countKey: string
): { cells: T[]; suppressed: SuppressedRollup | null } | null {
  if (!isObject(value)) return null;
  const cells: T[] = [];
  let suppressed: SuppressedRollup | null = null;
  for (const [key, cell] of Object.entries(value)) {
    if (key === SUPPRESSED_KEY) {
      if (isObject(cell)) suppressed = { cells: num(cell[countKey]), events: num(cell.n_measurements) };
      continue;
    }
    const parsed = parse(key, cell);
    if (parsed !== null) cells.push(parsed);
  }
  return { cells, suppressed };
}

// Vocabulary names are those of published terminologies (LOINC, ICD10CM, ...), never the dataset's own codes.
// `<no-vocabulary>` pools parent codes that name no vocabulary; it is not a vocabulary, so it is not listed.
const parseVocabulary = (key: string, cell: unknown): VocabularyCell | null => {
  if (key.startsWith('<')) return null;
  const recognized = dig(cell, 'recognized');
  return {
    name: key,
    events: num(dig(cell, 'n_measurements')),
    recognized: typeof recognized === 'boolean' ? recognized : null,
  };
};

/** A block that the document marks `present: false` (e.g. a dataset without a dataset.json) is absent. */
const presentBlock = (value: unknown): JsonObject | null =>
  isObject(value) && value.present !== false ? value : null;

/** Reduces a supported (schema version 1, 2 or 3) document to the numbers the page charts. */
export function normalizeStats(doc: JsonObject): EtlStats {
  const counts = doc.counts;
  const perSubject = doc.per_subject;

  const concentrationBlock = dig(doc, 'codes', 'concentration');
  const concentration = isObject(concentrationBlock)
    ? {
        top10: num(concentrationBlock.frac_measurements_in_top_10),
        top100: num(concentrationBlock.frac_measurements_in_top_100),
        top1000: num(concentrationBlock.frac_measurements_in_top_1000),
        codesFor50: num(concentrationBlock.n_codes_covering_50pct),
        codesFor90: num(concentrationBlock.n_codes_covering_90pct),
        codesFor99: num(concentrationBlock.n_codes_covering_99pct),
      }
    : null;

  const codeMetadataBlock = doc.code_metadata;
  const codeMetadata = isObject(codeMetadataBlock)
    ? {
        present: codeMetadataBlock.present !== false,
        codes: num(codeMetadataBlock.n_codes),
        withDescription: num(codeMetadataBlock.n_with_description),
        dataCodesMissing: num(codeMetadataBlock.n_data_codes_missing_from_metadata),
        metadataCodesUnused: num(codeMetadataBlock.n_metadata_codes_absent_from_data),
      }
    : null;

  const ontologyBlock = dig(codeMetadataBlock, 'ontology');
  let ontology: EtlStats['ontology'] = null;
  if (isObject(ontologyBlock) && ontologyBlock.present === true) {
    const byVocabulary = ontologyBlock.by_vocabulary;
    const vocabularies = normalizeKeyed(byVocabulary, parseVocabulary, 'n_vocabularies');
    // Without a `<no-vocabulary>` entry, no events fall outside the named and suppressed vocabularies.
    const noVocabulary = isObject(byVocabulary) ? byVocabulary[NO_VOCABULARY_KEY] : undefined;
    ontology = {
      eventsMapped: num(dig(ontologyBlock, 'coverage', 'frac_measurements_mapped')),
      codesWithParents: num(dig(ontologyBlock, 'coverage', 'frac_observed_codes_with_parents')),
      vocabularies: (vocabularies?.cells ?? []).sort((a, b) => a.name.localeCompare(b.name)),
      suppressed: vocabularies?.suppressed ?? null,
      mappedEvents: num(dig(ontologyBlock, 'coverage', 'n_measurements_mapped')),
      noVocabularyEvents: !vocabularies
        ? null
        : noVocabulary === undefined
          ? 0
          : num(dig(noVocabulary, 'n_measurements')),
      codesInMultipleVocabularies: num(ontologyBlock.n_codes_in_multiple_vocabularies),
    };
  }

  return {
    counts: {
      subjects: num(dig(counts, 'n_subjects')),
      events: num(dig(counts, 'n_measurements')),
      uniqueCodes: num(dig(counts, 'n_unique_codes')),
      subjectsWithBirth: num(dig(counts, 'n_subjects_with_birth')),
      subjectsWithDeath: num(dig(counts, 'n_subjects_with_death')),
      subjectsWithStatic: num(dig(counts, 'n_subjects_with_static')),
      numericValues: num(dig(counts, 'numeric', 'n_present')),
    },
    checks: {
      emptyCodes: num(dig(counts, 'quality', 'n_empty_code')),
      nullCodes: num(dig(counts, 'quality', 'n_null_code')),
      nullSubjectIds: num(dig(counts, 'quality', 'n_null_subject_id')),
      nanValues: num(dig(counts, 'numeric', 'n_nan')),
      infiniteValues: num(dig(counts, 'numeric', 'n_infinite')),
    },
    perSubject: {
      events: normalizeDistribution(dig(perSubject, 'n_measurements')),
      uniqueCodes: normalizeDistribution(dig(perSubject, 'n_unique_codes')),
      spanDays: normalizeDistribution(dig(perSubject, 'span_days')),
      eventsPerDay: normalizeDistribution(dig(perSubject, 'measurements_per_day')),
      followUpDays: normalizeDistribution(dig(perSubject, 'follow_up_days')),
      ageYears: normalizeDistribution(dig(perSubject, 'age_years')),
    },
    codeMetadata,
    concentration,
    ontology,
  };
}

function normalizeDataset(value: unknown): DatasetInfo | null {
  const block = presentBlock(value);
  if (!block) return null;
  return {
    name: str(block.dataset_name),
    version: str(block.dataset_version),
    etlName: str(block.etl_name),
    etlVersion: str(block.etl_version),
    medsVersion: str(block.meds_version),
  };
}

/** "version 1", "versions 1 and 2", "versions 1, 2 and 3". */
export function versionList(versions: readonly number[]): string {
  if (versions.length === 1) return `version ${versions[0]}`;
  return `versions ${versions.slice(0, -1).join(', ')} and ${versions[versions.length - 1]}`;
}

export type NormalizedDocument = Pick<
  EtlStatsEntry,
  'extractedAt' | 'schemaVersion' | 'toolVersion' | 'dataset' | 'minCellSize' | 'stats' | 'problem'
> & { caveat: string | null };

/**
 * Validates a parsed stats file. Throws if it is not a `meds_summary_stats` document at all.
 *
 * A document with a newer schema version than the page knows is read as the newest version it does know, with a
 * `caveat`: every field is read defensively, a new version mostly adds fields, and a dataset left out of every
 * chart until this site is updated helps no one. A field whose meaning changed could be shown wrongly, which the
 * caveat says. A document with a version below any the page knows (no release writes one) is kept, so it is listed
 * with its version, but with `stats: null` and a `problem`.
 */
export function normalizeStatsDocument(doc: unknown): NormalizedDocument {
  if (!isObject(doc)) throw new Error('it is not a JSON object');
  const schemaVersion = doc.stats_schema_version;
  if (typeof schemaVersion !== 'number' || !Number.isInteger(schemaVersion)) {
    throw new Error('it has no `stats_schema_version`, so it is not a meds_summary_stats file');
  }
  const base = {
    extractedAt: str(doc.extracted_at),
    schemaVersion,
    toolVersion: str(doc.meds_summary_stats_version),
    dataset: normalizeDataset(doc.dataset),
    minCellSize: num(dig(doc, 'config', 'min_cell_size')),
  };
  const newest = Math.max(...SUPPORTED_SCHEMA_VERSIONS);
  if (schemaVersion > newest) {
    return {
      ...base,
      stats: normalizeStats(doc),
      problem: null,
      caveat:
        `Its stats schema version is ${schemaVersion}, newer than this page knows ` +
        `(it reads ${versionList(SUPPORTED_SCHEMA_VERSIONS)}), so its numbers are read as in version ${newest}. ` +
        `A field whose meaning changed in version ${schemaVersion} could be shown wrongly.`,
    };
  }
  if (!SUPPORTED_SCHEMA_VERSIONS.includes(schemaVersion)) {
    return {
      ...base,
      stats: null,
      problem:
        `Its stats schema version is ${schemaVersion}, which no meds_summary_stats release writes ` +
        `(this page reads ${versionList(SUPPORTED_SCHEMA_VERSIONS)}).`,
      caveat: null,
    };
  }
  return { ...base, stats: normalizeStats(doc), problem: null, caveat: null };
}

/** A loose structural check of the committed snapshot (which this site wrote), so a corrupt one is ignored. */
export function isEtlStatsData(value: unknown): value is EtlStatsData {
  if (!isObject(value)) return false;
  const { updatedAt, datasets, reposWithoutStats } = value;
  return (
    (updatedAt === null || typeof updatedAt === 'string') &&
    Array.isArray(datasets) &&
    datasets.every(
      entry =>
        isObject(entry) &&
        ['id', 'label', 'githubRepo', 'path'].every(key => typeof entry[key] === 'string') &&
        (entry.stats === null || isObject(entry.stats))
    ) &&
    Array.isArray(reposWithoutStats) &&
    reposWithoutStats.every(repo => isObject(repo) && typeof repo.githubRepo === 'string')
  );
}
