// Diagnostic adapter for a separately authorized Google Cloud reader.
// This module has no credential acquisition, public route or authority to
// attest a snapshot, reserve quota, or dispatch the archive. Real project
// metric identity, quota units, reset and all-client coverage must be
// established independently before these observations can be used.
const MIN=60000,MAX_BYTES=4*1024*1024,MAX_PAGES=40;
const SERVICE="youtube.googleapis.com",TYPE="serviceruntime.googleapis.com/quota/rate/net_usage";
const usageOrigin="https://serviceusage.googleapis.com",monitorOrigin="https://monitoring.googleapis.com";
const need=(ok,code)=>{if(!ok)throw Error(code)};
const valid=(r,x)=>typeof x==="string"&&r.test(x);
const projectShape=/^[a-z][a-z0-9-]{4,28}[a-z0-9]$/;
const numberShape=/^[1-9][0-9]{5,19}$/;
const metricShape=/^youtube\.googleapis\.com\/[A-Za-z0-9_.\/-]{1,160}$/;
const fmt=new Intl.DateTimeFormat("en-CA",{timeZone:"America/Los_Angeles",year:"numeric",month:"2-digit",day:"2-digit"});
const day=ms=>fmt.format(new Date(ms));
const iso=ms=>new Date(ms).toISOString();
const int=n=>Number.isSafeInteger(n)&&n>=0;
function time(s){
 need(valid(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,3}0{0,6})?Z$/,s),"monitoring_timestamp_invalid");
 const n=Date.parse(s);need(Number.isFinite(n),"monitoring_timestamp_invalid");
 // Date.parse normalizes invalid calendar dates; reject those too.
 need(iso(n).slice(0,19)===s.slice(0,19),"monitoring_timestamp_invalid");return n;
}
function count(s){need(valid(/^(0|[1-9][0-9]{0,15})$/,s)&&int(Number(s)),"monitoring_integer_invalid");return Number(s)}
export function pacificObservationWindow(now){
 need(Number.isSafeInteger(now)&&now>0,"monitoring_clock_invalid");
 let lo=now-27*60*MIN,hi=now;const d=day(now);
 while(hi-lo>1){const m=lo+Math.floor((hi-lo)/2);if(day(m)===d)hi=m;else lo=m}
 // Google documents a 60 second sampling interval and up to 240s
 // visibility delay. Leave another minute and never use an unfinished day.
 const cutoff=Math.floor((now-5*MIN)/MIN)*MIN;
 need(cutoff>hi&&day(cutoff)===d,"monitoring_current_day_not_ready");
 return {pacificDay:d,startUtc:iso(hi),throughUtc:iso(cutoff),readAtUtc:iso(now)};
}
async function json(r){
 need(r?.status===200,"monitoring_read_failed");
 need((r.headers.get("content-type")??"").toLowerCase().startsWith("application/json"),"monitoring_response_invalid");
 const size=r.headers.get("content-length");need(size===null||valid(/^\d+$/,size)&&Number(size)<=MAX_BYTES,"monitoring_response_too_large");
 need(r.body,"monitoring_response_missing");const reader=r.body.getReader(),chunks=[];let n=0;
 try{for(;;){const {done,value}=await reader.read();if(done)break;n+=value.byteLength;need(n<=MAX_BYTES,"monitoring_response_too_large");chunks.push(value)}}
 catch(e){try{await reader.cancel()}catch{}throw e}finally{reader.releaseLock()}
 need(n>0&&(size===null||Number(size)===n),"monitoring_response_incomplete");
 const bytes=new Uint8Array(n);let at=0;for(const c of chunks){bytes.set(c,at);at+=c.byteLength}
 let data;try{data=JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(bytes))}catch{throw Error("monitoring_response_invalid")}
 need(data&&typeof data==="object"&&!Array.isArray(data)&&!data.error,"monitoring_response_invalid");return data;
}
function pinnedLimit(metrics,pin){
 const found=metrics.filter(m=>m?.metric===pin.metric);
 need(found.length===1&&Array.isArray(found[0].consumerQuotaLimits),"monitoring_metric_not_unique");
 const m=found[0],matches=m.consumerQuotaLimits.filter(l=>l?.name===pin.limitName);
 need(matches.length===1,"monitoring_limit_not_unique");
 const l=matches[0];need(l.metric===pin.metric&&l.unit===pin.limitUnit&&m.unit===pin.metricUnit&&Array.isArray(l.quotaBuckets)&&l.quotaBuckets.length===1,"monitoring_limit_dimensions_unverified");
 const b=l.quotaBuckets[0];need(!b.dimensions||typeof b.dimensions==="object"&&!Array.isArray(b.dimensions)&&Object.keys(b.dimensions).length===0,"monitoring_limit_dimensions_unverified");
 const limit=count(b.effectiveLimit);need(limit>0,"monitoring_limit_invalid");return limit;
}
export function analyzeQuotaSeries(series,pin,window){
 need(Array.isArray(series)&&series.length>0,"monitoring_usage_missing");
 const start=time(window.startUtc),end=time(window.throughUtc),seen=new Map();let sum=0,points=0;
 for(const s of series){
  const labels=s?.resource?.labels,m=s?.metric?.labels;
  need(s?.resource?.type==="consumer_quota"&&labels?.project_id===pin.projectId&&labels.service===SERVICE&&labels.location==="global"&&Object.keys(labels).sort().join(",")==="location,project_id,service"&&s?.metric?.type===TYPE&&m?.quota_metric===pin.metric&&(Object.keys(m).sort().join(",")==="quota_metric"||Object.keys(m).sort().join(",")==="method,quota_metric"&&(m.method===""||valid(/^[A-Za-z0-9_.\/-]{1,200}$/,m.method)))&&s.metricKind==="DELTA"&&s.valueType==="INT64"&&(s.unit===undefined||s.unit==="1")&&Array.isArray(s.points)&&s.points.length>0,"monitoring_usage_identity_invalid");
  // Real consumer quota may be an aggregate without a populated method
  // label. Treat omitted and empty method as the SAME series identity.
  // An aggregate and method-level series cannot safely be summed together.
  const method=m.method??"";
  need(!(seen.size&&(method===""?!seen.has(""):seen.has(""))),"monitoring_usage_mixed_aggregation");
  // FULL pagination can split points of one series. Merge by exact identity,
  // then reject duplicate or overlapping intervals across all pages.
  const rows=seen.get(method)??[];
  for(const p of s.points){
   const a=time(p?.interval?.startTime),b=time(p?.interval?.endTime),v=count(p?.value?.int64Value);
   need(b>a&&a>=start&&b<=end&&b-a<=MIN&&Object.keys(p.value).join(",")==="int64Value","monitoring_usage_interval_invalid");
   sum+=v;need(int(sum),"monitoring_usage_overflow");rows.push([a,b]);points++;
   need(points<=100000,"monitoring_usage_point_limit");
  }
  seen.set(method,rows);
 }
 let complete=true;
 for(const rows of seen.values()){
  rows.sort((a,b)=>a[0]-b[0]);let cursor=start;
  for(const [a,b] of rows){need(a>=cursor,"monitoring_usage_overlap");if(a!==cursor)complete=false;cursor=b}
  if(cursor!==end)complete=false;
 }
 // A complete series is necessary but does not establish that the service
 // emits every quota-bearing method or that this metric equals YT units.
 return {reportedUnits:sum,seriesCount:seen.size,pointCount:points,intervalsComplete:complete,usageMode:seen.has("")?"aggregate":"by_method"};
}
export function createGoogleQuotaDiagnostic({pin,getCloudBearer,fetcher=fetch,clock=Date.now}){
 need(valid(projectShape,pin?.projectId)&&valid(numberShape,pin?.projectNumber)&&valid(metricShape,pin?.metric)&&valid(/^[A-Za-z0-9_{}\/.-]{1,120}$/,pin?.limitUnit)&&valid(/^[A-Za-z0-9_{}\/.-]{1,80}$/,pin?.metricUnit)&&typeof pin?.limitName==="string"&&pin.limitName.startsWith("projects/"+pin.projectNumber+"/services/"+SERVICE+"/consumerQuotaMetrics/")&&valid(/^[A-Za-z0-9_{}%\/.-]{1,512}$/,pin.limitName)&&typeof getCloudBearer==="function"&&typeof fetcher==="function","monitoring_configuration_invalid");
 const fixed={...pin};
 const get=async(u,bearer)=>{
  need([usageOrigin,monitorOrigin].includes(u.origin),"monitoring_endpoint_invalid");
  const r=await fetcher(u,{method:"GET",headers:{authorization:bearer,accept:"application/json"},redirect:"manual",signal:AbortSignal.timeout(15000)});
  return json(r);
 };
 async function pages(url,key,bearer){
  let rows=[],page=null;const seen=new Set();
  for(let i=0;i<MAX_PAGES;i++){
   const u=new URL(url);if(page)u.searchParams.set("pageToken",page);
   const data=await get(u,bearer);need(!data.unreachable?.length&&!data.executionErrors?.length&&!data.partialErrors?.length,"monitoring_partial_result");
   const result=data[key]??[];need(Array.isArray(result),"monitoring_response_invalid");rows.push(...result);need(rows.length<=10000,"monitoring_row_limit");
   page=data.nextPageToken??null;if(page===null||page==="")return rows;
   need(typeof page==="string"&&page.length<=4096&&!seen.has(page),"monitoring_pagination_invalid");seen.add(page);
  }
  throw Error("monitoring_pagination_incomplete");
 }
 return async()=>{
  const start=clock(),window=pacificObservationWindow(start);
  const bearer=await getCloudBearer();need(valid(/^Bearer [A-Za-z0-9._~+\/=-]{10,4096}$/i,bearer),"monitoring_reader_unavailable");
  const limitUrl=new URL("/v1beta1/projects/"+fixed.projectNumber+"/services/"+SERVICE+"/consumerQuotaMetrics",usageOrigin);
  limitUrl.searchParams.set("view","FULL");limitUrl.searchParams.set("pageSize","100");
  const limitUnits=pinnedLimit(await pages(limitUrl,"metrics",bearer),fixed);
  const usage=new URL("/v3/projects/"+fixed.projectId+"/timeSeries",monitorOrigin);
  usage.searchParams.set("filter",'metric.type = "'+TYPE+'" AND resource.type = "consumer_quota" AND resource.labels.project_id = "'+fixed.projectId+'" AND resource.labels.service = "'+SERVICE+'" AND metric.labels.quota_metric = "'+fixed.metric+'"');
  usage.searchParams.set("interval.startTime",window.startUtc);usage.searchParams.set("interval.endTime",window.throughUtc);usage.searchParams.set("view","FULL");usage.searchParams.set("pageSize","10000");
  const result=analyzeQuotaSeries(await pages(usage,"timeSeries",bearer),fixed,window);
  const finish=clock();need(finish>=start&&finish-start<=2*MIN&&day(finish)===window.pacificDay,"monitoring_observation_expired");
  return {...window,readAtUtc:iso(finish),projectId:fixed.projectId,metric:fixed.metric,limitUnits,...result,attested:false,dispatchAllowed:false};
 };
}
