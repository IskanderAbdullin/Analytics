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
  estimatedReservationUnits:QUEUE_RESERVATION_UNITS,reason:r.reason??null}:null;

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
      kind TEXT NOT NULL CHECK(kind IN('inspect','download','refresh')),
      observed_ms INTEGER NOT NULL,expires_ms INTEGER NOT NULL,
      state TEXT NOT NULL CHECK(state IN('queued','claimed','unknown','verified','blocked')),
      claim_until_ms INTEGER,reason TEXT,receipt_sha256 TEXT,receipt_json TEXT,
      release_id INTEGER,asset_id INTEGER,asset_expires_ms INTEGER,asset_bytes INTEGER,
      UNIQUE(video_id,kind,track_sha256,observed_ms)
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
 evidence(observedUtc,sourceExpiresUtc,now){
  const observed=time(observedUtc),expires=time(sourceExpiresUtc);
  need(observed<=now&&expires>now&&expires>observed&&expires-observed<=QUEUE_SOURCE_TTL_MS,"queue_source_evidence_invalid");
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
 claimNext(){
  const now=this.now();
  return this.tx(()=>{
   this.recover(now);
   if(this.one("SELECT paused FROM archive_queue_identity WHERE singleton=1").paused)return {claimed:false,reason:"paused"};
   if(this.one("SELECT operation_id FROM archive_queue_jobs WHERE state='verified' AND asset_expires_ms<=? LIMIT 1",now))return {claimed:false,reason:"expired_asset_reconciliation_required"};
   if(this.one("SELECT operation_id FROM archive_queue_jobs WHERE state IN('claimed','unknown') LIMIT 1"))return {claimed:false,reason:"reconciliation_or_claim_pending"};
   const job=this.one(`SELECT j.* FROM archive_queue_jobs j JOIN archive_queue_videos v ON v.video_id=j.video_id
    WHERE j.state='queued' AND j.expires_ms>? AND v.expires_ms>?
    ORDER BY CASE j.kind WHEN 'refresh' THEN 0 WHEN 'download' THEN 1 ELSE 2 END,j.expires_ms,j.observed_ms,j.operation_id LIMIT 1`,now,now);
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
   return jobView(this.job(j.operation_id));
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
   const gaps=Number(this.one("SELECT COUNT(DISTINCT j.video_id) AS count FROM archive_queue_jobs j JOIN archive_queue_videos v ON v.video_id=j.video_id WHERE j.kind='inspect' AND j.state='verified' AND j.reason='no_eligible_track' AND j.expires_ms>? AND v.expires_ms>? AND NOT EXISTS(SELECT 1 FROM archive_queue_jobs k WHERE k.video_id=j.video_id AND k.kind='inspect' AND k.state='verified' AND k.observed_ms>j.observed_ms)",now,now).count);
   return {catalog,freshCatalog,coveredVideos,gaps,counts,paused:!!this.one("SELECT paused FROM archive_queue_identity WHERE singleton=1").paused,retentionDue:this.retentionDue().length};
  });
 }
}
