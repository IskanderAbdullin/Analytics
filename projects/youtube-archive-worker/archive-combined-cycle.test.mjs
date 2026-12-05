import test from "node:test";
import assert from "node:assert/strict";
import {DatabaseSync} from "node:sqlite";
import {mkdtempSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {ArchiveQueue,QUEUE_LEASE_MS,QUEUE_SOURCE_TTL_MS} from "./archive-queue.mjs";
import {QuotaCoordinator} from "./quota-coordinator.mjs";
import {ArchiveCombinedCycle} from "./archive-combined-cycle.mjs";
const base=Date.parse("2026-12-05T13:00:00.000Z"),iso=n=>new Date(n).toISOString(),owner="UC"+"a".repeat(22),projectId="test-youtube-project",videoId="a1234567890",track="1".repeat(64),track2="2".repeat(64);
const raw=new TextEncoder().encode("1\n00:00:00,000 --> 00:00:01,000\nsynthetic\n");
class Storage{
 constructor(path){
  this.db=new DatabaseSync(path);
  this.sql={exec:(q,...params)=>{
   if(!params.length&&!/^\s*(SELECT|PRAGMA)\b/i.test(q)){this.db.exec(q);return {toArray:()=>[]}}
   const s=this.db.prepare(q);
   if(/^\s*(SELECT|PRAGMA)\b/i.test(q)){const rows=s.all(...params);return {toArray:()=>rows,one:()=>{assert.equal(rows.length,1);return rows[0]}}}
   s.run(...params);return {toArray:()=>[]};
  }};
 }
 transactionSync(f){this.db.exec("BEGIN IMMEDIATE");try{const r=f();this.db.exec("COMMIT");return r}catch(e){this.db.exec("ROLLBACK");throw e}}
 close(){this.db.close()}
}
function fixture(options={},path=":memory:"){
 let now=base,storage,queue,quota,cycle,sourceCalls=0,destinationCalls=0;
 const state={authorized:true,options};
 const observe=()=>{quota.env.YOUTUBE_QUOTA_CONSOLE_OBSERVATION=JSON.stringify({projectId,source:"google_cloud_console",observedUtc:iso(now-1000),limitUnits:10000,usedUnits:options.used??0});return quota.observe({ownerVerification:"owner_grant_verified",ownerPrincipal:owner,projectId,source:"google_cloud_console",observedUtc:iso(now-1000),limitUnits:10000,usedUnits:options.used??0})};
 const open=()=>{
  storage=new Storage(path);
  queue=new ArchiveQueue(storage,owner,()=>now);
  quota=new QuotaCoordinator({storage},{CLOCK:()=>now,YOUTUBE_QUOTA_PROJECT_ID:projectId,YOUTUBE_QUOTA_CONSOLE_OBSERVATION:JSON.stringify({projectId,source:"google_cloud_console",observedUtc:iso(now-1000),limitUnits:10000,usedUnits:options.used??0})});
  cycle=new ArchiveCombinedCycle({queue,quota,projectId,admit:async ({phase})=>state.authorized&&phase!==options.denyPhase,
   acquire:async(job,step)=>{
    const read=async kind=>step(kind,async()=>{sourceCalls++;if(kind===options.failAt)throw Error("synthetic_transport_failure");return {httpStatus:200,value:null}});
    await read("channels");await read("videos");
    const out=job.kind==="combined"?(options.outcome??"asset_verified"):(options.targetOutcome??"asset_verified");
    const evidence={outcome:out,observedUtc:iso(now+(options.observationOffset??0)),sourceExpiresUtc:options.newDeadline?iso(now+(options.observationOffset??0)+QUEUE_SOURCE_TTL_MS):job.sourceExpiresUtc,trackSha256s:out==="asset_verified"?[options.wrongTarget?track:job.trackSha256??track]:out==="multiple_eligible_tracks"?[track,track2]:[]};
    if(out!=="video_unavailable")await read("captions");
    if(out!=="asset_verified")return evidence;
    if(!options.skipDownload)await read("caption_content");
    return {...evidence,raw:options.badSrt?new TextEncoder().encode("bad"):raw,durationSeconds:30};
   },
   storeVerified:async({job,sha256,bytes,trackSha256,cues,sourceExpiresUtc})=>{
    destinationCalls++;assert.equal(cues,1);
    if(options.failStore)throw Error("synthetic_destination_failure");
    return {operationId:job.operationId,videoId:job.videoId,trackSha256,releaseId:job.videoId===videoId?(trackSha256===track2?125:123):124,assetId:job.videoId===videoId?(trackSha256===track2?458:456):457,sha256:options.badDigest?"0".repeat(64):sha256,bytes,receivedUtc:iso(now),assetExpiresUtc:sourceExpiresUtc};
   }});
 };
 open();
 queue.observeCatalog({observedUtc:iso(now),sourceExpiresUtc:iso(now+QUEUE_SOURCE_TTL_MS),videos:[{videoId,channelId:owner,privacyStatus:"private",durationSeconds:30}]});
 if(!options.noObservation)observe();
 return {get queue(){return queue},get quota(){return quota},get cycle(){return cycle},state,observe,
  calls:()=>({sourceCalls,destinationCalls}),advance(ms){now+=ms},reopen(){storage.close();open()},close(){storage.close()}};
}
test("combined queue and coordinator settle one verified asset for 271 units without second inspection",async()=>{
 const f=fixture();try{
  const r=await f.cycle.runOnce();assert.deepEqual(r,{state:"verified",outcome:"asset_verified",chargedUnits:271,unitsAttempted:252});
  assert.deepEqual(f.calls(),{sourceCalls:4,destinationCalls:1});
  assert.equal(f.queue.status().coveredVideos,1);assert.equal(f.queue.status().counts.verified,1);assert.equal(f.quota.status().chargedUnits,271);
  assert.equal(f.quota.status().activeLease,null);
  assert.equal((await f.cycle.runOnce()).reason,"no_ready_job");assert.deepEqual(f.calls(),{sourceCalls:4,destinationCalls:1});
 }finally{f.close()}
});
test("missing consent, quota or start-phase admission makes no source call",async()=>{
 for(const options of [{noObservation:true},{used:8900},{denyPhase:"start"},{}]){
  const f=fixture(options);try{
   if(Object.keys(options).length===0)f.state.authorized=false;
   const r=await f.cycle.runOnce();assert.equal(r.state,"blocked");
   assert.deepEqual(f.calls(),{sourceCalls:0,destinationCalls:0});assert.equal(f.quota.status().chargedUnits,0);
   assert.equal(f.queue.status().counts.unknown,0);
   if(options.noObservation){assert.equal(f.queue.status().counts.queued,1);f.observe();assert.equal((await f.cycle.runOnce()).state,"verified")}
  }finally{f.close()}
 }
});
test("unavailable, empty and ambiguous source results never write a destination or claim coverage",async()=>{
 for(const outcome of ["video_unavailable","no_eligible_track","multiple_eligible_tracks"]){
  const f=fixture({outcome});try{
   const r=await f.cycle.runOnce();assert.equal(r.outcome,outcome);
   assert.equal(r.chargedUnits,271);assert.equal(r.unitsAttempted,outcome==="video_unavailable"?2:52);
   assert.equal(f.calls().destinationCalls,0);assert.equal(f.queue.status().coveredVideos,0);
   assert.equal(f.queue.status().gaps,outcome==="no_eligible_track"?1:0);
   assert.equal(f.queue.status().counts.queued,outcome==="multiple_eligible_tracks"?2:0);
   if(outcome==="multiple_eligible_tracks"){
    assert.equal((await f.cycle.runOnce()).outcome,"asset_verified");
    assert.equal((await f.cycle.runOnce()).outcome,"asset_verified");
    assert.equal(f.queue.status().counts.queued,0);
    assert.equal(f.queue.status().coveredVideos,1);
    assert.equal(f.queue.rows("SELECT * FROM archive_queue_jobs WHERE kind='download' AND state='verified' AND asset_id IS NOT NULL").length,2);
    assert.equal(f.quota.status().chargedUnits,813);
    assert.deepEqual(f.calls(),{sourceCalls:11,destinationCalls:2});
   }
   assert.equal((await f.cycle.runOnce()).reason,"no_ready_job");
  }finally{f.close()}
 }
});
test("source failure, wrong sequence, invalid SRT and mismatched readback fail closed with no replay",async()=>{
 for(const options of [{failAt:"captions"},{skipDownload:true},{badSrt:true},{failStore:true},{badDigest:true},{denyPhase:"destination"}]){
  const f=fixture(options);try{
   const r=await f.cycle.runOnce();assert.equal(r.state,"blocked");
   assert.equal(f.queue.status().counts.unknown,1);assert.equal(f.queue.status().coveredVideos,0);
   assert.equal(f.quota.status().activeLease.status,"unknown");assert.equal(f.quota.status().chargedUnits,271);
   const calls=f.calls();assert.equal((await f.cycle.runOnce()).reason,"unknown_outcome_requires_evidence");assert.deepEqual(f.calls(),calls);
   if(options.failAt||options.skipDownload||options.badSrt||options.denyPhase)assert.equal(calls.destinationCalls,0);
  }finally{f.close()}
 }
});
test("file-backed restart after receipt staging or quota settlement completes locally, without duplicate source or upload",async()=>{
 for(const failAfterQuota of [false,true]){
  const dir=mkdtempSync(join(tmpdir(),"archive-combined-")),f=fixture({},join(dir,"cycle.sqlite"));try{
   if(failAfterQuota)f.queue.finishCombined=()=>{throw Error("synthetic_stop_after_quota")};
   else f.quota.settleFull=()=>{throw Error("synthetic_stop_after_stage")};
   const r=await f.cycle.runOnce();assert.equal(r.state,"blocked");
   assert.equal(f.queue.status().coveredVideos,0);assert.equal(f.queue.status().counts.unknown,1);
   const saved=f.queue.pendingCombined().saved;assert.ok(saved);assert.equal(JSON.stringify(saved).includes("synthetic"),false);
   assert.equal(f.quota.status().chargedUnits,271);
   assert.equal(f.quota.status().activeLease?.status??null,failAfterQuota?null:"started");
   f.reopen();f.state.authorized=false; // Reconciliation performs no acquisition.
   assert.equal((await f.cycle.runOnce()).outcome,"asset_verified");
   assert.equal(f.queue.status().coveredVideos,1);assert.equal(f.quota.status().activeLease,null);
   assert.deepEqual(f.calls(),{sourceCalls:4,destinationCalls:1});
  }finally{f.close();rmSync(dir,{recursive:true,force:true})}
 }
});
test("expired intent without reservation recovers; reserved but unstarted closes without charge",async()=>{
 for(const reserve of [false,true]){
  const f=fixture();try{
   f.queue.planCombined();const job=f.queue.claimNext("combined").job;
   if(reserve)f.quota.reserveFull({operationId:job.operationId,projectId,kind:"one_track",evidenceSha256:await f.cycle.binding(job)});
   assert.equal((await f.cycle.runOnce()).reason,"claim_in_progress");
   f.advance(QUEUE_LEASE_MS);
   assert.equal((await f.cycle.runOnce()).reason,reserve?"unused_reservation_closed":"unreserved_claim_recovered");
   assert.equal(f.quota.status().chargedUnits,0);assert.equal(f.quota.status().activeLease,null);
   assert.equal(f.queue.status().counts.unknown,0);assert.deepEqual(f.calls(),{sourceCalls:0,destinationCalls:0});
   assert.equal(f.queue.status().counts.queued,1);
   const next=f.queue.one("SELECT * FROM archive_queue_jobs WHERE state='queued'");
   if(reserve){assert.notEqual(next.operation_id,job.operationId);assert.equal(f.quota.fullOperationState(job.operationId).status,"closed_unused")}
   else assert.equal(next.operation_id,job.operationId);
   f.observe();assert.equal((await f.cycle.runOnce()).state,"verified");
   assert.deepEqual(f.calls(),{sourceCalls:4,destinationCalls:1});
  }finally{f.close()}
 }
});
test("combined result cannot be finalized without matching authoritative quota settlement",async()=>{
 const f=fixture();try{
  f.quota.settleFull=()=>{throw Error("synthetic_stop_after_stage")};
  await f.cycle.runOnce();const p=f.queue.pendingCombined(),op=p.job.operationId;
  assert.throws(()=>f.queue.finishCombined(op),/queue_combined_quota_mismatch/);
  assert.throws(()=>f.queue.stageCombined({...p.saved.payload,videoId:"b1234567890"},p.saved.evidenceSha256,p.saved.receiptSha256),/queue_combined_identity_mismatch/);
  assert.throws(()=>f.queue.stageCombined(p.saved.payload,p.saved.evidenceSha256,"3".repeat(64)),/queue_terminal_conflict/);
  assert.equal(f.queue.status().coveredVideos,0);
 }finally{f.close()}
});

test("actual fresh source read gives only the new copy its own deadline; earlier copies stay unchanged",async()=>{
 const f=fixture({newDeadline:true});try{
  assert.equal((await f.cycle.runOnce()).outcome,"asset_verified");
  const first=f.queue.one("SELECT * FROM archive_queue_jobs WHERE video_id=?",videoId);
  const secondVideo="b1234567890";
  f.queue.observeCatalog({observedUtc:iso(base),sourceExpiresUtc:iso(base+QUEUE_SOURCE_TTL_MS),videos:[{videoId:secondVideo,channelId:owner,privacyStatus:"private",durationSeconds:30}]});
  f.advance(86400000);f.observe();
  assert.equal((await f.cycle.runOnce()).outcome,"asset_verified");
  const second=f.queue.one("SELECT * FROM archive_queue_jobs WHERE video_id=?",secondVideo);
  assert.equal(second.expires_ms,base+QUEUE_SOURCE_TTL_MS);
  assert.equal(second.asset_expires_ms,base+86400000+QUEUE_SOURCE_TTL_MS);
  assert.deepEqual(f.queue.one("SELECT * FROM archive_queue_jobs WHERE video_id=?",videoId),first);
  assert.equal(f.queue.status().coveredVideos,2);
 }finally{f.close()}
});
test("invented source observation time cannot extend retention or write a destination",async()=>{
 const f=fixture({newDeadline:true,observationOffset:-1});try{
  f.advance(1000);f.observe();
  assert.equal((await f.cycle.runOnce()).reason,"combined_source_deadline_mismatch");
  assert.equal(f.calls().destinationCalls,0);assert.equal(f.queue.status().counts.unknown,1);
  assert.equal(f.queue.status().coveredVideos,0);
 }finally{f.close()}
});

test("newly observed source deadline controls future planning without rewriting the original job",async()=>{
 const f=fixture({newDeadline:true});try{
  f.advance(7*86400000);f.observe();
  assert.equal((await f.cycle.runOnce()).outcome,"asset_verified");
  const row=f.queue.one("SELECT * FROM archive_queue_jobs WHERE video_id=?",videoId);
  assert.equal(row.expires_ms,base+QUEUE_SOURCE_TTL_MS);
  assert.equal(row.result_expires_ms,base+7*86400000+QUEUE_SOURCE_TTL_MS);
  f.advance(17*86400000);
  const now=base+24*86400000;
  f.queue.observeCatalog({observedUtc:iso(now),sourceExpiresUtc:iso(now+QUEUE_SOURCE_TTL_MS),videos:[{videoId,channelId:owner,privacyStatus:"private",durationSeconds:30}]});
  assert.equal(f.queue.planCombined().length,0);
  f.advance(6*86400000);
  assert.equal(f.queue.planCombined().length,1);
  assert.deepEqual(f.queue.one("SELECT * FROM archive_queue_jobs WHERE operation_id=?",row.operation_id),row);
 }finally{f.close()}
});

test("targeted track absence settles only that track, preserving other verified data",async()=>{
 const f=fixture({outcome:"multiple_eligible_tracks",targetOutcome:"target_track_unavailable"});try{
  assert.equal((await f.cycle.runOnce()).outcome,"multiple_eligible_tracks");
  const first=await f.cycle.runOnce();assert.equal(first.outcome,"target_track_unavailable");assert.equal(first.unitsAttempted,52);
  assert.equal(f.queue.status().gaps,0);assert.equal(f.calls().destinationCalls,0);
  const rows=f.queue.rows("SELECT * FROM archive_queue_jobs WHERE kind='download' AND reason='target_track_unavailable'");
  assert.equal(rows.length,1);assert.ok([track,track2].includes(rows[0].track_sha256));
  f.state.options.targetOutcome="asset_verified";
  assert.equal((await f.cycle.runOnce()).outcome,"asset_verified");
  assert.equal(f.queue.status().coveredVideos,1);assert.equal(f.queue.status().counts.queued,0);
 }finally{f.close()}
});
test("target identity mismatch cannot create an asset or settle quota",async()=>{
 const f=fixture({outcome:"multiple_eligible_tracks"});try{
  await f.cycle.runOnce();const jobs=f.queue.rows("SELECT * FROM archive_queue_jobs WHERE kind='download' ORDER BY operation_id");
  // The queue picks by operation ID, so use the other target digest in the fake.
  const first=jobs[0];f.state.options.wrongTarget=first.track_sha256===track2;
  if(first.track_sha256===track){assert.equal((await f.cycle.runOnce()).outcome,"asset_verified");f.state.options.wrongTarget=true}
  assert.equal((await f.cycle.runOnce()).reason,"combined_source_target_mismatch");
  assert.equal(f.quota.status().activeLease.status,"unknown");
  assert.equal(f.queue.status().counts.unknown,1);
 }finally{f.close()}
});

test("temporary start gate failure returns proven unused job to queue under new identity",async()=>{
 const options={denyPhase:"start"},f=fixture(options);try{
  assert.equal((await f.cycle.runOnce()).state,"blocked");
  const old=f.queue.one("SELECT * FROM archive_queue_unused_retries");
  assert.ok(old);assert.equal(f.quota.fullOperationState(old.operation_id).status,"closed_unused");
  const replacement=f.queue.job(old.replacement_operation_id);
  assert.equal(replacement.state,"queued");assert.equal(f.quota.status().chargedUnits,0);
  assert.deepEqual(f.calls(),{sourceCalls:0,destinationCalls:0});
  assert.equal(f.queue.retryClosedUnusedFull(old.operation_id,projectId,old.evidence_sha256).replayed,true);
  delete options.denyPhase;
  assert.equal((await f.cycle.runOnce()).state,"verified");assert.equal(f.quota.status().chargedUnits,271);
  assert.deepEqual(f.calls(),{sourceCalls:4,destinationCalls:1});
 }finally{f.close()}
});
test("a started or unknown source attempt cannot be replaced by unused retry",async()=>{
 const f=fixture({failAt:"captions"});try{
  assert.equal((await f.cycle.runOnce()).state,"blocked");
  const pending=f.queue.pendingCombined(),op=pending.job.operationId,evidence=await f.cycle.binding(pending.job);
  assert.throws(()=>f.queue.retryClosedUnusedFull(op,projectId,evidence),/queue_unused_retry_not_proven/);
  assert.equal(f.queue.job(op).state,"unknown");assert.equal(f.queue.rows("SELECT * FROM archive_queue_unused_retries").length,0);
 }finally{f.close()}
});

test("expired staged receipt settles historical quota after restart but never grants fresh coverage or new track jobs",async()=>{
 for(const outcome of ["asset_verified","no_eligible_track","multiple_eligible_tracks"]){
  const dir=mkdtempSync(join(tmpdir(),"archive-expired-stage-")),f=fixture({outcome},join(dir,"cycle.sqlite"));try{
   f.quota.settleFull=()=>{throw Error("synthetic_stop_after_stage")};
   assert.equal((await f.cycle.runOnce()).state,"blocked");const p=f.queue.pendingCombined();assert.ok(p.saved);
   f.advance(QUEUE_SOURCE_TTL_MS);f.reopen();f.state.authorized=false;
   assert.throws(()=>f.queue.stageCombined(p.saved.payload,p.saved.evidenceSha256,p.saved.receiptSha256),/queue_source_evidence_invalid/);
   const r=await f.cycle.runOnce();assert.equal(r.state,"verified");assert.equal(r.historicalExpired,true);assert.equal(r.outcome,outcome);
   assert.equal(f.quota.status().activeLease,null);const prior=f.queue.one("SELECT * FROM quota_operations WHERE operation_id=?",p.job.operationId);
   assert.equal(prior.status,"success");assert.equal(prior.units,271);assert.equal(f.queue.status().coveredVideos,0);assert.equal(f.queue.status().counts.queued,0);
   assert.deepEqual(f.calls(),{sourceCalls:outcome==="asset_verified"?4:3,destinationCalls:outcome==="asset_verified"?1:0});
  }finally{f.close();rmSync(dir,{recursive:true,force:true})}
 }
});
test("tampered historical staged receipt never settles quota",async()=>{
 const f=fixture();try{
  const settle=f.quota.settleFull.bind(f.quota);f.quota.settleFull=()=>{throw Error("synthetic_stop_after_stage")};
  await f.cycle.runOnce();const p=f.queue.pendingCombined();f.advance(QUEUE_SOURCE_TTL_MS);f.quota.settleFull=settle;
  f.queue.sql.exec("UPDATE archive_queue_combined_receipts SET payload=? WHERE operation_id=?",JSON.stringify({...p.saved.payload,sourceExpiresUtc:iso(base+QUEUE_SOURCE_TTL_MS+1)}),p.job.operationId);
  assert.equal((await f.cycle.runOnce()).reason,"combined_saved_receipt_mismatch");assert.equal(f.quota.status().activeLease.status,"started");
  assert.deepEqual(f.calls(),{sourceCalls:4,destinationCalls:1});
 }finally{f.close()}
});
