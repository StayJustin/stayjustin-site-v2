#!/usr/bin/env python3
"""Fetch bounded, official weather and City alerts. Never reuse stale data."""
import json
import sys
import time
import urllib.error
import urllib.request
from datetime import datetime, timezone, timedelta
from pathlib import Path
from urllib.parse import urlparse, urljoin
from xml.etree import ElementTree as ET
from html import unescape
import re

ROOT = Path(__file__).resolve().parents[1]
OUTPUT = ROOT / "src/data/daily-brief.json"
POINT = "34.0686,-117.9390"
NWS = "https://api.weather.gov"
FORECAST_LINK = f"https://forecast.weather.gov/MapClick.php?lat=34.0686&lon=-117.9390"
WEATHER_ALERTS = f"{NWS}/alerts/active?point={POINT}"
CITY_FEED = "https://www.westcovina.gov/RSSFeed.aspx?ModID=63&CID=All-0"
CITY_LINK = "https://www.westcovina.gov/AlertCenter.aspx"
HOSTS = {"api.weather.gov", "www.westcovina.gov", "westcovina.gov"}
UA = "StayJustIn Daily Brief (https://www.stayjustin.com/contact/)"

def safe_url(url, hosts=HOSTS):
    p = urlparse(url)
    if p.scheme != "https" or p.hostname not in hosts or p.username or p.password or p.port not in (None, 443):
        raise ValueError("Unexpected source URL")
    return url

def fetch(url):
    safe_url(url)
    req = urllib.request.Request(url, headers={"User-Agent": UA, "Accept": "application/geo+json, application/json, application/rss+xml, application/xml"})
    for attempt in range(3):
        try:
            with urllib.request.urlopen(req, timeout=15) as r:
                safe_url(r.geturl())
                raw = r.read(2_000_001)
            break
        except urllib.error.HTTPError as exc:
            if exc.code not in (408, 429, 500, 502, 503, 504) or attempt == 2:
                raise
        except (urllib.error.URLError, TimeoutError, ConnectionError):
            if attempt == 2:
                raise
        time.sleep(2 ** (attempt + 1))
    if len(raw) > 2_000_000:
        raise ValueError("Source exceeded size limit")
    return raw

def plain(value, limit=300):
    if not isinstance(value, str):
        raise ValueError("Expected source text")
    text = " ".join(unescape(re.sub(r"<[^>]*>", " ", value)).split())
    if not text or len(text) > limit:
        raise ValueError("Invalid source text")
    return text

def timestamp(s):
    d = datetime.fromisoformat(s.replace("Z", "+00:00"))
    if d.tzinfo is None: raise ValueError("Missing timezone")
    return d

def forecast(fetcher, now):
    point = json.loads(fetcher(f"{NWS}/points/{POINT}"))
    url = safe_url(point["properties"]["forecast"], {"api.weather.gov"})
    periods = json.loads(fetcher(url))["properties"]["periods"]
    rows = []
    for item in periods:
        start, end = timestamp(item["startTime"]), timestamp(item["endTime"])
        if end <= now or start > now + timedelta(hours=36): continue
        temp = item["temperature"]
        if type(temp) is not int or item["temperatureUnit"] != "F" or not -100 <= temp <= 150:
            raise ValueError("Invalid forecast temperature")
        rows.append({"name": plain(item["name"], 80), "temperature": temp, "summary": plain(item["shortForecast"], 160),
                     "start": start.isoformat(), "end": end.isoformat()})
    if not rows: raise ValueError("No current forecast")
    return rows[:4]

def weather_alerts(fetcher, now):
    data = json.loads(fetcher(WEATHER_ALERTS))
    if data.get("type") != "FeatureCollection" or not isinstance(data.get("features"), list):
        raise ValueError("Invalid NWS alert feed")
    result = []
    for feature in data["features"]:
        p = feature["properties"]
        if p["status"] != "Actual" or p["messageType"] not in ("Alert", "Update"): continue
        expires = timestamp(p["expires"])
        if expires <= now: continue
        result.append({"title": plain(p["event"], 150), "expires": expires.isoformat()})
    return result[:10]

def city_alerts(fetcher, now):
    raw = fetcher(CITY_FEED)
    if b"<!DOCTYPE" in raw.upper() or b"<!ENTITY" in raw.upper():
        raise ValueError("Unexpected RSS declaration")
    root = ET.fromstring(raw)
    channel = root.find("channel")
    if root.tag != "rss" or channel is None or "Alert Center" not in (channel.findtext("title") or ""):
        raise ValueError("Unexpected City feed")
    safe_url(channel.findtext("link") or "", {"www.westcovina.gov", "westcovina.gov"})
    result = []
    for item in channel.findall("item"):
        link = safe_url(urljoin(CITY_LINK, item.findtext("link") or ""), {"www.westcovina.gov", "westcovina.gov"})
        result.append({"title": plain(item.findtext("title") or ""), "url": link})
    return result[:8]

def refresh(now=None, fetcher=fetch):
    now = now or datetime.now(timezone.utc)
    result = {"schemaVersion": 1, "checkedAt": now.isoformat()}
    for key, source, function in [("weather", FORECAST_LINK, forecast),
                                  ("weatherAlerts", FORECAST_LINK, weather_alerts),
                                  ("cityAlerts", CITY_LINK, city_alerts)]:
        try:
            result[key] = {"status": "ok", "checkedAt": now.isoformat(), "url": source, "items": function(fetcher, now)}
        except Exception as exc:
            print(f"{key}: {type(exc).__name__}: {exc}", file=sys.stderr)
            result[key] = {"status": "error", "checkedAt": now.isoformat(), "url": source, "items": []}
    return result

if __name__ == "__main__":
    data = refresh()
    OUTPUT.write_text(json.dumps(data, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    print({k: data[k]["status"] for k in ("weather", "weatherAlerts", "cityAlerts")})
