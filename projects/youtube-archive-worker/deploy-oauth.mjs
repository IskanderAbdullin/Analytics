import fs from "node:fs/promises";
import { createHash } from "node:crypto";
import { ARCHIVE_NOTICE_URL, MAX_NOTICE_BYTES } from "./archive-policy-publication.mjs";
import { archiveDeploymentConfig, POLICY_KEYS } from "./archive-deployment-config.mjs";
const NAME="youtube-archive-owner",TITLE="youtube-archive-owner-oauth",account=process.env.CLOUDFLARE_ACCOUNT_ID,token=process.env.CLOUDFLARE_API_TOKEN;
if(!account||!token)throw Error("Cloudflare credentials missing");
const root="https://api.cloudflare.com/client/v4/accounts/"+account;
async function cf(method,path,body){
 const headers={authorization:"Bearer "+token};
 if(body&&!(body instanceof FormData)){headers["content-type"]="application/json";body=JSON.stringify(body)}
 const res=await fetch(root+path,{method,headers,body,redirect:"error"});
 let data;try{data=await res.json()}catch{throw Error("Cloudflare response unreadable")}
 if(!res.ok||!data.success)throw Error("Cloudflare request failed: "+method+" "+res.status+" codes "+(data.errors??[]).map(e=>e.code).join(","));
 return data.result;
}
const scripts=await cf("GET","/workers/scripts");
if(!scripts.some(s=>s.id===NAME))throw Error("Dedicated Worker not found");
const sub=await cf("GET","/workers/subdomain");
if(sub.subdomain!=="videns42")throw Error("Unexpected Worker account subdomain");
const bindings=await cf("GET","/workers/scripts/"+NAME+"/settings");
const permitted=new Set(["OAUTH_KV","GOOGLE_CLIENT_ID","GOOGLE_CLIENT_SECRET","YOUTUBE_OWNER_CHANNEL_ID","ARCHIVE_GITHUB_TOKEN","ARCHIVE_REPOSITORY","QUOTA_COORDINATOR","QUOTA_DISPATCH_ENABLED","YOUTUBE_QUOTA_PROJECT_ID","YOUTUBE_QUOTA_CONSOLE_OBSERVATION","YOUTUBE_QUOTA_PILOT_AUTHORIZATION","ARCHIVE_CONSENT",...POLICY_KEYS]);
if((bindings.bindings??[]).some(b=>!permitted.has(b.name)))throw Error("Unexpected bindings; refusing update");
const archiveConfig=archiveDeploymentConfig(bindings.bindings??[],{
 quotaNamespace:process.env.CREATE_QUOTA_COORDINATOR_NAMESPACE??"",
 projectId:process.env.YOUTUBE_QUOTA_PROJECT_ID??"",
 quotaObservation:process.env.YOUTUBE_QUOTA_CONSOLE_OBSERVATION??"",
 pilotAuthorization:process.env.YOUTUBE_QUOTA_PILOT_AUTHORIZATION??"",
 consentNamespace:process.env.CREATE_ARCHIVE_CONSENT_NAMESPACE??"",
 policy:Object.fromEntries(POLICY_KEYS.map(k=>[k,process.env[k]]))
});
const existing=await cf("GET","/storage/kv/namespaces?per_page=100");
const matches=existing.filter(n=>n.title===TITLE);
if(matches.length>1)throw Error("Ambiguous namespace");
const ns=matches[0];
if(!ns?.id)throw Error("Existing OAuth KV unavailable; refusing creation");
const kv=(bindings.bindings??[]).filter(b=>b.name==="OAUTH_KV"&&b.type==="kv_namespace");
if(kv.length!==1||kv[0].namespace_id!==ns.id)throw Error("Existing OAuth KV binding mismatch; refusing update");
for(const n of ["GOOGLE_CLIENT_ID","GOOGLE_CLIENT_SECRET","YOUTUBE_OWNER_CHANNEL_ID"]){
 if(!(bindings.bindings??[]).some(b=>b.name===n&&["secret_text","plain_text"].includes(b.type)))throw Error("Required configuration binding missing; refusing update");
}
const before=await fetch("https://"+NAME+"."+sub.subdomain+".workers.dev/healthz",{redirect:"manual"});
if(!before.ok||!(await before.json()).googleOAuthConfigured)throw Error("Google OAuth not configured before update; refusing update");
const schedulePath="/workers/scripts/"+NAME+"/schedules",cron="*/5 * * * *";
const schedulesBefore=await cf("GET",schedulePath);
const scheduleList=v=>Array.isArray(v)?v:v?.schedules;
const beforeList=scheduleList(schedulesBefore);
if(!Array.isArray(beforeList)||beforeList.some(s=>typeof s.cron!=="string"))throw Error("Cannot verify existing cron schedules");
const code=await fs.readFile(process.argv[2]);
const metadata={
 main_module:"oauth.mjs",
 compatibility_date:"2026-11-25",
 compatibility_flags:["global_fetch_strictly_public"],
 observability:{enabled:false},
 keep_bindings:["secret_text","plain_text"],
 bindings:[
  {type:"kv_namespace",name:"OAUTH_KV",namespace_id:ns.id},
  ...archiveConfig.bindings
 ],
 ...(archiveConfig.exports?{exports:archiveConfig.exports}:{})
};
const form=new FormData();form.set("metadata",new Blob([JSON.stringify(metadata)],{type:"application/json"}));form.set("oauth.mjs",new Blob([code],{type:"application/javascript+module"}),"oauth.mjs");
await cf("PUT","/workers/scripts/"+NAME,form);
console.log("Dedicated OAuth Worker updated; existing bindings retained; no credentials written.");
if(!beforeList.some(s=>s.cron===cron))await cf("PUT",schedulePath,[...beforeList.map(s=>({cron:s.cron})),{cron}]);
const afterList=scheduleList(await cf("GET",schedulePath));
if(!Array.isArray(afterList)||![...beforeList.map(s=>s.cron),cron].every(c=>afterList.some(s=>s.cron===c)))throw Error("Cloud archive maintenance schedule not verified");
console.log("Cloud archive maintenance schedule configured; other schedules preserved.");
const base="https://"+NAME+"."+sub.subdomain+".workers.dev";
for(let i=0;i<12;i++){
 try{
  const res=await fetch(base+"/healthz",{redirect:"manual"});if(res.ok&&(await res.json()).version==="0.2.6")break;
 }catch{}
 if(i===11)throw Error("New Worker health did not become ready");
 await new Promise(resolve=>setTimeout(resolve,3000));
}
const h=await (await fetch(base+"/healthz")).json();
const protectedRes=await fetch(base+"/mcp",{method:"POST",headers:{"content-type":"application/json",accept:"application/json"},body:JSON.stringify({jsonrpc:"2.0",id:1,method:"tools/list"})});
if(protectedRes.status!==401)throw Error("Unauthenticated MCP unexpectedly accessible: "+protectedRes.status);
const challenge=protectedRes.headers.get("www-authenticate")??"";
const resourceUrl=challenge.match(/resource_metadata="([^"]+)"/)?.[1]??base+"/.well-known/oauth-protected-resource/mcp";
if(!resourceUrl.startsWith(base+"/"))throw Error("Unexpected resource metadata URL");
const resource=await fetch(resourceUrl);if(!resource.ok)throw Error("Protected resource metadata unavailable "+resource.status);
const meta=await resource.json();if(meta.resource!==base+"/mcp")throw Error("Wrong audience");
const issuer=await fetch(base+"/.well-known/oauth-authorization-server");if(!issuer.ok)throw Error("Authorization metadata unavailable "+issuer.status);
const auth=await issuer.json();if(auth.authorization_endpoint!==base+"/authorize"||!auth.code_challenge_methods_supported?.includes("S256"))throw Error("OAuth metadata mismatch");
if(h.cloudArchivePilot!==true||!h.googleOAuthConfigured||h.oauthDiagnostics!=="private-stage-v1"||h.manualRedirectSupported!==true||h.captionCensusMaxIds!==50||h.uploadsCaptionCensus!==true||h.quotaDispatchEnabled!==archiveConfig.dispatchEnabled||h.quotaCoordinatorConfigured!==archiveConfig.quotaConfigured||h.quotaProjectConfigured!==archiveConfig.projectIdConfigured||h.archiveConsentConfigured!==archiveConfig.consentConfigured||h.archivePolicyConfigured!==archiveConfig.policyConfigured||h.archivePolicyPublished!==archiveConfig.policyConfigured)throw Error("Configuration preservation, quota namespace, or dispatch safety gate not verified");
if(archiveConfig.policyConfigured){
 const expected=(archiveConfig.bindings.find(b=>b.name==="ARCHIVE_CONSENT_POLICY_SHA256")??bindings.bindings.find(b=>b.name==="ARCHIVE_CONSENT_POLICY_SHA256"))?.text;
 const notice=await fetch(ARCHIVE_NOTICE_URL,{redirect:"error",headers:{"Accept":"text/plain"}});
 if(notice.status!==200||!notice.headers.get("content-type")?.startsWith("text/plain"))throw Error("Published policy unavailable");
 const reader=notice.body?.getReader();if(!reader)throw Error("Published policy body unavailable");
 const sha=createHash("sha256");let size=0;
 try{while(true){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>MAX_NOTICE_BYTES)throw Error("Published policy too large");sha.update(value)}}finally{await reader.cancel().catch(()=>{})}
 if(size===0||sha.digest("hex")!==expected)throw Error("Published policy bytes differ");
}
console.log(JSON.stringify({health:200,version:h.version,cloudArchivePilot:h.cloudArchivePilot,cloudArchiveConfigured:h.cloudArchiveConfigured,quotaCoordinatorConfigured:h.quotaCoordinatorConfigured,quotaDispatchEnabled:h.quotaDispatchEnabled,quotaProjectConfigured:h.quotaProjectConfigured,archiveConsentConfigured:h.archiveConsentConfigured,archivePolicyConfigured:h.archivePolicyConfigured,archivePolicyPublished:h.archivePolicyPublished,maintenanceScheduleVerified:true,captionCensusMaxIds:h.captionCensusMaxIds,uploadsCaptionCensus:h.uploadsCaptionCensus,manualRedirectSupported:h.manualRedirectSupported,legacyErrorRedirectSupported:h.legacyErrorRedirectSupported,googleOAuthConfigured:h.googleOAuthConfigured,unauthenticatedMcp:protectedRes.status,resourceMetadata:resource.status,issuerMetadata:issuer.status,pkce:true,cimd:auth.client_id_metadata_document_supported===true,callback:base+"/callback"}));
