// Trusted server-side adapter for ArchiveCombinedCycle.acquire.
// No public entry point, credentials at rest, new scope, or dispatch grant.
// The cycle owns admission, quota reservation, journaling and destination.
import {QUEUE_SOURCE_TTL_MS} from "./archive-queue.mjs";
import {validateSrt} from "./cloud-archive.mjs";
const ROOT="https://www.googleapis.com/youtube/v3/";
const MAX=4*1024*1024;
const CHANNEL=/^UC[A-Za-z0-9_-]{22}$/;
const VIDEO=/^[A-Za-z0-9_-]{11}$/;
const TRACK=/^[A-Za-z0-9_-]{1,200}$/;
const BEARER=/^Bearer [A-Za-z0-9._~+\/=-]{10,4096}$/i;
const need=(ok,code)=>{if(!ok)throw Error(code)};
const valid=(re,v)=>typeof v==="string"&&re.test(v);
const sha=async id=>Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(id))),v=>v.toString(16).padStart(2,"0")).join("");
async function bodyBytes(r){
 const n=r.headers.get("content-length");
 need(n===null||(/^\d+$/.test(n)&&Number(n)<=MAX),"full_source_body_limit");
 need(r.body,"full_source_body_missing");
 const reader=r.body.getReader();let total=0;const chunks=[];
 try{
  for(;;){const {done,value}=await reader.read();if(done)break;
   total+=value.byteLength;need(total<=MAX,"full_source_body_limit");chunks.push(value);}
 }catch(e){try{await reader.cancel()}catch{};throw e}
 finally{reader.releaseLock()}
 need(total>0&&(n===null||Number(n)===total),"full_source_incomplete_body");
 const raw=new Uint8Array(total);let at=0;for(const b of chunks){raw.set(b,at);at+=b.byteLength}return raw;
}
function durationSeconds(value){
 const m=typeof value==="string"&&value.length<=32?value.match(/^PT(?=\d)(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?$/):null;
 need(m,"full_source_duration_invalid");
 const n=Number(m[1]??0)*3600+Number(m[2]??0)*60+Number(m[3]??0);
 need(Number.isSafeInteger(n*1000)&&n>0,"full_source_duration_invalid");return n;
}
export function createCombinedYouTubeSource({ownerChannel,getGoogleBearer,fetcher=fetch}){
 need(valid(CHANNEL,ownerChannel)&&typeof getGoogleBearer==="function"&&typeof fetcher==="function","full_source_dependencies_invalid");
 return async function acquire(job,step){
  need(["combined","download","refresh"].includes(job?.kind)&&valid(VIDEO,job.videoId)&&typeof step==="function","full_source_job_invalid");
  const targeted=job.kind!=="combined";
  need(targeted?valid(/^[a-f0-9]{64}$/,job.trackSha256)&&job.trackSha256!=="0".repeat(64):!job.trackSha256,"full_source_job_track_invalid");
  let bearer;
  // Even the token refresh is inside the cycle's first admitted journal step.
  // getGoogleBearer is the existing owner-bound server adapter, not MCP input.
  const get=async(kind,path,params,parse,raw=false)=>step(kind,async()=>{
   if(!bearer){try{bearer=await getGoogleBearer({requireFresh:true})}catch{throw Error("full_source_grant_unavailable")}
    need(valid(BEARER,bearer),"full_source_grant_unavailable");}
   const url=new URL(path,ROOT);for(const [k,v] of Object.entries(params))if(v!==undefined)url.searchParams.set(k,v);
   let r;try{r=await fetcher(url,{method:"GET",headers:{authorization:bearer,accept:raw?"*/*":"application/json","accept-encoding":"identity"},redirect:"manual"})}catch{throw Error("full_source_transport_failed")}
   need(r.status===200,"full_source_http_"+r.status);
   const bytes=await bodyBytes(r);
   let value=bytes;
   if(raw)need(!/html|json|xml/i.test(r.headers.get("content-type")??""),"full_source_caption_type_invalid");
   else{try{value=JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(bytes))}catch{throw Error("full_source_json_invalid")}}
   return {httpStatus:200,value:await parse(value)};
  });
  let token,owned=false;const seenTokens=new Set(),seenChannels=new Set();
  for(let i=0;i<20;i++){
   const result=await get("channels","channels",{part:"id",mine:"true",maxResults:"50",pageToken:token},x=>{
    need(Array.isArray(x?.items)&&x.items.length<=50,"full_source_channels_invalid");
    for(const c of x.items){need(valid(CHANNEL,c?.id)&&!seenChannels.has(c.id),"full_source_channels_invalid");seenChannels.add(c.id)}
    const next=x.nextPageToken;
    need(next===undefined||(typeof next==="string"&&next.length>0&&next.length<=2048&&!seenTokens.has(next)),"full_source_page_invalid");
    return {owned:x.items.some(c=>c.id===ownerChannel),next};
   });
   if(result.value.owned){owned=true;break}
   token=result.value.next;if(!token)break;seenTokens.add(token);
  }
  need(owned,"full_source_owner_mismatch");
  const video=await get("videos","videos",{part:"snippet,status,contentDetails",id:job.videoId,fields:"items(id,snippet(channelId),status(privacyStatus),contentDetails(duration))"},x=>{
   need(Array.isArray(x?.items)&&x.items.length<=1,"full_source_video_invalid");
   if(x.items.length===0)return null;
   const v=x.items[0];
   need(v?.id===job.videoId&&v.snippet?.channelId===ownerChannel&&["public","unlisted","private"].includes(v.status?.privacyStatus),"full_source_video_identity");
   return durationSeconds(v.contentDetails?.duration);
  });
  const observedUtc=video.completedUtc,observed=Date.parse(observedUtc);
  need(Number.isSafeInteger(observed)&&observed>0&&new Date(observed).toISOString()===observedUtc,"full_source_observation_invalid");
  const evidence={observedUtc,sourceExpiresUtc:new Date(observed+QUEUE_SOURCE_TTL_MS).toISOString()};
  if(video.value===null)return {...evidence,outcome:"video_unavailable",trackSha256s:[]};
  const tracks=await get("captions","captions",{part:"id,snippet",videoId:job.videoId},async x=>{
   need(Array.isArray(x?.items)&&x.items.length<=100,"full_source_tracks_invalid");
   const seen=new Set(),eligible=[];
   for(const t of x.items){
    const s=t?.snippet;
    need(valid(TRACK,t?.id)&&!seen.has(t.id)&&s?.videoId===job.videoId&&typeof s.isDraft==="boolean"&&valid(/^[A-Za-z0-9-]{1,64}$/,s.language)&&["ASR","asr","standard","forced"].includes(s.trackKind)&&["serving","syncing","failed"].includes(s.status),"full_source_track_identity");
    seen.add(t.id);
    if(!s.isDraft&&s.status==="serving")eligible.push({id:t.id,digest:await sha(t.id)});
   }
   need(new Set(eligible.map(t=>t.digest)).size===eligible.length,"full_source_track_collision");
   return eligible;
  });
  const eligible=tracks.value,trackSha256s=eligible.map(t=>t.digest).sort();
  let selected;
  if(targeted){
   selected=eligible.find(t=>t.digest===job.trackSha256);
   if(!selected)return {...evidence,outcome:"target_track_unavailable",trackSha256s:[]};
  }else{
   if(eligible.length===0)return {...evidence,outcome:"no_eligible_track",trackSha256s};
   if(eligible.length>1)return {...evidence,outcome:"multiple_eligible_tracks",trackSha256s};
   selected=eligible[0];
  }
  const content=await get("caption_content","captions/"+encodeURIComponent(selected.id),{tfmt:"srt"},raw=>{
   validateSrt(raw,video.value*1000);return raw;
  },true);
  return {...evidence,outcome:"asset_verified",trackSha256s:[selected.digest],durationSeconds:video.value,raw:content.value};
 };
}
