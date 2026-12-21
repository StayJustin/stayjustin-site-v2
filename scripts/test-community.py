import unittest
from datetime import datetime, timezone
from importlib.util import spec_from_file_location, module_from_spec
from pathlib import Path
spec = spec_from_file_location("refresh", Path(__file__).with_name("refresh-community.py"))
r = module_from_spec(spec)
spec.loader.exec_module(r)
NOW = datetime(2026,12,20,20,tzinfo=timezone.utc)

def event(uid="1", title="Paper Shredding Event", extra="", start="20261221T090000", end="20261221T120000"):
    return f"BEGIN:VEVENT\nUID:{uid}\nSUMMARY:{title}\nDTSTART;TZID=America/Los_Angeles:{start}\nDTEND;TZID=America/Los_Angeles:{end}\nDESCRIPTION:https://www.westcovina.gov/calendar.aspx?EID={uid}\nLOCATION:<p>City Hall</p>\n{extra}END:VEVENT\n"
def cal(*events):
    return "BEGIN:VCALENDAR\nVERSION:2.0\n"+"".join(events)+"END:VCALENDAR\n"
class Tests(unittest.TestCase):
    def test_approved_and_deduplicated(self):
        x = r.refresh(NOW, lambda _:cal(event()))
        self.assertEqual(x["status"], "ok")
        self.assertEqual(len(x["events"]), 1)
        self.assertEqual(x["events"][0]["location"], "City Hall")
    def test_unapproved_cancelled_expired_wrong_link(self):
        x = r.refresh(NOW, lambda _:cal(event("1", "Police investigation"),event("2","CANCELLED - Paper Shredding Event"),event("3",extra="STATUS:CANCELLED\n"),event("4",start="20261219T090000",end="20261219T120000"),event("5").replace("www.westcovina.gov","example.com"),event("6",extra="RRULE:FREQ=WEEKLY\n")))
        self.assertEqual(x["events"], [])
    def test_failure_disables_all_publication(self):
        x = r.refresh(NOW, lambda url: cal(event()) if "catID=24" in url else "error")
        self.assertEqual(x["status"], "error")
        self.assertEqual(x["events"], [])
    def test_cancellation_wins_across_feeds(self):
        x = r.refresh(NOW, lambda url: cal(event()) if "catID=24" in url else cal(event(title="CANCELLED - Paper Shredding Event")))
        self.assertEqual(x["events"], [])
    def test_conflicting_details_block(self):
        x = r.refresh(NOW, lambda url: cal(event()) if "catID=24" in url else cal(event(end="20261221T130000")))
        self.assertEqual(x["events"], [])
    def test_trash_weekday_and_expiry(self):
        result = r.refresh_trash(NOW, lambda _:r.HOLIDAY_POLICY)
        self.assertEqual(result["status"], "ok")
        self.assertEqual(result["notices"][0]["name"], "Christmas Day")
        self.assertTrue(result["notices"][0]["weekdayDelay"])
        self.assertEqual(result["notices"][0]["date"], "2026-12-25")
        later = datetime(2026,12,28,20,tzinfo=timezone.utc)
        self.assertNotIn("Christmas Day", [n["name"] for n in r.refresh_trash(later,lambda _:r.HOLIDAY_POLICY)["notices"]])
    def test_trash_changed_policy_fails_closed(self):
        self.assertEqual(r.refresh_trash(NOW,lambda _:"changed")["notices"], [])
    def test_trash_weekend(self):
        now = datetime(2027,7,3,20,tzinfo=timezone.utc)
        self.assertFalse(r.refresh_trash(now,lambda _:r.HOLIDAY_POLICY)["notices"][0]["weekdayDelay"])
if __name__ == "__main__":
    unittest.main()
