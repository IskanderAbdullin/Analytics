// Durable, one-page-at-a-time owner catalogue scan. No public routes or
// schedule. Uses the same authoritative project quota and SQLite as downloads.
import {fullOutcomeAllowed} from "./archive-full-quota-plan.mjs";
import {QUEUE_SOURCE_TTL_MS,QUEUE_LEASE_MS} from "./archive-queue.mjs";
const need=(ok,code)=>{if(!ok)throw Error(code)};
const hash=async x=>Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(JSON.stringify(x)))),v=>v.toString(16).padStart(2,"0")).join("");
const cursor=x=>x===null||typeof x==="string"&&x.length>0&&x.length<=2048;
const video=x=>typeof x==="string"&&/^[A-Za-z0-9_-]{11}$/.test(x);
const exact=(x,keys)=>x&&typeof x==="object"&&!Array.isArray(x)&&Object.keys(x).sort().join(",")===keys.slice().sort().join(",");
const safe=e=>typeof e?.message==="string"&&/^[a-z][a-z0-9_]{0,80}$/.test(e.message)?e.message:"catalog_cycle_failed";
export class ArchiveCatalogCycle{
 constructor({queue,quota,projectId,admit,readPage}){
  need(queue?.storage&&queue.storage===quota?.ctx?.storage&&projectId===quota.env?.YOUTUBE_QUOTA_PROJECT_ID&&typeof admit==="function"&&typeof readPage==="function","catalog_cycle_dependencies_invalid");
  this.queue=queue;this.quota=quota;this.projectId=projectId;this.admit=admit;this.readPage=readPage;this.running=false;
  queue.tx(()=>{
   queue.sql.exec(`
    CREATE TABLE IF NOT EXISTS archive_catalog_scan (singleton INTEGER PRIMARY KEY CHECK(singleton=1),owner_channel TEXT NOT NULL,scan_id TEXT,state TEXT NOT NULL CHECK(state IN('idle','running','complete')),cursor TEXT,pages INTEGER NOT NULL DEFAULT 0);
    CREATE TABLE IF NOT EXISTS archive_catalog_pages (operation_id TEXT PRIMARY KEY,scan_id TEXT NOT NULL,cursor TEXT NOT NULL,state TEXT NOT NULL CHECK(state IN('queued','claimed','unknown','staged','verified','closed_unused')),claim_until_ms INTEGER,evidence_sha256 TEXT,receipt_sha256 TEXT,payload TEXT);
    CREATE TABLE IF NOT EXISTS archive_catalog_seen (scan_id TEXT NOT NULL,video_id TEXT NOT NULL,reason TEXT NOT NULL,observed_ms INTEGER NOT NULL,expires_ms INTEGER NOT NULL,PRIMARY KEY(scan_id,video_id));
   `);
   const old=this.scan();if(old)need(old.owner_channel===queue.owner,"catalog_owner_mismatch");
   else queue.sql.exec("INSERT INTO archive_catalog_scan(singleton,owner_channel,state,pages) VALUES(1,?,'idle',0)",queue.owner);
  });
 }
 scan(){return this.queue.one("SELECT * FROM archive_catalog_scan WHERE singleton=1")}
 pending(){return this.queue.one("SELECT * FROM archive_catalog_pages WHERE state IN('queued','claimed','unknown','staged') LIMIT 1")}
 pruneExpiredMetadata({limit=200}={}){
  need(Number.isSafeInteger(limit)&&limit>=1&&limit<=1000,"catalog_metadata_prune_limit_invalid");
  return this.queue.tx(()=>{
   const s=this.scan(),now=this.queue.now();
   const seen=this.queue.rows("SELECT scan_id,video_id FROM archive_catalog_seen WHERE expires_ms<=? ORDER BY expires_ms,scan_id,video_id LIMIT ?",now,limit);
   for(const v of seen)this.queue.sql.exec("DELETE FROM archive_catalog_seen WHERE scan_id=? AND video_id=? AND expires_ms<=?",v.scan_id,v.video_id,now);
   // Completed or superseded scans no longer need their raw page cursors.
   // Current running scan retains its replay/cycle detection and pending
   // receipts. The authoritative quota journal and receipt hashes stay.
   const pages=this.queue.rows("SELECT operation_id FROM archive_catalog_pages WHERE state IN('verified','closed_unused') AND payload IS NULL AND (scan_id<>? OR ?='complete') ORDER BY operation_id LIMIT ?",s.scan_id??"",s.state,limit);
   for(const p of pages)this.queue.sql.exec("DELETE FROM archive_catalog_pages WHERE operation_id=?",p.operation_id);
   return {seen:seen.length,pages:pages.length};
  });
 }
 status(){
  const s=this.scan(),now=this.queue.now();
  const seen=this.queue.rows("SELECT reason,COUNT(*) AS count FROM archive_catalog_seen WHERE scan_id=? AND expires_ms>? GROUP BY reason",s.scan_id,now);
  const count=k=>Number(seen.find(x=>x.reason===k)?.count??0);
  return {state:s.state,pages:s.pages,distinctVideos:seen.reduce((n,r)=>n+Number(r.count),0),metadataReady:count("ready"),unresolved:count("metadata_unavailable")+count("duration_pending"),pending:this.pending()?.state??null};
 }
 async start(){
  await this.gate(null,"catalog_start");
  return this.queue.tx(()=>{
   const s=this.scan();need(!this.pending(),"catalog_pending_page");
   if(s.state==="running")return false;
   this.queue.sql.exec("UPDATE archive_catalog_scan SET scan_id=?,state='running',cursor='null',pages=0 WHERE singleton=1",crypto.randomUUID());
   return true;
  });
 }
 async gate(p,phase){
  need(await this.admit({job:null,phase})===true&&!this.queue.one("SELECT paused FROM archive_queue_identity WHERE singleton=1").paused,"catalog_admission_required");
  if(p){const row=this.pending(),s=this.scan();need(row?.operation_id===p.operation_id&&row.state==="claimed"&&row.claim_until_ms>this.queue.now()&&s.scan_id===p.scan_id&&s.cursor===p.cursor,"catalog_claim_inactive")}
 }
 binding(p){return hash(["archive-catalog-v1",this.queue.owner,this.projectId,p.scan_id,p.operation_id,p.cursor])}
 claim(){
  return this.queue.tx(()=>{
   const s=this.scan();if(s.state!=="running")return null;
   let p=this.pending();
   if(p){need(p.state==="queued"&&p.scan_id===s.scan_id&&p.cursor===s.cursor,"catalog_pending_page")}
   else{
    const op="archive-q-"+crypto.randomUUID();
    this.queue.sql.exec("INSERT INTO archive_catalog_pages(operation_id,scan_id,cursor,state) VALUES(?,?,?,'queued')",op,s.scan_id,s.cursor);p=this.pending();
   }
   this.queue.sql.exec("UPDATE archive_catalog_pages SET state='claimed',claim_until_ms=? WHERE operation_id=?",this.queue.now()+QUEUE_LEASE_MS,p.operation_id);
   return this.pending();
  });
 }
 normalize(p,r,{historical=false}={}){
  need(exact(r,["outcome","observedUtc","sourceExpiresUtc","cursor","nextCursor","playlistRows","videos","unresolved"])&&r.outcome==="catalog_page_verified"&&cursor(r.cursor)&&JSON.stringify(r.cursor)===p.cursor&&cursor(r.nextCursor)&&(!r.nextCursor||r.nextCursor!==r.cursor)&&Array.isArray(r.videos)&&Array.isArray(r.unresolved)&&Number.isSafeInteger(r.playlistRows)&&r.playlistRows>=r.videos.length+r.unresolved.length&&r.playlistRows<=50,"catalog_receipt_invalid");
  const e=this.queue.evidence(r.observedUtc,r.sourceExpiresUtc,this.queue.now(),{historical});
  const journal=this.quota.sourceJournal(p.operation_id);
  need(fullOutcomeAllowed({kind:"catalog_page"},r.outcome,journal)&&journal.at(-1).completedUtc===r.observedUtc&&e.expires-e.observed<=QUEUE_SOURCE_TTL_MS&&journal.at(-1).kind===(r.playlistRows?"videos":"playlist_items"),"catalog_journal_mismatch");
  const seen=new Set();
  for(const v of r.videos){need(exact(v,["videoId","channelId","privacyStatus","durationSeconds"])&&video(v.videoId)&&v.channelId===this.queue.owner&&["public","private","unlisted"].includes(v.privacyStatus)&&Number.isSafeInteger(v.durationSeconds)&&v.durationSeconds>0&&!seen.has(v.videoId),"catalog_receipt_video_invalid");seen.add(v.videoId)}
  for(const v of r.unresolved){need(exact(v,["videoId","reason"])&&video(v.videoId)&&["metadata_unavailable","duration_pending"].includes(v.reason)&&!seen.has(v.videoId),"catalog_receipt_video_invalid");seen.add(v.videoId)}
  need(r.nextCursor===null||!this.queue.one("SELECT operation_id FROM archive_catalog_pages WHERE scan_id=? AND cursor=? AND state='verified' LIMIT 1",p.scan_id,JSON.stringify(r.nextCursor)),"catalog_cursor_cycle");
  return r;
 }
 async settle(p){
  const r=this.normalize(p,JSON.parse(p.payload),{historical:true}),binding=await this.binding(p),receipt=await hash(r);
  need(p.state==="staged"&&binding===p.evidence_sha256&&receipt===p.receipt_sha256,"catalog_saved_receipt_mismatch");
  const before=this.scan();need(before.state==="running"&&before.scan_id===p.scan_id&&before.cursor===p.cursor,"catalog_cursor_changed");
  this.quota.settleFull({operationId:p.operation_id,projectId:this.projectId,evidenceSha256:binding,outcome:r.outcome,receiptSha256:receipt});
  if(Date.parse(r.sourceExpiresUtc)<=this.queue.now()){
   // The verified read remains charged, but expired page metadata/cursors
   // cannot advance a new scan or generate jobs. The old ledger retains
   // the exact receipt digest; restart the catalogue only under fresh admission.
   return this.queue.tx(()=>{
    const s=this.scan(),current=this.pending();
    need(s.state==="running"&&s.scan_id===p.scan_id&&s.cursor===p.cursor&&current?.operation_id===p.operation_id&&current.state==="staged"&&current.payload===p.payload&&current.receipt_sha256===p.receipt_sha256,"catalog_cursor_changed");
    this.queue.sql.exec("DELETE FROM archive_catalog_pages WHERE operation_id=?",p.operation_id);
    this.queue.sql.exec("DELETE FROM archive_catalog_pages WHERE scan_id=? AND state IN('verified','closed_unused') AND payload IS NULL",p.scan_id);
    this.queue.sql.exec("DELETE FROM archive_catalog_seen WHERE scan_id=? AND expires_ms<=?",p.scan_id,this.queue.now());
    this.queue.sql.exec("UPDATE archive_catalog_scan SET state='idle',scan_id=NULL,cursor=NULL,pages=0 WHERE singleton=1");
    return {state:"deferred",reason:"catalog_expired_receipt_discarded",scanComplete:false,historicalExpired:true};
   });
  }
  // Queue ingestion is idempotent for the exact source timestamp. A restart
  // after ingestion but before cursor commit reuses the same staged receipt.
  if(r.videos.length)this.queue.observeCatalog({observedUtc:r.observedUtc,sourceExpiresUtc:r.sourceExpiresUtc,videos:r.videos});
  return this.queue.tx(()=>{
   const s=this.scan();need(s.state==="running"&&s.scan_id===p.scan_id&&s.cursor===p.cursor,"catalog_cursor_changed");
   const observed=Date.parse(r.observedUtc),expires=Date.parse(r.sourceExpiresUtc);
   for(const v of [...r.videos.map(v=>({videoId:v.videoId,reason:"ready"})),...r.unresolved])
    this.queue.sql.exec("INSERT INTO archive_catalog_seen(scan_id,video_id,reason,observed_ms,expires_ms) VALUES(?,?,?,?,?) ON CONFLICT(scan_id,video_id) DO UPDATE SET reason=excluded.reason,observed_ms=excluded.observed_ms,expires_ms=excluded.expires_ms WHERE excluded.observed_ms>=archive_catalog_seen.observed_ms",p.scan_id,v.videoId,v.reason,observed,expires);
   this.queue.sql.exec("UPDATE archive_catalog_pages SET state='verified',claim_until_ms=NULL,payload=NULL WHERE operation_id=?",p.operation_id);
   this.queue.sql.exec("UPDATE archive_catalog_scan SET state=?,cursor=?,pages=pages+1 WHERE singleton=1",r.nextCursor===null?"complete":"running",JSON.stringify(r.nextCursor));
   return {state:"verified",scanComplete:r.nextCursor===null,metadataReady:r.videos.length,unresolved:r.unresolved.length};
  });
 }
 async recover(p){
  if(p.state==="staged")return this.settle(p);
  if(p.state==="claimed"&&p.claim_until_ms>this.queue.now())return {state:"blocked",reason:"catalog_claim_in_progress"};
  const row=this.quota.fullOperationState(p.operation_id);
  if(!row){this.queue.tx(()=>this.queue.sql.exec("UPDATE archive_catalog_pages SET state='queued',claim_until_ms=NULL WHERE operation_id=?",p.operation_id));return {state:"deferred",reason:"catalog_unreserved_recovered"}}
  need(row.plan.kind==="catalog_page"&&row.plan.evidenceSha256===await this.binding(p)&&row.projectId===this.projectId,"catalog_quota_binding_mismatch");
  if((row.status==="reserved"||row.status==="closed_unused")&&row.sourceJournal.length===0){
   if(row.status==="reserved")this.quota.transition({operationId:p.operation_id,proof:"source_not_started"},"closed_unused");
   this.queue.tx(()=>this.queue.sql.exec("UPDATE archive_catalog_pages SET state='closed_unused',claim_until_ms=NULL WHERE operation_id=?",p.operation_id));return {state:"deferred",reason:"catalog_unused_closed"};
  }
  if(row.status==="started")this.quota.transition({operationId:p.operation_id},"unknown");
  this.queue.tx(()=>this.queue.sql.exec("UPDATE archive_catalog_pages SET state='unknown',claim_until_ms=NULL WHERE operation_id=?",p.operation_id));
  return {state:"blocked",reason:"catalog_unknown_requires_evidence"};
 }
 async runOnce(){
  if(this.running)return {state:"blocked",reason:"catalog_cycle_in_progress"};
  this.running=true;let p;
  try{
   const prior=this.pending();if(prior&&prior.state!=="queued")return await this.recover(prior);
   if(this.scan().state!=="running")return {state:"idle",reason:"catalog_scan_not_running"};
   await this.gate(null,"catalog_plan");p=this.claim();if(!p)return {state:"idle",reason:"catalog_scan_not_running"};
   const evidence=await this.binding(p);
   await this.gate(p,"catalog_reserve");
   need(this.quota.reserveFull({operationId:p.operation_id,projectId:this.projectId,kind:"catalog_page",evidenceSha256:evidence}).status==="reserved","catalog_operation_replayed");
   await this.gate(p,"catalog_start_source");
   need(this.quota.transition({operationId:p.operation_id,projectId:this.projectId},"started").newlyStarted,"catalog_operation_replayed");
   let ordinal=0;
   const step=async(kind,read)=>{
    await this.gate(p,"catalog_source");
    const req={operationId:p.operation_id,projectId:this.projectId,ordinal:++ordinal,kind};
    this.quota.sourceStep(req);const response=await read();need(exact(response,["httpStatus","value"])&&response.httpStatus===200,"catalog_source_read_failed");
    const complete=this.quota.sourceStep({...req,httpStatus:200},true);return {value:response.value,completedUtc:complete.completedUtc};
   };
   const result=this.normalize(p,await this.readPage(JSON.parse(p.cursor),step)),receipt=await hash(result);
   this.queue.tx(()=>this.queue.sql.exec("UPDATE archive_catalog_pages SET state='staged',evidence_sha256=?,receipt_sha256=?,payload=? WHERE operation_id=?",evidence,receipt,JSON.stringify(result),p.operation_id));
   return await this.settle(this.pending());
  }catch(e){
   if(p){try{const current=this.pending();if(current?.operation_id===p.operation_id&&current.state!=="staged"){
     this.queue.tx(()=>this.queue.sql.exec("UPDATE archive_catalog_pages SET state='unknown',claim_until_ms=NULL WHERE operation_id=?",p.operation_id));
     await this.recover(this.pending());
   }}catch{}}
   return {state:"blocked",reason:safe(e)};
  }finally{this.running=false}
 }
}
