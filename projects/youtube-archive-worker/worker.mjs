import {verifyArchiveConsent} from "./archive-consent.mjs";
import {archiveTools,quotaBoundaryConfigured,cloudCall} from "./cloud-archive.mjs";
const ROOT = "https://www.googleapis.com/youtube/v3/";
const tools = [
 {name:"youtube_owner_channels",description:"List YouTube channels belonging to the authenticated Google user, including uploads playlist IDs.",inputSchema:{type:"object",properties:{pageToken:{type:"string"}},additionalProperties:false}},
 {name:"youtube_owner_uploads",description:"List one page of uploads for an owned channel; includes private uploads when authorized and owner-bound caption metadata hints for the same page.",inputSchema:{type:"object",properties:{channelId:{type:"string"},pageToken:{type:"string"}},required:["channelId"],additionalProperties:false}},
 {name:"youtube_owner_captions",description:"List caption tracks of one video owned by the authenticated channel. Does not modify the video.",inputSchema:{type:"object",properties:{videoId:{type:"string"}},required:["videoId"],additionalProperties:false}},
 {name:"youtube_owner_caption_download",description:"Download a single existing owned caption track in SRT format. No audio transcription is performed.",inputSchema:{type:"object",properties:{videoId:{type:"string"},captionId:{type:"string"}},required:["videoId","captionId"],additionalProperties:false}},
 {name:"youtube_owner_caption_census",description:"Check caption availability hints for 1-50 distinct video IDs from the authorized owned channel. A false or unknown hint is not definitive absence. Read only; no caption text or media.",inputSchema:{type:"object",properties:{videoIds:{type:"array",minItems:1,maxItems:50,uniqueItems:true,items:{type:"string",pattern:"^[A-Za-z0-9_-]{11}$"}}},required:["videoIds"],additionalProperties:false}}
].map(t=>({...t,annotations:{readOnlyHint:true,destructiveHint:false,openWorldHint:true}}));
const headers = {"cache-control":"no-store","content-type":"application/json; charset=utf-8","x-content-type-options":"nosniff"};
const json=(v,status=200)=>new Response(JSON.stringify(v),{status,headers});
const id=(v,kind)=>{if(typeof v!=="string"||!((kind==="video"?/^[A-Za-z0-9_-]{11}$/:kind==="channel"?/^UC[A-Za-z0-9_-]{22}$/:/^[A-Za-z0-9_-]{1,200}$/).test(v)))throw new Error("Invalid "+kind+" ID");return v};
const page=v=>{if(v===undefined)return undefined;if(typeof v!=="string"||v.length>2048)throw new Error("Invalid page token");return v};
async function api(token,path,params,text=false){
 const u=new URL(path,ROOT);for(const [k,v] of Object.entries(params))if(v!==undefined)u.searchParams.set(k,String(v));
 const res=await fetch(u,{method:"GET",headers:{authorization:token,accept:text?"*/*":"application/json"},redirect:"manual"});
 if(res.status>=300&&res.status<400)throw new Error("Unexpected upstream redirect");
 if(!res.ok){let reason="";try{const e=await res.json();reason=e?.error?.errors?.[0]?.reason??""}catch{};throw new Error("YouTube HTTP "+res.status+(reason?" ("+String(reason).replace(/[^a-zA-Z0-9_-]/g,"").slice(0,80)+")":""))}
 if(text){const n=Number(res.headers.get("content-length"));if(n>4000000)throw new Error("Caption exceeds 4 MB output limit");const reader=res.body.getReader();let len=0,parts=[];for(;;){const {done,value}=await reader.read();if(done)break;len+=value.length;if(len>4000000){await reader.cancel();throw new Error("Caption exceeds 4 MB output limit")}parts.push(value)}const all=new Uint8Array(len);let offset=0;for(const v of parts){all.set(v,offset);offset+=v.length}return new TextDecoder().decode(all)}
 return res.json();
}
const mine=(token,pt)=>api(token,"channels",{part:"id,contentDetails",mine:"true",maxResults:50,pageToken:pt});
async function ownedChannel(token,channel,allowedChannel){
 if(allowedChannel&&channel!==allowedChannel)throw new Error('Channel outside this grant');
 let pt;for(let i=0;i<20;i++){const a=await mine(token,pt);const match=a.items?.find(v=>v.id===channel);if(match)return match;pt=a.nextPageToken;if(!pt)break}throw new Error("Channel not owned by this authorization");
}
async function ownedVideo(token,video,allowedChannel){const a=await api(token,"videos",{part:"snippet,status",id:video});const v=a.items?.find(v=>v.id===video);if(!v)throw new Error("Video unavailable to this authorization");await ownedChannel(token,v.snippet.channelId,allowedChannel);return v}
const tracks=(token,video)=>api(token,"captions",{part:"snippet",videoId:video});
async function captionCensus(token,args,allowedChannel){
 if(!allowedChannel)throw new Error("Owner-bound OAuth grant required");
 if(Object.keys(args).some(k=>k!=="videoIds")||!Array.isArray(args.videoIds)||args.videoIds.length<1||args.videoIds.length>50)throw new Error("Supply 1-50 distinct video IDs");
 const ids=args.videoIds.map(v=>id(v,"video"));
 const requested=new Set(ids);
 if(requested.size!==ids.length)throw new Error("Duplicate video IDs");
 await ownedChannel(token,allowedChannel,allowedChannel);
 return readCaptionHints(token,ids,allowedChannel);
}
async function readCaptionHints(token,ids,allowedChannel){
 const requested=new Set(ids);
 const result=await api(token,"videos",{part:"snippet,contentDetails,status",id:ids.join(","),fields:"items(id,snippet(channelId),contentDetails(caption,duration),status(privacyStatus))"});
 if(!Array.isArray(result?.items))throw new Error("Invalid video metadata response");
 const found=new Map();
 for(const item of result.items){
  if(!requested.has(item?.id)||found.has(item.id)||item.snippet?.channelId!==allowedChannel)throw new Error("Video metadata outside this grant");
  found.set(item.id,item);
 }
 return {items:ids.map(videoId=>{
  const item=found.get(videoId);
  if(!item)return {videoId,metadataStatus:"metadata_unavailable",captionHint:"unknown"};
  const hint=item.contentDetails?.caption, duration=item.contentDetails?.duration, privacy=item.status?.privacyStatus;
  return {videoId,metadataStatus:"metadata_seen",captionHint:hint==="true"||hint==="false"?hint:"unknown",duration:typeof duration==="string"?duration:null,privacyStatus:["public","unlisted","private"].includes(privacy)?privacy:null};
 })};
}
async function call(name,args,token,allowedChannel){
 if(name==="youtube_owner_caption_census")return captionCensus(token,args,allowedChannel);
 if(name==="youtube_owner_channels")return allowedChannel?{items:[await ownedChannel(token,allowedChannel,allowedChannel)]}:mine(token,page(args.pageToken));
 if(name==="youtube_owner_uploads"){
  const ch=await ownedChannel(token,id(args.channelId,"channel"),allowedChannel);
  const playlist=ch.contentDetails?.relatedPlaylists?.uploads;
  if(!playlist)throw new Error("Uploads playlist unavailable");
  const result=await api(token,"playlistItems",{part:"snippet,contentDetails,status",playlistId:playlist,maxResults:50,pageToken:page(args.pageToken)});
  if(!allowedChannel)return result;
  if(!Array.isArray(result?.items)||result.items.length>50)throw new Error("Invalid uploads page");
  const ids=new Set();
  for(const item of result.items){
   if(item?.snippet?.channelId!==allowedChannel||(item.snippet.videoOwnerChannelId&&item.snippet.videoOwnerChannelId!==allowedChannel))throw new Error("Uploads outside this grant");
   const a=item.contentDetails?.videoId,b=item.snippet.resourceId?.videoId;
   if(a&&b&&a!==b)throw new Error("Uploads video identity mismatch");
   ids.add(id(a??b,"video"));
  }
  // Only enrich IDs already present on this verified owner's page.
  // Never turn missing metadata into a false caption hint.
  const census=ids.size?await readCaptionHints(token,[...ids],allowedChannel):{items:[]};
  return {...result,captionCensus:{status:"complete",items:census.items}};
 }
 if(name==="youtube_owner_captions"){const v=id(args.videoId,"video");await ownedVideo(token,v,allowedChannel);return tracks(token,v)}
 if(name==="youtube_owner_caption_download"){const v=id(args.videoId,"video"),c=id(args.captionId,"caption");await ownedVideo(token,v,allowedChannel);const a=await tracks(token,v);if(!a.items?.some(x=>x.id===c&&x.snippet?.videoId===v))throw new Error("Caption does not belong to the requested video");const s=await api(token,"captions/"+encodeURIComponent(c),{tfmt:"srt"},true);return {videoId:v,captionId:c,format:"srt",text:s}}
 throw new Error("Unknown tool");
}
const rpc=(id,result)=>json({jsonrpc:"2.0",id,result});
const error=(id,code,message)=>json({jsonrpc:"2.0",id,error:{code,message}});
export default {async fetch(req,env={}){
 const url=new URL(req.url);
 if(url.pathname==="/healthz"&&req.method==="GET")return json({ok:true,service:"youtube-archive",mode:"owner-token-read-only",googleOAuth:"caller-provided; not yet provisioned"});
 if(url.pathname!=="/mcp")return json({error:"not_found"},404);
 if(req.method!=="POST")return json({error:"method_not_allowed"},405);
 let msg;try{const body=await req.text();if(body.length>16384)return json({error:"body_too_large"},413);msg=JSON.parse(body)}catch{return error(null,-32700,"Parse error")}
 if(!msg||Array.isArray(msg)||msg.jsonrpc!=="2.0")return error(null,-32600,"Invalid request");
 if(msg.method==="initialize")return rpc(msg.id,{protocolVersion:["2024-11-05","2025-03-26","2025-06-18","2025-11-25"].includes(msg.params?.protocolVersion)?msg.params.protocolVersion:"2025-06-18",capabilities:{tools:{}},serverInfo:{name:"youtube-archive",version:"0.2.6"}});
 if(msg.method==="notifications/initialized")return new Response(null,{status:202,headers:{"cache-control":"no-store"}});
 if(msg.method==="ping")return rpc(msg.id,{});
 const fullConsentTools=[
 ...(typeof env.fullArchiveControl?.prepare==="function"&&typeof env.fullArchiveControl?.complete==="function"?[
  {name:"youtube_cloud_archive_full_consent_prepare",description:"Prepare a one-time owner-facing full archive consent form using the existing authenticated connection. Does not accept conditions or grant new Google permissions.",inputSchema:{type:"object",properties:{},additionalProperties:false}},
  {name:"youtube_cloud_archive_full_consent_complete",description:"Complete the same already authenticated owner grant after an actual explicit confirmation in the separate browser form. Never accepts on behalf of the owner.",inputSchema:{type:"object",properties:{},additionalProperties:false}}
 ]:[]),
 ...(typeof env.fullArchiveControl?.stop==="function"?[{name:"youtube_cloud_archive_full_consent_stop",description:"Explicit owner request only: stop full scheduled archive consent locally, cancel pending enrollment, preserve unrelated Google authorizations.",inputSchema:{type:"object",properties:{confirm:{const:"stop-full-archive"}},required:["confirm"],additionalProperties:false}}]:[])
 ];
 if(msg.method==="tools/list")return rpc(msg.id,{tools:env.cloudArchiveEnv?[...tools,...archiveTools,...fullConsentTools]:tools});
 if(msg.method!=="tools/call")return error(msg.id,-32601,"Method not found");
 try{
  const name=msg.params?.name,args=msg.params?.arguments??{};
  if(!args||typeof args!=="object"||Array.isArray(args))throw new Error("Invalid arguments");
  const serverAuthenticated=typeof env.getGoogleBearer==="function";
  if(["youtube_cloud_archive_full_consent_prepare","youtube_cloud_archive_full_consent_complete","youtube_cloud_archive_full_consent_stop"].includes(name)){
   if(!serverAuthenticated||!fullConsentTools.some(t=>t.name===name))throw Error("owner_grant_required");
   const action=name.endsWith("_prepare")?"prepare":name.endsWith("_complete")?"complete":"stop";
   if(action==="stop"?Object.keys(args).length!==1||args.confirm!=="stop-full-archive":Object.keys(args).length!==0)throw Error("invalid_archive_request");
   const result=await env.fullArchiveControl[action]();return rpc(msg.id,{content:[{type:"text",text:JSON.stringify(result)}]});
  }
  if(name==="youtube_cloud_archive_authorization_revoke"){
   if(!serverAuthenticated||typeof env.revokeGoogleAuthorization!=="function")throw new Error("owner_grant_required");
   if(Object.keys(args).length!==1||args.confirm!=="revoke-google-project-authorization")throw new Error("project_revocation_confirmation_required");
   const result=await env.revokeGoogleAuthorization();return rpc(msg.id,{content:[{type:"text",text:JSON.stringify(result)}]});
  }
  const localArchiveControl=serverAuthenticated&&["youtube_cloud_archive_consent_revoke","youtube_cloud_archive_status","youtube_cloud_archive_purge","youtube_cloud_archive_quota_observe"].includes(name);
  if(serverAuthenticated&&name==="youtube_cloud_archive_one"){
   await verifyArchiveConsent(env.cloudArchiveEnv,env.allowedChannel,env.cloudArchiveEnv?.archiveConsentGrantId);
  }
  let token="";
  if(!localArchiveControl){
   token=serverAuthenticated?await env.getGoogleBearer({requireFresh:name==="youtube_cloud_archive_one"}):req.headers.get("authorization")??"";
   if(!token&&serverAuthenticated)return json({error:"reauthorization_required"},401);
   if(!/^Bearer [A-Za-z0-9._~+\/=-]{10,4096}$/i.test(token))return json({error:"Google OAuth bearer token required"},401);
  }
  let result;if(archiveTools.some(t=>t.name===name)){if(!env.cloudArchiveEnv)throw new Error("Cloud archive unavailable");try{result=await cloudCall(name,args,token,env.allowedChannel,env.cloudArchiveEnv)}catch(e){throw new Error(/^[a-z_]+(?:_\d{3})?$/.test(e?.message??"")?e.message:"cloud_operation_stopped_reconcile_before_retry")}}else{if(quotaBoundaryConfigured(env.cloudArchiveEnv))throw new Error("Legacy YouTube calls paused while cloud archive is configured");result=await call(name,args,token,env.allowedChannel)}return rpc(msg.id,{content:[{type:"text",text:JSON.stringify(result)}]})}
 catch(e){return rpc(msg.id,{isError:true,content:[{type:"text",text:e instanceof Error?e.message:"YouTube request failed"}]})}
}};
