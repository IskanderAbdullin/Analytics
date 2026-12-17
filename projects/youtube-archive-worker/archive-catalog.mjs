const day=86400000;
const suffix=/([\w-]{11})\.([\w-]+)\.([a-f0-9]{16})\.([a-f0-9]{64})\.srt$/;
const catalog=/^catalog-[a-f0-9]{64}\.json$/;
const moscow=t=>t?new Date(Date.parse(t)+10800000).toISOString().slice(0,19)+"+03:00":null;
export function metadata(item,owner,now){
 if(!item||item.snippet?.channelId!==owner)return null;
 const live=item.liveStreamingDetails;
 return {title:item.snippet.title,publishedAt:item.snippet.publishedAt??null,
  actualStartTime:live?.actualStartTime??null,actualEndTime:live?.actualEndTime??null,
  duration:item.contentDetails?.duration??null,checkedAt:new Date(now).toISOString()};
}
export function naming(meta,base){
 if(!meta)return {name:base,label:""};
 const stamp=moscow(meta.actualStartTime||meta.publishedAt);
 const prefix=stamp?stamp.slice(0,19).replace("T","_").replaceAll(":","-")+"_MSK_"+(meta.actualStartTime?"live":"published")+"_":"";
 const alphabet="абвгдеёжзийклмнопрстуфхцчшщъыьэюя";
 const latin="a b v g d e yo zh z i y k l m n o p r s t u f h ts ch sh sch _ y _ e yu ya".split(" ");
 const slug=meta.title.toLowerCase().replace(/[а-яё]/g,c=>latin[alphabet.indexOf(c)])
  .replace(/[^a-z0-9]+/g,"-").slice(0,54).replace(/^-|-$/g,"");
 return {name:prefix+(slug?slug+"_":"")+base,label:prefix+meta.title+" · "+base.split(".")[1]+" · "+base.slice(0,11)+".srt"};
}
export async function syncCatalog({db,api,gh,repo,owner,token,deleting,hash,now,canQuery}){
 const request=async(url,method="GET",body)=>{
  const r=await gh(url,{method,...(body?{body:JSON.stringify(body),headers:{"Content-Type":"application/json"}}:{})});
  if(!r.ok)throw Error("catalog HTTP "+r.status);
  return r.status===204?null:r.json();
 };
 const root=api+"/releases/",assets=root+"assets/";
 const response=await gh(root+"tags/owner-captions-v1");
 if(response.status===404)return;
 if(!response.ok)throw Error("catalog release unavailable");
 const release=await response.json();
 if(release.tag_name!=="owner-captions-v1"||release.draft)throw Error("catalog release mismatch");
 const marker="<!-- owner-srt-index-v1 -->";
 const updateIndex=async body=>{
  const current=release.body||"";
  if(current===body||current&&!current.startsWith(marker))return;
  await request(root+release.id,"PATCH",{body,make_latest:"false"});
 };
 const files=[];
 for(let page=1;;page++){
  const list=await request(root+release.id+"/assets?per_page=100&page="+page);
  files.push(...list);
  if(list.length<100)break;
 }
 const old=files.filter(a=>catalog.test(a.name)&&a.label==="YouTube SRT catalog");
 if(deleting){await updateIndex("");for(const a of old)await request(assets+a.id,"DELETE");return}
 const rows=[],meta=new Map(),missing=new Set();
 for(const a of files){
  const match=a.name.match(suffix);
  if(!match||a.digest!=="sha256:"+match[4])continue;
  const expiry=await db.get("asset:"+a.id);
  if(!expiry)continue;
  const record=await db.get(expiry);
  if(!record||record.id!==a.id)continue;
  const id=match[1];
  const m=await db.get("meta:"+id);
  const age=m?now-Date.parse(m.checkedAt):Infinity;
  if(age<29*day)meta.set(id,m);
  if(age>=24*day&&missing.size<50)missing.add(id);
  rows.push({a,match,id,record,expiry});
 }
 if(!rows.length){await updateIndex("");for(const a of old)await request(assets+a.id,"DELETE");return}
 if(missing.size&&token&&canQuery){
  const query=new URLSearchParams({part:"id,snippet,contentDetails,liveStreamingDetails",id:[...missing].join(",")});
  const r=await fetch("https://www.googleapis.com/youtube/v3/videos?"+query,{
   headers:{Authorization:"Bearer "+token.accessToken},redirect:"manual"});
  if(r.ok){
   const data=await r.json();
   for(const item of data.items){
    if(!missing.has(item.id))continue;
    const m=metadata(item,owner,now);
    if(m){meta.set(item.id,m);await db.put("meta:"+item.id,m)}
   }
  }
 }
 const entries=[];
 let edits=0,pending=false;
 for(const {a,match,id,record,expiry} of rows){
  const m=meta.get(id),base=match[0];
  const target=naming(m,base);
  let file=a;
  if(m&&(a.name!==target.name||a.label!==target.label)){
   if(edits++<(canQuery?8:24)){
    file=await request(assets+a.id,"PATCH",target);
    if(file.id!==a.id||file.digest!==a.digest)throw Error("catalog identity");
   }else pending=true;
  }
  if(record.name!==file.name)await db.put(expiry,{...record,name:file.name});
  entries.push({videoId:id,url:"https://www.youtube.com/watch?v="+id,
   language:match[2],title:m?.title??null,publishedAt:m?.publishedAt??null,
   actualStartTime:m?.actualStartTime??null,startMoscow:moscow(m?.actualStartTime),
   actualEndTime:m?.actualEndTime??null,duration:m?.duration??null,
   metadataStatus:m?"available":"pending",file:file.name,download:file.browser_download_url,
   archivedAt:a.created_at,sha256:match[4],bytes:a.size});
 }
 entries.sort((a,b)=>(b.actualStartTime||b.publishedAt||"").localeCompare(a.actualStartTime||a.publishedAt||"")||a.file.localeCompare(b.file));
 const bytes=new TextEncoder().encode(JSON.stringify({schema:1,entries},null,2)+"\n");
 const digest=await hash(bytes),name="catalog-"+digest+".json";
 if(!old.some(a=>a.name===name&&a.digest==="sha256:"+digest)){
  const url="https://uploads.github.com/repos/"+repo+"/releases/"+release.id+"/assets?"+new URLSearchParams({name,label:"YouTube SRT catalog"});
  const r=await gh(url,{method:"POST",headers:{"Content-Type":"application/json"},body:bytes});
  if(!r.ok)throw Error("catalog upload HTTP "+r.status);
  const asset=await r.json();
  if(asset.digest!=="sha256:"+digest)throw Error("catalog digest");
 }
 const available=entries.filter(x=>x.metadataStatus==="available").length;
 const live=entries.filter(x=>x.actualStartTime).length;
 const url="https://github.com/"+repo+"/releases/download/owner-captions-v1/"+name;
 await updateIndex(marker+"\n[Скачать каталог JSON]("+url+")\n\nВсего SRT — "+entries.length+". С метаданными — "+available+". С фактическим временем начала — "+live+".\n\nВ именах файлов указано московское время. `live` означает начало трансляции, `published` — публикацию видео.");
 for(const a of old)if(a.name!==name)await request(assets+a.id,"DELETE");
 await db.put("catalogNext",pending?0:now+day);
}
