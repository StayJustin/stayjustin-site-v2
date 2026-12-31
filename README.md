# StayJustin — West Covina News Site

Local news and updates for West Covina, focused on city hall, development, traffic, and events.

## Tech Stack
- Astro
- Tailwind CSS
- Vercel (deployment)

## Project Structure

## Technical SEO and publishing safety

- The canonical host is `https://www.stayjustin.com`; normal HTML page URLs use a trailing slash. `MainLayout` automatically generates a page-specific canonical when none is supplied.
- `public/robots.txt` points to `/sitemap-index.xml`. The sitemap integration uses the shared policy in `scripts/seo-policy.mjs` to omit redirect sources, placeholders, and reserved private paths.
- To temporarily keep a public page out of search, register its URL in `noindexRoutes` (or pass `noindex={true}` and register it). Do not block these public pages in robots.txt: crawlers need to see the noindex tag. Remove the exclusion when the content is ready.
- `npm run build` validates the generated HTML, sitemap, robots file, and reserved output paths. `npm run test:seo` exercises the validator without a production build.
- Confidential research tools, unpublished drafts, and private records must never be committed to this public repository or included in a public static build. Keep them in an authenticated service with server-side authorization; a robots directive, obscure URL, or sitemap exclusion is not access control. The SEO check rejects output containing reserved path segments such as `desk`, `research-desk`, `admin`, `drafts`, `private`, and `internal`; it cannot identify sensitive content stored under an ordinary public name. Public accountability reporting remains indexable.
- After approval and production deployment, confirm HTTP 200 for the canonical host's `/robots.txt` and `/sitemap-index.xml`, confirm the apex redirects to the canonical host, and submit `sitemap-index.xml` in the verified Google Search Console property. Do not submit the preview URL.

## Daily Brief automation

The proposed Daily Brief lives at `/daily-brief/` and is featured on the homepage. It uses a separate snapshot, `src/data/daily-brief.json` (public endpoint `/data/daily-brief.json`), so changes to weather or City Alert Center feeds do not alter the existing community-calendar pipeline.

- National Weather Service point forecast and point-filtered active alerts, using the existing West Covina forecast coordinates.
- City Alert Center RSS feed listed at https://www.westcovina.gov/Rss.aspx.
- Each source is checked independently and failed source data is withheld. The page hides stale source results at 24 hours and expired forecast/alert periods; JavaScript enforces this on already-built pages as time advances.
- The weekday editorial focus links to existing reporting and is identified as a recommendation, not a newly reported article.
- The existing City calendar and Athens holiday notices remain on their original workflow. Street sweeping, air quality, and road closures remain official/manual links, not automated live feeds.

`daily-brief.yml` runs at 06:17, 14:17, and 22:17 UTC daily after merge. It validates and builds before pushing the new snapshot to main, then flags unavailable sources. A push-triggered run on merge is not evidence of a reliable scheduled run; review GitHub Actions and compare the live JSON to the latest automatic commit before treating this as production-verified.

Local verification:

```sh
python scripts/test-daily-brief.py
python scripts/refresh-daily-brief.py    # live read; writes local snapshot only
npm run check:links
npm run test:seo
npm run build
```

No automatic Facebook, Nextdoor, Substack or email posting is configured. Social copy is for editorial approval.

## Branded sharing previews

Every production Astro build generates a unique 1200×630 JPEG social card for published editorial articles and `/daily-brief/`, using the visible headline, the site's white-and-gold StayJustIn wordmark, navy background, and a photograph. The generated HTML includes Open Graph and Twitter large-card metadata with the same canonical, absolute image URL, image dimensions, and descriptive alt text. Content-hashed image filenames change when the rendered card changes, without touching the article's reporting dates. Crawlers may still cache older metadata until they revisit a shared URL.

- An article can select its own cleared photograph by passing `socialImage` to `MainLayout` with a site-local raster image under `/images/` or `/home/`; otherwise the first usable local article image is selected. Store cleared original photography in the repo rather than fetching remote URLs at every build.
- Where an article lacks an appropriate photograph, the card uses a clearly labeled West Covina file/context photo appropriate to its section. The Moreno Valley fire story is deliberately headline-only because the repository has no verified photo of that incident. Add a cleared incident photo when available; the generator prefers an explicit local `socialImage`.
- No private, noindex, redirect or non-editorial page is treated as a news article. New stories in existing editorial sections are covered automatically; a new section can use semantic article markup containing an H1.
- `npm run test:seo` checks the sharing-card generator and `npm run build` generates the live files. To inspect cards locally, use `npm run preview` after building and open the JPEG URL from the page's `og:image` metadata (substitute the local host for the canonical domain).
