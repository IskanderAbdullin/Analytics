import {retentionPolicyMatches} from "./archive-sequential-policy.mjs";
import {FULL_ARCHIVE_POLICY,isFullArchivePolicy} from "./archive-full-notice.mjs";
import {scheduledEnvelopeShape,scheduledClientBinding} from "./archive-scheduled-grant-shape.mjs";
// Server-side admission for the single cloud-caption purpose. No upstream requests.
export const CLOUD_CONSENT_PURPOSE = "youtube-caption-to-private-github-v1";
export const GOOGLE_VALIDITY_MAX_AGE_MS = 7*86400000;
const POLICY_VERSION = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$/;
const SHA256 = /^[a-f0-9]{64}$/;
const CHANNEL = /^UC[A-Za-z0-9_-]{22}$/;
const GRANT = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const valid = (re, value) => typeof value === "string" && re.test(value);
const need = (ok, code) => { if (!ok) throw new Error(code); };

export function configuredArchivePolicy(env) {
  const {ARCHIVE_CONSENT_POLICY_VERSION:version,ARCHIVE_CONSENT_POLICY_SHA256:sha256,ARCHIVE_CONSENT_POLICY_URL:url} = env ?? {};
  if (!valid(POLICY_VERSION,version)||!valid(SHA256,sha256)||typeof url!=="string"||url.length>500) return null;
  try {
    const u=new URL(url);
    if(u.protocol!=="https:"||u.username||u.password||u.search||u.hash||u.port) return null;
    return {version,sha256,url:u.href};
  } catch { return null; }
}
export function archivePolicyForForm(env) {
  return env?.ARCHIVE_CONSENT && configuredArchivePolicy(env);
}
export function archivePolicyFromForm(form, env) {
  if (form.getAll("archive_opt_in").length === 0) return null;
  const policy=archivePolicyForForm(env);
  need(policy && form.getAll("archive_opt_in").length===1&&form.get("archive_opt_in")==="accept" &&
    form.getAll("archive_policy_version").length===1&&form.get("archive_policy_version")===policy.version &&
    form.getAll("archive_policy_sha256").length===1&&form.get("archive_policy_sha256")===policy.sha256,"archive_policy_changed");
  return policy;
}
const samePolicy=(p,q)=>p&&q&&p.version===q.version&&p.sha256===q.sha256&&p.url===q.url;
function ownerChannel(env,channel) {
  return valid(CHANNEL,channel)&&channel===env?.YOUTUBE_OWNER_CHANNEL_ID;
}
function privateStub(env) {
  const ns=env?.ARCHIVE_CONSENT;
  need(ns&&typeof ns.idFromName==="function"&&typeof ns.get==="function","archive_consent_unavailable");
  const stub=ns.get(ns.idFromName(CLOUD_CONSENT_PURPOSE));
  need(stub&&typeof stub.fetch==="function","archive_consent_unavailable");
  return stub;
}
export async function exchangeArchiveConsentInternal(env,path,body){
  const response=await privateStub(env).fetch(new Request("https://archive-consent.internal"+path,{
    method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify(body)
  }));
  need(response?.ok,"archive_consent_unavailable");
  return await response.json();
}
export async function recordArchiveAcceptance(env,channel,grantId,policy,clock=Date.now){
  need(ownerChannel(env,channel)&&valid(GRANT,grantId)&&samePolicy(configuredArchivePolicy(env),policy),"archive_policy_changed");
  const body={channel,grantId,purpose:CLOUD_CONSENT_PURPOSE,version:policy.version,sha256:policy.sha256,policyUrl:policy.url,acceptedAt:clock()};
  const r=await exchangeArchiveConsentInternal(env,"/accept",body);
  need(r?.accepted===true,"archive_consent_unavailable");
}
export async function verifyArchiveConsent(env,channel,grantId,clock=Date.now) {
  const policy=configuredArchivePolicy(env);
  need(policy&&ownerChannel(env,channel)&&valid(GRANT,grantId),"owner_consent_required");
  try {
    const r=await exchangeArchiveConsentInternal(env,"/read",{channel,grantId});
    const c=r?.record,now=clock();
    need(c&&c.state==="accepted"&&c.purpose===CLOUD_CONSENT_PURPOSE&&c.channel===channel&&c.grantId===grantId&&
      c.version===policy.version&&c.sha256===policy.sha256&&c.policyUrl===policy.url&&Number.isSafeInteger(c.acceptedAt)&&c.acceptedAt>0&&c.acceptedAt<=now,
      "owner_consent_required");
    return true;
  } catch {
    throw new Error("owner_consent_required");
  }
}
// Bind a pilot release to its accepted grant without sending the grant ID to GitHub.
export async function bindArchivePilot(env,channel,grantId){
  await verifyArchiveConsent(env,channel,grantId);
  const r=await exchangeArchiveConsentInternal(env,"/bind-pilot",{channel,grantId});
  need(valid(SHA256,r?.grantSha256),"archive_consent_unavailable");
  return r.grantSha256;
}
// Receipt of a successful server-side Google token refresh, not a token copy.
export async function recordArchiveGoogleValidity(env,channel,grantId,clock=Date.now){
  need(ownerChannel(env,channel)&&valid(GRANT,grantId),"owner_consent_required");
  const r=await exchangeArchiveConsentInternal(env,"/google-valid",{channel,grantId,verifiedAt:clock()});
  need(r?.recorded===true,"archive_consent_unavailable");
}
export async function archivePilotConsentState(env,channel,grantSha256,clock=Date.now,existingLegacyCopy=false,existingThirdCopy=false){
  need(ownerChannel(env,channel)&&valid(SHA256,grantSha256),"archive_consent_unavailable");
  const r=await exchangeArchiveConsentInternal(env,"/pilot-state",{channel,grantSha256,existingLegacyCopy,existingThirdCopy});
  need(["accepted","revoked","missing"].includes(r?.state),"archive_consent_unavailable");
  if(r.state==="accepted"){
    const now=clock();
    if(!Number.isSafeInteger(r.verifiedAt)||r.verifiedAt<=0||
       r.verifiedAt>now||now-r.verifiedAt>=GOOGLE_VALIDITY_MAX_AGE_MS)return "verification_expired";
  }
  return r.state;
}
// Claim an explicitly requested project-wide revocation once, and block
// archive grants before any upstream call. Never retry an unknown outcome.
export async function beginArchiveProjectRevocation(env,channel,grantId=null,clock=Date.now){
  need(ownerChannel(env,channel)&&(!grantId||valid(GRANT,grantId)),"owner_consent_required");
  const operation=crypto.randomUUID();
  const r=await exchangeArchiveConsentInternal(env,"/project-revoke-begin",{channel,grantId,operation,requestedAt:clock()});
  need(typeof r?.started==="boolean"&&["pending","confirmed","unknown"].includes(r.state),"archive_consent_unavailable");
  return r.started?{started:true,state:r.state,operation}:{started:false,state:r.state};
}
export async function finishArchiveProjectRevocation(env,channel,operation,state){
  need(ownerChannel(env,channel)&&valid(GRANT,operation)&&["confirmed","unknown"].includes(state),"archive_consent_unavailable");
  const r=await exchangeArchiveConsentInternal(env,"/project-revoke-finish",{channel,operation,state});
  need(r?.state===state,"archive_consent_unavailable");
  return state;
}
export async function revokeArchiveConsent(env,channel,grantId){
  need(ownerChannel(env,channel)&&valid(GRANT,grantId),"owner_consent_required");
  const r=await exchangeArchiveConsentInternal(env,"/revoke",{channel,grantId});
  need(r?.revoked===true,"archive_consent_unavailable");
  return {revoked:true};
}

export class ArchiveConsentStore {
  constructor(storage,env){this.storage=storage;this.env=env}
  async fetch(req) {
    const answer=(value,status=200)=>Response.json(value,{status,headers:{"cache-control":"no-store"}});
    try {
      const url=new URL(req.url);
      if(url.origin!=="https://archive-consent.internal"||req.method!=="POST"||!["/read","/accept","/revoke","/bind-pilot","/pilot-state","/google-valid","/project-revoke-begin","/project-revoke-finish","/scheduled-enroll","/scheduled-status","/scheduled-claim","/scheduled-complete","/scheduled-abort","/scheduled-stop","/transition-prepare","/transition-confirm","/transition-ready","/transition-finalize"].includes(url.pathname))return answer({error:"invalid_route"},404);
      const a=await req.json();
      if(!ownerChannel(this.env,a?.channel))return answer({error:"invalid_grant"},400);
      const projectKey="project-revoke/"+a.channel;
      const scheduledKey="scheduled/"+a.channel;
      const transitionKey="transition/"+a.channel;
      const fullStopKey="full-stop/"+a.channel;
      // The local stop cutoff applies only to full-archive consent, never
      // to the older pilot grants or another Google client.
      const fullBlocked=(record,stop)=>!!stop&&record?.version===FULL_ARCHIVE_POLICY.version&&record?.sha256===FULL_ARCHIVE_POLICY.sha256&&(!Number.isSafeInteger(record.acceptedAt)||record.acceptedAt<=stop.cutoff);
      const blocked=(record,project)=>!!project&&
        (project.state!=="confirmed"||!Number.isSafeInteger(record?.acceptedAt)||record.acceptedAt<=project.cutoff);
      // Stopping must remain possible even if a key, full policy binding,
      // Google client or dispatch configuration is unavailable.
      if(url.pathname==="/scheduled-stop"){
        if(Object.keys(a).sort().join(",")!=="channel")return answer({error:"scheduled_grant_conflict"},409);
        const result=await this.storage.transaction(async tx=>{
          const old=await tx.get(scheduledKey),prior=await tx.get(fullStopKey);
          await tx.put(fullStopKey,{cutoff:Math.max(Date.now(),prior?.cutoff??0)});
          if(old?.envelope?.channel===a.channel&&valid(GRANT,old.envelope.grantId)){
            const key=a.channel+"/"+old.envelope.grantId,c=await tx.get(key);
            if(c?.channel===a.channel&&c.grantId===old.envelope.grantId&&c.version===FULL_ARCHIVE_POLICY.version&&c.sha256===FULL_ARCHIVE_POLICY.sha256)await tx.put(key,{state:"revoked"});
          }
          if(old)await tx.delete(scheduledKey);
          if(await tx.get(transitionKey))await tx.delete(transitionKey);
          return {stopped:true};
        });
        return answer(result);
      }
      // Internal scheduled-authorization state. Only encrypted envelopes
      // enter this store; no plaintext OAuth token or user-facing route.
      if(url.pathname.startsWith("/scheduled-")||url.pathname.startsWith("/transition-")){
        const p=configuredArchivePolicy(this.env);
        if(!isFullArchivePolicy(p)||this.env.ARCHIVE_SCHEDULED_GRANTS_ENABLED!=="true")return answer({error:"scheduled_full_policy_required"},409);
        if(url.pathname.startsWith("/transition-")&&this.env.ARCHIVE_FULL_CONSENT_TRANSITION_ENABLED!=="true")return answer({error:"scheduled_transition_disabled"},409);
        const client=await scheduledClientBinding(this.env);
        if(!client)return answer({error:"scheduled_client_unconfigured"},409);
        const envelopeOK=e=>scheduledEnvelopeShape(e)&&e.channel===a.channel&&e.clientSha256===client&&e.projectId===this.env.YOUTUBE_QUOTA_PROJECT_ID&&e.policySha256===FULL_ARCHIVE_POLICY.sha256;
        const exact=(v,keys)=>v&&typeof v==="object"&&!Array.isArray(v)&&Object.keys(v).sort().join(",")===keys.slice().sort().join(",");
        const grantOK=(c,g,project,stop)=>c?.state==="accepted"&&!blocked(c,project)&&!fullBlocked(c,stop)&&c.channel===a.channel&&c.grantId===g&&c.purpose===CLOUD_CONSENT_PURPOSE&&c.version===p.version&&c.sha256===p.sha256&&c.policyUrl===p.url&&Number.isSafeInteger(c.acceptedAt)&&c.acceptedAt>0&&c.acceptedAt<=Date.now();
        const result=await this.storage.transaction(async tx=>{
          const old=await tx.get(scheduledKey),project=await tx.get(projectKey),stop=await tx.get(fullStopKey);
          if(url.pathname.startsWith("/transition-")){
            // An old connection must never revive a project-wide revoked
            // Google grant. A genuinely new authorization has a separate path.
            if(project)return null;
            const now=Date.now(),pending=await tx.get(transitionKey);
            const live=pending&&Number.isSafeInteger(pending.expiresAt)&&pending.expiresAt>now;
            const providerOK=x=>valid(SHA256,x)&&x!=="0".repeat(64);
            if(url.pathname==="/transition-confirm"){
              if(!exact(a,["channel","challengeSha256"])||!live||pending.state!=="pending"||pending.policySha256!==p.sha256||!valid(SHA256,a.challengeSha256)||a.challengeSha256!==pending.challengeSha256||old)return null;
              await tx.put(transitionKey,{...pending,state:"confirmed",confirmedAt:now});
              return {confirmed:true};
            }
            if(!providerOK(a.providerGrantSha256))return null;
            if(old){
              if(!envelopeOK(old.envelope)||old.envelope.providerGrantSha256!==a.providerGrantSha256||!grantOK(await tx.get(a.channel+"/"+old.envelope.grantId),old.envelope.grantId,project,stop))return null;
              if(url.pathname==="/transition-prepare"||url.pathname==="/transition-ready")return {state:"already_enrolled"};
              if(url.pathname==="/transition-finalize")return {enrolled:true};
              return null;
            }
            if(live&&pending.providerGrantSha256!==a.providerGrantSha256)return null;
            if(url.pathname==="/transition-prepare"){
              if(!exact(a,["channel","providerGrantSha256","challengeSha256","newGrantId","expiresAt"])||!valid(SHA256,a.challengeSha256)||a.challengeSha256==="0".repeat(64)||!valid(GRANT,a.newGrantId)||!Number.isSafeInteger(a.expiresAt)||a.expiresAt<=now||a.expiresAt>now+10*60000||await tx.get(a.channel+"/"+a.newGrantId))return null;
              if(live&&pending.state==="confirmed")return {state:"confirmed"};
              await tx.put(transitionKey,{state:"pending",providerGrantSha256:a.providerGrantSha256,challengeSha256:a.challengeSha256,newGrantId:a.newGrantId,expiresAt:a.expiresAt,policySha256:p.sha256});
              return {state:"pending"};
            }
            if(url.pathname==="/transition-ready"){
              if(!exact(a,["channel","providerGrantSha256"]))return null;
              if(!live)return {state:"missing"};
              return pending.state==="confirmed"?{state:"confirmed",newGrantId:pending.newGrantId}:{state:"awaiting_confirmation"};
            }
            if(url.pathname==="/transition-finalize"){
              if(!exact(a,["channel","providerGrantSha256","envelope"])||!live||pending.state!=="confirmed"||pending.policySha256!==p.sha256||!envelopeOK(a.envelope)||a.envelope.providerGrantSha256!==pending.providerGrantSha256||a.envelope.grantId!==pending.newGrantId||!Number.isSafeInteger(pending.confirmedAt)||pending.confirmedAt>now||pending.confirmedAt>=pending.expiresAt||(stop&&pending.confirmedAt<=stop.cutoff)||await tx.get(a.channel+"/"+pending.newGrantId))return null;
              // Explicit browser confirmation + the same authenticated
              // provider grant are both required. Google validity is not
              // asserted here; it is recorded only after an actual refresh.
              await tx.put(a.channel+"/"+pending.newGrantId,{state:"accepted",channel:a.channel,grantId:pending.newGrantId,purpose:CLOUD_CONSENT_PURPOSE,version:p.version,sha256:p.sha256,policyUrl:p.url,acceptedAt:pending.confirmedAt});
              await tx.put(scheduledKey,{envelope:a.envelope,refresh:null});
              await tx.delete(transitionKey);
              return {enrolled:true};
            }
            return null;
          }
          if(url.pathname==="/scheduled-enroll"){
            if(!exact(a,["channel","envelope"])||!envelopeOK(a.envelope))return null;
            const c=await tx.get(a.channel+"/"+a.envelope.grantId);
            if(!grantOK(c,a.envelope.grantId,project,stop))return null;
            if(old){
              if(!envelopeOK(old.envelope)||old.envelope.grantId!==a.envelope.grantId||old.envelope.providerGrantSha256!==a.envelope.providerGrantSha256)return null;
              // Retrying enrollment never overwrites a current or uncertain
              // refresh. A different grant requires a real local stop first.
              return {enrolled:true,existing:true};
            }
            await tx.put(scheduledKey,{envelope:a.envelope,refresh:null});
            return {enrolled:true,existing:false};
          }
          if(url.pathname==="/scheduled-status"){
            if(!exact(a,["channel"]))return null;
            if(!old)return {state:"missing"};
            if(!envelopeOK(old.envelope))return {state:"blocked"};
            const c=await tx.get(a.channel+"/"+old.envelope.grantId);
            if(!grantOK(c,old.envelope.grantId,project,stop))return {state:"blocked"};
            return {state:old.refresh?"refresh_pending":"ready",grantId:old.envelope.grantId};
          }
          if(!old||!envelopeOK(old.envelope)||!valid(GRANT,a.grantId)||a.grantId!==old.envelope.grantId||!valid(GRANT,a.refreshId))return null;
          const c=await tx.get(a.channel+"/"+a.grantId);
          if(!grantOK(c,a.grantId,project,stop))return null;
          if(url.pathname==="/scheduled-claim"){
            if(!exact(a,["channel","grantId","refreshId"])||old.refresh)return null;
            await tx.put(scheduledKey,{...old,refresh:{id:a.refreshId,startedAt:Date.now()}});
            return {envelope:old.envelope};
          }
          if(old.refresh?.id!==a.refreshId||a.expectedRevision!==old.envelope.revision)return null;
          if(url.pathname==="/scheduled-abort"){
            if(!exact(a,["channel","grantId","refreshId","expectedRevision","reason"])||!["google_token_invalid_client","google_token_denied"].includes(a.reason))return null;
            await tx.put(scheduledKey,{...old,refresh:null});
            return {released:true};
          }
          if(url.pathname==="/scheduled-complete"){
            if(!exact(a,["channel","grantId","refreshId","expectedRevision","envelope","verifiedAt"])||!envelopeOK(a.envelope)||a.envelope.grantId!==a.grantId||a.envelope.providerGrantSha256!==old.envelope.providerGrantSha256||a.envelope.revision===old.envelope.revision||!Number.isSafeInteger(a.verifiedAt)||a.verifiedAt<old.refresh.startedAt||a.verifiedAt<c.acceptedAt||a.verifiedAt>Date.now()||(c.verifiedAt!==undefined&&a.verifiedAt<c.verifiedAt))return null;
            // Commit rotation and the actual refresh receipt together.
            await tx.put(scheduledKey,{envelope:a.envelope,refresh:null});
            await tx.put(a.channel+"/"+a.grantId,{...c,verifiedAt:a.verifiedAt});
            return {recorded:true};
          }
          return null;
        });
        return result?answer(result):answer({error:"scheduled_grant_conflict"},409);
      }
      if(url.pathname==="/project-revoke-begin"||url.pathname==="/project-revoke-finish"){
        if(!valid(GRANT,a.operation))return answer({error:"invalid_operation"},400);
        const result=await this.storage.transaction(async tx=>{
          const prior=await tx.get(projectKey);
          if(url.pathname==="/project-revoke-begin"){
            if(!Number.isSafeInteger(a.requestedAt)||a.requestedAt<=0||a.requestedAt>Date.now()||
               (a.grantId!==null&&!valid(GRANT,a.grantId)))return null;
            if(prior){
              const current=a.grantId?await tx.get(a.channel+"/"+a.grantId):null;
              if(prior.state!=="confirmed"||current?.state!=="accepted"||blocked(current,prior))
                return {started:false,state:prior.state};
            }
            await tx.put(projectKey,{operation:a.operation,state:"pending",cutoff:Date.now()});
            if(await tx.get(scheduledKey))await tx.delete(scheduledKey);
            if(await tx.get(transitionKey))await tx.delete(transitionKey);
            return {started:true,state:"pending"};
          }
          if(!prior||prior.operation!==a.operation||prior.state!=="pending"||
             !["confirmed","unknown"].includes(a.state))return null;
          await tx.put(projectKey,{...prior,state:a.state,cutoff:Date.now()});
          return {state:a.state};
        });
        return result?answer(result):answer({error:"consent_conflict"},409);
      }
      if(url.pathname==="/pilot-state"){
        if(!valid(SHA256,a.grantSha256)||(a.existingLegacyCopy!==undefined&&typeof a.existingLegacyCopy!=="boolean")||(a.existingThirdCopy!==undefined&&typeof a.existingThirdCopy!=="boolean")||(a.existingLegacyCopy===true&&a.existingThirdCopy===true))return answer({error:"invalid_grant"},400);
        const link=await this.storage.get("pilot/"+a.grantSha256);
        if(!link||link.channel!==a.channel||!valid(GRANT,link.grantId))return answer({state:"missing"});
        const c=await this.storage.get(a.channel+"/"+link.grantId);
        const project=await this.storage.get(projectKey);
        if(c?.state==="revoked"||blocked(c,project)||fullBlocked(c,await this.storage.get(fullStopKey)))return answer({state:"revoked"});
        if(c?.state!=="accepted"||c.channel!==a.channel||c.grantId!==link.grantId)return answer({state:"missing"});
        const p=configuredArchivePolicy(this.env);
        return answer({state:"accepted",verifiedAt:retentionPolicyMatches(p,c,a.existingLegacyCopy,a.existingThirdCopy)?c.verifiedAt:null});
      }
      if(!valid(GRANT,a?.grantId))return answer({error:"invalid_grant"},400);
      const key=a.channel+"/"+a.grantId;
      if(url.pathname==="/read"){
        const record=await this.storage.get(key);
        const project=await this.storage.get(projectKey);
        return answer({record:record&&(blocked(record,project)||fullBlocked(record,await this.storage.get(fullStopKey)))?{state:"revoked"}:record??null});
      }
      const grantSha256=url.pathname==="/bind-pilot"
        ? Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(key))),x=>x.toString(16).padStart(2,"0")).join("")
        : null;
      const response=await this.storage.transaction(async tx=>{
        const old=await tx.get(key);
        const project=await tx.get(projectKey),stop=await tx.get(fullStopKey);
        if(url.pathname==="/google-valid"){
          const p=configuredArchivePolicy(this.env);
          if(!p||!old||old.state!=="accepted"||blocked(old,project)||fullBlocked(old,stop)||old.version!==p.version||
             old.sha256!==p.sha256||old.policyUrl!==p.url||!Number.isSafeInteger(a.verifiedAt)||
             a.verifiedAt<old.acceptedAt||a.verifiedAt>Date.now()||
             (old.verifiedAt!==undefined&&a.verifiedAt<old.verifiedAt))return null;
          await tx.put(key,{...old,verifiedAt:a.verifiedAt});
          return {recorded:true};
        }
        if(url.pathname==="/bind-pilot"){
          const p=configuredArchivePolicy(this.env);
          if(!p||!old||old.state!=="accepted"||blocked(old,project)||fullBlocked(old,stop)||old.channel!==a.channel||old.grantId!==a.grantId||
            old.purpose!==CLOUD_CONSENT_PURPOSE||old.version!==p.version||old.sha256!==p.sha256||old.policyUrl!==p.url||
            !Number.isSafeInteger(old.acceptedAt)||old.acceptedAt<=0||old.acceptedAt>Date.now())return null;
          const prior=await tx.get("pilot/"+grantSha256);
          if(prior&&(prior.channel!==a.channel||prior.grantId!==a.grantId))return null;
          if(!prior)await tx.put("pilot/"+grantSha256,{channel:a.channel,grantId:a.grantId});
          return {grantSha256};
        }
        if(url.pathname==="/revoke"){
          // Tombstone even an absent record, protecting an already-issued ID from resurrection.
          await tx.put(key,{state:"revoked"});
          const scheduled=await tx.get(scheduledKey);
          if(scheduled?.envelope?.grantId===a.grantId)await tx.delete(scheduledKey);
          return {revoked:true};
        }
        const p=configuredArchivePolicy(this.env);
        if(old?.state==="revoked"||blocked(a,project)||fullBlocked(a,stop)||!p||a.purpose!==CLOUD_CONSENT_PURPOSE||a.version!==p.version||a.sha256!==p.sha256||a.policyUrl!==p.url||
          !Number.isSafeInteger(a.acceptedAt)||a.acceptedAt<=0||a.acceptedAt>Date.now())return null;
        const next={state:"accepted",channel:a.channel,grantId:a.grantId,purpose:a.purpose,version:a.version,sha256:a.sha256,policyUrl:a.policyUrl,acceptedAt:a.acceptedAt,verifiedAt:a.acceptedAt};
        if(old){
          const {verifiedAt,...identity}=old;
          const {verifiedAt:initial,...expected}=next;
          return JSON.stringify(identity)===JSON.stringify(expected)?{accepted:true}:null;
        }
        await tx.put(key,next);
        return {accepted:true};
      });
      return response?answer(response):answer({error:"consent_conflict"},409);
    }catch{return answer({error:"consent_storage_unavailable"},503);}
  }
}
