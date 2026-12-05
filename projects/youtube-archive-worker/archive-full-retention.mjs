// Internal expiry maintenance for verified full-archive copies only.
// Exact persisted receipt + quota settlement + private repository identity are
// required. No source reads, raw caption reads, public routes or global deletes.
// Legacy pilot cleanup and unresolved upload-intent reconciliation are separate.
import {readFullPlan} from "./archive-full-quota-plan.mjs";
import {ArchiveIncompleteRetention} from "./archive-incomplete-retention.mjs";
const need=(ok,code)=>{if(!ok)throw Error(code)};
const sha=v=>typeof v==="string"&&/^[a-f0-9]{64}$/.test(v)&&v!=="0".repeat(64);
const integer=v=>Number.isSafeInteger(v)&&v>0;
const iso=n=>new Date(n).toISOString();
const exact=(v,ks)=>v&&typeof v==="object"&&!Array.isArray(v)&&Object.keys(v).sort().join(",")===ks.slice().sort().join(",");
const hash=async v=>Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(v))),x=>x.toString(16).padStart(2,"0")).join("");
const safe=e=>typeof e?.message==="string"&&/^[a-z][a-z0-9_]{0,80}$/.test(e.message)?e.message:"retention_failed";
function parse(s){try{return JSON.parse(s)}catch{throw Error("retention_receipt_invalid")}}
function assetMatches(a,r){return a?.id===r.assetId&&a.name==="caption.srt"&&a.state==="uploaded"&&a.size===r.bytes&&(a.digest===undefined||a.digest===null||a.digest==="sha256:"+r.sha256)}
export class ArchiveFullRetention{
 constructor({queue,quota,transport,checkConsent=null}){
  need(queue?.storage&&queue.storage===quota?.ctx?.storage&&typeof transport?.check==="function"&&typeof transport.operation==="function","retention_dependencies_invalid");
  need(checkConsent===null||typeof checkConsent==="function","retention_dependencies_invalid");
  this.queue=queue;this.quota=quota;this.transport=transport;this.checkConsent=checkConsent;this.running=false;this.incomplete=new ArchiveIncompleteRetention({queue,quota,transport,checkConsent});
 }
 async evidence(op){
  const j=this.queue.job(op);
  need(j?.state==="verified"&&integer(j.asset_expires_ms)&&j.reason==="asset_verified","retention_not_due");
  const saved=this.queue.one("SELECT * FROM archive_queue_combined_receipts WHERE operation_id=?",op);
  const q=this.queue.one("SELECT * FROM quota_operations WHERE operation_id=?",op),settled=this.queue.one("SELECT evidence FROM quota_full_receipts WHERE operation_id=?",op),plan=readFullPlan(q);
  need(saved&&j.receipt_json===saved.payload&&j.receipt_sha256===saved.receipt_sha256&&sha(saved.receipt_sha256)&&await hash(saved.payload)===saved.receipt_sha256&&q?.status==="success"&&plan?.kind==="one_track"&&plan.evidenceSha256===saved.evidence_sha256&&settled?.evidence===JSON.stringify([saved.evidence_sha256,"asset_verified",saved.receipt_sha256]),"retention_ledger_mismatch");
  const r=parse(saved.payload),a=r.asset;
  need(exact(r,["operationId","videoId","outcome","observedUtc","sourceExpiresUtc","trackSha256s","asset"])&&r.operationId===op&&r.videoId===j.video_id&&r.outcome==="asset_verified"&&Array.isArray(r.trackSha256s)&&r.trackSha256s.length===1&&exact(a,["operationId","videoId","trackSha256","releaseId","assetId","sha256","bytes","receivedUtc","assetExpiresUtc"])&&a.operationId===op&&a.videoId===r.videoId&&sha(a.trackSha256)&&a.trackSha256===j.track_sha256&&r.trackSha256s[0]===a.trackSha256&&sha(a.sha256)&&integer(a.releaseId)&&integer(a.assetId)&&a.releaseId===j.release_id&&a.assetId===j.asset_id&&integer(a.bytes)&&a.bytes===j.asset_bytes&&a.assetExpiresUtc===iso(j.asset_expires_ms)&&a.assetExpiresUtc===r.sourceExpiresUtc&&Number.isFinite(Date.parse(r.observedUtc))&&Number.isFinite(Date.parse(a.receivedUtc))&&Date.parse(r.observedUtc)<=Date.parse(a.receivedUtc)&&Date.parse(a.receivedUtc)<j.asset_expires_ms,"retention_receipt_invalid");
  const binding=this.queue.one("SELECT * FROM archive_full_copy_bindings WHERE operation_id=?",op);
  const intent=this.queue.one("SELECT * FROM archive_full_purge_intents WHERE operation_id=?",op);
  if(intent)need(intent.reason==="consent_revoked"&&intent.receipt_sha256===saved.receipt_sha256&&intent.grant_sha256===binding?.grant_sha256,"retention_purge_intent_mismatch");
  return {r,a,digest:saved.receipt_sha256,grantSha256:binding?.grant_sha256??null,intent};
 }
 metadata(body,r,a){
  const m=parse(body);
  need(exact(m,["schema","phase","operationId","videoId","trackSha256","consentGrantSha256","claimCommitSha","sha256","bytes","cues","observedUtc","expiresUtc","releaseId","assetId","receivedUtc"])&&m.schema==="owner-full-archive-v1"&&m.phase==="verified"&&m.operationId===a.operationId&&m.videoId===a.videoId&&m.trackSha256===a.trackSha256&&m.sha256===a.sha256&&m.bytes===a.bytes&&integer(m.cues)&&sha(m.consentGrantSha256)&&typeof m.claimCommitSha==="string"&&/^[a-f0-9]{40}$/.test(m.claimCommitSha)&&m.releaseId===a.releaseId&&m.assetId===a.assetId&&m.observedUtc===r.observedUtc&&m.expiresUtc===a.assetExpiresUtc&&m.receivedUtc===a.receivedUtc,"retention_remote_identity_mismatch");
  return m;
 }
 async purge(opId){
  const {r,a,digest,grantSha256,intent}=await this.evidence(opId),op=this.transport.operation(opId);
  const expired=Date.parse(a.assetExpiresUtc)<=this.queue.now();
  const revoked=!!intent;
  need(expired||revoked,"retention_not_due");
  // Never infer absence from a 404 without rechecking the exact private repo.
  await this.transport.check();
  const body=await op.readRelease(a.releaseId);
  if(body!==null){
   const m=this.metadata(body,r,a);need(!grantSha256||m.consentGrantSha256===grantSha256,"retention_remote_grant_mismatch");await op.verifyClaim(m.claimCommitSha);
   const assets=await op.assets(a.releaseId),remote=await op.assetMeta(a.assetId);
   need(Array.isArray(assets)&&assets.length<=1,"retention_asset_identity_mismatch");
   if(assets.length){
    need(assetMatches(assets[0],a)&&assetMatches(remote,a),"retention_asset_identity_mismatch");
    await this.transport.check();await op.verifyClaim(m.claimCommitSha);
    need(await op.readRelease(a.releaseId)===body&&assetMatches(await op.assetMeta(a.assetId),a),"retention_remote_identity_mismatch");
    await op.removeAsset(a.releaseId,body,a.assetId);
   }else need(remote===null,"retention_asset_identity_mismatch");
   // After an uncertain deletion, a later run first proves exact absence.
   await this.transport.check();await op.verifyClaim(m.claimCommitSha);
   need(await op.assetMeta(a.assetId)===null&&(await op.assets(a.releaseId)).length===0,"retention_asset_absence_unverified");
   await op.removeRelease(a.releaseId,body);
  }else need(await op.assetMeta(a.assetId)===null,"retention_asset_without_release");
  await this.transport.check();
  need(await op.readRelease(a.releaseId)===null&&await op.assetMeta(a.assetId)===null,"retention_absence_unverified");
  const again=await this.evidence(opId);need(again.digest===digest&&again.grantSha256===grantSha256&&!!again.intent===revoked,"retention_receipt_changed");
  const evidenceSha256=await hash(JSON.stringify([revoked?"archive-full-revocation-v1":"archive-full-expiry-v1",opId,a.releaseId,a.assetId,a.assetExpiresUtc,digest,"verified_absent"]));
  const receipt={operationId:opId,releaseId:a.releaseId,assetId:a.assetId,status:"verified_absent",evidenceSha256};
  return revoked?this.queue.confirmRevokedAssetAbsent(receipt):this.queue.confirmExpiredAssetAbsent(receipt);
 }
 async maintain({limit=5}={}){
  need(Number.isSafeInteger(limit)&&limit>=1&&limit<=20,"retention_limit_invalid");
  if(this.running)return {healthy:false,reason:"retention_in_progress",purged:0};
  this.running=true;let purged=0;
  try{
   await this.transport.check();
   const now=this.queue.now(),rows=this.queue.rows("SELECT j.operation_id,j.asset_expires_ms,j.receipt_sha256,b.grant_sha256,i.reason AS purge_reason FROM archive_queue_jobs j LEFT JOIN archive_full_copy_bindings b ON b.operation_id=j.operation_id LEFT JOIN archive_full_purge_intents i ON i.operation_id=j.operation_id WHERE j.state='verified' AND j.asset_expires_ms IS NOT NULL ORDER BY j.asset_expires_ms,j.operation_id");
   const states=new Map(),due=[];let uncertain=false;
   for(const item of rows){
    if(item.purge_reason==="consent_revoked"||item.asset_expires_ms<=now){due.push(item.operation_id);continue}
    if(!this.checkConsent)continue;
    if(!sha(item.grant_sha256)){uncertain=true;continue}
    if(!states.has(item.grant_sha256)){
     try{states.set(item.grant_sha256,await this.checkConsent(item.grant_sha256))}catch{states.set(item.grant_sha256,"unavailable")}
    }
    const state=states.get(item.grant_sha256);
    if(state==="revoked"){
     // Positive consent revocation is immutable for this grant, even if
     // access or the policy changes during restart of the deletion.
     this.queue.recordRevokedCopyPurge(item.operation_id,item.grant_sha256,item.receipt_sha256);
     due.push(item.operation_id);
    }else if(state!=="accepted")uncertain=true;
   }
   for(const opId of due.slice(0,limit)){await this.purge(opId);purged++}
   const remaining=due.length-purged;
   if(remaining||uncertain)return {healthy:false,reason:remaining?"retention_backlog":"retention_consent_unverified",purged,remaining};
   const incomplete=await this.incomplete.maintain({limit:Math.max(0,limit-purged)});
   return {...incomplete,purged:purged+incomplete.purged};
  }catch(e){return {healthy:false,reason:safe(e),purged}}
  finally{this.running=false}
 }
}
