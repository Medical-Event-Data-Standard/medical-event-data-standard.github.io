import { themes as prismThemes } from 'prism-react-renderer';
import etlSummaryStatsPlugin from './plugins/etlSummaryStats';
import type { Config } from '@docusaurus/types';
import type * as Preset from '@docusaurus/preset-classic';
import ecosystemMetadataPlugin from './plugins/ecosystemMetadata';
import papersPlugin from './plugins/papers';

// This runs in Node.js - Don't use client-side code here (browser APIs, JSX...)

const config: Config = {
  title: 'MEDS: a Health AI Ecosystem',
  tagline: 'Enabling reproducible modelling and analytics for health AI',
  favicon: 'img/favicon.ico',

  // Set the production url of your site here
  url: 'https://medical-event-data-standard.github.io', // Website URL

  // Set the /<baseUrl>/ pathname under which your site is served
  // For GitHub pages deployment, it is often '/<projectName>/'
  baseUrl: '/',

  // GitHub pages deployment config.
  // If you aren't using GitHub pages, you don't need these.
  organizationName: 'Medical-Event-Data-Standard', // Usually your GitHub org/user name.
  projectName: 'medical-event-data-standard.github.io', // GitHub repo
  deploymentBranch: 'gh-pages',

  onBrokenLinks: 'throw',

  markdown: {
    hooks: {
      onBrokenMarkdownLinks: 'warn',
    },
  },

  // Even if you don't use internationalization, you can use this field to set
  // useful metadata like html lang. For example, if your site is Chinese, you
  // may want to replace "en" with "zh-Hans".
  i18n: {
    defaultLocale: 'en',
    locales: ['en'],
  },

  plugins: [
    // Charts the meds_summary_stats files that dataset ETLs publish (src/pages/datasets.mdx),
    // collected from GitHub at build time with a committed snapshot as fallback; see the plugin for details.
    etlSummaryStatsPlugin,
    () => ({
      name: 'custom-webpack-config',
      configureWebpack() {
        return {
          module: {
            rules: [
              {
                test: /\.ipynb$/, // Match all .ipynb files
                type: 'json', // Treat as JSON in Webpack 5+
              },
              {
                test: /\.ya?ml$/,
                use: 'yaml-loader',
              },
            ],
          },
          resolve: {
            extensions: ['.js', '.json', '.ipynb', '.yaml', '.yml'], // Allow importing .ipynb and YAML files
          },
        };
      },
    }),
    // Fetches GitHub stars/releases for the ecosystem page at build time; set GITHUB_TOKEN to avoid rate limits.
    ecosystemMetadataPlugin,
    // Lists the papers citing MEDS on /papers, from Semantic Scholar at build time (falling back to
    // static/data/papers.snapshot.json); set SEMANTIC_SCHOLAR_API_KEY to avoid rate limits.
    papersPlugin,
    // The tutorial pages used to be under /docs/tutorials/ml4h2025/; links to their old addresses still work.
    [
      '@docusaurus/plugin-client-redirects',
      {
        redirects: [
          'MEDS_intro',
          'converting_to_MEDS',
          'extracting_prediction_tasks',
          'preprocessing_MEDS_data',
          'build_a_model_tabular',
          'build_a_model_NN',
          'compare_with_meds_dev',
        ].map(page => ({ from: `/docs/tutorials/ml4h2025/${page}`, to: `/docs/tutorials/${page}` })),
      },
    ],
  ],

  presets: [
    [
      'classic',
      {
        docs: {
          sidebarPath: './sidebars.ts',
          // Please change this to your repo.
          // Remove this to remove the "edit this page" links.
          // Docusaurus appends the doc's path relative to the site root (e.g. `docs/intro_pages/1_intro.mdx`),
          // so this must point at the repository root, not at `docs/`.
          editUrl:
            'https://github.com/Medical-Event-Data-Standard/medical-event-data-standard.github.io/tree/main/',
        },
        // blog: {
        //   showReadingTime: true,
        //   feedOptions: {
        //     type: ['rss', 'atom'],
        //     xslt: true,
        //   },
        //   // Please change this to your repo.
        //   // Remove this to remove the "edit this page" links.
        //   editUrl:
        //     'https://github.com/facebook/docusaurus/tree/main/packages/create-docusaurus/templates/shared/',
        //   // Useful options to enforce blogging best practices
        //   onInlineTags: 'warn',
        //   onInlineAuthors: 'warn',
        //   onUntruncatedBlogPosts: 'warn',
        // },
        theme: {
          customCss: './src/css/custom.css',
        },
      } satisfies Preset.Options,
    ],
  ],

  themeConfig: {
    // Replace with your project's social card
    image: 'img/docusaurus-social-card.jpg',
    colorMode: {
      defaultMode: 'light',
      respectPrefersColorScheme: false,
      disableSwitch: true,
    },
    navbar: {
      title: 'MEDS',
      logo: {
        alt: 'MEDS Logo',
        src: 'img/logo.svg',
        srcDark: 'img/logo-dark.svg',
      },
      items: [
        {
          type: 'docSidebar',
          sidebarId: 'mainSidebar',
          position: 'left',
          label: 'Get Started',
        },
        {
          type: 'docSidebar',
          sidebarId: 'tutorialsSidebar',
          position: 'left',
          label: 'Tutorials',
        },
        {
          type: 'docSidebar',
          sidebarId: 'ecosystemSidebar',
          position: 'left',
          label: 'Ecosystem',
        },
        {
          href: 'https://mcdermotthealthai.github.io/MEDS-DEV-Website/',
          position: 'left',
          label: 'MEDS-DEV',
        },
        { to: '/datasets', label: 'Datasets', position: 'left' },
        { to: '/papers', label: 'Papers', position: 'left' },
        {
          type: 'doc',
          docId: 'intro_pages/contributing',
          position: 'left',
          label: 'Contribute',
        },
        //{to: '/blog', label: 'Blog', position: 'left'},
        {
          href: 'https://github.com/Medical-Event-Data-Standard',
          label: 'GitHub',
          position: 'right',
        },
      ],
    },
    footer: {
      style: 'dark',
      links: [
        {
          title: 'Docs',
          items: [
            {
              label: 'Tutorials',
              to: '/docs/tutorials',
            },
            {
              label: 'Roadmap',
              to: '/docs/intro_pages/roadmap',
            },
          ],
        },
        {
          title: 'Community',
          items: [
            {
              label: 'GitHub',
              href: 'https://github.com/Medical-Event-Data-Standard',
            },
            {
              label: 'Stack Overflow',
              href: 'https://stackoverflow.com/questions/tagged/meds',
            },
            {
              label: 'How to Contribute',
              to: '/docs/intro_pages/contributing',
            },
          ],
        },
        {
          title: 'More',
          items: [
            {
              label: 'Schema',
              to: 'https://github.com/Medical-Event-Data-Standard',
            },
            {
              label: 'MEDS-DEV',
              href: 'https://github.com/Medical-Event-Data-Standard/MEDS-DEV',
            },
          ],
        },
      ],
      copyright: `Copyright © ${new Date().getFullYear()} Medical Event Data Standard.`,
    },
    prism: {
      theme: prismThemes.github,
      darkTheme: prismThemes.dracula,
    },
  } satisfies Preset.ThemeConfig,
};

export default config;
