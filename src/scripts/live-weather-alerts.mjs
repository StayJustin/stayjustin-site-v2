// Public NWS point data; no API key or visitor location is needed.
export const ALERTS_URL = "https://api.weather.gov/alerts/active?point=34.0686,-117.9390";
export const LIVE_REFRESH_MS = 5 * 60_000;
export const LIVE_MAX_AGE_MS = 15 * 60_000;
export const SNAPSHOT_MAX_AGE_MS = 30 * 60_000;

export function parseActiveAlerts(data, now = Date.now()) {
  if (data?.type !== "FeatureCollection" || !Array.isArray(data.features) || data.features.length > 100) {
    throw new Error("Invalid NWS alert feed");
  }
  const result = [];
  for (const feature of data.features) {
    const p = feature?.properties;
    if (!p || typeof p.status !== "string" || typeof p.messageType !== "string") {
      throw new Error("Invalid NWS alert status");
    }
    if (p.status !== "Actual" || !["Alert", "Update"].includes(p.messageType)) continue;
    const title = typeof p.event === "string" ? p.event.trim() : "";
    if (!title || title.length > 150 || !/T.*(?:Z|[+-]\d{2}:\d{2})$/.test(p.expires ?? "")) {
      throw new Error("Invalid NWS alert details");
    }
    const expires = Date.parse(p.expires);
    if (!Number.isFinite(expires)) throw new Error("Invalid NWS alert expiration");
    if (expires <= now) continue;
    const existing = result.find(a => a.title === title && a.expires === p.expires);
    if (!existing) result.push({ title, expires: p.expires });
  }
  return result;
}

export async function fetchActiveAlerts(fetcher = globalThis.fetch, now = Date.now, signal) {
  const response = await fetcher(ALERTS_URL, {
    headers: { Accept: "application/geo+json" },
    cache: "no-store",
    credentials: "omit",
    redirect: "error",
    signal,
  });
  if (!response.ok) throw new Error("NWS request failed");
  const data = await response.json();
  const checkedAt = now();
  return { checkedAt, alerts: parseActiveAlerts(data, checkedAt) };
}
