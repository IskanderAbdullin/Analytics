import test from "node:test";
import assert from "node:assert/strict";
import {configured,permitted,googleAuthorize,googleToken,checkOwner,ownerStatus,refresh,CALLBACK,SCOPE} from "./oauth-logic.mjs";
import core from "./worker.mjs";
import {newDiagnostic,mark,safeStage} from "./oauth-diagnostics.mjs";
const env={GOOGLE_CLIENT_ID:"test.apps.googleusercontent.com",GOOGLE_CLIENT_SECRET:"fake",YOUTUBE_OWNER_CHANNEL_ID:"UC"+"a".repeat(22)};
test("no Google credentials fail closed",()=>{assert.equal(configured({}),false);assert.equal(configured(env),true)});
test("only ChatGPT CIMD and callback",()=>{assert.equal(permitted({clientId:"https://chatgpt.com/oauth/client.json",redirectUri:"https://chatgpt.com/connector_platform_oauth_redirect"}),true);assert.equal(permitted({clientId:"https://chatgpt.com/oauth/client.json",redirectUri:"https://evil.example/callback"}),false);assert.equal(permitted({clientId:"https://evil.example/oauth/client.json",redirectUri:"https://chatgpt.com/connector_platform_oauth_redirect"}),false)});
test("Google grant requests correct callback, PKCE and offline access",async()=>{const u=new URL(await googleAuthorize(env,"state","a".repeat(64)));assert.equal(u.origin,"https://accounts.google.com");assert.equal(u.searchParams.get("redirect_uri"),CALLBACK);assert.equal(u.searchParams.get("scope"),SCOPE);assert.equal(u.searchParams.get("access_type"),"offline");assert.equal(u.searchParams.get("code_challenge_method"),"S256");assert.equal(u.searchParams.get("client_secret"),null)});
test("owner check verifies channel",async()=>{const old=globalThis.fetch;try{globalThis.fetch=async()=>Response.json({items:[{id:env.YOUTUBE_OWNER_CHANNEL_ID}]});assert.equal(await checkOwner(env,"token"),true);globalThis.fetch=async()=>Response.json({items:[]});assert.equal(await checkOwner(env,"token"),false)}finally{globalThis.fetch=old}});
test("upstream refresh validates scope and preserves refresh token",async()=>{const old=globalThis.fetch;try{globalThis.fetch=async(u,o)=>{assert.equal(u,"https://oauth2.googleapis.com/token");assert.equal(o.method,"POST");return Response.json({access_token:"new",expires_in:3600,scope:SCOPE})};const p=await refresh(env,{channelId:env.YOUTUBE_OWNER_CHANNEL_ID,refreshToken:"old"});assert.equal(p.refreshToken,"old");assert.equal(p.accessToken,"new");await assert.rejects(()=>refresh(env,{channelId:"UC"+"b".repeat(22),refreshToken:"old"}),/invalid_grant/);globalThis.fetch=async()=>Response.json({access_token:"new",expires_in:3600,scope:"email"});await assert.rejects(()=>googleToken(env,{},{}),/invalid_grant/)}finally{globalThis.fetch=old}});
test("restricted grant cannot read another channel",async()=>{const req=new Request("https://test.invalid/mcp",{method:"POST",headers:{authorization:"Bearer fake_test_token"},body:JSON.stringify({jsonrpc:"2.0",id:1,method:"tools/call",params:{name:"youtube_owner_uploads",arguments:{channelId:"UC"+"b".repeat(22)}}})});const old=globalThis.fetch;try{globalThis.fetch=async()=>{throw Error("unexpected network")};const result=await (await core.fetch(req,{allowedChannel:env.YOUTUBE_OWNER_CHANNEL_ID})).json();assert.match(result.result.content[0].text,/outside this grant/)}finally{globalThis.fetch=old}});

test("upstream diagnostics classify failure without copying arbitrary Google response",async()=>{
 const original=globalThis.fetch;
 try{
  for(const [body,status,stage] of [
   [{error:"invalid_client",error_description:"synthetic-private-text"},401,"google_token_invalid_client"],
   [{error:"invalid_grant"},400,"google_token_invalid_grant"],
   [{error:"arbitrary-untrusted-string"},400,"google_token_http_error"],
   [{access_token:"fake",expires_in:3600,scope:SCOPE},200,"google_token_refresh_missing"],
   [{access_token:"fake",expires_in:3600,scope:"email",refresh_token:"fake"},200,"google_token_scope_missing"]
  ]){
   globalThis.fetch=async()=>Response.json(body,{status});
   await assert.rejects(()=>googleToken(env,{}),e=>safeStage(e)===stage&&!e.message.includes("synthetic-private-text"));
  }
  globalThis.fetch=async()=>{throw Error("synthetic-private-text")};
  await assert.rejects(()=>googleToken(env,{}),e=>safeStage(e)==="google_token_network");
 }finally{globalThis.fetch=original}
});
test("owner diagnostics distinguish inaccessible API and mismatch without relaxing owner check",async()=>{
 const original=globalThis.fetch;
 try{
  for(const [response,stage] of [
   [()=>new Response("",{status:401}),"owner_api_unauthorized"],
   [()=>new Response("",{status:403}),"owner_api_forbidden"],
   [()=>Response.json({items:[{id:"UC"+"b".repeat(22)}]}),"owner_not_matched"],
   [()=>Response.json({items:[{id:env.YOUTUBE_OWNER_CHANNEL_ID}]}),"owner_verified"],
   [()=>Response.json({unexpected:"synthetic-private-text"}),"owner_api_error"]
  ]){
   globalThis.fetch=async()=>response();
   assert.equal(await ownerStatus(env,"fake"),stage);
   assert.equal(await checkOwner(env,"fake"),stage==="owner_verified");
  }
 }finally{globalThis.fetch=original}
});
test("diagnostic KV writes only fixed stages, expire, and fail safely",async()=>{
 const writes=[],e={OAUTH_KV:{put:async(...args)=>writes.push(args)}};
 const d=newDiagnostic();
 assert.equal(await mark(e,d,"callback_validated"),true);
 assert.equal(await mark(e,d,"mcp_grant_completed"),true);
 assert.equal(await mark(e,d,"arbitrary-private-text"),false);
 assert.equal(await mark(e,{id:"bad",until:Date.now()+1000},"owner_verified"),false);
 assert.equal(await mark(e,{...d,until:Date.now()-1},"owner_verified"),false);
 assert.equal(await mark(e,{...d,until:Date.now()+3600000},"owner_verified"),false);
 assert.equal(await mark({OAUTH_KV:{put:async()=>{throw Error("synthetic failure")}}},d,"owner_verified"),false);
 assert.equal(writes.length,2);
 for(const [key,value,options] of writes){
  assert.match(key,/^ytarchive:diag:v1:[0-9a-f-]{36}:(callback_validated|mcp_grant_completed)$/);
  assert.deepEqual(Object.keys(JSON.parse(value)).sort(),["stage","utc"]);
  assert.equal(options.expirationTtl,900);
 }
 assert.equal(safeStage({diagnosticStage:"untrusted-value"}),"unknown_callback_error");
});

test("Workers-compatible Google requests reject redirects without reading the response",async()=>{
 const original=globalThis.fetch;
 const seen=[];
 try{
  globalThis.fetch=async(url,opts)=>{
   seen.push(String(url));
   assert.equal(opts.redirect,"manual");
   return new Response(null,{status:302,headers:{location:"https://untrusted.invalid/"}});
  };
  await assert.rejects(()=>googleToken(env,{grant_type:"authorization_code",code:"synthetic-code"}),e=>safeStage(e)==="google_token_http_error");
  assert.equal(await ownerStatus(env,"synthetic-token"),"owner_api_error");
  assert.equal(seen.length,2);
  assert.equal(seen[0],"https://oauth2.googleapis.com/token");
  assert.equal(new URL(seen[1]).hostname,"www.googleapis.com");
 }finally{globalThis.fetch=original}
});
