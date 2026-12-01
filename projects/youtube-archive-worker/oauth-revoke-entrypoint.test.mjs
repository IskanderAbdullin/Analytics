import test from "node:test";
import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {ARCHIVE_NOTICE_URL} from "./archive-policy-publication.mjs";
import {registerHooks} from "node:module";
const data=code=>"data:text/javascript,"+encodeURIComponent(code);
registerHooks({resolve(spec,ctx,next){
 if(spec==="@cloudflare/workers-oauth-provider")return {shortCircuit:true,url:data('export class OAuthProvider{constructor(o){this.o=o}fetch(req,env,ctx){return this.o.apiHandler.fetch(req,env,ctx)}};export class OAuthError extends Error{};export const authorizationErrorRedirect=()=> "https://chatgpt.com/denied";')};
 if(spec==="cloudflare:workers")return {shortCircuit:true,url:data('export class DurableObject{constructor(){}}')};
 return next(spec,ctx);
}});
const {default:worker}=await import("./oauth.mjs");
const {ArchiveConsentStore,configuredArchivePolicy,recordArchiveAcceptance,verifyArchiveConsent}=await import("./archive-consent.mjs");
const channel="UC"+"a".repeat(22),gid="12345678-1234-4123-8123-123456789abc";
async function setup(accepted=true){
 const env={GOOGLE_CLIENT_ID:"example.apps.googleusercontent.com",GOOGLE_CLIENT_SECRET:"synthetic",YOUTUBE_OWNER_CHANNEL_ID:channel,ARCHIVE_CONSENT_POLICY_VERSION:"fixture-1",ARCHIVE_CONSENT_POLICY_SHA256:createHash("sha256").update("Synthetic notice\n").digest("hex"),ARCHIVE_CONSENT_POLICY_URL:ARCHIVE_NOTICE_URL,ARCHIVE_CONSENT_POLICY_TEXT:"Synthetic notice\n",OAUTH_KV:{put:async()=>{}}};
 const data=new Map,storage={get:async k=>data.get(k),put:async(k,v)=>{data.set(k,v)},transaction:async fn=>fn(storage)};
 const internal=new ArchiveConsentStore(storage,env);
 env.ARCHIVE_CONSENT={idFromName:x=>x,get:()=>({fetch:r=>internal.fetch(r)})};
 if(accepted)await recordArchiveAcceptance(env,channel,gid,configuredArchivePolicy(env));
 const props={channelId:channel,archiveConsentGrantId:gid,expiresAt:Date.now()-5000,accessToken:"expired-synthetic-token",refreshToken:"synthetic"};
 const ctx={props,auth:{scope:["youtube:read"]}};
 return {env,ctx};
}
const call=(env,ctx,name,args)=>worker.fetch(new Request("https://fixture.invalid/mcp",{method:"POST",body:JSON.stringify({jsonrpc:"2.0",id:1,method:"tools/call",params:{name,arguments:args}})}),env,ctx);
const revoke="youtube_cloud_archive_consent_revoke";
const confirm={confirm:"revoke-cloud-transfer-consent"};
async function withUnavailableOAuth(check){
 const prev=globalThis.fetch;let upstream=0;
 globalThis.fetch=async()=>{upstream++;throw Error("synthetic upstream unavailable")};
 try{return await check(()=>upstream)}finally{globalThis.fetch=prev}
}
test("confirmed local opt-out succeeds even if Google bearer refresh is unavailable",()=>withUnavailableOAuth(async open=>{
 const {env,ctx}=await setup();
 const res=await call(env,ctx,revoke,confirm);
 assert.equal(res.status,200);
 assert.deepEqual(JSON.parse((await res.json()).result.content[0].text),{revoked:true});
 assert.equal(open(),0);
 await assert.rejects(()=>verifyArchiveConsent(env,channel,gid),/owner_consent_required/);
}));
test("unconfirmed or missing MCP authority cannot revoke the stored grant",()=>withUnavailableOAuth(async open=>{
 const {env,ctx}=await setup();
 const res=await call(env,ctx,revoke,{confirm:"other"});
 assert.equal(res.status,200);
 assert.equal((await res.json()).result.isError,true);
 assert.equal((await call(env,{...ctx,auth:{scope:[]}},revoke,confirm)).status,403);
 assert.equal(await verifyArchiveConsent(env,channel,gid),true);
 assert.equal(open(),0);
}));
test("missing consent blocks one-shot before even refreshing Google",()=>withUnavailableOAuth(async open=>{
 const {env,ctx}=await setup(false);
 const res=await call(env,ctx,"youtube_cloud_archive_one",{});
 assert.equal(res.status,200);
 assert.equal((await res.json()).result.content[0].text,"owner_consent_required");
 assert.equal(open(),0);
}));
test("upstream-dependent legacy query still reports failed refresh as unauthorized",()=>withUnavailableOAuth(async open=>{
 const {env,ctx}=await setup();
 const res=await call(env,ctx,"youtube_owner_channels",{});
 assert.equal(res.status,401);
 assert.equal((await res.json()).error,"reauthorization_required");
 assert.equal(open(),1);
}));

test("accepted grant with a changed or unavailable public notice blocks dispatch before Google refresh",()=>withUnavailableOAuth(async open=>{
 const {env,ctx}=await setup();
 env.ARCHIVE_CONSENT_POLICY_TEXT+="changed";
 const res=await call(env,ctx,"youtube_cloud_archive_one",{});
 assert.equal(res.status,200);
 assert.equal((await res.json()).result.content[0].text,"owner_consent_required");
 assert.equal(open(),0);
 // A missing notice must not prevent local opt-out.
 const revoked=await call(env,ctx,revoke,confirm);
 assert.deepEqual(JSON.parse((await revoked.json()).result.content[0].text),{revoked:true});
 assert.equal(open(),0);
}));

test("authenticated status and explicit scoped purge do not require Google refresh",()=>withUnavailableOAuth(async open=>{
 const {env,ctx}=await setup();
 const status=await call(env,ctx,"youtube_cloud_archive_status",{});
 assert.equal(status.status,200);
 assert.deepEqual(JSON.parse((await status.json()).result.content[0].text),{configured:false,dispatch:false});
 // This synthetic environment has no archive destination; purge stops locally.
 const purge=await call(env,ctx,"youtube_cloud_archive_purge",{confirm:"delete-cloud-pilot"});
 assert.equal(purge.status,200);
 assert.equal((await purge.json()).result.content[0].text,"archive_not_configured");
 assert.equal(open(),0);
}));
test("positive Google invalid_grant tombstones the cloud consent; network failure does not",async()=>{
 const {env,ctx}=await setup();
 const previous=globalThis.fetch;
 try{
  globalThis.fetch=async()=>{throw Error("synthetic network failure")};
  assert.equal((await call(env,ctx,"youtube_owner_channels",{})).status,401);
  assert.equal(await verifyArchiveConsent(env,channel,gid),true);
  globalThis.fetch=async(u,o)=>{
   assert.equal(String(u),"https://oauth2.googleapis.com/token");assert.equal(o.redirect,"manual");
   return Response.json({error:"invalid_grant"},{status:400});
  };
  assert.equal((await call(env,ctx,"youtube_owner_channels",{})).status,401);
  await assert.rejects(()=>verifyArchiveConsent(env,channel,gid),/owner_consent_required/);
 }finally{globalThis.fetch=previous}
});

test("full project revocation requires owner confirmation and never repeats an ambiguous Google call",async()=>{
 const {env,ctx}=await setup();const previous=globalThis.fetch;let upstream=0;
 try{
  globalThis.fetch=async(u,o)=>{upstream++;assert.equal(String(u),"https://oauth2.googleapis.com/revoke");
   assert.equal(o.method,"POST");assert.equal(o.redirect,"manual");
   assert.equal(o.body.get("token"),"synthetic");
   throw Error("synthetic network failure");
  };
  const name="youtube_cloud_archive_authorization_revoke";
  assert.equal((await (await call(env,ctx,name,{})).json()).result.isError,true);
  assert.equal((await call(env,{...ctx,auth:{scope:[]}},name,{confirm:"revoke-google-project-authorization"})).status,403);
  assert.equal(upstream,0);
  const args={confirm:"revoke-google-project-authorization"};
  const first=JSON.parse((await (await call(env,ctx,name,args)).json()).result.content[0].text);
  assert.deepEqual(first,{localBlocked:true,googleRevocation:"unknown",attempted:true});
  const repeat=JSON.parse((await (await call(env,ctx,name,args)).json()).result.content[0].text);
  assert.deepEqual(repeat,{localBlocked:true,googleRevocation:"unknown",attempted:false});
  assert.equal(upstream,1);
  await assert.rejects(()=>verifyArchiveConsent(env,channel,gid),/owner_consent_required/);
 }finally{globalThis.fetch=previous}
});
test("successful upstream revocation stops local authorization before network and confirms once",async()=>{
 const {env,ctx}=await setup();const previous=globalThis.fetch;let upstream=0;
 try{
  globalThis.fetch=async(u,o)=>{upstream++;assert.equal(String(u),"https://oauth2.googleapis.com/revoke");
   await assert.rejects(()=>verifyArchiveConsent(env,channel,gid),/owner_consent_required/);
   return new Response(null,{status:200});
  };
  const name="youtube_cloud_archive_authorization_revoke",args={confirm:"revoke-google-project-authorization"};
  const first=JSON.parse((await (await call(env,ctx,name,args)).json()).result.content[0].text);
  assert.deepEqual(first,{localBlocked:true,googleRevocation:"confirmed",attempted:true});
  assert.equal(upstream,1);
 }finally{globalThis.fetch=previous}
});

test("fresh authorization after confirmed project revoke can be accepted and revoked separately",async()=>{
 const {env,ctx}=await setup();const previous=globalThis.fetch;let upstream=0;
 try{
  globalThis.fetch=async(u,o)=>{upstream++;assert.equal(String(u),"https://oauth2.googleapis.com/revoke");return new Response(null,{status:200})};
  const name="youtube_cloud_archive_authorization_revoke",args={confirm:"revoke-google-project-authorization"};
  assert.equal(JSON.parse((await (await call(env,ctx,name,args)).json()).result.content[0].text).googleRevocation,"confirmed");
  await new Promise(resolve=>setTimeout(resolve,5));
  const next="aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
  await recordArchiveAcceptance(env,channel,next,configuredArchivePolicy(env));
  assert.equal(await verifyArchiveConsent(env,channel,next),true);
  await assert.rejects(()=>verifyArchiveConsent(env,channel,gid),/owner_consent_required/);
  const fresh={...ctx,props:{...ctx.props,archiveConsentGrantId:next}};
  assert.equal(JSON.parse((await (await call(env,fresh,name,args)).json()).result.content[0].text).googleRevocation,"confirmed");
  assert.equal(upstream,2);
 }finally{globalThis.fetch=previous}
});
test("one-shot forces Google refresh even with a still-valid cached access token",async()=>{
 const {env,ctx}=await setup();const previous=globalThis.fetch;let upstream=0;
 const read=()=>env.ARCHIVE_CONSENT.get().fetch(new Request("https://archive-consent.internal/read",{method:"POST",body:JSON.stringify({channel,grantId:gid})})).then(r=>r.json());
 const before=(await read()).record.verifiedAt;
 ctx.props.expiresAt=Date.now()+3600000;
 try{
  globalThis.fetch=async(u,o)=>{upstream++;assert.equal(String(u),"https://oauth2.googleapis.com/token");
   assert.equal(o.body.get("grant_type"),"refresh_token");
   return Response.json({access_token:"synthetic-fresh-access-token",expires_in:3600,scope:"https://www.googleapis.com/auth/youtube.force-ssl"})
  };
  const res=await call(env,ctx,"youtube_cloud_archive_one",{});
  assert.equal(res.status,200);
  assert.equal((await res.json()).result.content[0].text,"archive_not_configured");
  assert.equal(upstream,1);
  assert.ok((await read()).record.verifiedAt>=before);
 }finally{globalThis.fetch=previous}
});
