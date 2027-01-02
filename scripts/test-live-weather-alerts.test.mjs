import test from "node:test";
import assert from "node:assert/strict";
import { ALERTS_URL, fetchActiveAlerts, parseActiveAlerts } from "../src/scripts/live-weather-alerts.mjs";
const now = Date.parse("2027-01-01T16:00:00Z");
const active = {status:"Actual",messageType:"Alert",event:"Flash Flood Warning",expires:"2027-01-01T11:00:00-08:00"};
const feed = (...properties) => ({type:"FeatureCollection",features:properties.map(p=>({properties:p}))});
test("direct alerts include an updated warning and exclude expired, exercises, and cancellations", () => {
  const result = parseActiveAlerts(feed(active,{...active,messageType:"Update",expires:"2027-01-01T12:00:00-08:00"},
    {...active,expires:"2027-01-01T07:00:00-08:00"},
    {...active,status:"Exercise"},{...active,messageType:"Cancel"},active), now);
  assert.deepEqual(result, [
    {title:"Flash Flood Warning",expires:"2027-01-01T11:00:00-08:00"},
    {title:"Flash Flood Warning",expires:"2027-01-01T12:00:00-08:00"}
  ]);
});
test("valid empty collection is distinct from malformed and unavailable feeds", () => {
  assert.deepEqual(parseActiveAlerts(feed(),now),[]);
  assert.throws(()=>parseActiveAlerts({features:[]},now));
  assert.throws(()=>parseActiveAlerts(feed({...active,expires:"invalid"}),now));
  assert.throws(()=>parseActiveAlerts(feed({}),now));
});
test("fetch validates HTTP status and uses a fresh, credential-free official point request", async()=>{
  const result=await fetchActiveAlerts(async (url,opts)=>{
    assert.equal(url, ALERTS_URL);
    assert.equal(opts.cache,"no-store");
    assert.equal(opts.credentials,"omit");
    return {ok:true,json:async()=>feed(active)};
  },()=>now);
  assert.equal(result.checkedAt,now);
  assert.equal(result.alerts.length,1);
  await assert.rejects(fetchActiveAlerts(async()=>({ok:false}),()=>now));
});
