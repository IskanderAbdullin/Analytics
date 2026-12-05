// Private production scheduler core. Each invocation admits at most one
// catalog or caption operation. No network endpoints, credentials, cron
// binding or permission changes. Maintenance is independent of source
// dispatch and must prove retention/cleanup health before new work.
import {fullPlanUnits} from "./archive-full-quota-plan.mjs";
const MIN=60000,DAY=86400000,CLAIM=15*MIN,TICK=5*MIN,QUOTA_MAX_AGE=10*MIN;
const need=(ok,code)=>{if(!ok)throw Error(code)};
const int=n=>Number.isSafeInteger(n)&&n>0;
const day=t=>new Intl.DateTimeFormat("en-CA",{timeZone:"America/Los_Angeles",year:"numeric",month:"2-digit",day:"2-digit"}).format(new Date(t));
function nextQuotaDay(now){
 const d=day(now);let lo=now,hi=now+27*60*MIN;
 while(hi-lo>1){const m=lo+Math.floor((hi-lo)/2);if(day(m)===d)lo=m;else hi=m}
 return hi+MIN;
}
const safe=e=>typeof e?.message==="string"&&/^[a-z][a-z0-9_]{0,80}$/.test(e.message)?e.message:"scheduler_dependency_failed";
const code=x=>typeof x==="string"&&/^[a-z][a-z0-9_]{0,80}$/.test(x)?x:"scheduler_invalid_result";
export class ArchiveFullScheduler{
 constructor({runtime,quota,maintenance,observeQuota,enabled,clock=Date.now}){
  const q=runtime?.queue;
  need(q?.storage&&q.storage===quota?.ctx?.storage&&typeof runtime.runOnce==="function"&&typeof runtime.runCatalogPage==="function"&&typeof runtime.startCatalog==="function"&&typeof runtime.catalogStatus==="function"&&typeof maintenance==="function"&&typeof observeQuota==="function"&&typeof enabled==="function"&&typeof clock==="function","scheduler_dependencies_invalid");
  this.q=q;this.runtime=runtime;this.quota=quota;this.maintenance=maintenance;this.observeQuota=observeQuota;this.enabled=enabled;this.clock=clock;this.tickLease=null;
  q.tx(()=>{
   q.sql.exec("CREATE TABLE IF NOT EXISTS archive_full_scheduler (singleton INTEGER PRIMARY KEY CHECK(singleton=1),owner_channel TEXT NOT NULL,project_id TEXT NOT NULL,lease_id TEXT,lease_until_ms INTEGER,next_source_ms INTEGER NOT NULL DEFAULT 0,last_scan_ms INTEGER NOT NULL DEFAULT 0,last_tick_ms INTEGER NOT NULL DEFAULT 0,failures INTEGER NOT NULL DEFAULT 0,last_reason TEXT)");
   const old=this.row(),project=quota.env.YOUTUBE_QUOTA_PROJECT_ID;
   need(typeof project==="string"&&/^[a-z][a-z0-9-]{4,28}[a-z0-9]$/.test(project),"scheduler_project_invalid");
   if(old)need(old.owner_channel===q.owner&&old.project_id===project,"scheduler_owner_or_project_changed");
   else q.sql.exec("INSERT INTO archive_full_scheduler(singleton,owner_channel,project_id) VALUES(1,?,?)",q.owner,project);
  });
 }
 row(){return this.q.one("SELECT * FROM archive_full_scheduler WHERE singleton=1")}
 now(){const n=this.clock();need(int(n),"scheduler_clock_invalid");return n}
 status(){
  const r=this.row();return {nextSourceUtc:r.next_source_ms?new Date(r.next_source_ms).toISOString():null,lastScanUtc:r.last_scan_ms?new Date(r.last_scan_ms).toISOString():null,lastTickUtc:r.last_tick_ms?new Date(r.last_tick_ms).toISOString():null,failures:r.failures,reason:r.last_reason??null,running:!!r.lease_id&&r.lease_until_ms>this.now()};
 }
 acquire(){
  return this.q.tx(()=>{
   const r=this.row(),now=this.now();if(r.lease_id&&r.lease_until_ms>now)return null;
   const id=crypto.randomUUID();this.q.sql.exec("UPDATE archive_full_scheduler SET lease_id=?,lease_until_ms=? WHERE singleton=1",id,now+CLAIM);return id;
  });
 }
 own(id){const r=this.row();need(r.lease_id===id&&r.lease_until_ms>this.now(),"scheduler_lease_lost")}
 ownsTick(){try{if(!this.tickLease)return false;this.own(this.tickLease);return true}catch{return false}}
 finish(id,result,{next,failed=false,scan=false,keepNext=false}={}){
  return this.q.tx(()=>{
   this.own(id);const r=this.row(),now=this.now(),n=keepNext?r.next_source_ms:next??now+TICK;
   need(Number.isSafeInteger(n)&&n>=0,"scheduler_deadline_invalid");
   this.q.sql.exec("UPDATE archive_full_scheduler SET lease_id=NULL,lease_until_ms=NULL,next_source_ms=?,last_tick_ms=?,last_scan_ms=?,failures=?,last_reason=? WHERE singleton=1",n,now,scan?now:r.last_scan_ms,failed?r.failures+1:0,code(result.reason??result.outcome??result.state));
   return {...result,nextSourceUtc:n?new Date(n).toISOString():null};
  });
 }
 fresh(s){
  const p=s?.snapshot,n=this.now(),observed=Date.parse(p?.observedUtc);
  return s?.projectConfigured===true&&s.pacificDay===day(n)&&p?.projectIdentityMatches===true&&p.independentlyAttested===true&&p.ownerPrincipal===this.q.owner&&p.projectId===this.quota.env.YOUTUBE_QUOTA_PROJECT_ID&&Number.isFinite(observed)&&observed<=n&&n-observed<=QUOTA_MAX_AGE&&day(observed)===s.pacificDay&&int(p.limitUnits)&&Number.isSafeInteger(p.effectiveUsedUnits)&&p.effectiveUsedUnits>=0;
 }
 budget(s,kind){return s.snapshot.effectiveUsedUnits+fullPlanUnits(kind)<=Math.min(9000,s.snapshot.limitUnits-1000)}
 async tick(){
  const id=this.acquire();if(!id)return {state:"blocked",reason:"scheduler_tick_in_progress"};
  this.tickLease=id;
  const done=(r,o)=>this.finish(id,r,o);
  try{
   // Even a disabled or quota-exhausted source must still service retention.
   const m=await this.maintenance();this.own(id);
   if(m?.healthy!==true)return done({state:"blocked",reason:"scheduler_maintenance_blocked"},{failed:true});
   // Pending staged or unknown work must be resolved before new calls.
   // Existing cycle recovery paths never replay an upstream call.
   const cat=this.runtime.catalogStatus(),pending=this.q.pendingCombined();
   if(pending||["claimed","unknown","staged"].includes(cat.pending)){
    need(!(pending&&["claimed","unknown","staged"].includes(cat.pending)),"scheduler_multiple_pending");
    const result=pending?await this.runtime.runOnce():await this.runtime.runCatalogPage();
    this.own(id);need(result&&["verified","blocked","deferred","idle"].includes(result.state),"scheduler_invalid_result");
    // A historical receipt may establish an expired remote copy. Service
    // retention again immediately, never report it as new live coverage.
    if(result.historicalExpired===true){
     const cleanup=await this.maintenance();this.own(id);
     if(cleanup?.healthy!==true)return done({state:"blocked",reason:"scheduler_expired_recovery_cleanup_pending",kind:pending?"caption_recovery":"catalog_recovery"},{failed:true});
    }
    return done({...result,kind:pending?"caption_recovery":"catalog_recovery"},{failed:result.state==="blocked",scan:!pending&&result.scanComplete===true});
   }
   if(await this.enabled()!==true||this.q.status().paused)return done({state:"idle",reason:"scheduler_dispatch_disabled"},{keepNext:true});
   if(this.row().next_source_ms>this.now())return done({state:"idle",reason:"scheduler_waiting"},{keepNext:true});
   let s=this.quota.status();
   if(s.activeLease)return done({state:"blocked",reason:"shared_executor_lease_busy"},{failed:true});
   if(!this.fresh(s)){
    // A trusted observer writes only to the authoritative coordinator. Its
    // return value is NOT a quota observation or permission to dispatch.
    await this.observeQuota();this.own(id);s=this.quota.status();
    if(!this.fresh(s))return done({state:"blocked",reason:"scheduler_fresh_quota_required"},{failed:true});
    if(s.activeLease)return done({state:"blocked",reason:"shared_executor_lease_busy"},{failed:true});
   }
   const scanDue=cat.state==="idle"||cat.state==="running"||cat.state==="complete"&&this.now()-this.row().last_scan_ms>=DAY;
   const kind=scanDue?"catalog_page":"one_track";
   if(!this.budget(s,kind))return done({state:"idle",reason:"scheduler_daily_quota_exhausted"},{next:nextQuotaDay(this.now())});
   this.own(id);if(await this.enabled()!==true||this.q.status().paused)return done({state:"idle",reason:"scheduler_dispatch_disabled"});
   if(scanDue&&cat.state!=="running")await this.runtime.startCatalog();
   this.own(id);
   const result=scanDue?await this.runtime.runCatalogPage():await this.runtime.runOnce();
   need(result&&["verified","blocked","deferred","idle"].includes(result.state),"scheduler_invalid_result");
   const reason=code(result.reason??result.outcome??result.state),failed=result.state==="blocked";
   let next=this.now()+TICK;
   if(reason==="quota_allocation_insufficient")next=nextQuotaDay(this.now());
   else if(failed)next=this.now()+Math.min(60*MIN,TICK*2**Math.min(4,this.row().failures));
   return done({...result,kind},{next,failed,scan:scanDue&&result.scanComplete===true});
  }catch(e){
   try{return done({state:"blocked",reason:safe(e)},{failed:true})}catch{return {state:"blocked",reason:"scheduler_lease_lost"}}
  }finally{this.tickLease=null}
 }
}
