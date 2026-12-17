// @ts-check

import {themes as prismThemes} from 'prism-react-renderer';

const repo = 'https://github.com/geirfreysson/docd';

/** @type {import('@docusaurus/types').Config} */
const config = {
  title: 'DOCD',
  tagline: 'Documents you write by asking',
  favicon: 'img/docd-icon.png',

  future: {
    // Not v4: true. Its CSS cascade layers polyfill boosts Infima's :root above the theme
    // in src/css/custom.css, so the blue and fonts never apply.
    v4: {
      removeLegacyPostBuildHeadAttribute: true,
      useCssCascadeLayers: false,
    },
  },

  // GitHub Pages project site. For a custom domain, set url to it, baseUrl to '/',
  // and add static/CNAME.
  url: 'https://geirfreysson.github.io',
  baseUrl: '/docd/',
  organizationName: 'geirfreysson',
  projectName: 'docd',
  trailingSlash: false,
  onBrokenLinks: 'throw',

  i18n: {
    defaultLocale: 'en',
    locales: ['en'],
  },

  presets: [
    [
      'classic',
      /** @type {import('@docusaurus/preset-classic').Options} */
      ({
        docs: {
          sidebarPath: './sidebars.js',
          routeBasePath: 'docs',
        },
        blog: false,
        theme: {
          customCss: './src/css/custom.css',
        },
      }),
    ],
  ],

  themeConfig:
    /** @type {import('@docusaurus/preset-classic').ThemeConfig} */
    ({
      colorMode: {
        defaultMode: 'light',
        respectPrefersColorScheme: true,
      },
      navbar: {
        title: 'DOCD',
        logo: {
          alt: 'DOCD',
          src: 'img/docd-icon.png',
        },
        items: [
          {type: 'docSidebar', sidebarId: 'docsSidebar', position: 'right', label: 'Docs'},
          {to: '/docs/file-format', label: 'File format', position: 'right'},
          {href: repo, label: 'GitHub', position: 'right'},
          {
            to: '/docs/getting-started',
            label: 'Download',
            position: 'right',
            className: 'navbar-download',
          },
        ],
      },
      footer: {
        style: 'light',
        links: [
          {
            title: 'Documentation',
            items: [
              {label: 'Overview', to: '/docs/intro'},
              {label: 'Getting started', to: '/docs/getting-started'},
              {label: 'Writing documents', to: '/docs/writing-documents'},
              {label: 'PDF and printing', to: '/docs/pdf'},
              {label: 'The agent (Pi)', to: '/docs/pi'},
            ],
          },
          {
            title: 'For developers',
            items: [
              {label: 'File format', to: '/docs/file-format'},
              {label: 'Building from source', href: `${repo}/blob/main/docs/development.md`},
            ],
          },
          {
            title: 'Project',
            items: [
              {label: 'GitHub', href: repo},
              {label: 'Releases', href: `${repo}/releases`},
              {label: 'Issues', href: `${repo}/issues`},
            ],
          },
        ],
        copyright: `DOCD is free software under GPL-3.0-or-later.`,
      },
      prism: {
        theme: prismThemes.github,
        darkTheme: prismThemes.nightOwl,
      },
    }),
};

export default config;
