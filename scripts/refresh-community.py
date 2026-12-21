#!/usr/bin/env python3
"""Fetch official city calendars. Publish only strictly allowlisted routine listings."""
import json, re, sys, urllib.request
from datetime import date, datetime, timedelta, timezone
from html import unescape
from html.parser import HTMLParser
from pathlib import Path
from zoneinfo import ZoneInfo

ZONE = ZoneInfo("America/Los_Angeles")
BASE = "https://www.westcovina.gov"
FEEDS = {
    "events": BASE + "/common/modules/iCalendar/iCalendar.aspx?catID=24&feed=calendar",
    "meetings": BASE + "/common/modules/iCalendar/iCalendar.aspx?catID=14&feed=calendar",
}
OUT = Path(__file__).resolve().parents[1] / "src/data/community-daily.json"
ALLOW = re.compile(r"^(?:Paper Shredding Event|(?:\d{1,2}(?:st|nd|rd|th) Annual )?Dr\. Martin Luther King Jr\. Tribute|Coffee with a Cop(?:: Holiday Edition and a District [1-5] Community Q&A!)?|District [1-5] (?:Community Meeting|Coffee with a Cop|Community Q&A)|Community Clean[- ]?up(?: Event)?|Park Clean[- ]?up(?: Event)?|Food Drive|Blood Drive|(?:Summer )?Concert(?:s)? in the Park|(?:Community )?Movie Night|(?:Community )?Resource Fair|Holiday Tree Lighting|Tree Lighting Ceremony)$", re.I)
CANCEL = re.compile(r"\b(cancelled|canceled|postponed|rescheduled|tentative)\b", re.I)

class Plain(HTMLParser):
    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.parts = []
    def handle_data(self, data):
        self.parts.append(data)

def clean(raw):
    raw = re.sub(r"\\([nN,;\\])", lambda m: " " if m[1] in "nN" else m[1], raw)
    p = Plain()
    p.feed(raw)
    p.close()
    return " ".join(unescape(" ".join(p.parts)).split())

def fetch(url, accept="text/calendar"):
    req = urllib.request.Request(url, headers={"User-Agent": "StayJustIn community calendar refresh (https://www.stayjustin.com/contact/)", "Accept": accept})
    with urllib.request.urlopen(req, timeout=30) as response:
        if response.geturl().split("?")[0] != url.split("?")[0]:
            raise ValueError("unexpected redirect")
        data = response.read(2_000_001)
    if len(data) > 2_000_000:
        raise ValueError("feed too large")
    return data.decode("utf-8-sig")

def parse_dt(key, value):
    if value.endswith("Z"):
        return datetime.strptime(value, "%Y%m%dT%H%M%SZ").replace(tzinfo=timezone.utc).astimezone(ZONE)
    if "TZID=America/Los_Angeles" in key:
        return datetime.strptime(value, "%Y%m%dT%H%M%S").replace(tzinfo=ZONE)
    raise ValueError("unsupported timezone or all-day event")

def read_calendar(raw, now):
    raw = re.sub(r"\r?\n[ \t]", "", raw)
    lines = raw.splitlines()
    if not lines or lines[0] != "BEGIN:VCALENDAR" or lines[-1] != "END:VCALENDAR":
        raise ValueError("not a complete calendar")
    if lines.count("BEGIN:VEVENT") != lines.count("END:VEVENT"):
        raise ValueError("incomplete event")
    records, blocked = {}, set()
    event = None
    for line in lines:
        if line == "BEGIN:VEVENT":
            event = {}
        elif line == "END:VEVENT":
            if event is None:
                raise ValueError("invalid calendar event")
            uid = event.get("UID", ("", ""))[1]
            title = clean(event.get("SUMMARY", ("", ""))[1])
            if not re.fullmatch(r"\d+", uid):
                event = None
                continue
            status = event.get("STATUS", ("", ""))[1].upper()
            if status in ("CANCELLED", "TENTATIVE") or CANCEL.search(title):
                blocked.add(uid)
                event = None
                continue
            # Reject description text and recurring/overridden events; no interpretation.
            if not ALLOW.fullmatch(title) or status not in ("", "CONFIRMED") or any(x in event for x in ("RRULE", "RECURRENCE-ID", "EXDATE", "RDATE")):
                blocked.add(uid)
                event = None
                continue
            url = event.get("DESCRIPTION", ("", ""))[1].strip()
            if not re.fullmatch(r"https://www\.westcovina\.gov/calendar\.aspx\?EID=" + uid, url, re.I):
                blocked.add(uid)
                event = None
                continue
            try:
                start = parse_dt(*event["DTSTART"])
                end = parse_dt(*event["DTEND"])
                if end <= start or end - start > timedelta(days=1):
                    raise ValueError("invalid duration")
            except (KeyError, ValueError):
                blocked.add(uid)
                event = None
                continue
            if end > now and start < now + timedelta(days=90):
                location = clean(event.get("LOCATION", ("", ""))[1]).replace(" > ", " · ")
                if not location or len(location) > 300 or re.search(r"https?://|@|<|>", location):
                    location = "See official listing"
                item = dict(id=uid, title=title, start=start.isoformat(), end=end.isoformat(), location=location, url=url)
                if uid in records and records[uid] != item:
                    blocked.add(uid)
                records[uid] = item
            event = None
        elif event is not None and ":" in line:
            key, value = line.split(":", 1)
            event[key.split(";", 1)[0]] = (key, value)
    return records, blocked

def refresh(now=None, fetcher=fetch):
    now = now or datetime.now(timezone.utc)
    checked = now.isoformat()
    sources, by_id, blocked = {}, {}, set()
    for name, url in FEEDS.items():
        try:
            records, excluded = read_calendar(fetcher(url), now)
            blocked.update(excluded)
            for uid, item in records.items():
                if uid in by_id and by_id[uid] != item:
                    blocked.add(uid)
                by_id[uid] = item
            sources[name] = {"url": url, "status": "ok"}
        except Exception as exc:
            print(f"{name}: {type(exc).__name__}", file=sys.stderr)
            sources[name] = {"url": url, "status": "error"}
    success = all(s["status"] == "ok" for s in sources.values())
    # Fail closed: don't publish from a partial or failed refresh.
    events = sorted((v for k,v in by_id.items() if k not in blocked), key=lambda v:v["start"]) if success else []
    return {"schemaVersion": 1, "checkedAt": checked, "status": "ok" if success else "error", "sources": sources, "events": events}

ATHENS = "https://athensservices.com/residential-services/west-covina/"
HOLIDAY_POLICY = "Holidays create a one-day delay in collection service. Athens Services observes the following holidays: New Year’s Day Memorial Day Independence Day Labor Day Thanksgiving Christmas Day If a holiday falls on a Saturday or Sunday, waste collection services will not be delayed."

def holiday_dates(year):
    may = date(year,5,31)
    sept = date(year,9,1)
    nov = date(year,11,1)
    return [
        ("New Year's Day", date(year,1,1)),
        ("Memorial Day", may-timedelta(days=may.weekday())),
        ("Independence Day", date(year,7,4)),
        ("Labor Day", sept+timedelta(days=(-sept.weekday())%7)),
        ("Thanksgiving", nov+timedelta(days=(3-nov.weekday())%7+21)),
        ("Christmas Day", date(year,12,25)),
    ]

def trash_notice(raw, now):
    # A narrow, exact-policy match; if the provider changes its wording or list,
    # withhold the derived reminder until reviewed. Never infer street-specific service.
    if HOLIDAY_POLICY not in clean(raw):
        raise ValueError("Athens holiday policy changed or unavailable")
    today = now.astimezone(ZONE).date()
    result = []
    for year in (today.year-1,today.year,today.year+1):
        for name, holiday in holiday_dates(year):
            # Show from seven days before through the Sunday following the holiday.
            until = holiday + timedelta(days=6-holiday.weekday()+1)
            if holiday-timedelta(days=7) <= today < until:
                result.append({"name":name,"date":holiday.isoformat(),"weekdayDelay":holiday.weekday()<5,"expires":datetime.combine(until,datetime.min.time(),tzinfo=ZONE).isoformat()})
    return result

def refresh_trash(now, fetcher=lambda url: fetch(url, "text/html")):
    try:
        return {"status":"ok","checkedAt":now.isoformat(),"url":ATHENS,"notices":trash_notice(fetcher(ATHENS),now)}
    except Exception as exc:
        print(f"Athens holiday policy: {type(exc).__name__}",file=sys.stderr)
        return {"status":"error","checkedAt":now.isoformat(),"url":ATHENS,"notices":[]}

if __name__ == "__main__":
    now = datetime.now(timezone.utc)
    result = refresh(now)
    result["trash"] = refresh_trash(now)
    OUT.parent.mkdir(parents=True, exist_ok=True)
    OUT.write_text(json.dumps(result, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    print(f"Calendar check: {result['status']}; {len(result['events'])} allowlisted listings")
