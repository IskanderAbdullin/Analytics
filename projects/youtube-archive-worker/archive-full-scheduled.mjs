// Private server-only composition. Production initially runs maintenance
// and exact local/remote recovery only. It must not invent project coverage
// or a fresh quota observation. Trusted source dispatch requires both.
import {assembleFullArchiveRuntime} from "./archive-full-runtime.mjs";
import {ArchiveFullScheduler} from "./archive-full-scheduler.mjs";
import {openScheduledOwnerGrant} from "./archive-scheduled-grant.mjs";
import {verifiedArchivePublication} from "./archive-policy-publication.mjs";
import {isFullArchivePolicy} from "./archive-full-notice.mjs";
import {verifyArchiveConsent} from "./archive-consent.mjs";
import {prepareArchiveEnv,createFullArchiveGitHubTransport,HEART,CRON,maintainCloud,callFullScheduledTick} from "./cloud-archive.mjs";
const safe=e=>typeof e?.message==="string"&&/^[a-z][a-z0-9_]{0,80}$/.test(e.message)?e.message:"full_scheduled_dependency_failed";
const need=(ok,code)=>{if(!ok)throw Error(code)};

export async function assembleFullArchiveScheduled({quota,env,transport,checkCoverage=null,observeQuota=null,legacyHealthy=async()=>false,openGrant=openScheduledOwnerGrant,fetcher=fetch,clock=Date.now}){
 need(quota?.ctx?.storage&&quota.env?.YOUTUBE_QUOTA_PROJECT_ID===env?.YOUTUBE_QUOTA_PROJECT_ID&&typeof legacyHealthy==="function"&&typeof openGrant==="function"&&(checkCoverage===null||typeof checkCoverage==="function")&&(observeQuota===null||typeof observeQuota==="function"),"full_scheduled_dependencies_invalid");
 let scheduler,maintained=false,ownerGrant=null;
 const configured=async()=>{
  if(env.ARCHIVE_FULL_DISPATCH_ENABLED!=="true"||env.QUOTA_DISPATCH_ENABLED!=="false"||!checkCoverage||!observeQuota)return false;
  if(!isFullArchivePolicy((await verifiedArchivePublication(env))?.policy))return false;
  // The all-client attestation must be independent of the dispatch flag
  // and the quota counters. Its concrete production provider is not wired
  // until the exact Google project inventory has been verified.
  return await checkCoverage({projectId:env.YOUTUBE_QUOTA_PROJECT_ID,ownerChannel:env.YOUTUBE_OWNER_CHANNEL_ID})===true;
 };
 const enabled=async()=>{
  try{return maintained&&scheduler?.ownsTick()===true&&ownerGrant!==null&&await legacyHealthy()===true&&await configured()&&await verifyArchiveConsent(env,ownerGrant.channel,ownerGrant.grantId,clock)===true}
  catch{return false}
 };
 const admitRefresh=async()=>{
  if(!await enabled())return false;
  const lease=quota.status().activeLease;
  if(lease?.status!=="started"||lease.clientId!=="youtube-archive-owner"||Date.parse(lease.expiresUtc)<=clock())return false;
  const op=quota.fullOperationState(lease.operationId),journal=op?.sourceJournal;
  return op?.projectId===env.YOUTUBE_QUOTA_PROJECT_ID&&["catalog_page","one_track"].includes(op.plan?.kind)&&Array.isArray(journal)&&journal.length===1&&journal[0].ordinal===1&&journal[0].kind==="channels"&&journal[0].completedUtc===null;
 };
 // Loading a scheduled grant does not refresh it or contact YouTube.
 // Failure must not disable maintenance of already stored copies.
 try{if(await configured())ownerGrant=await openGrant({env,clock,admitRefresh})}catch{}
 const runtime=assembleFullArchiveRuntime({quota,env,transport,ownerGrant,checkLifecycle:enabled,fetcher,clock});
 scheduler=new ArchiveFullScheduler({runtime,quota,clock,enabled,maintenance:async()=>{
  const result=await runtime.maintainRetention();
  runtime.pruneExpiredMetadata();
  maintained=result.healthy===true;return result;
 },observeQuota:async()=>{
  if(await enabled()&&observeQuota)await observeQuota(quota);
 }});
 return {tick:()=>scheduler.tick(),status:()=>scheduler.status(),runtime};
}

// Existing namespace and storage are reused; a feature flag or an already
// present full queue can request maintenance. No new namespace or migration
// is allowed to overwrite the historical shared quota ledger.
export async function runProductionFullArchiveTick(quota,env,{clock=Date.now,fetcher=fetch}={}){
 const existing=quota.ctx.storage.sql.exec("SELECT name FROM sqlite_master WHERE type='table' AND name='archive_queue_jobs'").toArray().length===1;
 if(!existing&&env.ARCHIVE_FULL_MAINTENANCE_ENABLED!=="true"&&!isFullArchivePolicy((await verifiedArchivePublication(env))?.policy))return {state:"idle",reason:"full_runtime_not_initialized"};
 const prepared=await prepareArchiveEnv(env),transport=createFullArchiveGitHubTransport(prepared,fetcher);
 const service=await assembleFullArchiveScheduled({quota,env,transport,clock,fetcher,legacyHealthy:async()=>{
  const t=Number(await env.OAUTH_KV.get(HEART)),now=clock();return Number.isFinite(t)&&t<=now&&t>now-20*60000;
 }});
 // No trusted automatic quota/coverage adapter is connected yet. Even an
 // accidental true dispatch binding cannot open a grant or start a source.
 return await service.tick();
}
export async function runArchiveScheduled(controller,env,{legacy=maintainCloud,full=callFullScheduledTick}={}){
 if(controller?.cron!==CRON)return {state:"idle",reason:"unrecognized_archive_schedule"};
 let legacyResult,fullResult,legacyError,fullError;
 try{legacyResult=await legacy(controller,await prepareArchiveEnv(env))}catch(e){legacyError=safe(e)}
 // Do not strand full retention/recovery if legacy cleanup fails. This
 // private route accepts no job/credential/quota inputs.
 if(env.QUOTA_COORDINATOR){
  try{fullResult=await full(env)}catch(e){fullError=safe(e)}
 }
 if(legacyError||fullError)throw Error(legacyError?"legacy_maintenance_failed":"full_maintenance_failed");
 return {state:"checked",full:fullResult??null};
}
