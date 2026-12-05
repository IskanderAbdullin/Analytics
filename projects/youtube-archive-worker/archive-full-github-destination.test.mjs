import test from "node:test";
import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {createFullArchiveGitHubTransport} from "./cloud-archive.mjs";
import {createArchiveStoreVerified,createFullArchiveGitHubDestination} from "./archive-full-github-destination.mjs";
import {QUEUE_SOURCE_TTL_MS} from "./archive-queue.mjs";
const now=Date.parse("2026-12-05T13:00:00.000Z"),iso=n=>new Date(n).toISOString(),sha=v=>createHash("sha256").update(v).digest("hex");
const owner="owner",repository="owner/fixture",rid=17,aid=19,commit="a".repeat(40),grant="c".repeat(64),track="d".repeat(64);
const operationId="archive-q-12345678-1234-4123-8123-123456789abc",tag="archive-full-v1-12345678-1234-4123-8123-123456789abc";
const raw=new TextEncoder().encode("1\n00:00:00,000 --> 00:00:01,000\nsynthetic only\n");
const job={operationId,videoId:"a1234567890",kind:"combined",trackSha256:null,state:"claimed",observedUtc:iso(now),sourceExpiresUtc:iso(now+QUEUE_SOURCE_TTL_MS),claimUntilUtc:iso(now+600000)};
const args={job,raw,trackSha256:track,sha256:sha(raw),bytes:raw.length,cues:1,observedUtc:iso(now),sourceExpiresUtc:iso(now+QUEUE_SOURCE_TTL_MS)};
function fixture(o={}){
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
  if(p.endsWith("/releases")&&m==="POST"){assert.equal(release,null);release={...JSON.parse(init.body),id:rid};assert.equal(release.draft,true);assert.equal(release.name,tag);assert.equal(release.tag_name,tag);assert.equal(JSON.parse(release.body).phase,"intent");return json(release)}
  if(p.endsWith("/releases/"+rid)&&m==="GET"){
   return json(o.badFinalRead&&JSON.parse(release.body).phase==="verified"?{...release,tag_name:"untagged-fixture"}:release);
  }
  if(p.endsWith("/releases/"+rid+"/assets")&&m==="GET")return json(o.extraAsset&&asset?[asset,{...asset,id:999}]:asset?[asset]:[]);
  if(p.endsWith("/releases/"+rid+"/assets")&&m==="POST"){
   assert.equal(url.hostname,"uploads.github.com");assert.equal(url.searchParams.get("name"),"caption.srt");assert.equal(asset,null);
   assert.deepEqual(init.body,raw);uploadedRaw=init.body;asset={id:aid,name:"caption.srt",state:"uploaded",size:raw.length,digest:"sha256:"+sha(raw)};
   if(o.ambiguous)return empty(502);return json(asset);
  }
  if(p.endsWith("/releases/assets/"+aid)&&m==="GET"){
   assert.equal(init.headers.Accept,"application/octet-stream");
   if(o.redirect||o.badRedirect)return new Response(null,{status:302,headers:{location:o.badRedirect?"https://evil.invalid/asset":"https://release-assets.githubusercontent.com/fixture"}});
   return new Response(o.badRead?new Uint8Array([0]):uploadedRaw);
  }
  if(p.endsWith("/releases/"+rid)&&m==="PATCH"){const update=JSON.parse(init.body);assert.equal(update.tag_name,tag);assert.equal(update.name,tag);assert.equal(update.draft,true);assert.equal(update.prerelease,false);release={...release,...update};return json(release)}
  throw Error("unexpected fixture request "+m+" "+p);
 };
 const authorize=async({job:j,phase})=>{assert.equal(j.operationId,operationId);phases.push(phase);if(phase===o.deny)return false;if(phase===o.changedGrant)return "e".repeat(64);return grant};
 const transport=createFullArchiveGitHubTransport(env,fetcher),store=createArchiveStoreVerified({transport,authorize,clock:()=>now});
 return {store,calls,writes,phases,env,fetcher,authorize,release:()=>release,asset:()=>asset};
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
