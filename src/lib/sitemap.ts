// What the sitemap says about each page beyond its URL.

// A finished season's pages, under /<id>/, and the pages that only change with the code.
const FIXED = /^\/(\d{4}-\d{2}|about|seasons)\//;

/**
 * When a page last changed, for the sitemap's lastmod. Every page of the season in progress is rebuilt from
 * the day's scores, so it changed at this build. A finished season's pages do not change between builds, and
 * a date Google finds untrue it stops reading (https://developers.google.com/search/docs/crawling-indexing/sitemaps/build-sitemap),
 * so those carry none.
 */
export const lastmod = (pathname: string, builtAt: Date): string | undefined =>
  FIXED.test(pathname) ? undefined : builtAt.toISOString();

// Finished seasons' individual box-score game pages (13,000+ URLs) stay live and reachable from team
// histories, but leaving them out of the XML sitemap stops alphabetical sitemap crawls from exhausting
// crawl budget on 2015-16 games before reaching current-season predictions, players, teams, and tools.
const PAST_GAME = /^\/\d{4}-\d{2}\/games\/.+/;

/**
 * Whether the sitemap lists a page, read from the page's own head so the two never disagree: not a finished
 * season's individual game page, not one that asks to be left out with a robots noindex, and not one whose
 * canonical link names another page
 * (https://developers.google.com/search/docs/crawling-indexing/sitemaps/build-sitemap: list the URLs you want
 * in search results).
 */
export function listed(url: string, html: string): boolean {
  if (PAST_GAME.test(new URL(url).pathname)) return false;
  if (/<meta name="robots" content="[^"]*noindex/.test(html)) return false;
  const canonical = /<link rel="canonical" href="([^"]*)"/.exec(html)?.[1];
  return canonical === undefined || canonical === url;
}
