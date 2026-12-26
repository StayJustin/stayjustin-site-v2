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
