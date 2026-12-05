import test from "node:test";
import assert from "node:assert/strict";
import {DatabaseSync} from "node:sqlite";
import {mkdtempSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {ArchiveQueue,QUEUE_SOURCE_TTL_MS,QUEUE_LEASE_MS,QUEUE_RESERVATION_UNITS} from "./archive-queue.mjs";
const DAY=86400000,base=Date.parse("2026-12-05T13:00:00.000Z"),iso=n=>new Date(n).toISOString();
const owner="UC"+"a".repeat(22),other="UC"+"b".repeat(22),video="a1234567890",video2="b1234567890",track="1".repeat(64),track2="2".repeat(64),digest="f".repeat(64);
class Storage{
 constructor(path=":memory:"){
  this.db=new DatabaseSync(path);
  this.sql={exec:(q,...params)=>{
   if(!params.length&&!/^\s*(SELECT|PRAGMA)\b/i.test(q)){this.db.exec(q);return {toArray:()=>[]}}
   const s=this.db.prepare(q);
   if(/^\s*(SELECT|PRAGMA)\b/i.test(q))return {toArray:()=>s.all(...params)};
   s.run(...params);return {toArray:()=>[]};
  }};
 }
 transactionSync(f){this.db.exec("BEGIN IMMEDIATE");try{const r=f();this.db.exec("COMMIT");return r}catch(e){this.db.exec("ROLLBACK");throw e}}
 close(){this.db.close()}
}
const v=(videoId=video,patch={})=>({videoId,channelId:owner,privacyStatus:"private",durationSeconds:9000,...patch});
function fixture(path=":memory:"){
 let now=base,storage=new Storage(path),q=new ArchiveQueue(storage,owner,()=>now);
 return {get q(){return q},get storage(){return storage},get now(){return now},advance(ms){now+=ms},
  reopen(){storage.close();storage=new Storage(path);q=new ArchiveQueue(storage,owner,()=>now)},
  observe(videos=[v()],obs=now,expiry=obs+QUEUE_SOURCE_TTL_MS){return q.observeCatalog({observedUtc:iso(obs),sourceExpiresUtc:iso(expiry),videos})},
  close(){storage.close()}};
}
const inspected=(f,job,tracks=[track],patch={})=>({operationId:job.operationId,videoId:job.videoId,observedUtc:iso(f.now),sourceExpiresUtc:job.sourceExpiresUtc,trackSha256s:tracks,evidenceSha256:digest,...patch});
const verified=(f,job,patch={})=>({operationId:job.operationId,videoId:job.videoId,trackSha256:job.trackSha256,releaseId:123,assetId:456,sha256:digest,bytes:100,receivedUtc:iso(f.now),assetExpiresUtc:job.sourceExpiresUtc,...patch});
function setupTransfer(f,tracks=[track]){
 f.observe();const j=f.q.planInspections()[0];
 assert.equal(f.q.claimNext().job.operationId,j.operationId);
 const done=f.q.completeInspection(inspected(f,j,tracks));
 return done.enqueued;
}
test("catalog is owner-bound, atomic and deduplicated across privacy classes",()=>{
 const f=fixture();try{
  assert.deepEqual(f.observe([v(),v(video2,{privacyStatus:"unlisted"})]),{inserted:2,updated:0});
  assert.deepEqual(f.observe([v(),v(video2,{privacyStatus:"unlisted"})]),{inserted:0,updated:0});
  assert.throws(()=>f.observe([v("c1234567890"),v("d1234567890",{channelId:other})]),/catalog_item_invalid/);
  assert.throws(()=>f.observe([v(),v()]),/catalog_item_invalid/);
  assert.throws(()=>f.observe([v(video,{privacyStatus:"public"})]),/catalog_conflict/);
  assert.throws(()=>f.observe([v(video,{durationSeconds:0})]),/catalog_item_invalid/);
  assert.throws(()=>new ArchiveQueue(f.storage,other,()=>f.now),/owner_mismatch/);
  assert.equal(f.q.status().catalog,2);
  assert.equal(f.q.planInspections().length,2);
  assert.equal(f.q.planInspections().length,0);
 }finally{f.close()}
});
test("fresh source evidence is mandatory and newer catalog observations cannot extend queued deadlines",()=>{
 const f=fixture();try{
  assert.throws(()=>f.observe([v()],f.now+1),/source_evidence_invalid/);
  assert.throws(()=>f.observe([v()],f.now,f.now+QUEUE_SOURCE_TTL_MS+1),/source_evidence_invalid/);
  f.observe([v()],f.now,f.now+DAY);
  const first=f.q.enqueueInspection(video);f.advance(1000);
  f.observe();
  assert.equal(f.q.enqueueInspection(video).operationId,first.operationId);
  assert.equal(f.q.claimNext().job.sourceExpiresUtc,first.sourceExpiresUtc);
  assert.equal(f.q.claimNext().reason,"reconciliation_or_claim_pending");
 }finally{f.close()}
});
test("file-backed SQLite restart preserves claim; expiry blocks new work until exact reconciliation",()=>{
 const dir=mkdtempSync(join(tmpdir(),"archive-queue-")),f=fixture(join(dir,"queue.sqlite"));
 try{
  f.observe([v(),v(video2)]);f.q.planInspections();
  const first=f.q.claimNext().job;
  assert.equal(first.estimatedReservationUnits,QUEUE_RESERVATION_UNITS);
  f.reopen();
  assert.equal(f.q.claimNext().reason,"reconciliation_or_claim_pending");
  f.advance(QUEUE_LEASE_MS);f.reopen();
  assert.equal(f.q.status().counts.unknown,1);
  assert.equal(f.q.claimNext().reason,"reconciliation_or_claim_pending");
  assert.throws(()=>f.q.closeUnused({operationId:first.operationId,status:"closed_unused",chargedUnits:291,sourceJournal:[]}),/unused_receipt_invalid/);
  assert.throws(()=>f.q.closeUnused({operationId:first.operationId,status:"closed_unused",chargedUnits:0,sourceJournal:[{kind:"channels"}]}),/unused_receipt_invalid/);
  assert.equal(f.q.closeUnused({operationId:first.operationId,status:"closed_unused",chargedUnits:0,sourceJournal:[]}).state,"blocked");
  const next=f.q.claimNext().job;assert.notEqual(next.operationId,first.operationId);
  assert.equal(f.q.enqueueInspection(first.videoId).operationId,first.operationId);
 }finally{f.close();rmSync(dir,{recursive:true,force:true})}
});
test("inspection produces unique track work and download is prioritized ahead of further census",()=>{
 const f=fixture();try{
  f.observe([v(),v(video2)]);f.q.planInspections();
  const j=f.q.claimNext().job;
  assert.throws(()=>f.q.completeInspection(inspected(f,j,[track,track])),/inspection_receipt_invalid/);
  assert.throws(()=>f.q.completeInspection(inspected(f,j,["0".repeat(64)])),/inspection_receipt_invalid/);
  assert.throws(()=>f.q.completeInspection(inspected(f,j,[track],{videoId:j.videoId===video?video2:video})),/inspection_identity_mismatch/);
  const r=inspected(f,j,[track,track2]);
  const done=f.q.completeInspection(r);assert.equal(done.enqueued.length,2);
  assert.equal(f.q.completeInspection(r).replayed,true);
  assert.throws(()=>f.q.completeInspection({...r,evidenceSha256:track}),/terminal_conflict/);
  assert.throws(()=>f.q.completeInspection({...r,trackSha256s:[track]}),/terminal_conflict/);
  assert.equal(f.q.claimNext().job.kind,"download");
  assert.equal(f.q.status().catalog,2);
  assert.equal(f.q.status().coveredVideos,0);
 }finally{f.close()}
});
test("empty verified inspection is an explicit gap, not coverage; no claim on stale catalog",()=>{
 const f=fixture();try{
  f.observe();f.q.planInspections();
  const j=f.q.claimNext().job;
  assert.equal(f.q.completeInspection(inspected(f,j,[])).job.reason,"no_eligible_track");
  assert.equal(f.q.status().gaps,1);assert.equal(f.q.status().coveredVideos,0);
  f.advance(QUEUE_SOURCE_TTL_MS);
  assert.equal(f.q.status().gaps,0);assert.equal(f.q.status().freshCatalog,0);
  assert.throws(()=>f.q.enqueueInspection(video),/catalog_refresh_required/);
  assert.equal(f.q.claimNext().claimed,false);
 }finally{f.close()}
});
test("transfer requires exact identity, verified destination evidence and immutable deadline; unknown reconciliation is idempotent",()=>{
 const f=fixture();try{
  setupTransfer(f);
  const j=f.q.claimNext().job;f.q.markUnknown(j.operationId);
  assert.throws(()=>f.q.completeTransfer(verified(f,j,{trackSha256:track2})),/transfer_identity_mismatch/);
  assert.throws(()=>f.q.completeTransfer(verified(f,j,{assetExpiresUtc:iso(f.now+QUEUE_SOURCE_TTL_MS+1)})),/source_evidence_invalid/);
  assert.throws(()=>f.q.completeTransfer({...verified(f,j),caption:"not allowed"}),/transfer_receipt_invalid/);
  const r=verified(f,j);
  assert.equal(f.q.completeTransfer(r).state,"verified");
  assert.deepEqual(f.q.completeTransfer(r),f.q.completeTransfer(r));
  assert.throws(()=>f.q.completeTransfer({...r,bytes:101}),/terminal_conflict/);
  f.advance(1000);assert.throws(()=>f.q.completeTransfer({...r,receivedUtc:iso(f.now)}),/terminal_conflict/);
  assert.equal(f.q.status().coveredVideos,1);assert.equal(f.q.status().counts.unknown,0);
 }finally{f.close()}
});
test("refresh needs actual new catalog and track observations; preserves old receipt and flags old deadline",()=>{
 const f=fixture();try{
  setupTransfer(f);const old=f.q.claimNext().job;const r=verified(f,old);f.q.completeTransfer(r);
  f.advance(DAY);f.observe();
  assert.equal(f.q.planInspections().length,0);
  f.advance(23*DAY);f.observe();
  const scan=f.q.planInspections()[0];assert.ok(scan);
  assert.equal(f.q.claimNext().job.operationId,scan.operationId);
  const fresh=f.q.completeInspection(inspected(f,scan)).enqueued[0];
  assert.equal(fresh.kind,"refresh");
  assert.equal(f.q.claimNext().job.operationId,fresh.operationId);
  assert.throws(()=>f.q.completeTransfer(verified(f,fresh)),/destination_collision/);
  f.q.completeTransfer(verified(f,fresh,{releaseId:124,assetId:457}));
  assert.equal(f.q.status().coveredVideos,1);
  assert.deepEqual(f.q.retentionDue(),[{operationId:old.operationId,releaseId:123,assetId:456,expiresUtc:r.assetExpiresUtc,expired:false}]);
  f.advance(7*DAY);
  assert.equal(f.q.retentionDue()[0].expired,true);
  assert.equal(f.q.status().coveredVideos,1);
  assert.equal(f.q.claimNext().reason,"expired_asset_reconciliation_required");
  const proof={operationId:old.operationId,releaseId:123,assetId:456,status:"verified_absent",evidenceSha256:track};
  assert.throws(()=>f.q.confirmExpiredAssetAbsent({...proof,assetId:457}),/purge_identity_mismatch/);
  assert.equal(f.q.confirmExpiredAssetAbsent(proof).reason,"expired_asset_absent");
  assert.equal(f.q.confirmExpiredAssetAbsent(proof).reason,"expired_asset_absent");
  assert.equal(f.q.retentionDue().length,0);
  assert.equal(f.q.status().coveredVideos,1);
  assert.notEqual(f.q.claimNext().reason,"expired_asset_reconciliation_required");
 }finally{f.close()}
});
test("pause stops claims; expired pending tasks never start",()=>{
 const f=fixture();try{
  f.observe([v()],f.now,f.now+DAY);f.q.planInspections();
  f.q.setPaused(true);assert.equal(f.q.claimNext().reason,"paused");
  f.advance(DAY);f.q.setPaused(false);
  assert.equal(f.q.claimNext().reason,"no_ready_job");
  assert.equal(f.q.status().counts.blocked,1);
 }finally{f.close()}
});
test("full catalogue can be incrementally queued without counting metadata as archived content",()=>{
 const f=fixture();try{
  const all=Array.from({length:806},(_,i)=>v("q"+String(i).padStart(10,"0"),{privacyStatus:i<727?"private":i<745?"unlisted":"public"}));
  for(let i=0;i<all.length;i+=50)f.observe(all.slice(i,i+50));
  let count=0;for(;;){const page=f.q.planInspections();if(!page.length)break;count+=page.length}
  assert.equal(count,806);assert.equal(f.q.status().catalog,806);assert.equal(f.q.status().coveredVideos,0);
  assert.equal(f.q.status().counts.queued,806);
  assert.equal(f.q.claimNext().claimed,true);assert.equal(f.q.claimNext().claimed,false);
 }finally{f.close()}
});
