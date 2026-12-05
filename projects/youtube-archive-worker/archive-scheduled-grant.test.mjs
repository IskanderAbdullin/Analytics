import test from "node:test";
import assert from "node:assert/strict";
import {ArchiveConsentStore,recordArchiveAcceptance,revokeArchiveConsent,beginArchiveProjectRevocation,exchangeArchiveConsentInternal,verifyArchiveConsent} from "./archive-consent.mjs";
import {FULL_ARCHIVE_POLICY,FULL_ARCHIVE_NOTICE_BINDING} from "./archive-full-notice.mjs";
import {enrollScheduledOwnerGrant,openScheduledOwnerGrant} from "./archive-scheduled-grant.mjs";
const owner="UC"+"a".repeat(22),grant="12345678-1234-4123-8123-123456789abc",other="12345678-1234-4123-8123-123456789abd";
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
 return {env,props,data,requests,storage,store,accept:(g=grant)=>recordArchiveAcceptance(env,owner,g,FULL_ARCHIVE_POLICY),enroll:()=>enrollScheduledOwnerGrant(env,props),open,refreshes:()=>refreshes,status:()=>exchangeArchiveConsentInternal(env,"/scheduled-status",{channel:owner})};
}
test("scheduled grant requires actual full-policy opt-in and secret; enrollment encrypts only authorized refresh material",async()=>{
 const f=fixture();
 await assert.rejects(f.enroll,/owner_consent_required/);
 await f.accept();f.env.ARCHIVE_SCHEDULED_GRANTS_ENABLED="false";await assert.rejects(f.enroll,/scheduled_grants_disabled/);
 f.env.ARCHIVE_SCHEDULED_GRANTS_ENABLED="true";const key=f.env.ARCHIVE_SCHEDULED_GRANT_KEY;delete f.env.ARCHIVE_SCHEDULED_GRANT_KEY;
 await assert.rejects(f.enroll,/scheduled_encryption_unconfigured/);f.env.ARCHIVE_SCHEDULED_GRANT_KEY=key;
 await assert.rejects(()=>enrollScheduledOwnerGrant(f.env,{...f.props,channelId:"UC"+"b".repeat(22)}),/scheduled_grant_invalid/);
 assert.deepEqual(await f.enroll(),{enrolled:true,existing:false});const stored=structuredClone(f.data.get("scheduled/"+owner));
 assert.deepEqual(await f.enroll(),{enrolled:true,existing:true});assert.deepEqual(f.data.get("scheduled/"+owner),stored);
 const persisted=JSON.stringify([...f.data]);const wire=JSON.stringify(f.requests);
 for(const s of [initial,access,key]){assert.equal(persisted.includes(s),false);assert.equal(wire.includes(s),false)}
 assert.equal(stored.envelope.iv.length,16);assert.notEqual(stored.envelope.ciphertext,initial);
 await f.accept(other);await assert.rejects(()=>enrollScheduledOwnerGrant(f.env,{...f.props,archiveConsentGrantId:other}),/archive_consent_unavailable/);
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
