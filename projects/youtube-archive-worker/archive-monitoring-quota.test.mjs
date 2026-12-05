import test from "node:test";
import assert from "node:assert/strict";
import {createGoogleQuotaDiagnostic,pacificObservationWindow,analyzeQuotaSeries} from "./archive-monitoring-quota.mjs";
const pin={projectId:"test-youtube-project",projectNumber:"123456789012",metric:"youtube.googleapis.com/synthetic-daily",limitName:"projects/123456789012/services/youtube.googleapis.com/consumerQuotaMetrics/synthetic/limits/daily",limitUnit:"1/{project}/{day}",metricUnit:"1"};
const now=Date.parse("2026-12-05T08:08:00Z"),window=pacificObservationWindow(now),start=Date.parse(window.startUtc),through=Date.parse(window.throughUtc);
const iso=ms=>new Date(ms).toISOString();
const point=(a,b,n)=>({interval:{startTime:iso(a),endTime:iso(b)},value:{int64Value:String(n)}});
const series=(method="captions.list",points=[point(start,start+60000,50),point(start+60000,start+120000,50),point(start+120000,through,0)])=>({metric:{type:"serviceruntime.googleapis.com/quota/rate/net_usage",labels:{quota_metric:pin.metric,method}},resource:{type:"consumer_quota",labels:{project_id:pin.projectId,service:"youtube.googleapis.com",location:"global"}},metricKind:"DELTA",valueType:"INT64",unit:"1",points});
const metric=()=>({metric:pin.metric,unit:"1",consumerQuotaLimits:[{name:pin.limitName,metric:pin.metric,unit:pin.limitUnit,quotaBuckets:[{effectiveLimit:"10000",dimensions:{}}]}]});
test("Pacific quota windows respect DST and midnight reporting lag",()=>{
 assert.deepEqual(window,{pacificDay:"2026-12-05",startUtc:"2026-12-05T08:00:00.000Z",throughUtc:"2026-12-05T08:03:00.000Z",readAtUtc:"2026-12-05T08:08:00.000Z"});
 assert.equal(pacificObservationWindow(Date.parse("2026-03-08T18:00:00Z")).startUtc,"2026-03-08T08:00:00.000Z");
 assert.equal(pacificObservationWindow(Date.parse("2026-11-01T18:00:00Z")).startUtc,"2026-11-01T07:00:00.000Z");
 assert.throws(()=>pacificObservationWindow(Date.parse("2026-12-05T08:04:59Z")),/current_day_not_ready/);
});
test("diagnostic reads exact pinned official endpoints and never attests quota",async()=>{
 const calls=[];
 const read=createGoogleQuotaDiagnostic({pin,clock:()=>now,getCloudBearer:async()=>"Bearer synthetic-cloud-reader",fetcher:async(u,o)=>{
  calls.push([u.toString(),o.method,o.redirect]);assert.equal(o.headers.authorization,"Bearer synthetic-cloud-reader");
  if(u.hostname==="serviceusage.googleapis.com"){assert.equal(u.pathname,"/v1beta1/projects/123456789012/services/youtube.googleapis.com/consumerQuotaMetrics");assert.equal(u.searchParams.get("view"),"FULL");return Response.json({metrics:[metric()]})}
  assert.equal(u.hostname,"monitoring.googleapis.com");assert.equal(u.pathname,"/v3/projects/test-youtube-project/timeSeries");
  assert.equal(u.searchParams.get("interval.startTime"),window.startUtc);assert.equal(u.searchParams.get("interval.endTime"),window.throughUtc);assert.equal(u.searchParams.has("aggregation.alignmentPeriod"),false);
  assert.match(u.searchParams.get("filter"),/youtube\.googleapis\.com\/synthetic-daily/);
  if(!u.searchParams.has("pageToken"))return Response.json({timeSeries:[series("captions.list",[point(start,start+60000,50)])],nextPageToken:"next"});
  return Response.json({timeSeries:[series("captions.list",[point(start+60000,start+120000,50),point(start+120000,through,0)])]});
 }});
 const r=await read();assert.equal(r.limitUnits,10000);assert.equal(r.reportedUnits,100);assert.equal(r.intervalsComplete,true);assert.equal(r.attested,false);assert.equal(r.dispatchAllowed,false);assert.equal(calls.length,3);assert.ok(calls.every(c=>c[1]==="GET"&&c[2]==="manual"));
});
test("missing, sparse, cross-project, overlapping or noninteger usage is never a verified zero",()=>{
 assert.throws(()=>analyzeQuotaSeries([],pin,window),/usage_missing/);
 assert.equal(analyzeQuotaSeries([series("captions.list",[point(start+60000,start+120000,50)])],pin,window).intervalsComplete,false);
 assert.throws(()=>analyzeQuotaSeries([series(),series()],pin,window),/usage_overlap/);
 const foreign=series();foreign.resource.labels.project_id="wrong-project";assert.throws(()=>analyzeQuotaSeries([foreign],pin,window),/identity_invalid/);
 const wrong=series();wrong.points[0].value={doubleValue:0.5};assert.throws(()=>analyzeQuotaSeries([wrong],pin,window),/integer_invalid/);
 assert.throws(()=>analyzeQuotaSeries([series("captions.list",[point(start-60000,start,10)])],pin,window),/interval_invalid/);
});
test("read-only diagnostic rejects ambiguous limit dimensions, incomplete pagination and redirects",async()=>{
 for(const scenario of ["ambiguous","dimensions","partial","repeat","redirect","missing"]){
  let calls=0;
  const read=createGoogleQuotaDiagnostic({pin,clock:()=>now,getCloudBearer:async()=>"Bearer synthetic-cloud-reader",fetcher:async u=>{
   calls++;if(scenario==="redirect")return new Response(null,{status:302,headers:{location:"https://foreign.invalid/"}});
   if(u.hostname==="serviceusage.googleapis.com"){
    const m=metric();if(scenario==="dimensions")m.consumerQuotaLimits[0].quotaBuckets.push({effectiveLimit:"5000",dimensions:{region:"test"}});
    return Response.json({metrics:scenario==="ambiguous"?[m,m]:[m]});
   }
   return Response.json(scenario==="partial"?{timeSeries:[series()],unreachable:["synthetic"]}:scenario==="repeat"?{timeSeries:[series()],nextPageToken:"same"}:{});
  }});
  await assert.rejects(read,/monitoring_/);assert.ok(calls<=3);
 }
});

test("real-world unlabelled aggregate has one canonical identity across pages",()=>{
 const first=series("",[point(start,start+60000,50)]),second=series("",[point(start+60000,start+120000,200),point(start+120000,through,2)]);
 delete second.metric.labels.method;
 assert.deepEqual(analyzeQuotaSeries([first,second],pin,window),{reportedUnits:252,seriesCount:1,pointCount:3,intervalsComplete:true,usageMode:"aggregate"});
 const missing=series("",[point(start+60000,start+120000,50)]);
 assert.equal(analyzeQuotaSeries([missing],pin,window).intervalsComplete,false);
 const duplicate=series("",[point(start,start+60000,50)]);delete duplicate.metric.labels.method;
 assert.throws(()=>analyzeQuotaSeries([first,duplicate],pin,window),/usage_overlap/);
});
test("aggregate and per-method rows cannot be combined, even across disjoint intervals",()=>{
 const aggregate=series("",[point(start,start+60000,100)]),method=series("captions.list",[point(start+60000,start+120000,50)]);
 for(const rows of [[aggregate,method],[method,aggregate]])assert.throws(()=>analyzeQuotaSeries(rows,pin,window),/mixed_aggregation/);
 const invalid=series();invalid.metric.labels.method=null;assert.throws(()=>analyzeQuotaSeries([invalid],pin,window),/identity_invalid/);
 assert.equal(analyzeQuotaSeries([series("captions.list"),series("captions.download")],pin,window).usageMode,"by_method");
});
