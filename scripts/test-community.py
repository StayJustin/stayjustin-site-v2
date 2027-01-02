import unittest
from unittest.mock import patch, MagicMock
from urllib.error import HTTPError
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
    def test_redesigned_city_page_falls_back_to_current_provider_faq(self):
        now = datetime(2027,1,1,17,tzinfo=timezone.utc)
        result = r.refresh_trash(now,lambda url:"<h1>West Covina Residential Services</h1>" if url==r.ATHENS else r.FAQ_WEEKDAY_POLICY+" "+r.FAQ_SUNDAY_POLICY)
        self.assertEqual(result["status"],"ok")
        self.assertEqual(result["url"],r.ATHENS_FAQ)
        self.assertEqual(result["notices"][0]["date"],"2027-01-01")
        self.assertTrue(result["notices"][0]["weekdayDelay"])
    def test_changed_local_policy_is_not_overridden(self):
        def fetch(url):
            self.assertEqual(url,r.ATHENS)
            return "<h2>Holiday Schedule</h2><p>All routes will run normally.</p>"
        result = r.refresh_trash(NOW,fetch)
        self.assertEqual(result["status"],"error")
        self.assertEqual(result["notices"],[])
    def test_faq_does_not_infer_saturday_policy(self):
        now=datetime(2027,12,24,20,tzinfo=timezone.utc)
        result=r.refresh_trash(now,lambda url:"West Covina" if url==r.ATHENS else r.FAQ_WEEKDAY_POLICY+" "+r.FAQ_SUNDAY_POLICY)
        self.assertEqual(result["status"],"ok")
        self.assertNotIn("Christmas Day",[n["name"] for n in result["notices"]])
    def test_http_502_retry(self):
        response=MagicMock()
        response.__enter__.return_value=response
        response.geturl.return_value=r.ATHENS
        response.read.return_value=b"ok"
        error=HTTPError(r.ATHENS,502,"Bad Gateway",None,None)
        with patch.object(r.urllib.request,"urlopen",side_effect=[error,response]) as get, patch.object(r.time,"sleep"):
            self.assertEqual(r.fetch(r.ATHENS,"text/html"),"ok")
            self.assertEqual(get.call_count,2)
if __name__ == "__main__":
    unittest.main()
