// Worker-only scheduled OAuth lifecycle. Use exclusively from a verified
// owner authorization/explicit full-policy enrollment path. No public tool,
// token export, browser credential access, or permission expansion.
// Deployment must supply a separate 256-bit Worker secret.
import {exchangeArchiveConsentInternal,verifyArchiveConsent,revokeArchiveConsent} from "./archive-consent.mjs";
import {verifiedArchivePublication} from "./archive-policy-publication.mjs";
import {FULL_ARCHIVE_POLICY,isFullArchivePolicy} from "./archive-full-notice.mjs";
import {configured,refresh} from "./oauth-logic.mjs";
import {scheduledClientBinding,scheduledEnvelopeShape} from "./archive-scheduled-grant-shape.mjs";
const GRANT=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const TOKEN=/^[A-Za-z0-9._~+\/=-]{10,4096}$/;
const valid=(r,v)=>typeof v==="string"&&r.test(v);
const need=(ok,code)=>{if(!ok)throw Error(code)};
const encoder=new TextEncoder(),decoder=new TextDecoder("utf-8",{fatal:true});
const b64=x=>btoa(String.fromCharCode(...new Uint8Array(x))).replaceAll("+","-").replaceAll("/","_").replaceAll("=","");
function bytes(v){return Uint8Array.from(atob(v.replaceAll("-","+").replaceAll("_","/").padEnd(Math.ceil(v.length/4)*4,"=")),x=>x.charCodeAt(0))}
function aad(e){return encoder.encode(JSON.stringify(["archive-scheduled-grant-v1",e.channel,e.projectId,e.clientSha256,e.grantId,e.policySha256,e.revision]))}
async function prerequisites(env){
 need(configured(env),"scheduled_google_client_unconfigured");
 need(env.ARCHIVE_SCHEDULED_GRANTS_ENABLED==="true","scheduled_grants_disabled");
 need(isFullArchivePolicy((await verifiedArchivePublication(env))?.policy),"scheduled_full_policy_required");
 const secret=env.ARCHIVE_SCHEDULED_GRANT_KEY;
 need(valid(/^[a-f0-9]{64}$/,secret)&&secret!=="0".repeat(64),"scheduled_encryption_unconfigured");
 const raw=Uint8Array.from(secret.match(/../g),x=>parseInt(x,16));
 const key=await crypto.subtle.importKey("raw",raw,{name:"AES-GCM"},false,["encrypt","decrypt"]);raw.fill(0);
 const clientSha256=await scheduledClientBinding(env);need(clientSha256,"scheduled_client_unconfigured");
 return {key,channel:env.YOUTUBE_OWNER_CHANNEL_ID,projectId:env.YOUTUBE_QUOTA_PROJECT_ID,clientSha256};
}
async function seal(c,grantId,token){
 need(valid(GRANT,grantId)&&valid(TOKEN,token),"scheduled_grant_invalid");
 const e={channel:c.channel,projectId:c.projectId,clientSha256:c.clientSha256,grantId,policySha256:FULL_ARCHIVE_POLICY.sha256,revision:crypto.randomUUID()};
 const iv=crypto.getRandomValues(new Uint8Array(12)),plain=encoder.encode(token);
 try{e.iv=b64(iv);e.ciphertext=b64(await crypto.subtle.encrypt({name:"AES-GCM",iv,additionalData:aad(e),tagLength:128},c.key,plain));return e}
 finally{plain.fill(0)}
}
async function unseal(c,e,grantId){
 need(scheduledEnvelopeShape(e)&&e.channel===c.channel&&e.projectId===c.projectId&&e.clientSha256===c.clientSha256&&e.grantId===grantId,"scheduled_grant_identity_mismatch");
 let plain;
 try{const iv=bytes(e.iv),ciphertext=bytes(e.ciphertext);need(iv.length===12&&b64(iv)===e.iv&&b64(ciphertext)===e.ciphertext,"scheduled_grant_corrupt");
  plain=new Uint8Array(await crypto.subtle.decrypt({name:"AES-GCM",iv,additionalData:aad(e),tagLength:128},c.key,ciphertext));const token=decoder.decode(plain);need(valid(TOKEN,token),"scheduled_grant_corrupt");return token}
 catch{throw Error("scheduled_grant_corrupt")}finally{plain?.fill(0)}
}
const exchange=exchangeArchiveConsentInternal;
// The caller must be the trusted authorization callback, after the owner
// explicitly accepted the exact notice and Google channel ownership was
// verified. Existing v2/v3 consent and caller arguments are not enrollment.
export async function enrollScheduledOwnerGrant(env,verifiedOwnerProps,clock=Date.now){
 const c=await prerequisites(env),p=verifiedOwnerProps,grantId=p?.archiveConsentGrantId;
 need(p?.channelId===c.channel&&valid(GRANT,grantId)&&valid(TOKEN,p.refreshToken)&&Number.isSafeInteger(p.expiresAt)&&p.expiresAt>clock(),"scheduled_grant_invalid");
 await verifyArchiveConsent(env,c.channel,grantId,clock);
 const envelope=await seal(c,grantId,p.refreshToken);
 const r=await exchange(env,"/scheduled-enroll",{channel:c.channel,envelope});need(r?.enrolled===true,"scheduled_enrollment_failed");
 return {enrolled:true,existing:r.existing===true};
}
// The scheduler receives only a scoped callback, not the saved credential.
// Admission is rechecked before refresh and after its durable receipt.
export async function openScheduledOwnerGrant({env,admitRefresh,clock=Date.now,refreshGoogle=refresh}){
 const c=await prerequisites(env);
 need(typeof admitRefresh==="function"&&typeof refreshGoogle==="function","scheduled_grant_dependencies_invalid");
 const s=await exchange(env,"/scheduled-status",{channel:c.channel});
 need(s?.state==="ready"&&valid(GRANT,s.grantId),"scheduled_grant_not_ready");
 const grantId=s.grantId;
 const verify=async()=>{await verifyArchiveConsent(env,c.channel,grantId,clock);need(await admitRefresh()===true,"scheduled_refresh_not_admitted")};
 return {channel:c.channel,grantId,getGoogleBearer:async options=>{
  need(options?.requireFresh===true,"scheduled_fresh_refresh_required");
  await verify();
  const refreshId=crypto.randomUUID(),identity={channel:c.channel,grantId,refreshId};
  const claim=await exchange(env,"/scheduled-claim",identity),e=claim?.envelope;
  need(scheduledEnvelopeShape(e),"scheduled_grant_not_ready");
  const binding={...identity,expectedRevision:e.revision};
  const token=await unseal(c,e,grantId);await verify();
  let current;
  try{current=await refreshGoogle(env,{channelId:c.channel,archiveConsentGrantId:grantId,refreshToken:token})}
  catch(error){
   // Only a positive Google invalid_grant revokes consent. Known rejection
   // releases the claim; uncertain responses remain blocked, never replayed.
   const stage=error?.diagnosticStage;
   if(stage==="google_token_invalid_grant"){try{await revokeArchiveConsent(env,c.channel,grantId)}catch{}}
   else if(["google_token_invalid_client","google_token_denied"].includes(stage)){try{await exchange(env,"/scheduled-abort",{...binding,reason:stage})}catch{}}
   throw Error("scheduled_google_refresh_failed");
  }
  need(current?.channelId===c.channel&&current.archiveConsentGrantId===grantId&&valid(TOKEN,current.accessToken)&&valid(TOKEN,current.refreshToken)&&Number.isSafeInteger(current.expiresAt)&&current.expiresAt>clock()+60000,"scheduled_google_refresh_invalid");
  await verify();
  const envelope=await seal(c,grantId,current.refreshToken);
  const verifiedAt=clock();
  const result=await exchange(env,"/scheduled-complete",{...binding,envelope,verifiedAt});
  need(result?.recorded===true,"scheduled_google_validity_unverified");
  await verify();
  return "Bearer "+current.accessToken;
 }};
}
