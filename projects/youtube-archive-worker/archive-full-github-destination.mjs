// Internal, one-operation private GitHub storage adapter. No routes, cron,
// token storage, scope changes or activation. The caller must use the durable
// combined cycle and a trusted owner/claim/consent gate; never MCP arguments.
import {prepareArchiveEnv,createFullArchiveGitHubTransport} from "./cloud-archive.mjs";
import {FULL_QUEUE_OPERATION} from "./archive-full-quota-plan.mjs";
import {QUEUE_SOURCE_TTL_MS} from "./archive-queue.mjs";
const need=(ok,code)=>{if(!ok)throw Error(code)};
const digest=v=>typeof v==="string"&&/^[a-f0-9]{64}$/.test(v)&&v!=="0".repeat(64);
const positive=v=>Number.isSafeInteger(v)&&v>0;
const hash=async raw=>Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",raw)),v=>v.toString(16).padStart(2,"0")).join("");
const stamp=v=>{const n=Date.parse(v);need(typeof v==="string"&&positive(n)&&new Date(n).toISOString()===v,"full_destination_time_invalid");return n};
const assetMatches=(a,aid,bytes,sha)=>positive(aid)&&a?.id===aid&&a.name==="caption.srt"&&a.state==="uploaded"&&a.size===bytes&&(a.digest===undefined||a.digest===null||a.digest==="sha256:"+sha);
const MAX=4*1024*1024;
// Testable orchestration over trusted private transport, which is deliberately
// separate from the production factory below. Neither is an RPC handler.
export function createArchiveStoreVerified({transport,authorize,clock=Date.now,recordExpected=null,recordIntent=null,recordRelease=null}){
 need(typeof transport?.check==="function"&&typeof transport?.operation==="function"&&typeof authorize==="function"&&typeof clock==="function"&&(recordExpected===null||typeof recordExpected==="function")&&(recordIntent===null||typeof recordIntent==="function")&&(recordRelease===null||typeof recordRelease==="function"),"full_destination_dependencies_invalid");
 return async function storeVerified({job,raw,trackSha256,sha256,bytes,cues,observedUtc,sourceExpiresUtc}){
  need(typeof job?.operationId==="string"&&FULL_QUEUE_OPERATION.test(job.operationId)&&typeof job.videoId==="string"&&/^[A-Za-z0-9_-]{11}$/.test(job.videoId)&&["combined","download","refresh"].includes(job.kind)&&job.state==="claimed","full_destination_job_invalid");
  need((job.kind==="combined"&&!job.trackSha256)||(job.kind==="download"||job.kind==="refresh")&&job.trackSha256===trackSha256,"full_destination_track_binding");
  need(raw instanceof Uint8Array&&positive(bytes)&&bytes===raw.length&&bytes<=MAX&&positive(cues)&&digest(trackSha256)&&digest(sha256)&&await hash(raw)===sha256,"full_destination_input_invalid");
  const observed=stamp(observedUtc),expires=stamp(sourceExpiresUtc),catalogObserved=stamp(job.observedUtc),catalogExpiry=stamp(job.sourceExpiresUtc);
  need(expires-observed<=QUEUE_SOURCE_TTL_MS&&observed>=catalogObserved&&observed<catalogExpiry,"full_destination_deadline_invalid");
  let consentGrantSha256;
  const gate=async phase=>{
   const now=clock();need(positive(now)&&observed<=now&&now<expires&&now<catalogExpiry&&now<stamp(job.claimUntilUtc),"full_destination_deadline_invalid");
   const granted=await authorize({job,phase});
   need(digest(granted)&&(!consentGrantSha256||granted===consentGrantSha256),"full_destination_consent_required");
   consentGrantSha256=granted;
  };
  const checked=async phase=>{await gate(phase);const branch=await transport.check();await gate(phase);return branch};
  const op=transport.operation(job.operationId);
  const branch=await checked("claim"),claimCommitSha=await op.claim(branch);
  need(typeof claimCommitSha==="string"&&/^[a-f0-9]{40}$/.test(claimCommitSha),"full_destination_claim_unverified");
  const intent={schema:"owner-full-archive-v1",phase:"intent",operationId:job.operationId,videoId:job.videoId,trackSha256,consentGrantSha256,claimCommitSha,sha256,bytes,cues,observedUtc,expiresUtc:sourceExpiresUtc};
  const body=JSON.stringify(intent);
  await checked("create");await op.verifyClaim(claimCommitSha);await gate("create");
  if(recordIntent)await recordIntent(job,body);
  await gate("create");const releaseId=await op.create(body);need(positive(releaseId),"full_destination_release_identity");
  if(recordRelease)await recordRelease(job.operationId,releaseId);
  await checked("upload");await op.verifyClaim(claimCommitSha);await op.verifyRelease(releaseId,body);
  need((await op.assets(releaseId)).length===0,"full_destination_asset_exists");await gate("upload");
  const asset=await op.upload(releaseId,raw),assetId=asset?.id;
  need(assetMatches(asset,assetId,bytes,sha256),"full_destination_asset_identity");
  // Recheck private identity and grant before reading, never return raw text.
  await checked("readback");await op.verifyRelease(releaseId,body);
  const listed=await op.assets(releaseId);
  need(listed.length===1&&assetMatches(listed[0],assetId,bytes,sha256),"full_destination_asset_list");
  const reread=await op.readback(assetId);
  need(reread instanceof Uint8Array&&reread.length===bytes&&await hash(reread)===sha256,"full_destination_readback_mismatch");
  await checked("finish");await op.verifyClaim(claimCommitSha);await op.verifyRelease(releaseId,body);
  await gate("finish");
  const receivedUtc=new Date(clock()).toISOString();
  const verifiedBody=JSON.stringify({...intent,phase:"verified",releaseId,assetId,receivedUtc});
  if(recordExpected)await recordExpected(job,verifiedBody);
  await gate("finish");await op.finish(releaseId,verifiedBody);
  await checked("receipt");await op.verifyClaim(claimCommitSha);await op.verifyRelease(releaseId,verifiedBody);
  const last=await op.assets(releaseId);
  need(last.length===1&&assetMatches(last[0],assetId,bytes,sha256),"full_destination_asset_list");
  await gate("receipt");
  return {operationId:job.operationId,videoId:job.videoId,trackSha256,releaseId,assetId,sha256,bytes,receivedUtc,assetExpiresUtc:sourceExpiresUtc};
 };
}
// Production construction always recomputes the approved destination from
// trusted Worker bindings. No fixture verifier, token or destination override.
export async function createFullArchiveGitHubDestination({env,authorize,clock=Date.now,fetcher=fetch}){
 const prepared=await prepareArchiveEnv(env);
 const transport=createFullArchiveGitHubTransport(prepared,fetcher);
 return createArchiveStoreVerified({transport,authorize,clock});
}

// A previous attempt may be recovered only when the complete final draft
// body was durably recorded before its remote PATCH, and the same private
// repo, claim, release, asset, exact bytes and grant still match. No mutations
// and no YouTube call occur during this read-only reconciliation.
export function createVerifiedCopyReconciler({transport,queue,checkConsent,clock=Date.now}){
 need(typeof transport?.check==="function"&&typeof transport?.operation==="function"&&typeof queue?.expectedFullCopy==="function"&&typeof checkConsent==="function","full_recovery_dependencies_invalid");
 return async job=>{
  const body=queue.expectedFullCopy(job.operationId);if(!body)return null;
  let m;try{m=JSON.parse(body)}catch{return null}
  const b=queue.one("SELECT grant_sha256 FROM archive_full_copy_bindings WHERE operation_id=?",job.operationId);
  need(m?.schema==="owner-full-archive-v1"&&m.phase==="verified"&&m.operationId===job.operationId&&m.videoId===job.videoId&&m.consentGrantSha256===b?.grant_sha256&&digest(m.consentGrantSha256)&&digest(m.sha256)&&digest(m.trackSha256)&&positive(m.releaseId)&&positive(m.assetId)&&positive(m.bytes)&&m.bytes<=MAX&&positive(m.cues)&&typeof m.claimCommitSha==="string"&&/^[a-f0-9]{40}$/.test(m.claimCommitSha),"full_recovery_identity_mismatch");
  const observed=stamp(m.observedUtc),expires=stamp(m.expiresUtc),received=stamp(m.receivedUtc);
  const gate=async()=>{
   need(job.state==="unknown"&&queue.job(job.operationId)?.state==="unknown"&&observed<=received&&received<=clock()&&clock()<expires&&expires-observed<=QUEUE_SOURCE_TTL_MS,"full_recovery_deadline_invalid");
   need(await checkConsent(m.consentGrantSha256)==="accepted","full_recovery_consent_required");
   need(queue.expectedFullCopy(job.operationId)===body,"full_recovery_identity_mismatch");
  };
  const op=transport.operation(job.operationId);
  await gate();await transport.check();await gate();await op.verifyClaim(m.claimCommitSha);
  need(await op.readRelease(m.releaseId)===body,"full_recovery_final_body_unverified");
  const listed=await op.assets(m.releaseId);
  need(listed.length===1&&assetMatches(listed[0],m.assetId,m.bytes,m.sha256)&&assetMatches(await op.assetMeta(m.assetId),m.assetId,m.bytes,m.sha256),"full_recovery_asset_unverified");
  await transport.check();await gate();
  const raw=await op.readback(m.assetId);
  need(raw instanceof Uint8Array&&raw.length===m.bytes&&await hash(raw)===m.sha256,"full_recovery_readback_mismatch");
  await transport.check();await gate();await op.verifyClaim(m.claimCommitSha);
  need(await op.readRelease(m.releaseId)===body,"full_recovery_final_body_unverified");
  const final=await op.assets(m.releaseId);need(final.length===1&&assetMatches(final[0],m.assetId,m.bytes,m.sha256),"full_recovery_asset_unverified");await gate();
  return {operationId:m.operationId,videoId:m.videoId,outcome:"asset_verified",observedUtc:m.observedUtc,sourceExpiresUtc:m.expiresUtc,trackSha256s:[m.trackSha256],asset:{operationId:m.operationId,videoId:m.videoId,trackSha256:m.trackSha256,releaseId:m.releaseId,assetId:m.assetId,sha256:m.sha256,bytes:m.bytes,receivedUtc:m.receivedUtc,assetExpiresUtc:m.expiresUtc}};
 };
}
