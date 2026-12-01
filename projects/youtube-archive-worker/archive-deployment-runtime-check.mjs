import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { build, version as esbuildVersion } from "esbuild";
import { Miniflare, convertV4MiniflareOptions } from "miniflare";
import { createRequire } from "node:module";
import { createHash } from "node:crypto";
import { ARCHIVE_NOTICE_URL } from "./archive-policy-publication.mjs";
const require=createRequire(import.meta.url);
const projectId="test-youtube-project", channel="UC"+"a".repeat(22);
const grantId="12345678-1234-4123-8123-123456789abc";
const noticeText="Synthetic public notice.\n";
const version="fixture-1",sha256=createHash("sha256").update(noticeText).digest("hex"),policyUrl=ARCHIVE_NOTICE_URL;
const binding={
 GOOGLE_CLIENT_ID:"example.apps.googleusercontent.com",GOOGLE_CLIENT_SECRET:"synthetic-only",
 YOUTUBE_OWNER_CHANNEL_ID:channel,YOUTUBE_QUOTA_PROJECT_ID:projectId,QUOTA_DISPATCH_ENABLED:"false",
 ARCHIVE_CONSENT_POLICY_VERSION:version,ARCHIVE_CONSENT_POLICY_SHA256:sha256,
 ARCHIVE_CONSENT_POLICY_URL:policyUrl,ARCHIVE_CONSENT_POLICY_TEXT:noticeText
};
const fixtureDir=mkdtempSync(join(tmpdir(),"archive-runtime-fixture-"));
const bundlePath=join(fixtureDir,"runtime-bundle.mjs");
try {
await build({entryPoints:["oauth.mjs"],bundle:true,format:"esm",platform:"browser",external:["cloudflare:*"],outfile:bundlePath});
const settings={modules:true,scriptPath:bundlePath,compatibilityDate:"2026-11-25",
 compatibilityFlags:["global_fetch_strictly_public"],bindings:binding,kvNamespaces:["OAUTH_KV"],
 durableObjects:{ArchiveConsent:{className:"ArchiveConsent",useSQLite:true},QuotaCoordinator:{className:"QuotaCoordinator",useSQLite:true}},
 resourcePersistencePath:join(fixtureDir,"state")};
// Binding names must match production config.
settings.durableObjects={ARCHIVE_CONSENT:settings.durableObjects.ArchiveConsent,QUOTA_COORDINATOR:settings.durableObjects.QuotaCoordinator};
const post=(stub,origin,path,body)=>stub.fetch(origin+path,{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify(body)});
const checks=[];
async function check(mf,restarted){
 const h=await mf.dispatchFetch("http://localhost/healthz");
 assert.equal(h.status,200);
 const health=await h.json();
 assert.equal(health.version,"0.2.6");
 assert.equal(health.archiveConsentConfigured,true);
 assert.equal(health.archivePolicyConfigured,true);
 assert.equal(health.archivePolicyPublished,true);
 const notice=await mf.dispatchFetch("http://localhost/privacy");
 assert.equal(notice.status,200);assert.equal(await notice.text(),noticeText);
 checks.push(restarted?"restart notice bytes":"public notice bytes");
 assert.equal(health.quotaCoordinatorConfigured,true);
 assert.equal(health.quotaProjectConfigured,true);
 assert.equal(health.quotaDispatchEnabled,false);
 checks.push(restarted?"restart health":"combined health");
 const ns=await mf.getDurableObjectNamespace("ARCHIVE_CONSENT");
 const stub=ns.get(ns.idFromName("youtube-caption-to-private-github-v1"));
 const accept={channel,grantId,purpose:"youtube-caption-to-private-github-v1",version,sha256,policyUrl,acceptedAt:Date.now()-1000};
 const read=()=>post(stub,"https://archive-consent.internal","/read",{channel,grantId});
 if(!restarted){
  assert.equal((await (await read()).json()).record,null);
  const bad=await post(stub,"https://archive-consent.internal","/accept",{...accept,sha256:"b".repeat(64)});
  assert.equal(bad.status,409);
  const ok=await post(stub,"https://archive-consent.internal","/accept",accept);
  assert.equal(ok.status,200);assert.equal((await ok.json()).accepted,true);
  const record=(await (await read()).json()).record;
  assert.equal(record.state,"accepted");assert.equal(record.sha256,sha256);assert.equal(record.verifiedAt,accept.acceptedAt);
  const validity=await post(stub,"https://archive-consent.internal","/google-valid",{channel,grantId,verifiedAt:Date.now()-100});
  assert.equal(validity.status,200);assert.equal((await validity.json()).recorded,true);
  checks.push("server validity receipt without token storage");
  const bind=await post(stub,"https://archive-consent.internal","/bind-pilot",{channel,grantId});
  assert.equal(bind.status,200);const receipt=await bind.json();assert.match(receipt.grantSha256,/^[a-f0-9]{64}$/);
  assert.equal((await (await post(stub,"https://archive-consent.internal","/pilot-state",{channel,grantSha256:receipt.grantSha256})).json()).state,"accepted");
  const revoke=await post(stub,"https://archive-consent.internal","/revoke",{channel,grantId});
  assert.equal((await (await post(stub,"https://archive-consent.internal","/pilot-state",{channel,grantSha256:receipt.grantSha256})).json()).state,"revoked");
  checks.push("pilot grant digest binding and revocation")
  assert.equal((await revoke.json()).revoked,true);
  assert.equal((await post(stub,"https://archive-consent.internal","/accept",accept)).status,409);
  const projectOp="aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
  const claim=await post(stub,"https://archive-consent.internal","/project-revoke-begin",{channel,grantId,operation:projectOp,requestedAt:Date.now()});
  assert.equal((await claim.json()).started,true);
  const finish=await post(stub,"https://archive-consent.internal","/project-revoke-finish",{channel,operation:projectOp,state:"unknown"});
  assert.equal((await finish.json()).state,"unknown");
  checks.push("project-wide stop and unknown outcome");
  checks.push("consent accept/read/revoke/tombstone");
 }else{
  assert.equal((await (await read()).json()).record.state,"revoked");
  const repeat=await post(stub,"https://archive-consent.internal","/project-revoke-begin",{channel,grantId,operation:"bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",requestedAt:Date.now()});
  assert.deepEqual(await repeat.json(),{started:false,state:"unknown"});
  checks.push("project revocation ambiguity persists across restart");
  checks.push("consent revocation persists");
 }
 const qns=await mf.getDurableObjectNamespace("QUOTA_COORDINATOR");
 const q=qns.get(qns.idFromName("youtube-data-api-project-v1"));
 const op={operationId:"p3-download-"+"a".repeat(32),clientId:"youtube-archive-owner",units:291,projectId};
 if(!restarted){
  const obs=await post(q,"https://quota.internal","/observe",{ownerVerification:"owner_grant_verified",ownerPrincipal:channel,projectId,source:"google_cloud_console",observedUtc:new Date(Date.now()-500).toISOString(),limitUnits:10000,usedUnits:0});
  assert.equal(obs.status,200);assert.equal((await obs.json()).stored,true);
  const res=await post(q,"https://quota.internal","/reserve",op);
  assert.equal(res.status,200);assert.equal((await res.json()).status,"reserved");
  assert.equal((await post(q,"https://quota.internal","/reserve",{...op,operationId:"p3-download-"+"b".repeat(32)})).status,409);
  checks.push("quota observe/reserve/exclusion");
 }else{
  const status=await q.fetch("https://quota.internal/status");
  const state=await status.json();
  assert.equal(state.activeLease.operationId,op.operationId);
  assert.equal(state.chargedUnits,291);
  checks.push("quota lease persists");
 }
}
let mf=new Miniflare(convertV4MiniflareOptions({...settings,host:"127.0.0.1",cf:false,telemetry:{enabled:false}}));
try{await check(mf,false)}finally{await mf.dispose()}
mf=new Miniflare(convertV4MiniflareOptions({...settings,host:"127.0.0.1",cf:false,telemetry:{enabled:false}}));
try{await check(mf,true)}finally{await mf.dispose()}
const absent=new Miniflare(convertV4MiniflareOptions({...settings,host:"127.0.0.1",cf:false,telemetry:{enabled:false},durableObjects:undefined,resourcePersistencePath:undefined,bindings:{...binding,ARCHIVE_CONSENT_POLICY_VERSION:"",ARCHIVE_CONSENT_POLICY_SHA256:"",ARCHIVE_CONSENT_POLICY_URL:"",ARCHIVE_CONSENT_POLICY_TEXT:""}}));
try{
 const r=await absent.dispatchFetch("http://localhost/healthz");
 assert.equal(r.status,200);
 const h=await r.json();
 assert.equal(h.archiveConsentConfigured,false);assert.equal(h.archivePolicyConfigured,false);assert.equal(h.archivePolicyPublished,false);assert.equal((await absent.dispatchFetch("http://localhost/privacy")).status,404);assert.equal(h.quotaCoordinatorConfigured,false);assert.equal(h.quotaDispatchEnabled,false);
 checks.push("no-bindings fail-closed health");
}finally{await absent.dispose()}
console.log(JSON.stringify({ok:true,esbuildVersion,wranglerVersion:require("wrangler/package.json").version,checks}));
} finally { rmSync(fixtureDir,{recursive:true,force:true,maxRetries:3,retryDelay:100}); }
