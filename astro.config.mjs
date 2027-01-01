import { defineConfig } from 'astro/config';
import { unified } from '@astrojs/markdown-remark';
import starlight from '@astrojs/starlight';
import { handbookMarkdown } from './src/handbook-markdown.mjs';
import { sections } from './src/navigation.mjs';

const base = '/production-handbook';

export default defineConfig({
  site: 'https://slymanmrcan.github.io',
  base,
  // Mermaid ships its optional parser as a single pre-bundled, lazy-loaded module (~660 kB).
  vite: { build: { chunkSizeWarningLimit: 675 } },
  trailingSlash: 'always',
  prerenderConflictBehavior: 'error',
  markdown: {
    processor: unified({ remarkPlugins: [[handbookMarkdown, { base }]] }),
  },
  integrations: [
    starlight({
      title: 'Sunucu Rehberi',
      favicon: '/assets/favicon.svg',
      logo: { src: './public/assets/logo.svg', alt: '' },
      locales: { root: { lang: 'tr', label: 'Türkçe' } },
      markdown: { processedDirs: ['./docs'] },
      // Shiki 4.8 leaves this Elixir injection grammar out of its bundle. Recheck when updating Starlight.
      expressiveCode: { shiki: { langAlias: { 'elixir-heex': 'heex' } } },
      sidebar: sections.map(({ label, items }) => ({ label, items })),
      routeMiddleware: './src/route-data.ts',
      customCss: ['./src/handbook.css'],
      components: {
        Header: './src/components/Header.astro',
        PageSidebar: './src/components/PageSidebar.astro',
        MarkdownContent: './src/components/MarkdownContent.astro',
        PageTitle: './src/components/PageTitle.astro',
        Sidebar: './src/components/Sidebar.astro',
      },
    }),
  ],
});
