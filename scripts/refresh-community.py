#!/usr/bin/env python3
"""Fetch official city calendars. Publish only strictly allowlisted routine listings."""
import json, re, sys, time, urllib.request, urllib.error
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
    for attempt in range(3):
        try:
            with urllib.request.urlopen(req, timeout=15) as response:
                if response.geturl().split("?")[0] != url.split("?")[0]:
                    raise ValueError("unexpected redirect")
                data = response.read(2_000_001)
            break
        except urllib.error.HTTPError as exc:
            if exc.code not in (408, 429, 500, 502, 503, 504) or attempt == 2:
                raise
        except (urllib.error.URLError, TimeoutError, ConnectionError):
            if attempt == 2:
                raise
        time.sleep(2 ** (attempt + 1))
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
ATHENS_FAQ = "https://athensservices.com/faq/"
HOLIDAY_POLICY = "Holidays create a one-day delay in collection service. Athens Services observes the following holidays: New Year’s Day Memorial Day Independence Day Labor Day Thanksgiving Christmas Day If a holiday falls on a Saturday or Sunday, waste collection services will not be delayed."

# Athens moved its provider-wide policy to this FAQ in its 2026 redesign.
# The recycLA Memorial Day exception does not apply to West Covina.
FAQ_WEEKDAY_POLICY = "Athens Services is closed in observance of the following federal holidays: New Year’s Day, Memorial Day (customers in the City of Los Angeles recycLA program will not have a delay in service on Memorial Day), Independence Day (4th of July), Labor Day, Thanksgiving, and Christmas Day. If one of these holidays fall on Monday to Friday, collection services will be delayed one day for the remainder of the week."
FAQ_SUNDAY_POLICY = "If the holiday falls on a Sunday there will be no delay in service."

def policy_text(raw):
    # Exclude scripts/styles rather than accepting a policy hidden in old JS data.
    value = re.sub(r"<(script|style)\b[^>]*>.*?</\1\s*>", " ", raw, flags=re.I | re.S)
    return clean(value).replace("’", "'").replace("–", "-").replace("‑", "-")

def contains_policy(raw, policy):
    return policy_text(policy) in policy_text(raw)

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

def trash_notice(raw, now, source=ATHENS):
    # Never infer service for a holiday that the selected official policy does not cover.
    if source == ATHENS:
        if not contains_policy(raw, HOLIDAY_POLICY):
            raise ValueError("West Covina policy changed or unavailable")
        covered_days = range(7)
    elif source == ATHENS_FAQ:
        if not contains_policy(raw, FAQ_WEEKDAY_POLICY):
            raise ValueError("Athens FAQ weekday policy changed or unavailable")
        # The redesigned FAQ explicitly covers Monday-Friday and Sunday, but
        # does not expressly address Saturday. Withhold Saturday reminders.
        covered_days = range(5) if not contains_policy(raw, FAQ_SUNDAY_POLICY) else (0, 1, 2, 3, 4, 6)
    else:
        raise ValueError("Unrecognized policy source")
    today = now.astimezone(ZONE).date()
    result = []
    for year in (today.year-1,today.year,today.year+1):
        for name, holiday in holiday_dates(year):
            # Show from seven days before through the Sunday following the holiday.
            until = holiday + timedelta(days=6-holiday.weekday()+1)
            if holiday.weekday() in covered_days and holiday-timedelta(days=7) <= today < until:
                result.append({"name":name,"date":holiday.isoformat(),"weekdayDelay":holiday.weekday()<5,"expires":datetime.combine(until,datetime.min.time(),tzinfo=ZONE).isoformat()})
    return result

def refresh_trash(now, fetcher=lambda url: fetch(url, "text/html")):
    try:
        try:
            local = fetcher(ATHENS)
        except Exception as exc:
            print(f"Athens city page: {type(exc).__name__}; checking official provider FAQ", file=sys.stderr)
            local = ""
        if contains_policy(local, HOLIDAY_POLICY):
            source, notices = ATHENS, trash_notice(local, now)
        else:
            # If the local page actually states a changed holiday policy, do not
            # silently substitute the general policy. Missing text is different.
            local_text = policy_text(local)
            if re.search(r"\bholiday schedule\b|\bholidays? (?:create|cause|will|fall|affect)\b|\bcollection (?:will|is) (?:be )?delayed\b", local_text, re.I):
                raise ValueError("West Covina holiday policy needs review")
            source = ATHENS_FAQ
            notices = trash_notice(fetcher(source), now, source)
        return {"status":"ok","checkedAt":now.isoformat(),"url":source,"notices":notices}
    except Exception as exc:
        print(f"Athens holiday policy: {type(exc).__name__}: {exc}",file=sys.stderr)
        return {"status":"error","checkedAt":now.isoformat(),"url":ATHENS,"notices":[]}

if __name__ == "__main__":
    now = datetime.now(timezone.utc)
    result = refresh(now)
    result["trash"] = refresh_trash(now)
    OUT.parent.mkdir(parents=True, exist_ok=True)
    OUT.write_text(json.dumps(result, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    print(f"Calendar check: {result['status']}; {len(result['events'])} allowlisted listings")
