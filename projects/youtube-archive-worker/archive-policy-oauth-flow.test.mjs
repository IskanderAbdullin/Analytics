import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { registerHooks } from "node:module";
const data=code=>"data:text/javascript,"+encodeURIComponent(code);
registerHooks({resolve(spec,ctx,next){
 if(spec==="@cloudflare/workers-oauth-provider")return {shortCircuit:true,url:data('export class OAuthProvider{constructor(o){this.o=o}fetch(req,env,ctx){return this.o.defaultHandler.fetch(req,env,ctx)}};export class OAuthError extends Error{};export const authorizationErrorRedirect=()=> "https://chatgpt.com/denied";')};
 if(spec==="cloudflare:workers")return {shortCircuit:true,url:data('export class DurableObject{constructor(){}}')};
 return next(spec,ctx);
}});
const {default:worker}=await import("./oauth.mjs");
const {ORIGIN,SCOPE}=await import("./oauth-logic.mjs");
const {ARCHIVE_NOTICE_URL}=await import("./archive-policy-publication.mjs");
const {ArchiveConsentStore,verifyArchiveConsent}=await import("./archive-consent.mjs");
const channel="UC"+"a".repeat(22);
const notice="Synthetic notice for tests only.\n";
const policy={
 ARCHIVE_CONSENT_POLICY_VERSION:"fixture-1",
 ARCHIVE_CONSENT_POLICY_SHA256:createHash("sha256").update(notice).digest("hex"),
 ARCHIVE_CONSENT_POLICY_URL:ARCHIVE_NOTICE_URL,
 ARCHIVE_CONSENT_POLICY_TEXT:notice,
};
function fixture(){
 const req={clientId:"https://chatgpt.com/oauth/client.json",redirectUri:"https://chatgpt.com/connector_platform_oauth_redirect",scope:["youtube:read","offline_access"]};
 const store=new Map,kv={put:async()=>{}},storage={get:async k=>store.get(k),put:async(k,v)=>{store.set(k,v)},transaction:async fn=>fn(storage)};
 const capture={approved:0,upstream:null,completed:null};
 const env={...policy,GOOGLE_CLIENT_ID:"fixture.apps.googleusercontent.com",GOOGLE_CLIENT_SECRET:"synthetic",YOUTUBE_OWNER_CHANNEL_ID:channel,OAUTH_KV:kv};
 const consent=new ArchiveConsentStore(storage,env);
 env.ARCHIVE_CONSENT={idFromName:x=>x,get:()=>({fetch:r=>consent.fetch(r)})};
 env.OAUTH_PROVIDER={
  parseAuthRequest:async()=>req,
  beginConsent:async()=>({handle:"fixture-handle",headers:new Headers()}),
  denyConsent:async()=>({headers:new Headers({Location:"https://chatgpt.com/denied"})}),
  approveConsent:async()=>{capture.approved++;return {request:req,headers:new Headers()}},
  beginUpstream:async(_r,{data,headers})=>{capture.upstream=data;return {state:"fixture-state",headers}},
  finishUpstream:async()=>({request:req,data:capture.upstream,headers:new Headers()}),
  completeAuthorization:async props=>{capture.completed=props;return {redirectTo:"https://chatgpt.com/accepted"}},
 };
 const call=(path,init)=>worker.fetch(new Request(ORIGIN+path,init),env,{});
 const submit=(fields)=>call("/authorize",{method:"POST",body:new URLSearchParams({decision:"approve",handle:"fixture-handle",...fields})});
 const accept={archive_opt_in:"accept",archive_policy_version:policy.ARCHIVE_CONSENT_POLICY_VERSION,archive_policy_sha256:policy.ARCHIVE_CONSENT_POLICY_SHA256};
 return {env,capture,call,submit,accept,store};
}
test("form shows an unchecked opt-in only when exact published bytes are available",async()=>{
 const f=fixture();
 const get=await f.call("/authorize");assert.equal(get.status,200);
 const html=await get.text();
 assert.match(html,/type="checkbox" name="archive_opt_in" value="accept"/);
 assert.doesNotMatch(html,/type="checkbox"[^>]*checked/);
 assert.ok(html.includes(ARCHIVE_NOTICE_URL));
 f.env.ARCHIVE_CONSENT_POLICY_TEXT+="changed";
 const next=await f.call("/authorize");assert.equal(next.status,200);
 assert.doesNotMatch(await next.text(),/name="archive_opt_in"/);
 const refused=await f.submit(f.accept);
 assert.equal(refused.status,409);
 assert.equal(f.capture.approved,0);
});
test("callback rejects policy changed after opt-in before any Google request",async()=>{
 const f=fixture(),before=globalThis.fetch;let requests=0;
 globalThis.fetch=async()=>{requests++;throw Error("fixture network unavailable")};
 try{
  assert.equal((await f.submit(f.accept)).status,302);
  f.env.ARCHIVE_CONSENT_POLICY_TEXT+="changed after opt-in";
  const response=await f.call("/callback?code=synthetic");
  assert.equal(response.status,302);assert.equal(response.headers.get("location"),"https://chatgpt.com/denied");
  assert.equal(requests,0);assert.equal(f.capture.completed,null);assert.equal(f.store.size,0);
 }finally{globalThis.fetch=before}
});
test("synthetic successful owner callback records accepted exact policy and grant",async()=>{
 const f=fixture(),before=globalThis.fetch;let requests=0;
 globalThis.fetch=async(url,options)=>{
  requests++;
  assert.equal(options.redirect,"manual");
  if(String(url)==="https://oauth2.googleapis.com/token")return Response.json({access_token:"synthetic",refresh_token:"synthetic",expires_in:3600,scope:SCOPE});
  if(String(url).startsWith("https://www.googleapis.com/youtube/v3/channels?"))return Response.json({items:[{id:channel}]});
  throw Error("unexpected outbound request");
 };
 try{
  assert.equal((await f.submit(f.accept)).status,302);
  const response=await f.call("/callback?code=synthetic");
  assert.equal(response.status,302);assert.equal(response.headers.get("location"),"https://chatgpt.com/accepted");
  assert.equal(requests,2);assert.equal(f.store.size,1);
  const props=f.capture.completed.props;
  assert.equal(props.channelId,channel);
  assert.equal(await verifyArchiveConsent(f.env,channel,props.archiveConsentGrantId),true);
  assert.equal([...f.store.values()][0].sha256,policy.ARCHIVE_CONSENT_POLICY_SHA256);
 }finally{globalThis.fetch=before}
});
test("declining archive opt-in does not create a cloud acceptance",async()=>{
 const f=fixture();
 assert.equal((await f.submit({})).status,302);
 assert.equal(f.capture.upstream.archivePolicy,null);
 assert.equal(f.store.size,0);
});

test("full notice cannot be accepted through legacy selected-subtitle OAuth form",async()=>{
 const {FULL_ARCHIVE_POLICY:p,FULL_ARCHIVE_NOTICE_BINDING:b}=await import("./archive-full-notice.mjs");
 const f=fixture();Object.assign(f.env,{ARCHIVE_CONSENT_POLICY_VERSION:p.version,ARCHIVE_CONSENT_POLICY_SHA256:p.sha256,ARCHIVE_CONSENT_POLICY_URL:p.url,ARCHIVE_CONSENT_POLICY_TEXT:b});
 const page=await f.call("/authorize");assert.equal(page.status,200);const html=await page.text();assert.doesNotMatch(html,/name="archive_opt_in"/);assert.match(html,/принимаются отдельно/);
 assert.equal((await f.submit({archive_opt_in:"accept",archive_policy_version:p.version,archive_policy_sha256:p.sha256})).status,409);assert.equal(f.capture.approved,0);
 assert.equal((await f.submit({})).status,302);assert.equal(f.capture.upstream.archivePolicy,null);
});
