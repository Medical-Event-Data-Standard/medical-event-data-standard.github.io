/** @jest-environment jsdom */
import React from 'react';
import '@testing-library/jest-dom';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { usePluginData } from '@docusaurus/useGlobalData';

import DatasetStatistics, { DATASET_STATISTICS_TOC, liveNote } from './DatasetStatistics';
import { etlStats, statsDocument, statsEntry } from '@site/src/lib/etlSummaryStats/testFixtures';
import { liveStatsUrl } from '@site/src/lib/etlSummaryStats/live';
import {
  type DatasetLocation,
  type EtlStats,
  type EtlStatsData,
  SITE_GITHUB_REPO,
} from '@site/src/lib/etlSummaryStats/types';

// `@docusaurus/*` and `@theme/*` modules are webpack aliases that only exist inside a Docusaurus build, and Plotly
// needs a real browser, so the wrapper is replaced by a stub that exposes the figure it was given, and the theme's
// heading (which adds the permalink) by a plain one.
jest.mock('@docusaurus/useGlobalData', () => ({ usePluginData: jest.fn() }), { virtual: true });
jest.mock(
  '@theme/Heading',
  () => ({
    __esModule: true,
    default: ({ as: Tag, id, children }: { as: 'h2'; id: string; children: React.ReactNode }) => (
      <Tag id={id} data-permalink={`#${id}`}>
        {children}
      </Tag>
    ),
  }),
  { virtual: true }
);
jest.mock(
  '@site/src/components/MEDS-DEV/plots/PlotlyWrapper',
  () => ({
    __esModule: true,
    default: ({ data, layout }: { data: unknown[]; layout: unknown }) => (
      <div data-testid="plot" data-figure={JSON.stringify({ data, layout })} />
    ),
  }),
  { virtual: true }
);
jest.mock(
  '@docusaurus/Link',
  () => ({
    __esModule: true,
    default: ({ href, children }: React.PropsWithChildren<{ href: string }>) => <a href={href}>{children}</a>,
  }),
  { virtual: true }
);
const mockUsePluginData = jest.mocked(usePluginData);

type FigureJson = { data: Record<string, unknown>[]; layout: Record<string, Record<string, unknown>> };

/** The figures of the plots inside the section with the given heading. */
function figuresIn(heading: string): FigureJson[] {
  const section = screen.getByRole('heading', { level: 2, name: heading }).closest('section') as HTMLElement;
  return within(section)
    .queryAllByTestId('plot')
    .map(plot => JSON.parse(plot.getAttribute('data-figure') as string));
}

const sectionOf = (heading: string) =>
  screen.getByRole('heading', { level: 2, name: heading }).closest('section') as HTMLElement;

/** Clicks a choice of a labelled toggle inside a section. */
const choose = (heading: string, group: string, option: string) =>
  fireEvent.click(
    within(within(sectionOf(heading)).getByRole('group', { name: group })).getByRole('button', {
      name: option,
    })
  );

/**
 * Shows every demo dataset: opens each full dataset's demos in every chart and table, and turns on the toggle of
 * each chart without rows.
 */
function showAllDemos(): void {
  for (const button of screen.queryAllByRole('button', { expanded: false })) {
    if (button.getAttribute('title')?.startsWith('Show ')) fireEvent.click(button);
  }
  for (const group of screen.queryAllByRole('group', { name: 'Demo datasets' })) {
    fireEvent.click(within(group).getByRole('button', { name: 'Show' }));
  }
}

const demo = statsEntry('Demo', {
  id: 'org/big/demo_summary_stats.json',
  githubRepo: 'org/Big',
  path: 'tests/demo_summary_stats.json',
  variant: 'demo',
  // Written by meds_summary_stats 0.0.4, in stats schema version 2.
  schemaVersion: 2,
  toolVersion: '0.0.4',
  stats: etlStats(100, {
    codeMetadata: {
      present: true,
      codes: 50,
      withDescription: 20,
      dataCodesMissing: 0,
      metadataCodesUnused: 0,
    },
    ontology: {
      eventsMapped: 0.6,
      codesWithParents: 0.25,
      vocabularies: [{ name: 'LOINC', events: 5000, recognized: true }],
      suppressed: { cells: 2, events: 9 },
    },
  }),
});
const big = statsEntry('Big', {
  githubRepo: 'org/Big',
  stats: etlStats(5000, {
    ontology: null,
    checks: { emptyCodes: null, nullCodes: null, nullSubjectIds: null, nanValues: 0, infiniteValues: 0 },
    perSubject: { ...etlStats(5000).perSubject, spanDays: { suppressed: true, n: 12 } },
  }),
});
const future = statsEntry('Future', {
  schemaVersion: 0,
  stats: null,
  problem:
    'Its stats schema version is 0, which no meds_summary_stats release writes (this page reads versions 1, 2 and 3).',
});

const data: EtlStatsData = {
  updatedAt: '2026-11-06T21:18:34.455Z',
  datasets: [big, demo, future],
  reposWithoutStats: [
    { githubRepo: 'org/AUMCdb_MEDS', name: 'AUMCdb' },
    { githubRepo: 'org/eICU_MEDS', name: 'eICU' },
  ],
};

describe('DatasetStatistics: current versions from GitHub', () => {
  afterEach(() => {
    delete (globalThis as { fetch?: unknown }).fetch;
  });

  /** A response with the given body, as `fetch` would return it. */
  const respond = (body: unknown, status = 200): Response =>
    ({ ok: status >= 200 && status < 300, status, text: async () => JSON.stringify(body) }) as Response;

  it("shows the current version of each ETL's file once it is loaded, and says which couldn't be", async () => {
    // Big's file on GitHub is newer than the one the build collected; Demo's is gone, and Future's can't be reached.
    const current = statsDocument({
      meds_summary_stats_version: '0.0.9',
      extracted_at: '2026-11-12T08:00:00',
    });
    const fetchMock = jest.fn(async (url: string) => {
      if (url === liveStatsUrl(big)) return respond(current);
      if (url === liveStatsUrl(demo)) return respond({}, 404);
      throw new TypeError('Failed to fetch');
    });
    (globalThis as { fetch?: unknown }).fetch = fetchMock;
    mockUsePluginData.mockReturnValue(data);
    render(<DatasetStatistics />);

    // First the versions the build collected, while the current ones load.
    const table = () => within(sectionOf('Datasets and their stats files')).getAllByRole('table')[0];
    expect(within(table()).queryByText('1 (tool 0.0.9)')).not.toBeInTheDocument();
    expect(screen.getByText(/Checking the ETLs’ repositories for newer versions/)).toBeInTheDocument();

    await waitFor(() => expect(within(table()).getByText('1 (tool 0.0.9)')).toBeInTheDocument());
    showAllDemos();
    expect(within(table()).getByText('2 (tool 0.0.4)')).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(
      screen.getByText(
        /The page loaded the current version of 1 of the 3 ETL files from GitHub when you opened it; 1 has changed since this site collected it\. Demo and Future could not be loaded, so they show the versions this site collected\./
      )
    ).toBeInTheDocument();
  });

  it('says what it loaded, in each case', () => {
    const done = (loaded: number, changed: number, failed: string[] = []) =>
      liveNote(
        {
          status: 'done',
          live: { datasets: [], loaded, changed, failed, checkedAt: '2026-11-12T09:00:00Z' },
        },
        loaded + failed.length
      );
    expect(done(15, 0)).toBe(
      ' The page loaded the current versions of the 15 ETL files from GitHub when you opened it; they are the same as the versions this site collected.'
    );
    expect(done(1, 1)).toBe(
      ' The page loaded the current version of the ETL’s file from GitHub when you opened it; 1 has changed since this site collected it.'
    );
    expect(done(14, 2, ['eICU'])).toBe(
      ' The page loaded the current versions of 14 of the 15 ETL files from GitHub when you opened it; 2 have changed since this site collected them. eICU could not be loaded, so it shows the version this site collected.'
    );
    expect(done(0, 0, ['A', 'B'])).toMatch(/could not be loaded from GitHub, so the page shows the versions/);
    expect(liveNote({ status: 'unavailable' }, 3)).toMatch(/could not be loaded from GitHub/);
    expect(liveNote({ status: 'checking' }, 0)).toBe('');
  });
});

describe('DatasetStatistics', () => {
  beforeEach(() => mockUsePluginData.mockReset());

  it('shows provenance, the summary table and every chart, with notes on what each leaves out', () => {
    mockUsePluginData.mockReturnValue(data);
    render(<DatasetStatistics />);

    expect(mockUsePluginData).toHaveBeenCalledWith('etl-summary-stats');
    expect(screen.getByText(/This site collected the files on 2026-11-06\./)).toBeInTheDocument();
    expect(screen.getByText(/fewer than 20 subjects are suppressed/)).toBeInTheDocument();
    expect(screen.getByText(/published in their repository/)).toBeInTheDocument();
    expect(screen.getByText(/Every row of a dataset counts as one event/)).toBeInTheDocument();

    // Demo datasets are listed under their full dataset, hidden until its arrow shows them, in each chart and table.
    const table = within(sectionOf('Datasets and their stats files')).getAllByRole('table')[0];
    expect(within(table).getAllByRole('row')).toHaveLength(3);
    expect(
      screen.getByText(/Demo datasets, small and openly available samples of a full dataset \(Demo\)/)
    ).toBeInTheDocument();
    expect(figuresIn('Dataset size')[0].data[0].y).toEqual(['Big']);
    expect(figuresIn('Depth vs. breadth')[0].data[0].text).toEqual(['Big']);
    const bigInSize = within(sectionOf('Dataset size')).getByRole('button', {
      name: 'Big, with a demo dataset',
    });
    expect(bigInSize).toHaveAttribute('aria-expanded', 'false');
    fireEvent.click(bigInSize);
    expect(bigInSize).toHaveAttribute('aria-expanded', 'true');
    expect(bigInSize).toHaveAttribute('title', 'Hide Demo');
    expect(figuresIn('Dataset size')[0].data[0].y).toEqual(['Big', 'Demo']);
    // Opening it in one chart leaves the others alone.
    expect(within(table).getAllByRole('row')).toHaveLength(3);
    fireEvent.click(bigInSize);
    expect(figuresIn('Dataset size')[0].data[0].y).toEqual(['Big']);
    showAllDemos();

    // One row per stats file, linking to the repository and the file.
    expect(within(table).getAllByRole('row')).toHaveLength(4);
    expect(within(table).getAllByRole('link', { name: 'org/Big' })[0]).toHaveAttribute(
      'href',
      'https://github.com/org/Big'
    );
    expect(within(table).getByRole('link', { name: 'demo_summary_stats.json' })).toHaveAttribute(
      'href',
      'https://github.com/org/Big/blob/HEAD/tests/demo_summary_stats.json'
    );
    expect(within(table).getByText('1 (tool 0.0.3)')).toBeInTheDocument();
    expect(within(table).getByText('2 (tool 0.0.4)')).toBeInTheDocument();
    expect(within(table).getByText('0 (tool 0.0.3)')).toBeInTheDocument();
    for (const link of within(table).getAllByRole('link')) {
      expect(link).toHaveAttribute('target', '_blank');
      expect(link).toHaveAttribute('rel', 'noopener noreferrer');
    }
    expect(screen.queryByText(/committed to this site's repository/)).not.toBeInTheDocument();

    // A file the page can't read is listed, with why, and left out of the charts.
    expect(
      screen
        .getAllByRole('alert')
        .filter(alert => alert.textContent?.includes('Future: Its stats schema version is 0'))
    ).toHaveLength(1);
    expect(screen.getByRole('link', { name: 'AUMCdb' })).toHaveAttribute(
      'href',
      'https://github.com/org/AUMCdb_MEDS'
    );

    // The sections, in order, each heading with its anchor, as the page's table of contents lists them.
    const headings = screen.getAllByRole('heading', { level: 2 });
    expect(headings.map(heading => heading.textContent)).toEqual([
      'Datasets and their stats files',
      'Where the datasets come from',
      'Dataset size',
      'Depth vs. breadth',
      'How much data each subject has',
      'Pace of events',
      'Follow-up',
      'Age',
      'Record coverage',
      'How long the tail of codes is',
      'Mapping to vocabularies',
      'Health check',
    ]);
    expect(DATASET_STATISTICS_TOC).toEqual(
      headings.map(heading => ({ value: heading.textContent, id: heading.id, level: 2 }))
    );
    for (const heading of headings) {
      expect(heading).toHaveAttribute('data-permalink', `#${heading.id}`);
      expect(heading.closest('section')).toHaveAttribute('aria-labelledby', heading.id);
    }

    // Dataset size has a fixed order, the most events first: events (rows) and unique codes side by side.
    expect(figuresIn('Dataset size')[0].data.map(trace => trace.name)).toEqual(['Events', 'Unique codes']);
    expect(figuresIn('Dataset size')[0].data[0].y).toEqual(['Big', 'Demo']);
    // The rows' names are set beside the chart, with the demo after its full dataset.
    expect(figuresIn('Dataset size')[0].layout.yaxis).toMatchObject({
      showticklabels: false,
      range: [1.5, -0.5],
    });
    expect(within(sectionOf('Dataset size')).getByText('Demo', { selector: 'span' })).toBeInTheDocument();
    expect(within(sectionOf('Dataset size')).getByRole('img')).toHaveAccessibleName(
      'Events and unique codes per dataset, grouped bars, most events first'
    );
    expect(
      within(sectionOf('Dataset size')).getByText(/The axis is logarithmic: .* the fainter gridlines between/)
    ).toBeInTheDocument();
    // Nothing on the page distinguishes measurements from events; only a source field keeps its name.
    expect(document.body.textContent?.replace(/measurements_per_day/g, '')).not.toMatch(/measurement/i);

    expect(figuresIn('Depth vs. breadth')[0].data[0].text).toEqual(['Big', 'Demo']);
    expect(
      within(sectionOf('Depth vs. breadth')).getByText(
        'Bubble area is proportional to the number of unique codes.'
      )
    ).toBeInTheDocument();
    expect(
      within(sectionOf('Depth vs. breadth')).getByText(
        /Across is its breadth: the number of subjects it has\. Up is its depth: the median number of events per subject\. The bubble's area shows the number of unique codes\. Both axes are logarithmic, with fainter gridlines/
      )
    ).toBeInTheDocument();
    expect(within(sectionOf('Depth vs. breadth')).queryByText(/Left unlabelled/)).not.toBeInTheDocument();
    expect(figuresIn('How much data each subject has')[0].data[0].y).toEqual(['Big', 'Demo']);
    expect(
      within(sectionOf('How much data each subject has'))
        .getAllByRole('button')
        // The toggles' buttons, not the arrows beside the rows.
        .filter(button => button.hasAttribute('aria-pressed'))
        .map(button => button.textContent)
    ).toEqual(['Events', 'Unique codes', 'Record span', 'Log', 'Linear']);

    // No file has the per-subject rate yet: no chart, no empty frame and no scale toggle, only why.
    const pace = within(sectionOf('Pace of events'));
    expect(figuresIn('Pace of events')).toHaveLength(0);
    expect(pace.queryByRole('group')).not.toBeInTheDocument();
    expect(pace.getByText('No dataset can be drawn in this chart:')).toBeInTheDocument();
    expect(pace.getByText('Big, Demo')).toBeInTheDocument();
    expect(pace.queryByText(/per event/i)).not.toBeInTheDocument();
    expect(pace.queryByText(/The axis is/)).not.toBeInTheDocument();

    // No file has follow-up or ages yet: no charts and no scale toggles, only why.
    for (const [heading, field] of [
      ['Follow-up', 'follow_up_days'],
      ['Age', 'age_years'],
    ]) {
      const section = within(sectionOf(heading));
      expect(figuresIn(heading)).toHaveLength(0);
      expect(section.queryByRole('group')).not.toBeInTheDocument();
      expect(section.getByText('Big, Demo')).toBeInTheDocument();
      expect(
        section.getByText(
          new RegExp(`per_subject\\.${field}\\), which meds_summary_stats writes from version 0\\.1\\.0 on`)
        )
      ).toBeInTheDocument();
      expect(section.queryByText(/The axis is/)).not.toBeInTheDocument();
    }

    expect(figuresIn('Record coverage')[0].data[0].y).toEqual(['Big', 'Demo']);
    // Every dataset has its own curve and legend entry; none is highlighted at first.
    const tail = within(sectionOf('How long the tail of codes is'));
    expect(figuresIn('How long the tail of codes is')[0].data.map(trace => trace.name)).toEqual([
      'Big',
      'Demo',
    ]);
    expect(figuresIn('How long the tail of codes is')[0].layout.yaxis).toMatchObject({ type: 'log' });
    expect(tail.getByLabelText('Highlight')).toHaveValue('');
    expect(tail.getByRole('img')).toHaveAccessibleName(
      'Share of events outside the most frequent codes against the number of codes, both logarithmic, one curve per dataset, each in its own colour and line style'
    );
    expect(tail.getByText(/As in a power-law plot/)).toBeInTheDocument();
    expect(tail.getByText(/can't go on a logarithmic axis/)).toBeInTheDocument();
    // Every dataset has a row, Big's without a mapping marked as such.
    const mapping = within(sectionOf('Mapping to vocabularies'));
    const [, vocabularyCells] = figuresIn('Mapping to vocabularies')[0].data;
    expect(vocabularyCells.y).toEqual(['Big', 'Demo']);
    expect((vocabularyCells.x as string[]).slice(0, 2)).toEqual(['Any vocabulary', 'Codes with a parent']);
    expect(
      (
        figuresIn('Mapping to vocabularies')[0].layout.annotations as unknown as { y: string; text: string }[]
      ).map(a => [a.y, a.text])
    ).toEqual([['Big', '<i>No vocabulary mapping</i>']]);
    expect(mapping.getByText(/A standard OMOP CDM vocabulary/)).toBeInTheDocument();
    expect(mapping.getByText(/2 more vocabularies are suppressed/)).toBeInTheDocument();
    expect(mapping.getByText(/de-duplicated/)).toBeInTheDocument();
    expect(within(sectionOf('Dataset size')).getByText('Future')).toBeInTheDocument();

    // Every chart with a log axis has a log/linear toggle per log axis, starting on log; the heatmaps have none.
    // (A "Show the numbers" disclosure is an unnamed group too.)
    const toggles = (heading: string) =>
      within(sectionOf(heading))
        .queryAllByRole('group')
        .map(group => group.getAttribute('aria-label'))
        .filter(Boolean);
    expect(toggles('Dataset size')).toEqual(['Horizontal axis']);
    expect(toggles('Depth vs. breadth')).toEqual([
      'Breadth',
      'Bubble size',
      'Horizontal axis',
      'Vertical axis',
      'Demo datasets',
    ]);
    expect(toggles('How much data each subject has')).toEqual(['Per-subject measure', 'Horizontal axis']);
    // The charts without rows show or hide all demo datasets by a toggle.
    expect(toggles('How long the tail of codes is')).toEqual([
      'Horizontal axis',
      'Vertical axis',
      'Demo datasets',
    ]);
    expect(toggles('Record coverage')).toEqual([]);
    expect(toggles('Mapping to vocabularies')).toEqual([]);
    for (const group of screen.getAllByRole('group', { name: /axis$/ })) {
      expect(within(group).getByRole('button', { name: 'Log' })).toHaveAttribute('aria-pressed', 'true');
    }

    // Charts have their numbers as a table, except those that print every number: the heatmaps and the
    // health check.
    for (const heading of [
      'Dataset size',
      'Depth vs. breadth',
      'How much data each subject has',
      'How long the tail of codes is',
    ]) {
      expect(within(sectionOf(heading)).getByText('Show the numbers')).toBeInTheDocument();
    }
    for (const heading of ['Pace of events', 'Record coverage', 'Mapping to vocabularies', 'Health check']) {
      expect(within(sectionOf(heading)).queryByText('Show the numbers')).not.toBeInTheDocument();
    }

    // The health check: one row per readable dataset, each status an icon with a name plus text.
    const health = within(sectionOf('Health check'));
    const scorecard = health.getByRole('table', { name: 'Health check of each dataset' });
    expect(within(scorecard).getAllByRole('row')).toHaveLength(3);
    expect(within(scorecard).getByRole('row', { name: /^Demo/ })).toHaveTextContent('40.0%');
    expect(within(scorecard).getAllByRole('img', { name: 'Warning' })).toHaveLength(1);
    expect(within(scorecard).getAllByRole('img', { name: 'Not known' })).toHaveLength(1);
    expect(within(scorecard).getAllByRole('img', { name: 'Passes' })).toHaveLength(6);
    expect(health.getByText(/It passes at 90% or more/)).toBeInTheDocument();
    expect(health.getByText('Future')).toBeInTheDocument();
  });

  it('switches measures, bubble sizes and axis scales, and shows or hides demo datasets', () => {
    // Only the demo's file has each subject's events per day, for only 20 subjects, so that it leaves out the 5th
    // and 95th percentiles.
    const demoStats = demo.stats as EtlStats;
    const rate = {
      suppressed: false as const,
      n: 20,
      mean: null,
      p5: null,
      p25: 0.5,
      p50: 2,
      p75: 6,
      p95: null,
    };
    const followUp = { ...rate, n: 450, p5: 0.25, p25: 1, p50: 3, p75: 9, p95: 40 };
    const ages = { ...rate, n: 450, p5: 30, p25: 52, p50: 66, p75: 80, p95: 90 };
    const demoWithRate = {
      ...demo,
      stats: {
        ...demoStats,
        perSubject: { ...demoStats.perSubject, eventsPerDay: rate, followUpDays: followUp, ageYears: ages },
      },
    };
    mockUsePluginData.mockReturnValue({ ...data, datasets: [big, demoWithRate, future] });
    render(<DatasetStatistics />);
    showAllDemos();

    choose('How much data each subject has', 'Per-subject measure', 'Record span');
    // Big's file suppresses its record-span quantiles.
    expect(figuresIn('How much data each subject has')[0].data[0].median).toEqual([90]);
    expect(within(sectionOf('How much data each subject has')).getByRole('img')).toHaveAccessibleName(
      'Days from first to last event per subject, box chart per dataset'
    );
    // The scale stays when the measure changes.
    choose('How much data each subject has', 'Horizontal axis', 'Linear');
    choose('How much data each subject has', 'Per-subject measure', 'Events');
    expect(figuresIn('How much data each subject has')[0].layout.xaxis).toMatchObject({
      title: { text: 'Events per subject' },
      rangemode: 'tozero',
    });

    // A file in view has the per-subject rate, so the pace is drawn as boxes, with its own scale toggle.
    const pace = () => within(sectionOf('Pace of events'));
    expect(figuresIn('Pace of events')[0].data[0]).toMatchObject({
      type: 'box',
      y: ['Demo'],
      median: [2],
      lowerfence: [0.5],
      upperfence: [6],
    });
    expect(pace().getByRole('img')).toHaveAccessibleName(
      'Events per day, per subject, box chart per dataset'
    );
    expect(
      pace().getByText(
        'Without a whisker where the stats file leaves out the 5th or 95th percentile, as meds_summary_stats ' +
          'does from version 0.0.4 on where they would depend on the smallest or largest value: Demo.'
      )
    ).toBeInTheDocument();
    expect(pace().getByText(/Not shown in this chart/)).toBeInTheDocument();
    expect(
      pace().getByText(
        /per_subject.measurements_per_day\), which meds_summary_stats writes from version 0\.0\.4 on\./
      )
    ).toBeInTheDocument();
    expect(
      pace().getByText(/writes this from version 0\.0\.4 \(stats schema version 2\) on/)
    ).toBeInTheDocument();
    // The description gives the library's definition, and why the mean isn't shown.
    expect(pace().getByText(/Birth and death records are left out/)).toBeInTheDocument();
    expect(pace().getByText(/rather than the mean/)).toBeInTheDocument();
    expect(pace().getByText(/The axis is logarithmic/)).toBeInTheDocument();
    choose('Pace of events', 'Horizontal axis', 'Linear');
    expect(figuresIn('Pace of events')[0].layout.xaxis).toMatchObject({ rangemode: 'tozero' });
    expect(figuresIn('Pace of events')[0].layout.xaxis).not.toHaveProperty('type');
    expect(pace().getByText(/The axis is linear, from zero/)).toBeInTheDocument();

    // Follow-up and age each have their own chart and scale toggle, shown together.
    const followUpSection = () => within(sectionOf('Follow-up'));
    expect(figuresIn('Follow-up')[0].data[0]).toMatchObject({
      type: 'box',
      y: ['Demo'],
      median: [3],
      lowerfence: [0.25],
      upperfence: [40],
    });
    expect(figuresIn('Follow-up')[0].layout.xaxis).toMatchObject({ type: 'log' });
    expect(followUpSection().getByRole('img')).toHaveAccessibleName(
      'Days of follow-up per subject, box chart per dataset'
    );
    expect(followUpSection().getByText(/leaves out birth and death records/)).toBeInTheDocument();
    expect(followUpSection().getByText(/The axis is logarithmic/)).toBeInTheDocument();
    expect(followUpSection().getByText('Big')).toBeInTheDocument();
    choose('Follow-up', 'Horizontal axis', 'Linear');
    expect(figuresIn('Follow-up')[0].layout.xaxis).toMatchObject({ rangemode: 'tozero' });
    expect(followUpSection().getByText(/The axis is linear, from zero\./)).toBeInTheDocument();
    // Ages start out on a linear axis, which can be made logarithmic.
    const age = () => within(sectionOf('Age'));
    expect(figuresIn('Age')[0].data[0]).toMatchObject({ median: [66], upperfence: [90] });
    expect(figuresIn('Age')[0].layout.xaxis).toMatchObject({
      title: { text: 'Age in years at the middle of follow-up' },
      rangemode: 'tozero',
    });
    expect(age().getByRole('img')).toHaveAccessibleName(
      'Age in years at the middle of follow-up, box chart per dataset'
    );
    expect(age().getByText(/counted as 90 by meds_summary_stats.*: Demo\./)).toBeInTheDocument();
    expect(age().getByText(/The axis is linear, from zero/)).toBeInTheDocument();
    choose('Age', 'Horizontal axis', 'Log');
    expect(figuresIn('Age')[0].layout.xaxis).toMatchObject({ type: 'log' });
    expect(age().getByText(/The axis is logarithmic/)).toBeInTheDocument();
    // Follow-up keeps its own scale.
    expect(figuresIn('Follow-up')[0].layout.xaxis).toMatchObject({ rangemode: 'tozero' });

    // Each chart keeps its own scales.
    choose('Dataset size', 'Horizontal axis', 'Linear');
    expect(figuresIn('Dataset size')[0].layout.xaxis).toMatchObject({ title: { text: 'Count' } });
    expect(figuresIn('How long the tail of codes is')[0].layout.xaxis).toMatchObject({ type: 'log' });
    choose('Dataset size', 'Horizontal axis', 'Log');
    expect(figuresIn('Dataset size')[0].layout.xaxis).toMatchObject({
      type: 'log',
      minor: { dtick: 'D1' },
    });

    // Bubbles are sized by unique codes at first, and by subjects on request; the axes switch independently.
    const depth = () => within(sectionOf('Depth vs. breadth'));
    choose('Depth vs. breadth', 'Bubble size', 'Subjects');
    // Subjects are then both across and the bubble size, and every text says so.
    expect(
      depth().getByText(/^Bubble area is proportional to the number of subjects, which the horizontal axis/)
    ).toBeInTheDocument();
    expect(depth().getByText('1K subjects')).toBeInTheDocument();
    expect(
      depth().getByText(/The bubble's area shows the number of subjects, as the horizontal axis does\./)
    ).toBeInTheDocument();
    expect(depth().getByRole('img')).toHaveAccessibleName(
      'Subjects against median events per subject, one bubble per dataset, sized by subjects'
    );
    expect(figuresIn('Depth vs. breadth')[0].data[0].hovertemplate).toContain(
      'Subjects (across, bubble size)'
    );
    // Unique codes across, sized by subjects.
    choose('Depth vs. breadth', 'Breadth', 'Unique codes');
    expect(figuresIn('Depth vs. breadth')[0].layout.xaxis).toMatchObject({
      title: { text: 'Unique codes (log scale)' },
    });
    expect(
      depth().getByText(
        /Across is its breadth: the number of unique codes it has\..* area shows the number of subjects\./
      )
    ).toBeInTheDocument();
    expect(depth().getByRole('img')).toHaveAccessibleName(
      'Unique codes against median events per subject, one bubble per dataset, sized by subjects'
    );
    choose('Depth vs. breadth', 'Breadth', 'Subjects');
    expect(depth().getByText(/Both axes are logarithmic/)).toBeInTheDocument();
    choose('Depth vs. breadth', 'Vertical axis', 'Linear');
    expect(figuresIn('Depth vs. breadth')[0].layout.xaxis).toMatchObject({ type: 'log' });
    expect(figuresIn('Depth vs. breadth')[0].layout.yaxis).toMatchObject({ type: 'linear' });
    expect(
      depth().getByText(/The horizontal axis is logarithmic, .* and the vertical axis linear\./)
    ).toBeInTheDocument();
    choose('Depth vs. breadth', 'Horizontal axis', 'Linear');
    expect(depth().getByText(/Both axes are linear\./)).toBeInTheDocument();
    choose('Depth vs. breadth', 'Vertical axis', 'Log');
    expect(
      depth().getByText(/The vertical axis is logarithmic, .* and the horizontal axis linear\./)
    ).toBeInTheDocument();
    choose('Depth vs. breadth', 'Bubble size', 'Unique codes');
    expect(
      depth().getByText('Bubble area is proportional to the number of unique codes.')
    ).toBeInTheDocument();

    // The tail plot's description and label follow its scales.
    const tail = () => within(sectionOf('How long the tail of codes is'));
    choose('How long the tail of codes is', 'Vertical axis', 'Linear');
    expect(figuresIn('How long the tail of codes is')[0].layout.yaxis).toMatchObject({ type: 'linear' });
    expect(tail().getByRole('img')).toHaveAccessibleName(
      /against the number of codes, logarithmic across and linear up, one curve per dataset/
    );
    expect(tail().queryByText(/can't go on a logarithmic axis/)).not.toBeInTheDocument();
    expect(tail().getByText(/With both axes logarithmic, the chart is a power-law plot/)).toBeInTheDocument();
    choose('How long the tail of codes is', 'Horizontal axis', 'Linear');
    expect(tail().getByRole('img')).toHaveAccessibleName(/codes, both linear, one curve/);
    choose('How long the tail of codes is', 'Vertical axis', 'Log');
    expect(tail().getByRole('img')).toHaveAccessibleName(
      /codes, linear across and logarithmic up, one curve/
    );
    expect(tail().getByText(/can't go on a logarithmic axis/)).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('Highlight'), { target: { value: 'Demo' } });
    // The highlighted curve is drawn last, on top; the other keeps its colour but fades.
    const highlighted = figuresIn('How long the tail of codes is')[0].data;
    expect(highlighted.map(trace => trace.name)).toEqual(['Big', 'Demo']);
    expect(highlighted.map(trace => trace.opacity)).toEqual([0.25, 1]);
    expect(tail().getByRole('img')).toHaveAccessibleName(/, Demo highlighted$/);

    // Hiding the demo again in one chart leaves it out there only.
    fireEvent.click(
      within(sectionOf('Record coverage')).getByRole('button', { name: 'Big, with a demo dataset' })
    );
    expect(figuresIn('Record coverage')[0].data[0].y).toEqual(['Big']);
    expect(figuresIn('Mapping to vocabularies')[0].data[1].y).toEqual(['Big', 'Demo']);
    // Where its full dataset isn't drawn, there is no arrow to show a demo by, so it is drawn on its own row.
    expect(pace().queryByRole('button', { name: /with a demo dataset/ })).not.toBeInTheDocument();
    expect(figuresIn('Pace of events')[0].data[0].y).toEqual(['Demo']);
    choose('How long the tail of codes is', 'Demo datasets', 'Hide');
    // The highlighted demo dataset is gone, so nothing is highlighted, and Big keeps its colour.
    expect(screen.getByLabelText('Highlight')).toHaveValue('');
    const remaining = figuresIn('How long the tail of codes is')[0].data;
    expect(remaining.map(trace => trace.name)).toEqual(['Big']);
    expect((remaining[0].line as { color: string }).color).toBe(
      (highlighted[0].line as { color: string }).color
    );

    // Highlighting a dataset and then choosing "None" clears the highlight.
    fireEvent.change(screen.getByLabelText('Highlight'), { target: { value: 'Big' } });
    expect(figuresIn('How long the tail of codes is')[0].data[0].opacity).toBe(1);
    fireEvent.change(screen.getByLabelText('Highlight'), { target: { value: '' } });
    expect(screen.getByLabelText('Highlight')).toHaveValue('');
  });

  it('adapts its notes to what the files state', () => {
    const local = statsEntry('Other', {
      minCellSize: 10,
      stats: etlStats(1000, {
        ontology: {
          eventsMapped: 0.1,
          codesWithParents: 0.1,
          vocabularies: [{ name: 'LOCAL', events: 50, recognized: false }],
          suppressed: null,
        },
      }),
    });
    mockUsePluginData.mockReturnValue({
      updatedAt: null,
      datasets: [big, local],
      reposWithoutStats: [{ githubRepo: 'org/Solo', name: 'Solo' }],
    });
    render(<DatasetStatistics />);
    expect(screen.queryByText(/collected the files on/)).not.toBeInTheDocument();
    expect(screen.getByText(/too few subjects are suppressed/)).toBeInTheDocument();
    expect(screen.queryByText(/Demo datasets, small and openly available/)).not.toBeInTheDocument();
    expect(screen.queryByRole('group', { name: 'Demo datasets' })).not.toBeInTheDocument();
    expect(screen.getByText(/No stats file yet in this ETL repository/)).toBeInTheDocument();
    // No vocabulary is a recognised OMOP one, so none is marked.
    expect(figuresIn('Mapping to vocabularies')).toHaveLength(1);
    expect(screen.queryByText(/A standard OMOP CDM vocabulary/)).not.toBeInTheDocument();
  });

  it('charts a file with a newer schema version than it knows, with a note rather than leaving it out', () => {
    const caveat =
      'Its stats schema version is 4, newer than this page knows (it reads versions 1, 2 and 3), so its numbers ' +
      'are read as in version 3. A field whose meaning changed in version 4 could be shown wrongly.';
    const newer = statsEntry('Newer', { schemaVersion: 4, toolVersion: '0.2.0', caveat });
    mockUsePluginData.mockReturnValue({ ...data, datasets: [big, newer] });
    render(<DatasetStatistics />);
    const note = screen
      .getAllByRole('alert')
      .filter(alert => alert.textContent?.includes(`Newer: ${caveat}`));
    expect(note).toHaveLength(1);
    expect(note[0].textContent).not.toMatch(/left out of the charts/);
    expect(figuresIn('Dataset size')[0].data[0].y).toEqual(['Big', 'Newer']);
  });

  it('shows the missing codes as a percentage, or as a number of codes on request', () => {
    const missing = statsEntry('Missing', {
      stats: etlStats(1000, {
        codeMetadata: {
          present: true,
          codes: 50,
          withDescription: 50,
          dataCodesMissing: 5,
          metadataCodesUnused: 0,
        },
      }),
    });
    mockUsePluginData.mockReturnValue({ ...data, datasets: [big, missing] });
    render(<DatasetStatistics />);
    const scorecard = within(sectionOf('Health check')).getByRole('table');
    // 5 of the 50 distinct codes in the data.
    expect(within(scorecard).getByRole('row', { name: /^Missing/ })).toHaveTextContent('10.0%');
    expect(
      within(sectionOf('Health check')).getByText(/as a percentage of the distinct codes/)
    ).toBeInTheDocument();
    choose('Health check', 'Missing codes', 'Number of codes');
    expect(within(scorecard).getByRole('row', { name: /^Missing/ })).toHaveTextContent('5 codes');
  });

  it('groups the ICD vocabularies and says how, and marks names and versions set in the configuration', () => {
    const icd = statsEntry('Coded', {
      datasetOverride: { name: 'Coded', version: '3.2' },
      stats: etlStats(1000, {
        ontology: {
          eventsMapped: 0.6,
          codesWithParents: 0.25,
          vocabularies: [
            { name: 'ICD10CM', events: 600, recognized: true },
            { name: 'ICD9CM', events: 500, recognized: true },
          ],
          suppressed: { cells: 2, events: 9 },
          mappedEvents: 1000,
          noVocabularyEvents: 0,
          codesInMultipleVocabularies: 7,
        },
      }),
    });
    mockUsePluginData.mockReturnValue({ ...data, datasets: [big, icd] });
    const { rerender } = render(<DatasetStatistics />);
    const mapping = within(sectionOf('Mapping to vocabularies'));
    expect(
      mapping.getByText(/each column is one vocabulary \(ICD groups several, see below\): the share/)
    ).toBeInTheDocument();
    expect(
      mapping.getByText(/groups the vocabularies whose names start with ICD: ICD10CM and ICD9CM\./)
    ).toBeInTheDocument();
    // At least 1,000 - 9 = 991 and at most 1,000 of 100,000 events: 0.99% and 1.0% round alike.
    // (Big's code metadata maps nothing.)
    expect(figuresIn('Mapping to vocabularies')[0].data[1].text).toEqual([
      ['0%', '0%', '', ''],
      ['60%', '25%', '', '1.0%'],
    ]);
    expect(
      mapping.getByText(/and the range otherwise\. Suppressed vocabularies are not named/)
    ).toBeInTheDocument();
    expect(mapping.getByText('Scroll the heatmap sideways to see every vocabulary.')).toBeInTheDocument();
    // The datasets' names are beside the heatmap, in its order; the heatmap has its own label.
    const names = mapping.getByText('Coded', { selector: 'span' }).parentElement?.parentElement;
    expect(names?.textContent).toBe('BigCoded');

    const row = within(sectionOf('Datasets and their stats files')).getByRole('row', { name: /^Coded/ });
    expect(within(row).getAllByRole('cell')[0]).toHaveTextContent('Coded 3.2†');
    expect(
      screen.getByText(/Set in this site's configuration \(.*\) rather than taken from the stats file\./)
    ).toBeInTheDocument();

    // A file that only bounds its ICD share, without suppressed vocabularies, is named.
    const ranged = statsEntry('Ranged', {
      stats: etlStats(1000, {
        ontology: {
          eventsMapped: 0.0188,
          codesWithParents: 0.25,
          vocabularies: [
            { name: 'ICD10CM', events: 1600, recognized: true },
            { name: 'ICD9CM', events: 300, recognized: true },
            { name: 'PMH', events: 50, recognized: false },
          ],
          suppressed: null,
          mappedEvents: 1880,
          noVocabularyEvents: 0,
          codesInMultipleVocabularies: 90,
        },
      }),
    });
    mockUsePluginData.mockReturnValue({ ...data, datasets: [ranged] });
    rerender(<DatasetStatistics />);
    expect(figuresIn('Mapping to vocabularies')[0].data[1].text).toEqual([
      ['1.9%', '25%', '', '1.8–<br>1.9%', '0.1%'],
    ]);
    expect(
      within(sectionOf('Mapping to vocabularies')).getByText(
        /and the range otherwise \(Ranged\)\. Hover over a cell/
      )
    ).toBeInTheDocument();
    expect(screen.queryByText(/Set in this site's configuration/)).not.toBeInTheDocument();
  });

  it('lists stats files committed to this repository, saying so in place of an ETL repository', () => {
    const here = (label: string) =>
      statsEntry(label, {
        id: `${SITE_GITHUB_REPO.toLowerCase()}/static/data/etl_summary_stats/${label.toLowerCase()}.json`,
        host: 'site',
        githubRepo: SITE_GITHUB_REPO,
        path: `static/data/etl_summary_stats/${label.toLowerCase()}_full_summary_stats.json`,
      });
    mockUsePluginData.mockReturnValue({ ...data, datasets: [big, here('Alpha')] });
    const { rerender } = render(<DatasetStatistics />);
    const row = within(sectionOf('Datasets and their stats files')).getByRole('row', { name: /^Alpha/ });
    expect(within(row).getAllByRole('cell')[1]).toHaveTextContent(
      "alpha_full_summary_stats.jsonin this site's repository"
    );
    expect(within(row).getAllByRole('link')).toHaveLength(1);
    expect(within(row).getByRole('link', { name: 'alpha_full_summary_stats.json' })).toHaveAttribute(
      'href',
      `https://github.com/${SITE_GITHUB_REPO}/blob/HEAD/static/data/etl_summary_stats/alpha_full_summary_stats.json`
    );
    expect(screen.queryByText(/Set in this site's configuration/)).not.toBeInTheDocument();
    expect(screen.getByText(/some are committed to this site's repository/)).toBeInTheDocument();
    // It is in every comparison.
    expect(figuresIn('Dataset size')[0].data[0].y).toEqual(['Big', 'Alpha']);
    expect(figuresIn('How long the tail of codes is')[0].data.map(trace => trace.name)).toEqual([
      'Alpha',
      'Big',
    ]);

    mockUsePluginData.mockReturnValue({
      ...data,
      datasets: [big, here('Alpha'), here('Beta'), here('Gamma')],
    });
    rerender(<DatasetStatistics />);
    expect(
      within(sectionOf('Datasets and their stats files')).getAllByText("in this site's repository")
    ).toHaveLength(3);
  });

  it('leaves off bubble labels that would overlap, and says which', () => {
    const crowd = Array.from({ length: 40 }, (_, i) => statsEntry(`Dataset ${i}`));
    mockUsePluginData.mockReturnValue({ updatedAt: null, datasets: crowd, reposWithoutStats: [] });
    render(<DatasetStatistics />);
    expect(
      within(sectionOf('Depth vs. breadth')).getByText(/Left unlabelled to avoid overlaps/)
    ).toBeInTheDocument();
  });

  it('says so when no stats were collected', () => {
    mockUsePluginData.mockReturnValue(undefined);
    const { rerender } = render(<DatasetStatistics />);
    expect(screen.getByText(/No dataset statistics could be collected/)).toBeInTheDocument();

    mockUsePluginData.mockReturnValue({ updatedAt: null, datasets: [], reposWithoutStats: [] });
    rerender(<DatasetStatistics />);
    expect(screen.getByText(/No dataset statistics could be collected/)).toBeInTheDocument();
  });

  it('draws no chart, frame or toggle where no dataset can be drawn', () => {
    mockUsePluginData.mockReturnValue({ updatedAt: null, datasets: [future], reposWithoutStats: [] });
    render(<DatasetStatistics />);
    expect(screen.queryAllByTestId('plot')).toHaveLength(0);
    expect(within(sectionOf('Dataset size')).getByText('Future')).toBeInTheDocument();
    expect(within(sectionOf('Dataset size')).getByText(/No dataset can be drawn/)).toBeInTheDocument();
    expect(screen.queryByLabelText('Highlight')).not.toBeInTheDocument();
    expect(screen.queryAllByRole('group', { name: /axis$|Bubble size/ })).toHaveLength(0);
    // The per-subject measure stays, since another measure may have data.
    expect(screen.getByRole('group', { name: 'Per-subject measure' })).toBeInTheDocument();
    expect(within(sectionOf('Health check')).getAllByRole('row')).toHaveLength(1);
  });
  it('shows where the datasets come from, with a map when asked, and the sources', async () => {
    const location = (institution: string, city: string, labels: string[]): DatasetLocation => ({
      institution,
      openalexId: 'I1',
      coordinatesSource: null,
      city,
      country: 'US',
      latitude: 42.34,
      longitude: -71.11,
      caveat: null,
      datasets: labels.map(label => ({
        label,
        source: `https://physionet.org/content/${label}/`,
        caveat: null,
      })),
    });
    const locations = {
      locations: [
        { ...location('General Hospital', 'Boston', ['Big']), caveat: 'Several hospitals.' },
        {
          ...location('Far Clinic', 'Stanford', ['Future']),
          openalexId: null,
          coordinatesSource: 'https://en.wikipedia.org/wiki/Stanford,_California',
        },
      ],
      unplaced: [{ datasets: ['Demo'], reason: 'Many hospitals.', source: 'https://www.example.org/demo' }],
    };
    mockUsePluginData.mockReturnValue({ ...data, locations });
    render(<DatasetStatistics />);
    const section = () => within(sectionOf('Where the datasets come from'));
    expect(section().getByText(/2 of the 3 datasets shown, at 2 institutions\./)).toBeInTheDocument();
    expect(section().getByRole('link', { name: 'static/data/dataset_locations.yaml' })).toHaveAttribute(
      'href',
      expect.stringContaining('/static/data/dataset_locations.yaml')
    );

    // What isn't on the map, and why.
    const offMap = section().getByText('Not on the map:').nextElementSibling as HTMLElement;
    expect(offMap).toHaveTextContent('Demo: Many hospitals. (example.org)');

    // Each placed dataset's institution and source.
    const table = section().getByRole('table', {
      name: 'Where the datasets come from: institutions and sources',
    });
    expect(
      within(table)
        .getAllByRole('row')
        .map(row => row.textContent)
    ).toEqual([
      'DatasetInstitutionLocationSource',
      'BigGeneral HospitalSeveral hospitals.Boston, United Statesphysionet.org',
      'FutureFar ClinicStanford, United StatesCoordinates from en.wikipedia.orgphysionet.org',
    ]);
    // Coordinates that don't come from OpenAlex link to their source.
    expect(within(table).getByRole('link', { name: 'en.wikipedia.org' })).toHaveAttribute(
      'href',
      'https://en.wikipedia.org/wiki/Stanford,_California'
    );
    expect(within(table).getAllByRole('link')[0]).toHaveAttribute(
      'href',
      'https://physionet.org/content/Big/'
    );

    // The map is hidden until asked for; its pins name their institutions and datasets.
    const toggle = section().getByRole('button', { name: 'Show map' });
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    fireEvent.click(toggle);
    const map = within(await screen.findByRole('group', { name: 'Map of where the datasets come from' }));
    expect(section().getByRole('button', { name: 'Hide map' })).toHaveAttribute(
      'aria-controls',
      'dataset-map'
    );
    expect(
      map.getByRole('button', {
        name: '2 institutions: General Hospital, Far Clinic',
      })
    ).toBeInTheDocument();
    expect(section().getByText(/Each pin marks an institution at its OpenAlex location/)).toBeInTheDocument();
    fireEvent.click(map.getByRole('button', { name: /^2 institutions/ }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Far Clinic' }));
    expect(map.getByText('Far Clinic')).toBeInTheDocument();
    fireEvent.mouseOver(map.getByRole('button', { name: /^2 institutions/ }));
    expect(await screen.findByRole('tooltip')).toHaveTextContent(
      'General Hospital (Boston, United States): Big'
    );
    fireEvent.click(section().getByRole('button', { name: 'Hide map' }));
    expect(
      screen.queryByRole('group', { name: 'Map of where the datasets come from' })
    ).not.toBeInTheDocument();

    // One institution is counted as one.
    mockUsePluginData.mockReturnValue({
      ...data,
      locations: { locations: [locations.locations[0]], unplaced: [] },
    });
    render(<DatasetStatistics />);
    expect(screen.getByText(/1 of the 3 datasets shown, at 1 institution\./)).toBeInTheDocument();
  });

  it('has no map without recorded locations, and names the datasets without one', () => {
    mockUsePluginData.mockReturnValue(data);
    render(<DatasetStatistics />);
    const section = within(sectionOf('Where the datasets come from'));
    expect(section.getByText(/0 of the 3 datasets shown, at 0 institutions\./)).toBeInTheDocument();
    expect(section.queryByRole('button', { name: 'Show map' })).not.toBeInTheDocument();
    expect(section.queryByRole('table')).not.toBeInTheDocument();
    expect(section.getByText('Big').closest('li')).toHaveTextContent('Big: No location is recorded for it.');
  });
});
