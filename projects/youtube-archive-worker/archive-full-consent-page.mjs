// Owner-facing consent-only page. GET is read-only. The code is entered
// in a same-origin form, not a URL, and is not an OAuth credential.
import {ORIGIN,escape} from "./oauth-logic.mjs";
import {archivePolicyFromForm} from "./archive-consent.mjs";
import {FULL_ARCHIVE_POLICY} from "./archive-full-notice.mjs";
import {SCHEDULED_CONSENT_PATH,scheduledConsentAvailable,confirmScheduledConsent} from "./archive-scheduled-grant.mjs";
const headers={"content-type":"text/html; charset=utf-8","cache-control":"no-store","referrer-policy":"no-referrer","x-content-type-options":"nosniff","x-frame-options":"DENY","content-security-policy":"default-src 'none'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'","permissions-policy":"camera=(), microphone=(), geolocation=()"};
const page=(body,status=200)=>new Response('<!doctype html><html lang="ru"><meta charset="utf-8"><title>Архив стримов</title>'+body+'</html>',{status,headers});
const invalid=()=>page("<h1>Подтверждение не выполнено</h1><p>Код отсутствует, истёк или не соответствует текущим условиям.</p>",400);
async function boundedForm(request){
 const len=request.headers.get("content-length");
 if(len!==null&&(!/^\d+$/.test(len)||Number(len)>4096))throw Error("form_too_large");
 if(!request.body)throw Error("form_missing");
 const reader=request.body.getReader();let count=0,parts=[];
 try{for(;;){const {done,value}=await reader.read();if(done)break;count+=value.byteLength;if(count>4096)throw Error("form_too_large");parts.push(value)}}
 catch(e){try{await reader.cancel()}catch{};throw e}finally{reader.releaseLock()}
 const raw=new Uint8Array(count);let at=0;for(const x of parts){raw.set(x,at);at+=x.byteLength}
 if(len!==null&&Number(len)!==count)throw Error("form_incomplete");
 return new URLSearchParams(new TextDecoder("utf-8",{fatal:true}).decode(raw));
}
export async function scheduledConsentPage(request,env){
 const u=new URL(request.url);
 if(u.origin!==ORIGIN||u.pathname!==SCHEDULED_CONSENT_PATH||u.search||!(await scheduledConsentAvailable(env)))return page("<h1>Форма недоступна</h1>",404);
 if(request.method==="GET")return page('<h1>Постоянные условия облачного архива</h1><p>Используется уже действующее подключение ChatGPT. Новые права Google не запрашиваются. Код действует десять минут и подтверждает только условия, а не доступ к аккаунту.</p><p><a href="'+escape(FULL_ARCHIVE_POLICY.url)+'" rel="noopener noreferrer">Прочитать полные условия</a> ('+escape(FULL_ARCHIVE_POLICY.version)+').</p><form method="post" action="'+SCHEDULED_CONSENT_PATH+'"><label>Одноразовый код <input name="code" required pattern="[a-f0-9]{32}" maxlength="32" autocomplete="off"></label><p><label><input type="checkbox" name="archive_opt_in" value="accept" required> Я прочитал полные условия и разрешаю автономную обработку всего моего авторизованного каталога, включая фоновое обновление доступа и сохранение в приватный архив.</label></p><input type="hidden" name="archive_policy_version" value="'+escape(FULL_ARCHIVE_POLICY.version)+'"><input type="hidden" name="archive_policy_sha256" value="'+escape(FULL_ARCHIVE_POLICY.sha256)+'"><button type="submit">Подтвердить условия</button></form>');
 if(request.method!=="POST")return page("<h1>Метод недоступен</h1>",405);
 if(request.headers.get("origin")!==ORIGIN||!/^application\/x-www-form-urlencoded(?:;\s*charset=UTF-8)?$/i.test(request.headers.get("content-type")??""))return invalid();
 try{
  const f=await boundedForm(request),keys=[...f.keys()].sort().join(",");
  if(keys!=="archive_opt_in,archive_policy_sha256,archive_policy_version,code"||!archivePolicyFromForm(f,env))return invalid();
  const result=await confirmScheduledConsent(env,f.get("code"));
  if(!result.confirmed)return invalid();
  return page("<h1>Условия подтверждены</h1><p>Вернитесь в ChatGPT для завершения привязки уже действующего подключения. Повторная авторизация Google не требуется, если действующее разрешение действительно.</p>");
 }catch{return invalid()}
}
