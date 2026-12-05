// One bounded page of the authenticated owner's uploads catalogue. The caller
// must use the shared catalog_page quota plan and journal every read. Cursor
// and results are private durable state, never caller-supplied MCP arguments.
import {QUEUE_SOURCE_TTL_MS} from "./archive-queue.mjs";
const ROOT="https://www.googleapis.com/youtube/v3/";
const MAX=4*1024*1024;
const VIDEO=/^[A-Za-z0-9_-]{11}$/,CHANNEL=/^UC[A-Za-z0-9_-]{22}$/,PLAYLIST=/^[A-Za-z0-9_-]{1,200}$/;
const valid=(re,x)=>typeof x==="string"&&re.test(x);
const need=(ok,code)=>{if(!ok)throw Error(code)};
const page=x=>x===null||typeof x==="string"&&x.length>0&&x.length<=2048;
const optionalPage=x=>{need(x===undefined||page(x)&&x!==null,"catalog_page_token_invalid");return x??null};
async function jsonBody(r){
 need(r.body,"catalog_body_missing");const reader=r.body.getReader(),parts=[];let n=0;
 try{for(;;){const {done,value}=await reader.read();if(done)break;n+=value.byteLength;need(n<=MAX,"catalog_body_limit");parts.push(value)}}
 catch(e){try{await reader.cancel()}catch{};throw e}finally{reader.releaseLock()}
 const len=r.headers.get("content-length");need(n>0&&(len===null||/^\d+$/.test(len)&&Number(len)===n),"catalog_body_incomplete");
 const raw=new Uint8Array(n);let i=0;for(const x of parts){raw.set(x,i);i+=x.byteLength}
 try{return JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(raw))}catch{throw Error("catalog_json_invalid")}
}
function duration(value){
 const m=typeof value==="string"&&value.length<=32?value.match(/^PT(?=\d)(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?$/):null;
 need(m,"catalog_duration_invalid");const n=Number(m[1]??0)*3600+Number(m[2]??0)*60+Number(m[3]??0);
 need(Number.isSafeInteger(n*1000)&&n>=0,"catalog_duration_invalid");return n;
}
export function createCatalogPageSource({ownerChannel,getGoogleBearer,fetcher=fetch}){
 need(valid(CHANNEL,ownerChannel)&&typeof getGoogleBearer==="function"&&typeof fetcher==="function","catalog_dependencies_invalid");
 return async function readPage(cursor,step){
  need(page(cursor)&&typeof step==="function","catalog_cursor_invalid");
  let bearer;
  const get=async(kind,path,params,parse)=>step(kind,async()=>{
   if(!bearer){try{bearer=await getGoogleBearer({requireFresh:true})}catch{throw Error("catalog_grant_unavailable")}
    need(valid(/^Bearer [A-Za-z0-9._~+\/=-]{10,4096}$/i,bearer),"catalog_grant_unavailable");}
   const u=new URL(path,ROOT);for(const [k,v] of Object.entries(params))if(v!==null)u.searchParams.set(k,v);
   let r;try{r=await fetcher(u,{method:"GET",headers:{authorization:bearer,accept:"application/json","accept-encoding":"identity"},redirect:"manual"})}catch{throw Error("catalog_transport_failed")}
   need(r.status===200,"catalog_http_"+r.status);
   return {httpStatus:200,value:parse(await jsonBody(r))};
  });
  let token=null,uploads=null;const ownerPages=new Set(),channels=new Set();
  for(let i=0;i<20;i++){
   const result=await get("channels","channels",{part:"id,contentDetails",mine:"true",maxResults:"50",pageToken:token},x=>{
    need(Array.isArray(x?.items)&&x.items.length<=50,"catalog_channels_invalid");
    let owned=null;
    for(const c of x.items){need(valid(CHANNEL,c?.id)&&!channels.has(c.id),"catalog_channel_identity");channels.add(c.id);
     if(c.id===ownerChannel){owned=c.contentDetails?.relatedPlaylists?.uploads;need(valid(PLAYLIST,owned),"catalog_uploads_identity")}}
    const next=optionalPage(x.nextPageToken);need(next===null||!ownerPages.has(next),"catalog_owner_page_repeat");return {owned,next};
   });
   if(result.value.owned){uploads=result.value.owned;break}
   token=result.value.next;if(token===null)break;ownerPages.add(token);
  }
  need(uploads,"catalog_owner_mismatch");
  const listed=await get("playlist_items","playlistItems",{part:"contentDetails,snippet",playlistId:uploads,maxResults:"50",pageToken:cursor},x=>{
   need(Array.isArray(x?.items)&&x.items.length<=50,"catalog_uploads_invalid");
   const ids=new Set();
   for(const v of x.items){
    const a=v?.contentDetails?.videoId,b=v?.snippet?.resourceId?.videoId;
    need(valid(VIDEO,a)&&(!b||b===a)&&v.snippet?.channelId===ownerChannel&&(!v.snippet.videoOwnerChannelId||v.snippet.videoOwnerChannelId===ownerChannel),"catalog_uploads_owner_mismatch");
    ids.add(a);
   }
   const next=optionalPage(x.nextPageToken);need(next===null||next!==cursor,"catalog_page_repeat");
   return {ids:[...ids],rows:x.items.length,next};
  });
  let observedUtc=listed.completedUtc,found=new Map();
  if(listed.value.ids.length){
   const requested=new Set(listed.value.ids);
   const metadata=await get("videos","videos",{part:"id,snippet,status,contentDetails",id:listed.value.ids.join(","),fields:"items(id,snippet(channelId),status(privacyStatus),contentDetails(duration))"},x=>{
    need(Array.isArray(x?.items)&&x.items.length<=requested.size,"catalog_metadata_invalid");
    const map=new Map();
    for(const v of x.items){
     need(requested.has(v?.id)&&!map.has(v.id)&&v.snippet?.channelId===ownerChannel&&["public","private","unlisted"].includes(v.status?.privacyStatus),"catalog_video_identity");
     const seconds=duration(v.contentDetails?.duration);
     map.set(v.id,seconds>0?{videoId:v.id,channelId:ownerChannel,privacyStatus:v.status.privacyStatus,durationSeconds:seconds}:null);
    }
    return map;
   });
   observedUtc=metadata.completedUtc;found=metadata.value;
  }
  const observed=Date.parse(observedUtc);need(Number.isSafeInteger(observed)&&observed>0&&new Date(observed).toISOString()===observedUtc,"catalog_observation_invalid");
  const videos=[],unresolved=[];
  for(const id of listed.value.ids){const v=found.get(id);if(v)videos.push(v);else unresolved.push({videoId:id,reason:found.has(id)?"duration_pending":"metadata_unavailable"})}
  return {outcome:"catalog_page_verified",observedUtc,sourceExpiresUtc:new Date(observed+QUEUE_SOURCE_TTL_MS).toISOString(),cursor,nextCursor:listed.value.next,playlistRows:listed.value.rows,videos,unresolved};
 };
}
