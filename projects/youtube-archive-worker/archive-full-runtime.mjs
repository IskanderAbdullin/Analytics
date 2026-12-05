// Internal composition root for the full archive. No RPC/HTTP route, cron,
// activation, access expansion or grant persistence is introduced here.
// The production caller must supply its own authorized server-side grant and
// lifecycle gate; never construct these from caller arguments.
import {ArchiveQueue} from "./archive-queue.mjs";
import {ArchiveCombinedCycle} from "./archive-combined-cycle.mjs";
import {ArchiveCatalogCycle} from "./archive-catalog-cycle.mjs";
import {ArchiveFullRetention} from "./archive-full-retention.mjs";
import {createCatalogPageSource} from "./archive-catalog-page-source.mjs";
import {createCombinedYouTubeSource} from "./archive-combined-youtube-source.mjs";
import {createArchiveStoreVerified,createVerifiedCopyReconciler} from "./archive-full-github-destination.mjs";
import {prepareArchiveEnv,createFullArchiveGitHubTransport} from "./cloud-archive.mjs";
import {verifiedArchivePublication} from "./archive-policy-publication.mjs";
import {isFullArchivePolicy} from "./archive-full-notice.mjs";
import {verifyArchiveConsent,bindArchivePilot,archivePilotConsentState} from "./archive-consent.mjs";
const need=(ok,code)=>{if(!ok)throw Error(code)};
const channelShape=/^UC[A-Za-z0-9_-]{22}$/;
const grantShape=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const valid=(re,x)=>typeof x==="string"&&re.test(x);

// A testable composition over trusted transport. This entry point is private
// to the server implementation; production always uses the pinned factory.
export function assembleFullArchiveRuntime({quota,env,ownerGrant,transport,checkLifecycle,fetcher=fetch,clock=Date.now}){
 const ownerChannel=env?.YOUTUBE_OWNER_CHANNEL_ID,projectId=env?.YOUTUBE_QUOTA_PROJECT_ID;
 need(quota?.ctx?.storage&&projectId===quota.env?.YOUTUBE_QUOTA_PROJECT_ID&&valid(channelShape,ownerChannel)&&(ownerGrant===null||ownerGrant?.channel===ownerChannel&&valid(grantShape,ownerGrant.grantId)&&typeof ownerGrant.getGoogleBearer==="function")&&typeof transport?.check==="function"&&typeof checkLifecycle==="function","full_runtime_dependencies_invalid");
 const grantId=ownerGrant?.grantId??null,queue=new ArchiveQueue(quota.ctx.storage,ownerChannel,clock);
 let grantDigest=null;
 const check=async(job,phase)=>{
  need(env.ARCHIVE_FULL_DISPATCH_ENABLED==="true","full_runtime_dispatch_disabled");
  need(ownerGrant!==null,"full_runtime_google_grant_unavailable");
  const publication=await verifiedArchivePublication(env);
  need(isFullArchivePolicy(publication?.policy),"full_runtime_notice_required");
  need(await verifyArchiveConsent(env,ownerChannel,grantId,clock)===true,"full_runtime_consent_required");
  // Lifecycle caller must verify maintenance/retention, scheduled owner
  // authorization and complete client coverage. A flag alone is insufficient.
  need(await checkLifecycle({ownerChannel,projectId,job,phase})===true,"full_runtime_lifecycle_blocked");
  if(job){
   const j=queue.job(job.operationId),now=queue.now();
   need(j?.state==="claimed"&&j.claim_until_ms>now&&j.expires_ms>now&&!queue.one("SELECT paused FROM archive_queue_identity WHERE singleton=1").paused,"full_runtime_claim_inactive");
  }
  return true;
 };
 const admit=async({job,phase})=>{
  await check(job,phase);
  // Fail before reservation/YouTube access if the private destination is not
  // currently verified. Each subsequent destination mutation also rechecks.
  if(phase==="plan"||phase==="catalog_plan"){await transport.check();await check(job,phase)}
  return true;
 };
 const getGoogleBearer=async()=>{
  // Called only from the journal-opened first source step. The existing
  // trusted OAuth callback refreshes Google and records actual validity.
  need(ownerGrant!==null,"full_runtime_google_grant_unavailable");
  const bearer=await ownerGrant.getGoogleBearer({requireFresh:true});
  need(typeof bearer==="string"&&/^Bearer [A-Za-z0-9._~+\/=-]{10,4096}$/i.test(bearer),"full_runtime_google_grant_unavailable");
  need(await verifyArchiveConsent(env,ownerChannel,grantId,clock)===true,"full_runtime_consent_required");
  return bearer;
 };
 const authorize=async({job,phase})=>{
  await check(job,"destination_"+phase);
  // Reuse the existing server-side grant binding and retention check.
  // A legacy-policy acceptance cannot pass the exact full-policy check.
  if(!grantDigest)grantDigest=await bindArchivePilot(env,ownerChannel,grantId);
  need(await archivePilotConsentState(env,ownerChannel,grantDigest,clock)==="accepted","full_runtime_google_validity_required");
  queue.bindFullCopy(job.operationId,grantDigest);
  return grantDigest;
 };
 const acquire=createCombinedYouTubeSource({ownerChannel,getGoogleBearer,fetcher});
 const storeVerified=createArchiveStoreVerified({transport,authorize,clock,recordExpected:(job,body)=>queue.recordExpectedFullCopy(job,body),recordIntent:(job,body)=>queue.recordFullTransferIntent(job,body),recordRelease:(op,rid)=>queue.recordFullTransferRelease(op,rid)});
 const reconcileVerified=createVerifiedCopyReconciler({transport,queue,checkConsent:digest=>archivePilotConsentState(env,ownerChannel,digest,clock),clock});
 const cycle=new ArchiveCombinedCycle({queue,quota,projectId,admit,acquire,storeVerified,reconcileVerified});
 const catalog=new ArchiveCatalogCycle({queue,quota,projectId,admit,readPage:createCatalogPageSource({ownerChannel,getGoogleBearer,fetcher})});
 const retention=new ArchiveFullRetention({queue,quota,transport,checkConsent:digest=>archivePilotConsentState(env,ownerChannel,digest,clock)});
 return {queue,runOnce:()=>cycle.runOnce(),status:()=>queue.status(),startCatalog:()=>catalog.start(),runCatalogPage:()=>catalog.runOnce(),catalogStatus:()=>catalog.status(),maintainRetention:()=>retention.maintain(),pruneExpiredMetadata:()=>({queue:queue.pruneExpiredMetadata(),catalog:catalog.pruneExpiredMetadata()})};
}
export async function createFullArchiveRuntime({quota,env,ownerGrant,checkLifecycle,fetcher=fetch,clock=Date.now}){
 const prepared=await prepareArchiveEnv(env);
 const transport=createFullArchiveGitHubTransport(prepared,fetcher);
 return assembleFullArchiveRuntime({quota,env,ownerGrant,transport,checkLifecycle,fetcher,clock});
}
