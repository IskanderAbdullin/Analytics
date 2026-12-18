import {syncCatalog} from "./archive-catalog.mjs";
import {ORIGIN,CALLBACK,configured,googleAuthorize,googleToken,checkOwner} from "./oauth-logic.mjs";
import {prepareArchiveEnv,github,validateSrt} from "./cloud-archive.mjs";
const encoder=new TextEncoder();
const queue=env=>env.ARCHIVE_CONSENT.get(env.ARCHIVE_CONSENT.idFromName("scheduled-captions-v1"));
const headers={"Cache-Control":"no-store","Referrer-Policy":"no-referrer","Content-Type":"text/html; charset=utf-8",
 "Content-Security-Policy":"default-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'self' https://accounts.google.com"};
const page=(body,status=200,cookie={})=>new Response('<!doctype html><html lang="ru"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Архив YouTube</title><h1>Архив субтитров YouTube</h1>'+body+'</html>',{status,headers:{...headers,...cookie}});
const links='<p><a href="/archive/privacy">Политика конфиденциальности архива</a> · <a href="/archive/terms">Условия использования архива</a></p>';
const privacy=`<h2>Политика конфиденциальности архива</h2>
<p>18 декабря 2026 года. Эта политика распространяется на фоновую очередь владельца одного канала. Архив использует YouTube API Services для поиска записей владельца и сохранения субтитров. <a href="https://policies.google.com/privacy">Политика конфиденциальности Google</a>.</p>
<h3>Доступ и данные</h3>
<p>После согласия Google OAuth предоставляет доступ youtube.force-ssl для получения субтитров. Очередь читает данные YouTube и не изменяет видео. При входе браузер на десять минут сохраняет защищённый технический cookie для проверки ответа Google. Cloudflare обрабатывает запросы, хранит ключ обновления доступа, идентификаторы канала и видео, состояние очереди, метаданные и контрольные суммы.</p>
<p>Закрытый репозиторий GitHub хранит SRT и версии каталога JSON. Участникам репозитория доступны тексты, названия, языки, идентификаторы, ссылки, длительность, даты публикации и архивации и, при наличии, время трансляции. Цель обработки — личный поиск и чтение записей владельцем. <a href="https://www.cloudflare.com/privacypolicy/">Cloudflare</a> · <a href="https://docs.github.com/en/site-policy/privacy-policies/github-general-privacy-statement">GitHub</a>.</p>
<h3>Сроки и управление</h3>
<p>Повторная проверка дорожек начинается с 24-го дня. Данные API требуется обновить или удалить в пределах 30 дней. Предыдущие версии файлов, каталога и устаревшие записи очереди требуют отдельной ручной проверки. Автоматического удаления нет.</p>
<p>Для прекращения доступа используйте <a href="https://myaccount.google.com/connections">подключения Google</a>. Это может отключить другие подключения приложения. При потере авторизации очередь приостанавливается. Отзыв доступа сам по себе не стирает файлы. При отзыве требуется оперативная ручная очистка в сроки YouTube.</p>
<p>Вопросы и запросы об удалении направляйте на <a href="mailto:allshortsmedia@gmail.com">allshortsmedia@gmail.com</a>. Укажите нужные файлы или весь архив, без ключей доступа. Владелец подтверждает операцию по электронной почте. Запрос на удаление требуется исполнить как можно скорее, в течение семи календарных дней. Удаление копий не меняет оригиналы на YouTube.</p>`;
const terms=`<h2>Условия использования архива</h2><p>18 декабря 2026 года. Доступ предназначен только для владельца настроенного канала. Используя архив, вы соглашаетесь соблюдать <a href="https://www.youtube.com/t/terms">Условия использования YouTube</a>.</p>
<p>Разрешайте обработку только материалов, которыми вы вправе распоряжаться. Проверьте участников закрытого репозитория. Доступность архива зависит от разрешений, квоты и работы внешних сервисов. Владелец отвечает за своевременное обновление и удаление данных, включая предыдущие версии.</p>`;
const notice=links+`<p>Для владельца настроенного канала. Каждые пять минут Cloudflare продолжает обход ваших видео и скачивает доступные дорожки SRT в закрытый GitHub Releases. Используется вся доступная квота. YouTube не изменяется.</p>
<p>Google запрашивает youtube.force-ssl. Для работы без открытого чата Cloudflare хранит ключ обновления Google и очередь идентификаторов. Файлы, идентификаторы видео и языки, названия, даты публикации, фактическое время трансляций и длительность доступны участникам вашего приватного репозитория. Дорожки обновляются с 24-го дня. При сбое обновления владелец должен обеспечить обновление или ручное удаление в пределах 30 дней.</p>
<p>Для остановки очереди отзовите доступ приложения в <a href="https://myaccount.google.com/connections">Google</a>. Это также отключит другие подключения приложения. После отзыва требуется ручная очистка владельцем в сроки YouTube. Удаление архива требует прямого подтверждения владельца по электронной почте. Оригиналы на YouTube сохраняются.</p>
<p><a href="https://www.youtube.com/t/terms">Условия YouTube</a> · <a href="https://policies.google.com/privacy">Политика Google</a> · <a href="https://www.cloudflare.com/privacypolicy/">Cloudflare</a> · <a href="https://docs.github.com/en/site-policy/privacy-policies/github-general-privacy-statement">GitHub</a></p>
<form method="post" action="/archive/start"><label><input type="checkbox" required name="agree" value="1">Принимаю условия архива и YouTube, ознакомился с политикой архива и разрешаю постоянное архивирование с указанной обработкой данных.</label><p><button>Подключить через Google</button></p></form>`;
export function scheduledArchive(env){return env.ARCHIVE_CONSENT?.idFromName?queue(env).runArchive():undefined}
export async function entry(req,env){
 const url=new URL(req.url),state=url.searchParams.get("state")||"";
 if(url.origin===ORIGIN&&["/archive/privacy","/archive/terms"].includes(url.pathname)){
  if(req.method!=="GET"&&req.method!=="HEAD")return page("",405);
  return page(req.method==="HEAD"?"":(url.pathname.endsWith("/privacy")?privacy:terms)+links+'<a href="/archive/start">Вернуться к подключению</a>');
 }
 if(url.pathname!=="/archive/start"&&!(url.pathname==="/callback"&&state.startsWith("archive.")))return null;
 try{
  if(url.origin!==ORIGIN||!configured(env)||!env.ARCHIVE_CONSENT)return page("Конфигурация недоступна",503);
  if(url.pathname==="/archive/start"){
   // no-referrer makes browser form POSTs send Origin: null.
   if(req.method==="GET")return page(notice,200,{"Referrer-Policy":"same-origin"});
   if(req.method!=="POST"||req.headers.get("Origin")!==ORIGIN)return page("Не удалось подтвердить источник формы. <a href='/archive/start'>Открыть форму заново</a>",403);
   if((await req.formData()).get("agree")!=="1")return page("Отметьте согласие на архивирование. <a href='/archive/start'>Вернуться к форме</a>",403);
   const verifier=crypto.randomUUID()+crypto.randomUUID();
   const nonce=await hash(encoder.encode(verifier));
   return new Response(null,{status:303,headers:{...headers,Location:await googleAuthorize(env,"archive."+nonce,verifier),
    "Set-Cookie":"__Host-archive="+verifier+"; Secure; HttpOnly; SameSite=Lax; Path=/; Max-Age=600"}});
  }
  const verifier=req.headers.get("Cookie")?.match(/(?:^|; *)__Host-archive=([a-f0-9-]{72})(?:;|$)/)?.[1];
  const code=url.searchParams.get("code");
  if(!verifier||state!=="archive."+await hash(encoder.encode(verifier))||!code||req.method!=="GET")return page("Подключение отменено или истекло. <a href='/archive/start'>Начать заново</a>",400);
  const t=await googleToken(env,{grant_type:"authorization_code",code,redirect_uri:CALLBACK,code_verifier:verifier});
  if(!await checkOwner(env,t.accessToken))return page("Канал не подтверждён. Проверьте выбор канала и квоту YouTube.",403);
  const dest=github(await prepareArchiveEnv(env),fetch);
  await dest.check();
  await queue(env).enableArchive(t.refreshToken);
  return page("Канал и закрытый репозиторий подтверждены. Очередь включена. Первый цикл начнётся в течение пяти минут.",200,{"Set-Cookie":"__Host-archive=; Secure; HttpOnly; SameSite=Lax; Path=/; Max-Age=0"});
 }catch{return page("Не удалось подключить архив. Проверьте доступ Google и GitHub.",502)}
}
const day = 86400000;
const hash = async bytes => Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",bytes)),
  x=>x.toString(16).padStart(2,"0")).join("");
const pacific = () => new Date().toLocaleDateString("sv-SE",{timeZone:"America/Los_Angeles"});
async function json(r,source){
  if(!r.ok) throw Error(source+" HTTP "+r.status);
  return r.json();
}
export function archiveMethod(method="GET"){
 if(!["GET","POST","PATCH"].includes(method))throw Error("Archive deletion is disabled. Manual owner email confirmation required.");
 return method;
}
export async function run(env,db,status={verified:0}){
 const grant=await db.get("grant");
 if(!grant)return;
 const e=await prepareArchiveEnv(env);
 const owner=e.YOUTUBE_OWNER_CHANNEL_ID;
 if(!e.archiveDestinationVerified||grant.owner!==owner)throw Error("archive configuration changed");
 status.stage="github";
 const dest=github(e,fetch);
 await dest.check();
 const repo=dest.path.slice(7),api="https://api.github.com"+dest.path;
 const gh=(url,init={})=>fetch(url,{...init,method:archiveMethod(init.method),redirect:"manual",headers:{
   "User-Agent":"owner-caption-archive",Authorization:"Bearer "+e.ARCHIVE_GITHUB_TOKEN,...init.headers}});
 status.stage="refresh";
 const exhausted=await db.get("quotaDay")===pacific();
 const initialCatalog=!await db.get("catalogInitialized");
 let token;
 if(grant.refreshToken&&(!exhausted||initialCatalog||Date.now()-grant.checked>day)){
  try{
   token=await googleToken(e,{grant_type:"refresh_token",refresh_token:grant.refreshToken},grant);
   await db.delete("authorizationReview");
   await db.put("grant",{...grant,refreshToken:token.refreshToken,checked:Date.now()});
  }catch(err){
   if(err.diagnosticStage==="google_token_invalid_grant"){
    await db.put("authorizationReview",Date.now());
    status.stage="oauth";return;
   }else console.warn("OAuth refresh unavailable");
  }
 }
 if(!grant.refreshToken){status.stage="oauth";return}
 const catalog=(canQuery)=>syncCatalog({db,api,gh,repo,owner,token,hash,now:Date.now(),canQuery});
 try{
 if(exhausted||!token){status.stage=exhausted?"quota":"oauth";return}
 status.stage="cursor";
 const q=await db.get("cursor")||{scanAt:0};
 const now=Date.now();
 const pending=async()=>await db.list({prefix:"due:",end:"due:"+(Date.now()+1),limit:5});
 if(q.scanAt>now&&!(await pending()).size)return;
    const yt=async (route,params)=>{
      const r=await fetch("https://www.googleapis.com/youtube/v3/"+route+"?"+new URLSearchParams(params),
        {headers:{Authorization:"Bearer "+token.accessToken},redirect:"manual"});
      if(!r.ok){
        status.http=r.status;
        const reason=(await r.json().catch(()=>({}))).error?.errors?.[0]?.reason;
        if(["quotaExceeded","dailyLimitExceeded"].includes(reason)){
          await db.put("quotaDay",pacific());
          throw Error("daily quota");
        }
        if(r.status===404||reason==="forbidden") throw Error("track unavailable");
        throw Error("YouTube HTTP "+r.status);
      }
      return r;
    };
    status.stage="channel";
    // Request id explicitly: contentDetails alone does not select the channel id.
    let ch,pageToken;
    do{
      const channels=await (await yt("channels",{mine:"true",part:"id,contentDetails",maxResults:50,...(pageToken?{pageToken}:{})})).json();
      ch=channels.items?.find(c=>c.id===owner);
      pageToken=channels.nextPageToken;
    }while(!ch&&pageToken);
    if(!ch){status.stage="mismatch";throw Error("wrong channel")}
    if(Date.now()>=q.scanAt){
      status.stage="playlist";
      const page=await (await yt("playlistItems",{playlistId:ch.contentDetails.relatedPlaylists.uploads,
        part:"contentDetails",maxResults:50,...(q.nextPage?{pageToken:q.nextPage}:{})})).json();
      status.stage="enqueue";
      for(const item of page.items){
        const id=item.contentDetails.videoId;
        if(/^[\w-]{11}$/.test(id)&&!await db.get("video:"+id)){
          const task="due:"+now+":"+id;
          await db.put({[task]:id,["video:"+id]:{tracks:{}}});
        }
      }
      q.nextPage=page.nextPageToken||"";
      q.scanAt=q.nextPage?0:now+day;
      await db.put("cursor",q);
    }
    status.stage="pending";
    const due=await pending();
    if(!due.size)return;
    status.stage="release";
    const tag="owner-captions-v1";
    let res=await gh(api+"/releases/tags/"+tag);
    if(res.status===404) res=await gh(api+"/releases",{method:"POST",headers:{"Content-Type":"application/json"},
      body:JSON.stringify({tag_name:tag,name:"YouTube captions",draft:false,make_latest:"false"})});
    const release=await json(res,"release");
    if(release.tag_name!==tag||release.draft) throw Error("wrong destination");
    const assetUrl=api+"/releases/"+release.id+"/assets";
    const upload="https://uploads.github.com/repos/"+repo+"/releases/"+release.id+"/assets";
    async function storeCaption(name,bytes,digest,existing){
      let r=existing?null:await gh(upload+"?name="+encodeURIComponent(name),{method:"POST",
        headers:{"Content-Type":"application/octet-stream"},body:bytes});
      let asset;
      if(existing) asset={name,size:bytes.byteLength,id:existing};
      else if(r.status===422){
        for(let page=1;!asset;page++){
          const part=await json(await gh(assetUrl+"?per_page=100&page="+page),"find existing");
          asset=part.find(a=>a.name===name);
          if(!asset&&part.length<100) throw Error("upload rejected");
        }
      }else asset=await json(r,"upload");
      if(asset.name!==name||asset.size!==bytes.byteLength) throw Error("size/name mismatch");
      const expiry="expiry:"+(now+29*day)+":"+asset.id;
      await db.transaction(async txn=>{
        const previous=await txn.get("asset:"+asset.id);
        if(previous&&previous!==expiry)await txn.delete(previous);
        await txn.put("asset:"+asset.id,expiry);
        await txn.put(expiry,{id:asset.id,name,until:now+29*day});
      });
      status.stage="readback";
      let data=await gh(api+"/releases/assets/"+asset.id,{headers:{Accept:"application/octet-stream"}});
      if(data.status===302){
        const url=new URL(data.headers.get("location"));
        if(url.protocol!=="https:"||!url.hostname.endsWith(".githubusercontent.com")) throw Error("asset host");
        data=await fetch(url,{redirect:"manual"});
      }
      if(!data.ok||await hash(await data.arrayBuffer())!==digest) throw Error("readback mismatch");
      return {id:asset.id,expiry};
    }

    for(const [task,videoId] of due){
      const key="video:"+videoId,v=await db.get(key);
      if(!v||v.due>now){await db.delete(task);continue}
      try{
        status.stage="tracks";
        const list=await (await yt("captions",{part:"id,snippet",videoId})).json();
        const tracks=list.items.filter(t=>t.snippet.videoId===videoId&&t.snippet.status==="serving");
        // Resume partial multi-track work before spending quota twice.
        const renewed=[];
        for(const t of tracks){
          const tid=await hash(new TextEncoder().encode(t.id));
          const prev=v.tracks[tid];
          renewed.push(tid);
          if(prev&&prev.at>Date.now()-24*day&&prev.release===release.id) continue;
          status.stage="download";
          const bytes=await (await yt("captions/"+encodeURIComponent(t.id),{tfmt:"srt"})).arrayBuffer();
          validateSrt(bytes,360000000);
          const digest=await hash(bytes);
          const lang=t.snippet.language.replace(/[^a-zA-Z0-9-]/g,"_");
          const name=videoId+"."+lang+"."+tid.slice(0,16)+"."+digest+".srt";
          const same=prev?.digest===digest&&prev.release===release.id&&await db.get(prev.expiry);
          status.stage="upload";
          const current=same?await db.get(prev.expiry):null;
          const asset=await storeCaption(current?.name||name,bytes,digest,same?prev.id:null);
          status.verified++;
          v.tracks[tid]={...asset,digest,release:release.id,at:now};
          await db.transaction(async txn=>{
            if(prev?.id===asset.id&&prev.expiry!==asset.expiry)await txn.delete(prev.expiry);
            await txn.put(key,v);
          });
        }
        v.due=tracks.length?Math.min(...renewed.map(t=>v.tracks[t].at))+24*day:now+7*day;
      }catch(err){
        if(err.message==="daily quota"){status.stage="quota";return}
        status.retry=status.stage;
        if(["invalid_srt","invalid_timing","readback mismatch","track unavailable","asset host"].includes(err.message))status.retry=err.message;
        status.http=Number(/HTTP (\d{3})$/.exec(err.message)?.[1])||status.http;
        v.due=now+(err.message==="track unavailable"?day:3600000);
        console.warn("Caption retry scheduled");
      }
      await db.transaction(async txn=>{
        await txn.put(key,v);
        await txn.put("due:"+v.due+":"+videoId,videoId);
        await txn.delete(task);
      });
    }
 }finally{
  if(initialCatalog||status.verified||Date.now()>=(await db.get("catalogNext")||0)||(!exhausted&&await db.get("catalogDeferred"))){
   const limited=(await db.get("quotaDay"))===pacific();
   await catalog(initialCatalog||!limited);
   await db.put({catalogInitialized:true,catalogDeferred:limited||!token});
  }
 }
}
