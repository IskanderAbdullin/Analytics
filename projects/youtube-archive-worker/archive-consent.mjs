import {retentionPolicyMatches} from "./archive-sequential-policy.mjs";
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
async function exchange(env,path,body){
  const response=await privateStub(env).fetch(new Request("https://archive-consent.internal"+path,{
    method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify(body)
  }));
  need(response?.ok,"archive_consent_unavailable");
  return await response.json();
}
export async function recordArchiveAcceptance(env,channel,grantId,policy,clock=Date.now){
  need(ownerChannel(env,channel)&&valid(GRANT,grantId)&&samePolicy(configuredArchivePolicy(env),policy),"archive_policy_changed");
  const body={channel,grantId,purpose:CLOUD_CONSENT_PURPOSE,version:policy.version,sha256:policy.sha256,policyUrl:policy.url,acceptedAt:clock()};
  const r=await exchange(env,"/accept",body);
  need(r?.accepted===true,"archive_consent_unavailable");
}
export async function verifyArchiveConsent(env,channel,grantId,clock=Date.now) {
  const policy=configuredArchivePolicy(env);
  need(policy&&ownerChannel(env,channel)&&valid(GRANT,grantId),"owner_consent_required");
  try {
    const r=await exchange(env,"/read",{channel,grantId});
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
  const r=await exchange(env,"/bind-pilot",{channel,grantId});
  need(valid(SHA256,r?.grantSha256),"archive_consent_unavailable");
  return r.grantSha256;
}
// Receipt of a successful server-side Google token refresh, not a token copy.
export async function recordArchiveGoogleValidity(env,channel,grantId,clock=Date.now){
  need(ownerChannel(env,channel)&&valid(GRANT,grantId),"owner_consent_required");
  const r=await exchange(env,"/google-valid",{channel,grantId,verifiedAt:clock()});
  need(r?.recorded===true,"archive_consent_unavailable");
}
export async function archivePilotConsentState(env,channel,grantSha256,clock=Date.now,existingLegacyCopy=false,existingThirdCopy=false){
  need(ownerChannel(env,channel)&&valid(SHA256,grantSha256),"archive_consent_unavailable");
  const r=await exchange(env,"/pilot-state",{channel,grantSha256,existingLegacyCopy,existingThirdCopy});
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
  const r=await exchange(env,"/project-revoke-begin",{channel,grantId,operation,requestedAt:clock()});
  need(typeof r?.started==="boolean"&&["pending","confirmed","unknown"].includes(r.state),"archive_consent_unavailable");
  return r.started?{started:true,state:r.state,operation}:{started:false,state:r.state};
}
export async function finishArchiveProjectRevocation(env,channel,operation,state){
  need(ownerChannel(env,channel)&&valid(GRANT,operation)&&["confirmed","unknown"].includes(state),"archive_consent_unavailable");
  const r=await exchange(env,"/project-revoke-finish",{channel,operation,state});
  need(r?.state===state,"archive_consent_unavailable");
  return state;
}
export async function revokeArchiveConsent(env,channel,grantId){
  need(ownerChannel(env,channel)&&valid(GRANT,grantId),"owner_consent_required");
  const r=await exchange(env,"/revoke",{channel,grantId});
  need(r?.revoked===true,"archive_consent_unavailable");
  return {revoked:true};
}

export class ArchiveConsentStore {
  constructor(storage,env){this.storage=storage;this.env=env}
  async fetch(req) {
    const answer=(value,status=200)=>Response.json(value,{status,headers:{"cache-control":"no-store"}});
    try {
      const url=new URL(req.url);
      if(url.origin!=="https://archive-consent.internal"||req.method!=="POST"||!["/read","/accept","/revoke","/bind-pilot","/pilot-state","/google-valid","/project-revoke-begin","/project-revoke-finish"].includes(url.pathname))return answer({error:"invalid_route"},404);
      const a=await req.json();
      if(!ownerChannel(this.env,a?.channel))return answer({error:"invalid_grant"},400);
      const projectKey="project-revoke/"+a.channel;
      const blocked=(record,project)=>!!project&&
        (project.state!=="confirmed"||!Number.isSafeInteger(record?.acceptedAt)||record.acceptedAt<=project.cutoff);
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
        if(c?.state==="revoked"||blocked(c,project))return answer({state:"revoked"});
        if(c?.state!=="accepted"||c.channel!==a.channel||c.grantId!==link.grantId)return answer({state:"missing"});
        const p=configuredArchivePolicy(this.env);
        return answer({state:"accepted",verifiedAt:retentionPolicyMatches(p,c,a.existingLegacyCopy,a.existingThirdCopy)?c.verifiedAt:null});
      }
      if(!valid(GRANT,a?.grantId))return answer({error:"invalid_grant"},400);
      const key=a.channel+"/"+a.grantId;
      if(url.pathname==="/read"){
        const record=await this.storage.get(key);
        const project=await this.storage.get(projectKey);
        return answer({record:record&&blocked(record,project)?{state:"revoked"}:record??null});
      }
      const grantSha256=url.pathname==="/bind-pilot"
        ? Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(key))),x=>x.toString(16).padStart(2,"0")).join("")
        : null;
      const response=await this.storage.transaction(async tx=>{
        const old=await tx.get(key);
        const project=await tx.get(projectKey);
        if(url.pathname==="/google-valid"){
          const p=configuredArchivePolicy(this.env);
          if(!p||!old||old.state!=="accepted"||blocked(old,project)||old.version!==p.version||
             old.sha256!==p.sha256||old.policyUrl!==p.url||!Number.isSafeInteger(a.verifiedAt)||
             a.verifiedAt<old.acceptedAt||a.verifiedAt>Date.now()||
             (old.verifiedAt!==undefined&&a.verifiedAt<old.verifiedAt))return null;
          await tx.put(key,{...old,verifiedAt:a.verifiedAt});
          return {recorded:true};
        }
        if(url.pathname==="/bind-pilot"){
          const p=configuredArchivePolicy(this.env);
          if(!p||!old||old.state!=="accepted"||blocked(old,project)||old.channel!==a.channel||old.grantId!==a.grantId||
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
          return {revoked:true};
        }
        const p=configuredArchivePolicy(this.env);
        if(old?.state==="revoked"||blocked(a,project)||!p||a.purpose!==CLOUD_CONSENT_PURPOSE||a.version!==p.version||a.sha256!==p.sha256||a.policyUrl!==p.url||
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
