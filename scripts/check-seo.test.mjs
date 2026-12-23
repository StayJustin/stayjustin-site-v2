import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { SITE_URL, canonicalForPath, includeInSitemap, noindexRoutes, redirectRoutes } from "./seo-policy.mjs";

const checker = fileURLToPath(new URL("./check-seo.mjs", import.meta.url));

function fixture(t) {
  const dist = fs.mkdtempSync(path.join(os.tmpdir(), "stayjustin-seo-"));
  t.after(() => fs.rmSync(dist, { recursive: true, force: true }));
  function write(file, content) {
    const target = path.join(dist, file);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, content);
  }
  function page(route, { canonical = canonicalForPath(route), noindex = false } = {}) {
    write(route.slice(1) + "index.html",
      '<html><head><title>Example</title><meta name="description" content="Description"><link rel="canonical" href="' + canonical + '">' +
      (noindex ? '<meta name="robots" content="noindex, follow">' : "") + "</head></html>");
  }
  const live = new Set(["/", "/events/", ...redirectRoutes.values()]);
  function sitemap(routes = live) {
    write("sitemap-0.xml", "<urlset>" + [...routes].map((route) => "<url><loc>" + canonicalForPath(route) + "</loc></url>").join("") + "</urlset>");
  }
  write("robots.txt", "User-agent: *\nAllow: /\nSitemap: " + SITE_URL + "/sitemap-index.xml\n");
  write("sitemap-index.xml", "<sitemapindex><sitemap><loc>" + SITE_URL + "/sitemap-0.xml</loc></sitemap></sitemapindex>");
  sitemap();
  for (const route of live) page(route);
  for (const route of noindexRoutes) page(route, { noindex: true });
  for (const [route, target] of redirectRoutes) {
    write(route.slice(1) + "index.html", '<!doctype html><title>Redirect</title><meta http-equiv="refresh" content="0;url=' + SITE_URL + target + '"><meta name="robots" content="noindex"><link rel="canonical" href="' + SITE_URL + target + '"><body>Redirect</body>');
  }
  return { write, page, sitemap, live, run: () => spawnSync(process.execPath, [checker, dist], { encoding: "utf8" }) };
}

test("canonical and sitemap policy use the www host, consistent slashes and excluded paths", () => {
  assert.equal(canonicalForPath("/events"), SITE_URL + "/events/");
  assert.equal(canonicalForPath("/"), SITE_URL + "/");
  assert.equal(includeInSitemap(SITE_URL + "/events/"), true);
  assert.equal(includeInSitemap("https://stayjustin.com/events/"), false);
  for (const route of [...noindexRoutes, ...redirectRoutes.keys(), "/private/", "/desk/", "/sources/admin/"]) {
    assert.equal(includeInSitemap(SITE_URL + route), false, route);
  }
});

test("valid generated site passes", (t) => {
  const result = fixture(t).run();
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /SEO validation passed/);
});

test("homepage canonical copied to an article fails", (t) => {
  const site = fixture(t);
  site.page("/events/", { canonical: SITE_URL + "/" });
  const result = site.run();
  assert.equal(result.status, 1);
  assert.match(result.stderr, /Canonical mismatch for \/events\//);
});

test("excluded pages, duplicates and missing canonical pages in sitemap fail", (t) => {
  const site = fixture(t);
  site.sitemap([...site.live].filter((route) => route !== "/events/").concat("/content/", "/", [...redirectRoutes.keys()][0]));
  const result = site.run();
  assert.equal(result.status, 1);
  assert.match(result.stderr, /Excluded or noncanonical URL/);
  assert.match(result.stderr, /Duplicate sitemap URL/);
  assert.match(result.stderr, /Indexable HTML page missing from sitemap/);
});

test("omitted noindex tag fails", (t) => {
  const site = fixture(t);
  site.page("/content/");
  const result = site.run();
  assert.equal(result.status, 1);
  assert.match(result.stderr, /Noindex policy mismatch/);
});

test("private output and missing robots declaration fail", (t) => {
  const site = fixture(t);
  site.write("research-desk/records.json", "{}");
  site.write("robots.txt", "User-agent: *\nAllow: /\n");
  const result = site.run();
  assert.equal(result.status, 1);
  assert.match(result.stderr, /Reserved private path/);
  assert.match(result.stderr, /robots.txt must declare exactly/);
});

test("incorrect destination of registered redirect fails", (t) => {
  const site = fixture(t);
  const [route] = redirectRoutes.keys();
  site.write(route.slice(1) + "index.html", '<html><head><meta http-equiv="refresh" content="0;url=/"></head></html>');
  const result = site.run();
  assert.equal(result.status, 1);
  assert.match(result.stderr, /Redirect target mismatch/);
});
