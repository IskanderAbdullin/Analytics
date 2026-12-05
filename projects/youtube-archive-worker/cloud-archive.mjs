import {FULL_ARCHIVE_POLICY} from "./archive-full-notice.mjs";
import {FULL_QUEUE_OPERATION} from "./archive-full-quota-plan.mjs";
import {isSequentialArchivePolicy} from "./archive-sequential-policy.mjs";
import {configuredArchivePolicy,verifyArchiveConsent,revokeArchiveConsent,bindArchivePilot,archivePilotConsentState} from "./archive-consent.mjs";
import {pilotAuthorization,pilotRequestDigest} from "./quota-pilot-activation.mjs";
// Owner-authorized one-shot cloud pilot: no PC, no transcript in RPC or Git history.
const TAG="archive-cloud-pilot-v1", TAG2="archive-cloud-pilot-v2", TAG3="archive-cloud-pilot-v3", MARK="owner-cloud-archive-v1", HEART="ytarchive:cloud-pilot:v1:maintenance", CRON="*/5 * * * *", LIMIT=4*1024*1024, DAY=86400000;
const PILOT_TAGS=[TAG,TAG2,TAG3], generationOf=tag=>PILOT_TAGS.indexOf(tag)+1;
const QUOTA_COORDINATOR_NAME="youtube-data-api-project-v1", QUOTA_CLIENT="youtube-archive-owner", QUOTA_UNITS=291;
const QUOTA_SNAPSHOT_MAX_AGE_MS=10*60*1000;
const encoder=new TextEncoder();
const need=(ok,code)=>{if(!ok)throw new Error(code)};
const validId=v=>typeof v==="string"&&/^[A-Za-z0-9_-]{11}$/.test(v);
const hex=v=>typeof v==="string"&&/^[a-f0-9]{64}$/.test(v);
const hash=async raw=>Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",raw)),x=>x.toString(16).padStart(2,"0")).join("");
// Verify the exact approved archive destination without publishing the private repository name.
const ARCHIVE_DESTINATION_SHA256="836aa4bc1cf12e7766e6424692d0e8768de810dc57fddb742b10183924e85114";
const ARCHIVE_DESTINATION_LOWER_SHA256="9fdaae09f6a3388022db356a3bf3ffb18c9f7beb11ea221591b3b2c49a1e01ce";
const ARCHIVE_RENAMED_SHA256="bf61e74db1a47d5fc0a4fefdd5b3ba05af07f96bacb5e8bd51d2d7788a49bd55";
const ARCHIVE_RENAMED_LOWER_SHA256="960bb3101ebb7e1b219c52d0ef1a7abadf1ff3890fd8519ad9dc494b1fd6fad4";
const ARCHIVE_REPOSITORY_ID_SHA256="7c333cffea5a95bbf3e0517e0573bf3d1ccdbe1a1a9a9132eb60783fb6d08623";
// Exact additional owner-approved collaborator, without publishing the private membership login.
const ARCHIVE_APPROVED_COLLABORATOR_SHA256="b8e63ff17a2ae7c3ea0935fbf0b6c6eba36936d34fd70d7e7779d6c4e5f21a46";
export async function normalizeArchiveDestination(value,exactDigest=ARCHIVE_DESTINATION_SHA256,lowerDigest=ARCHIVE_DESTINATION_LOWER_SHA256){
 if(typeof value!=="string"||value.length>200)return null;
 const cleaned=value.trim().replace(/\/+$/,"").replace(/\.git$/i,"");
 const candidates=[...new Set([value,cleaned,cleaned+"-"])];
 for(const v of candidates){
  if(!/^[A-Za-z0-9-]+\/[A-Za-z0-9_.-]+$/.test(v))continue;
  const raw=await hash(encoder.encode(v)),lower=await hash(encoder.encode(v.toLowerCase()));
  if(raw===ARCHIVE_RENAMED_SHA256||lower===ARCHIVE_RENAMED_LOWER_SHA256)return v;
  if(raw===exactDigest||lower===lowerDigest)return exactDigest===ARCHIVE_DESTINATION_SHA256&&v.endsWith("-")?v.slice(0,-1):v;
 }
 return null;
}
export async function prepareArchiveEnv(env){
 if(!ready(env))return env;
 const value=await normalizeArchiveDestination(env.ARCHIVE_REPOSITORY);
 return {...env,archiveDestinationVerified:value!==null,ARCHIVE_REPOSITORY:value??env.ARCHIVE_REPOSITORY,archiveDestinationAlternate:value?(value.endsWith("-")?value.slice(0,-1):value+"-"):null,archiveRepositoryIdDigest:ARCHIVE_REPOSITORY_ID_SHA256};
}
export const quotaBoundaryConfigured=e=>!!(e?.QUOTA_COORDINATOR||e?.YOUTUBE_QUOTA_PROJECT_ID||e?.ARCHIVE_GITHUB_TOKEN||e?.ARCHIVE_REPOSITORY||e?.YOUTUBE_QUOTA_CONSOLE_OBSERVATION||e?.YOUTUBE_QUOTA_PILOT_AUTHORIZATION||e?.QUOTA_DISPATCH_ENABLED!==undefined);
export const ready=e=>typeof e?.ARCHIVE_GITHUB_TOKEN==="string"&&e.ARCHIVE_GITHUB_TOKEN.length>0&&/^[A-Za-z0-9-]+\/[A-Za-z0-9_.-]+$/.test(e.ARCHIVE_REPOSITORY??"");
function quotaStub(env){
 const ns=env?.QUOTA_COORDINATOR;
 need(ns&&typeof ns.idFromName==="function"&&typeof ns.get==="function","quota_coordinator_unavailable");
 const stub=ns.get(ns.idFromName(QUOTA_COORDINATOR_NAME));
 need(stub&&typeof stub.fetch==="function","quota_coordinator_unavailable");
 return stub;
}
export async function callFullScheduledTick(env){
 const stub=quotaStub(env),res=await stub.fetch(new Request("https://quota.internal/full-scheduled",{method:"POST"}));
 let result;try{result=await res.json()}catch{throw Error("full_scheduled_invalid_response")}
 need(res.ok&&["idle","blocked","verified","deferred"].includes(result?.state),"full_scheduled_failed");
 return result;
}
async function quotaCall(env,path,body){
 const stub=quotaStub(env);
 const req=new Request("https://quota.internal"+path,{method:body===undefined?"GET":"POST",headers:body===undefined?{}:{"content-type":"application/json"},body:body===undefined?undefined:JSON.stringify(body)});
 const res=await stub.fetch(req);
 let result;
 try{result=await res.json()}catch{throw new Error("quota_coordinator_invalid_response")}
 if(!res.ok)throw new Error(typeof result?.error==="string"&&/^[a-z0-9_]+$/.test(result.error)?result.error:"quota_coordinator_failed");
 return result;
}
// Internal OAuth owner-channel lookup shares the same durable executor lease as transfers.
// The no-snapshot bootstrap exception is limited by the coordinator and never authorizes captions.
export async function coordinatedOwnerStatus(env,lookup,clock=Date.now){
 if(!quotaBoundaryConfigured(env))return lookup(Infinity);
 const operationId="oauth-bootstrap-"+crypto.randomUUID(), projectId=env.YOUTUBE_QUOTA_PROJECT_ID;
 let started=false,reserved=false;
 try{
  const ticket=await quotaCall(env,"/reserve-bootstrap",{operationId,projectId});
  need(ticket.operationId===operationId&&ticket.clientId==="youtube-archive-oauth-bootstrap"&&ticket.projectId===projectId&&ticket.reservedUnits===20&&ticket.status==="reserved","bootstrap_reservation_invalid");
  reserved=true;const deadline=Date.parse(ticket.expiresUtc);need(Number.isFinite(deadline)&&deadline>clock(),"bootstrap_ticket_expired");
  const start=await quotaCall(env,"/started",{operationId,projectId});
  need(start.operationId===operationId&&start.status==="started"&&start.newlyStarted===true,"bootstrap_start_not_granted");started=true;
  const result=await lookup(deadline);
  if(result==="owner_api_error")await quotaCall(env,"/unknown",{operationId});
  else await quotaCall(env,"/success",{operationId});
  return result;
 }catch{
  try{if(started)await quotaCall(env,"/unknown",{operationId});else if(reserved)await quotaCall(env,"/close-unused",{operationId,proof:"source_not_started"});}catch{}
  return "owner_api_error";
 }
}
export const archiveTools=[
 {name:"youtube_cloud_archive_status",description:"Check private archive configuration, maintenance and shared YouTube project quota state; returns no subtitle text.",inputSchema:{type:"object",properties:{},additionalProperties:false},annotations:{readOnlyHint:true,destructiveHint:false,openWorldHint:true}},
 {name:"youtube_cloud_archive_quota_observe",description:"Record a fresh YouTube Data API quota observation copied from Google Cloud Console by the owner or an explicitly authorized agent who actually inspected the owner's Console. Record the correct observer provenance; the exact observation must also match a separately configured administrative attestation. Do not invent a value. Enter the exact configured Google Cloud project ID, observation time, daily limit and current usage. The project ID must match the Worker-side YOUTUBE_QUOTA_PROJECT_ID binding. This separate owner-authorized action does not make YouTube API calls. Cloud Monitoring input is not enabled until its exact metric is verified.",inputSchema:{type:"object",properties:{projectId:{type:"string"},observedUtc:{type:"string"},limitUnits:{type:"integer"},usedUnits:{type:"integer"},confirm:{type:"string",enum:["owner-observed-google-cloud-console","owner-authorized-agent-observed-google-cloud-console"]}},required:["projectId","observedUtc","limitUnits","usedUnits","confirm"],additionalProperties:false},annotations:{readOnlyHint:false,destructiveHint:false,openWorldHint:false}},
 {name:"youtube_cloud_archive_one",description:"After explicit owner acceptance and fresh attested shared quota, execute one exact administratively authorized public Russian ASR pilot. A p3-download operation stores a deletable asset directly in the owner's private GitHub repository. A separately authorized deterministic p3-inspect operation returns bounded track metadata only, never caption content or destination writes. No computer, no caption text in tool output, no retries or bulk.",inputSchema:{type:"object",properties:{videoId:{type:"string"},trackSha256:{type:"string"},operation:{type:"string"},sourceExpiresUtc:{type:"string"}},required:["videoId","trackSha256","operation","sourceExpiresUtc"],additionalProperties:false},annotations:{readOnlyHint:false,destructiveHint:false,openWorldHint:true}},
 {name:"youtube_cloud_archive_consent_revoke",description:"Revoke this owner grant’s consent to cloud-caption transfer. Stops new transfers and causes scheduled cleanup of the pilot bound to this grant. Does not revoke Google OAuth; use the separate scoped purge for immediate deletion.",inputSchema:{type:"object",properties:{confirm:{type:"string",enum:["revoke-cloud-transfer-consent"]}},required:["confirm"],additionalProperties:false},annotations:{readOnlyHint:false,destructiveHint:true,openWorldHint:false}},
 {name:"youtube_cloud_archive_authorization_revoke",description:"Only on an explicit owner request to revoke Google authorization for the shared Google Cloud project. This can revoke other registered clients, including T-Invest. Stops new archive transfers and schedules deletion of the bound pilot. Does not delete YouTube videos. An uncertain Google result is reported, not retried.",inputSchema:{type:"object",properties:{confirm:{type:"string",enum:["revoke-google-project-authorization"]}},required:["confirm"],additionalProperties:false},annotations:{readOnlyHint:false,destructiveHint:true,openWorldHint:true}},
 {name:"youtube_cloud_archive_purge",description:"Delete only the verified identity of the requested cloud pilot generation and caption asset, not the YouTube video. Owner deletion request only; generation 1, 2 or 3 is required if multiple exist.",inputSchema:{type:"object",properties:{confirm:{type:"string",enum:["delete-cloud-pilot"]},generation:{type:"integer",enum:[1,2,3]}},required:["confirm"],additionalProperties:false},annotations:{readOnlyHint:false,destructiveHint:true,openWorldHint:true}}
];
async function bytes(res,max=LIMIT){
 const n=res.headers.get("content-length");if(n!==null)need(/^\d+$/.test(n)&&+n>0&&+n<=max,"invalid_length");
 need(res.body,"missing_body");const reader=res.body.getReader(),parts=[];let len=0;
 try{for(;;){const {done,value}=await reader.read();if(done)break;len+=value.byteLength;need(len<=max,"body_too_large");parts.push(value)}}catch(e){try{await reader.cancel()}catch{};throw e}
 need(len>0&&(!n||+n===len),"incomplete_body");const all=new Uint8Array(len);let offset=0;for(const v of parts){all.set(v,offset);offset+=v.byteLength}return all;
}
export function validateSrt(raw,duration=18000){
 const s=new TextDecoder("utf-8",{fatal:true}).decode(raw).replace(/^\uFEFF/,"").replace(/\r\n/g,"\n").trim();
 need(!s.includes("\0"),"invalid_srt");const blocks=s.split(/\n[ \t]*\n+/);let previous=-1;
 const ms=m=>((+m[1]*3600+ +m[2]*60+ +m[3])*1000+ +m[4]);
 for(const block of blocks){const lines=block.split("\n"),m=lines[1]?.match(/^(\d{2}):([0-5]\d):([0-5]\d),(\d{3}) --> (\d{2}):([0-5]\d):([0-5]\d),(\d{3})$/);need(/^\d+$/.test(lines[0])&&m&&lines.slice(2).join("").trim(),"invalid_srt");const a=ms(m),b=ms(m.slice(4));need(a>=previous&&b>a&&b<=duration,"invalid_timing");previous=a}
 return blocks.length;
}
function github(env,fetcher){
 need(ready(env),"archive_not_configured");need(env.archiveDestinationVerified!==false,"archive_repository_configuration_mismatch");let path="/repos/"+env.ARCHIVE_REPOSITORY;const owner=env.ARCHIVE_REPOSITORY.split("/")[0];
 const headers={Authorization:"Bearer "+env.ARCHIVE_GITHUB_TOKEN,Accept:"application/vnd.github+json","X-GitHub-Api-Version":"2022-11-28","User-Agent":"owner-cloud-archive"};
 const request=async(url,method="GET",body,accept,missing=false)=>{
  const h={...headers};if(accept)h.Accept=accept;if(body!==undefined)h["Content-Type"]=body instanceof Uint8Array?"application/octet-stream":"application/json";
  const res=await fetcher(url,{method,headers:h,body:body===undefined?undefined:body instanceof Uint8Array?body:JSON.stringify(body),redirect:"manual"});
  if(missing&&res.status===404)return null;need(res.ok,"github_"+method.toLowerCase()+"_"+res.status);return res;
 };
 const api=async(p,m="GET",b,missing=false)=>{const r=await request("https://api.github.com"+p,m,b,undefined,missing);return !r||r.status===204?null:r.json()};
 const probe=async(stage,p)=>{try{return await api(p)}catch(e){const m=/^github_get_(\d{3})$/.exec(e?.message??"");throw new Error("github_"+stage+"_"+(m?m[1]:"unavailable"))}};
 return {get path(){return path},async check(){
   const eq=(a,b)=>typeof a==="string"&&typeof b==="string"&&a.toLowerCase()===b.toLowerCase();
   const u=await probe("identity","/user");need(eq(u?.login,owner),"github_token_owner_mismatch");
   let name=env.ARCHIVE_REPOSITORY,r;path="/repos/"+name;
   try{r=await probe("repository",path)}catch(e){
    if(e?.message!=="github_repository_404"||env.archiveDestinationVerified!==true||!env.archiveDestinationAlternate)throw e;
    name=env.archiveDestinationAlternate;path="/repos/"+name;
    r=await probe("repository",path);
   }
   need(eq(r?.full_name,name)&&r.private===true&&eq(r.owner?.login,owner)&&r.permissions?.push===true,"archive_repository_access_mismatch");
   if(env.archiveDestinationVerified===true)need(Number.isSafeInteger(r.id)&&await hash(encoder.encode(String(r.id)))===env.archiveRepositoryIdDigest,"archive_repository_identity_mismatch");
   const c=await probe("collaborators",path+"/collaborators?per_page=100&affiliation=all");
   need(Array.isArray(c)&&c.length>=1&&c.length<100&&c.some(x=>eq(x?.login,owner)),"archive_collaborator_inventory_invalid");
    const approved=await Promise.all(c.map(async x=>eq(x?.login,owner)||eq(x?.login,"donshoute-lang")||(typeof x?.login==="string"&&await hash(encoder.encode(x.login.toLowerCase()))===ARCHIVE_APPROVED_COLLABORATOR_SHA256)));
    need(approved.every(Boolean),"archive_collaborator_not_approved");
   need(/^[A-Za-z0-9_.-]+$/.test(r.default_branch),"unexpected_default_branch");return r.default_branch},
 async releases(){
  // Full archive drafts may grow well beyond a single 100-item page.
  // Only legacy pilot records are returned; unrelated/full-archive drafts
  // are never inspected as pilot assets or purged by the legacy maintenance.
  // Use fixed same-repository page numbers; never follow an arbitrary URL.
  const seen=new Set(),pilots=[];
  for(let page=1;page<=100;page++){
   const rows=await probe("release_list",path+"/releases?per_page=100"+(page===1?"":"&page="+page));
   need(Array.isArray(rows)&&rows.length<=100,"release_inventory_incomplete");
   for(const r of rows){
    need(Number.isSafeInteger(r?.id)&&r.id>0&&!seen.has(r.id),"release_inventory_incomplete");
    seen.add(r.id);
    let marked=false;try{marked=JSON.parse(r.body)?.schema===MARK}catch{}
    if(PILOT_TAGS.includes(r.tag_name)||PILOT_TAGS.includes(r.name)||marked)pilots.push(r);
   }
   if(rows.length<100)return pilots;
  }
  throw Error("release_inventory_incomplete");
 },
 async readRelease(rid){need(Number.isSafeInteger(rid)&&rid>0,"release_identity");return api(path+"/releases/"+rid,"GET",undefined,true)},
 async readClaim(tag=TAG){need(PILOT_TAGS.includes(tag),"invalid_pilot_generation");const r=await request("https://api.github.com"+path+"/git/ref/tags/"+tag,"GET",undefined,undefined,true);if(r===null)return null;const ref=await r.json();need(ref?.ref==="refs/tags/"+tag&&ref.object?.type==="commit"&&/^[a-f0-9]{40}$/.test(ref.object?.sha),"pilot_claim_identity_unverified");return ref.object.sha},
 async requireUnclaimed(tag=TAG){need(await this.readClaim(tag)===null,"existing_pilot_claim_reconcile")},
 async claim(branch,tag=TAG){need(PILOT_TAGS.includes(tag),"invalid_pilot_generation");const r=await api(path+"/git/ref/heads/"+encodeURIComponent(branch));need(/^[a-f0-9]{40}$/.test(r?.object?.sha),"branch_identity");const made=await api(path+"/git/refs","POST",{ref:"refs/tags/"+tag,sha:r.object.sha});need(made?.ref==="refs/tags/"+tag&&made.object?.sha===r.object.sha,"claim_unverified")},
 async create(meta,tag=TAG){need(PILOT_TAGS.includes(tag),"invalid_pilot_generation");const r=await api(path+"/releases","POST",{tag_name:tag,name:tag,draft:true,body:JSON.stringify(meta)});need(r?.tag_name===tag&&r.name===tag&&r.body===JSON.stringify(meta)&&r.draft===true&&Number.isSafeInteger(r.id)&&r.id>0,"release_identity");return r.id},
 async update(rid,meta,tag=TAG){
  need(PILOT_TAGS.includes(tag),"invalid_pilot_generation");const body=JSON.stringify(meta),endpoint=path+"/releases/"+rid;
  const matches=r=>r?.id===rid&&r.tag_name===tag&&r.name===tag&&r.draft===true&&r.body===body;
  // Preserve the draft's identity explicitly; a body-only PATCH can produce an untagged draft.
  const r=await api(endpoint,"PATCH",{tag_name:tag,name:tag,draft:true,body});need(matches(r),"release_update_unverified");
  need(matches(await api(endpoint)),"release_readback_unverified");
 },
 async assets(rid){const a=await api(path+"/releases/"+rid+"/assets?per_page=100");need(Array.isArray(a)&&a.length<=1,"unexpected_assets");return a},
 async upload(rid,raw){return (await request("https://uploads.github.com"+path+"/releases/"+rid+"/assets?name=caption.srt","POST",raw)).json()},
 async readback(aid){const r=await fetcher("https://api.github.com"+path+"/releases/assets/"+aid,{headers:{...headers,Accept:"application/octet-stream"},redirect:"manual"});if(r.status===200)return bytes(r);need(r.status===302,"asset_readback_failed");const u=new URL(r.headers.get("location"));need(u.protocol==="https:"&&["release-assets.githubusercontent.com","objects.githubusercontent.com","github-releases.githubusercontent.com"].includes(u.hostname)&&!u.username&&!u.password&&!u.port,"asset_redirect_denied");const body=await fetcher(u,{redirect:"manual"});need(body.status===200,"asset_readback_failed");return bytes(body)},
 // Full-archive operation transport: the random durable operation ID is the
 // claim namespace. Pilot tags, releases and assets are never selected here.
 fullOperation(operationId){
  need(typeof operationId==="string"&&FULL_QUEUE_OPERATION.test(operationId),"full_destination_operation_invalid");
  const tag="archive-full-v1-"+operationId.slice("archive-q-".length),ref="refs/tags/"+tag;
  const refPath=()=>path+"/git/ref/tags/"+tag;
  const positive=n=>Number.isSafeInteger(n)&&n>0;
  const readClaim=async()=>{const r=await api(refPath(),"GET",undefined,true);if(r===null)return null;
   need(r?.ref===ref&&r.object?.type==="commit"&&/^[a-f0-9]{40}$/.test(r.object.sha),"full_destination_claim_identity");return r.object.sha};
  const match=(r,rid,body)=>r?.id===rid&&positive(rid)&&r.tag_name===tag&&r.name===tag&&r.draft===true&&r.prerelease===false&&r.body===body;
  const releasePath=rid=>{need(positive(rid),"full_destination_release_identity");return path+"/releases/"+rid};
  const verifyRelease=async(rid,body)=>{need(match(await api(releasePath(rid)),rid,body),"full_destination_release_readback");};
  const self=this;
  return {
   async claim(branch){
    need(await readClaim()===null,"full_destination_claim_exists");
    need(typeof branch==="string"&&/^[A-Za-z0-9_.-]+$/.test(branch),"full_destination_branch_invalid");
    const b=await api(path+"/git/ref/heads/"+encodeURIComponent(branch));
    need(b?.ref==="refs/heads/"+branch&&b.object?.type==="commit"&&/^[a-f0-9]{40}$/.test(b.object.sha),"full_destination_branch_identity");
    const sha=b.object.sha,made=await api(path+"/git/refs","POST",{ref,sha});
    need(made?.ref===ref&&made.object?.type==="commit"&&made.object.sha===sha&&await readClaim()===sha,"full_destination_claim_unverified");
    return sha;
   },
   async verifyClaim(sha){need(await readClaim()===sha,"full_destination_claim_changed")},
   async create(body){need(typeof body==="string"&&body.length<=4096,"full_destination_metadata_invalid");
    const r=await api(path+"/releases","POST",{tag_name:tag,name:tag,draft:true,prerelease:false,body});
    need(match(r,r?.id,body),"full_destination_release_identity");await verifyRelease(r.id,body);return r.id;},
   verifyRelease,
   // Draft releases may not be returned by the published-tag lookup.
   // Scan the exact repository inventory, never arbitrary URLs or tags.
   async findRelease(){
    const seen=new Set();let found=null;
    for(let page=1;page<=100;page++){
     const rows=await probe("release_list",path+"/releases?per_page=100"+(page===1?"":"&page="+page));
     need(Array.isArray(rows)&&rows.length<=100,"full_destination_inventory_incomplete");
     for(const r of rows){
      need(positive(r?.id)&&!seen.has(r.id),"full_destination_inventory_incomplete");seen.add(r.id);
      if(r.tag_name===tag||r.name===tag){
       need(!found&&typeof r.body==="string"&&match(r,r.id,r.body),"full_destination_release_identity");
       found={id:r.id,body:r.body};
      }
     }
     if(rows.length<100)return found;
    }
    throw Error("full_destination_inventory_incomplete");
   },
   async readRelease(rid){const r=await api(releasePath(rid),"GET",undefined,true);if(r===null)return null;
    need(typeof r.body==="string"&&match(r,rid,r.body),"full_destination_release_identity");return r.body},
   async assetMeta(aid){need(positive(aid),"full_destination_asset_identity");return api(path+"/releases/assets/"+aid,"GET",undefined,true)},
   async removeAsset(rid,body,aid){await verifyRelease(rid,body);const assets=await self.assets(rid);
    need(assets.length===1&&assets[0].id===aid,"full_destination_asset_identity");await self.deleteAsset(aid);
    need((await self.assets(rid)).length===0,"full_destination_asset_absence_unverified")},
   async removeRelease(rid,body){await verifyRelease(rid,body);need((await self.assets(rid)).length===0,"full_destination_release_not_empty");await self.deleteRelease(rid)},
   async assets(rid){const rows=await self.assets(rid);return rows},
   async upload(rid,raw){need(positive(rid),"full_destination_release_identity");return self.upload(rid,raw)},
   async readback(aid){need(positive(aid),"full_destination_asset_identity");return self.readback(aid)},
   async finish(rid,body){need(typeof body==="string"&&body.length<=4096,"full_destination_metadata_invalid");
    const r=await api(releasePath(rid),"PATCH",{tag_name:tag,name:tag,draft:true,prerelease:false,body});
    need(match(r,rid,body),"full_destination_release_identity");await verifyRelease(rid,body);
   }
  };
 },
 async deleteAsset(aid){await api(path+"/releases/assets/"+aid,"DELETE");need(await api(path+"/releases/assets/"+aid,"GET",undefined,true)===null,"asset_absence_unverified")},
 async deleteRelease(rid){await api(path+"/releases/"+rid,"DELETE");need(await api(path+"/releases/"+rid,"GET",undefined,true)===null,"release_absence_unverified")}
 };
}
// Trusted internal transport only. Production construction must call
// prepareArchiveEnv on its own Worker bindings, never accept MCP inputs.
// The existing exact repo ID, private visibility, token owner and collaborator
// checks apply before any mutation of a full archive operation.
export function createFullArchiveGitHubTransport(preparedEnv,fetcher=fetch){
 need(preparedEnv?.archiveDestinationVerified===true&&hex(preparedEnv.archiveRepositoryIdDigest),"full_destination_not_verified");
 const gh=github(preparedEnv,fetcher);
 return {check:()=>gh.check(),operation:op=>gh.fullOperation(op)};
}
function metaOf(r){let m;try{m=JSON.parse(r.body)}catch{};need(PILOT_TAGS.includes(r.tag_name)&&r.name===r.tag_name&&r.draft===true&&Number.isSafeInteger(r.id)&&r.id>0&&m?.schema===MARK&&Number.isFinite(Date.parse(m.expiresUtc))&&["intent","verified"].includes(m.phase)&&validId(m.videoId)&&hex(m.trackSha256)&&(m.consentGrantSha256===undefined||hex(m.consentGrantSha256))&&(r.tag_name===TAG?m.generation===undefined:m.generation===generationOf(r.tag_name)&&hex(m.operationSha256)&&hex(m.consentGrantSha256))&&(r.tag_name!==TAG3||m.phase!=="verified"||Number.isSafeInteger(m.assetId)&&m.assetId>0&&Number.isSafeInteger(m.size)&&m.size>0&&hex(m.sha256)&&Number.isSafeInteger(m.cues)&&m.cues>0),"unexpected_pilot_release");return m}
function inventory(rows){need(rows.length<=PILOT_TAGS.length&&new Set(rows.map(r=>r.tag_name)).size===rows.length&&new Set(rows.map(r=>r.id)).size===rows.length,"ambiguous_release");return rows.map(r=>({r,m:metaOf(r)}))}
function currentPhase(rows){const current=[...rows].sort((a,b)=>generationOf(b.r.tag_name)-generationOf(a.r.tag_name))[0];return current?.m.phase??"not_uploaded"}
// Next generation is separately authorized and bound to the original claim and draft. This never resolves a quota lease.
async function destinationFor(gh,activation,env,request,now){
 const rows=inventory(await gh.releases()),d=activation?.destination;
 if(!d){need(rows.length===0,"existing_pilot_reconcile");await gh.requireUnclaimed(TAG);await gh.requireUnclaimed(TAG2);await gh.requireUnclaimed(TAG3);return TAG}
 if(d.generation===3){
  need(isSequentialArchivePolicy(configuredArchivePolicy(env)),"sequential_policy_required");
  need(!rows.some(x=>x.r.tag_name===TAG3),"existing_pilot_reconcile");
  const previous=rows.find(x=>x.r.tag_name===TAG2);
  need(previous&&previous.r.id===d.previousReleaseId&&previous.m.phase==="verified"&&await hash(encoder.encode(previous.r.body))===d.previousReleaseBodySha256,"previous_release_identity_mismatch");
  need(Number.isSafeInteger(previous.m.size)&&previous.m.size>0&&hex(previous.m.sha256)&&Number.isSafeInteger(previous.m.cues)&&previous.m.cues>0&&Date.parse(previous.m.expiresUtc)>now+DAY,"previous_release_not_retained");
  const reread=await gh.readRelease(previous.r.id);
  need(reread?.id===previous.r.id&&reread.tag_name===TAG2&&reread.name===TAG2&&reread.draft===true&&reread.body===previous.r.body,"previous_release_identity_mismatch");
  need(await gh.readClaim(TAG2)===d.previousClaimSha,"previous_claim_identity_mismatch");
  need(await archivePilotConsentState(env,env.YOUTUBE_OWNER_CHANNEL_ID,previous.m.consentGrantSha256,()=>now,true)==="accepted","previous_copy_consent_not_verified");
  const previousAssets=await gh.assets(previous.r.id),asset=previousAssets[0];
  need(previousAssets.length===1&&asset.id===d.previousAssetId&&asset.name==="caption.srt"&&asset.state==="uploaded"&&asset.size===previous.m.size&&asset.digest==="sha256:"+previous.m.sha256,"previous_asset_identity_mismatch");
  const legacy=rows.find(x=>x.r.tag_name===TAG);
  if(legacy)need(legacy.m.phase==="intent"&&(await gh.assets(legacy.r.id)).length===0,"legacy_release_has_assets");
  if(request)need(!rows.some(x=>x.m.videoId===request.videoId),"archive_video_already_retained");
  await gh.requireUnclaimed(TAG3);return TAG3;
 }
 need(!rows.some(x=>x.r.tag_name===TAG2||x.r.tag_name===TAG3),"existing_pilot_reconcile");
 need(await gh.readClaim(TAG)===d.legacyClaimSha,"legacy_claim_identity_mismatch");
 const old=rows.find(x=>x.r.tag_name===TAG);
 if(old){need(old.r.id===d.legacyReleaseId&&old.m.phase==="intent"&&await hash(encoder.encode(old.r.body))===d.legacyReleaseBodySha256,"legacy_release_identity_mismatch");need((await gh.assets(old.r.id)).length===0,"legacy_release_has_assets")}
 else need(await gh.readRelease(d.legacyReleaseId)===null,"legacy_release_absence_unverified");
 await gh.requireUnclaimed(TAG2);await gh.requireUnclaimed(TAG3);return TAG2;
}
const nativeAsrKind=kind=>kind==="ASR"||kind==="asr";
async function trackDiagnostics(items,selectedSha256){
 const rejected={language:0,kind:0,status:0,draft:0},tracks=[];let selectedTrackPresent=false;
 for(const x of items){
  const s=x.snippet,trackSha256=await hash(encoder.encode(x.id));
  if(trackSha256===selectedSha256)selectedTrackPresent=true;
  if(s.language!=="ru")rejected.language++;if(!nativeAsrKind(s.trackKind))rejected.kind++;
  if(s.status!=="serving")rejected.status++;if(s.isDraft)rejected.draft++;
  if(tracks.length<10)tracks.push({trackSha256,language:typeof s.language==="string"&&/^[A-Za-z0-9-]{1,64}$/.test(s.language)?s.language:null,trackKind:["ASR","asr","standard","forced"].includes(s.trackKind)?s.trackKind:null,status:["serving","syncing","failed"].includes(s.status)?s.status:null,isDraft:s.isDraft});
 }
 return {totalTracks:items.length,selectedTrackPresent,rejected,tracks,truncated:items.length>tracks.length};
}
async function source(fetcher,token,channel,a,deadline,clock,consent,beforeDownload,journal,expectedDurationSeconds=18,metadataOnly=false){
 let used=0;const steps=[];
 const get=async(path,params,cost,raw=false)=>{
  await consent();need(clock()<deadline&&used+cost<=291,"quota_ticket_expired_or_exhausted");
  const kind=raw?"caption_content":path,ordinal=steps.length+1;
  const opened=await journal("/source-open",{kind,ordinal});
  need(opened.newlyOpened===true&&opened.ordinal===ordinal&&opened.kind===kind&&opened.units===cost,"source_journal_open_unverified");
  await consent();need(clock()<deadline,"quota_ticket_expired_or_exhausted");used+=cost;
  const u=new URL(path,"https://www.googleapis.com/youtube/v3/");for(const [k,v] of Object.entries(params))if(v!==undefined)u.searchParams.set(k,String(v));
  const r=await fetcher(u,{method:"GET",headers:{authorization:token,accept:raw?"*/*":"application/json","accept-encoding":"identity"},redirect:"manual"});
  need(r.status===200,"youtube_http_"+r.status);
  let body;
  if(raw){need(!/html|json|xml/i.test(r.headers.get("content-type")??""),"unexpected_caption_type");body=await bytes(r)}else body=await r.json();
  const completed=await journal("/source-complete",{kind,ordinal,httpStatus:200});
  need(completed.ordinal===ordinal&&completed.kind===kind&&completed.units===cost&&completed.startedUtc===opened.startedUtc&&completed.httpStatus===200&&typeof completed.completedUtc==="string","source_journal_completion_unverified");
  steps.push({kind,units:cost,httpStatus:200,startedUtc:opened.startedUtc,completedUtc:completed.completedUtc});
  return body;
 };
 let pt,owned=false;for(let i=0;i<20;i++){const x=await get("channels",{part:"id",mine:true,maxResults:50,pageToken:pt},1);if(x.items?.some(v=>v.id===channel)){owned=true;break}pt=x.nextPageToken;if(!pt)break}need(owned,"owner_mismatch");
 const v=await get("videos",{part:"snippet,status,contentDetails",id:a.videoId,fields:"items(id,snippet(channelId),status(privacyStatus),contentDetails(duration))"},1);need(v.items?.length===1&&v.items[0].id===a.videoId&&v.items[0].snippet?.channelId===channel&&v.items[0].status?.privacyStatus==="public","public_pilot_video_changed");
 const duration=v.items[0].contentDetails?.duration;
 need(typeof duration==="string"&&/^PT(?=\d)(?:\d+H)?(?:\d+M)?(?:\d+S)?$/.test(duration)&&duration.length<=32,"invalid_video_duration");
 const durationMatches=expectedDurationSeconds===681?["PT11M21S","PT681S"].includes(duration):expectedDurationSeconds===60?["PT1M","PT60S"].includes(duration):duration===`PT${expectedDurationSeconds}S`;
 if(!durationMatches){
  // Fully received, journaled metadata; do not initiate a caption list or content request.
  return {terminalNoContent:true,evidence:{outcome:"public_pilot_duration_changed",steps},candidate:null,eligibleTrackCount:0,used};
 }
 const t=await get("captions",{part:"id,snippet",videoId:a.videoId},50);need(Array.isArray(t.items)&&t.items.length<=1000,"invalid_tracks");const seen=new Set(),found=[];
 for(const x of t.items){const s=x.snippet;need(/^[A-Za-z0-9_-]{1,200}$/.test(x.id)&&!seen.has(x.id)&&s?.videoId===a.videoId&&typeof s.isDraft==="boolean","track_identity");seen.add(x.id);if(s.language==="ru"&&nativeAsrKind(s.trackKind)&&s.status==="serving"&&!s.isDraft)found.push(x.id)}
 const candidate=found.length===1?{trackSha256:await hash(encoder.encode(found[0])),operation:"p3-download-"+(await hash(encoder.encode(a.videoId+":"+found[0]))).slice(0,32)}:null;
 if(metadataOnly){
  // A distinct quota-coordinated diagnostic can never reach content or a destination write.
  return {terminalNoContent:true,evidence:{outcome:"metadata_inspected",steps},candidate,eligibleTrackCount:found.length,diagnostics:await trackDiagnostics(t.items,a.trackSha256),used};
 }
 if(!candidate||candidate.trackSha256!==a.trackSha256||candidate.operation!==a.operation){
  // Every attempted metadata response has been fully read and parsed.
  // No content request or GitHub claim is reached on this branch.
  return {terminalNoContent:true,evidence:{outcome:"selected_track_changed",steps},candidate,eligibleTrackCount:found.length,used};
 }
 await beforeDownload();
 const raw=await get("captions/"+found[0],{tfmt:"srt"},200,true);return {raw,cues:validateSrt(raw,expectedDurationSeconds*1000),used,sourceTrackKind:t.items.find(x=>x.id===found[0]).snippet.trackKind};
}
function pacificDay(t){return new Intl.DateTimeFormat("en-CA",{timeZone:"America/Los_Angeles",year:"numeric",month:"2-digit",day:"2-digit"}).format(new Date(t))}
export function validateRequest(a,now){
 need(a&&Object.keys(a).length===4&&validId(a.videoId)&&hex(a.trackSha256)&&/^p3-(?:download|inspect)-[a-f0-9]{32}$/.test(a.operation),"invalid_archive_request");
 const sourceExpiry=Date.parse(a.sourceExpiresUtc);
 need(Number.isFinite(sourceExpiry)&&sourceExpiry>now+DAY,"source_evidence_expired");
 return {expiresUtc:new Date(Math.min(sourceExpiry,now+7*DAY)).toISOString(),metadataOnly:a.operation.startsWith("p3-inspect-")};
}
export async function cloudCall(name,a,token,channel,env,fetcher=fetch,clock=Date.now){
 need(/^UC[A-Za-z0-9_-]{22}$/.test(channel??""),"owner_grant_required");
 if(name==="youtube_cloud_archive_status"&&!ready(env))return {configured:false,dispatch:false};
 if(name==="youtube_cloud_archive_consent_revoke"){
  need(a&&Object.keys(a).length===1&&a.confirm==="revoke-cloud-transfer-consent","revoke_confirmation_required");
  return revokeArchiveConsent(env,channel,env.archiveConsentGrantId);
 }
 const gh=github(env,fetcher),now=clock();
 const consent=()=>verifyArchiveConsent(env,channel,env.archiveConsentGrantId,clock);
 if(name==="youtube_cloud_archive_status"){
  await gh.check();
  const rows=inventory(await gh.releases());
  const heartbeat=Number(await env.OAUTH_KV.get(HEART));
  const maintenanceHealthy=heartbeat>now-20*60000&&heartbeat<=now;
  let quota;
  try{quota=await quotaCall(env,"/status")}catch(e){
   return {configured:true,maintenanceHealthy,phase:currentPhase(rows),dispatch:false,quotaCoordinatorConfigured:false,quotaCoordinatorError:/^[a-z0-9_]+$/.test(e?.message??"")?e.message:"quota_coordinator_unavailable"};
  }
  let ownerConsentVerified=false;try{ownerConsentVerified=await consent()}catch{}
  const snapshot=quota.snapshot;
  const projectConfigured=typeof env.YOUTUBE_QUOTA_PROJECT_ID==="string"&&/^[a-z][a-z0-9-]{4,28}[a-z0-9]$/.test(env.YOUTUBE_QUOTA_PROJECT_ID);
  const snapshotProjectMatches=!!snapshot&&snapshot.projectIdentityMatches===true&&snapshot.projectId===env.YOUTUBE_QUOTA_PROJECT_ID;
  const observed=Date.parse(snapshot?.observedUtc??"");
  const snapshotFresh=!!snapshot&&snapshot.independentlyAttested===true&&snapshotProjectMatches&&Number.isFinite(observed)&&observed<=now&&now-observed<=QUOTA_SNAPSHOT_MAX_AGE_MS&&quota.pacificDay===pacificDay(now);
  const activation=pilotAuthorization(env,now);
  let destinationError=null;
  if(activation&&maintenanceHealthy&&ownerConsentVerified&&projectConfigured&&!quota.activeLease&&snapshotFresh&&env.QUOTA_DISPATCH_ENABLED==="true"&&activation.quotaObservedUtc===snapshot.observedUtc){try{await destinationFor(gh,activation,env,undefined,now)}catch(e){destinationError=/^[a-z0-9_]+$/.test(e?.message??"")?e.message:"destination_unverified"}}
  return {
   configured:true,
   ownerConsentVerified,
   maintenanceHealthy,
   phase:currentPhase(rows),
   dispatch:env.ARCHIVE_CONSENT_POLICY_VERSION===FULL_ARCHIVE_POLICY.version?"full_archive_runtime_not_ready":!maintenanceHealthy?"maintenance_blocked":env.QUOTA_DISPATCH_ENABLED!=="true"?"all_client_coverage_unverified":!ownerConsentVerified?"owner_consent_required":!projectConfigured?"quota_project_identity_unverified":rows.length&&!activation?.destination?"existing_pilot_reconcile":quota.activeLease?"quota_lease_busy":!snapshotFresh?"quota_observation_required":!activation||activation.quotaObservedUtc!==snapshot.observedUtc?"pilot_authorization_required":destinationError??"ready",
   quotaCoordinatorConfigured:true,
   quota:{
    pacificDay:quota.pacificDay,
    projectConfigured,
    snapshotProjectMatches,
    independentlyAttested:snapshot?.independentlyAttested===true,
    observedUtc:snapshot?.observedUtc??null,
    snapshotFresh,
    limitUnits:snapshot?.limitUnits??null,
    consoleUsedUnits:snapshot?.consoleUsedUnits??null,
    effectiveUsedUnits:snapshot?.effectiveUsedUnits??null,
    chargedUnits:quota.chargedUnits,
    historicalDeferrals:await Promise.all((quota.historicalDeferrals??[]).map(async d=>({operationSha256:await hash(encoder.encode(d.operationId)),deferredUtc:d.deferredUtc,reason:d.reason,originalStatus:d.originalStatus,pacificDay:d.pacificDay,chargedUnits:Number(d.chargedUnits)}))),
    activeLease:quota.activeLease?{status:quota.activeLease.status,clientId:quota.activeLease.clientId,pacificDay:quota.activeLease.pacificDay,
     operationSha256:await hash(encoder.encode(quota.activeLease.operationId)),reservedUnits:quota.activeLease.reservedUnits??null,reservedUtc:quota.activeLease.reservedUtc??null,startedUtc:quota.activeLease.startedUtc??null,settledUtc:quota.activeLease.settledUtc??null,expiresUtc:quota.activeLease.expiresUtc??null,
     evidenceScope:quota.activeLease.sourceJournal?.length?"coordinator-source-journal":"ledger-transition-times-only",
     sourceJournal:quota.activeLease.sourceJournal??[]
    }:null
   }
  };
 }
 if(name==="youtube_cloud_archive_quota_observe"){
  need(ready(env),"archive_not_configured");
  need(typeof env.YOUTUBE_QUOTA_PROJECT_ID==="string"&&/^[a-z][a-z0-9-]{4,28}[a-z0-9]$/.test(env.YOUTUBE_QUOTA_PROJECT_ID),"quota_project_identity_unconfigured");
  need(a&&Object.keys(a).length===5&&["owner-observed-google-cloud-console","owner-authorized-agent-observed-google-cloud-console"].includes(a.confirm),"quota_console_confirmation_required");
  need(a.projectId===env.YOUTUBE_QUOTA_PROJECT_ID,"quota_project_id_mismatch");
   const source=a.confirm==="owner-observed-google-cloud-console"?"google_cloud_console":"google_cloud_console_owner_authorized_agent";
  const result=await quotaCall(env,"/observe",{
   ownerVerification:"owner_grant_verified",
   ownerPrincipal:channel,
   projectId:a.projectId,
    source,
   observedUtc:a.observedUtc,
   limitUnits:a.limitUnits,
   usedUnits:a.usedUnits
  });
  return {stored:true,source,...result};
 }
 if(name==="youtube_cloud_archive_purge"){need(a&&a.confirm==="delete-cloud-pilot"&&(Object.keys(a).sort().join(",")==="confirm"||(Object.keys(a).sort().join(",")==="confirm,generation"&&[1,2,3].includes(a.generation))),"delete_confirmation_required");await gh.check();return purge(gh,now,true,undefined,a.generation)}
 need(name==="youtube_cloud_archive_one","unknown_cloud_tool");
 need(env.ARCHIVE_CONSENT_POLICY_VERSION!==FULL_ARCHIVE_POLICY.version,"full_archive_runtime_not_ready");
 const x=validateRequest(a,now);
 if(x.metadataOnly)need(a.operation==="p3-inspect-"+(await hash(encoder.encode(a.videoId+":"+a.trackSha256))).slice(0,32),"inspection_identity_mismatch");
 await consent();
 need(env.QUOTA_DISPATCH_ENABLED==="true","all_client_coverage_unverified");
 const projectId=env.YOUTUBE_QUOTA_PROJECT_ID;
 need(typeof projectId==="string"&&/^[a-z][a-z0-9-]{4,28}[a-z0-9]$/.test(projectId),"quota_project_identity_unconfigured");
 const activation=pilotAuthorization(env,now);
 need(activation,"pilot_authorization_required");
 need(await pilotRequestDigest(a)===activation.requestSha256,"pilot_request_not_authorized");
 const noTrackSelection=a.trackSha256==="0".repeat(64);
 if(x.metadataOnly)need((activation.destination?.generation===2&&[23,40,60].includes(activation.expectedDurationSeconds)&&!noTrackSelection)||(activation.destination?.generation===3&&activation.expectedDurationSeconds===681&&noTrackSelection),"inspection_authorization_required");
 else need(!noTrackSelection,"archive_track_selection_required");
 const heartbeat=Number(await env.OAUTH_KV.get(HEART));need(heartbeat>now-20*60000&&heartbeat<=now,"maintenance_not_verified");
 const branch=await gh.check();const tag=await destinationFor(gh,activation,env,a,clock());
 const ticket=await quotaCall(env,"/reserve",{operationId:a.operation,clientId:QUOTA_CLIENT,units:QUOTA_UNITS,projectId});
 need(ticket.operationId===a.operation&&ticket.clientId===QUOTA_CLIENT&&ticket.projectId===projectId&&ticket.reservedUnits===QUOTA_UNITS&&ticket.status==="reserved","quota_operation_not_reservable");
 const deadline=Math.min(Date.parse(ticket.expiresUtc),Date.parse(activation.expiresUtc));
 let sourceStarted=false;
 try{
  need(ticket.snapshotObservedUtc===activation.quotaObservedUtc,"pilot_observation_changed");
  need(Number.isFinite(deadline)&&deadline>clock(),"quota_ticket_invalid");
  await consent();
  const consentGrantSha256=await bindArchivePilot(env,channel,env.archiveConsentGrantId);
  need(await archivePilotConsentState(env,channel,consentGrantSha256,clock)==="accepted","archive_google_verification_required");
  await consent();
  const meta={schema:MARK,phase:"intent",videoId:a.videoId,trackSha256:a.trackSha256,expiresUtc:x.expiresUtc,consentGrantSha256,...(tag!==TAG?{generation:generationOf(tag),operationSha256:await hash(encoder.encode(a.operation))}:{})};
  let rid;
  need(clock()<deadline,"pilot_authorization_expired");
  const start=await quotaCall(env,"/started",{operationId:a.operation,projectId});
  need(start.operationId===a.operation&&start.status==="started"&&start.newlyStarted===true,"source_start_not_granted");
  sourceStarted=true;
  const result=await source(fetcher,token,channel,a,deadline,clock,consent,async()=>{
   // Global lease already excludes competitors. Claim only after exact metadata
   // matches, still before any caption-content GET or upload.
   await consent();need(clock()<deadline,"pilot_authorization_expired");
   if(tag!==TAG)need(await destinationFor(gh,activation,env,a,clock())===tag,"pilot_generation_changed");
   const prior=inventory(await gh.releases());
   need(!prior.some(x=>x.r.tag_name===tag),"existing_pilot_reconcile");
   const priorIds=new Set(prior.map(x=>x.r.id));
   await gh.claim(branch,tag);
   await consent();rid=await gh.create(meta,tag);
   need(!priorIds.has(rid),"generation_release_identity_collision");
   if(tag!==TAG)need(rid!==(activation.destination.previousReleaseId??activation.destination.legacyReleaseId),"generation_release_identity_collision");
   need(clock()<deadline,"pilot_authorization_expired");
  },(route,body)=>quotaCall(env,route,{operationId:a.operation,projectId,...body}),activation.expectedDurationSeconds??18,x.metadataOnly);
  if(result.terminalNoContent){
   const settled=await quotaCall(env,"/terminal-no-content",{operationId:a.operation,projectId,evidence:result.evidence});
   need(settled.operationId===a.operation&&settled.status==="terminal_no_content"&&settled.chargedUnits===QUOTA_UNITS&&settled.unitsAttempted===result.used,"terminal_settlement_unverified");
   return {verified:false,sourceOutcome:result.evidence.outcome,unitsAttempted:result.used,reservedUnits:QUOTA_UNITS,eligibleTrackCount:result.eligibleTrackCount,currentCandidate:result.candidate,...(result.diagnostics?{diagnostics:result.diagnostics}:{})};
  }
  await quotaCall(env,"/success",{operationId:a.operation});
  const digest=await hash(result.raw);
  need(clock()<Date.parse(x.expiresUtc),"source_expired");
  await consent();
  const asset=await gh.upload(rid,result.raw);
  need(Number.isSafeInteger(asset?.id)&&asset.id>0&&asset.name==="caption.srt"&&asset.size===result.raw.length&&asset.state==="uploaded"&&(!asset.digest||asset.digest==="sha256:"+digest),"asset_identity");
  const reread=await gh.readback(asset.id);need(reread.length===result.raw.length&&await hash(reread)===digest,"readback_mismatch");
  const listed=await gh.assets(rid);need(listed.length===1&&listed[0].id===asset.id&&listed[0].size===result.raw.length,"asset_list_unverified");
  await consent();
  await gh.update(rid,{...meta,phase:"verified",...(tag===TAG3?{assetId:asset.id}:{}),sha256:digest,size:result.raw.length,cues:result.cues,receivedUtc:new Date(clock()).toISOString()},tag);
  return {verified:true,bytes:result.raw.length,sha256:digest,cues:result.cues,sourceTrackKind:result.sourceTrackKind,unitsAttempted:result.used,reservedUnits:QUOTA_UNITS,expiresUtc:x.expiresUtc,...(tag===TAG3?{generation:3,releaseId:rid,assetId:asset.id}:{})};
 }catch(e){
  try{
   if(sourceStarted)await quotaCall(env,"/unknown",{operationId:a.operation});
   else await quotaCall(env,"/close-unused",{operationId:a.operation,proof:"source_not_started"});
  }catch{}
  throw e;
 }
}
async function purge(gh,now,force=false,env,generation){
 let rows=inventory(await gh.releases());
 if(force&&generation!==undefined)rows=rows.filter(x=>x.r.tag_name===PILOT_TAGS[generation-1]);
 if(!rows.length)return {purged:false,reason:"no_pilot_release"};
 if(force)need(rows.length===1,"ambiguous_release");
 let purged=false,failed=false,firstError;
 // Inventory identity is verified globally above. Once identities are known,
 // an unavailable grant or failed purge must not strand another due generation.
 for(const {r,m} of rows){
  try{
   if(!force&&now<Date.parse(m.expiresUtc)-DAY){
    if(!m.consentGrantSha256||!env)continue;
    const state=await archivePilotConsentState(env,env.YOUTUBE_OWNER_CHANNEL_ID,m.consentGrantSha256,()=>now,r.tag_name!==TAG3,r.tag_name===TAG3);
    need(state!=="missing","archive_pilot_consent_binding_unverified");
    if(state!=="revoked"&&state!=="verification_expired")continue;
   }
   const assets=await gh.assets(r.id);
   if(assets.length){const a=assets[0];need(Number.isSafeInteger(a.id)&&a.id>0&&a.name==="caption.srt"&&(!m.size||a.size===m.size)&&(!m.sha256||!a.digest||a.digest==="sha256:"+m.sha256)&&(r.tag_name!==TAG3||m.phase!=="verified"||a.id===m.assetId&&a.digest==="sha256:"+m.sha256),"unexpected_asset");await gh.deleteAsset(a.id)}
   await gh.deleteRelease(r.id);
   need(!inventory(await gh.releases()).some(x=>x.r.id===r.id),"release_list_absence_unverified");
   purged=true;
  }catch(e){if(!failed)firstError=e;failed=true}
 }
 // A partial cleanup is not success; maintainCloud must not renew heartbeat.
 if(failed)throw firstError;
 return purged?{purged:true}:{purged:false,reason:"not_due"};
}
export async function maintainCloud(controller,env,fetcher=fetch,clock=Date.now){if(controller.cron!==CRON||!ready(env))return;const gh=github(env,fetcher);await gh.check();await purge(gh,clock(),false,env);await env.OAUTH_KV.put(HEART,String(clock()),{expirationTtl:1200})}
export {MARK,CRON,HEART,TAG,TAG2,TAG3};

