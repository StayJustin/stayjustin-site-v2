import json, unittest
from unittest.mock import patch, MagicMock
from urllib.error import HTTPError
from datetime import datetime, timezone
from importlib.util import spec_from_file_location, module_from_spec
from pathlib import Path
spec = spec_from_file_location("refresh", Path(__file__).with_name("refresh-daily-brief.py"))
r = module_from_spec(spec); spec.loader.exec_module(r)
NOW = datetime(2026, 12, 27, 15, tzinfo=timezone.utc)
URL = "https://api.weather.gov/gridpoints/LOX/1,2/forecast"
class Tests(unittest.TestCase):
    def fetch(self, url):
        if "/points/" in url: return json.dumps({"properties":{"forecast":URL}})
        if url == URL: return json.dumps({"properties":{"periods":[{"name":"Today","temperature":65,"temperatureUnit":"F","shortForecast":"Sunny","startTime":"2026-12-27T08:00:00-08:00","endTime":"2026-12-27T18:00:00-08:00"}]}})
        if url == r.WEATHER_ALERTS: return json.dumps({"type":"FeatureCollection","features":[]})
        if url == r.CITY_FEED: return b'<rss><channel><title>West Covina - Alert Center</title><link>https://www.westcovina.gov/AlertCenter.aspx</link><item><title>Road notice</title><link>https://www.westcovina.gov/AlertCenter.aspx?AID=1</link></item></channel></rss>'
        raise RuntimeError("unknown URL")
    def test_success(self):
        a = r.refresh(NOW,self.fetch)
        self.assertEqual(a["weather"]["items"][0]["temperature"],65)
        self.assertEqual(a["cityAlerts"]["items"][0]["title"],"Road notice")
        self.assertEqual(a["weatherAlerts"]["status"],"ok")
    def test_failure_isolated(self):
        a = r.refresh(NOW,lambda u: b"bad" if u==r.CITY_FEED else self.fetch(u))
        self.assertEqual(a["cityAlerts"]["status"],"error")
        self.assertEqual(a["cityAlerts"]["items"],[])
        self.assertEqual(a["weather"]["status"],"ok")
    def test_untrusted_link(self):
        a = r.refresh(NOW,lambda u: self.fetch(u).replace(b"www.westcovina.gov/AlertCenter.aspx?AID=1",b"evil.example") if u==r.CITY_FEED else self.fetch(u))
        self.assertEqual(a["cityAlerts"]["status"],"error")
    def test_stale_forecast(self):
        a = r.refresh(datetime(2027,1,1,tzinfo=timezone.utc),self.fetch)
        self.assertEqual(a["weather"]["status"],"error")
    def test_http_502_retry(self):
        response=MagicMock()
        response.__enter__.return_value=response
        response.geturl.return_value=r.WEATHER_ALERTS
        response.read.return_value=b"ok"
        error=HTTPError(r.WEATHER_ALERTS,502,"Bad Gateway",None,None)
        with patch.object(r.urllib.request,"urlopen",side_effect=[error,response]) as get, patch.object(r.time,"sleep"):
            self.assertEqual(r.fetch(r.WEATHER_ALERTS),b"ok")
            self.assertEqual(get.call_count,2)
    def test_permanent_http_failure_not_retried(self):
        error=HTTPError(r.WEATHER_ALERTS,404,"Not Found",None,None)
        with patch.object(r.urllib.request,"urlopen",side_effect=error) as get, patch.object(r.time,"sleep"):
            with self.assertRaises(HTTPError):
                r.fetch(r.WEATHER_ALERTS)
            self.assertEqual(get.call_count,1)
if __name__ == "__main__": unittest.main()
