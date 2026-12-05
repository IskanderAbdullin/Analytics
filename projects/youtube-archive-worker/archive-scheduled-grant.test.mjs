import test from "node:test";
import assert from "node:assert/strict";
import {ArchiveConsentStore,recordArchiveAcceptance,revokeArchiveConsent,beginArchiveProjectRevocation,exchangeArchiveConsentInternal,verifyArchiveConsent} from "./archive-consent.mjs";
import {FULL_ARCHIVE_POLICY,FULL_ARCHIVE_NOTICE_BINDING} from "./archive-full-notice.mjs";
import {enrollScheduledOwnerGrant,openScheduledOwnerGrant,prepareScheduledConsent,completeScheduledConsent,stopScheduledConsent,SCHEDULED_CONSENT_PATH} from "./archive-scheduled-grant.mjs";
import {scheduledConsentPage} from "./archive-full-consent-page.mjs";
import {ORIGIN,READ} from "./oauth-logic.mjs";
import core from "./worker.mjs";
const owner="UC"+"a".repeat(22),grant="12345678-1234-4123-8123-123456789abc",other="12345678-1234-4123-8123-123456789abd";
const providerBinding="d".repeat(64);
const initial="synthetic-refresh-fixture",rotated="synthetic-rotated-fixture",access="synthetic-access-fixture";
function fixture(){
 const data=new Map(),requests=[];
 // Sequential transaction fixture; real durable storage provides atomicity.
 let tail=Promise.resolve();
 const storage={get:async k=>data.get(k),put:async(k,v)=>data.set(k,structuredClone(v)),delete:async k=>data.delete(k),
  transaction:fn=>{const next=tail.then(()=>fn(storage));tail=next.catch(()=>{});return next}};
 const env={GOOGLE_CLIENT_ID:"synthetic.apps.googleusercontent.com",GOOGLE_CLIENT_SECRET:"synthetic-only",YOUTUBE_OWNER_CHANNEL_ID:owner,YOUTUBE_QUOTA_PROJECT_ID:"test-youtube-project",
  ARCHIVE_CONSENT_POLICY_VERSION:FULL_ARCHIVE_POLICY.version,ARCHIVE_CONSENT_POLICY_SHA256:FULL_ARCHIVE_POLICY.sha256,ARCHIVE_CONSENT_POLICY_URL:FULL_ARCHIVE_POLICY.url,ARCHIVE_CONSENT_POLICY_TEXT:FULL_ARCHIVE_NOTICE_BINDING,
  ARCHIVE_SCHEDULED_GRANTS_ENABLED:"true",ARCHIVE_SCHEDULED_GRANT_KEY:"12".repeat(32)};
 const store=new ArchiveConsentStore(storage,env);
 env.ARCHIVE_CONSENT={idFromName:n=>n,get:()=>({fetch:async req=>{requests.push({path:new URL(req.url).pathname,body:await req.clone().text()});return store.fetch(req)}})};
 const props={channelId:owner,archiveConsentGrantId:grant,refreshToken:initial,accessToken:access,expiresAt:Date.now()+3600000};
 let refreshes=0;
 const complete=async(_env,p)=>{refreshes++;assert.equal(p.channelId,owner);assert.equal(p.archiveConsentGrantId,grant);assert.ok([initial,rotated].includes(p.refreshToken));return {...p,accessToken:access,refreshToken:rotated,expiresAt:Date.now()+3600000}};
 const open=(over={})=>openScheduledOwnerGrant({env,admitRefresh:async()=>true,refreshGoogle:complete,...over});
 return {env,props,data,requests,storage,store,accept:(g=grant)=>recordArchiveAcceptance(env,owner,g,FULL_ARCHIVE_POLICY),enroll:()=>enrollScheduledOwnerGrant(env,props,providerBinding),open,refreshes:()=>refreshes,status:()=>exchangeArchiveConsentInternal(env,"/scheduled-status",{channel:owner})};
}
test("scheduled grant requires actual full-policy opt-in and secret; enrollment encrypts only authorized refresh material",async()=>{
 const f=fixture();
 await assert.rejects(f.enroll,/owner_consent_required/);
 await f.accept();f.env.ARCHIVE_SCHEDULED_GRANTS_ENABLED="false";await assert.rejects(f.enroll,/scheduled_grants_disabled/);
 f.env.ARCHIVE_SCHEDULED_GRANTS_ENABLED="true";const key=f.env.ARCHIVE_SCHEDULED_GRANT_KEY;delete f.env.ARCHIVE_SCHEDULED_GRANT_KEY;
 await assert.rejects(f.enroll,/scheduled_encryption_unconfigured/);f.env.ARCHIVE_SCHEDULED_GRANT_KEY=key;
 await assert.rejects(()=>enrollScheduledOwnerGrant(f.env,{...f.props,channelId:"UC"+"b".repeat(22)},providerBinding),/scheduled_grant_invalid/);
 assert.deepEqual(await f.enroll(),{enrolled:true,existing:false});const stored=structuredClone(f.data.get("scheduled/"+owner));
 assert.deepEqual(await f.enroll(),{enrolled:true,existing:true});assert.deepEqual(f.data.get("scheduled/"+owner),stored);
 const persisted=JSON.stringify([...f.data]);const wire=JSON.stringify(f.requests);
 for(const s of [initial,access,key]){assert.equal(persisted.includes(s),false);assert.equal(wire.includes(s),false)}
 assert.equal(stored.envelope.iv.length,16);assert.notEqual(stored.envelope.ciphertext,initial);
 await f.accept(other);await assert.rejects(()=>enrollScheduledOwnerGrant(f.env,{...f.props,archiveConsentGrantId:other},providerBinding),/archive_consent_unavailable/);
});
test("scheduled refresh rotates durable ciphertext and records successful refresh without extra consent",async()=>{
 const f=fixture();await f.accept();await f.enroll();const before=f.data.get("scheduled/"+owner).envelope;
 const g=await f.open();assert.deepEqual(Object.keys(g).sort(),["channel","getGoogleBearer","grantId"]);
 await assert.rejects(()=>g.getGoogleBearer({requireFresh:false}),/scheduled_fresh_refresh_required/);
 assert.equal(await g.getGoogleBearer({requireFresh:true}),"Bearer "+access);
 const after=f.data.get("scheduled/"+owner).envelope;assert.notEqual(after.revision,before.revision);assert.notEqual(after.ciphertext,before.ciphertext);
 assert.equal((await f.status()).state,"ready");assert.equal(f.refreshes(),1);
 const again=await f.open({refreshGoogle:async(_env,p)=>{assert.equal(p.refreshToken,rotated);return {...p,accessToken:access,expiresAt:Date.now()+3600000}}});
 assert.equal(await again.getGoogleBearer({requireFresh:true}),"Bearer "+access);
 assert.equal(JSON.stringify([...f.data]).includes(rotated),false);assert.equal(JSON.stringify(f.requests).includes(rotated),false);
});
test("scheduled authorization is bound to client, policy, authenticated grant and original consent",async()=>{
 for(const mode of ["key","client","policy","tamper","gate"]){
  const f=fixture();await f.accept();await f.enroll();
  if(mode==="key")f.env.ARCHIVE_SCHEDULED_GRANT_KEY="34".repeat(32);
  if(mode==="client")f.env.GOOGLE_CLIENT_ID="other.apps.googleusercontent.com";
  if(mode==="policy")f.env.ARCHIVE_CONSENT_POLICY_VERSION="archive-cloud-v3";
  if(mode==="tamper"){const s=f.data.get("scheduled/"+owner);s.envelope.ciphertext=(s.envelope.ciphertext[0]==="A"?"B":"A")+s.envelope.ciphertext.slice(1)}
  if(mode==="gate"){const g=await f.open({admitRefresh:async()=>false});await assert.rejects(()=>g.getGoogleBearer({requireFresh:true}),/scheduled_refresh_not_admitted/)}
  else await assert.rejects(async()=>{const g=await f.open();await g.getGoogleBearer({requireFresh:true})});
  assert.equal(f.refreshes(),0);
 }
});
test("local consent revoke and explicit project revocation remove scheduled authorization, not unrelated grants",async()=>{
 for(const project of [false,true]){
  const f=fixture();await f.accept();await f.enroll();const g=await f.open();
  if(project)await beginArchiveProjectRevocation(f.env,owner,grant);
  else await revokeArchiveConsent(f.env,owner,grant);
  assert.equal(f.data.has("scheduled/"+owner),false);
  await assert.rejects(()=>g.getGoogleBearer({requireFresh:true}),/owner_consent_required/);
  await assert.rejects(f.open,/scheduled_grant_not_ready/);assert.equal(f.refreshes(),0);
 }
});
test("one refresh claim across callers; unknown refresh never silently repeats",async()=>{
 const f=fixture();await f.accept();await f.enroll();
 let entered,release;const started=new Promise(r=>entered=r),wait=new Promise(r=>release=r);
 const a=await f.open({refreshGoogle:async()=>{entered();await wait;throw Object.assign(Error("synthetic"),{diagnosticStage:"google_token_network"})}}),b=await f.open();
 const first=a.getGoogleBearer({requireFresh:true});await started;
 await assert.rejects(()=>b.getGoogleBearer({requireFresh:true}),/archive_consent_unavailable/);
 release();await assert.rejects(first,/scheduled_google_refresh_failed/);
 assert.equal((await f.status()).state,"refresh_pending");await assert.rejects(f.open,/scheduled_grant_not_ready/);
 assert.equal(f.refreshes(),0);
});
test("positive invalid_grant revokes exact consent, known rejection only releases claim",async()=>{
 for(const reason of ["google_token_invalid_grant","google_token_invalid_client","google_token_denied"]){
  const f=fixture();await f.accept();await f.enroll();
  const g=await f.open({refreshGoogle:async()=>{throw Object.assign(Error("synthetic"),{diagnosticStage:reason})}});
  await assert.rejects(()=>g.getGoogleBearer({requireFresh:true}),/scheduled_google_refresh_failed/);
  if(reason==="google_token_invalid_grant"){assert.equal(f.data.has("scheduled/"+owner),false);await assert.rejects(()=>verifyArchiveConsent(f.env,owner,grant),/owner_consent_required/)}
  else {assert.equal((await f.status()).state,"ready");assert.equal(await verifyArchiveConsent(f.env,owner,grant),true)}
 }
});

function transitionFixture(){
 const f=fixture();f.env.ARCHIVE_FULL_CONSENT_TRANSITION_ENABLED="true";
 const clientId="https://chatgpt.com/oauth/client.json";
 const ctx={props:{...f.props,archiveConsentGrantId:undefined,expiresAt:Date.now()-1000},auth:{token:"synthetic-mcp-access",userId:owner,audience:ORIGIN+"/mcp",scope:[READ],clientId}};
 const summary={grantId:"synthetic-provider-grant",userId:owner,expiresAt:Math.floor(Date.now()/1000)+600,scope:[READ],grant:{clientId,props:{channelId:owner}}};
 f.env.OAUTH_PROVIDER={unwrapToken:async token=>{assert.equal(token,ctx.auth.token);return summary}};
 const prepare=()=>prepareScheduledConsent(f.env,ctx),complete=()=>completeScheduledConsent(f.env,ctx);
 const post=(code,over={},origin=ORIGIN)=>scheduledConsentPage(new Request(ORIGIN+SCHEDULED_CONSENT_PATH,{method:"POST",headers:{origin,"content-type":"application/x-www-form-urlencoded"},body:new URLSearchParams({code,archive_opt_in:"accept",archive_policy_version:FULL_ARCHIVE_POLICY.version,archive_policy_sha256:FULL_ARCHIVE_POLICY.sha256,...over})}),f.env);
 return {...f,ctx,summary,prepare,complete,post};
}
test("existing authenticated grant can accept full policy once without Google reconnect or pre-consent token storage",async()=>{
 const f=transitionFixture();const first=await f.prepare();
 assert.equal(first.state,"awaiting_confirmation");assert.match(first.confirmationCode,/^[a-f0-9]{32}$/);assert.equal(first.confirmationUrl,ORIGIN+SCHEDULED_CONSENT_PATH);
 assert.equal(f.data.has("scheduled/"+owner),false);
 assert.equal(JSON.stringify([...f.data]).includes(first.confirmationCode),false);assert.equal(JSON.stringify(f.requests).includes(initial),false);
 assert.deepEqual(await f.complete(),{state:"awaiting_confirmation"});
 const get=await scheduledConsentPage(new Request(first.confirmationUrl),f.env);assert.equal(get.status,200);assert.match(await get.text(),/Одноразовый код/);assert.equal(f.data.has("scheduled/"+owner),false);
 const res=await f.post(first.confirmationCode);assert.equal(res.status,200);assert.match(await res.text(),/Условия подтверждены/);
 assert.equal(f.data.has("scheduled/"+owner),false);
 assert.deepEqual(await f.complete(),{state:"enrolled"});assert.deepEqual(await f.complete(),{state:"already_enrolled"});
 const record=f.data.get("scheduled/"+owner),grantId=record.envelope.grantId,accepted=f.data.get(owner+"/"+grantId);
 assert.equal(accepted.version,FULL_ARCHIVE_POLICY.version);assert.equal(accepted.verifiedAt,undefined);assert.equal(f.data.has("transition/"+owner),false);
 assert.equal(JSON.stringify([...f.data]).includes(initial),false);assert.equal(f.refreshes(),0);
 const g=await openScheduledOwnerGrant({env:f.env,admitRefresh:async()=>true,refreshGoogle:async(_env,p)=>{assert.equal(p.refreshToken,initial);assert.equal(p.archiveConsentGrantId,grantId);return {...p,accessToken:access,expiresAt:Date.now()+3600000}}});
 assert.equal(await g.getGoogleBearer({requireFresh:true}),"Bearer "+access);
 assert.ok(f.data.get(owner+"/"+grantId).verifiedAt>0);
});
test("consent form rejects wrong code, missing opt-in, stale policy, cross-origin and replay",async()=>{
 const f=transitionFixture(),p=await f.prepare();
 for(const res of [await f.post("a".repeat(32)),await f.post(p.confirmationCode,{archive_opt_in:"no"}),await f.post(p.confirmationCode,{archive_policy_sha256:"a".repeat(64)}),await f.post(p.confirmationCode,{},"https://other.invalid")])assert.equal(res.status,400);
 assert.deepEqual(await f.complete(),{state:"awaiting_confirmation"});
 assert.equal((await f.post(p.confirmationCode)).status,200);assert.equal((await f.post(p.confirmationCode)).status,400);
 assert.deepEqual(await f.complete(),{state:"enrolled"});
});
test("same stable provider grant must finalize; another authenticated grant or unverified caller cannot enroll",async()=>{
 const f=transitionFixture(),p=await f.prepare();assert.equal((await f.post(p.confirmationCode)).status,200);
 f.summary.grantId="another-provider-grant";await assert.rejects(f.complete,/archive_consent_unavailable/);
 f.summary.grantId="synthetic-provider-grant";f.ctx.auth.userId="UC"+"b".repeat(22);await assert.rejects(f.complete,/scheduled_transition_owner_required/);
 f.ctx.auth.userId=owner;assert.deepEqual(await f.complete(),{state:"enrolled"});
});
test("expired challenge and local stop cannot enroll or revive a prior confirmation; legacy consent stays intact",async()=>{
 const f=transitionFixture();f.data.set(owner+"/"+grant,{state:"accepted",channel:owner,grantId:grant,purpose:"youtube-caption-to-private-github-v1",version:"archive-cloud-v3",sha256:"a".repeat(64),policyUrl:FULL_ARCHIVE_POLICY.url,acceptedAt:Date.now()-1000,verifiedAt:Date.now()-1000});const legacy=structuredClone(f.data.get(owner+"/"+grant));let p=await f.prepare();
 f.data.get("transition/"+owner).expiresAt=Date.now()-1;assert.equal((await f.post(p.confirmationCode)).status,400);
 p=await f.prepare();assert.equal((await f.post(p.confirmationCode)).status,200);
 assert.deepEqual(await stopScheduledConsent(f.env,f.ctx),{stopped:true,googleRevoked:false});assert.deepEqual(await f.complete(),{state:"missing"});
 assert.deepEqual(f.data.get(owner+"/"+grant),legacy);
 p=await f.prepare();await f.post(p.confirmationCode);await f.complete();
 const scheduledId=f.data.get("scheduled/"+owner).envelope.grantId;
 await stopScheduledConsent(f.env,f.ctx);assert.equal(f.data.has("scheduled/"+owner),false);
 await assert.rejects(()=>verifyArchiveConsent(f.env,owner,scheduledId),/owner_consent_required/);assert.deepEqual(f.data.get(owner+"/"+grant),legacy);
});

test("local stop remains reachable with disabled flags, missing key or changed policy; cannot resurrect prior full grants",async()=>{
 const f=transitionFixture();const p=await f.prepare();await f.post(p.confirmationCode);await f.complete();
 const old=f.data.get("scheduled/"+owner),id=old.envelope.grantId;
 // Corrupt the active envelope binding and remove its key: a local stop
 // still records the cutoff and removes encrypted material.
 old.envelope.clientSha256="b".repeat(64);
 delete f.env.ARCHIVE_SCHEDULED_GRANT_KEY;f.env.ARCHIVE_SCHEDULED_GRANTS_ENABLED="false";f.env.ARCHIVE_FULL_CONSENT_TRANSITION_ENABLED="false";f.env.ARCHIVE_CONSENT_POLICY_VERSION="archive-cloud-v3";
 assert.deepEqual(await stopScheduledConsent(f.env,f.ctx),{stopped:true,googleRevoked:false});
 assert.equal(f.data.has("scheduled/"+owner),false);assert.ok(f.data.has("full-stop/"+owner));
 f.env.ARCHIVE_CONSENT_POLICY_VERSION=FULL_ARCHIVE_POLICY.version;
 await assert.rejects(()=>verifyArchiveConsent(f.env,owner,id),/owner_consent_required/);
});
test("authenticated MCP local controls require exact arguments and never request a Google bearer",async()=>{
 const calls=[];const env={allowedChannel:owner,cloudArchiveEnv:{},getGoogleBearer:async()=>{throw Error("unexpected Google request")},fullArchiveControl:{prepare:async()=>{calls.push("prepare");return {state:"awaiting_confirmation"}},complete:async()=>{calls.push("complete");return {state:"enrolled"}},stop:async()=>{calls.push("stop");return {stopped:true,googleRevoked:false}}}};
 const rpc=(method,params={})=>core.fetch(new Request("https://fixture.invalid/mcp",{method:"POST",body:JSON.stringify({jsonrpc:"2.0",id:1,method,params})}),env).then(r=>r.json());
 const list=(await rpc("tools/list")).result.tools.map(x=>x.name);
 assert.ok(list.includes("youtube_cloud_archive_full_consent_prepare"));assert.ok(list.includes("youtube_cloud_archive_full_consent_stop"));
 const call=(name,args={})=>rpc("tools/call",{name:"youtube_cloud_archive_full_consent_"+name,arguments:args});
 assert.equal((await call("prepare",{code:"not-allowed"})).result.isError,true);
 assert.equal((await call("stop")).result.isError,true);assert.deepEqual(calls,[]);
 await call("prepare");await call("complete");await call("stop",{confirm:"stop-full-archive"});assert.deepEqual(calls,["prepare","complete","stop"]);
 env.fullArchiveControl={stop:env.fullArchiveControl.stop};
 const only=(await rpc("tools/list")).result.tools.map(x=>x.name);
 assert.ok(only.includes("youtube_cloud_archive_full_consent_stop"));assert.equal(only.includes("youtube_cloud_archive_full_consent_prepare"),false);
 assert.equal((await call("complete")).result.isError,true);
 delete env.getGoogleBearer;
 assert.equal((await call("stop",{confirm:"stop-full-archive"})).result.isError,true);
});
