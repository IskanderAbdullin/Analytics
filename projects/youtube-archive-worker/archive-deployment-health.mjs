// Shared code version and bounded propagation check. No secrets or source data.
export const ARCHIVE_WORKER_VERSION="0.2.19";
export function matchesArchiveHealth(h,config){
 return h?.ok===true&&h.service==="youtube-archive"&&h.version===ARCHIVE_WORKER_VERSION&&
  h.cloudArchivePilot===true&&h.googleOAuthConfigured===true&&h.oauthDiagnostics==="private-stage-v1"&&
  h.manualRedirectSupported===true&&h.captionCensusMaxIds===50&&h.uploadsCaptionCensus===true&&
  h.quotaDispatchEnabled===config.dispatchEnabled&&h.quotaCoordinatorConfigured===config.quotaConfigured&&
  h.quotaProjectConfigured===config.projectIdConfigured&&h.archiveConsentConfigured===config.consentConfigured&&
  h.archivePolicyConfigured===config.policyConfigured&&h.archivePolicyPublished===config.policyConfigured&&
  h.fullPolicyPublished===(config.fullPrepared===true)&&h.fullConsentAvailable===(config.fullPrepared===true)&&h.fullMaintenanceEnabled===(config.fullPrepared===true)&&h.fullDispatchEnabled===false&&(config.fullPrepared!==true||h.fullKeyReady===true);
}
export async function waitForArchiveHealth(base,config,{fetcher=fetch,sleep=ms=>new Promise(r=>setTimeout(r,ms)),attempts=12,intervalMs=3000}={}){
 // Use the same matching response; do not perform an unchecked second read.
 for(let i=0;i<attempts;i++){
  try{
   const response=await fetcher(base+"/healthz",{redirect:"error",cache:"no-store",headers:{"Cache-Control":"no-cache"},signal:AbortSignal.timeout(5000)});
   if(response.status===200){const h=await response.json();if(matchesArchiveHealth(h,config))return h}
  }catch{}
  if(i+1<attempts)await sleep(intervalMs);
 }
 throw Error("New Worker health and expected configuration not verified within propagation window");
}


// A new full-policy publication is not allowed on the first code upload.
// First install the backward-compatible code and prove the existing private
// Worker has a valid separate secret and both already-bound stores.
export function fullPublicationPreflight(h,config){
 if(config?.fullPrepared!==true||config.fullPublicationChanged!==true)return true;
 return h?.ok===true&&h.service==="youtube-archive"&&h.version===ARCHIVE_WORKER_VERSION&&h.googleOAuthConfigured===true&&h.cloudArchiveConfigured===true&&h.archivePolicyPublished===true&&h.archiveConsentConfigured===true&&h.quotaCoordinatorConfigured===true&&h.quotaProjectConfigured===true&&h.quotaDispatchEnabled===false&&h.fullDispatchEnabled===false&&h.fullPolicyPublished===false&&h.fullKeyReady===true&&h.fullConsentAvailable===false;
}
