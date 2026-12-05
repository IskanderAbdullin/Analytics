// Internal orchestration candidate. First pass and targeted track jobs use
// one authoritative lease. No public route, scheduler binding or credentials.
// Dependencies must be trusted server-side adapters, never MCP arguments.
import {fullOutcomeAllowed} from "./archive-full-quota-plan.mjs";
import {validateSrt} from "./cloud-archive.mjs";
const need=(ok,code)=>{if(!ok)throw new Error(code)};
const HEX=/^[a-f0-9]{64}$/;
const MAX_BYTES=4*1024*1024;
const exact=(o,keys)=>o&&typeof o==="object"&&!Array.isArray(o)&&Object.keys(o).sort().join(",")===keys.slice().sort().join(",");
const hash=async value=>Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",typeof value==="string"?new TextEncoder().encode(value):value)),b=>b.toString(16).padStart(2,"0")).join("");
function safeCode(e){return typeof e?.message==="string"&&/^[a-z][a-z0-9_]{0,80}$/.test(e.message)?e.message:"combined_cycle_failed"}
export class ArchiveCombinedCycle {
 constructor({queue,quota,projectId,admit,acquire,storeVerified,reconcileVerified=null}){
  need(queue?.storage&&queue.storage===quota?.ctx?.storage&&projectId===quota.env?.YOUTUBE_QUOTA_PROJECT_ID&&typeof admit==="function"&&typeof acquire==="function"&&typeof storeVerified==="function"&&(reconcileVerified===null||typeof reconcileVerified==="function"),"combined_dependencies_invalid");
  this.queue=queue;this.quota=quota;this.projectId=projectId;this.admit=admit;this.acquire=acquire;this.storeVerified=storeVerified;this.reconcileVerified=reconcileVerified;this.running=false;
 }
 binding(job){
  // Retain the first-pass binding. A targeted job additionally binds its
  // exact track digest and kind, so a different track cannot settle it.
  const fields=["archive-combined-v1",this.queue.owner,this.projectId,job.operationId,job.videoId,job.observedUtc,job.sourceExpiresUtc];
  if(job.kind!=="combined")fields.push(job.kind,job.trackSha256);
  return hash(JSON.stringify(fields));
 }
 async requireAdmission(job,phase){
  need(await this.admit({ownerChannel:this.queue.owner,projectId:this.projectId,job,phase})===true,"combined_admission_required");
  if(job){
   const j=this.queue.job(job.operationId),now=this.queue.now();
   need(j?.state==="claimed"&&j.claim_until_ms>now&&j.expires_ms>now&&!this.queue.one("SELECT paused FROM archive_queue_identity WHERE singleton=1").paused,"combined_claim_not_active");
  }
 }
 async settleSaved(job,saved){
  need(await this.binding(job)===saved.evidenceSha256&&await hash(JSON.stringify(saved.payload))===saved.receiptSha256,"combined_saved_receipt_mismatch");
  // Validate historical shape, journal and exact bytes before settling quota.
  // New staging and upstream admission still require an unexpired receipt.
  need(JSON.stringify(this.queue.normalizeCombined(saved.payload,{historical:true}))===JSON.stringify(saved.payload),"combined_saved_receipt_mismatch");
  const r=this.quota.settleFull({operationId:job.operationId,projectId:this.projectId,evidenceSha256:saved.evidenceSha256,outcome:saved.payload.outcome,receiptSha256:saved.receiptSha256});
  const done=this.queue.finishCombined(job.operationId);
  const expired=Date.parse(saved.payload.sourceExpiresUtc)<=this.queue.now()||saved.payload.asset!==null&&Date.parse(saved.payload.asset.assetExpiresUtc)<=this.queue.now();
  return {state:"verified",outcome:done.reason,chargedUnits:r.chargedUnits,unitsAttempted:r.unitsAttempted,...(expired?{historicalExpired:true}:{})};
 }
 // Recovery is local settlement or exact private destination readback only.
 // Never invoke a source or destination mutation for a previous claim.
 async reconcile(pending){
  const {job,saved}=pending,op=job.operationId;
  if(saved)return this.settleSaved(job,saved);
  if(job.state==="claimed")return {state:"blocked",reason:"claim_in_progress"};
  const row=this.quota.fullOperationState(op);
  if(!row){this.queue.deferUnreserved(op);return {state:"deferred",reason:"unreserved_claim_recovered"}}
  need(await this.binding(job)===row.plan.evidenceSha256&&row.projectId===this.projectId,"combined_quota_binding_mismatch");
  if(row.status==="reserved"&&row.sourceJournal.length===0){
   this.quota.transition({operationId:op,proof:"source_not_started"},"closed_unused");
   this.queue.retryClosedUnusedFull(op,this.projectId,row.plan.evidenceSha256);
   return {state:"deferred",reason:"unused_reservation_closed"};
  }
  if(row.status==="closed_unused"&&row.sourceJournal.length===0){
   this.queue.retryClosedUnusedFull(op,this.projectId,row.plan.evidenceSha256);
   return {state:"deferred",reason:"unused_reservation_reconciled"};
  }
  if(row.status==="started")this.quota.transition({operationId:op},"unknown");
  if(this.reconcileVerified&&["started","unknown"].includes(row.status)&&fullOutcomeAllowed(row.plan,"asset_verified",row.sourceJournal)){
   const verified=await this.reconcileVerified(job);
   if(verified){
    const payload=this.queue.normalizeCombined(verified),receiptSha256=await hash(JSON.stringify(payload));
    this.queue.stageCombined(payload,row.plan.evidenceSha256,receiptSha256,true);
    return await this.settleSaved(job,{payload,evidenceSha256:row.plan.evidenceSha256,receiptSha256});
   }
  }
  return {state:"blocked",reason:"unknown_outcome_requires_evidence"};
 }
 async runOnce(){
  if(this.running)return {state:"blocked",reason:"cycle_in_progress"};
  this.running=true;
  try{return await this.run()}finally{this.running=false}
 }
 async run(){
  const pending=this.queue.pendingCombined();
  if(pending){try{return await this.reconcile(pending)}catch(e){return {state:"blocked",reason:safeCode(e)}}}
  try{await this.requireAdmission(null,"plan")}catch(e){return {state:"blocked",reason:safeCode(e)}}
  this.queue.planCombined();
  const claim=this.queue.claimNext("full");
  if(!claim.claimed)return {state:"idle",reason:claim.reason};
  const job=claim.job,op=job.operationId;
  let evidenceSha256;
  try{
   evidenceSha256=await this.binding(job);
   await this.requireAdmission(job,"reserve");
   const ticket=this.quota.reserveFull({operationId:op,projectId:this.projectId,kind:"one_track",evidenceSha256});
   need(ticket.status==="reserved","combined_operation_replayed");
   await this.requireAdmission(job,"start");
   const start=this.quota.transition({operationId:op,projectId:this.projectId},"started");
   need(start.newlyStarted===true,"combined_operation_replayed");
   let ordinal=0;
   // A trusted source adapter fully consumes/validates each response in read().
   // The journal is opened before that callback and completed only on success.
   const step=async(kind,read)=>{
    need(typeof read==="function","combined_source_reader_invalid");
    await this.requireAdmission(job,"source");
    const request={operationId:op,projectId:this.projectId,ordinal:++ordinal,kind};
    this.quota.sourceStep(request);
    const result=await read();
    need(exact(result,["httpStatus","value"])&&result.httpStatus===200,"combined_source_read_failed");
    const completed=this.quota.sourceStep({...request,httpStatus:200},true);
    return {value:result.value,completedUtc:completed.completedUtc};
   };
   const source=await this.acquire(job,step);
   need(source&&["asset_verified","video_unavailable","no_eligible_track","multiple_eligible_tracks","target_track_unavailable"].includes(source.outcome),"combined_source_receipt_invalid");
   const transfer=source.outcome==="asset_verified";
   need(exact(source,transfer?["outcome","observedUtc","sourceExpiresUtc","trackSha256s","durationSeconds","raw"]:["outcome","observedUtc","sourceExpiresUtc","trackSha256s"]),"combined_source_receipt_invalid");
   const tracks=source.trackSha256s;
   const targeted=job.kind==="download"||job.kind==="refresh";
   need(targeted?["asset_verified","video_unavailable","target_track_unavailable"].includes(source.outcome):source.outcome!=="target_track_unavailable","combined_source_job_outcome_mismatch");
   need(Array.isArray(tracks)&&tracks.length<=100&&new Set(tracks).size===tracks.length&&tracks.every(x=>typeof x==="string"&&HEX.test(x)&&x!=="0".repeat(64))&&(transfer?tracks.length===1:source.outcome==="multiple_eligible_tracks"?tracks.length>1:tracks.length===0),"combined_source_receipt_invalid");
   if(targeted&&transfer)need(tracks[0]===job.trackSha256,"combined_source_target_mismatch");
   const observed=this.queue.evidence(source.observedUtc,source.sourceExpiresUtc,this.queue.now());
   const journal=this.quota.sourceJournal(op);
   need(fullOutcomeAllowed({kind:"one_track"},source.outcome,journal),"combined_source_journal_mismatch");
   // Fresh source evidence, not copying a prior receipt, starts this copy's
   // conservative 30-day window. The original catalog must still be live.
   const videoStep=journal.find(s=>s.kind==="videos");
   need(observed.observed>=Date.parse(job.observedUtc)&&observed.observed<Date.parse(job.sourceExpiresUtc)&&videoStep?.completedUtc===source.observedUtc,"combined_source_deadline_mismatch");
   let asset=null;
   if(transfer){
    const raw=source.raw;
    need(raw instanceof Uint8Array&&raw.length>0&&raw.length<=MAX_BYTES&&Number.isSafeInteger(source.durationSeconds)&&source.durationSeconds>0&&Number.isSafeInteger(source.durationSeconds*1000),"combined_source_bytes_invalid");
    const cues=validateSrt(raw,source.durationSeconds*1000),sha256=await hash(raw),bytes=raw.length;
    await this.requireAdmission(job,"destination");
    // The destination adapter must write privately and independently read back
    // exact bytes and release identity before returning this receipt.
    asset=await this.storeVerified({job,raw,trackSha256:tracks[0],sha256,bytes,cues,observedUtc:source.observedUtc,sourceExpiresUtc:source.sourceExpiresUtc});
    need(asset?.sha256===sha256&&asset.bytes===bytes&&asset.trackSha256===tracks[0],"combined_destination_readback_mismatch");
   }
   const payload=this.queue.normalizeCombined({operationId:op,videoId:job.videoId,outcome:source.outcome,observedUtc:source.observedUtc,sourceExpiresUtc:source.sourceExpiresUtc,trackSha256s:tracks,asset});
   const receiptSha256=await hash(JSON.stringify(payload));
   this.queue.stageCombined(payload,evidenceSha256,receiptSha256);
   return await this.settleSaved(job,{payload,evidenceSha256,receiptSha256});
  }catch(e){
   // Never replay an upstream operation after a possible source start.
   // A durable verified receipt is sufficient for local settlement on restart.
   try{
    const pending=this.queue.pendingCombined(),row=this.quota.fullOperationState(op);
    if(pending?.job.operationId===op&&pending.saved){this.queue.markUnknown(op)}
    else if(!row){this.queue.deferUnreserved(op)}
    else if(row.status==="reserved"&&row.sourceJournal.length===0){
     this.quota.transition({operationId:op,proof:"source_not_started"},"closed_unused");
     this.queue.retryClosedUnusedFull(op,this.projectId,row.plan.evidenceSha256);
    }else{
     if(row.status==="started")this.quota.transition({operationId:op},"unknown");
     if(["claimed","unknown"].includes(this.queue.job(op)?.state))this.queue.markUnknown(op);
    }
   }catch{/* Preserve durable state for the next reconciliation, never retry source. */}
   return {state:"blocked",reason:safeCode(e)};
  }
 }
}
