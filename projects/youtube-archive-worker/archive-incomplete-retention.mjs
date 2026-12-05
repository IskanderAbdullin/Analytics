// Internal incomplete-destination retention. No source replay or caption
// readback: deletion requires exact durable intent and GitHub digest.
import {readFullPlan,fullOutcomeAllowed} from "./archive-full-quota-plan.mjs";
const need=(ok,code)=>{if(!ok)throw Error(code)};
const sha=v=>typeof v==="string"&&/^[a-f0-9]{64}$/.test(v)&&v!=="0".repeat(64);
const integer=v=>Number.isSafeInteger(v)&&v>0;
const hash=async s=>Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(s))),x=>x.toString(16).padStart(2,"0")).join("");
const safe=e=>typeof e?.message==="string"&&/^[a-z][a-z0-9_]{0,80}$/.test(e.message)?e.message:"incomplete_retention_failed";
function meta(body){try{return JSON.parse(body)}catch{throw Error("incomplete_retention_intent_invalid")}}
const assetMatches=(a,m,id)=>integer(a?.id)&&(!id||a.id===id)&&a.name==="caption.srt"&&a.state==="uploaded"&&a.size===m.bytes&&a.digest==="sha256:"+m.sha256;
export class ArchiveIncompleteRetention{
 constructor({queue,quota,transport,checkConsent}){this.queue=queue;this.quota=quota;this.transport=transport;this.checkConsent=checkConsent}
 evidence(i){
  const j=this.queue.job(i.operation_id),m=meta(i.body),q=this.queue.one("SELECT * FROM quota_operations WHERE operation_id=?",i.operation_id),plan=readFullPlan(q),binding=this.queue.one("SELECT grant_sha256 FROM archive_full_copy_bindings WHERE operation_id=?",i.operation_id);
  const entries=this.quota.sourceJournal(i.operation_id);
  need(j&&["claimed","unknown"].includes(j.state)&&m?.schema==="owner-full-archive-v1"&&m.phase==="intent"&&m.operationId===i.operation_id&&m.videoId===j.video_id&&(j.kind==="combined"||m.trackSha256===j.track_sha256)&&m.consentGrantSha256===binding?.grant_sha256&&sha(m.consentGrantSha256)&&sha(m.trackSha256)&&sha(m.sha256)&&integer(m.bytes)&&m.bytes<=4*1024*1024&&integer(m.cues)&&/^[a-f0-9]{40}$/.test(m.claimCommitSha)&&q?.project_id===this.quota.env.YOUTUBE_QUOTA_PROJECT_ID&&plan?.kind==="one_track"&&fullOutcomeAllowed(plan,"asset_verified",entries)&&entries.find(x=>x.kind==="videos")?.completedUtc===m.observedUtc&&Number.isFinite(Date.parse(m.expiresUtc))&&Date.parse(m.expiresUtc)>Date.parse(m.observedUtc)&&Date.parse(m.expiresUtc)-Date.parse(m.observedUtc)<=30*86400000,"incomplete_retention_intent_invalid");
  return {j,m,q,plan};
 }
 async prepare(i,reason){
  const {m}=this.evidence(i),op=this.transport.operation(i.operation_id);
  await this.transport.check();await op.verifyClaim(m.claimCommitSha);
  // Unknown create responses must be reconciled against a complete exact
  // inventory. A previously known ID also must match the same draft.
  const found=await op.findRelease();
  if(!found){
   if(i.release_id)need(await op.readRelease(i.release_id)===null,"incomplete_retention_release_identity");
   need(!i.release_id,"incomplete_retention_known_release_missing");
   this.queue.recordIncompletePurge({operationId:i.operation_id,reason,releaseId:null,assetId:null,body:null});return;
  }
  need((!i.release_id||i.release_id===found.id)&&(found.body===i.body||found.body===this.queue.expectedFullCopy(i.operation_id))&&await op.readRelease(found.id)===found.body,"incomplete_retention_release_identity");
  const a=await op.assets(found.id);
  need(Array.isArray(a)&&a.length<=1,"incomplete_retention_asset_identity");
  const expected=found.body===i.body?null:meta(found.body).assetId;
  if(expected)need(a.length===1&&a[0].id===expected,"incomplete_retention_asset_identity");
  const aid=a[0]?.id??null;
  if(aid!==null)need(assetMatches(a[0],m,expected)&&assetMatches(await op.assetMeta(aid),m,aid),"incomplete_retention_asset_identity");
  this.queue.recordIncompletePurge({operationId:i.operation_id,reason,releaseId:found.id,assetId:aid,body:found.body});
 }
 async purge(i){
  const {m,q}=this.evidence(i),op=this.transport.operation(i.operation_id);
  need(i.purge_reason&&q.status==="unknown"&&Date.parse(q.expires_utc)<=this.queue.now(),"incomplete_retention_not_due");
  const rid=i.purge_release_id,aid=i.purge_asset_id,body=i.purge_body;
  await this.transport.check();await op.verifyClaim(m.claimCommitSha);
  const found=await op.findRelease();
  if(found){
   need(rid===found.id&&body===found.body&&await op.readRelease(rid)===body,"incomplete_retention_release_identity");
   const rows=await op.assets(rid);
   need(Array.isArray(rows)&&rows.length<=1,"incomplete_retention_asset_identity");
   if(rows.length){
    need(aid!==null&&assetMatches(rows[0],m,aid)&&assetMatches(await op.assetMeta(aid),m,aid),"incomplete_retention_asset_identity");
    await this.transport.check();await op.verifyClaim(m.claimCommitSha);
    need(await op.readRelease(rid)===body&&assetMatches(await op.assetMeta(aid),m,aid),"incomplete_retention_asset_identity");
    await op.removeAsset(rid,body,aid);
   }else if(aid!==null)need(await op.assetMeta(aid)===null,"incomplete_retention_asset_identity");
   await this.transport.check();await op.verifyClaim(m.claimCommitSha);
   need((await op.assets(rid)).length===0&&(aid===null||await op.assetMeta(aid)===null),"incomplete_retention_asset_absence");
   await op.removeRelease(rid,body);
  }
  await this.transport.check();await op.verifyClaim(m.claimCommitSha);
  need(await op.findRelease()===null&&(rid===null||await op.readRelease(rid)===null)&&(aid===null||await op.assetMeta(aid)===null),"incomplete_retention_absence_unverified");
  const current=this.queue.one("SELECT * FROM archive_full_transfer_intents WHERE operation_id=?",i.operation_id);
  need(JSON.stringify(current)===JSON.stringify(i),"incomplete_retention_intent_changed");
  const evidence=await hash(JSON.stringify(["archive-incomplete-absent-v1",i.operation_id,await hash(i.body),i.purge_reason,rid,aid,body?await hash(body):null,"verified_absent"]));
  this.queue.confirmIncompleteAbsent(i.operation_id,this.quota.env.YOUTUBE_QUOTA_PROJECT_ID,evidence);
 }
 async maintain({limit=5}={}){
  let purged=0,remaining=0;
  try{
   this.queue.tx(()=>this.queue.recover(this.queue.now()));
   for(let i of this.queue.incompleteFullIntents()){
    const {j,m,q}=this.evidence(i);
    if(this.queue.one("SELECT operation_id FROM archive_queue_combined_receipts WHERE operation_id=?",i.operation_id))continue;
    let reason=i.purge_reason;
    if(!reason){
     if(Date.parse(m.expiresUtc)<=this.queue.now())reason="expired";
     else if(this.checkConsent&&await this.checkConsent(m.consentGrantSha256)==="revoked")reason="consent_revoked";
    }
    if(!reason)continue;
    if(j.state!=="unknown"||Date.parse(q.expires_utc)>this.queue.now()||purged>=limit){remaining++;continue}
    if(q.status==="started")this.quota.transition({operationId:i.operation_id},"unknown");
    if(!i.purge_reason){await this.prepare(i,reason);i=this.queue.one("SELECT * FROM archive_full_transfer_intents WHERE operation_id=?",i.operation_id)}
    await this.purge(i);purged++;
   }
   return {healthy:remaining===0,purged,remaining,reason:remaining?"incomplete_retention_backlog":"retention_checked"};
  }catch(e){return {healthy:false,purged,reason:safe(e)}}
 }
}
