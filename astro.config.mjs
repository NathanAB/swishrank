// @ts-check
import { closeSync, existsSync, openSync, readSync } from 'node:fs';
import { availableParallelism } from 'node:os';
import { fileURLToPath } from 'node:url';
import sitemap from '@astrojs/sitemap';
import { defineConfig, fontProviders } from 'astro/config';
import { finishBuildPageCache, finishedTeamUrls, initBuildPageCache } from './src/lib/page-cache.ts';
import { lastmod, listed } from './src/lib/sitemap.ts';

const spaceGrotesk = {
  provider: fontProviders.google(),
  name: 'Space Grotesk',
  weights: /** @type {[number, ...number[]]} */ ([500, 600, 700]),
};

const ibmPlexSans = {
  provider: fontProviders.google(),
  name: 'IBM Plex Sans',
  weights: /** @type {[number, ...number[]]} */ ([400, 500, 600, 700]),
};

const ibmPlexMono = {
  provider: fontProviders.google(),
  name: 'IBM Plex Mono',
  weights: /** @type {[number, ...number[]]} */ ([400, 500]),
};

// The pages that only redirect an old URL to its new page, in every season that had them: graph.astro,
// fixtures.astro, results/ and teams/index.astro under src/pages/[...season]/.
const MOVED = /\/(graph|fixtures|results(\/[^/]+)?|teams)\/$/;

const BUILT_AT = new Date();

// The start of a built page, which holds its robots and canonical tags; the sitemap is written after the pages.
// Astro's default outDir.
const OUT = new URL('./dist', import.meta.url);
/** @param {string} pathname */
function head(pathname) {
  const file = new URL(`${OUT.href}${pathname}index.html`);
  if (!existsSync(file)) return '';
  const fd = openSync(file, 'r');
  const buffer = Buffer.alloc(8192);
  const read = readSync(fd, buffer, 0, buffer.length, 0);
  closeSync(fd);
  return buffer.toString('utf8', 0, read);
}

// https://astro.build/config
export default defineConfig({
  site: 'https://swishrank.com',
  // Stylesheets as files the pages share and the browser caches, rather than a copy inside each of some fifteen
  // thousand pages (https://docs.astro.build/en/reference/configuration-reference/#buildinlinestylesheets).
  build: {
    inlineStylesheets: 'never',
    concurrency: Math.max(4, availableParallelism()),
  },
  // Astro downloads the faces at build time and serves them from the site, with metric-matched fallbacks.
  fonts: [
    { ...spaceGrotesk, cssVariable: '--font-space-grotesk' },
    { ...ibmPlexSans, cssVariable: '--font-ibm-plex-sans' },
    { ...ibmPlexMono, cssVariable: '--font-ibm-plex-mono' },
    // The share images' copy, as woff because Satori cannot read woff2. No page loads these entries.
    { ...spaceGrotesk, cssVariable: '--font-space-grotesk-share', styles: ['normal'], formats: ['woff'] },
    { ...ibmPlexSans, cssVariable: '--font-ibm-plex-sans-share', styles: ['normal'], formats: ['woff'] },
  ],
  // The integration already leaves out the 404 page.
  integrations: [
    {
      name: 'swishrank-finished-page-cache',
      hooks: {
        'astro:build:start': () => {
          initBuildPageCache(fileURLToPath(OUT));
        },
        'astro:build:done': async ({ logger }) => {
          const res = await finishBuildPageCache();
          if (res.mode !== 'skip') {
            logger.info(`${res.mode === 'restore' ? 'Restored' : 'Cached'} ${res.count} finished-season pages in ${(res.ms / 1000).toFixed(2)}s`);
          }
        },
      },
    },
    sitemap({
      customPages: finishedTeamUrls('https://swishrank.com'),
      filter: (page) => !MOVED.test(new URL(page).pathname) && listed(page, head(new URL(page).pathname)),
      serialize: (item) => ({ ...item, lastmod: lastmod(new URL(item.url).pathname, BUILT_AT) }),
    }),
  ],
});
