import test from "node:test";
import assert from "node:assert/strict";
import {coordinatedOwnerStatus,validateSrt,validateRequest,cloudCall,maintainCloud,normalizeArchiveDestination,MARK,HEART,TAG,TAG2,TAG3,CRON,archiveTools} from "./cloud-archive.mjs";
import {DatabaseSync} from "node:sqlite";
import {createHash} from "node:crypto";
import {pilotRequestCanonical} from "./quota-pilot-activation.mjs";
import {ArchiveConsentStore,CLOUD_CONSENT_PURPOSE,configuredArchivePolicy,recordArchiveAcceptance,bindArchivePilot,archivePilotConsentState,verifyArchiveConsent,revokeArchiveConsent,recordArchiveGoogleValidity,beginArchiveProjectRevocation,finishArchiveProjectRevocation} from "./archive-consent.mjs";
import {PREVIOUS_ARCHIVE_POLICY,SEQUENTIAL_ARCHIVE_POLICY} from "./archive-sequential-policy.mjs";
import {QuotaCoordinator} from "./quota-coordinator.mjs";
const raw=new TextEncoder().encode("1\n00:00:00,000 --> 00:00:01,000\nfixture\n");
const now=Date.parse("2026-11-30T18:00:00Z"),clock=()=>now,videoId="a1234567890",channel="UC"+"a".repeat(22),track="fixture_track";
const hash=async s=>Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",typeof s==="string"?new TextEncoder().encode(s):s)),x=>x.toString(16).padStart(2,"0")).join("");
const args=async()=>({videoId,trackSha256:await hash(track),operation:"p3-download-"+(await hash(videoId+":"+track)).slice(0,32),sourceExpiresUtc:new Date(now+20*86400000).toISOString()});
class FakeSql {
 constructor(db){this.db=db}
 exec(query,...params){
  if(params.length===0&&!/^\s*(SELECT|PRAGMA)\b/i.test(query)){this.db.exec(query);return {toArray:()=>[],one:()=>{throw new Error("no_row")}}}
  const statement=this.db.prepare(query);
  if(/^\s*(SELECT|PRAGMA)\b/i.test(query)){
   const rows=statement.all(...params);
   return {toArray:()=>rows,one:()=>{assert.equal(rows.length,1);return rows[0]}};
  }
  statement.run(...params);return {toArray:()=>[],one:()=>{throw new Error("no_row")}};
 }
}
class FakeStorage {
 constructor(){this.db=new DatabaseSync(":memory:");this.sql=new FakeSql(this.db)}
 transactionSync(callback){this.db.exec("BEGIN IMMEDIATE");try{const value=callback();this.db.exec("COMMIT");return value}catch(e){this.db.exec("ROLLBACK");throw e}}
}
function fakeQuotaNamespace(trustedPatch={}){
 const storage=new FakeStorage();
 const coordinator=new QuotaCoordinator({storage},{CLOCK:clock,YOUTUBE_QUOTA_PROJECT_ID:"test-youtube-project",YOUTUBE_QUOTA_CONSOLE_OBSERVATION:JSON.stringify({projectId:"test-youtube-project",observedUtc:new Date(now-1000).toISOString(),limitUnits:10000,usedUnits:0,source:"google_cloud_console",...trustedPatch})});
 const stub={fetch:req=>coordinator.fetch(req)};
 return {idFromName:name=>name,get:id=>stub,coordinator};
}
const grantId="12345678-1234-4123-8123-123456789abc";
const policyEnv={ARCHIVE_CONSENT_POLICY_VERSION:"synthetic-v1",ARCHIVE_CONSENT_POLICY_SHA256:"a".repeat(64),ARCHIVE_CONSENT_POLICY_URL:"https://fixture.invalid/privacy"};
function fakeConsentNamespace(env,seed=true){
 const map=new Map(), storage={get:async k=>map.get(k),put:async(k,v)=>{map.set(k,v)},transaction:async f=>f(storage)};
 const s=new ArchiveConsentStore(storage,env);
 const policy=configuredArchivePolicy(env);
 if(seed)map.set(channel+"/"+grantId,{state:"accepted",purpose:CLOUD_CONSENT_PURPOSE,channel,grantId,version:policy.version,sha256:policy.sha256,policyUrl:policy.url,acceptedAt:now-1,verifiedAt:now-1});
 return {idFromName:x=>x,get:()=>({fetch:r=>s.fetch(r)}),map};
}
function fixture(opts={}){let claimed=opts.preexistingClaim===true,release=opts.preexistingRelease??null,asset=null,writes=0,yt=0,gh=0,heart=now;
 const env={...policyEnv,YOUTUBE_OWNER_CHANNEL_ID:channel,archiveConsentGrantId:grantId,ARCHIVE_REPOSITORY:"owner/fixture",ARCHIVE_GITHUB_TOKEN:"synthetic-only",QUOTA_COORDINATOR:fakeQuotaNamespace(opts.trustedObservation),QUOTA_DISPATCH_ENABLED:"true",YOUTUBE_QUOTA_PROJECT_ID:"test-youtube-project",OAUTH_KV:{get:async k=>k===HEART?String(heart):null,put:async(k,v)=>{heart=+v}}};
 const sha=s=>createHash("sha256").update(s).digest("hex");
 const expected={videoId,trackSha256:sha(track),operation:"p3-download-"+sha(videoId+":"+track).slice(0,32),sourceExpiresUtc:new Date(now+20*86400000).toISOString()};
 env.YOUTUBE_QUOTA_CONSOLE_OBSERVATION=JSON.stringify({projectId:"test-youtube-project",observedUtc:new Date(now-1000).toISOString(),limitUnits:10000,usedUnits:0,source:"google_cloud_console",...opts.trustedObservation});
 env.YOUTUBE_QUOTA_PILOT_AUTHORIZATION=JSON.stringify({projectId:"test-youtube-project",quotaObservedUtc:new Date(now-1000).toISOString(),expiresUtc:new Date(now+599000).toISOString(),coverageReviewSha256:"c".repeat(64),requestSha256:sha(pilotRequestCanonical(expected))});
 env.ARCHIVE_CONSENT=fakeConsentNamespace(env,!opts.noConsent);
 const fetcher=async(u,o={})=>{const url=new URL(u),p=url.pathname,m=o.method??"GET";assert.equal(o.redirect,"manual");
  if(url.hostname==="www.googleapis.com"){yt++;assert.equal(m,"GET");assert.equal(o.headers.authorization,"Bearer synthetic-google");if(opts.youtubeThrowPath===p)throw new Error("synthetic_timeout");if(p.endsWith("/channels"))return Response.json({items:[{id:channel}]});if(p.endsWith("/videos"))return Response.json({items:[{id:videoId,snippet:{channelId:channel},status:{privacyStatus:opts.private?"private":"public"},contentDetails:{duration:opts.duration??"PT18S"}}]});if(p.endsWith("/captions"))return Response.json({items:opts.emptyTracks?[]:[{id:opts.changedTrack?"fixture_new_track":track,snippet:{videoId,language:"ru",trackKind:"ASR",status:"serving",isDraft:false}}]});if(p.endsWith("/"+(opts.changedTrack?"fixture_new_track":track)))return new Response(opts.captionRaw??raw);throw Error("unexpected YouTube path")}
  gh++;assert.ok(["api.github.com","uploads.github.com"].includes(url.hostname));assert.equal(o.headers.Authorization,"Bearer synthetic-only");
  if(m==="GET"&&opts.failPath===p)return new Response(null,{status:404});
  if(m==="GET"&&p==="/user")return Response.json({login:opts.otherOwner?"other":"owner"});
  if(m==="GET"&&p==="/repos/owner/fixture")return opts.renamed?new Response(null,{status:404}):Response.json({id:12345,full_name:"owner/fixture",private:!opts.publicRepo,owner:{login:"owner"},permissions:{push:!opts.noPush},default_branch:"main"});
  if(m==="GET"&&p==="/repos/owner/fixture-"&&opts.renamed)return Response.json({id:opts.otherId?99999:12345,full_name:"owner/fixture-",private:true,owner:{login:"owner"},permissions:{push:true},default_branch:"main"});
  if(p.endsWith("/collaborators"))return Response.json(opts.collaborators??[{login:"owner"}]);
  if((p.endsWith("/git/ref/tags/"+TAG2)||p.endsWith("/git/ref/tags/"+TAG3))&&m==="GET")return new Response(null,{status:404});
  if(p.endsWith("/git/ref/tags/"+TAG)&&m==="GET"){if(opts.claimLookupStatus)return new Response(null,{status:opts.claimLookupStatus});if(!claimed)return new Response(null,{status:404});return Response.json(opts.badClaimIdentity?{ref:"refs/tags/unexpected",object:{sha:"a".repeat(40)}}:{ref:"refs/tags/"+TAG,object:{sha:"a".repeat(40),type:"commit"}})}
  if(p.endsWith("/git/ref/heads/main"))return Response.json({object:{sha:"a".repeat(40)}});
  if(p.endsWith("/git/refs")&&m==="POST"){if(claimed)return new Response(null,{status:422});claimed=true;writes++;return Response.json({ref:"refs/tags/"+TAG,object:{sha:"a".repeat(40)}})}
  if(p.endsWith("/releases")&&m==="GET"){
   if(opts.releasePages){const page=Number(url.searchParams.get("page")??"1");return Response.json(opts.releasePages[page-1]??(release?[release]:[]));}
   return Response.json(release?[release]:[]);
  }
  if(p.endsWith("/releases")&&m==="POST"){writes++;release={...JSON.parse(o.body),id:11};return Response.json(release)}
  if(p.endsWith("/releases/11")&&m==="PATCH"){release={...release,...JSON.parse(o.body)};return Response.json(release)}
  if(p.endsWith("/releases/11/assets")&&m==="POST"){writes++;asset={id:22,name:"caption.srt",size:o.body.length,state:"uploaded"};if(opts.ambiguous)return new Response(null,{status:503});return Response.json(asset)}
  if(p.endsWith("/releases/11/assets"))return Response.json(asset?[asset]:[]);
  if(p.endsWith("/releases/assets/22")&&m==="GET")return asset?new Response(opts.badRead?new Uint8Array([1]):raw):new Response(null,{status:404});
  if(p.endsWith("/releases/assets/22")&&m==="DELETE"){asset=null;return new Response(null,{status:204})}
  if(p.endsWith("/releases/11")&&m==="DELETE"){release=null;return new Response(null,{status:204})}
  if(p.endsWith("/releases/11")&&m==="GET")return release?Response.json(release):new Response(null,{status:404});
  throw Error("unexpected GitHub path "+p);
 };
 return {env,fetcher,quota:env.QUOTA_COORDINATOR.coordinator,stats:()=>({writes,yt,gh,release,asset,claimed}),setHeartbeat:t=>{heart=t}};
}
const observeQuota=(f,patch={})=>cloudCall("youtube_cloud_archive_quota_observe",{projectId:"test-youtube-project",observedUtc:new Date(now-1000).toISOString(),limitUnits:10000,usedUnits:0,confirm:"owner-observed-google-cloud-console",...patch},"Bearer synthetic-google",channel,f.env,f.fetcher,clock);
const run=(f,a)=>cloudCall("youtube_cloud_archive_one",a,"Bearer synthetic-google",channel,f.env,f.fetcher,clock);
test("SRT and timing",()=>{assert.equal(validateSrt(raw),1);assert.throws(()=>validateSrt(raw,500));assert.throws(()=>validateSrt(new TextEncoder().encode("<html>error</html>")))});
test("quota snapshot observation requires the configured exact Google Cloud project ID",async()=>{
 const f=fixture();
 await assert.rejects(()=>observeQuota(f,{projectId:"wrong-project"}),/quota_project_id_mismatch/);
 const g=fixture();
 delete g.env.YOUTUBE_QUOTA_PROJECT_ID;
 await assert.rejects(()=>observeQuota(g),/quota_project_identity_unconfigured/);
 assert.equal(f.stats().yt,0);
 assert.equal(g.stats().yt,0);
});
test("status blocks dispatch when the expected Google Cloud project ID is not configured",async()=>{
 const f=fixture();
 delete f.env.YOUTUBE_QUOTA_PROJECT_ID;
 const status=await cloudCall("youtube_cloud_archive_status",{},"Bearer synthetic-google",channel,f.env,f.fetcher,clock);
 assert.equal(status.quota.projectConfigured,false);
 assert.equal(status.dispatch,"quota_project_identity_unverified");
});
test("download requires separate fresh owner Console observation and no caller quota fields",async()=>{
 const f=fixture();await assert.rejects(async()=>run(f,await args()),/fresh_quota_observation_required/);assert.equal(f.stats().yt,0);
 const g=fixture();await assert.rejects(()=>observeQuota(g,{confirm:""}),/quota_console_confirmation_required/);assert.equal(g.stats().yt,0);
 const h=fixture();await assert.rejects(()=>observeQuota(h,{observedUtc:new Date(now-600001).toISOString()}),/quota_observation_stale/);assert.equal(h.stats().yt,0);
 const j=fixture();await observeQuota(j);const a=await args();a.exclusive=true;await assert.rejects(()=>run(j,a),/invalid_archive_request/);assert.equal(j.stats().yt,0);
 assert.equal(archiveTools.find(x=>x.name==="youtube_cloud_archive_one").inputSchema.properties.quotaUsed,undefined);
 assert.equal(archiveTools.find(x=>x.name==="youtube_cloud_archive_one").inputSchema.properties.exclusive,undefined);
});
test("private owner repo and live maintenance required",async()=>{const f=fixture({publicRepo:true});await observeQuota(f);await assert.rejects(async()=>run(f,await args()));assert.equal(f.quota.status().chargedUnits,0);assert.equal(f.stats().yt,0);const g=fixture();await observeQuota(g);g.setHeartbeat(now-3600000);await assert.rejects(async()=>run(g,await args()));assert.equal(g.stats().writes,0)});
test("direct byte transfer and no duplicate; no text in receipt",async()=>{const f=fixture(),a=await args();await observeQuota(f);const r=await run(f,a);assert.equal(r.verified,true);assert.equal(r.bytes,raw.length);assert.equal(r.unitsAttempted,252);assert.equal(r.sha256,await hash(raw));assert.ok(!("text" in r));await assert.rejects(()=>run(f,a));assert.equal(f.stats().yt,4);assert.equal(f.quota.status().chargedUnits,291);assert.equal(f.quota.status().activeLease,null)});
test("ambiguous YouTube source response marks unknown and never retries",async()=>{
 const f=fixture({youtubeThrowPath:"/youtube/v3/captions/"+track}),a=await args();
 await observeQuota(f);
 await assert.rejects(()=>run(f,a));
 assert.equal(f.stats().yt,4);
 assert.equal(f.quota.status().chargedUnits,291);
 assert.equal(f.quota.status().activeLease.status,"unknown");
 await assert.rejects(()=>run(f,a));
 assert.equal(f.stats().yt,4);
 assert.equal(f.quota.status().activeLease.operationId,a.operation);
});
test("unknown upload and wrong readback never retry",async()=>{for(const opts of [{ambiguous:true},{badRead:true}]){const f=fixture(opts),a=await args();await observeQuota(f);await assert.rejects(()=>run(f,a));await assert.rejects(()=>run(f,a));assert.equal(f.stats().yt,4);assert.equal(JSON.parse(f.stats().release.body).phase,"intent");assert.equal(f.quota.status().chargedUnits,291);assert.equal(f.quota.status().activeLease,null)}});
test("no private source access in one-shot pilot",async()=>{const f=fixture({private:true});await observeQuota(f);await assert.rejects(async()=>run(f,await args()));assert.equal(f.stats().yt,2);assert.equal(f.stats().asset,null);assert.equal(f.quota.status().chargedUnits,291);assert.equal(f.quota.status().activeLease.status,"unknown")} );
test("maintenance and explicit scoped purge",async()=>{const f=fixture();await observeQuota(f);await run(f,await args());await maintainCloud({cron:CRON},f.env,f.fetcher,clock);assert.ok(f.stats().asset);const r=await cloudCall("youtube_cloud_archive_purge",{confirm:"delete-cloud-pilot"},"Bearer synthetic-google",channel,f.env,f.fetcher,clock);assert.equal(r.purged,true);assert.equal(f.stats().release,null);assert.equal(f.stats().claimed,true);await assert.rejects(async()=>run(f,await args()));assert.equal(f.stats().yt,4)});
test("unconfigured status performs no network",async()=>{const r=await cloudCall("youtube_cloud_archive_status",{},"Bearer synthetic-google",channel,{},()=>{throw Error("no network")},clock);assert.equal(r.configured,false)});
test("status blocks a snapshot after the configured project identity changes",async()=>{
 const f=fixture();
 await observeQuota(f);
 f.env.YOUTUBE_QUOTA_PROJECT_ID="another-youtube-project";
 const status=await cloudCall("youtube_cloud_archive_status",{},"Bearer synthetic-google",channel,f.env,f.fetcher,clock);
 assert.equal(status.quota.projectConfigured,true);
 assert.equal(status.quota.snapshotProjectMatches,false);
 assert.equal(status.quota.snapshotFresh,false);
 assert.equal(status.dispatch,"quota_observation_required");
});
test("status reports stale Console snapshot as not dispatch-ready",async()=>{
 const f=fixture();
 await observeQuota(f);
 const later=now+600001;
 f.setHeartbeat(later);
 const status=await cloudCall("youtube_cloud_archive_status",{},"Bearer synthetic-google",channel,f.env,f.fetcher,()=>later);
 assert.equal(status.quota.snapshotFresh,false);
 assert.equal(status.dispatch,"quota_observation_required");
});


import core from "./worker.mjs";
test("cloud RPC is owner-bound, old discovery unchanged when disabled, and exposes no caption",async()=>{const req=(method,params)=>new Request("https://test.invalid/mcp",{method:"POST",headers:{authorization:"Bearer fake_test_token"},body:JSON.stringify({jsonrpc:"2.0",id:1,method,params})});const env={allowedChannel:channel,cloudArchiveEnv:{}};let r=await core.fetch(req("tools/list"),env);assert.deepEqual((await r.json()).result.tools.map(t=>t.name).sort(),[...["youtube_owner_channels","youtube_owner_uploads","youtube_owner_captions","youtube_owner_caption_download","youtube_owner_caption_census"],...archiveTools.map(t=>t.name)].sort());r=await core.fetch(req("tools/call",{name:"youtube_cloud_archive_status",arguments:{}}),env);assert.deepEqual(JSON.parse((await r.json()).result.content[0].text),{configured:false,dispatch:false});r=await core.fetch(req("tools/call",{name:"youtube_cloud_archive_status",arguments:{}}),{cloudArchiveEnv:{}});assert.equal((await r.json()).result.isError,true);r=await core.fetch(req("tools/call",{name:"youtube_owner_channels",arguments:{}}),{allowedChannel:channel,cloudArchiveEnv:fixture().env});assert.equal((await r.json()).result.isError,true)});

test("all-client coverage gate blocks dispatch even with a working coordinator",async()=>{
 const f=fixture();
 f.env.QUOTA_DISPATCH_ENABLED="false";
 const status=await cloudCall("youtube_cloud_archive_status",{},"Bearer synthetic-google",channel,f.env,f.fetcher,clock);
 assert.equal(status.dispatch,"all_client_coverage_unverified");
 await assert.rejects(async()=>run(f,await args()),/all_client_coverage_unverified/);
 assert.equal(f.stats().yt,0);
 assert.equal(f.stats().writes,0);
 assert.equal(f.quota.status().operations.length,0);
});
test("configured archive without coordinator fails closed and reports no dispatch",async()=>{
 const f=fixture();delete f.env.QUOTA_COORDINATOR;
 const status=await cloudCall("youtube_cloud_archive_status",{},"Bearer synthetic-google",channel,f.env,f.fetcher,clock);
 assert.equal(status.quotaCoordinatorConfigured,false);assert.equal(status.dispatch,false);
 await assert.rejects(()=>observeQuota(f),/quota_coordinator_unavailable/);
 assert.equal(f.stats().yt,0);assert.equal(f.stats().writes,0);
});
test("read-only status reports fixed diagnostic stage without leaking URLs or credentials",async()=>{for(const [failPath,stage] of [["/repos/owner/fixture","repository"],["/user","identity"],["/repos/owner/fixture/collaborators","collaborators"],["/repos/owner/fixture/releases","release_list"]]){const f=fixture({failPath});await assert.rejects(()=>cloudCall("youtube_cloud_archive_status",{},"Bearer synthetic-google",channel,f.env,f.fetcher,clock),{message:"github_"+stage+"_404"});assert.equal(f.stats().writes,0);assert.equal(f.stats().yt,0)}});

test("destination access diagnostics retain strict private and approved-collaborator gates",async()=>{
 const status=f=>cloudCall("youtube_cloud_archive_status",{},"Bearer synthetic-google",channel,f.env,f.fetcher,clock);
 for(const opts of [{publicRepo:true},{noPush:true}]){
  const f=fixture(opts);await assert.rejects(()=>status(f),{message:"archive_repository_access_mismatch"});assert.equal(f.stats().writes,0);assert.equal(f.stats().yt,0);
 }
 for(const collaborators of [[],[{login:"donshoute-lang"}],Array.from({length:100},()=>({login:"owner"}))]){
  const f=fixture({collaborators});await assert.rejects(()=>status(f),{message:"archive_collaborator_inventory_invalid"});assert.equal(f.stats().writes,0);assert.equal(f.stats().yt,0);
 }
 for(const extra of [{login:"unapproved"},null,{login:"donshoute-lang-extra"}]){
  const f=fixture({collaborators:[{login:"owner"},{login:"donshoute-lang"},extra]});await assert.rejects(()=>status(f),{message:"archive_collaborator_not_approved"});assert.equal(f.stats().writes,0);assert.equal(f.stats().yt,0);
 }
 const f=fixture({collaborators:[{login:"OWNER"},{login:"DONSHOUTE-LANG"}]});assert.equal((await status(f)).configured,true);assert.equal(f.stats().writes,0);assert.equal(f.stats().yt,0);
});
test("destination normalization permits only the exact approved identity and its canonical case",async()=>{const exact=await hash("Owner/Fixture-"),lower=await hash("owner/fixture-");for(const value of ["Owner/Fixture-","Owner/Fixture","owner/fixture"," Owner/Fixture-.git ","Owner/Fixture-/"]){const normalized=await normalizeArchiveDestination(value,exact,lower);assert.equal(normalized.toLowerCase(),"owner/fixture-")}for(const value of ["Owner/Other","Other/Fixture-","https://github.com/Owner/Fixture-","Owner/Fixture--","",null])assert.equal(await normalizeArchiveDestination(value,exact,lower),null)});
test("explicitly mismatched destination stops before any network operation",async()=>{const f=fixture();f.env.archiveDestinationVerified=false;await assert.rejects(()=>cloudCall("youtube_cloud_archive_status",{},"Bearer synthetic-google",channel,f.env,()=>{throw Error("network must not be reached")},clock),{message:"archive_repository_configuration_mismatch"});assert.equal(f.stats().writes,0);assert.equal(f.stats().yt,0)});

test("token owner must match before requesting private repository",async()=>{const f=fixture({otherOwner:true,failPath:"/repos/owner/fixture"});await assert.rejects(()=>cloudCall("youtube_cloud_archive_status",{},"Bearer synthetic-google",channel,f.env,f.fetcher,clock),{message:"github_token_owner_mismatch"});assert.equal(f.stats().writes,0);assert.equal(f.stats().yt,0)});

test("rename fallback uses only the same verified immutable repository ID",async()=>{for(const otherId of [false,true]){const f=fixture({renamed:true,otherId});f.env.archiveDestinationVerified=true;f.env.archiveDestinationAlternate="owner/fixture-";f.env.archiveRepositoryIdDigest=await hash("12345");const call=()=>cloudCall("youtube_cloud_archive_status",{},"Bearer synthetic-google",channel,f.env,f.fetcher,clock);if(otherId)await assert.rejects(call,{message:"archive_repository_identity_mismatch"});else assert.equal((await call()).phase,"not_uploaded");assert.equal(f.stats().writes,0);assert.equal(f.stats().yt,0)}});


test("caller marker, missing or wrong grant, absent/changed policy and unavailable consent fail before upstream",async()=>{
 const a=await args();
 for(const modify of [
  f=>{delete f.env.archiveConsentGrantId},
  f=>{f.env.archiveConsentGrantId="12345678-1234-4123-8123-123456789abd"},
  f=>{delete f.env.ARCHIVE_CONSENT},
  f=>{delete f.env.ARCHIVE_CONSENT_POLICY_URL},
  f=>{f.env.ARCHIVE_CONSENT_POLICY_SHA256="b".repeat(64)},
  f=>{f.env.ARCHIVE_CONSENT_POLICY_VERSION="synthetic-v2"},
  f=>{f.env.ARCHIVE_CONSENT_POLICY_URL="https://fixture.invalid/different"},
  f=>{f.env.YOUTUBE_OWNER_CHANNEL_ID="UC"+"b".repeat(22)},
  f=>{f.env.ARCHIVE_CONSENT.get=()=>({fetch:async()=>{throw new Error("offline")}})},
  f=>{f.env.ARCHIVE_CONSENT.map.set(channel+"/"+grantId,{state:"unknown"})},
 ]){
  const f=fixture();
  modify(f);
  await assert.rejects(()=>run(f,a),/owner_consent_required/);
  assert.equal(f.stats().yt,0);
  assert.equal(f.stats().gh,0);
  assert.equal(f.quota.status().chargedUnits,0);
 }
 const f=fixture({noConsent:true});
 await assert.rejects(()=>run(f,a),/owner_consent_required/);
 await assert.rejects(()=>run(f,{...a,consent:MARK}),/invalid_archive_request/);
 assert.equal(f.stats().gh,0);
});
test("trusted owner acceptance enables only its grant; revocation keeps that grant blocked",async()=>{
 const f=fixture({noConsent:true}),a=await args();
 await recordArchiveAcceptance(f.env,channel,grantId,configuredArchivePolicy(f.env),()=>now-1);
 await observeQuota(f);
 const result=await cloudCall("youtube_cloud_archive_consent_revoke",{confirm:"revoke-cloud-transfer-consent"},"Bearer synthetic-google",channel,f.env,f.fetcher,clock);
 assert.deepEqual(result,{revoked:true});
 await assert.rejects(()=>run(f,a),/owner_consent_required/);
 await assert.rejects(()=>recordArchiveAcceptance(f.env,channel,grantId,configuredArchivePolicy(f.env),()=>now),/archive_consent_unavailable/);
 assert.equal(f.stats().yt,0);
 assert.equal(f.stats().gh,0);
 assert.equal(f.quota.status().chargedUnits,0);
});
test("revocation after source acquisition but before upload stops the transfer boundary",async()=>{
 const f=fixture(),a=await args();
 await observeQuota(f);
 const fetcher=async (url,init)=>{
  const r=await f.fetcher(url,init);
  if(String(url).includes("/captions/"+track))await revokeArchiveConsent(f.env,channel,grantId);
  return r;
 };
 await assert.rejects(()=>cloudCall("youtube_cloud_archive_one",a,"Bearer synthetic-google",channel,f.env,fetcher,clock),/owner_consent_required/);
 assert.equal(f.stats().yt,4);assert.equal(f.stats().asset,null);
 assert.equal(JSON.parse(f.stats().release.body).phase,"intent");
});

test("dispatch refuses missing Worker project binding before any new reservation",async()=>{
 const f=fixture(),a=await args();
 await observeQuota(f);
 delete f.env.YOUTUBE_QUOTA_PROJECT_ID;
 await assert.rejects(()=>run(f,a),/quota_project_identity_unconfigured/);
 assert.equal(f.stats().yt,0);
 assert.equal(f.stats().writes,0);
 assert.equal(f.quota.status().chargedUnits,0);
});
test("dispatch rejects Worker/coordinator project mismatch without upstream writes",async()=>{
 const f=fixture(),a=await args();
 await observeQuota(f);
 f.env.YOUTUBE_QUOTA_PROJECT_ID="other-youtube-project";
 await assert.rejects(()=>run(f,a),/pilot_authorization_required/);
 assert.equal(f.stats().yt,0);
 assert.equal(f.stats().writes,0);
 assert.equal(f.quota.status().chargedUnits,0);
});

test("confirmed grant revocation triggers scheduled deletion of its exact pilot without Google",async()=>{
 const f=fixture();await observeQuota(f);await run(f,await args());
 const meta=JSON.parse(f.stats().release.body);
 assert.equal(meta.consentGrantSha256,await hash(channel+"/"+grantId));
 assert.ok(!f.stats().release.body.includes(grantId));
 await revokeArchiveConsent(f.env,channel,grantId);
 await maintainCloud({cron:CRON},f.env,f.fetcher,clock);
 assert.equal(f.stats().asset,null);assert.equal(f.stats().release,null);
 assert.equal(f.stats().yt,4);
});
test("revoking a different grant does not delete the bound pilot",async()=>{
 const f=fixture();await observeQuota(f);await run(f,await args());
 await revokeArchiveConsent(f.env,channel,"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa");
 await maintainCloud({cron:CRON},f.env,f.fetcher,clock);
 assert.ok(f.stats().asset);assert.ok(f.stats().release);
 assert.equal(f.stats().yt,4);
});
test("consent storage failure does not renew maintenance; expiry still purges",async()=>{
 const f=fixture();await observeQuota(f);await run(f,await args());
 f.env.ARCHIVE_CONSENT={idFromName:x=>x,get:()=>({fetch:async()=>new Response(null,{status:503})})};
 await assert.rejects(()=>maintainCloud({cron:CRON},f.env,f.fetcher,()=>now+1000),/archive_consent_unavailable/);
 assert.ok(f.stats().release);
 assert.equal(await f.env.OAUTH_KV.get(HEART),String(now));
 await maintainCloud({cron:CRON},f.env,f.fetcher,()=>now+30*86400000);
 assert.equal(f.stats().release,null);assert.equal(f.stats().asset,null);
});

test("pilot hard retention is seven days at most; cleanup begins one day earlier",async()=>{
 const f=fixture();await observeQuota(f);const r=await run(f,await args());
 assert.equal(Date.parse(r.expiresUtc),now+7*86400000);
 await maintainCloud({cron:CRON},f.env,f.fetcher,()=>now+6*86400000);
 assert.equal(f.stats().asset,null);assert.equal(f.stats().release,null);
 assert.equal(f.stats().yt,4);
});
test("missing or stale Google validity cannot create a pilot",async()=>{
 const f=fixture();await observeQuota(f);
 const c=f.env.ARCHIVE_CONSENT.map.get(channel+"/"+grantId);
 f.env.ARCHIVE_CONSENT.map.set(channel+"/"+grantId,{...c,verifiedAt:now-8*86400000});
 await assert.rejects(async()=>run(f,await args()),/archive_google_verification_required/);
 assert.equal(f.stats().yt,0);assert.equal(f.stats().writes,0);
});
test("project-wide stop blocks every existing grant and purges bound pilot after unknown outcome",async()=>{
 const f=fixture();await observeQuota(f);await run(f,await args());
 const another="aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
 await recordArchiveAcceptance(f.env,channel,another,configuredArchivePolicy(f.env),()=>now-1);
 const first=await beginArchiveProjectRevocation(f.env,channel,grantId,clock);
 assert.equal(first.started,true);
 assert.deepEqual(await beginArchiveProjectRevocation(f.env,channel,another,clock),{started:false,state:"pending"});
 await finishArchiveProjectRevocation(f.env,channel,first.operation,"unknown");
 await assert.rejects(()=>recordArchiveGoogleValidity(f.env,channel,another,clock),/archive_consent_unavailable/);
 await maintainCloud({cron:CRON},f.env,f.fetcher,clock);
 assert.equal(f.stats().asset,null);assert.equal(f.stats().release,null);
 assert.equal(f.stats().yt,4);
});


test("delegated Console observation stores distinct provenance without source calls",async()=>{
 const f=fixture({trustedObservation:{usedUnits:1,source:"google_cloud_console_owner_authorized_agent"}});
 const result=await observeQuota(f,{confirm:"owner-authorized-agent-observed-google-cloud-console",usedUnits:1});
 assert.equal(result.source,"google_cloud_console_owner_authorized_agent");
 assert.equal(f.quota.status().snapshot.source,result.source);
 assert.equal(f.stats().yt,0);assert.equal(f.stats().writes,0);
});
test("owner callback takes bootstrap lease before lookup and charges it on known completion",async()=>{
 const f=fixture();let calls=0;
 const result=await coordinatedOwnerStatus(f.env,async deadline=>{
  calls++;assert.ok(deadline>now);assert.equal(f.quota.status().activeLease.status,"started");
  return "owner_verified";
 },clock);
 assert.equal(result,"owner_verified");assert.equal(calls,1);
 assert.equal(f.quota.status().activeLease,null);assert.equal(f.quota.status().chargedUnits,20);
});
test("owner callback refuses lookup during transfer lease or unavailable coordinator",async()=>{
 const f=fixture();await observeQuota(f);
 const op="p3-download-aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
 f.quota.reserve({operationId:op,projectId:"test-youtube-project",clientId:"youtube-archive-owner",units:291});
 let calls=0;const lookup=async()=>{calls++;return "owner_verified"};
 assert.equal(await coordinatedOwnerStatus(f.env,lookup,clock),"owner_api_error");
 const noCoordinator={...f.env,QUOTA_COORDINATOR:null};
 assert.equal(await coordinatedOwnerStatus(noCoordinator,lookup,clock),"owner_api_error");
 assert.equal(calls,0);
});
test("owner callback ambiguous result blocks retry and retains charged lease",async()=>{
 const f=fixture();let calls=0;
 const lookup=async()=>{calls++;return "owner_api_error"};
 assert.equal(await coordinatedOwnerStatus(f.env,lookup,clock),"owner_api_error");
 assert.equal(f.quota.status().activeLease.status,"unknown");
 assert.equal(await coordinatedOwnerStatus(f.env,lookup,clock),"owner_api_error");
 assert.equal(calls,1);
});

test("partial archive configuration cannot bypass the shared bootstrap lease",async()=>{
 for(const env of [
  {YOUTUBE_QUOTA_PROJECT_ID:"test-youtube-project"},
  {ARCHIVE_REPOSITORY:"owner/fixture"},
  {ARCHIVE_GITHUB_TOKEN:"synthetic-only"},
  {QUOTA_DISPATCH_ENABLED:"true"},
  {QUOTA_DISPATCH_ENABLED:"false"},
  {YOUTUBE_QUOTA_CONSOLE_OBSERVATION:"{}"}
 ]){
  let calls=0;
  const result=await coordinatedOwnerStatus(env,async()=>{calls++;return "owner_verified";},clock);
  assert.equal(result,"owner_api_error");
  assert.equal(calls,0);
 }
});
test("partial quota configuration keeps legacy source RPC disabled",async()=>{
 const req=new Request("https://test.invalid/mcp",{method:"POST",headers:{authorization:"Bearer fake_test_token"},body:JSON.stringify({jsonrpc:"2.0",id:1,method:"tools/call",params:{name:"youtube_owner_channels",arguments:{}}})});
 const res=await core.fetch(req,{allowedChannel:channel,cloudArchiveEnv:{YOUTUBE_QUOTA_PROJECT_ID:"test-youtube-project"}});
 const body=await res.json();
 assert.equal(body.result.isError,true);
 assert.match(body.result.content[0].text,/Legacy YouTube calls paused/);
});

test("pilot activation cannot be replaced by caller assertions or a bare dispatch flag",async()=>{
 const f=fixture();await observeQuota(f);delete f.env.YOUTUBE_QUOTA_PILOT_AUTHORIZATION;
 const a=await args();
 await assert.rejects(()=>run(f,a),/pilot_authorization_required/);
 assert.equal(f.stats().yt,0);assert.equal(f.stats().writes,0);assert.equal(f.quota.status().chargedUnits,0);
});
test("pilot activation binds the exact request and expires with its quota observation",async()=>{
 const f=fixture();await observeQuota(f);const a=await args();
 await assert.rejects(()=>run(f,{...a,sourceExpiresUtc:new Date(now+19*86400000).toISOString()}),/pilot_request_not_authorized/);
 const later=now+599000;f.setHeartbeat(later);
 await assert.rejects(()=>cloudCall("youtube_cloud_archive_one",a,"Bearer synthetic-google",channel,f.env,f.fetcher,()=>later),/pilot_authorization_required/);
 assert.equal(f.stats().yt,0);assert.equal(f.stats().writes,0);assert.equal(f.quota.status().chargedUnits,0);
});

test("changed track is a charged terminal metadata outcome, with no content request or claim",async()=>{
 for(const opts of [{changedTrack:true},{emptyTracks:true}]){
  const f=fixture(opts),a=await args();await observeQuota(f);
  const receipt=await run(f,a);assert.equal(receipt.verified,false);assert.equal(receipt.sourceOutcome,"selected_track_changed");
  assert.equal(receipt.unitsAttempted,52);assert.equal(receipt.reservedUnits,291);
  assert.equal(f.stats().yt,3);assert.equal(f.stats().writes,0);assert.equal(f.stats().claimed,false);
  assert.equal(f.quota.status().activeLease,null);assert.equal(f.quota.status().chargedUnits,291);
  assert.equal(f.quota.status().operations[0].status,"terminal_no_content");
  if(opts.changedTrack){assert.equal(receipt.currentCandidate.trackSha256,await hash("fixture_new_track"));assert.notEqual(receipt.currentCandidate.operation,a.operation)}
  else assert.equal(receipt.currentCandidate,null);
  await assert.rejects(()=>run(f,a),/quota_operation_not_reservable/);assert.equal(f.stats().yt,3);
 }
});
test("metadata timeout is still unknown and cannot be relabelled as a terminal mismatch",async()=>{
 const f=fixture({youtubeThrowPath:"/youtube/v3/captions"}),a=await args();await observeQuota(f);
 await assert.rejects(()=>run(f,a),/synthetic_timeout/);
 assert.equal(f.quota.status().activeLease.status,"unknown");assert.equal(f.quota.status().chargedUnits,291);assert.equal(f.stats().writes,0);
});

test("after a terminal metadata mismatch a separately authorized new operation can transfer once",async()=>{
 const f=fixture({changedTrack:true}),a=await args();await observeQuota(f);
 const first=await run(f,a);assert.equal(first.verified,false);assert.equal(f.stats().claimed,false);
 const next={...a,...first.currentCandidate};
 const auth=JSON.parse(f.env.YOUTUBE_QUOTA_PILOT_AUTHORIZATION);
 auth.requestSha256=createHash("sha256").update(pilotRequestCanonical(next)).digest("hex");
 f.env.YOUTUBE_QUOTA_PILOT_AUTHORIZATION=JSON.stringify(auth);
 const second=await run(f,next);assert.equal(second.verified,true);assert.equal(f.stats().yt,7);
 assert.equal(f.quota.status().chargedUnits,582);assert.equal(f.quota.status().activeLease,null);
 assert.equal(f.quota.status().operations.length,2);assert.equal(f.stats().claimed,true);
 await assert.rejects(()=>run(f,next));assert.equal(f.stats().yt,7);
});
test("same-operation competing starts grant exactly one source executor",async()=>{
 const f=fixture({changedTrack:true}),a=await args();await observeQuota(f);
 const out=await Promise.allSettled([run(f,a),run(f,a)]);
 assert.equal(out.filter(x=>x.status==="fulfilled").length,1);
 assert.equal(f.stats().yt,3);assert.equal(f.quota.status().chargedUnits,291);
 assert.equal(f.quota.status().activeLease,null);assert.equal(f.stats().writes,0);
});

test("authenticated status reports redacted lease transition times without treating them as source evidence",async()=>{
 const f=fixture({youtubeThrowPath:"/youtube/v3/captions"}),a=await args();await observeQuota(f);
 await assert.rejects(()=>run(f,a),/synthetic_timeout/);
 const before=f.stats(),s=await cloudCall("youtube_cloud_archive_status",{},"Bearer synthetic-google",channel,f.env,f.fetcher,clock);
 assert.equal(s.quota.activeLease.status,"unknown");
 assert.equal(s.quota.activeLease.operationSha256,await hash(a.operation));
 assert.equal(s.quota.activeLease.reservedUnits,291);
 assert.equal(s.quota.activeLease.startedUtc,new Date(now).toISOString());
 assert.equal(s.quota.activeLease.settledUtc,new Date(now).toISOString());
 assert.equal(s.quota.activeLease.evidenceScope,"coordinator-source-journal");
 assert.deepEqual(s.quota.activeLease.sourceJournal.map(x=>[x.kind,x.httpStatus]),[["channels",200],["videos",200],["captions",null]]);
 assert.ok(!("operationId" in s.quota.activeLease));
 assert.equal(f.stats().yt,before.yt);assert.equal(f.stats().writes,before.writes);
 assert.equal(f.quota.status().activeLease.status,"unknown");
});

test("successful synthetic transfer persists only four bounded source steps",async()=>{
 const f=fixture(),a=await args();await observeQuota(f);
 const receipt=await run(f,a);assert.equal(receipt.verified,true);
 const journal=f.quota.sourceJournal(a.operation);
 assert.deepEqual(journal.map(s=>[s.kind,s.units,s.httpStatus]),[["channels",1,200],["videos",1,200],["captions",50,200],["caption_content",200,200]]);
 assert.ok(journal.every(s=>Object.keys(s).sort().join(",")==="completedUtc,httpStatus,kind,ordinal,startedUtc,units"&&s.completedUtc!==null));
 assert.equal(f.stats().yt,4);
});

test("existing empty draft and historical unknown remain unchanged before source access",async()=>{
 const a=await args(),old="p3-download-"+"b".repeat(32),projectId="test-youtube-project";
 const release={id:11,name:TAG,tag_name:TAG,draft:true,body:JSON.stringify({schema:MARK,phase:"intent",videoId,trackSha256:"a".repeat(64),expiresUtc:new Date(now+7*86400000).toISOString()})};
 for(const withLease of [false,true]){
  const f=fixture({preexistingClaim:true,preexistingRelease:release});await observeQuota(f);
  if(withLease){f.quota.reserve({projectId,operationId:old,clientId:"youtube-archive-owner",units:291});f.quota.transition({operationId:old,projectId},"started");f.quota.transition({operationId:old},"unknown")}
  await assert.rejects(()=>run(f,a),/existing_pilot_reconcile/);
  assert.equal(f.stats().yt,0);assert.equal(f.stats().writes,0);
  assert.equal(f.stats().claimed,true);assert.equal(f.stats().release.id,11);
  assert.equal(f.quota.status().chargedUnits,withLease?291:0);
  assert.equal(f.quota.status().activeLease?.status,withLease?"unknown":undefined);
 }
});
test("orphaned one-shot tag is detected before reservation or source access",async()=>{
 const f=fixture({preexistingClaim:true}),a=await args();await observeQuota(f);
 await assert.rejects(()=>run(f,a),/existing_pilot_claim_reconcile/);
 assert.equal(f.stats().yt,0);assert.equal(f.stats().writes,0);assert.equal(f.stats().claimed,true);
 assert.equal(f.stats().release,null);assert.equal(f.quota.status().chargedUnits,0);assert.equal(f.quota.status().activeLease,null);
});
test("uncertain one-shot claim read fails closed before source access",async()=>{
 for(const [opts,err] of [[{claimLookupStatus:403},/github_get_403/],[{claimLookupStatus:503},/github_get_503/],[{preexistingClaim:true,badClaimIdentity:true},/pilot_claim_identity_unverified/]]){
  const f=fixture(opts),a=await args();await observeQuota(f);
  await assert.rejects(()=>run(f,a),err);assert.equal(f.stats().yt,0);assert.equal(f.stats().writes,0);
  assert.equal(f.quota.status().chargedUnits,0);assert.equal(f.quota.status().activeLease,null);
 }
});

/* Synthetic two-generation destination tests; no live network or real archive data. */
async function generationFixture(opts={}){
 const captionRaw=opts.captionRaw??raw;
 const f=fixture({duration:opts.duration,emptyTracks:opts.emptyTracks,captionRaw,youtubeThrowPath:opts.youtubeThrowPath}),a=await args(),oldSha="a".repeat(40),oldId=11,oldOperation="p3-download-"+"b".repeat(32);
 const old={id:oldId,name:TAG,tag_name:TAG,draft:true,body:JSON.stringify({schema:MARK,phase:"intent",videoId,trackSha256:"c".repeat(64),expiresUtc:new Date(now+7*86400000).toISOString()})};
 const destination={generation:2,legacyClaimSha:oldSha,legacyReleaseBodySha256:await hash(old.body),legacyReleaseId:oldId};
 const auth=JSON.parse(f.env.YOUTUBE_QUOTA_PILOT_AUTHORIZATION);auth.destination={...destination,...opts.authorizationPatch};if(opts.expectedDurationSeconds!==undefined)auth.expectedDurationSeconds=opts.expectedDurationSeconds;f.env.YOUTUBE_QUOTA_PILOT_AUTHORIZATION=JSON.stringify(auth);
 const releases=new Map(opts.absentOld?[]:[[oldId,structuredClone(old)]]),tags=new Map(opts.absentClaim?[]:[[TAG,oldSha]]),assets=new Map();
 if(opts.oldHasAsset)assets.set(oldId,{id:22,name:"caption.srt",size:raw.length,state:"uploaded"});
 if(opts.oldRenamed)releases.get(oldId).tag_name="unmanaged";
 if(opts.changedBody)releases.get(oldId).body=JSON.stringify({...JSON.parse(old.body),expiresUtc:new Date(now+6*86400000).toISOString()});
 if(opts.existingV2Claim)tags.set(TAG2,oldSha);
 const original=f.fetcher;let writes=0;
 f.fetcher=async(u,o={})=>{
  const url=new URL(u),p=url.pathname,m=o.method??"GET",root="/repos/owner/fixture";
  if(url.hostname==="www.googleapis.com"){
   const result=await original(u,o);
   if(p.endsWith("/captions")&&opts.captionItems)return Response.json({items:opts.captionItems});
   return result;
  }
  if(p.startsWith(root+"/git/ref/tags/")&&m==="GET"){
   const tag=p.split("/").at(-1),sha=tags.get(tag);return sha?Response.json({ref:"refs/tags/"+tag,object:{sha,type:"commit"}}):new Response(null,{status:404});
  }
  if(p===root+"/git/refs"&&m==="POST"){const x=JSON.parse(o.body),tag=x.ref.split("/").at(-1);if(tags.has(tag))return new Response(null,{status:422});tags.set(tag,x.sha);writes++;return Response.json({ref:x.ref,object:{sha:x.sha}})}
  if(p===root+"/releases"&&m==="GET")return Response.json([...releases.values()]);
  if(p===root+"/releases"&&m==="POST"){const x=JSON.parse(o.body),r={...x,id:opts.createCollisionId??12};if(!opts.createCollisionId)releases.set(12,r);writes++;return Response.json(r)}
  const match=/^\/repos\/owner\/fixture\/releases\/(\d+)(\/assets)?$/.exec(p);
  if(match){const id=+match[1],r=releases.get(id);
   if(match[2]){if(m==="GET")return Response.json(assets.has(id)?[assets.get(id)]:[]);if(m==="POST"){assert.ok(r);const asset={id:23,name:"caption.srt",size:o.body.length,state:"uploaded",digest:"sha256:"+await hash(o.body)};assets.set(id,asset);writes++;return Response.json(asset)}}
   else {if(m==="GET"){const value=opts.releaseReadbackDrift&&r&&JSON.parse(r.body).phase==="verified"?{...r,tag_name:"untagged-fixture"}:r;return value?Response.json(value):new Response(null,{status:404})}if(m==="PATCH"){assert.ok(r);const patch=JSON.parse(o.body);if(opts.retagPartialUpdate&&!Object.hasOwn(patch,"tag_name"))patch.tag_name="untagged-fixture";Object.assign(r,patch);if(opts.patchWrongBody)r.body+=" ";if(opts.patchWrongName)r.name="unexpected";writes++;return Response.json(r)}if(m==="DELETE"){releases.delete(id);writes++;return new Response(null,{status:204})}}
  }
  const am=/^\/repos\/owner\/fixture\/releases\/assets\/(\d+)$/.exec(p);
  if(am){const id=+am[1],entry=[...assets].find(([,x])=>x.id===id);if(m==="GET")return entry?new Response(captionRaw):new Response(null,{status:404});if(m==="DELETE"){if(entry)assets.delete(entry[0]);writes++;return new Response(null,{status:204})}}
  return original(u,o);
 };
 return {f,a,old,oldOperation,releases,tags,assets,writes:()=>writes};
}
test("next generation cannot bypass the original unknown lease",async()=>{
 const g=await generationFixture(),{f,a,oldOperation}=g;await observeQuota(f);
 const projectId="test-youtube-project";f.quota.reserve({projectId,operationId:oldOperation,clientId:"youtube-archive-owner",units:291});f.quota.transition({operationId:oldOperation,projectId},"started");f.quota.transition({operationId:oldOperation},"unknown");
 const status=await cloudCall("youtube_cloud_archive_status",{},"Bearer synthetic-google",channel,f.env,f.fetcher,clock);assert.equal(status.dispatch,"quota_lease_busy");
 await assert.rejects(()=>run(f,a),/shared_executor_lease_busy/);
 assert.equal(f.stats().yt,0);assert.equal(g.writes(),0);assert.equal(f.quota.status().activeLease.operationId,oldOperation);assert.equal(f.quota.status().activeLease.status,"unknown");assert.equal(f.quota.status().chargedUnits,291);assert.equal(g.releases.size,1);assert.equal(g.tags.size,1);
});
test("next generation requires exact old claim, release identity, empty intent and unused new tag",async()=>{
 for(const [opts,err] of [[{absentClaim:true},/legacy_claim_identity_mismatch/],[{changedBody:true},/legacy_release_identity_mismatch/],[{oldHasAsset:true},/legacy_release_has_assets/],[{oldRenamed:true},/unexpected_pilot_release/],[{existingV2Claim:true},/existing_pilot_claim_reconcile/],[{authorizationPatch:{generation:3}},/pilot_authorization_required/],[{authorizationPatch:{legacyReleaseId:99}},/legacy_release_identity_mismatch/]]){
  const g=await generationFixture(opts);await observeQuota(g.f);
  await assert.rejects(()=>run(g.f,g.a),err);assert.equal(g.f.stats().yt,0);assert.equal(g.writes(),0);assert.equal(g.f.quota.status().chargedUnits,0);assert.equal(g.f.quota.status().activeLease,null);
 }
});
test("next generation can preserve old claim and release when global lease is free",async()=>{
 const g=await generationFixture(),{f,a}=g;await observeQuota(f);
 const status=await cloudCall("youtube_cloud_archive_status",{},"Bearer synthetic-google",channel,f.env,f.fetcher,clock);assert.equal(status.dispatch,"ready");
 const receipt=await run(f,a);assert.equal(receipt.verified,true);assert.equal(f.stats().yt,4);assert.equal(f.quota.status().chargedUnits,291);assert.equal(f.quota.status().activeLease,null);
 assert.deepEqual(g.releases.get(11),g.old);assert.equal(g.tags.get(TAG),"a".repeat(40));assert.ok(g.tags.has(TAG2));assert.equal(g.releases.get(12).tag_name,TAG2);assert.equal(JSON.parse(g.releases.get(12).body).generation,2);assert.equal(JSON.parse(g.releases.get(12).body).operationSha256,await hash(a.operation));assert.equal(g.assets.size,1);
 await assert.rejects(()=>run(f,a),/existing_pilot_reconcile/);assert.equal(f.stats().yt,4);
 // The preexisting singular explicit purge must not widen to two releases.
 await assert.rejects(()=>cloudCall("youtube_cloud_archive_purge",{confirm:"delete-cloud-pilot"},"Bearer synthetic-google",channel,f.env,f.fetcher,clock),/ambiguous_release/);assert.equal(g.releases.size,2);
 // Normal scheduled expiry covers both generations and preserves both historical claims.
 await maintainCloud({cron:CRON},f.env,f.fetcher,()=>now+8*86400000);
 assert.equal(g.releases.size,0);assert.equal(g.assets.size,0);assert.equal(g.tags.size,2);
});
test("next generation permits previously purged old draft only after exact id absence",async()=>{
 const g=await generationFixture({absentOld:true});await observeQuota(g.f);
 assert.equal((await run(g.f,g.a)).verified,true);assert.equal(g.releases.size,1);assert.ok(g.tags.has(TAG));assert.ok(g.tags.has(TAG2));assert.equal(g.f.stats().yt,4);
});
test("next generation cannot replay a prior terminal operation",async()=>{
 const g=await generationFixture();const {f,a}=g;await observeQuota(f);
 const projectId="test-youtube-project";f.quota.reserve({projectId,operationId:a.operation,clientId:"youtube-archive-owner",units:291});f.quota.transition({operationId:a.operation,projectId},"started");f.quota.transition({operationId:a.operation},"success");
 await assert.rejects(()=>run(f,a),/quota_operation_not_reservable/);assert.equal(f.stats().yt,0);assert.equal(g.writes(),0);assert.equal(f.quota.status().chargedUnits,291);
});

test("explicit purge addresses only the requested generation",async()=>{
 const g=await generationFixture(),{f,a}=g;await observeQuota(f);assert.equal((await run(f,a)).verified,true);
 const purgeFor=generation=>cloudCall("youtube_cloud_archive_purge",{confirm:"delete-cloud-pilot",generation},"Bearer synthetic-google",channel,f.env,f.fetcher,clock);
 await assert.rejects(()=>purgeFor(4),/delete_confirmation_required/);assert.equal(g.releases.size,2);
 assert.equal((await purgeFor(2)).purged,true);assert.deepEqual(g.releases.get(11),g.old);assert.equal(g.assets.size,0);assert.equal(g.tags.size,2);
 assert.equal((await purgeFor(2)).purged,false);assert.equal(g.releases.size,1);
 assert.equal((await purgeFor(1)).purged,true);assert.equal(g.releases.size,0);assert.equal(g.tags.size,2);
});
test("scheduled expiry removes due generation without deleting other not-yet-due data",async()=>{
 const g=await generationFixture(),{f,a}=g;await observeQuota(f);assert.equal((await run(f,a)).verified,true);
 // Synthetic legacy fixture's grant-less retention expires sooner; leave new release unchanged.
 const previous=g.releases.get(11);previous.body=JSON.stringify({...JSON.parse(previous.body),expiresUtc:new Date(now+2*86400000).toISOString()});
 const current=g.releases.get(12);const m=JSON.parse(current.body);
 // Confirm the generation-specific grant still exists before the scheduled run.
 assert.ok(m.consentGrantSha256);
 // The test clock at expiry of old intent is later than grant verification; refresh verification for the fixture.
 const at=now+86400000+1;
 await recordArchiveGoogleValidity(f.env,channel,grantId,()=>at);
 await maintainCloud({cron:CRON},f.env,f.fetcher,()=>at);
 assert.equal(g.releases.has(11),false);assert.equal(g.releases.has(12),true);assert.equal(g.assets.has(12),true);assert.equal(g.tags.size,2);
});

test("a failed legacy asset inventory cannot strand a separately due generation",async()=>{
 const g=await generationFixture(),{f,a}=g;await observeQuota(f);assert.equal((await run(f,a)).verified,true);
 const original=f.fetcher;f.fetcher=async(u,o)=>new URL(u).pathname.endsWith("/releases/11/assets")?new Response(null,{status:503}):original(u,o);
 let heartbeatWrites=0;f.env.OAUTH_KV.put=async()=>{heartbeatWrites++};
 await assert.rejects(()=>maintainCloud({cron:CRON},f.env,f.fetcher,()=>now+8*86400000),/github_get_503/);
 assert.equal(g.releases.has(11),true);assert.equal(g.releases.has(12),false);
 assert.equal(g.assets.size,0);assert.equal(g.tags.size,2);assert.equal(heartbeatWrites,0);
});
test("an unavailable legacy grant cannot strand a separately expired generation",async()=>{
 const g=await generationFixture(),{f,a}=g;await observeQuota(f);assert.equal((await run(f,a)).verified,true);
 const old=g.releases.get(11);old.body=JSON.stringify({...JSON.parse(old.body),consentGrantSha256:"b".repeat(64),expiresUtc:new Date(now+7*86400000).toISOString()});
 const current=g.releases.get(12);current.body=JSON.stringify({...JSON.parse(current.body),expiresUtc:new Date(now+2*86400000).toISOString()});
 let heartbeatWrites=0;f.env.OAUTH_KV.put=async()=>{heartbeatWrites++};
 await assert.rejects(()=>maintainCloud({cron:CRON},f.env,f.fetcher,()=>now+2*86400000),/archive_pilot_consent_binding_unverified/);
 assert.equal(g.releases.has(11),true);assert.equal(g.releases.has(12),false);assert.equal(g.assets.size,0);assert.equal(heartbeatWrites,0);
});
test("a failed second-generation purge reports error without renewing maintenance after other cleanup",async()=>{
 const g=await generationFixture(),{f,a}=g;await observeQuota(f);assert.equal((await run(f,a)).verified,true);
 const original=f.fetcher;f.fetcher=async(u,o)=>new URL(u).pathname.endsWith("/releases/12")&&o?.method==="DELETE"?new Response(null,{status:503}):original(u,o);
 let heartbeatWrites=0;f.env.OAUTH_KV.put=async()=>{heartbeatWrites++};
 await assert.rejects(()=>maintainCloud({cron:CRON},f.env,f.fetcher,()=>now+8*86400000),/github_delete_503/);
 assert.equal(g.releases.has(11),false);assert.equal(g.releases.has(12),true);
 assert.equal(g.assets.size,0);assert.equal(g.tags.size,2);assert.equal(heartbeatWrites,0);
});

test("separate generation-two administrative authorization allows the exact 23-second pilot",async()=>{
 const g=await generationFixture({duration:"PT23S",expectedDurationSeconds:23});await observeQuota(g.f);
 const receipt=await run(g.f,g.a);assert.equal(receipt.verified,true);assert.equal(g.f.stats().yt,4);assert.equal(g.f.quota.status().activeLease,null);
 assert.equal(g.f.quota.status().chargedUnits,291);assert.deepEqual(g.releases.get(11),g.old);assert.equal(g.assets.size,1);
});
test("completed public duration mismatch stops before tracks and leaves no global lease or claim",async()=>{
 for(const opts of [{duration:"PT23S"},{duration:"PT40S",expectedDurationSeconds:23},{duration:"PT23S",expectedDurationSeconds:40}]){
  const g=await generationFixture(opts);await observeQuota(g.f);const r=await run(g.f,g.a);
  assert.equal(r.verified,false);assert.equal(r.sourceOutcome,"public_pilot_duration_changed");assert.equal(r.unitsAttempted,2);
  assert.equal(g.f.stats().yt,2);assert.equal(g.writes(),0);assert.equal(g.tags.size,1);assert.equal(g.f.quota.status().activeLease,null);
  assert.equal(g.f.quota.status().chargedUnits,291);assert.equal(g.f.quota.status().operations[0].status,"terminal_no_content");
  await assert.rejects(()=>run(g.f,g.a),/quota_operation_not_reservable/);assert.equal(g.f.stats().yt,2);
 }
});
test("invalid duration metadata cannot be mistaken for a terminal duration mismatch",async()=>{
 const g=await generationFixture({duration:"malformed",expectedDurationSeconds:23});await observeQuota(g.f);
 await assert.rejects(()=>run(g.f,g.a),/invalid_video_duration/);
 assert.equal(g.f.quota.status().activeLease.status,"unknown");assert.equal(g.writes(),0);
});


test("exact 40-second pilot validates and reads back a cue beyond the prior duration",async()=>{
 const captionRaw=new TextEncoder().encode("1\n00:00:39,000 --> 00:00:39,900\nfixture\n");
 const g=await generationFixture({duration:"PT40S",expectedDurationSeconds:40,captionRaw});await observeQuota(g.f);
 const receipt=await run(g.f,g.a);assert.equal(receipt.verified,true);assert.equal(g.f.stats().yt,4);
 assert.equal(g.f.quota.status().chargedUnits,291);assert.equal(g.f.quota.status().activeLease,null);
 assert.deepEqual(g.releases.get(11),g.old);assert.equal(g.assets.size,1);assert.equal(g.assets.get(12).size,captionRaw.length);
 await assert.rejects(()=>run(g.f,g.a),/existing_pilot_reconcile/);assert.equal(g.f.stats().yt,4);
});
test("40-second empty eligible-track result retains charge, releases lease and cannot replay",async()=>{
 const g=await generationFixture({duration:"PT40S",expectedDurationSeconds:40,emptyTracks:true});await observeQuota(g.f);
 const result=await run(g.f,g.a);
 assert.deepEqual(result,{verified:false,sourceOutcome:"selected_track_changed",unitsAttempted:52,reservedUnits:291,eligibleTrackCount:0,currentCandidate:null});
 assert.equal(g.f.stats().yt,3);assert.equal(g.writes(),0);assert.equal(g.tags.size,1);assert.equal(g.assets.size,0);
 assert.deepEqual(g.releases.get(11),g.old);assert.equal(g.f.quota.status().activeLease,null);assert.equal(g.f.quota.status().chargedUnits,291);
 assert.equal(g.f.quota.status().operations[0].status,"terminal_no_content");
 await assert.rejects(()=>run(g.f,g.a),/quota_operation_not_reservable/);assert.equal(g.f.stats().yt,3);
});

async function inspectionFixture(opts={}){
 const g=await generationFixture({duration:"PT40S",expectedDurationSeconds:40,...opts});
 g.a.operation="p3-inspect-"+(await hash(g.a.videoId+":"+g.a.trackSha256)).slice(0,32);
 const auth=JSON.parse(g.f.env.YOUTUBE_QUOTA_PILOT_AUTHORIZATION);
 auth.requestSha256=await hash(pilotRequestCanonical(g.a));g.f.env.YOUTUBE_QUOTA_PILOT_AUTHORIZATION=JSON.stringify(auth);
 return g;
}
test("metadata inspection never downloads an eligible selected track or writes a destination",async()=>{
 const g=await inspectionFixture();await observeQuota(g.f);const r=await run(g.f,g.a);
 assert.equal(r.verified,false);assert.equal(r.sourceOutcome,"metadata_inspected");assert.equal(r.unitsAttempted,52);
 assert.deepEqual(r.diagnostics,{totalTracks:1,selectedTrackPresent:true,rejected:{language:0,kind:0,status:0,draft:0},tracks:[{trackSha256:g.a.trackSha256,language:"ru",trackKind:"ASR",status:"serving",isDraft:false}],truncated:false});
 assert.equal(r.eligibleTrackCount,1);assert.match(r.currentCandidate.operation,/^p3-download-/);
 assert.equal(g.f.stats().yt,3);assert.equal(g.writes(),0);assert.equal(g.assets.size,0);assert.equal(g.tags.size,1);
 assert.deepEqual(g.releases.get(11),g.old);assert.equal(g.f.quota.status().chargedUnits,291);assert.equal(g.f.quota.status().activeLease,null);
 assert.equal(g.f.quota.status().operations[0].status,"terminal_no_content");
 assert.ok(!JSON.stringify(r).includes(track));assert.ok(!JSON.stringify(r).includes("fixture"));
 await assert.rejects(()=>run(g.f,g.a),/quota_operation_not_reservable/);assert.equal(g.f.stats().yt,3);
});
test("metadata inspection distinguishes empty lists and each eligibility predicate without exposing names",async()=>{
 const e=await inspectionFixture({emptyTracks:true});await observeQuota(e.f);const er=await run(e.f,e.a);
 assert.equal(er.diagnostics.totalTracks,0);assert.equal(er.diagnostics.selectedTrackPresent,false);assert.deepEqual(er.diagnostics.tracks,[]);
 const captionItems=[
  {id:track,snippet:{videoId,language:"ru-RU",trackKind:"standard",status:"syncing",isDraft:true,name:"PRIVATE_NAME"}},
  {id:"fixture_second",snippet:{videoId,language:"en",trackKind:"ASR",status:"serving",isDraft:false,name:"PRIVATE_NAME"}}
 ];
 const g=await inspectionFixture({captionItems});await observeQuota(g.f);const r=await run(g.f,g.a);
 assert.equal(r.eligibleTrackCount,0);assert.equal(r.currentCandidate,null);assert.equal(r.diagnostics.totalTracks,2);
 assert.equal(r.diagnostics.selectedTrackPresent,true);assert.deepEqual(r.diagnostics.rejected,{language:2,kind:1,status:1,draft:1});
 assert.deepEqual(r.diagnostics.tracks[0],{trackSha256:g.a.trackSha256,language:"ru-RU",trackKind:"standard",status:"syncing",isDraft:true});
 assert.ok(!JSON.stringify(r).includes("PRIVATE_NAME"));assert.equal(g.writes(),0);assert.equal(g.f.stats().yt,3);
});
test("metadata inspection output is bounded and unexpected metadata strings are not echoed",async()=>{
 const captionItems=Array.from({length:12},(_,i)=>({id:"fixture_"+i,snippet:{videoId,language:"unsafe caption-like text",trackKind:"<secret>",status:"x".repeat(100),isDraft:false,name:"PRIVATE_NAME"}}));
 const g=await inspectionFixture({captionItems});await observeQuota(g.f);const r=await run(g.f,g.a);
 assert.equal(r.diagnostics.totalTracks,12);assert.equal(r.diagnostics.tracks.length,10);assert.equal(r.diagnostics.truncated,true);
 assert.equal(r.diagnostics.tracks[0].language,null);assert.equal(r.diagnostics.tracks[0].trackKind,null);assert.equal(r.diagnostics.tracks[0].status,null);
 assert.ok(!JSON.stringify(r).includes("unsafe"));assert.ok(!JSON.stringify(r).includes("secret"));assert.ok(!JSON.stringify(r).includes("PRIVATE_NAME"));
});
test("inspection identity is deterministic and exact administrative authorization cannot be reused",async()=>{
 const g=await inspectionFixture();await observeQuota(g.f);
 await assert.rejects(()=>run(g.f,{...g.a,operation:"p3-inspect-"+"f".repeat(32)}),/inspection_identity_mismatch/);
 await assert.rejects(()=>run(g.f,{...g.a,sourceExpiresUtc:new Date(now+19*86400000).toISOString()}),/pilot_request_not_authorized/);
 assert.equal(g.f.stats().yt,0);assert.equal(g.writes(),0);assert.equal(g.f.quota.status().operations.length,0);
});
test("metadata inspection requires generation two and an explicit supported duration",async()=>{
 const g=await inspectionFixture();const auth=JSON.parse(g.f.env.YOUTUBE_QUOTA_PILOT_AUTHORIZATION);
 delete auth.expectedDurationSeconds;delete auth.destination;g.f.env.YOUTUBE_QUOTA_PILOT_AUTHORIZATION=JSON.stringify(auth);
 await observeQuota(g.f);await assert.rejects(()=>run(g.f,g.a),/inspection_authorization_required/);
 assert.equal(g.f.stats().yt,0);assert.equal(g.writes(),0);
});
test("ambiguous metadata inspection remains unknown and cannot replay",async()=>{
 const g=await inspectionFixture({youtubeThrowPath:"/youtube/v3/captions"});await observeQuota(g.f);
 await assert.rejects(()=>run(g.f,g.a),/synthetic_timeout/);
 assert.equal(g.f.quota.status().activeLease.status,"unknown");assert.equal(g.f.quota.status().chargedUnits,291);
 assert.equal(g.f.stats().yt,3);assert.equal(g.writes(),0);
 await assert.rejects(()=>run(g.f,g.a),/quota_operation_not_reservable/);assert.equal(g.f.stats().yt,3);
});

const captionWithKind=kind=>[{id:track,snippet:{videoId,language:"ru",trackKind:kind,status:"serving",isDraft:false}}];
test("both observed and documented native ASR spellings transfer an exact one-minute pilot",async()=>{
 for(const [kind,duration] of [["asr","PT1M"],["ASR","PT60S"]]){
  const captionRaw=new TextEncoder().encode("1\n00:00:59,000 --> 00:00:59,900\nfixture\n");
  const g=await generationFixture({duration,expectedDurationSeconds:60,captionItems:captionWithKind(kind),captionRaw});await observeQuota(g.f);
  const r=await run(g.f,g.a);assert.equal(r.verified,true);assert.equal(r.sourceTrackKind,kind);assert.equal(r.unitsAttempted,252);
  assert.equal(r.sha256,await hash(captionRaw));assert.equal(g.assets.size,1);assert.equal(g.f.quota.status().activeLease,null);
  assert.deepEqual(g.releases.get(11),g.old);assert.equal(g.f.quota.status().chargedUnits,291);
  await assert.rejects(()=>run(g.f,g.a),/existing_pilot_reconcile/);assert.equal(g.f.stats().yt,4);
 }
});
test("ASR compatibility does not admit standard, forced or invented spellings",async()=>{
 for(const kind of ["standard","forced","Asr","ASR ",""]){
  const g=await generationFixture({duration:"PT40S",expectedDurationSeconds:40,captionItems:captionWithKind(kind)});await observeQuota(g.f);
  const r=await run(g.f,g.a);assert.equal(r.verified,false);assert.equal(r.eligibleTrackCount,0);assert.equal(r.sourceOutcome,"selected_track_changed");
  assert.equal(g.f.stats().yt,3);assert.equal(g.writes(),0);assert.equal(g.f.quota.status().activeLease,null);
 }
});
test("diagnostic preserves the actual lowercase ASR spelling without normalization",async()=>{
 const g=await inspectionFixture({captionItems:captionWithKind("asr")});await observeQuota(g.f);const r=await run(g.f,g.a);
 assert.equal(r.sourceOutcome,"metadata_inspected");assert.equal(r.eligibleTrackCount,1);assert.equal(r.diagnostics.rejected.kind,0);
 assert.equal(r.diagnostics.tracks[0].trackKind,"asr");assert.equal(g.f.stats().yt,3);assert.equal(g.writes(),0);
});
test("one-minute authorization still rejects different duration before listing tracks",async()=>{
 for(const duration of ["PT59S","PT1M1S"]){
  const g=await generationFixture({duration,expectedDurationSeconds:60});await observeQuota(g.f);const r=await run(g.f,g.a);
  assert.equal(r.sourceOutcome,"public_pilot_duration_changed");assert.equal(r.unitsAttempted,2);
  assert.equal(g.f.stats().yt,2);assert.equal(g.writes(),0);assert.equal(g.f.quota.status().activeLease,null);
 }
});
test("finalization preserves the exact draft identity when a partial PATCH would retag it",async()=>{
 const g=await generationFixture({retagPartialUpdate:true});await observeQuota(g.f);const r=await run(g.f,g.a);
 assert.equal(r.verified,true);const saved=g.releases.get(12);
 assert.equal(saved.tag_name,TAG2);assert.equal(saved.name,TAG2);assert.equal(saved.draft,true);
 assert.equal(JSON.parse(saved.body).phase,"verified");assert.equal(g.assets.size,1);assert.equal(g.f.stats().yt,4);
 assert.deepEqual(g.releases.get(11),g.old);
});
test("HTTP-success release finalization cannot hide an altered body or name",async()=>{
 for(const opts of [{patchWrongBody:true},{patchWrongName:true}]){
  const g=await generationFixture(opts);await observeQuota(g.f);
  await assert.rejects(()=>run(g.f,g.a),/release_update_unverified/);
  assert.equal(g.assets.size,1);assert.equal(g.f.stats().yt,4);assert.equal(g.f.quota.status().activeLease,null);
 }
});
test("independent release readback must retain identity after a correct PATCH response",async()=>{
 const g=await generationFixture({releaseReadbackDrift:true});await observeQuota(g.f);
 await assert.rejects(()=>run(g.f,g.a),/release_readback_unverified/);
 assert.equal(g.assets.size,1);assert.equal(g.f.stats().yt,4);assert.equal(g.f.quota.status().activeLease,null);
 await assert.rejects(()=>run(g.f,g.a));assert.equal(g.f.stats().yt,4);
});

const secondGrant="22345678-1234-4123-8123-123456789abc";
function applyPolicy(env,p){Object.assign(env,{ARCHIVE_CONSENT_POLICY_VERSION:p.version,ARCHIVE_CONSENT_POLICY_SHA256:p.sha256,ARCHIVE_CONSENT_POLICY_URL:p.url})}
async function sequentialFixture(opts={}){
 const longRaw=new TextEncoder().encode("1\n00:00:00,000 --> 00:00:01,000\nfixture\n\n2\n00:11:19,000 --> 00:11:20,900\nfixture late cue\n");
 const g=await generationFixture({duration:opts.duration??"PT11M21S",captionRaw:longRaw,createCollisionId:opts.createCollisionId,emptyTracks:opts.emptyTracks,captionItems:opts.captionItems}),{f,a}=g;
 // Simulate one previously retained track accepted under the exact V2 policy.
 applyPolicy(f.env,PREVIOUS_ARCHIVE_POLICY);f.env.ARCHIVE_CONSENT=fakeConsentNamespace(f.env);
 const legacyGrantHash=await bindArchivePilot(f.env,channel,grantId);
 const legacy=g.releases.get(11);legacy.body=JSON.stringify({...JSON.parse(legacy.body),videoId:"b1234567890"});
 const previous={id:13,name:TAG2,tag_name:TAG2,draft:true,body:JSON.stringify({schema:MARK,phase:"verified",videoId:opts.duplicate?videoId:"c1234567890",trackSha256:"e".repeat(64),generation:2,operationSha256:"f".repeat(64),expiresUtc:new Date(now+5*86400000).toISOString(),consentGrantSha256:legacyGrantHash,sha256:await hash(raw),size:raw.length,cues:1})};
 g.releases.set(13,structuredClone(previous));g.tags.set(TAG2,"a".repeat(40));
 g.assets.set(13,{id:24,name:"caption.srt",size:raw.length,state:"uploaded",digest:"sha256:"+await hash(raw)});
 const previousAsset=structuredClone(g.assets.get(13));
 const auth=JSON.parse(f.env.YOUTUBE_QUOTA_PILOT_AUTHORIZATION);
 auth.destination={generation:3,previousAssetId:24,previousReleaseId:13,previousReleaseBodySha256:await hash(previous.body),previousClaimSha:"a".repeat(40),...opts.destinationPatch};
 auth.expectedDurationSeconds=681;f.env.YOUTUBE_QUOTA_PILOT_AUTHORIZATION=JSON.stringify(auth);
 if(!opts.keepV2){
  applyPolicy(f.env,SEQUENTIAL_ARCHIVE_POLICY);
  if(!opts.noNewAcceptance){
   await recordArchiveAcceptance(f.env,channel,secondGrant,configuredArchivePolicy(f.env),clock);
   f.env.archiveConsentGrantId=secondGrant;
  }
 }
 if(opts.changedAsset)g.assets.get(13).digest="sha256:"+"0".repeat(64);
 if(opts.changedClaim)g.tags.set(TAG2,"b".repeat(40));
 if(opts.changedBody)g.releases.get(13).body+=" ";
 if(opts.revokedPrevious)await revokeArchiveConsent(f.env,channel,grantId);
 return {...g,previous,previousAsset,legacyGrantHash,longRaw};
}
test("long trial requires the exact new policy and a separately accepted grant",async()=>{
 for(const [opts,error] of [[{keepV2:true},/sequential_policy_required/],[{noNewAcceptance:true},/owner_consent_required/]]){
  const g=await sequentialFixture(opts);await observeQuota(g.f);
  await assert.rejects(()=>run(g.f,g.a),error);
  assert.equal(g.f.stats().yt,0);assert.equal(g.writes(),0);assert.equal(g.f.quota.status().chargedUnits,0);
  assert.deepEqual(g.releases.get(13),g.previous);
 }
});
test("previous V2 acceptance is retention-only, expires normally and is revocable",async()=>{
 const g=await sequentialFixture(),{f,legacyGrantHash}=g;
 await assert.rejects(()=>verifyArchiveConsent(f.env,channel,grantId,clock),/owner_consent_required/);
 assert.equal(await archivePilotConsentState(f.env,channel,legacyGrantHash,clock),"verification_expired");
 assert.equal(await archivePilotConsentState(f.env,channel,legacyGrantHash,clock,true),"accepted");
 assert.equal(await archivePilotConsentState(f.env,channel,legacyGrantHash,()=>now+7*86400000,true),"verification_expired");
 await maintainCloud({cron:CRON},f.env,f.fetcher,clock);
 assert.deepEqual(g.releases.get(13),g.previous);assert.deepEqual(g.assets.get(13),g.previousAsset);
 await revokeArchiveConsent(f.env,channel,grantId);
 await maintainCloud({cron:CRON},f.env,f.fetcher,clock);
 assert.equal(g.releases.has(13),false);
});
test("third generation preserves prior exact bytes and release, validates a late cue and cannot replay",async()=>{
 for(const duration of ["PT11M21S","PT681S"]){
  const g=await sequentialFixture({duration}),{f,a}=g;await observeQuota(f);
  assert.equal((await cloudCall("youtube_cloud_archive_status",{},"Bearer synthetic-google",channel,f.env,f.fetcher,clock)).dispatch,"ready");
  const r=await run(f,a);
  assert.equal(r.verified,true);assert.equal(r.generation,3);assert.equal(r.releaseId,12);assert.equal(r.assetId,23);assert.equal(r.cues,2);assert.equal(r.sha256,await hash(g.longRaw));assert.equal(r.unitsAttempted,252);assert.equal(r.reservedUnits,291);
  assert.deepEqual(g.releases.get(13),g.previous);assert.deepEqual(g.assets.get(13),g.previousAsset);
  assert.equal(g.releases.get(12).tag_name,TAG3);assert.equal(JSON.parse(g.releases.get(12).body).generation,3);assert.equal(JSON.parse(g.releases.get(12).body).assetId,23);
  assert.equal(f.quota.status().activeLease,null);assert.equal(f.quota.status().chargedUnits,291);
  await assert.rejects(()=>run(f,a),/existing_pilot_reconcile/);assert.equal(f.stats().yt,4);
  await maintainCloud({cron:CRON},f.env,f.fetcher,clock);assert.deepEqual(g.releases.get(13),g.previous);assert.equal(g.assets.size,2);
  // Old grant revocation deletes only its own copy, not the distinct newly accepted grant.
  await revokeArchiveConsent(f.env,channel,grantId);
  await maintainCloud({cron:CRON},f.env,f.fetcher,clock);
  assert.equal(g.releases.has(13),false);assert.equal(g.releases.has(12),true);assert.equal(g.assets.has(12),true);
  await cloudCall("youtube_cloud_archive_purge",{confirm:"delete-cloud-pilot",generation:3},"Bearer synthetic-google",channel,f.env,f.fetcher,clock);
  assert.equal(g.releases.has(12),false);assert.ok(g.tags.has(TAG3));
 }
});
test("long trial fails before YouTube if prior asset, claim, body or video identity changed",async()=>{
 for(const [opts,error] of [[{changedAsset:true},/previous_asset_identity_mismatch/],[{changedClaim:true},/previous_claim_identity_mismatch/],[{changedBody:true},/previous_release_identity_mismatch/],[{duplicate:true},/archive_video_already_retained/],[{revokedPrevious:true},/previous_copy_consent_not_verified/],[{destinationPatch:{previousAssetId:25}},/previous_asset_identity_mismatch/]]){
  const g=await sequentialFixture(opts);await observeQuota(g.f);await assert.rejects(()=>run(g.f,g.a),error);
  assert.equal(g.f.stats().yt,0);assert.equal(g.writes(),0);assert.equal(g.f.quota.status().chargedUnits,0);
 }
});
test("long duration mismatch is charged terminal metadata without a new release or content",async()=>{
 const g=await sequentialFixture({duration:"PT11M22S"}),{f,a}=g;await observeQuota(f);
 const r=await run(f,a);assert.equal(r.sourceOutcome,"public_pilot_duration_changed");assert.equal(r.unitsAttempted,2);
 assert.equal(f.quota.status().chargedUnits,291);assert.equal(f.quota.status().activeLease,null);assert.equal(g.writes(),0);
 assert.deepEqual(g.releases.get(13),g.previous);assert.equal(f.stats().yt,2);
 await assert.rejects(()=>run(f,a),/quota_operation_not_reservable/);assert.equal(f.stats().yt,2);
});

test("third generation collision with either prior draft stops before content and preserves prior rows",async()=>{
 for(const id of [11,13]){
  const g=await sequentialFixture({createCollisionId:id});await observeQuota(g.f);
  await assert.rejects(()=>run(g.f,g.a),/generation_release_identity_collision/);
  assert.equal(g.f.stats().yt,3);assert.equal(g.f.quota.status().activeLease.status,"unknown");
  assert.deepEqual(g.releases.get(13),g.previous);assert.deepEqual(g.assets.get(13),g.previousAsset);
 }
});
test("verified third-generation purge refuses changed asset identity and keeps the other copy",async()=>{
 const g=await sequentialFixture();await observeQuota(g.f);await run(g.f,g.a);
 const original=structuredClone(g.assets.get(12));g.assets.get(12).id=999;
 await assert.rejects(()=>cloudCall("youtube_cloud_archive_purge",{confirm:"delete-cloud-pilot",generation:3},"Bearer synthetic-google",channel,g.f.env,g.f.fetcher,clock),/unexpected_asset/);
 assert.deepEqual(g.releases.get(13),g.previous);assert.deepEqual(g.assets.get(13),g.previousAsset);
 assert.equal(g.releases.has(12),true);assert.equal(g.assets.has(12),true);
 g.assets.set(12,original);
});

async function longInspectionFixture(opts={}){
 const g=await sequentialFixture(opts);
 const a={...g.a,trackSha256:opts.selectedSha256??"0".repeat(64)};
 a.operation="p3-inspect-"+(await hash(a.videoId+":"+a.trackSha256)).slice(0,32);
 const auth=JSON.parse(g.f.env.YOUTUBE_QUOTA_PILOT_AUTHORIZATION);
 auth.requestSha256=await hash(pilotRequestCanonical(a));
 g.f.env.YOUTUBE_QUOTA_PILOT_AUTHORIZATION=JSON.stringify(auth);
 return {...g,a};
}
test("681-second discovery produces an exact unique track binding, never content or destination writes",async()=>{
 const g=await longInspectionFixture();await observeQuota(g.f);const r=await run(g.f,g.a);
 assert.equal(r.verified,false);assert.equal(r.sourceOutcome,"metadata_inspected");assert.equal(r.unitsAttempted,52);assert.equal(r.reservedUnits,291);
 assert.equal(r.eligibleTrackCount,1);assert.equal(r.diagnostics.selectedTrackPresent,false);
 assert.deepEqual(r.currentCandidate,{trackSha256:await hash(track),operation:"p3-download-"+(await hash(videoId+":"+track)).slice(0,32)});
 assert.equal(g.f.stats().yt,3);assert.equal(g.writes(),0);assert.equal(g.assets.size,1);assert.equal(g.tags.has(TAG3),false);
 assert.deepEqual(g.releases.get(13),g.previous);assert.deepEqual(g.assets.get(13),g.previousAsset);
 assert.equal(g.f.quota.status().chargedUnits,291);assert.equal(g.f.quota.status().activeLease,null);
 assert.equal(g.f.quota.status().operations[0].status,"terminal_no_content");
 assert.ok(!JSON.stringify(r).includes(track));assert.ok(!JSON.stringify(r).includes("fixture"));
 await assert.rejects(()=>run(g.f,g.a),/quota_operation_not_reservable/);assert.equal(g.f.stats().yt,3);
});
test("681-second discovery requires new consent, exact no-selection marker and authorized request",async()=>{
 const g=await longInspectionFixture({noNewAcceptance:true});await observeQuota(g.f);
 await assert.rejects(()=>run(g.f,g.a),/owner_consent_required/);
 const wrong=await longInspectionFixture({selectedSha256:"d".repeat(64)});await observeQuota(wrong.f);
 await assert.rejects(()=>run(wrong.f,wrong.a),/inspection_authorization_required/);
 const altered=await longInspectionFixture();await observeQuota(altered.f);
 await assert.rejects(()=>run(altered.f,{...altered.a,sourceExpiresUtc:new Date(now+19*86400000).toISOString()}),/pilot_request_not_authorized/);
 const noSelectionDownload=await longInspectionFixture();await observeQuota(noSelectionDownload.f);
 const a={...noSelectionDownload.a,operation:"p3-download-"+"a".repeat(32)};
 const auth=JSON.parse(noSelectionDownload.f.env.YOUTUBE_QUOTA_PILOT_AUTHORIZATION);
 auth.requestSha256=await hash(pilotRequestCanonical(a));noSelectionDownload.f.env.YOUTUBE_QUOTA_PILOT_AUTHORIZATION=JSON.stringify(auth);
 await assert.rejects(()=>run(noSelectionDownload.f,a),/archive_track_selection_required/);
 for(const x of [g,wrong,altered,noSelectionDownload]){
  assert.equal(x.f.stats().yt,0);assert.equal(x.writes(),0);assert.equal(x.f.quota.status().chargedUnits,0);
  assert.deepEqual(x.releases.get(13),x.previous);assert.deepEqual(x.assets.get(13),x.previousAsset);
 }
});
test("681-second discovery returns no candidate for empty, ambiguous or wrong duration results",async()=>{
 const captionItems=[track,"fixture_second"].map(id=>({id,snippet:{videoId,language:"ru",trackKind:"asr",status:"serving",isDraft:false}}));
 for(const [opts,count,units,outcome] of [[{emptyTracks:true},0,52,"metadata_inspected"],[{captionItems},2,52,"metadata_inspected"],[{duration:"PT11M22S"},0,2,"public_pilot_duration_changed"]]){
  const g=await longInspectionFixture(opts);await observeQuota(g.f);const r=await run(g.f,g.a);
  assert.equal(r.sourceOutcome,outcome);assert.equal(r.currentCandidate,null);assert.equal(r.eligibleTrackCount,count);assert.equal(r.unitsAttempted,units);
  assert.equal(g.writes(),0);assert.equal(g.tags.has(TAG3),false);assert.deepEqual(g.assets.get(13),g.previousAsset);
  assert.equal(g.f.quota.status().chargedUnits,291);assert.equal(g.f.quota.status().activeLease,null);
 }
});

import {FULL_ARCHIVE_POLICY} from "./archive-full-notice.mjs";
test("full notice acceptance is stable across software releases but cannot admit the old pilot executor",async()=>{
 const g=await sequentialFixture(),{f,a}=g;
 applyPolicy(f.env,FULL_ARCHIVE_POLICY);
 await assert.rejects(()=>verifyArchiveConsent(f.env,channel,secondGrant,clock),/owner_consent_required/);
 const newGrant="32345678-1234-4123-8123-123456789abc";
 await recordArchiveAcceptance(f.env,channel,newGrant,configuredArchivePolicy(f.env),clock);
 f.env.archiveConsentGrantId=newGrant;
 assert.equal(await verifyArchiveConsent(f.env,channel,newGrant,clock),true);
 f.env.WORKER_VERSION="compatible-next-release";
 assert.equal(await verifyArchiveConsent(f.env,channel,newGrant,clock),true);
 await observeQuota(f);
 await assert.rejects(()=>run(f,a),/full_archive_runtime_not_ready/);
 assert.equal((await cloudCall("youtube_cloud_archive_status",{},"Bearer synthetic-google",channel,f.env,f.fetcher,clock)).dispatch,"full_archive_runtime_not_ready");
 assert.equal(f.stats().yt,0);assert.equal(g.writes(),0);assert.equal(f.quota.status().chargedUnits,0);
 await revokeArchiveConsent(f.env,channel,newGrant);
 await assert.rejects(()=>verifyArchiveConsent(f.env,channel,newGrant,clock),/owner_consent_required/);
});
test("hypothetical full notice transition preserves both earlier copies without extending either deadline",async()=>{
 const g=await sequentialFixture(),{f,a}=g;await observeQuota(f);await run(f,a);
 const older=structuredClone(g.releases.get(13)),newer=structuredClone(g.releases.get(12));
 const assets=structuredClone(g.assets),written=g.writes(),calls=f.stats().yt;
 applyPolicy(f.env,FULL_ARCHIVE_POLICY);
 await assert.rejects(()=>verifyArchiveConsent(f.env,channel,secondGrant,clock),/owner_consent_required/);
 await maintainCloud({cron:CRON},f.env,f.fetcher,clock);
 assert.deepEqual(g.releases.get(13),older);assert.deepEqual(g.releases.get(12),newer);
 assert.deepEqual(g.assets,assets);assert.equal(g.writes(),written);assert.equal(f.stats().yt,calls);
 await revokeArchiveConsent(f.env,channel,secondGrant);
 await maintainCloud({cron:CRON},f.env,f.fetcher,clock);
 assert.equal(g.releases.has(12),false);assert.deepEqual(g.releases.get(13),older);
});

test("legacy maintenance and status find retained pilots after 200 unrelated full-archive drafts",async()=>{
 const pages=Array.from({length:2},(_,p)=>Array.from({length:100},(_,i)=>({id:1000+p*100+i,tag_name:"full-fixture-"+p+"-"+i,name:"full-fixture-"+p+"-"+i,draft:true,body:JSON.stringify({schema:"owner-full-archive-v1"})})));
 const f=fixture({releasePages:pages});await observeQuota(f);
 const result=await run(f,await args());assert.equal(result.verified,true);
 const s=await cloudCall("youtube_cloud_archive_status",{},"Bearer synthetic-google",channel,f.env,f.fetcher,clock);
 assert.equal(s.phase,"verified");const writes=f.stats().writes;
 await maintainCloud({cron:CRON},f.env,f.fetcher,clock);
 assert.equal(f.stats().writes,writes);assert.equal(f.stats().release.id,11);assert.ok(f.stats().asset);
});
test("repeated release page fails closed before maintenance or archive mutation",async()=>{
 const page=Array.from({length:100},(_,i)=>({id:1000+i,tag_name:"fixture-"+i,draft:true,body:""}));
 const f=fixture({releasePages:[page,page]});
 await assert.rejects(()=>maintainCloud({cron:CRON},f.env,f.fetcher,clock),/release_inventory_incomplete/);
 assert.equal(f.stats().writes,0);assert.equal(f.stats().yt,0);
});
