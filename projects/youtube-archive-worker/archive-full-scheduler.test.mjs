import test from "node:test";
import assert from "node:assert/strict";
import {DatabaseSync} from "node:sqlite";
import {ArchiveQueue} from "./archive-queue.mjs";
import {ArchiveFullScheduler} from "./archive-full-scheduler.mjs";
const base=Date.parse("2026-12-05T13:00:00Z"),owner="UC"+"a".repeat(22),project="test-youtube-project",iso=t=>new Date(t).toISOString();
class Storage{
 constructor(){this.db=new DatabaseSync(":memory:");this.sql={exec:(q,...p)=>{if(!p.length&&!/^\s*(SELECT|PRAGMA)\b/i.test(q)){this.db.exec(q);return {toArray:()=>[]}}const s=this.db.prepare(q);if(/^\s*(SELECT|PRAGMA)\b/i.test(q)){const rows=s.all(...p);return {toArray:()=>rows,one:()=>rows[0]}}s.run(...p);return {toArray:()=>[]}}}}
 transactionSync(fn){this.db.exec("BEGIN IMMEDIATE");try{const x=fn();this.db.exec("COMMIT");return x}catch(e){this.db.exec("ROLLBACK");throw e}}
}
function fixture(o={}){
 let now=base,scan=o.scan??{state:"idle",pending:null},snapshot,enabled=true,maintenanceHealthy=true,activeLease=null,pend=null;
 const counts={maintenance:0,observe:0,start:0,catalog:0,caption:0};
 const storage=new Storage(),q=new ArchiveQueue(storage,owner,()=>now);
 const original=q.pendingCombined.bind(q);q.pendingCombined=()=>pend??original();
 const makeSnapshot=(used=0)=>({observedUtc:iso(now),projectIdentityMatches:true,independentlyAttested:true,projectId:project,ownerPrincipal:owner,limitUnits:10000,effectiveUsedUnits:used});
 if(!o.noQuota)snapshot=makeSnapshot(o.used??0);
 const quota={ctx:{storage},env:{YOUTUBE_QUOTA_PROJECT_ID:project},status:()=>({projectConfigured:true,pacificDay:new Intl.DateTimeFormat("en-CA",{timeZone:"America/Los_Angeles",year:"numeric",month:"2-digit",day:"2-digit"}).format(new Date(now)),snapshot,activeLease})};
 const runtime={queue:q,catalogStatus:()=>scan,startCatalog:async()=>{counts.start++;scan={state:"running",pending:null}},runCatalogPage:async()=>{counts.catalog++;if(o.catalogResult)return o.catalogResult;scan={state:"complete",pending:null};return {state:"verified",scanComplete:true}},runOnce:async()=>{counts.caption++;return o.captionResult??{state:"verified",outcome:"asset_verified"}}};
 const opts={runtime,quota,maintenance:async()=>{counts.maintenance++;if(o.wait)await o.wait;return {healthy:maintenanceHealthy}},observeQuota:async()=>{counts.observe++;if(o.refresh)snapshot=makeSnapshot(o.used??0)},enabled:async()=>enabled,clock:()=>now};
 const open=()=>new ArchiveFullScheduler(opts);
 return {open,q,quota,counts,advance:ms=>now+=ms,setSnapshot:x=>snapshot=x,refresh:used=>snapshot=makeSnapshot(used),setEnabled:x=>enabled=x,setMaintenance:x=>maintenanceHealthy=x,setScan:x=>scan=x,setPending:x=>pend=x,setLease:x=>activeLease=x,close:()=>storage.db.close()};
}
test("scheduler persists next tick and full-catalog completion across restart, one operation per tick",async()=>{
 const f=fixture();try{
  let s=f.open();assert.equal((await s.tick()).kind,"catalog_page");assert.equal(f.counts.catalog,1);assert.equal(f.counts.caption,0);assert.equal(s.status().lastScanUtc,iso(base));
  s=f.open();assert.equal((await s.tick()).reason,"scheduler_waiting");assert.equal(f.counts.maintenance,2);assert.equal(f.counts.caption,0);
  f.advance(5*60000);assert.equal((await s.tick()).kind,"one_track");assert.equal(f.counts.caption,1);
  f.advance(24*3600000);f.refresh(0);assert.equal((await s.tick()).kind,"catalog_page");assert.equal(f.counts.start,2);
 }finally{f.close()}
});
test("quota exhaustion waits for Pacific midnight without disabling maintenance",async()=>{
 const f=fixture({used:8980});try{const s=f.open();const r=await s.tick();assert.equal(r.reason,"scheduler_daily_quota_exhausted");assert.equal(r.nextSourceUtc,"2026-12-06T08:01:00.000Z");assert.equal(f.counts.catalog,0);
  f.advance(600000);assert.equal((await s.tick()).reason,"scheduler_waiting");assert.equal(f.counts.maintenance,2);
  f.advance(Date.parse(r.nextSourceUtc)-base-600000);f.refresh(0);assert.equal((await s.tick()).kind,"catalog_page");
 }finally{f.close()}
});
test("no source on missing attestation, wrong owner, disabled gate, or unhealthy maintenance",async()=>{
 const f=fixture({noQuota:true});try{const s=f.open();assert.equal((await s.tick()).reason,"scheduler_fresh_quota_required");assert.equal(f.counts.observe,1);assert.equal(f.counts.start,0);
  f.advance(5*60000);f.setSnapshot({observedUtc:iso(base),projectIdentityMatches:true,independentlyAttested:true,ownerPrincipal:"UC"+"b".repeat(22),projectId:project,limitUnits:10000,effectiveUsedUnits:0});
  assert.equal((await s.tick()).reason,"scheduler_fresh_quota_required");f.advance(5*60000);
  f.setEnabled(false);assert.equal((await s.tick()).reason,"scheduler_dispatch_disabled");f.setMaintenance(false);assert.equal((await s.tick()).reason,"scheduler_maintenance_blocked");assert.equal(f.counts.catalog,0);
 }finally{f.close()}
});
test("fresh quota observer must update authoritative ledger, not just return a value",async()=>{
 const f=fixture({noQuota:true,refresh:true});try{assert.equal((await f.open().tick()).kind,"catalog_page");assert.equal(f.counts.observe,1);assert.equal(f.counts.catalog,1)}finally{f.close()}
});
test("existing pending operation is reconciled before any new work, including while disabled",async()=>{
 const f=fixture({noQuota:true,captionResult:{state:"blocked",reason:"unknown_outcome_requires_evidence"}});try{
  f.setEnabled(false);f.setPending({job:{state:"unknown"},saved:null});f.setLease({status:"unknown"});
  const s=f.open();assert.equal((await s.tick()).kind,"caption_recovery");assert.equal(f.counts.observe,0);assert.equal(f.counts.catalog,0);assert.equal(f.counts.caption,1);
 }finally{f.close()}
});
test("durable tick lock excludes simultaneous invocations from separate instances",async()=>{
 let release;const wait=new Promise(resolve=>release=resolve);const f=fixture({wait});try{
  const a=f.open(),b=f.open(),pending=a.tick();assert.equal((await b.tick()).reason,"scheduler_tick_in_progress");release();await pending;assert.equal(f.counts.catalog,1);assert.equal(f.counts.maintenance,1);
 }finally{release();f.close()}
});

test("historical recovery services retention immediately without new catalogue or quota observation",async()=>{
 const f=fixture({noQuota:true,captionResult:{state:"verified",outcome:"asset_verified",historicalExpired:true}});try{
  f.setEnabled(false);f.setPending({job:{state:"unknown"},saved:{}});const r=await f.open().tick();
  assert.equal(r.kind,"caption_recovery");assert.equal(r.historicalExpired,true);assert.equal(f.counts.maintenance,2);assert.equal(f.counts.caption,1);assert.equal(f.counts.catalog,0);assert.equal(f.counts.observe,0);
 }finally{f.close()}
});
