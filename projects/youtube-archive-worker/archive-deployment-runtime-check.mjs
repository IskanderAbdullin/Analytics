// Offline real workerd integration. All values are synthetic. No real
// project, remote GitHub repository, Google credential or live source call.
// Run from this directory with the exact dependencies pinned in CI.
import assert from "node:assert/strict";
import {mkdtempSync,rmSync,readFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {build,version as esbuildVersion} from "esbuild";
import {Miniflare,convertV4MiniflareOptions} from "miniflare";
import {createRequire} from "node:module";
import {createHash} from "node:crypto";
import {ARCHIVE_NOTICE_URL} from "./archive-policy-publication.mjs";
import {ARCHIVE_WORKER_VERSION} from "./archive-deployment-health.mjs";
import {FULL_ARCHIVE_POLICY,FULL_ARCHIVE_NOTICE_BINDING,FULL_ARCHIVE_NOTICE_TEXT} from "./archive-full-notice.mjs";
const require=createRequire(import.meta.url);
const projectId="test-youtube-project",channel="UC"+"a".repeat(22);
const oldGrant="12345678-1234-4123-8123-123456789abc",fullGrant="22345678-1234-4123-8123-123456789abc";
const notice="Synthetic legacy policy notice.\n",hash=v=>createHash("sha256").update(v).digest("hex");
const legacyPolicy={ARCHIVE_CONSENT_POLICY_VERSION:"fixture-1",ARCHIVE_CONSENT_POLICY_SHA256:hash(notice),ARCHIVE_CONSENT_POLICY_URL:ARCHIVE_NOTICE_URL,ARCHIVE_CONSENT_POLICY_TEXT:notice};
const fullPolicy={ARCHIVE_CONSENT_POLICY_VERSION:FULL_ARCHIVE_POLICY.version,ARCHIVE_CONSENT_POLICY_SHA256:FULL_ARCHIVE_POLICY.sha256,ARCHIVE_CONSENT_POLICY_URL:FULL_ARCHIVE_POLICY.url,ARCHIVE_CONSENT_POLICY_TEXT:FULL_ARCHIVE_NOTICE_BINDING};
const observedUtc=new Date(Date.now()-1000).toISOString();
const bindings={GOOGLE_CLIENT_ID:"example.apps.googleusercontent.com",GOOGLE_CLIENT_SECRET:"synthetic-only",YOUTUBE_OWNER_CHANNEL_ID:channel,YOUTUBE_QUOTA_PROJECT_ID:projectId,QUOTA_DISPATCH_ENABLED:"false",
 YOUTUBE_QUOTA_CONSOLE_OBSERVATION:JSON.stringify({projectId,observedUtc,limitUnits:10000,usedUnits:11,source:"google_cloud_console"}),...legacyPolicy};
const dir=mkdtempSync(join(tmpdir(),"archive-runtime-fixture-")),bundlePath=join(dir,"runtime-bundle.mjs"),checks=[];
const consentOrigin="https://archive-consent.internal",quotaOrigin="https://quota.internal";
const post=(stub,origin,path,body)=>stub.fetch(origin+path,{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify(body)});
const read=async(stub,origin,path,body,status=200)=>{const r=await post(stub,origin,path,body);assert.equal(r.status,status,path);return r.json()};
const op={operationId:"p3-download-"+"a".repeat(32),clientId:"youtube-archive-owner",units:291,projectId};
const providerGrantSha256="b".repeat(64),code="c".repeat(32);
const clientSha256=hash(bindings.GOOGLE_CLIENT_ID),revision="32345678-1234-4123-8123-123456789abc";
const envelope={channel,grantId:fullGrant,providerGrantSha256,projectId,clientSha256,policySha256:FULL_ARCHIVE_POLICY.sha256,revision,iv:"A".repeat(16),ciphertext:"B".repeat(32)};
const purpose="youtube-caption-to-private-github-v1";
async function health(mf,expectedNotice){
 const res=await mf.dispatchFetch("http://localhost/healthz");assert.equal(res.status,200);
 const h=await res.json();assert.equal(h.version,ARCHIVE_WORKER_VERSION);assert.equal(h.quotaDispatchEnabled,false);assert.equal(h.quotaCoordinatorConfigured,true);assert.equal(h.archiveConsentConfigured,true);assert.equal(h.archivePolicyPublished,true);assert.equal(h.fullPolicyPublished,expectedNotice===FULL_ARCHIVE_NOTICE_TEXT);assert.equal(h.fullDispatchEnabled,false);assert.equal(h.fullConsentAvailable,expectedNotice===FULL_ARCHIVE_NOTICE_TEXT);assert.equal(h.fullKeyReady,expectedNotice===FULL_ARCHIVE_NOTICE_TEXT);
 const pub=await mf.dispatchFetch("http://localhost/privacy");assert.equal(pub.status,200);assert.equal(await pub.text(),expectedNotice);
}
async function stubs(mf){
 const a=await mf.getDurableObjectNamespace("ARCHIVE_CONSENT"),q=await mf.getDurableObjectNamespace("QUOTA_COORDINATOR");
 return {c:a.get(a.idFromName(purpose)),q:q.get(q.idFromName("youtube-data-api-project-v1"))};
}
async function assertLedger(q){
 const s=await(await q.fetch(quotaOrigin+"/status")).json();assert.equal(s.activeLease.operationId,op.operationId);assert.equal(s.activeLease.status,"unknown");assert.equal(s.chargedUnits,291);
}
try{
 await build({entryPoints:["oauth.mjs"],bundle:true,format:"esm",platform:"browser",external:["cloudflare:*"],outfile:bundlePath});
 const settings={modules:true,script:readFileSync(bundlePath,"utf8"),compatibilityDate:"2026-11-25",compatibilityFlags:["global_fetch_strictly_public"],bindings,kvNamespaces:["OAUTH_KV"],durableObjects:{ARCHIVE_CONSENT:{className:"ArchiveConsent",useSQLite:true},QUOTA_COORDINATOR:{className:"QuotaCoordinator",useSQLite:true}},resourcePersistencePath:join(dir,"state"),host:"127.0.0.1",cf:false,telemetry:{enabled:false}};
 const open=over=>new Miniflare(convertV4MiniflareOptions({...settings,...over}));
 let mf=open({});
 try{
  await health(mf,notice);
  const {c,q}=await stubs(mf);
  const old={channel,grantId:oldGrant,purpose,version:"fixture-1",sha256:hash(notice),policyUrl:ARCHIVE_NOTICE_URL,acceptedAt:Date.now()-500};
  assert.equal((await read(c,consentOrigin,"/accept",old)).accepted,true);
  assert.equal((await read(c,consentOrigin,"/read",{channel,grantId:oldGrant})).record.state,"accepted");
  const o=await read(q,quotaOrigin,"/observe",{ownerVerification:"owner_grant_verified",ownerPrincipal:channel,projectId,source:"google_cloud_console",observedUtc,limitUnits:10000,usedUnits:11});assert.equal(o.stored,true);
  assert.equal((await read(q,quotaOrigin,"/reserve",op)).status,"reserved");
  assert.equal((await read(q,quotaOrigin,"/started",{operationId:op.operationId,projectId})).newlyStarted,true);
  await read(q,quotaOrigin,"/unknown",{operationId:op.operationId});await assertLedger(q);
  // The full scheduler is dormant for a legacy installation. No source
  // or destination credentials have been supplied in this fixture.
  const idle=await q.fetch(quotaOrigin+"/full-scheduled",{method:"POST"});assert.equal(idle.status,200);assert.equal((await idle.json()).reason,"full_runtime_not_initialized");
  assert.equal((await q.fetch(quotaOrigin+"/full-scheduled")).status,404);
  assert.equal((await post(q,quotaOrigin,"/full-scheduled",{})).status,404);
  assert.equal((await q.fetch(quotaOrigin+"/full-scheduled?operation=fixture",{method:"POST"})).status,404);
  assert.equal((await mf.dispatchFetch("http://localhost/full-scheduled",{method:"POST"})).status,404);
  checks.push("legacy health, real SQLite unknown lease, private scheduled route closed to arguments and public requests");
 }finally{await mf.dispose()}
 const fullBindings={...bindings,...fullPolicy,ARCHIVE_SCHEDULED_GRANTS_ENABLED:"true",ARCHIVE_FULL_CONSENT_TRANSITION_ENABLED:"true",ARCHIVE_SCHEDULED_GRANT_KEY:"12".repeat(32),ARCHIVE_FULL_DISPATCH_ENABLED:"false",ARCHIVE_FULL_MAINTENANCE_ENABLED:"true"};
 mf=open({bindings:fullBindings});
 try{
  await health(mf,FULL_ARCHIVE_NOTICE_TEXT);const {c,q}=await stubs(mf);await assertLedger(q);
  assert.equal((await read(c,consentOrigin,"/read",{channel,grantId:oldGrant})).record.state,"accepted");
  assert.equal((await read(c,consentOrigin,"/scheduled-status",{channel})).state,"missing");
  const prep={channel,providerGrantSha256,challengeSha256:hash(code),newGrantId:fullGrant,expiresAt:Date.now()+300000};
  assert.equal((await read(c,consentOrigin,"/transition-prepare",prep)).state,"pending");
  // Direct DO access is the isolated fixture only. Production uses an
  // authenticated owner flow and actual encryption, tested separately.
  assert.equal((await read(c,consentOrigin,"/transition-finalize",{channel,providerGrantSha256,envelope},409)).error,"scheduled_grant_conflict");
  assert.equal((await read(c,consentOrigin,"/transition-confirm",{channel,challengeSha256:"0".repeat(64)},409)).error,"scheduled_grant_conflict");
  assert.equal((await read(c,consentOrigin,"/transition-confirm",{channel,challengeSha256:hash(code)})).confirmed,true);
  assert.equal((await read(c,consentOrigin,"/transition-finalize",{channel,providerGrantSha256,envelope})).enrolled,true);
  assert.deepEqual(await read(c,consentOrigin,"/scheduled-status",{channel}),{state:"ready",grantId:fullGrant});
  const refreshId="42345678-1234-4123-8123-123456789abc";
  assert.deepEqual((await read(c,consentOrigin,"/scheduled-claim",{channel,grantId:fullGrant,refreshId})).envelope,envelope);
  assert.equal((await read(c,consentOrigin,"/scheduled-claim",{channel,grantId:fullGrant,refreshId},409)).error,"scheduled_grant_conflict");
  // Full production scheduler cannot run without private destination.
  assert.equal((await q.fetch(quotaOrigin+"/full-scheduled",{method:"POST"})).status,503);await assertLedger(q);
  checks.push("full notice exact bytes, legacy storage retained, real durable confirmation and refresh claim, missing destination fails closed");
 }finally{await mf.dispose()}
 mf=open({bindings:{...fullBindings,ARCHIVE_SCHEDULED_GRANT_KEY:"",ARCHIVE_FULL_CONSENT_TRANSITION_ENABLED:"false"}});
 try{
  const {c,q}=await stubs(mf);await assertLedger(q);
  const h=await(await mf.dispatchFetch("http://localhost/healthz")).json();assert.equal(h.fullKeyReady,false);assert.equal(h.fullConsentAvailable,false);assert.equal(h.fullDispatchEnabled,false);
  assert.deepEqual(await read(c,consentOrigin,"/scheduled-status",{channel}),{state:"refresh_pending",grantId:fullGrant});
  assert.equal((await read(c,consentOrigin,"/scheduled-stop",{channel})).stopped,true);
  assert.equal((await read(c,consentOrigin,"/scheduled-status",{channel})).state,"missing");
  assert.equal((await read(c,consentOrigin,"/read",{channel,grantId:fullGrant})).record.state,"revoked");
  assert.equal((await read(c,consentOrigin,"/read",{channel,grantId:oldGrant})).record.state,"accepted");
  checks.push("unknown refresh survives restart; local stop independent of encryption key; legacy grant and quota unchanged");
 }finally{await mf.dispose()}
 mf=open({bindings:fullBindings});
 try{
  const {c,q}=await stubs(mf);await assertLedger(q);
  assert.equal((await read(c,consentOrigin,"/scheduled-status",{channel})).state,"missing");
  assert.equal((await read(c,consentOrigin,"/read",{channel,grantId:fullGrant})).record.state,"revoked");
  assert.equal((await read(c,consentOrigin,"/scheduled-enroll",{channel,envelope},409)).error,"scheduled_grant_conflict");
  checks.push("restart preserves full stop tombstone, cannot reenroll old grant");
 }finally{await mf.dispose()}
 mf=open({bindings:{...bindings,ARCHIVE_CONSENT_POLICY_VERSION:"",ARCHIVE_CONSENT_POLICY_SHA256:"",ARCHIVE_CONSENT_POLICY_URL:"",ARCHIVE_CONSENT_POLICY_TEXT:""},durableObjects:undefined,resourcePersistencePath:undefined});
 try{
  const h=await(await mf.dispatchFetch("http://localhost/healthz")).json();
  assert.equal(h.archiveConsentConfigured,false);assert.equal(h.archivePolicyPublished,false);assert.equal(h.quotaCoordinatorConfigured,false);assert.equal(h.quotaDispatchEnabled,false);
  assert.equal((await mf.dispatchFetch("http://localhost/privacy")).status,404);
  checks.push("no-bindings health remains fail closed");
 }finally{await mf.dispose()}
 console.log(JSON.stringify({ok:true,esbuildVersion,wranglerVersion:require("wrangler/package.json").version,checks}));
}finally{rmSync(dir,{recursive:true,force:true,maxRetries:3,retryDelay:100})}
