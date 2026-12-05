import {runArchiveScheduled} from "./archive-full-scheduled.mjs";
import {OAuthProvider,OAuthError,authorizationErrorRedirect} from "@cloudflare/workers-oauth-provider";
import core from "./worker.mjs";
import {ARCHIVE_WORKER_VERSION} from "./archive-deployment-health.mjs";
import {ready as cloudReady,maintainCloud,prepareArchiveEnv,coordinatedOwnerStatus} from "./cloud-archive.mjs";
import {ORIGIN,CALLBACK,READ,configured,permitted,escape,googleAuthorize,googleToken,ownerStatus,refresh,revokeGoogleToken} from "./oauth-logic.mjs";
import {newDiagnostic,mark,safeStage} from "./oauth-diagnostics.mjs";
import {archivePolicyForForm,archivePolicyFromForm,recordArchiveAcceptance,configuredArchivePolicy,revokeArchiveConsent,recordArchiveGoogleValidity,beginArchiveProjectRevocation,finishArchiveProjectRevocation} from "./archive-consent.mjs";
import {ARCHIVE_NOTICE_PATH,archiveNoticeResponse,verifiedArchivePublication} from "./archive-policy-publication.mjs";
import {isFullArchivePolicy} from "./archive-full-notice.mjs";
import {SCHEDULED_CONSENT_PATH,scheduledConsentAvailable,scheduledGrantKeyReady,prepareScheduledConsent,completeScheduledConsent,stopScheduledConsent} from "./archive-scheduled-grant.mjs";
import {scheduledConsentPage} from "./archive-full-consent-page.mjs";
export {ArchiveConsent} from "./archive-consent-do.mjs";
export {QuotaCoordinator} from "./quota-coordinator-do.mjs";
const reply=(body,status=200)=>new Response(JSON.stringify(body),{status,headers:{"content-type":"application/json","cache-control":"no-store","x-content-type-options":"nosniff"}});
const redirect=(headers,location)=>{headers.set("Location",location);return new Response(null,{status:302,headers})};
const errorPage=(text,status=400)=>new Response(text,{status,headers:{"content-type":"text/plain; charset=utf-8","cache-control":"no-store","x-frame-options":"DENY"}});
function denied(request,headers){return redirect(headers,authorizationErrorRedirect(request,"access_denied"))}
const defaultHandler={async fetch(req,env){
 const url=new URL(req.url);
 if(url.pathname===ARCHIVE_NOTICE_PATH)return archiveNoticeResponse(req,env);
 if(url.pathname===SCHEDULED_CONSENT_PATH)return scheduledConsentPage(req,env);
 if(url.pathname==="/healthz"&&req.method==="GET"){
  let manualRedirectSupported=false,legacyErrorRedirectSupported=false;
  try{manualRedirectSupported=new Request("https://oauth2.googleapis.com/token",{method:"POST",redirect:"manual",body:"grant_type=diagnostic"}).redirect==="manual"}catch{}
  try{legacyErrorRedirectSupported=new Request("https://oauth2.googleapis.com/token",{method:"POST",redirect:"error",body:"grant_type=diagnostic"}).redirect==="error"}catch{}
  const published=await verifiedArchivePublication(env);
  return reply({ok:manualRedirectSupported,service:"youtube-archive",version:ARCHIVE_WORKER_VERSION,cloudArchiveConfigured:cloudReady(env),cloudArchivePilot:true,archiveConsentConfigured:!!env.ARCHIVE_CONSENT,archivePolicyConfigured:!!configuredArchivePolicy(env),archivePolicyPublished:!!published,fullPolicyPublished:isFullArchivePolicy(published?.policy),fullKeyReady:await scheduledGrantKeyReady(env),fullConsentAvailable:!!env.ARCHIVE_CONSENT&&await scheduledConsentAvailable(env),fullMaintenanceEnabled:env.ARCHIVE_FULL_MAINTENANCE_ENABLED==="true",fullDispatchEnabled:env.ARCHIVE_FULL_DISPATCH_ENABLED==="true",quotaCoordinatorConfigured:!!env.QUOTA_COORDINATOR,quotaDispatchEnabled:env.QUOTA_DISPATCH_ENABLED==="true",quotaProjectConfigured:typeof env.YOUTUBE_QUOTA_PROJECT_ID==="string"&&/^[a-z][a-z0-9-]{4,28}[a-z0-9]$/.test(env.YOUTUBE_QUOTA_PROJECT_ID),captionCensusMaxIds:50,uploadsCaptionCensus:true,googleOAuthConfigured:configured(env),oauthDiagnostics:"private-stage-v1",manualRedirectSupported,legacyErrorRedirectSupported},manualRedirectSupported?200:503);
 }
 if(url.pathname==="/authorize"||url.pathname==="/callback"){
  if(!configured(env))return errorPage("Google OAuth is not configured. Configure the owner channel and Google OAuth client in the Worker settings.",503);
  const helper=env.OAUTH_PROVIDER;
  try{
   if(url.pathname==="/authorize"&&req.method==="GET"){
    const request=await helper.parseAuthRequest(req);
    if(!permitted(request))return errorPage("Only the verified ChatGPT OAuth client is allowed.",403);
    const consent=await helper.beginConsent(request);
    const publication=await verifiedArchivePublication(env),full=isFullArchivePolicy(publication?.policy);
    const archivePolicy=publication&&!full?archivePolicyForForm(env):null;
    const archiveOptIn=full?'<p>Полные условия автономного архива принимаются отдельно через уже авторизованное подключение ChatGPT. Этот вход сам по себе не разрешает фоновое скачивание. <a href="'+escape(publication.policy.url)+'">Прочитать условия</a>.</p>':archivePolicy?'<fieldset><legend>Отдельное согласие на облачный архив</legend><p><a rel="noopener noreferrer" href="'+escape(archivePolicy.url)+'">Уведомление об обработке данных</a> (версия '+escape(archivePolicy.version)+').</p><label><input type="checkbox" name="archive_opt_in" value="accept"> Я прочитал уведомление и разрешаю описанную передачу выбранных субтитров из YouTube через Cloudflare в приватный архив GitHub.</label><input type="hidden" name="archive_policy_version" value="'+escape(archivePolicy.version)+'"><input type="hidden" name="archive_policy_sha256" value="'+escape(archivePolicy.sha256)+'"></fieldset>':'';
    consent.headers.set("content-type","text/html; charset=utf-8");
    return new Response('<!doctype html><html lang="ru"><meta charset="utf-8"><title>Архив стримов</title><h1>Подключить ChatGPT к архиву YouTube?</h1><p>Клиент и адрес возврата: chatgpt.com. Только чтение списка твоих видео и существующих субтитров. Google попросит разрешение youtube.force-ssl; этот сервер не изменяет видео или субтитры YouTube. При отдельном явном согласии владельца облачный архив может сохранить выбранные субтитры в его приватном GitHub и удалить эту копию по сроку либо запросу владельца; не передаёт текст в ChatGPT. Срок хранения не более 30 дней, исходный срок не продлевается при копировании. <a href="https://www.youtube.com/t/terms">Условия YouTube</a> · <a href="https://policies.google.com/privacy">Конфиденциальность Google</a> · <a href="https://docs.github.com/en/site-policy/privacy-policies/github-general-privacy-statement">Конфиденциальность GitHub</a>.</p><form method="post"><input type="hidden" name="handle" value="'+escape(consent.handle)+'">'+archiveOptIn+'<button name="decision" value="approve">Продолжить в Google</button> <button name="decision" value="deny">Отмена</button></form></html>',{headers:consent.headers});
   }
   if(url.pathname==="/authorize"&&req.method==="POST"){
    const form=await req.formData(),handle=String(form.get("handle")??"");
    if(form.get("decision")!=="approve"){const result=await helper.denyConsent(req,handle);return new Response(null,{status:302,headers:result.headers})}
    let archivePolicy;
    try{archivePolicy=archivePolicyFromForm(form,env);if(archivePolicy&&(!(await verifiedArchivePublication(env))||isFullArchivePolicy(archivePolicy)))throw Error("archive_policy_unavailable");}catch{return errorPage("Уведомление об архиве изменилось. Откройте форму заново.",409)}
    const approved=await helper.approveConsent(req,handle,{scope:[READ,"offline_access"]});
    if(!permitted(approved.request))return errorPage("Client not allowed",403);
    const verifier=crypto.randomUUID()+crypto.randomUUID();
    const upstream=await helper.beginUpstream(approved.request,{data:{verifier,archivePolicy},headers:approved.headers});
    return redirect(upstream.headers,await googleAuthorize(env,upstream.state,verifier));
   }
   if(url.pathname==="/callback"&&req.method==="GET"){
    let original;
    try{original=await helper.finishUpstream(req)}
    catch{return errorPage("Authorization could not be completed. Diagnostic: callback_state_invalid. Start again from ChatGPT.",400)}
    const {request,data,headers}=original;
    if(!permitted(request))return errorPage("Client not allowed",403);
    const diagnostic=newDiagnostic();
    await mark(env,diagnostic,"callback_validated");
    const code=url.searchParams.get("code");
    if(!code||url.searchParams.has("error")){
     await mark(env,diagnostic,"google_declined_or_missing_code");
     return denied(request,headers);
    }
    if(data.archivePolicy){const current=await verifiedArchivePublication(env);if(!current||isFullArchivePolicy(current.policy)||current.policy.version!==data.archivePolicy.version||current.policy.sha256!==data.archivePolicy.sha256||current.policy.url!==data.archivePolicy.url)return denied(request,headers);}
    let props;
    try{
     props=await googleToken(env,{grant_type:"authorization_code",code,code_verifier:data.verifier,redirect_uri:CALLBACK});
    }catch(e){await mark(env,diagnostic,safeStage(e));return denied(request,headers)}
    await mark(env,diagnostic,"google_token_ok");
    const owner=await coordinatedOwnerStatus(env,deadline=>ownerStatus(env,props.accessToken,deadline));
    await mark(env,diagnostic,owner);
    if(owner!=="owner_verified")return denied(request,headers);
    props={...props,diagnostic};
    if(data.archivePolicy){
     const archiveConsentGrantId=crypto.randomUUID();
     try{await recordArchiveAcceptance(env,props.channelId,archiveConsentGrantId,data.archivePolicy)}
     catch{return denied(request,headers)}
     props.archiveConsentGrantId=archiveConsentGrantId;
    }
    try{
     const {redirectTo}=await helper.completeAuthorization({request,userId:props.channelId,metadata:{label:"YouTube archive owner"},scope:request.scope,props});
     await mark(env,diagnostic,"mcp_grant_completed");
     return redirect(headers,redirectTo);
    }catch{
     await mark(env,diagnostic,"mcp_grant_failed");
     return errorPage("Authorization could not be completed. Diagnostic: mcp_grant_failed. Start again from ChatGPT.",400);
    }
   }
   return errorPage("Method not allowed",405);
  }catch{return errorPage("Authorization could not be completed. Start again from ChatGPT.",400)}
 }
 return errorPage("Not found",404);
}};
// Only Google's explicit invalid_grant token response is a positive
// revocation/invalidity signal; transport failures are not consent revocations.
async function revokeOnConfirmedGoogleInvalidGrant(env,props,e){
 if(e?.diagnosticStage!=="google_token_invalid_grant"||!props?.archiveConsentGrantId||props.channelId!==env.YOUTUBE_OWNER_CHANNEL_ID)return;
 try{await revokeArchiveConsent(env,props.channelId,props.archiveConsentGrantId)}catch{}
}
const apiHandler={async fetch(req,env,ctx){
 if(!configured(env)||!ctx.props||ctx.props.channelId!==env.YOUTUBE_OWNER_CHANNEL_ID)return reply({error:"access_denied"},403);
 if(!ctx.auth?.scope?.includes(READ)){await mark(env,ctx.props.diagnostic,"mcp_scope_denied");return reply({error:"access_denied"},403)}
 const props=ctx.props;
 const publication=await verifiedArchivePublication(env),fullPolicy=isFullArchivePolicy(publication?.policy);
 await mark(env,props.diagnostic,"mcp_authenticated");
 // The provider has already authenticated this MCP grant. Google OAuth is
 // needed lazily for data operations, not to record a local consent opt-out.
 const getGoogleBearer=async({requireFresh=false}={})=>{
  // Full mode uses its own single refresh authority, not a stale copy in
  // the legacy MCP grant. Local controls remain available without Google.
  if(fullPolicy)return null;
  try{
   const refreshNeeded=requireFresh||props.expiresAt<Date.now()+60000;
   const current=refreshNeeded?await refresh(env,props):props;
   if(refreshNeeded&&props.archiveConsentGrantId){
    try{await recordArchiveGoogleValidity(env,props.channelId,props.archiveConsentGrantId)}
    catch(e){if(requireFresh)throw e}
   }
   if(requireFresh&&!props.archiveConsentGrantId)return null;
   return "Bearer "+current.accessToken;
  }catch(e){await revokeOnConfirmedGoogleInvalidGrant(env,props,e);return null}
 };
 const archiveEnv={...await prepareArchiveEnv(env)};
 // Invalid/missing published bytes cannot authorize a transfer. Keep the
 // grant ID and consent store available for local revocation.
 if(!publication)archiveEnv.ARCHIVE_CONSENT_POLICY_VERSION=undefined;
 const revokeGoogleAuthorization=async()=>{
  // Full dispatch is still disabled pending the exact scheduled-grant
  // project-wide revocation path. Do not use a potentially rotated token.
  if(fullPolicy)throw Error("full_archive_project_revocation_not_ready");
  const claim=await beginArchiveProjectRevocation(env,props.channelId,props.archiveConsentGrantId??null);
  if(!claim.started)return {localBlocked:true,googleRevocation:claim.state,attempted:false};
  const state=await revokeGoogleToken(env,props);
  try{await finishArchiveProjectRevocation(env,props.channelId,claim.operation,state)}
  catch{return {localBlocked:true,googleRevocation:"unknown",attempted:true}}
  return {localBlocked:true,googleRevocation:state,attempted:true};
 };
 const fullArchiveControl=env.ARCHIVE_CONSENT?{stop:()=>stopScheduledConsent(env,ctx),...((await scheduledConsentAvailable(env))?{prepare:()=>prepareScheduledConsent(env,ctx),complete:()=>completeScheduledConsent(env,ctx)}:{})}:undefined;
 return core.fetch(req,{getGoogleBearer,revokeGoogleAuthorization,fullArchiveControl,allowedChannel:props.channelId,cloudArchiveEnv:{...archiveEnv,archiveConsentGrantId:props.archiveConsentGrantId}});
}};
const provider = new OAuthProvider({
 apiRoute:"/mcp",apiHandler,defaultHandler,authorizeEndpoint:"/authorize",tokenEndpoint:"/oauth/token",
 resourceMetadata:{resource:ORIGIN+"/mcp",authorization_servers:[ORIGIN]},
 scopesSupported:[READ,"offline_access"],requiredScopes:[READ],clientIdMetadataDocumentEnabled:true,
 accessTokenTTL:1800,refreshTokenTTL:30*86400,refreshTokenIdleTTL:30*86400,
 async tokenExchangeCallback({grantType,props,env}){
  if(grantType==="authorization_code"){
   if(configured(env)&&props?.channelId===env.YOUTUBE_OWNER_CHANNEL_ID)await mark(env,props.diagnostic,"mcp_code_exchange_accepted");
   return;
  }
  if(grantType!=="refresh_token")return;
  // Keep the existing MCP authorization alive without competing Google
  // refreshes. The full archive refreshes only from its sealed grant.
  if(configured(env)&&props?.channelId===env.YOUTUBE_OWNER_CHANNEL_ID&&isFullArchivePolicy((await verifiedArchivePublication(env))?.policy))return {newProps:props};
  try{
   const current=await refresh(env,props);
   if(props.archiveConsentGrantId){try{await recordArchiveGoogleValidity(env,props.channelId,props.archiveConsentGrantId)}catch{}}
   return {newProps:current};
  }catch(e){
   await revokeOnConfirmedGoogleInvalidGrant(env,props,e);
   if(e.message==="invalid_grant")throw new OAuthError("invalid_grant",{description:"Google authorization expired or was revoked"});
   throw new OAuthError("temporarily_unavailable",{description:"Google authorization unavailable",statusCode:503});
  }
 }
});

export default {fetch(req,env,ctx){return provider.fetch(req,env,ctx)},async scheduled(controller,env,ctx){await runArchiveScheduled(controller,env)}};
