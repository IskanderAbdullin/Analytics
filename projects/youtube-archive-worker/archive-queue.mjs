import {fullPlanUnits,readFullPlan,fullOutcomeAllowed} from "./archive-full-quota-plan.mjs";
// Internal, non-dispatching persistent queue foundation for the full archive.
// This module does not have network access or authorize any upstream operation.
// The future executor must verify actual owner consent, fresh Google access,
// retention, destination identity, and reserve/start the shared quota lease.
// No public HTTP/MCP route or Durable Object deployment is introduced here.
const DAY=86400000;
export const QUEUE_SOURCE_TTL_MS=30*DAY;
export const QUEUE_REFRESH_LEAD_MS=7*DAY;
export const QUEUE_LEASE_MS=10*60000;
export const QUEUE_RESERVATION_UNITS=291; // Conservative existing reservation, not a new quota grant.
const channelShape=/^UC[A-Za-z0-9_-]{22}$/;
const videoShape=/^[A-Za-z0-9_-]{11}$/;
const shaShape=/^[a-f0-9]{64}$/;
const opShape=/^archive-q-[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const privacySet=new Set(["public","unlisted","private"]);
const need=(condition,code)=>{if(!condition)throw new Error(code)};
const valid=(re,value)=>typeof value==="string"&&re.test(value);
const integer=(n,min=0)=>Number.isSafeInteger(n)&&n>=min;
const exact=(obj,keys)=>obj&&typeof obj==="object"&&!Array.isArray(obj)&&Object.keys(obj).sort().join(",")===keys.slice().sort().join(",");
const iso=ms=>new Date(ms).toISOString();
function time(value){
 const n=typeof value==="string"?Date.parse(value):NaN;
 need(integer(n,1)&&iso(n)===value,"queue_invalid_timestamp");
 return n;
}
const jobView=r=>r?{operationId:r.operation_id,videoId:r.video_id,trackSha256:r.track_sha256||null,kind:r.kind,state:r.state,
  observedUtc:iso(r.observed_ms),sourceExpiresUtc:iso(r.expires_ms),claimUntilUtc:r.claim_until_ms===null?null:iso(r.claim_until_ms),
  estimatedReservationUnits:r.kind==="inspect"?QUEUE_RESERVATION_UNITS:fullPlanUnits("one_track"),reason:r.reason??null}:null;

export class ArchiveQueue {
 constructor(storage,ownerChannel,clock=Date.now){
  need(valid(channelShape,ownerChannel)&&typeof storage?.transactionSync==="function"&&typeof storage?.sql?.exec==="function","queue_storage_or_owner_invalid");
  this.storage=storage;this.sql=storage.sql;this.owner=ownerChannel;this.clock=clock;
  this.tx(()=>{
   this.sql.exec(`
    CREATE TABLE IF NOT EXISTS archive_queue_identity (singleton INTEGER PRIMARY KEY CHECK(singleton=1),owner_channel TEXT NOT NULL,paused INTEGER NOT NULL CHECK(paused IN(0,1)));
    CREATE TABLE IF NOT EXISTS archive_queue_videos (
      video_id TEXT PRIMARY KEY,privacy_status TEXT NOT NULL CHECK(privacy_status IN('public','unlisted','private')),
      duration_seconds INTEGER NOT NULL CHECK(duration_seconds>0),observed_ms INTEGER NOT NULL,expires_ms INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS archive_queue_jobs (
      operation_id TEXT PRIMARY KEY,video_id TEXT NOT NULL,track_sha256 TEXT NOT NULL,
      kind TEXT NOT NULL CHECK(kind IN('inspect','download','refresh','combined')),
      observed_ms INTEGER NOT NULL,expires_ms INTEGER NOT NULL,
      state TEXT NOT NULL CHECK(state IN('queued','claimed','unknown','verified','blocked')),
      claim_until_ms INTEGER,reason TEXT,receipt_sha256 TEXT,receipt_json TEXT,result_expires_ms INTEGER,
      release_id INTEGER,asset_id INTEGER,asset_expires_ms INTEGER,asset_bytes INTEGER,
      UNIQUE(video_id,kind,track_sha256,observed_ms)
    );
    CREATE TABLE IF NOT EXISTS archive_queue_combined_receipts (
      operation_id TEXT PRIMARY KEY,evidence_sha256 TEXT NOT NULL,receipt_sha256 TEXT NOT NULL,payload TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS archive_full_transfer_intents (
      operation_id TEXT PRIMARY KEY,body TEXT NOT NULL,release_id INTEGER,
      purge_reason TEXT CHECK(purge_reason IN('consent_revoked','expired')),
      purge_release_id INTEGER,purge_asset_id INTEGER,purge_body TEXT
    );
    CREATE TABLE IF NOT EXISTS archive_full_abandoned_copies (
      operation_id TEXT PRIMARY KEY,evidence_sha256 TEXT NOT NULL,plan_sha256 TEXT NOT NULL,
      prior_settled_utc TEXT NOT NULL,recorded_ms INTEGER NOT NULL,reason TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS archive_full_expected_copies (
      operation_id TEXT PRIMARY KEY,verified_body TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS archive_full_reconciled_receipts (
      operation_id TEXT PRIMARY KEY,evidence_sha256 TEXT NOT NULL,receipt_sha256 TEXT NOT NULL,prior_settled_utc TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS archive_full_copy_bindings (
      operation_id TEXT PRIMARY KEY,grant_sha256 TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS archive_full_purge_intents (
      operation_id TEXT PRIMARY KEY,grant_sha256 TEXT NOT NULL,receipt_sha256 TEXT NOT NULL,reason TEXT NOT NULL CHECK(reason IN('consent_revoked')),recorded_ms INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS archive_queue_unused_retries (
      operation_id TEXT PRIMARY KEY,replacement_operation_id TEXT NOT NULL UNIQUE,evidence_sha256 TEXT NOT NULL,recorded_ms INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS archive_queue_jobs_ready ON archive_queue_jobs(state,kind,expires_ms);
    CREATE INDEX IF NOT EXISTS archive_queue_jobs_video ON archive_queue_jobs(video_id,track_sha256,state);
   `);
   const old=this.one("SELECT * FROM archive_queue_identity WHERE singleton=1");
   if(old)need(old.owner_channel===ownerChannel,"queue_owner_mismatch");
   else this.sql.exec("INSERT INTO archive_queue_identity(singleton,owner_channel,paused) VALUES(1,?,0)",ownerChannel);
  });
 }
 tx(f){return this.storage.transactionSync(f)}
 rows(q,...p){return this.sql.exec(q,...p).toArray()}
 one(q,...p){return this.rows(q,...p)[0]??null}
 now(){const n=this.clock();need(integer(n,1),"queue_clock_invalid");return n}
 evidence(observedUtc,sourceExpiresUtc,now,{historical=false}={}){
  const observed=time(observedUtc),expires=time(sourceExpiresUtc);
  // Historical validation is only for a durable, previously staged receipt.
  // It does not extend a deadline or authorize acquisition.
  need(observed<=now&&(expires>now||historical===true)&&expires>observed&&expires-observed<=QUEUE_SOURCE_TTL_MS,"queue_source_evidence_invalid");
  return {observed,expires};
 }
 setPaused(paused){
  need(typeof paused==="boolean","queue_pause_invalid");
  this.tx(()=>this.sql.exec("UPDATE archive_queue_identity SET paused=? WHERE singleton=1",paused?1:0));
 }
 // Only an authenticated catalog adapter may supply these minimal facts. Do
 // not enqueue from a caption=true/false hint or raw caller-provided video list.
 observeCatalog({observedUtc,sourceExpiresUtc,videos}){
  const e=this.evidence(observedUtc,sourceExpiresUtc,this.now());
  need(Array.isArray(videos)&&videos.length>0&&videos.length<=50,"queue_catalog_batch_invalid");
  const seen=new Set();
  for(const v of videos){
   need(exact(v,["videoId","channelId","privacyStatus","durationSeconds"])&&valid(videoShape,v.videoId)&&v.channelId===this.owner&&privacySet.has(v.privacyStatus)&&integer(v.durationSeconds,1)&&!seen.has(v.videoId),"queue_catalog_item_invalid");
   seen.add(v.videoId);
  }
  return this.tx(()=>{
   let inserted=0,updated=0;
   for(const v of videos){
    const old=this.one("SELECT * FROM archive_queue_videos WHERE video_id=?",v.videoId);
    if(old){
     need(e.observed>=old.observed_ms,"queue_catalog_stale");
     if(e.observed===old.observed_ms){
      need(v.privacyStatus===old.privacy_status&&v.durationSeconds===old.duration_seconds&&e.expires===old.expires_ms,"queue_catalog_conflict");
      continue;
     }
     // A newer observation does not extend any prior job or asset deadline.
     this.sql.exec("UPDATE archive_queue_videos SET privacy_status=?,duration_seconds=?,observed_ms=?,expires_ms=? WHERE video_id=?",v.privacyStatus,v.durationSeconds,e.observed,e.expires,v.videoId);
     updated++;
    }else{
     this.sql.exec("INSERT INTO archive_queue_videos(video_id,privacy_status,duration_seconds,observed_ms,expires_ms) VALUES(?,?,?,?,?)",v.videoId,v.privacyStatus,v.durationSeconds,e.observed,e.expires);
     inserted++;
    }
   }
   return {inserted,updated};
  });
 }
 job(op){need(valid(opShape,op),"queue_operation_invalid");return this.one("SELECT * FROM archive_queue_jobs WHERE operation_id=?",op)}
 insert(video,kind,track,observed,expires){
  const prior=this.one("SELECT * FROM archive_queue_jobs WHERE video_id=? AND kind=? AND track_sha256=? AND observed_ms=?",video,kind,track,observed);
  if(prior){need(prior.expires_ms===expires,"queue_job_conflict");return prior}
  const active=this.one("SELECT * FROM archive_queue_jobs WHERE video_id=? AND track_sha256=? AND state IN('queued','claimed','unknown')",video,track);
  if(active)return active;
  const op="archive-q-"+crypto.randomUUID();
  this.sql.exec("INSERT INTO archive_queue_jobs(operation_id,video_id,kind,track_sha256,observed_ms,expires_ms,state) VALUES(?,?,?,?,?,?,'queued')",op,video,kind,track,observed,expires);
  return this.job(op);
 }
 // Plan only from fresh catalog evidence. A newer catalog observation by itself
 // does not force a new scan when a prior scan and its assets remain fresh.
 planInspections(limit=50){
  need(integer(limit,1)&&limit<=50,"queue_plan_limit_invalid");
  const now=this.now();
  return this.tx(()=>{
   this.recover(now);
   const candidates=this.rows(`SELECT v.* FROM archive_queue_videos v
    WHERE v.expires_ms>? AND NOT EXISTS(SELECT 1 FROM archive_queue_jobs j WHERE j.video_id=v.video_id AND j.kind=\'inspect\' AND (j.observed_ms=v.observed_ms OR j.state IN(\'queued\',\'claimed\',\'unknown\')))
    AND (NOT EXISTS(SELECT 1 FROM archive_queue_jobs j WHERE j.video_id=v.video_id AND j.kind=\'inspect\' AND j.state=\'verified\' AND j.expires_ms>?)
     OR EXISTS(SELECT 1 FROM archive_queue_jobs j WHERE j.video_id=v.video_id AND j.kind IN(\'download\',\'refresh\') AND j.state=\'verified\' AND j.asset_expires_ms<=? AND NOT EXISTS(SELECT 1 FROM archive_queue_jobs k WHERE k.video_id=j.video_id AND k.track_sha256=j.track_sha256 AND k.state=\'verified\' AND k.asset_expires_ms>?)))
    ORDER BY v.observed_ms,v.video_id LIMIT ?`,now,now+QUEUE_REFRESH_LEAD_MS,now+QUEUE_REFRESH_LEAD_MS,now+QUEUE_REFRESH_LEAD_MS,limit);
   return candidates.map(v=>jobView(this.insert(v.video_id,"inspect","",v.observed_ms,v.expires_ms)));
  });
 }
 // Combined first-pass and refresh jobs use the fixed one_track quota plan.
 // Candidate schema is not yet deployed. Existing separate jobs are retained.
 planCombined(limit=50){
  need(integer(limit,1)&&limit<=50,"queue_plan_limit_invalid");
  const now=this.now();
  return this.tx(()=>{
   this.recover(now);
   const rows=this.rows(`SELECT v.* FROM archive_queue_videos v
    WHERE v.expires_ms>? AND NOT EXISTS(SELECT 1 FROM archive_queue_jobs j WHERE j.video_id=v.video_id AND
     (j.state IN('queued','claimed','unknown') OR (j.kind IN('combined','inspect') AND j.observed_ms=v.observed_ms)))
    AND (NOT EXISTS(SELECT 1 FROM archive_queue_jobs j WHERE j.video_id=v.video_id AND j.kind IN('combined','inspect') AND j.state='verified' AND COALESCE(j.result_expires_ms,j.expires_ms)>?)
     OR EXISTS(SELECT 1 FROM archive_queue_jobs j WHERE j.video_id=v.video_id AND j.state='verified' AND j.asset_expires_ms<=? AND NOT EXISTS(SELECT 1 FROM archive_queue_jobs k WHERE k.video_id=j.video_id AND k.track_sha256=j.track_sha256 AND k.state='verified' AND k.asset_expires_ms>?)))
    ORDER BY COALESCE((SELECT MIN(j.asset_expires_ms) FROM archive_queue_jobs j WHERE j.video_id=v.video_id AND j.state='verified' AND j.asset_expires_ms IS NOT NULL),v.expires_ms),v.video_id LIMIT ?`,now,now+QUEUE_REFRESH_LEAD_MS,now+QUEUE_REFRESH_LEAD_MS,now+QUEUE_REFRESH_LEAD_MS,limit);
   return rows.map(v=>jobView(this.insert(v.video_id,"combined","",v.observed_ms,v.expires_ms)));
  });
 }
 enqueueInspection(videoId){
  need(valid(videoShape,videoId),"queue_video_invalid");
  const now=this.now();
  return this.tx(()=>{
   this.recover(now);
   const v=this.one("SELECT * FROM archive_queue_videos WHERE video_id=?",videoId);
   need(v&&v.expires_ms>now,"queue_catalog_refresh_required");
   return jobView(this.insert(videoId,"inspect","",v.observed_ms,v.expires_ms));
  });
 }
 // All state transitions below are transactional. An expired claim has an
 // UNKNOWN outcome, never an automatic retry. A pending/unknown operation
 // globally prevents another claim, matching the existing single quota lease.
 recover(now){
  this.sql.exec("UPDATE archive_queue_jobs SET state='unknown',reason='claim_expired',claim_until_ms=NULL WHERE state='claimed' AND claim_until_ms<=?",now);
  this.sql.exec("UPDATE archive_queue_jobs SET state='blocked',reason='source_expired' WHERE state='queued' AND expires_ms<=?",now);
 }
 claimNext(kind=null){
  need(kind===null||kind==="combined"||kind==="full","queue_claim_kind_invalid");
  const now=this.now();
  return this.tx(()=>{
   this.recover(now);
   if(this.one("SELECT paused FROM archive_queue_identity WHERE singleton=1").paused)return {claimed:false,reason:"paused"};
   if(this.one("SELECT operation_id FROM archive_queue_jobs WHERE state='verified' AND asset_expires_ms<=? LIMIT 1",now))return {claimed:false,reason:"expired_asset_reconciliation_required"};
   if(this.one("SELECT operation_id FROM archive_queue_jobs WHERE state IN('claimed','unknown') LIMIT 1"))return {claimed:false,reason:"reconciliation_or_claim_pending"};
   const job=this.one(`SELECT j.* FROM archive_queue_jobs j JOIN archive_queue_videos v ON v.video_id=j.video_id
    WHERE j.state='queued' AND j.expires_ms>? AND v.expires_ms>? AND (? IS NULL OR j.kind=? OR (?=\'full\' AND j.kind IN(\'combined\',\'download\',\'refresh\')))
    ORDER BY CASE j.kind WHEN 'refresh' THEN 0 WHEN 'download' THEN 1 ELSE 2 END,j.expires_ms,j.observed_ms,j.operation_id LIMIT 1`,now,now,kind,kind,kind);
   if(!job)return {claimed:false,reason:"no_ready_job"};
   this.sql.exec("UPDATE archive_queue_jobs SET state='claimed',claim_until_ms=? WHERE operation_id=?",Math.min(now+QUEUE_LEASE_MS,job.expires_ms),job.operation_id);
   return {claimed:true,job:jobView(this.job(job.operation_id))};
  });
 }
 // This is only an intent claim, not permission to call YouTube. Future
 // executor must use the same operation identity in the shared quota ledger.
 markUnknown(operationId){
  return this.tx(()=>{
   const j=this.job(operationId);
   need(j&&["claimed","unknown"].includes(j.state),"queue_operation_not_claimed");
   this.sql.exec("UPDATE archive_queue_jobs SET state='unknown',reason='unresolved_outcome',claim_until_ms=NULL WHERE operation_id=?",operationId);
   return jobView(this.job(operationId));
  });
 }
 // Caller MUST independently verify the authoritative ledger and no upstream
 // calls. A closed-unused operation is terminal; same operation never replays.
 // No public route to this method. Binding the future adapter is mandatory.
 closeUnused(receipt){
  need(exact(receipt,["operationId","status","chargedUnits","sourceJournal"])&&receipt.status==="closed_unused"&&receipt.chargedUnits===0&&Array.isArray(receipt.sourceJournal)&&receipt.sourceJournal.length===0,"queue_unused_receipt_invalid");
  return this.tx(()=>{
   const j=this.job(receipt.operationId);
   need(j&&["claimed","unknown","blocked"].includes(j.state),"queue_operation_not_claimed");
   if(j.state==="blocked"){need(j.reason==="closed_unused","queue_terminal_conflict");return jobView(j)}
   this.sql.exec("UPDATE archive_queue_jobs SET state='blocked',reason='closed_unused',claim_until_ms=NULL WHERE operation_id=?",j.operation_id);
   return jobView(this.job(j.operation_id));
  });
 }
 // Full-runtime retry is permitted only after the authoritative quota ledger
 // proves the old reservation was closed before any source start. The old
 // ledger and retry tombstone survive; the new job must earn a new admission.
 retryClosedUnusedFull(operationId,projectId,evidenceSha256){
  need(valid(opShape,operationId)&&valid(shaShape,evidenceSha256)&&typeof projectId==="string","queue_unused_retry_invalid");
  return this.tx(()=>{
   const j=this.job(operationId),row=this.one("SELECT * FROM quota_operations WHERE operation_id=?",operationId),plan=readFullPlan(row);
   need(row?.status==="closed_unused"&&row.started_utc===null&&row.project_id===projectId&&plan?.kind==="one_track"&&plan.evidenceSha256===evidenceSha256&&!this.one("SELECT 1 AS present FROM quota_source_journal WHERE operation_id=? LIMIT 1",operationId)&&!this.one("SELECT 1 AS present FROM quota_active_lease WHERE operation_id=?",operationId)&&!this.one("SELECT 1 AS present FROM archive_queue_combined_receipts WHERE operation_id=?",operationId),"queue_unused_retry_not_proven");
   const old=this.one("SELECT * FROM archive_queue_unused_retries WHERE operation_id=?",operationId);
   if(old){need(old.evidence_sha256===evidenceSha256&&!j,"queue_unused_retry_conflict");return {operationId:old.replacement_operation_id,replayed:true}}
   need(j&&["combined","download","refresh"].includes(j.kind)&&(["claimed","unknown"].includes(j.state)||j.state==="blocked"&&j.reason==="closed_unused")&&j.receipt_json===null&&j.asset_id===null,"queue_unused_retry_conflict");
   const now=this.now(),v=this.one("SELECT * FROM archive_queue_videos WHERE video_id=?",j.video_id);
   if(j.expires_ms<=now||!v||v.expires_ms<=now){
    this.sql.exec("UPDATE archive_queue_jobs SET state='blocked',reason='source_expired',claim_until_ms=NULL WHERE operation_id=?",operationId);
    return {operationId,state:"blocked",reason:"source_expired"};
   }
   const replacement="archive-q-"+crypto.randomUUID();
   this.sql.exec("INSERT INTO archive_queue_unused_retries(operation_id,replacement_operation_id,evidence_sha256,recorded_ms) VALUES(?,?,?,?)",operationId,replacement,evidenceSha256,now);
   this.sql.exec("UPDATE archive_queue_jobs SET operation_id=?,state='queued',reason=NULL,claim_until_ms=NULL WHERE operation_id=?",replacement,operationId);
   return {operationId:replacement,state:"queued",replayed:false};
  });
 }
 // The trusted executor supplies evidence only after successful exact source
 // inspection and reconciliation of its ledger. No text or raw track IDs.
 completeInspection(receipt){
  need(exact(receipt,["operationId","videoId","observedUtc","sourceExpiresUtc","trackSha256s","evidenceSha256"])&&valid(videoShape,receipt.videoId)&&valid(shaShape,receipt.evidenceSha256)&&Array.isArray(receipt.trackSha256s)&&receipt.trackSha256s.length<=100&&receipt.trackSha256s.every(x=>valid(shaShape,x)&&x!=="0".repeat(64))&&new Set(receipt.trackSha256s).size===receipt.trackSha256s.length,"queue_inspection_receipt_invalid");
  const now=this.now(),e=this.evidence(receipt.observedUtc,receipt.sourceExpiresUtc,now);
  return this.tx(()=>{
   const j=this.job(receipt.operationId);
   need(j&&j.kind==="inspect"&&j.video_id===receipt.videoId&&["claimed","unknown","verified"].includes(j.state),"queue_inspection_identity_mismatch");
   need(e.observed>=j.observed_ms&&e.expires<=j.expires_ms,"queue_inspection_deadline_mismatch");
   const canonical=JSON.stringify([receipt.observedUtc,receipt.sourceExpiresUtc,[...receipt.trackSha256s].sort(),receipt.evidenceSha256]);
   if(j.state==="verified"){
    need(j.receipt_sha256===receipt.evidenceSha256&&j.receipt_json===canonical,"queue_terminal_conflict");
    return {replayed:true,job:jobView(j),enqueued:[]};
   }
   const enqueued=[];
   for(const sha of receipt.trackSha256s){
    const existing=this.one("SELECT * FROM archive_queue_jobs WHERE video_id=? AND track_sha256=? AND kind IN('download','refresh') AND state='verified' ORDER BY asset_expires_ms DESC LIMIT 1",j.video_id,sha);
    if(existing&&existing.asset_expires_ms>now+QUEUE_REFRESH_LEAD_MS)continue;
    enqueued.push(jobView(this.insert(j.video_id,existing?"refresh":"download",sha,e.observed,e.expires)));
   }
   this.sql.exec("UPDATE archive_queue_jobs SET state='verified',reason=?,receipt_sha256=?,receipt_json=?,claim_until_ms=NULL WHERE operation_id=?",receipt.trackSha256s.length?"tracks_found":"no_eligible_track",receipt.evidenceSha256,canonical,j.operation_id);
   return {replayed:false,job:jobView(this.job(j.operation_id)),enqueued};
  });
 }
 // Accepted receipt must be from an independently verified exact private
 // release/asset readback. Never accept a mere HTTP success as evidence.
 completeTransfer(receipt){
  need(exact(receipt,["operationId","videoId","trackSha256","releaseId","assetId","sha256","bytes","receivedUtc","assetExpiresUtc"])&&valid(videoShape,receipt.videoId)&&valid(shaShape,receipt.trackSha256)&&valid(shaShape,receipt.sha256)&&integer(receipt.releaseId,1)&&integer(receipt.assetId,1)&&integer(receipt.bytes,1),"queue_transfer_receipt_invalid");
  const now=this.now(),e=this.evidence(receipt.receivedUtc,receipt.assetExpiresUtc,now);
  return this.tx(()=>{
   const j=this.job(receipt.operationId);
   need(j&&["download","refresh"].includes(j.kind)&&j.video_id===receipt.videoId&&j.track_sha256===receipt.trackSha256&&["claimed","unknown","verified"].includes(j.state),"queue_transfer_identity_mismatch");
   need(e.observed>=j.observed_ms&&e.expires<=j.expires_ms,"queue_transfer_deadline_mismatch");
   const canonical=JSON.stringify([receipt.receivedUtc,receipt.assetExpiresUtc,receipt.sha256,receipt.bytes,receipt.releaseId,receipt.assetId]);
   if(j.state==="verified"){
    need(j.receipt_json===canonical&&j.receipt_sha256===receipt.sha256&&j.release_id===receipt.releaseId&&j.asset_id===receipt.assetId&&j.asset_bytes===receipt.bytes&&j.asset_expires_ms===e.expires,"queue_terminal_conflict");
    return jobView(j);
   }
   need(!this.one("SELECT operation_id FROM archive_queue_jobs WHERE (asset_id=? OR release_id=?) AND operation_id<>?",receipt.assetId,receipt.releaseId,j.operation_id),"queue_destination_collision");
   this.sql.exec("UPDATE archive_queue_jobs SET state='verified',reason='asset_verified',receipt_sha256=?,receipt_json=?,release_id=?,asset_id=?,asset_expires_ms=?,asset_bytes=?,claim_until_ms=NULL WHERE operation_id=?",receipt.sha256,canonical,receipt.releaseId,receipt.assetId,e.expires,receipt.bytes,j.operation_id);
   return jobView(this.job(j.operation_id));
  });
 }
 // Co-located quota and queue storage is required for these internal methods.
 // A queue claim with no durable quota reservation cannot have started source
 // requests through the combined executor. Do not release any reserved job.
 deferUnreserved(operationId){
  return this.tx(()=>{
   const j=this.job(operationId);
   need(j&&["combined","download","refresh"].includes(j.kind)&&["claimed","unknown"].includes(j.state),"queue_operation_not_claimed");
   need(!this.one("SELECT operation_id FROM quota_operations WHERE operation_id=?",operationId)&&!this.one("SELECT operation_id FROM archive_queue_combined_receipts WHERE operation_id=?",operationId),"queue_reservation_exists");
   this.sql.exec("UPDATE archive_queue_jobs SET state=?,reason=?,claim_until_ms=NULL WHERE operation_id=?",j.expires_ms>this.now()?"queued":"blocked",j.expires_ms>this.now()?null:"source_expired",operationId);
   return jobView(this.job(operationId));
  });
 }
 pendingCombined(){
  return this.tx(()=>{
   this.recover(this.now());
   const j=this.one("SELECT * FROM archive_queue_jobs WHERE kind IN('combined','download','refresh') AND state IN('claimed','unknown') LIMIT 1");
   if(!j)return null;
   const saved=this.one("SELECT * FROM archive_queue_combined_receipts WHERE operation_id=?",j.operation_id);
   return {job:jobView(j),saved:saved?{evidenceSha256:saved.evidence_sha256,receiptSha256:saved.receipt_sha256,payload:JSON.parse(saved.payload)}:null};
  });
 }
 // Store only normalized source facts and an independently verified asset
 // receipt, never caption bytes. The executor hashes this canonical payload.
 normalizeCombined(receipt,{historical=false}={}){
  need(exact(receipt,["operationId","videoId","outcome","observedUtc","sourceExpiresUtc","trackSha256s","asset"])&&valid(videoShape,receipt.videoId)&&["asset_verified","no_eligible_track","video_unavailable","multiple_eligible_tracks","target_track_unavailable"].includes(receipt.outcome)&&Array.isArray(receipt.trackSha256s)&&receipt.trackSha256s.length<=100&&receipt.trackSha256s.every(x=>valid(shaShape,x)&&x!=="0".repeat(64))&&new Set(receipt.trackSha256s).size===receipt.trackSha256s.length,"queue_combined_receipt_invalid");
  const now=this.now(),e=this.evidence(receipt.observedUtc,receipt.sourceExpiresUtc,now,{historical}),j=this.job(receipt.operationId);
  need(j&&["combined","download","refresh"].includes(j.kind)&&j.video_id===receipt.videoId&&["claimed","unknown","verified"].includes(j.state),"queue_combined_identity_mismatch");
  const targeted=j.kind!=="combined";
  need(targeted?["asset_verified","video_unavailable","target_track_unavailable"].includes(receipt.outcome):receipt.outcome!=="target_track_unavailable","queue_combined_job_outcome_mismatch");
  if(targeted&&receipt.outcome==="asset_verified")need(receipt.trackSha256s.length===1&&receipt.trackSha256s[0]===j.track_sha256,"queue_combined_target_mismatch");
  // Catalog expiry bounds admission, not newly fetched bytes. Only the exact
  // journaled videos read may establish a newer observation and retention window.
  const videoStep=this.one("SELECT completed_utc,http_status FROM quota_source_journal WHERE operation_id=? AND kind='videos'",j.operation_id);
  need(e.observed>=j.observed_ms&&e.observed<j.expires_ms&&videoStep?.http_status===200&&videoStep.completed_utc===receipt.observedUtc,"queue_combined_deadline_mismatch");
  const tracks=[...receipt.trackSha256s].sort(),a=receipt.asset;
  let asset=null;
  if(receipt.outcome==="asset_verified"){
   need(tracks.length===1&&exact(a,["operationId","videoId","trackSha256","releaseId","assetId","sha256","bytes","receivedUtc","assetExpiresUtc"])&&a.operationId===j.operation_id&&a.videoId===j.video_id&&a.trackSha256===tracks[0]&&valid(shaShape,a.sha256)&&integer(a.releaseId,1)&&integer(a.assetId,1)&&integer(a.bytes,1),"queue_combined_asset_invalid");
   const ae=this.evidence(a.receivedUtc,a.assetExpiresUtc,now,{historical});
   need(ae.observed>=e.observed&&ae.expires<=e.expires,"queue_combined_deadline_mismatch");
   need(!this.one("SELECT operation_id FROM archive_queue_jobs WHERE (asset_id=? OR release_id=?) AND operation_id<>?",a.assetId,a.releaseId,j.operation_id),"queue_destination_collision");
   asset={operationId:a.operationId,videoId:a.videoId,trackSha256:a.trackSha256,releaseId:a.releaseId,assetId:a.assetId,sha256:a.sha256,bytes:a.bytes,receivedUtc:a.receivedUtc,assetExpiresUtc:a.assetExpiresUtc};
  }else need(a===null&&(receipt.outcome==="multiple_eligible_tracks"?tracks.length>1:tracks.length===0),"queue_combined_asset_invalid");
  return {operationId:j.operation_id,videoId:j.video_id,outcome:receipt.outcome,observedUtc:receipt.observedUtc,sourceExpiresUtc:receipt.sourceExpiresUtc,trackSha256s:tracks,asset};
 }
 // Record exact metadata before the first remote draft mutation. The
 // full source journal and grant binding are already durable.
 recordFullTransferIntent(job,body){
  need(typeof body==="string"&&body.length<=4096,"queue_transfer_intent_invalid");
  let m;try{m=JSON.parse(body)}catch{throw Error("queue_transfer_intent_invalid")}
  need(exact(m,["schema","phase","operationId","videoId","trackSha256","consentGrantSha256","claimCommitSha","sha256","bytes","cues","observedUtc","expiresUtc"])&&m.schema==="owner-full-archive-v1"&&m.phase==="intent"&&m.operationId===job.operationId&&m.videoId===job.videoId&&valid(shaShape,m.trackSha256)&&valid(shaShape,m.sha256)&&valid(shaShape,m.consentGrantSha256)&&valid(/^[a-f0-9]{40}$/,m.claimCommitSha)&&integer(m.bytes,1)&&m.bytes<=4*1024*1024&&integer(m.cues,1),"queue_transfer_intent_invalid");
  return this.tx(()=>{
   const j=this.job(job.operationId),b=this.one("SELECT grant_sha256 FROM archive_full_copy_bindings WHERE operation_id=?",job.operationId),row=this.one("SELECT * FROM quota_operations WHERE operation_id=?",job.operationId),plan=readFullPlan(row),e=this.evidence(m.observedUtc,m.expiresUtc,this.now());
   const journal=this.rows("SELECT kind,completed_utc AS completedUtc,http_status AS httpStatus FROM quota_source_journal WHERE operation_id=? ORDER BY ordinal",job.operationId);
   need(j?.state==="claimed"&&j.claim_until_ms>this.now()&&j.video_id===m.videoId&&(j.kind==="combined"||j.track_sha256===m.trackSha256)&&b?.grant_sha256===m.consentGrantSha256&&row?.status==="started"&&plan?.kind==="one_track"&&fullOutcomeAllowed(plan,"asset_verified",journal)&&journal.find(x=>x.kind==="videos")?.completedUtc===m.observedUtc&&e.observed>=j.observed_ms&&e.observed<j.expires_ms,"queue_transfer_intent_invalid");
   const prior=this.one("SELECT * FROM archive_full_transfer_intents WHERE operation_id=?",job.operationId);
   if(prior)need(prior.body===body&&!prior.purge_reason,"queue_transfer_intent_conflict");
   else this.sql.exec("INSERT INTO archive_full_transfer_intents(operation_id,body) VALUES(?,?)",job.operationId,body);
   return true;
  });
 }
 recordFullTransferRelease(operationId,releaseId){
  need(valid(opShape,operationId)&&integer(releaseId,1),"queue_transfer_intent_invalid");
  return this.tx(()=>{
   const j=this.job(operationId),i=this.one("SELECT * FROM archive_full_transfer_intents WHERE operation_id=?",operationId);
   need(j?.state==="claimed"&&j.claim_until_ms>this.now()&&i&&!i.purge_reason&&(!i.release_id||i.release_id===releaseId),"queue_transfer_intent_conflict");
   need(!this.one("SELECT operation_id FROM archive_full_transfer_intents WHERE release_id=? AND operation_id<>?",releaseId,operationId)&&!this.one("SELECT operation_id FROM archive_queue_jobs WHERE release_id=? AND operation_id<>?",releaseId,operationId),"queue_destination_collision");
   this.sql.exec("UPDATE archive_full_transfer_intents SET release_id=? WHERE operation_id=?",releaseId,operationId);return true;
  });
 }
 incompleteFullIntents(){
  return this.rows("SELECT * FROM archive_full_transfer_intents ORDER BY operation_id");
 }
 // A purge is admitted only after the prior executor's complete journal
 // and expired lease prove no further upstream or destination mutation is
 // allowed. Persist exact delete targets before contacting GitHub.
 recordIncompletePurge({operationId,reason,releaseId,assetId,body}){
  need(valid(opShape,operationId)&&["expired","consent_revoked"].includes(reason)&&(releaseId===null||integer(releaseId,1))&&(assetId===null||integer(assetId,1))&&(!assetId||releaseId)&&((releaseId===null&&body===null)||(releaseId!==null&&typeof body==="string")),"queue_incomplete_purge_invalid");
  return this.tx(()=>{
   const j=this.job(operationId),i=this.one("SELECT * FROM archive_full_transfer_intents WHERE operation_id=?",operationId),q=this.one("SELECT * FROM quota_operations WHERE operation_id=?",operationId),plan=readFullPlan(q),lease=this.one("SELECT operation_id FROM quota_active_lease WHERE singleton=1");
   need(j?.state==="unknown"&&i&&q?.status==="unknown"&&plan?.kind==="one_track"&&q.project_id&&time(q.expires_utc)<=this.now()&&lease?.operation_id===operationId&&!this.one("SELECT operation_id FROM archive_queue_combined_receipts WHERE operation_id=?",operationId)&&(!i.release_id||i.release_id===releaseId),"queue_incomplete_purge_invalid");
   need(!body||body===i.body||body===this.expectedFullCopy(operationId),"queue_incomplete_purge_invalid");
   if(i.purge_reason)need(i.purge_reason===reason&&i.purge_release_id===releaseId&&i.purge_asset_id===assetId&&i.purge_body===body,"queue_incomplete_purge_conflict");
   else this.sql.exec("UPDATE archive_full_transfer_intents SET purge_reason=?,purge_release_id=?,purge_asset_id=?,purge_body=? WHERE operation_id=?",reason,releaseId,assetId,body,operationId);
   return true;
  });
 }
 // Exact absence evidence is produced only by the internal private
 // retention adapter. Preserve unknown charge and original settlement.
 confirmIncompleteAbsent(operationId,projectId,evidenceSha256){
  need(valid(opShape,operationId)&&valid(shaShape,evidenceSha256)&&evidenceSha256!=="0".repeat(64),"queue_incomplete_purge_invalid");
  return this.tx(()=>{
   const j=this.job(operationId),i=this.one("SELECT * FROM archive_full_transfer_intents WHERE operation_id=?",operationId),q=this.one("SELECT * FROM quota_operations WHERE operation_id=?",operationId),plan=readFullPlan(q),lease=this.one("SELECT operation_id FROM quota_active_lease WHERE singleton=1");
   const journal=this.rows("SELECT kind,completed_utc AS completedUtc,http_status AS httpStatus FROM quota_source_journal WHERE operation_id=? ORDER BY ordinal",operationId);
   need(j?.state==="unknown"&&i?.purge_reason&&q?.status==="unknown"&&plan?.kind==="one_track"&&q.project_id===projectId&&time(q.expires_utc)<=this.now()&&typeof q.settled_utc==="string"&&lease?.operation_id===operationId&&fullOutcomeAllowed(plan,"asset_verified",journal)&&!this.one("SELECT operation_id FROM archive_queue_combined_receipts WHERE operation_id=?",operationId)&&!this.one("SELECT operation_id FROM quota_full_receipts WHERE operation_id=?",operationId),"queue_incomplete_purge_invalid");
   this.sql.exec("INSERT INTO archive_full_abandoned_copies(operation_id,evidence_sha256,plan_sha256,prior_settled_utc,recorded_ms,reason) VALUES(?,?,?,?,?,?)",operationId,evidenceSha256,plan.evidenceSha256,q.settled_utc,this.now(),i.purge_reason);
   this.sql.exec("UPDATE archive_queue_jobs SET state='blocked',reason='incomplete_copy_absent',receipt_sha256=?,receipt_json=NULL,claim_until_ms=NULL WHERE operation_id=?",evidenceSha256,operationId);
   this.sql.exec("DELETE FROM archive_full_transfer_intents WHERE operation_id=?",operationId);
   this.sql.exec("DELETE FROM archive_full_expected_copies WHERE operation_id=?",operationId);
   this.sql.exec("DELETE FROM archive_full_copy_bindings WHERE operation_id=?",operationId);
   this.sql.exec("DELETE FROM quota_active_lease WHERE singleton=1 AND operation_id=?",operationId);
   return true;
  });
 }
 // Record the exact expected verified body BEFORE the final remote mutation.
 // It contains only the bounded metadata already required for the archive.
 recordExpectedFullCopy(job,body){
  need(typeof body==="string"&&body.length<=4096,"queue_expected_copy_invalid");
  let m;try{m=JSON.parse(body)}catch{throw Error("queue_expected_copy_invalid")}
  need(exact(m,["schema","phase","operationId","videoId","trackSha256","consentGrantSha256","claimCommitSha","sha256","bytes","cues","observedUtc","expiresUtc","releaseId","assetId","receivedUtc"])&&m.schema==="owner-full-archive-v1"&&m.phase==="verified"&&m.operationId===job.operationId&&m.videoId===job.videoId&&valid(shaShape,m.trackSha256)&&valid(shaShape,m.sha256)&&valid(shaShape,m.consentGrantSha256)&&valid(/^[a-f0-9]{40}$/,m.claimCommitSha)&&integer(m.bytes,1)&&m.bytes<=4*1024*1024&&integer(m.cues,1)&&integer(m.releaseId,1)&&integer(m.assetId,1),"queue_expected_copy_invalid");
  const receipt={operationId:m.operationId,videoId:m.videoId,outcome:"asset_verified",observedUtc:m.observedUtc,sourceExpiresUtc:m.expiresUtc,trackSha256s:[m.trackSha256],asset:{operationId:m.operationId,videoId:m.videoId,trackSha256:m.trackSha256,releaseId:m.releaseId,assetId:m.assetId,sha256:m.sha256,bytes:m.bytes,receivedUtc:m.receivedUtc,assetExpiresUtc:m.expiresUtc}};
  return this.tx(()=>{
   const j=this.job(m.operationId),b=this.one("SELECT * FROM archive_full_copy_bindings WHERE operation_id=?",m.operationId);
   need(j?.state==="claimed"&&j.claim_until_ms>this.now()&&b?.grant_sha256===m.consentGrantSha256,"queue_expected_copy_invalid");
   this.normalizeCombined(receipt);
   const prior=this.one("SELECT * FROM archive_full_expected_copies WHERE operation_id=?",m.operationId);
   if(prior)need(prior.verified_body===body,"queue_expected_copy_conflict");
   else this.sql.exec("INSERT INTO archive_full_expected_copies(operation_id,verified_body) VALUES(?,?)",m.operationId,body);
   return true;
  });
 }
 expectedFullCopy(operationId){
  return this.one("SELECT verified_body FROM archive_full_expected_copies WHERE operation_id=?",operationId)?.verified_body??null;
 }
 stageCombined(receipt,evidenceSha256,receiptSha256,reconciled=false){
  need(valid(shaShape,evidenceSha256)&&valid(shaShape,receiptSha256),"queue_combined_digest_invalid");
  return this.tx(()=>{
   const canonical=this.normalizeCombined(receipt),j=this.job(canonical.operationId);
   const row=this.one("SELECT * FROM quota_operations WHERE operation_id=?",j.operation_id),plan=readFullPlan(row);
   need(plan?.kind==="one_track"&&plan.evidenceSha256===evidenceSha256&&(["started","success"].includes(row.status)||(reconciled===true&&row.status==="unknown")),"queue_combined_quota_mismatch");
   const payload=JSON.stringify(canonical),old=this.one("SELECT * FROM archive_queue_combined_receipts WHERE operation_id=?",j.operation_id);
   if(old){need(old.evidence_sha256===evidenceSha256&&old.receipt_sha256===receiptSha256&&old.payload===payload,"queue_terminal_conflict");return canonical}
   need(["claimed","unknown"].includes(j.state)&&(row.status==="started"||(reconciled===true&&row.status==="unknown"&&j.state==="unknown")),"queue_combined_quota_mismatch");
   if(reconciled===true){
    const body=this.expectedFullCopy(j.operation_id),b=this.one("SELECT grant_sha256 FROM archive_full_copy_bindings WHERE operation_id=?",j.operation_id);
    let m;try{m=JSON.parse(body)}catch{}
    const a=canonical.asset;
    need(row.status==="unknown"&&m?.phase==="verified"&&canonical.outcome==="asset_verified"&&m.operationId===j.operation_id&&m.videoId===j.video_id&&m.consentGrantSha256===b?.grant_sha256&&m.trackSha256===a.trackSha256&&m.releaseId===a.releaseId&&m.assetId===a.assetId&&m.sha256===a.sha256&&m.bytes===a.bytes&&m.receivedUtc===a.receivedUtc&&m.observedUtc===canonical.observedUtc&&m.expiresUtc===a.assetExpiresUtc&&m.expiresUtc===canonical.sourceExpiresUtc&&typeof row.settled_utc==="string","queue_expected_copy_conflict");
    this.sql.exec("INSERT INTO archive_full_reconciled_receipts(operation_id,evidence_sha256,receipt_sha256,prior_settled_utc) VALUES(?,?,?,?)",j.operation_id,evidenceSha256,receiptSha256,row.settled_utc);
   }
   this.sql.exec("INSERT INTO archive_queue_combined_receipts(operation_id,evidence_sha256,receipt_sha256,payload) VALUES(?,?,?,?)",j.operation_id,evidenceSha256,receiptSha256,payload);
   return canonical;
  });
 }
 finishCombined(operationId){
  return this.tx(()=>{
   const saved=this.one("SELECT * FROM archive_queue_combined_receipts WHERE operation_id=?",operationId);
   need(saved,"queue_combined_receipt_missing");
   // A receipt already staged while fresh must remain settleable after a
   // long outage. Preserve the original deadline and exact canonical bytes.
   const r=this.normalizeCombined(JSON.parse(saved.payload),{historical:true}),j=this.job(operationId);
   need(JSON.stringify(r)===saved.payload,"queue_combined_receipt_changed");
   const quota=this.one("SELECT * FROM quota_operations WHERE operation_id=?",operationId),plan=readFullPlan(quota);
   const final=this.one("SELECT evidence FROM quota_full_receipts WHERE operation_id=?",operationId);
   need(plan?.kind==="one_track"&&quota.status==="success"&&plan.evidenceSha256===saved.evidence_sha256&&final?.evidence===JSON.stringify([saved.evidence_sha256,r.outcome,saved.receipt_sha256]),"queue_combined_quota_mismatch");
   if(j.state==="verified")return jobView(j);
   const a=r.asset;
   if(r.outcome==="multiple_eligible_tracks"&&time(r.sourceExpiresUtc)>this.now()){
    for(const sha of r.trackSha256s){
     const existing=this.one("SELECT * FROM archive_queue_jobs WHERE video_id=? AND track_sha256=? AND state='verified' AND asset_expires_ms>? LIMIT 1",j.video_id,sha,this.now()+QUEUE_REFRESH_LEAD_MS);
     if(!existing)this.insert(j.video_id,"download",sha,time(r.observedUtc),time(r.sourceExpiresUtc));
    }
   }
   this.sql.exec("UPDATE archive_queue_jobs SET state='verified',reason=?,receipt_sha256=?,receipt_json=?,result_expires_ms=?,claim_until_ms=NULL,track_sha256=?,release_id=?,asset_id=?,asset_expires_ms=?,asset_bytes=? WHERE operation_id=?",r.outcome,saved.receipt_sha256,saved.payload,time(r.sourceExpiresUtc),a?.trackSha256??j.track_sha256,a?.releaseId??null,a?.assetId??null,a?time(a.assetExpiresUtc):null,a?.bytes??null,operationId);
   this.sql.exec("DELETE FROM archive_full_expected_copies WHERE operation_id=?",operationId);
   this.sql.exec("DELETE FROM archive_full_transfer_intents WHERE operation_id=?",operationId);
   return jobView(this.job(operationId));
  });
 }
 // Bind the exact accepted grant before the first destination mutation.
 // The authoritative executor is the only caller. Never trust remote
 // release metadata alone for an early consent-based deletion.
 bindFullCopy(operationId,grantSha256){
  need(valid(opShape,operationId)&&valid(shaShape,grantSha256)&&grantSha256!=="0".repeat(64),"queue_copy_binding_invalid");
  return this.tx(()=>{
   const j=this.job(operationId),prior=this.one("SELECT * FROM archive_full_copy_bindings WHERE operation_id=?",operationId);
   need(j?.state==="claimed"&&j.claim_until_ms>this.now()&&j.expires_ms>this.now(),"queue_copy_binding_inactive");
   if(prior)need(prior.grant_sha256===grantSha256,"queue_copy_binding_conflict");
   else this.sql.exec("INSERT INTO archive_full_copy_bindings(operation_id,grant_sha256) VALUES(?,?)",operationId,grantSha256);
   return grantSha256;
  });
 }
 // Only an internal retention adapter can call this after positive
 // revocation of the bound grant. This persists the reason BEFORE deletion.
 recordRevokedCopyPurge(operationId,grantSha256,receiptSha256){
  need(valid(opShape,operationId)&&valid(shaShape,grantSha256)&&valid(shaShape,receiptSha256),"queue_purge_receipt_invalid");
  return this.tx(()=>{
   const j=this.job(operationId),b=this.one("SELECT * FROM archive_full_copy_bindings WHERE operation_id=?",operationId),prior=this.one("SELECT * FROM archive_full_purge_intents WHERE operation_id=?",operationId);
   need(j?.state==="verified"&&j.reason==="asset_verified"&&integer(j.asset_id,1)&&j.receipt_sha256===receiptSha256&&b?.grant_sha256===grantSha256,"queue_purge_identity_mismatch");
   if(prior)need(prior.grant_sha256===grantSha256&&prior.receipt_sha256===receiptSha256&&prior.reason==="consent_revoked","queue_terminal_conflict");
   else this.sql.exec("INSERT INTO archive_full_purge_intents(operation_id,grant_sha256,receipt_sha256,reason,recorded_ms) VALUES(?,?,?,'consent_revoked',?)",operationId,grantSha256,receiptSha256,this.now());
   return true;
  });
 }
 confirmRevokedAssetAbsent(receipt){
  need(exact(receipt,["operationId","releaseId","assetId","status","evidenceSha256"])&&integer(receipt.releaseId,1)&&integer(receipt.assetId,1)&&receipt.status==="verified_absent"&&valid(shaShape,receipt.evidenceSha256)&&receipt.evidenceSha256!=="0".repeat(64),"queue_purge_receipt_invalid");
  return this.tx(()=>{
   const j=this.job(receipt.operationId),intent=this.one("SELECT * FROM archive_full_purge_intents WHERE operation_id=?",receipt.operationId);
   need(j&&j.release_id===receipt.releaseId&&j.asset_id===receipt.assetId,"queue_purge_identity_mismatch");
   if(j.state==="blocked"&&j.reason==="revoked_asset_absent"){
    need(j.receipt_sha256===receipt.evidenceSha256,"queue_terminal_conflict");return jobView(j);
   }
   need(j.state==="verified"&&j.reason==="asset_verified"&&intent?.reason==="consent_revoked"&&intent.receipt_sha256===j.receipt_sha256,"queue_purge_not_due");
   this.sql.exec("UPDATE archive_queue_jobs SET state='blocked',reason='revoked_asset_absent',receipt_sha256=?,receipt_json=NULL,asset_bytes=NULL,asset_expires_ms=NULL WHERE operation_id=?",receipt.evidenceSha256,j.operation_id);
   this.sql.exec("DELETE FROM archive_queue_combined_receipts WHERE operation_id=?",j.operation_id);
   this.sql.exec("DELETE FROM archive_full_copy_bindings WHERE operation_id=?",j.operation_id);
   this.sql.exec("DELETE FROM archive_full_purge_intents WHERE operation_id=?",j.operation_id);
   return jobView(this.job(j.operation_id));
  });
 }
 // The retention adapter must independently verify absence of both the
 // exact expired asset and its release. This records that result only; it
 // does not delete anything or permit an early purge. No public route.
 confirmExpiredAssetAbsent(receipt){
  need(exact(receipt,["operationId","releaseId","assetId","status","evidenceSha256"])&&integer(receipt.releaseId,1)&&integer(receipt.assetId,1)&&receipt.status==="verified_absent"&&valid(shaShape,receipt.evidenceSha256)&&receipt.evidenceSha256!=="0".repeat(64),"queue_purge_receipt_invalid");
  const now=this.now();
  return this.tx(()=>{
   const j=this.job(receipt.operationId);
   need(j&&j.release_id===receipt.releaseId&&j.asset_id===receipt.assetId,"queue_purge_identity_mismatch");
   if(j.state==="blocked"&&j.reason==="expired_asset_absent"){
    need(j.receipt_sha256===receipt.evidenceSha256,"queue_terminal_conflict");return jobView(j);
   }
   need(j.state==="verified"&&integer(j.asset_expires_ms,1)&&j.asset_expires_ms<=now,"queue_purge_not_due");
   this.sql.exec("UPDATE archive_queue_jobs SET state='blocked',reason='expired_asset_absent',receipt_sha256=?,receipt_json=NULL,asset_bytes=NULL,asset_expires_ms=NULL WHERE operation_id=?",receipt.evidenceSha256,j.operation_id);
   this.sql.exec("DELETE FROM archive_queue_combined_receipts WHERE operation_id=?",j.operation_id);
   this.sql.exec("DELETE FROM archive_full_copy_bindings WHERE operation_id=?",j.operation_id);
   this.sql.exec("DELETE FROM archive_full_purge_intents WHERE operation_id=?",j.operation_id);
   return jobView(this.job(j.operation_id));
  });
 }
 // Prune expired API data only when there is no live asset, pending
 // operation or unresolved remote intent. Immutable quota records contain
 // operation IDs and digest evidence, not the source video/track identifiers.
 pruneExpiredMetadata({limit=200}={}){
  need(integer(limit,1)&&limit<=1000,"queue_metadata_prune_limit_invalid");
  const now=this.now();
  return this.tx(()=>{
   this.recover(now);
   const terminal=this.rows(`SELECT j.operation_id FROM archive_queue_jobs j
    LEFT JOIN archive_full_abandoned_copies a ON a.operation_id=j.operation_id
    WHERE j.state IN('verified','blocked') AND j.asset_expires_ms IS NULL
      AND (COALESCE(j.result_expires_ms,j.expires_ms)<=? OR j.reason='revoked_asset_absent' OR a.reason='consent_revoked')
      AND NOT EXISTS(SELECT 1 FROM quota_active_lease l WHERE l.operation_id=j.operation_id)
      AND NOT EXISTS(SELECT 1 FROM archive_full_expected_copies e WHERE e.operation_id=j.operation_id)
      AND NOT EXISTS(SELECT 1 FROM archive_full_transfer_intents i WHERE i.operation_id=j.operation_id)
      AND NOT EXISTS(SELECT 1 FROM archive_full_purge_intents p WHERE p.operation_id=j.operation_id)
    ORDER BY j.expires_ms,j.operation_id LIMIT ?`,now,limit);
   for(const j of terminal){
    this.sql.exec("DELETE FROM archive_queue_combined_receipts WHERE operation_id=?",j.operation_id);
    this.sql.exec("DELETE FROM archive_full_copy_bindings WHERE operation_id=?",j.operation_id);
    this.sql.exec("DELETE FROM archive_queue_jobs WHERE operation_id=?",j.operation_id);
   }
   const videos=this.rows("SELECT video_id FROM archive_queue_videos WHERE expires_ms<=? ORDER BY expires_ms,video_id LIMIT ?",now,limit);
   for(const v of videos)this.sql.exec("DELETE FROM archive_queue_videos WHERE video_id=? AND expires_ms<=?",v.video_id,now);
   const unresolvedExpired=Number(this.one("SELECT COUNT(*) AS count FROM archive_queue_jobs WHERE state IN('claimed','unknown') AND expires_ms<=?",now).count);
   return {jobs:terminal.length,videos:videos.length,unresolvedExpired};
  });
 }
 // This lists the real deadlines for the future refresh/purge adapter;
 // it never extends them or treats listing an object as a new source read.
 retentionDue(){
  const now=this.now();
  return this.rows("SELECT * FROM archive_queue_jobs WHERE state='verified' AND asset_expires_ms IS NOT NULL AND asset_expires_ms<=? ORDER BY asset_expires_ms,operation_id",now+QUEUE_REFRESH_LEAD_MS).map(j=>({operationId:j.operation_id,releaseId:j.release_id,assetId:j.asset_id,expiresUtc:iso(j.asset_expires_ms),expired:j.asset_expires_ms<=now}));
 }
 status(){
  const now=this.now();
  return this.tx(()=>{
   this.recover(now);
   const counts=Object.fromEntries(["queued","claimed","unknown","verified","blocked"].map(k=>[k,0]));
   for(const r of this.rows("SELECT state,COUNT(*) AS count FROM archive_queue_jobs GROUP BY state"))counts[r.state]=Number(r.count);
   const catalog=Number(this.one("SELECT COUNT(*) AS count FROM archive_queue_videos").count);
   const freshCatalog=Number(this.one("SELECT COUNT(*) AS count FROM archive_queue_videos WHERE expires_ms>?",now).count);
   const coveredVideos=Number(this.one("SELECT COUNT(DISTINCT video_id) AS count FROM archive_queue_jobs WHERE state='verified' AND asset_expires_ms>?",now).count);
   const gaps=Number(this.one("SELECT COUNT(DISTINCT j.video_id) AS count FROM archive_queue_jobs j JOIN archive_queue_videos v ON v.video_id=j.video_id WHERE j.kind IN('inspect','combined') AND j.state='verified' AND j.reason='no_eligible_track' AND COALESCE(j.result_expires_ms,j.expires_ms)>? AND v.expires_ms>? AND NOT EXISTS(SELECT 1 FROM archive_queue_jobs k WHERE k.video_id=j.video_id AND k.kind IN('inspect','combined') AND k.state='verified' AND k.observed_ms>j.observed_ms)",now,now).count);
   return {catalog,freshCatalog,coveredVideos,gaps,counts,paused:!!this.one("SELECT paused FROM archive_queue_identity WHERE singleton=1").paused,retentionDue:this.retentionDue().length};
  });
 }
}
