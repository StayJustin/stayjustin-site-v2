import fs from "node:fs";
import path from "node:path";
import {
  SITE_URL, canonicalForPath, includeInSitemap, isNoindexPath, isPrivatePath,
  noindexRoutes, redirectRoutes,
} from "./seo-policy.mjs";

const dist = path.resolve(process.argv[2] ?? "dist");
const errors = [];
const fail = (message) => errors.push(message);
const publicPages = new Set();
const allRoutes = new Set();
const sitemapUrls = new Set();
let htmlCount = 0;

function read(relative) {
  const file = path.join(dist, relative);
  if (!fs.existsSync(file) || !fs.statSync(file).isFile()) {
    fail("Missing output file: " + relative);
    return "";
  }
  return fs.readFileSync(file, "utf8");
}

function walk(dir) {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const file = path.join(dir, entry.name);
    return entry.isDirectory() ? walk(file) : [file];
  });
}

function decode(value) {
  return value.replace(/&(?:amp|quot|apos|lt|gt|#39);/g, (entity) =>
    ({ "&amp;": "&", "&quot;": '"', "&apos;": "'", "&lt;": "<", "&gt;": ">", "&#39;": "'" })[entity]
  );
}

function attrs(tag) {
  const result = {};
  for (const match of tag.matchAll(/([a-zA-Z_:][\w:.-]*)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/g)) {
    result[match[1].toLowerCase()] = decode(match[2] ?? match[3] ?? match[4]);
  }
  return result;
}

function tags(head, name) {
  return [...head.matchAll(new RegExp("<" + name + "\\b[^>]*>", "gi"))].map((match) => attrs(match[0]));
}

function getLocs(xml) {
  return [...xml.matchAll(/<(?:\w+:)?loc>\s*([^<]+?)\s*<\/(?:\w+:)?loc>/g)].map((m) => decode(m[1].trim()));
}

const robots = read("robots.txt");
const sitemapIndexUrl = SITE_URL + "/sitemap-index.xml";
const declarations = [...robots.matchAll(/^\s*Sitemap:\s*(\S+)\s*$/gim)].map((m) => m[1]);
if (declarations.length !== 1 || declarations[0] !== sitemapIndexUrl) {
  fail("robots.txt must declare exactly " + sitemapIndexUrl);
}
if (/^\s*Disallow:\s*\/\s*(?:#.*)?$/im.test(robots)) fail("robots.txt blocks the entire site.");

const index = read("sitemap-index.xml");
if (!/<sitemapindex\b/i.test(index)) fail("sitemap-index.xml must contain a sitemap index.");
const childMaps = getLocs(index);
if (!childMaps.length) fail("Sitemap index lists no child sitemaps.");
if (new Set(childMaps).size !== childMaps.length) fail("Sitemap index contains a duplicate child.");
for (const child of new Set(childMaps)) {
  if (!child.startsWith(SITE_URL + "/") || !/^sitemap-\d+\.xml$/.test(child.slice(SITE_URL.length + 1))) {
    fail("Unexpected child sitemap URL: " + child);
    continue;
  }
  const xml = read(child.slice(SITE_URL.length + 1));
  if (!/<urlset\b/i.test(xml)) fail("Child sitemap must contain a URL set: " + child);
  for (const url of getLocs(xml)) {
    if (sitemapUrls.has(url)) fail("Duplicate sitemap URL: " + url);
    sitemapUrls.add(url);
    try {
      const parsed = new URL(url);
      if (!includeInSitemap(url) || url !== canonicalForPath(parsed.pathname)) {
        fail("Excluded or noncanonical URL in sitemap: " + url);
      }
    } catch {
      fail("Invalid sitemap URL: " + url);
    }
  }
}

for (const file of walk(dist)) {
  const relative = path.relative(dist, file).split(path.sep).join("/");
  if (isPrivatePath("/" + relative)) fail("Reserved private path in public build: " + relative);
  if (!relative.endsWith(".html")) continue;

  // Google verification and a framework error page are not content URLs.
  if (relative === "googlef61280c40168ecf4.html" || relative === "404.html" || relative === "404/index.html") continue;
  let route;
  if (relative === "index.html") route = "/";
  else if (relative.endsWith("/index.html")) route = "/" + relative.slice(0, -"index.html".length);
  else {
    fail("Unexpected HTML output (expected directory index.html): " + relative);
    continue;
  }

  htmlCount++;
  if (allRoutes.has(route)) fail("Duplicate built route: " + route);
  allRoutes.add(route);
  const html = read(relative);
  // Astro static redirects have an implicit head before <body>.
  const head = html.match(/<head(?:\s[^>]*)?>([\s\S]*?)<\/head\s*>/i)?.[1] ??
    (redirectRoutes.has(route) ? html.split(/<body\b/i)[0] : "");
  if (!head) fail("Missing HTML head: " + route);
  const links = tags(head, "link");
  const meta = tags(head, "meta");
  const canonical = links.filter((link) => link.rel?.toLowerCase().split(/\s+/).includes("canonical"));
  const refresh = meta.filter((tag) => tag["http-equiv"]?.toLowerCase() === "refresh");

  if (redirectRoutes.has(route)) {
    const target = canonicalForPath(redirectRoutes.get(route));
    const actual = refresh[0]?.content?.match(/;\s*url\s*=\s*(.+)$/i)?.[1]?.trim().replace(/^['"]|['"]$/g, "");
    try {
      if (refresh.length !== 1 || !actual || new URL(actual, SITE_URL).href !== target) {
        fail("Redirect target mismatch: " + route + " (expected " + target + ")");
      }
      if (canonical.length > 1 || (canonical.length === 1 && (!canonical[0].href || new URL(canonical[0].href, SITE_URL).href !== target))) {
        fail("Redirect canonical does not match target: " + route);
      }
    } catch {
      fail("Invalid redirect target or canonical: " + route);
    }
    if (sitemapUrls.has(canonicalForPath(route))) fail("Redirect in sitemap: " + route);
    continue;
  }

  if (refresh.length) fail("Unregistered refresh/redirect: " + route);
  const expected = canonicalForPath(route);
  if (canonical.length !== 1 || canonical[0]?.href !== expected) {
    fail("Canonical mismatch for " + route + " (expected " + expected + "; found " + canonical.map((item) => item.href).join(", ") + ")");
  }
  if (!meta.some((item) => item.name?.toLowerCase() === "description" && item.content?.trim())) {
    fail("Missing meta description: " + route);
  }
  const noindex = meta.some((item) => ["robots", "googlebot"].includes(item.name?.toLowerCase()) && /(?:^|[\s,])(?:noindex|none)(?=$|[\s,])/i.test(item.content ?? ""));
  if (noindex !== isNoindexPath(route)) fail("Noindex policy mismatch: " + route);
  if (!noindex && includeInSitemap(expected)) publicPages.add(expected);
  if (noindex && sitemapUrls.has(expected)) fail("Noindex page in sitemap: " + route);
}

for (const route of [...noindexRoutes, ...redirectRoutes.keys()]) {
  if (!allRoutes.has(route)) fail("Policy route missing from build: " + route);
}
for (const [route, target] of redirectRoutes) {
  if (!publicPages.has(canonicalForPath(target))) fail("Redirect target is not an indexable page: " + route);
}
for (const url of sitemapUrls) if (!publicPages.has(url)) fail("Sitemap URL has no indexable HTML output: " + url);
for (const url of publicPages) if (!sitemapUrls.has(url)) fail("Indexable HTML page missing from sitemap: " + url);

if (errors.length) {
  console.error("SEO validation failed:\n" + errors.map((message) => "- " + message).join("\n"));
  process.exit(1);
}
console.log("SEO validation passed: " + htmlCount + " HTML routes, " + publicPages.size + " indexable pages, " +
  noindexRoutes.size + " noindex pages, " + redirectRoutes.size + " redirects, " + sitemapUrls.size + " sitemap URLs.");
