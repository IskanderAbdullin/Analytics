import test from "node:test";
import assert from "node:assert/strict";
import {createCatalogPageSource} from "./archive-catalog-page-source.mjs";
import {QUEUE_SOURCE_TTL_MS} from "./archive-queue.mjs";
const owner="UC"+"a".repeat(22),other="UC"+"b".repeat(22),id1="a1234567890",id2="b1234567890",id3="c1234567890",id4="d1234567890",utc="2026-12-05T13:00:00.000Z";
const item=(id,channel=owner)=>({contentDetails:{videoId:id},snippet:{channelId:channel,resourceId:{videoId:id},videoOwnerChannelId:channel}});
const video=(id,privacy="private",duration="PT1H",channel=owner)=>({id,snippet:{channelId:channel},status:{privacyStatus:privacy},contentDetails:{duration}});
function fixture(o={}){
 const calls=[],steps=[],completed=[];let refreshes=0,inStep=false,ownerPage=0;
 const source=createCatalogPageSource({ownerChannel:owner,getGoogleBearer:async()=>{assert.equal(inStep,true);refreshes++;return "Bearer synthetic-test-token"},fetcher:async(u,init)=>{
  assert.equal(inStep,true);assert.equal(init.method,"GET");assert.equal(init.redirect,"manual");assert.equal(init.headers.authorization,"Bearer synthetic-test-token");
  assert.equal(u.origin,"https://www.googleapis.com");const path=u.pathname.split("/").at(-1);calls.push(path);
  if(o.fail===path)return new Response("failure",{status:429});
  if(path==="channels")return Response.json(o.channels?.[ownerPage++]??{items:[{id:owner,contentDetails:{relatedPlaylists:{uploads:"synthetic-uploads"}}}]});
  if(path==="playlistItems"){assert.equal(u.searchParams.get("playlistId"),"synthetic-uploads");assert.equal(u.searchParams.get("pageToken"),o.cursor??null);return Response.json(o.list??{items:[item(id1),item(id1),item(id2),item(id3),item(id4)],nextPageToken:"next"})}
  assert.equal(path,"videos");assert.equal(u.searchParams.get("id"),o.ids??[id1,id2,id3,id4].join(","));
  return Response.json(o.metadata??{items:[video(id1,"private","PT1H"),video(id2,"unlisted","PT1M2S"),video(id3,"public","PT0S")]});
 }});
 const step=async(kind,read)=>{steps.push(kind);inStep=true;try{const result=await read();assert.equal(result.httpStatus,200);completed.push(kind);return {value:result.value,completedUtc:utc}}finally{inStep=false}};
 return {run:()=>source(o.cursor??null,step),calls,steps,completed,refreshes:()=>refreshes};
}
test("catalog page keeps distinct owner videos and unresolved IDs; duplicates do not shrink denominator",async()=>{
 const f=fixture(),r=await f.run();assert.equal(r.outcome,"catalog_page_verified");assert.equal(r.playlistRows,5);assert.equal(r.nextCursor,"next");assert.equal(r.cursor,null);
 assert.deepEqual(r.videos,[{videoId:id1,channelId:owner,privacyStatus:"private",durationSeconds:3600},{videoId:id2,channelId:owner,privacyStatus:"unlisted",durationSeconds:62}]);
 assert.deepEqual(r.unresolved,[{videoId:id3,reason:"duration_pending"},{videoId:id4,reason:"metadata_unavailable"}]);
 assert.equal(r.observedUtc,utc);assert.equal(r.sourceExpiresUtc,new Date(Date.parse(utc)+QUEUE_SOURCE_TTL_MS).toISOString());assert.deepEqual(f.completed,["channels","playlist_items","videos"]);assert.equal(f.refreshes(),1);
});
test("empty catalog page is explicit and incurs no metadata request",async()=>{
 const f=fixture({list:{items:[]},cursor:"last"}),r=await f.run();assert.deepEqual(r.videos,[]);assert.deepEqual(r.unresolved,[]);assert.equal(r.nextCursor,null);assert.equal(r.playlistRows,0);assert.deepEqual(f.completed,["channels","playlist_items"]);
});
test("catalog fails closed for wrong owners, malformed identities, repeated cursor, foreign metadata or transport failure",async()=>{
 for(const o of [{channels:[{items:[{id:other}]}]},{list:{items:[item(id1,other)]}},{list:{items:[{...item(id1),contentDetails:{videoId:id2}}]}},{list:{items:[item(id1)],nextPageToken:"same"},cursor:"same"},{metadata:{items:[video(id1,"private","PT1S",other)]}},{metadata:{items:[video("z1234567890")]}},{fail:"playlistItems"}]){
  const f=fixture(o);await assert.rejects(f.run,/catalog_/);
  assert.ok(f.calls.every(x=>["channels","playlistItems","videos"].includes(x)));
  if(o.metadata)assert.equal(f.completed.includes("videos"),false);
 }
});
