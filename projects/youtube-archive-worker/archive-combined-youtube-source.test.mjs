import test from "node:test";
import assert from "node:assert/strict";
import {createCombinedYouTubeSource} from "./archive-combined-youtube-source.mjs";
import {QUEUE_SOURCE_TTL_MS} from "./archive-queue.mjs";
const owner="UC"+"a".repeat(22),other="UC"+"b".repeat(22),videoId="a1234567890",job={kind:"combined",videoId},utc="2026-12-05T13:00:00.000Z";
const track=(id="track1",over={})=>({id,snippet:{videoId,language:"ru",trackKind:"ASR",status:"serving",isDraft:false,...over}});
const srt="1\n00:00:00,000 --> 00:00:01,000\nsynthetic\n";
function fixture(o={}){
 let calls=[],steps=[],completed=[],refresh=0,channelPage=0,inStep=false;
 const acquire=createCombinedYouTubeSource({ownerChannel:owner,getGoogleBearer:async opts=>{assert.equal(inStep,true);assert.deepEqual(opts,{requireFresh:true});refresh++;return o.bearer??"Bearer synthetic-test-token"},fetcher:async(u,init)=>{
  assert.equal(inStep,true);assert.equal(u.origin,"https://www.googleapis.com");assert.equal(init.method,"GET");assert.equal(init.redirect,"manual");
  assert.equal(init.headers.authorization,"Bearer synthetic-test-token");
  const path=u.pathname.split("/").slice(3).join("/");calls.push(path);
  if(o.failure===path)return new Response("blocked",{status:o.http??429});
  if(path==="channels")return Response.json(o.pages?.[channelPage++]??{items:[{id:owner}]});
  if(path==="videos")return Response.json(o.video??{items:[{id:videoId,snippet:{channelId:owner},status:{privacyStatus:o.privacy??"private"},contentDetails:{duration:"PT1M"}}]});
  if(path==="captions")return Response.json({items:o.tracks??[track()]});
  assert.equal(path,"captions/"+(o.expectedTrack??"track1"));assert.equal(u.searchParams.get("tfmt"),"srt");assert.equal(u.searchParams.has("tlang"),false);
  return new Response(o.raw??srt,{headers:{"content-type":o.type??"text/plain"}});
 }});
 const step=async(kind,read)=>{steps.push(kind);if(kind===o.deny)throw Error("denied");inStep=true;try{const r=await read();assert.equal(r.httpStatus,200);completed.push(kind);return {value:r.value,completedUtc:utc}}finally{inStep=false}};
 return {run:(j=job)=>acquire(j,step),calls,steps,completed,refresh:()=>refresh};
}
test("one existing original caption is read only inside the shared journal for all three privacy statuses",async()=>{
 for(const privacy of ["public","unlisted","private"]){
  const f=fixture({privacy,tracks:[track("track1",{language:"en",trackKind:"standard"})]});
  const r=await f.run();assert.equal(r.outcome,"asset_verified");assert.equal(r.durationSeconds,60);
  assert.equal(r.observedUtc,utc);assert.equal(r.sourceExpiresUtc,new Date(Date.parse(utc)+QUEUE_SOURCE_TTL_MS).toISOString());
  assert.equal(new TextDecoder().decode(r.raw),srt);assert.match(r.trackSha256s[0],/^[a-f0-9]{64}$/);
  assert.deepEqual(f.completed,["channels","videos","captions","caption_content"]);assert.equal(f.refresh(),1);
 }
});
test("empty video, ineligible tracks, and multiple eligible original languages are separate outcomes with no content read",async()=>{
 for(const [options,outcome,count] of [[{video:{items:[]}},"video_unavailable",0],[{tracks:[track("draft",{isDraft:true}),track("sync",{status:"syncing"})]},"no_eligible_track",0],[{tracks:[track(),track("track2",{language:"de",trackKind:"forced"})]},"multiple_eligible_tracks",2]]){
  const f=fixture(options),r=await f.run();assert.equal(r.outcome,outcome);assert.equal(r.trackSha256s.length,count);assert.equal(f.calls.some(x=>x.startsWith("captions/")),false);
  assert.equal("raw" in r,false);assert.equal(JSON.stringify(r).includes("track1"),false);
 }
});
test("owner verification is paginated within the journal and repeated page tokens stop",async()=>{
 const good=fixture({pages:[{items:[{id:other}],nextPageToken:"next"},{items:[{id:owner}]}]});
 assert.equal((await good.run()).outcome,"asset_verified");assert.deepEqual(good.completed.slice(0,2),["channels","channels"]);
 const bad=fixture({pages:[{items:[],nextPageToken:"repeat"},{items:[],nextPageToken:"repeat"}]});
 await assert.rejects(bad.run,/full_source_page_invalid/);assert.deepEqual(bad.calls,["channels","channels"]);assert.deepEqual(bad.completed,["channels"]);
});
test("wrong owner or identities, duplicate tracks and invalid metadata never reach caption content",async()=>{
 for(const options of [{pages:[{items:[{id:other}]}]},{video:{items:[{id:videoId,snippet:{channelId:other}}]}},{tracks:[track("track1",{videoId:"b1234567890"})]},{tracks:[track(),track()]},{tracks:[track("track1",{trackKind:"unknown"})]}]){
  const f=fixture(options);await assert.rejects(f.run,/full_source_/);assert.equal(f.calls.some(x=>x.startsWith("captions/")),false);
 }
});
test("failed authorization or admission cannot reach source; transport or invalid content cannot complete a journal step",async()=>{
 for(const options of [{deny:"channels"},{bearer:"invalid"},{failure:"captions",http:401},{failure:"captions",http:302},{failure:"captions",http:429},{raw:"<html>bad</html>",type:"text/html"},{raw:"bad"}]){
  const f=fixture(options);await assert.rejects(f.run);
  if(options.deny||options.bearer)assert.equal(f.calls.length,0);
  assert.equal(f.completed.includes("caption_content"),false);
 }
});
test("bounded input rejects oversized caption without completing content journal",async()=>{
 const f=fixture({raw:"x".repeat(4*1024*1024+1)});await assert.rejects(f.run,/full_source_body_limit/);
 assert.equal(f.completed.includes("caption_content"),false);
});

test("targeted job downloads exactly its freshly identified original track, not a different or arbitrary ID",async()=>{
 const digest=Buffer.from(await crypto.subtle.digest("SHA-256",new TextEncoder().encode("track2"))).toString("hex");
 const target={...job,kind:"download",trackSha256:digest};
 const f=fixture({tracks:[track(),track("track2",{language:"de"})],expectedTrack:"track2"});
 const r=await f.run(target);assert.equal(r.outcome,"asset_verified");assert.deepEqual(r.trackSha256s,[digest]);assert.equal(f.calls.at(-1),"captions/track2");
 for(const tracks of [[track()],[track("track2",{isDraft:true})],[]]){
  const gone=fixture({tracks});assert.equal((await gone.run(target)).outcome,"target_track_unavailable");assert.equal(gone.calls.some(x=>x.startsWith("captions/")),false);
 }
 const invalid=fixture();await assert.rejects(invalid.run({...target,trackSha256:"bad"}),/full_source_job_track_invalid/);assert.equal(invalid.calls.length,0);
});
