import test from "node:test";
import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {createFullArchiveGitHubTransport} from "./cloud-archive.mjs";
import {createArchiveStoreVerified,createFullArchiveGitHubDestination} from "./archive-full-github-destination.mjs";
import {QUEUE_SOURCE_TTL_MS} from "./archive-queue.mjs";
import {DatabaseSync} from "node:sqlite";
import {ArchiveQueue} from "./archive-queue.mjs";
import {QuotaCoordinator} from "./quota-coordinator.mjs";
import {ArchiveConsentStore,CLOUD_CONSENT_PURPOSE,recordArchiveGoogleValidity,revokeArchiveConsent} from "./archive-consent.mjs";
import {FULL_ARCHIVE_POLICY,FULL_ARCHIVE_NOTICE_BINDING} from "./archive-full-notice.mjs";
import {assembleFullArchiveRuntime} from "./archive-full-runtime.mjs";
import {ArchiveFullRetention} from "./archive-full-retention.mjs";
import {assembleFullArchiveScheduled,runProductionFullArchiveTick,runArchiveScheduled} from "./archive-full-scheduled.mjs";
import {CRON,callFullScheduledTick} from "./cloud-archive.mjs";
const now=Date.parse("2026-12-05T13:00:00.000Z"),iso=n=>new Date(n).toISOString(),sha=v=>createHash("sha256").update(v).digest("hex");
const owner="owner",repository="owner/fixture",rid=17,aid=19,commit="a".repeat(40),grant="c".repeat(64),track="d".repeat(64);
const operationId="archive-q-12345678-1234-4123-8123-123456789abc",tag="archive-full-v1-12345678-1234-4123-8123-123456789abc";
const raw=new TextEncoder().encode("1\n00:00:00,000 --> 00:00:01,000\nsynthetic only\n");
const job={operationId,videoId:"a1234567890",kind:"combined",trackSha256:null,state:"claimed",observedUtc:iso(now),sourceExpiresUtc:iso(now+QUEUE_SOURCE_TTL_MS),claimUntilUtc:iso(now+600000)};
const args={job,raw,trackSha256:track,sha256:sha(raw),bytes:raw.length,cues:1,observedUtc:iso(now),sourceExpiresUtc:iso(now+QUEUE_SOURCE_TTL_MS)};
function fixture(o={}){
 const operationId=o.operationId??"archive-q-12345678-1234-4123-8123-123456789abc",tag="archive-full-v1-"+operationId.slice("archive-q-".length);
 const env={ARCHIVE_REPOSITORY:repository,ARCHIVE_GITHUB_TOKEN:"synthetic-only",archiveDestinationVerified:true,archiveRepositoryIdDigest:sha("12345")};
 const calls=[],writes=[],phases=[];let claimed=!!o.preexisting,release=null,asset=null,uploadedRaw=null,checks=0;
 const ref=()=>({ref:"refs/tags/"+tag,object:{type:"commit",sha:commit}});
 const json=Response.json,empty=status=>new Response(null,{status});
 const fetcher=async(u,init={})=>{
  const url=new URL(u),p=url.pathname,m=init.method??"GET";calls.push([url.hostname,m,p]);assert.equal(init.redirect,"manual");
  if(url.hostname==="release-assets.githubusercontent.com"){
   assert.equal(init.headers,undefined);assert.equal(m,"GET");return new Response(o.badRead?new Uint8Array([0]):uploadedRaw);
  }
  assert.ok(["api.github.com","uploads.github.com"].includes(url.hostname));assert.equal(init.headers.Authorization,"Bearer synthetic-only");
  if(m!=="GET")writes.push([m,p]);
  if(p==="/user")return json({login:o.otherOwner?"other":owner});
  if(p==="/repos/"+repository){checks++;return json({id:o.otherRepo?9:12345,full_name:repository,owner:{login:owner},private:!o.publicRepo&&!(o.publicAfter&&checks>=o.publicAfter),permissions:{push:true},default_branch:"main"})}
  if(p.endsWith("/collaborators"))return json(o.collaborators??[{login:owner}]);
  if(p.endsWith("/git/ref/tags/"+tag))return claimed?json(ref()):empty(404);
  if(p.endsWith("/git/ref/heads/main"))return json({ref:"refs/heads/main",object:{type:"commit",sha:commit}});
  if(p.endsWith("/git/refs")&&m==="POST"){assert.equal(claimed,false);assert.deepEqual(JSON.parse(init.body),{ref:"refs/tags/"+tag,sha:commit});claimed=true;return json(ref())}
  if(p.endsWith("/releases")&&m==="GET")return json(release?[release]:[]);
  if(p.endsWith("/releases")&&m==="POST"){assert.equal(release,null);release={...JSON.parse(init.body),id:rid};assert.equal(release.draft,true);assert.equal(release.name,tag);assert.equal(release.tag_name,tag);assert.equal(JSON.parse(release.body).phase,"intent");if(o.ambiguousCreate)return empty(502);return json(release)}
  if(p.endsWith("/releases/"+rid)&&m==="GET"){
   if(!release)return empty(404);
   return json(o.badFinalRead&&JSON.parse(release.body).phase==="verified"?{...release,tag_name:"untagged-fixture"}:release);
  }
  if(p.endsWith("/releases/"+rid+"/assets")&&m==="GET")return json(o.extraAsset&&asset?[asset,{...asset,id:999}]:asset?[asset]:[]);
  if(p.endsWith("/releases/"+rid+"/assets")&&m==="POST"){
   assert.equal(url.hostname,"uploads.github.com");assert.equal(url.searchParams.get("name"),"caption.srt");assert.equal(asset,null);
   assert.deepEqual(init.body,raw);uploadedRaw=init.body;asset={id:aid,name:"caption.srt",state:"uploaded",size:raw.length,digest:"sha256:"+sha(raw)};
   if(o.ambiguous)return empty(502);return json(asset);
  }
  if(p.endsWith("/releases/assets/"+aid)&&m==="GET"){
   if(!asset)return empty(404);
   if(init.headers.Accept!=="application/octet-stream")return json(asset);
   assert.equal(init.headers.Accept,"application/octet-stream");
   if(o.redirect||o.badRedirect)return new Response(null,{status:302,headers:{location:o.badRedirect?"https://evil.invalid/asset":"https://release-assets.githubusercontent.com/fixture"}});
   return new Response(o.badRead?new Uint8Array([0]):uploadedRaw);
  }
  if(p.endsWith("/releases/assets/"+aid)&&m==="DELETE"){assert.ok(asset);asset=null;if(o.failDeleteAsset){o.failDeleteAsset=false;return empty(502)}return empty(204)}
  if(p.endsWith("/releases/"+rid)&&m==="DELETE"){assert.ok(release);assert.equal(asset,null);release=null;if(o.failDeleteRelease){o.failDeleteRelease=false;return empty(502)}return empty(204)}
  if(p.endsWith("/releases/"+rid)&&m==="PATCH"){const update=JSON.parse(init.body);assert.equal(update.tag_name,tag);assert.equal(update.name,tag);assert.equal(update.draft,true);assert.equal(update.prerelease,false);release={...release,...update};return json(release)}
  throw Error("unexpected fixture request "+m+" "+p);
 };
 const authorize=async({job:j,phase})=>{assert.equal(j.operationId,operationId);phases.push(phase);if(phase===o.deny)return false;if(phase===o.changedGrant)return "e".repeat(64);return grant};
 const transport=createFullArchiveGitHubTransport(env,fetcher),store=createArchiveStoreVerified({transport,authorize,clock:()=>now});
 return {store,calls,writes,phases,env,fetcher,authorize,release:()=>release,asset:()=>asset,alterRelease:fn=>{release=fn(release)},alterAsset:fn=>{asset=fn(asset)},clearFinalReadFailure:()=>{o.badFinalRead=false},setBadRead:x=>{o.badRead=x}};
}
test("private full archive destination returns only receipt after exact draft, asset and readback",async()=>{
 for(const redirect of [false,true]){
  const f=fixture({redirect}),r=await f.store(args);
  assert.deepEqual(r,{operationId,videoId:job.videoId,trackSha256:track,releaseId:rid,assetId:aid,sha256:sha(raw),bytes:raw.length,receivedUtc:iso(now),assetExpiresUtc:args.sourceExpiresUtc});
  assert.equal(f.writes.length,4);const m=JSON.parse(f.release().body);assert.equal(m.phase,"verified");assert.equal(m.assetId,aid);assert.equal(m.consentGrantSha256,grant);assert.equal(m.claimCommitSha,commit);
  assert.equal(JSON.stringify(m).includes("synthetic only"),false);assert.equal(JSON.stringify(r).includes("synthetic only"),false);
 }
});
test("private repository identity, token owner, approved collaborators and verified binding are required before claim",async()=>{
 for(const o of [{publicRepo:true},{otherRepo:true},{otherOwner:true},{collaborators:[{login:owner},{login:"unapproved"}]}]){
  const f=fixture(o);await assert.rejects(()=>f.store(args));assert.equal(f.writes.length,0);
 }
 assert.throws(()=>createFullArchiveGitHubTransport({archiveDestinationVerified:false}),/full_destination_not_verified/);
 const f=fixture();await assert.rejects(()=>createFullArchiveGitHubDestination({env:f.env,authorize:f.authorize,fetcher:f.fetcher}),/full_destination_not_verified/);assert.equal(f.calls.length,0);
});
test("existing operation claim never triggers a second release or upload",async()=>{
 const f=fixture({preexisting:true});await assert.rejects(()=>f.store(args),/full_destination_claim_exists/);assert.equal(f.writes.length,0);
});
test("lost grant, privacy change and invalid input stop before later mutations",async()=>{
 for(const [o,maxWrites] of [[{deny:"claim"},0],[{deny:"upload"},2],[{changedGrant:"upload"},2],[{publicAfter:3},2],[{deny:"finish"},3]]){
  const f=fixture(o);await assert.rejects(()=>f.store(args));assert.equal(f.writes.length,maxWrites);
 }
 for(const a of [{...args,sha256:"b".repeat(64)},{...args,sourceExpiresUtc:iso(now+QUEUE_SOURCE_TTL_MS+1)},{...args,job:{...job,claimUntilUtc:iso(now)}},{...args,job:{...job,kind:"download",trackSha256:"f".repeat(64)}}]){
  const f=fixture();await assert.rejects(()=>f.store(a));assert.equal(f.calls.length,0);
 }
});
test("ambiguous upload, wrong bytes, unexpected assets or draft identity drift do not return receipt or replay",async()=>{
 for(const o of [{ambiguous:true},{badRead:true},{extraAsset:true},{badRedirect:true},{badFinalRead:true}]){
  const f=fixture(o);await assert.rejects(()=>f.store(args));const before=f.writes.length;await assert.rejects(()=>f.store(args),/full_destination_claim_exists/);assert.equal(f.writes.length,before);
  assert.equal(f.calls.some(x=>x[0]==="evil.invalid"),false);
  if(!o.badFinalRead)assert.equal(JSON.parse(f.release().body).phase,"intent");
 }
});

class TestStorage {
 constructor(){this.db=new DatabaseSync(":memory:");this.sql={exec:(q,...params)=>{
  if(!params.length&&!/^\s*(SELECT|PRAGMA)\b/i.test(q)){this.db.exec(q);return {toArray:()=>[]}}
  const s=this.db.prepare(q);if(/^\s*(SELECT|PRAGMA)\b/i.test(q)){const rows=s.all(...params);return {toArray:()=>rows,one:()=>{assert.equal(rows.length,1);return rows[0]}}}
  s.run(...params);return {toArray:()=>[]};
 }}}
 transactionSync(fn){this.db.exec("BEGIN IMMEDIATE");try{const result=fn();this.db.exec("COMMIT");return result}catch(e){this.db.exec("ROLLBACK");throw e}}
 close(){this.db.close()}
}
function runtimeFixture(o={}){
 let current=now;
 const channel="UC"+"a".repeat(22),grantId="12345678-1234-4123-8123-123456789abc",projectId="test-youtube-project",storage=new TestStorage();
 const observedUtc=iso(now-1000),sourceExpiresUtc=iso(now+QUEUE_SOURCE_TTL_MS-1000);
 const env={YOUTUBE_OWNER_CHANNEL_ID:channel,YOUTUBE_QUOTA_PROJECT_ID:projectId,ARCHIVE_FULL_DISPATCH_ENABLED:o.disabled?"false":"true",QUOTA_DISPATCH_ENABLED:"false",
  ARCHIVE_CONSENT_POLICY_VERSION:FULL_ARCHIVE_POLICY.version,ARCHIVE_CONSENT_POLICY_SHA256:FULL_ARCHIVE_POLICY.sha256,ARCHIVE_CONSENT_POLICY_URL:FULL_ARCHIVE_POLICY.url,ARCHIVE_CONSENT_POLICY_TEXT:FULL_ARCHIVE_NOTICE_BINDING,
  YOUTUBE_QUOTA_CONSOLE_OBSERVATION:JSON.stringify({projectId,source:"google_cloud_console",observedUtc,limitUnits:10000,usedUnits:0}),CLOCK:()=>current};
 if(o.oldNotice)env.ARCHIVE_CONSENT_POLICY_VERSION="archive-cloud-v3";
 const consentMap=new Map(),consentStorage={get:async k=>consentMap.get(k),put:async(k,v)=>consentMap.set(k,v),transaction:async f=>f(consentStorage)};
 const consent=new ArchiveConsentStore(consentStorage,env);
 env.ARCHIVE_CONSENT={idFromName:x=>x,get:()=>({fetch:r=>consent.fetch(r)})};
 if(!o.noConsent)consentMap.set(channel+"/"+grantId,{state:"accepted",purpose:CLOUD_CONSENT_PURPOSE,channel,grantId,version:FULL_ARCHIVE_POLICY.version,sha256:FULL_ARCHIVE_POLICY.sha256,policyUrl:FULL_ARCHIVE_POLICY.url,acceptedAt:now-1000,verifiedAt:now-1000});
 const quota=new QuotaCoordinator({storage},env),q=new ArchiveQueue(storage,channel,()=>current);
 q.observeCatalog({observedUtc,sourceExpiresUtc,videos:[{videoId:job.videoId,channelId:channel,privacyStatus:"private",durationSeconds:60}]});
 const [planned]=q.planCombined();const github=fixture({...o,operationId:planned.operationId});
 const transport=createFullArchiveGitHubTransport(github.env,github.fetcher);
 if(!o.noQuota)quota.observe({ownerVerification:"owner_grant_verified",ownerPrincipal:channel,projectId,source:"google_cloud_console",observedUtc,limitUnits:10000,usedUnits:0});
 let refreshes=0,sourceCalls=0;
 const ownerGrant={channel,grantId,getGoogleBearer:async options=>{
  assert.deepEqual(options,{requireFresh:true});refreshes++;
  assert.equal(quota.status().activeLease.status,"started");
  await recordArchiveGoogleValidity(env,channel,grantId,()=>current);
  return "Bearer synthetic-google-token";
 }};
 const fetcher=async(u,init)=>{
  sourceCalls++;assert.equal(init.method,"GET");assert.equal(init.headers.authorization,"Bearer synthetic-google-token");
  const url=new URL(u),path=url.pathname;assert.equal(url.origin,"https://www.googleapis.com");assert.equal(quota.status().activeLease.status,"started");
  if(path.endsWith("/channels"))return Response.json({items:[{id:channel,contentDetails:{relatedPlaylists:{uploads:"synthetic-uploads"}}}]});
  if(path.endsWith("/playlistItems"))return Response.json({items:[{contentDetails:{videoId:job.videoId},snippet:{channelId:channel,resourceId:{videoId:job.videoId}}}]});
  if(path.endsWith("/videos"))return Response.json({items:[{id:job.videoId,snippet:{channelId:channel},status:{privacyStatus:"private"},contentDetails:{duration:"PT1M"}}]});
  if(path.endsWith("/captions"))return Response.json({items:[{id:"synthetic-track",snippet:{videoId:job.videoId,language:"ru",trackKind:"ASR",status:"serving",isDraft:false}}]});
  if(path.endsWith("/captions/synthetic-track"))return new Response(raw);
  throw Error("unexpected source path");
 };
 const checkLifecycle=async({phase})=>!o.lifecycleBlocked&&phase!==o.denyLifecyclePhase;
 const runtime=assembleFullArchiveRuntime({quota,env,ownerGrant,transport,checkLifecycle,fetcher,clock:()=>current});
 const retention={maintain:()=>runtime.maintainRetention()};
 return {runtime,quota,github,retention,env,consentMap,channel,grantId,transport,ownerGrant,fetcher,clock:()=>current,advance:ms=>{current+=ms},counts:()=>({sourceCalls,refreshes}),close:()=>storage.close()};
}
test("full-policy owner grant, real adapters, durable SQLite queue and shared quota settle an end-to-end synthetic transfer",async()=>{
 const f=runtimeFixture();try{
  const r=await f.runtime.runOnce();assert.deepEqual(r,{state:"verified",outcome:"asset_verified",chargedUnits:271,unitsAttempted:252});
  assert.deepEqual(f.counts(),{sourceCalls:4,refreshes:1});assert.equal(f.github.writes.length,4);
  const row=f.runtime.queue.rows("SELECT * FROM archive_queue_jobs WHERE state='verified'")[0];
  assert.equal(row.asset_id,aid);assert.equal(JSON.parse(row.receipt_json).asset.sha256,sha(raw));assert.equal(f.quota.status().activeLease,null);
  assert.equal(f.runtime.status().coveredVideos,1);assert.equal((await f.runtime.runOnce()).reason,"no_ready_job");
  assert.deepEqual(f.counts(),{sourceCalls:4,refreshes:1});assert.equal(f.github.writes.length,4);
 }finally{f.close()}
});
test("real composed runtime refuses disabled dispatch, old notice, missing grant, lifecycle or quota and public destination before source",async()=>{
 for(const o of [{disabled:true},{oldNotice:true},{noConsent:true},{lifecycleBlocked:true},{noQuota:true},{publicRepo:true}]){
  const f=runtimeFixture(o);try{
   assert.equal((await f.runtime.runOnce()).state,"blocked");assert.deepEqual(f.counts(),{sourceCalls:0,refreshes:0});assert.equal(f.github.writes.length,0);
   assert.equal(f.runtime.status().coveredVideos,0);assert.equal(f.quota.status().chargedUnits,0);
  }finally{f.close()}
 }
});
test("composed runtime denies destination phase without releasing an uncertain source lease",async()=>{
 const f=runtimeFixture({denyLifecyclePhase:"destination_upload"});try{
  assert.equal((await f.runtime.runOnce()).state,"blocked");assert.deepEqual(f.counts(),{sourceCalls:4,refreshes:1});
  assert.equal(f.github.writes.length,2);assert.equal(f.quota.status().activeLease.status,"unknown");
  assert.equal((await f.runtime.runOnce()).reason,"unknown_outcome_requires_evidence");assert.equal(f.github.writes.length,2);
 }finally{f.close()}
});

test("verified expiry cleanup proves exact release and asset absence, without new YouTube calls or quota refund",async()=>{
 const f=runtimeFixture();try{
  assert.equal((await f.runtime.runOnce()).state,"verified");
  assert.deepEqual(await f.retention.maintain(),{healthy:true,reason:"retention_checked",purged:0,remaining:0});
  assert.equal(f.github.writes.length,4);
  f.advance(QUEUE_SOURCE_TTL_MS);
  assert.deepEqual(await f.retention.maintain(),{healthy:true,reason:"retention_checked",purged:1,remaining:0});
  assert.equal(f.github.asset(),null);assert.equal(f.github.release(),null);assert.equal(f.github.writes.length,6);
  const q=f.runtime.queue,row=q.rows("SELECT * FROM archive_queue_jobs")[0];
  assert.equal(row.reason,"expired_asset_absent");assert.equal(row.receipt_json,null);
  assert.equal(q.rows("SELECT * FROM archive_queue_combined_receipts").length,0);
  assert.equal(q.rows("SELECT * FROM quota_operations")[0].units,271);
  assert.equal(q.rows("SELECT * FROM quota_full_receipts").length,1);
  assert.deepEqual(f.counts(),{sourceCalls:4,refreshes:1});
  assert.equal((await f.retention.maintain()).purged,0);assert.equal(f.github.writes.length,6);
 }finally{f.close()}
});
test("uncertain delete is reconciled from exact remote absence before the next mutation",async()=>{
 for(const opt of [{failDeleteAsset:true},{failDeleteRelease:true}]){
  const f=runtimeFixture(opt);try{
   assert.equal((await f.runtime.runOnce()).state,"verified");f.advance(QUEUE_SOURCE_TTL_MS);
   const first=await f.retention.maintain();assert.equal(first.healthy,false);assert.equal(first.purged,0);
   assert.equal((await f.retention.maintain()).healthy,true);
   assert.equal(f.github.writes.filter(x=>x[0]==="DELETE").length,2);
   assert.equal(f.github.release(),null);assert.equal(f.github.asset(),null);
  }finally{f.close()}
 }
});
test("expired copy with inconsistent remote metadata or quota receipt is never deleted",async()=>{
 for(const kind of ["remote","asset","ledger"]){
  const f=runtimeFixture();try{
   assert.equal((await f.runtime.runOnce()).state,"verified");
   if(kind==="remote")f.github.alterRelease(r=>({...r,body:JSON.stringify({...JSON.parse(r.body),videoId:"b1234567890"})}));
   if(kind==="asset")f.github.alterAsset(a=>({...a,size:a.size+1}));
   if(kind==="ledger")f.runtime.queue.sql.exec("UPDATE quota_full_receipts SET evidence=?","invalid");
   f.advance(QUEUE_SOURCE_TTL_MS);
   assert.equal((await f.retention.maintain()).healthy,false);assert.equal(f.github.writes.filter(x=>x[0]==="DELETE").length,0);
  }finally{f.close()}
 }
});

test("positive exact-grant revocation purges verified copies before expiry without touching source or ledger charge",async()=>{
 const f=runtimeFixture();try{
  assert.equal((await f.runtime.runOnce()).state,"verified");
  const q=f.runtime.queue,copy=q.rows("SELECT * FROM archive_full_copy_bindings")[0];
  assert.equal(copy.grant_sha256,JSON.parse(f.github.release().body).consentGrantSha256);
  await revokeArchiveConsent(f.env,f.channel,f.grantId);
  assert.deepEqual(await f.retention.maintain(),{healthy:true,reason:"retention_checked",purged:1,remaining:0});
  assert.equal(f.github.release(),null);assert.equal(f.github.asset(),null);
  assert.equal(q.rows("SELECT * FROM archive_queue_jobs")[0].reason,"revoked_asset_absent");
  assert.equal(q.rows("SELECT * FROM archive_full_copy_bindings").length,0);
  assert.equal(q.rows("SELECT * FROM archive_full_purge_intents").length,0);
  assert.equal(f.quota.status().chargedUnits,271);
  assert.deepEqual(f.counts(),{sourceCalls:4,refreshes:1});
 }finally{f.close()}
});
test("early revocation cleanup persists exact intent and reconciles uncertain deletion even if consent store subsequently unavailable",async()=>{
 const f=runtimeFixture({failDeleteAsset:true});try{
  await f.runtime.runOnce();await revokeArchiveConsent(f.env,f.channel,f.grantId);
  assert.equal((await f.retention.maintain()).healthy,false);
  const q=f.runtime.queue;assert.equal(q.rows("SELECT * FROM archive_full_purge_intents")[0].reason,"consent_revoked");
  f.env.ARCHIVE_CONSENT=null;
  assert.equal((await f.retention.maintain()).healthy,true);assert.equal(f.github.writes.filter(x=>x[0]==="DELETE").length,2);
  assert.equal(q.rows("SELECT * FROM archive_queue_jobs")[0].reason,"revoked_asset_absent");
 }finally{f.close()}
});
test("missing consent service or remote grant mismatch never triggers early purge",async()=>{
 for(const mode of ["missing","mismatch"]){
  const f=runtimeFixture();try{
   await f.runtime.runOnce();
   if(mode==="missing")f.env.ARCHIVE_CONSENT=null;
   else{await revokeArchiveConsent(f.env,f.channel,f.grantId);f.github.alterRelease(r=>({...r,body:JSON.stringify({...JSON.parse(r.body),consentGrantSha256:"e".repeat(64)})}))}
   const result=await f.retention.maintain();assert.equal(result.healthy,false);
   assert.equal(f.github.writes.filter(x=>x[0]==="DELETE").length,0);assert.ok(f.github.asset());
  }finally{f.close()}
 }
});

test("read-only reconciliation recovers exact remotely verified copy after local receipt interruption without replay or refund",async()=>{
 const f=runtimeFixture({badFinalRead:true});try{
  const first=await f.runtime.runOnce();assert.equal(first.state,"blocked");
  assert.equal(f.quota.status().activeLease.status,"unknown");assert.equal(JSON.parse(f.github.release().body).phase,"verified");
  const q=f.runtime.queue,op=q.pendingCombined().job.operationId;
  assert.ok(q.expectedFullCopy(op));assert.equal(f.github.writes.length,4);
  f.github.clearFinalReadFailure();
  assert.deepEqual(await f.runtime.runOnce(),{state:"verified",outcome:"asset_verified",chargedUnits:271,unitsAttempted:252});
  assert.equal(f.github.writes.length,4);assert.deepEqual(f.counts(),{sourceCalls:4,refreshes:1});
  assert.equal(f.quota.status().activeLease,null);assert.equal(f.quota.status().chargedUnits,271);
  assert.equal(q.expectedFullCopy(op),null);assert.equal(q.rows("SELECT * FROM archive_full_reconciled_receipts").length,1);
  assert.equal(f.runtime.status().coveredVideos,1);
 }finally{f.close()}
});
test("unknown verified-copy recovery refuses changed draft, wrong bytes and revoked grant without replay",async()=>{
 for(const mode of ["draft","bytes","revoked"]){
  const f=runtimeFixture({badFinalRead:true});try{
   assert.equal((await f.runtime.runOnce()).state,"blocked");f.github.clearFinalReadFailure();
   if(mode==="draft")f.github.alterRelease(r=>({...r,body:JSON.stringify({...JSON.parse(r.body),videoId:"b1234567890"})}));
   if(mode==="bytes")f.github.setBadRead(true);
   if(mode==="revoked")await revokeArchiveConsent(f.env,f.channel,f.grantId);
   assert.equal((await f.runtime.runOnce()).state,"blocked");assert.equal(f.quota.status().activeLease.status,"unknown");
   assert.equal(f.github.writes.length,4);assert.deepEqual(f.counts(),{sourceCalls:4,refreshes:1});assert.equal(f.runtime.status().coveredVideos,0);
  }finally{f.close()}
 }
});

test("private scheduler composition never opens source grant without independent coverage and quota provider, but maintains copies",async()=>{
 const f=runtimeFixture();try{
  await f.runtime.runOnce();await revokeArchiveConsent(f.env,f.channel,f.grantId);
  const service=await assembleFullArchiveScheduled({quota:f.quota,env:f.env,transport:f.transport,clock:f.clock,fetcher:f.fetcher,openGrant:async()=>{throw Error("unexpected_grant_open")}});
  const before=f.counts();assert.equal((await service.tick()).reason,"scheduler_dispatch_disabled");
  assert.equal(f.github.asset(),null);assert.equal(f.github.release(),null);assert.deepEqual(f.counts(),before);
 }finally{f.close()}
});
test("actual runtime and shared scheduler compose catalog then caption under synthetic verified coverage, quota and journal-bound refresh",async()=>{
 const f=runtimeFixture();try{
  let opens=0,checks=0,observations=0;
  const service=await assembleFullArchiveScheduled({quota:f.quota,env:f.env,transport:f.transport,clock:f.clock,fetcher:f.fetcher,
   checkCoverage:async({projectId,ownerChannel})=>{checks++;assert.equal(projectId,f.env.YOUTUBE_QUOTA_PROJECT_ID);assert.equal(ownerChannel,f.channel);return true},
   observeQuota:async()=>{observations++},legacyHealthy:async()=>true,
   openGrant:async({admitRefresh})=>{opens++;assert.equal(await admitRefresh(),false);return {...f.ownerGrant,getGoogleBearer:async options=>{assert.equal(await admitRefresh(),true);return f.ownerGrant.getGoogleBearer(options)}}}
  });
  const first=await service.tick();assert.equal(first.state,"verified");assert.equal(first.kind,"catalog_page");assert.equal(first.scanComplete,true);
  assert.equal(f.quota.status().chargedUnits,22);assert.equal(f.github.writes.length,0);assert.deepEqual(f.counts(),{sourceCalls:3,refreshes:1});
  f.advance(5*60000);const second=await service.tick();assert.equal(second.state,"verified");assert.equal(second.kind,"one_track");
  assert.equal(f.quota.status().chargedUnits,293);assert.equal(f.github.writes.length,4);assert.deepEqual(f.counts(),{sourceCalls:7,refreshes:2});assert.equal(opens,1);assert.ok(checks>2);assert.equal(observations,0);
 }finally{f.close()}
});
test("private scheduled composition cannot refresh or transfer if legacy maintenance or coverage is unavailable",async()=>{
 for(const mode of ["legacy","coverage","observer","grant"]){
  const f=runtimeFixture();try{
   const service=await assembleFullArchiveScheduled({quota:f.quota,env:f.env,transport:f.transport,clock:f.clock,fetcher:f.fetcher,checkCoverage:async()=>mode!=="coverage",
    observeQuota:mode==="observer"?null:async()=>{},legacyHealthy:async()=>mode!=="legacy",
    openGrant:async()=>{if(mode==="grant")throw Error("synthetic");return f.ownerGrant}});
   assert.equal((await service.tick()).reason,"scheduler_dispatch_disabled");assert.deepEqual(f.counts(),{sourceCalls:0,refreshes:0});assert.equal(f.github.writes.length,0);
  }finally{f.close()}
 }
});
test("existing cron invokes private full maintenance even after legacy failure, sends no user data, rejects wrong schedule",async()=>{
 const calls=[],env={QUOTA_COORDINATOR:{idFromName:n=>n,get:id=>({fetch:async req=>{calls.push([id,req.url,req.method,req.body]);return Response.json({state:"idle",reason:"full_runtime_not_initialized"})}})}};
 assert.deepEqual(await runArchiveScheduled({cron:"wrong"},env),{state:"idle",reason:"unrecognized_archive_schedule"});
 await assert.rejects(()=>runArchiveScheduled({cron:CRON},env,{legacy:async()=>{throw Error("synthetic")}}),/legacy_maintenance_failed/);
 assert.deepEqual(calls,[["youtube-data-api-project-v1","https://quota.internal/full-scheduled","POST",null]]);
 assert.equal((await callFullScheduledTick(env)).state,"idle");
});

test("incomplete upload and ambiguous create are purged only after revoked consent and expired claim; original quota charge retained",async()=>{
 for(const opts of [{ambiguous:true},{ambiguousCreate:true},{denyLifecyclePhase:"destination_upload"},{badFinalRead:true}]){
  const f=runtimeFixture(opts);try{
   const first=await f.runtime.runOnce();assert.equal(first.state,"blocked");const q=f.runtime.queue,op=q.pendingCombined().job.operationId;
   assert.equal(q.incompleteFullIntents().length,1);
   // The first failure is an interrupted/inconsistent read, not permanent
   // remote identity corruption. Restore the exact authoritative readback.
   f.github.clearFinalReadFailure();
   await revokeArchiveConsent(f.env,f.channel,f.grantId);
   const before=f.github.writes.length;
   assert.equal((await f.retention.maintain()).healthy,false);assert.equal(f.github.writes.length,before);
   f.advance(11*60000);
   assert.deepEqual(await f.retention.maintain(),{healthy:true,reason:"retention_checked",purged:1,remaining:0});
   assert.equal(f.github.release(),null);assert.equal(f.github.asset(),null);
   assert.equal(q.job(op).reason,"incomplete_copy_absent");assert.equal(q.incompleteFullIntents().length,0);assert.equal(q.expectedFullCopy(op),null);
   assert.equal(q.rows("SELECT * FROM archive_full_abandoned_copies").length,1);assert.equal(f.quota.status().activeLease,null);
   assert.equal(f.quota.fullOperationState(op).status,"unknown");assert.equal(f.quota.status().chargedUnits,271);assert.deepEqual(f.counts(),{sourceCalls:4,refreshes:1});
  }finally{f.close()}
 }
});
test("incomplete destination cleanup never deletes changed metadata or unverified asset and never refunds quota",async()=>{
 for(const mode of ["body","asset","missing-digest"]){
  const f=runtimeFixture({ambiguous:true});try{
   await f.runtime.runOnce();await revokeArchiveConsent(f.env,f.channel,f.grantId);f.advance(11*60000);
   if(mode==="body")f.github.alterRelease(r=>({...r,body:JSON.stringify({...JSON.parse(r.body),videoId:"b1234567890"})}));
   else if(mode==="asset")f.github.alterAsset(a=>({...a,size:a.size+1}));
   else f.github.alterAsset(a=>({...a,digest:null}));
   const result=await f.retention.maintain();assert.equal(result.healthy,false);assert.equal(f.github.writes.filter(x=>x[0]==="DELETE").length,0);assert.equal(f.quota.status().activeLease.status,"unknown");assert.equal(f.quota.status().chargedUnits,271);
  }finally{f.close()}
 }
});
test("incomplete purge resumes after unknown delete from exact durable target without source or duplicate delete",async()=>{
 const f=runtimeFixture({ambiguous:true,failDeleteAsset:true});try{
  await f.runtime.runOnce();await revokeArchiveConsent(f.env,f.channel,f.grantId);f.advance(11*60000);
  assert.equal((await f.retention.maintain()).healthy,false);const i=f.runtime.queue.incompleteFullIntents()[0];assert.equal(i.purge_reason,"consent_revoked");assert.equal(i.purge_asset_id,aid);
  f.env.ARCHIVE_CONSENT=null;
  assert.equal((await f.retention.maintain()).healthy,true);assert.equal(f.github.writes.filter(x=>x[0]==="DELETE").length,2);assert.equal(f.quota.status().activeLease,null);
  assert.deepEqual(f.counts(),{sourceCalls:4,refreshes:1});
 }finally{f.close()}
});

test("metadata retention prunes expired catalog and terminal source data but preserves remote-copy evidence until verified removal",async()=>{
 const f=runtimeFixture();try{
  assert.equal((await f.runtime.runOnce()).state,"verified");
  const q=f.runtime.queue,op=q.rows("SELECT * FROM archive_queue_jobs")[0].operation_id;
  f.advance(QUEUE_SOURCE_TTL_MS);
  let result=f.runtime.pruneExpiredMetadata();
  assert.equal(result.queue.videos,1);assert.equal(result.queue.jobs,0);assert.ok(q.job(op));assert.equal(q.rows("SELECT * FROM archive_queue_combined_receipts").length,1);
  assert.equal((await f.retention.maintain()).purged,1);
  result=f.runtime.pruneExpiredMetadata();assert.equal(result.queue.jobs,1);assert.equal(q.job(op),null);
  assert.equal(q.rows("SELECT * FROM quota_operations").length,1);assert.equal(q.rows("SELECT * FROM quota_full_receipts").length,1);
  assert.equal(q.rows("SELECT * FROM archive_queue_combined_receipts").length,0);assert.deepEqual(f.counts(),{sourceCalls:4,refreshes:1});
 }finally{f.close()}
});
test("expired unresolved transfer retains exact recovery evidence and charged ledger",async()=>{
 const f=runtimeFixture({ambiguous:true});try{
  await f.runtime.runOnce();const q=f.runtime.queue,op=q.pendingCombined().job.operationId;
  f.advance(QUEUE_SOURCE_TTL_MS);
  const result=f.runtime.pruneExpiredMetadata();assert.equal(result.queue.unresolvedExpired,1);assert.equal(result.queue.jobs,0);
  assert.ok(q.job(op));assert.equal(q.incompleteFullIntents().length,1);assert.equal(f.quota.fullOperationState(op).status,"unknown");
 }finally{f.close()}
});
test("complete scan page cursors are pruned without losing the live catalogue or receipt hashes",async()=>{
 const f=runtimeFixture();try{
  await f.runtime.startCatalog();assert.equal((await f.runtime.runCatalogPage()).scanComplete,true);
  const r=f.runtime.pruneExpiredMetadata();assert.equal(r.catalog.pages,1);assert.equal(r.catalog.seen,0);
  assert.equal(f.runtime.catalogStatus().distinctVideos,1);assert.equal(f.runtime.catalogStatus().pages,1);
  assert.equal(f.runtime.queue.rows("SELECT * FROM quota_full_receipts").length,1);
  f.advance(QUEUE_SOURCE_TTL_MS);
  const later=f.runtime.pruneExpiredMetadata();assert.equal(later.catalog.seen,1);assert.equal(f.runtime.catalogStatus().distinctVideos,0);
  assert.equal(f.runtime.queue.rows("SELECT * FROM quota_full_receipts").length,1);
 }finally{f.close()}
});

test("expired staged verified copy is finalized only for exact retention, then removed without a source replay",async()=>{
 for(const afterQuota of [false,true]){
  const f=runtimeFixture();try{
   const queue=f.runtime.queue,settle=f.quota.settleFull.bind(f.quota),finish=queue.finishCombined.bind(queue);
   // The composed runtime owns the same SQLite store. Interrupt settlement
   // or finalization, then recreate its methods after the original TTL.
   if(afterQuota){
    // Inject via the shared prototype for the runtime's queue instance.
    queue.finishCombined=()=>{throw Error("synthetic_stop_after_quota")};
   }else f.quota.settleFull=()=>{throw Error("synthetic_stop_after_stage")};
   assert.equal((await f.runtime.runOnce()).state,"blocked");const op=queue.pendingCombined().job.operationId;
   f.advance(QUEUE_SOURCE_TTL_MS);f.quota.settleFull=settle;queue.finishCombined=finish;
   const service=await assembleFullArchiveScheduled({quota:f.quota,env:f.env,transport:f.transport,clock:f.clock,fetcher:f.fetcher});
   const result=await service.tick();assert.equal(result.kind,"caption_recovery");assert.equal(result.historicalExpired,true);assert.equal(result.state,"verified");
   assert.equal(f.github.release(),null);assert.equal(f.github.asset(),null);
   assert.equal(f.runtime.status().coveredVideos,0);assert.equal(f.quota.status().activeLease,null);
   assert.equal(queue.one("SELECT * FROM quota_operations WHERE operation_id=?",op).units,271);
   assert.equal(queue.rows("SELECT * FROM quota_full_receipts").length,1);
   assert.equal(queue.rows("SELECT * FROM archive_queue_combined_receipts").length,0);
   assert.deepEqual(f.counts(),{sourceCalls:4,refreshes:1});assert.equal(f.github.writes.filter(x=>x[0]==="DELETE").length,2);
  }finally{f.close()}
 }
});
