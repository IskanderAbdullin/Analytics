import test from "node:test";
import assert from "node:assert/strict";
import {DatabaseSync} from "node:sqlite";
import {ArchiveQueue,QUEUE_SOURCE_TTL_MS} from "./archive-queue.mjs";
import {QuotaCoordinator} from "./quota-coordinator.mjs";
import {ArchiveCatalogCycle} from "./archive-catalog-cycle.mjs";
const owner="UC"+"a".repeat(22),projectId="test-youtube-project",base=Date.parse("2026-12-05T13:00:00.000Z"),iso=n=>new Date(n).toISOString(),id=n=>"v"+String(n).padStart(10,"0");
class Storage{
 constructor(){this.db=new DatabaseSync(":memory:");this.sql={exec:(q,...params)=>{if(!params.length&&!/^\s*(SELECT|PRAGMA)\b/i.test(q)){this.db.exec(q);return {toArray:()=>[]}}const s=this.db.prepare(q);if(/^\s*(SELECT|PRAGMA)\b/i.test(q)){const rows=s.all(...params);return {toArray:()=>rows,one:()=>{assert.equal(rows.length,1);return rows[0]}}}s.run(...params);return {toArray:()=>[]}}}}
 transactionSync(fn){this.db.exec("BEGIN IMMEDIATE");try{const result=fn();this.db.exec("COMMIT");return result}catch(e){this.db.exec("ROLLBACK");throw e}}
}
function fixture(o={}){
 let now=base;
 const storage=new Storage(),queue=new ArchiveQueue(storage,owner,()=>now);
 const observedUtc=iso(now-1000),env={CLOCK:()=>now,YOUTUBE_QUOTA_PROJECT_ID:projectId,YOUTUBE_QUOTA_CONSOLE_OBSERVATION:JSON.stringify({projectId,source:"google_cloud_console",observedUtc,limitUnits:10000,usedUnits:0})};
 const quota=new QuotaCoordinator({storage},env);quota.observe({ownerVerification:"owner_grant_verified",ownerPrincipal:owner,projectId,source:"google_cloud_console",observedUtc,limitUnits:10000,usedUnits:0});
 let reads=0;
 const readPage=async(cursor,step)=>{
  reads++;const n=cursor===null?0:Number(cursor);
  const get=kind=>step(kind,async()=>{if(o.fail&&kind==="playlist_items")throw Error("catalog_synthetic_failure");return {httpStatus:200,value:null}});
  await get("channels");await get("playlist_items");await get("videos");
  const total=o.total??806,count=Math.min(50,total-n),videos=[],unresolved=[];
  for(let i=n;i<n+count;i++){if(i===total-1)unresolved.push({videoId:id(i),reason:"metadata_unavailable"});else videos.push({videoId:id(i),channelId:owner,privacyStatus:"private",durationSeconds:60})}
  return {outcome:"catalog_page_verified",observedUtc:iso(now),sourceExpiresUtc:iso(now+QUEUE_SOURCE_TTL_MS),cursor,nextCursor:n+count>=total?null:String(n+count),playlistRows:count,videos,unresolved};
 };
 const create=()=>new ArchiveCatalogCycle({queue,quota,projectId,admit:async()=>!o.denied,readPage});
 return {create,queue,quota,reads:()=>reads,advance:ms=>{now+=ms},close:()=>storage.db.close()};
}
test("durable 806-video scan completes across 17 page operations with exact denominator and shared quota",async()=>{
 const f=fixture();try{
  let c=f.create();assert.equal(await c.start(),true);
  for(let i=0;i<17;i++){assert.equal((await c.runOnce()).state,"verified");if(i===5)c=f.create()}
  assert.deepEqual(c.status(),{state:"complete",pages:17,distinctVideos:806,metadataReady:805,unresolved:1,pending:null});
  assert.equal(f.queue.status().catalog,805);assert.equal(f.reads(),17);assert.equal(f.quota.status().chargedUnits,17*22);assert.equal(f.quota.status().activeLease,null);
  assert.equal((await c.runOnce()).state,"idle");
 }finally{f.close()}
});
test("staged catalogue page resumes locally after settlement failure without replay",async()=>{
 const f=fixture({total:2});try{
  let c=f.create();await c.start();const settle=f.quota.settleFull.bind(f.quota);
  f.quota.settleFull=()=>{throw Error("synthetic_settlement_failure")};
  assert.equal((await c.runOnce()).state,"blocked");assert.equal(c.status().pending,"staged");
  f.quota.settleFull=settle;c=f.create();assert.equal((await c.runOnce()).scanComplete,true);
  assert.equal(f.reads(),1);assert.equal(c.status().distinctVideos,2);assert.equal(f.quota.status().chargedUnits,22);
 }finally{f.close()}
});
test("unknown catalogue call keeps the authoritative lease and cannot replay",async()=>{
 const f=fixture({fail:true});try{
  let c=f.create();await c.start();assert.equal((await c.runOnce()).state,"blocked");assert.equal(f.quota.status().activeLease.status,"unknown");
  c=f.create();assert.equal((await c.runOnce()).reason,"catalog_unknown_requires_evidence");assert.equal(f.reads(),1);assert.equal(c.status().pages,0);
 }finally{f.close()}
});

test("expired staged catalogue page retains charged receipt but resets scan without replaying old cursor",async()=>{
 const f=fixture({total:55});try{
  let c=f.create();await c.start();assert.equal((await c.runOnce()).state,"verified");assert.equal(c.status().pages,1);
  const settle=f.quota.settleFull.bind(f.quota);f.quota.settleFull=()=>{throw Error("synthetic_settlement_failure")};
  assert.equal((await c.runOnce()).state,"blocked");assert.equal(c.status().pending,"staged");
  const op=c.pending().operation_id;f.advance(QUEUE_SOURCE_TTL_MS);f.quota.settleFull=settle;c=f.create();
  assert.deepEqual(await c.runOnce(),{state:"deferred",reason:"catalog_expired_receipt_discarded",scanComplete:false,historicalExpired:true});
  assert.deepEqual(c.status(),{state:"idle",pages:0,distinctVideos:0,metadataReady:0,unresolved:0,pending:null});
  assert.equal(f.queue.rows("SELECT * FROM archive_catalog_pages").length,0);assert.equal(f.queue.rows("SELECT * FROM archive_catalog_seen").length,0);
  assert.equal(f.quota.status().activeLease,null);assert.equal(f.queue.one("SELECT * FROM quota_operations WHERE operation_id=?",op).units,22);
  assert.equal(f.queue.rows("SELECT * FROM quota_full_receipts").length,2);assert.equal(f.reads(),2);
  assert.equal(f.queue.status().freshCatalog,0);assert.equal((await c.runOnce()).reason,"catalog_scan_not_running");
 }finally{f.close()}
});
