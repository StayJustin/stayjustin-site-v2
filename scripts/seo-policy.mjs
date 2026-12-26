// Keep the static site's indexability policy in one place.
export const SITE_URL = "https://www.stayjustin.com";

export const redirectRoutes = new Map([
  ["/development/del-norte-housing-project-west-covina/", "/development/del-norte-project-west-covina/"],
  ["/development/west-covina-city-yard-brandywine-project/", "/development/west-covina-city-yard-brandywine/"],
  ["/city-hall/west-covina-gutierrez-censure/", "/city-hall/west-covina-code-of-conduct-censure-explained/"],
]);

// Public placeholders may remain accessible, but should not be indexed.
export const noindexRoutes = new Set([
  "/content/",
  "/new-businesses/",
  "/city-hall/west-covina-city-hall-timeline/",
  "/west-covina-news/west-covina-city-hall-timeline-simple/",
]);

const reservedSegments = new Set(["desk", "research-desk", "admin", "drafts", "private", "internal"]);

export function pagePath(pathname) {
  return pathname.replace(/\/+$/, "") + "/";
}

export function canonicalForPath(pathname) {
  return new URL(pagePath(pathname), SITE_URL).href;
}

// This is a build-safety rule, not authentication. Never store confidential
// data in a public repository or static output, regardless of its URL.
export function isPrivatePath(pathname) {
  return pathname.split("/").some((part) =>
    reservedSegments.has(part.toLowerCase().replace(/\.html$/, ""))
  );
}

export function isNoindexPath(pathname) {
  return noindexRoutes.has(pagePath(pathname));
}

export function includeInSitemap(url) {
  const parsed = new URL(url);
  const route = pagePath(parsed.pathname);
  return parsed.origin === SITE_URL &&
    !isPrivatePath(route) &&
    !isNoindexPath(route) &&
    !redirectRoutes.has(route) &&
    route !== "/404/";
}
