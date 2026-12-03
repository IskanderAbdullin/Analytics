export const ORIGIN="https://youtube-archive-owner.videns42.workers.dev";
export const CALLBACK=ORIGIN+"/callback";
export const SCOPE="https://www.googleapis.com/auth/youtube.force-ssl";
export const READ="youtube:read";
export const configured=env=>typeof env.GOOGLE_CLIENT_ID==="string"&&env.GOOGLE_CLIENT_ID.endsWith(".apps.googleusercontent.com")&&typeof env.GOOGLE_CLIENT_SECRET==="string"&&env.GOOGLE_CLIENT_SECRET.length>0&&/^UC[A-Za-z0-9_-]{22}$/.test(env.YOUTUBE_OWNER_CHANNEL_ID??"");
export function permitted(req){
 try{
  const client=new URL(req.clientId),redirect=new URL(req.redirectUri);
  return client.origin==="https://chatgpt.com"&&!client.search&&!client.hash&&(/^\/oauth\/(?:[A-Za-z0-9_-]+\/)?client\.json$/.test(client.pathname))&&
  redirect.origin==="https://chatgpt.com"&&!redirect.search&&!redirect.hash&&(redirect.pathname==="/connector_platform_oauth_redirect"||/^\/connector\/oauth\/[A-Za-z0-9_-]+$/.test(redirect.pathname));
 }catch{return false}
}
export const escape=s=>String(s).replace(/[&<>"']/g,c=>"&#"+c.charCodeAt(0)+";");
export async function googleAuthorize(env,state,verifier){
 const raw=await crypto.subtle.digest("SHA-256",new TextEncoder().encode(verifier));
 const challenge=btoa(String.fromCharCode(...new Uint8Array(raw))).replaceAll("+","-").replaceAll("/","_").replaceAll("=","");
 const url=new URL("https://accounts.google.com/o/oauth2/v2/auth");
 const params={client_id:env.GOOGLE_CLIENT_ID,redirect_uri:CALLBACK,response_type:"code",scope:SCOPE,state,code_challenge:challenge,code_challenge_method:"S256",access_type:"offline",prompt:"consent select_account"};
 for(const [k,v] of Object.entries(params))url.searchParams.set(k,v);
 return url.href;
}
function upstreamFailure(message,stage){const e=new Error(message);e.diagnosticStage=stage;return e}
export async function googleToken(env,params,old){
 let res;
 try{res=await fetch("https://oauth2.googleapis.com/token",{method:"POST",redirect:"manual",headers:{"content-type":"application/x-www-form-urlencoded"},body:new URLSearchParams({client_id:env.GOOGLE_CLIENT_ID,client_secret:env.GOOGLE_CLIENT_SECRET,...params})})}
 catch{throw upstreamFailure("upstream_unavailable","google_token_network")}
 if(res.status>=300&&res.status<400)throw upstreamFailure("upstream_unavailable","google_token_http_error");
 let result;try{result=await res.json()}catch{throw upstreamFailure("upstream_unavailable","google_token_invalid_response")}
 if(!res.ok){
  const reason=result?.error;
  const stage=reason==="invalid_client"?"google_token_invalid_client":reason==="invalid_grant"?"google_token_invalid_grant":
   ["access_denied","unauthorized_client","invalid_scope"].includes(reason)?"google_token_denied":"google_token_http_error";
  throw upstreamFailure(reason==="invalid_grant"?"invalid_grant":"upstream_unavailable",stage);
 }
 if(!result||typeof result.access_token!=="string"||!result.access_token||!Number.isFinite(Number(result.expires_in))||Number(result.expires_in)<60)
  throw upstreamFailure("invalid_grant","google_token_invalid_response");
 if(result.scope&&(typeof result.scope!=="string"||!result.scope.split(/\s+/).includes(SCOPE)))
  throw upstreamFailure("invalid_grant","google_token_scope_missing");
 const refreshToken=result.refresh_token??old?.refreshToken;
 if(typeof refreshToken!=="string"||!refreshToken)throw upstreamFailure("invalid_grant","google_token_refresh_missing");
 return {accessToken:result.access_token,refreshToken,expiresAt:Date.now()+Number(result.expires_in)*1000,channelId:env.YOUTUBE_OWNER_CHANNEL_ID};
}
export async function ownerStatus(env,accessToken,deadline=Infinity){
 let page;
 try{
  for(let i=0;i<20;i++){
   if(Date.now()>=deadline)return "owner_api_error";
   const url=new URL("https://www.googleapis.com/youtube/v3/channels");
   url.searchParams.set("part","id");url.searchParams.set("mine","true");url.searchParams.set("maxResults","50");if(page)url.searchParams.set("pageToken",page);
   const res=await fetch(url,{method:"GET",redirect:"manual",headers:{authorization:"Bearer "+accessToken}});
   if(res.status>=300&&res.status<400)return "owner_api_error";
   if(!res.ok)return res.status===401?"owner_api_unauthorized":res.status===403?"owner_api_forbidden":"owner_api_error";
   const data=await res.json();
   if(!Array.isArray(data.items))return "owner_api_error";
   if(data.items.some(x=>x.id===env.YOUTUBE_OWNER_CHANNEL_ID))return "owner_verified";
   page=data.nextPageToken;if(!page)break;
  }
  return "owner_not_matched";
 }catch{return "owner_api_error"}
}
export async function checkOwner(env,accessToken){return await ownerStatus(env,accessToken)==="owner_verified"}
export async function refresh(env,props){
 if(!configured(env)||props.channelId!==env.YOUTUBE_OWNER_CHANNEL_ID)throw new Error("invalid_grant");
 return {...await googleToken(env,{grant_type:"refresh_token",refresh_token:props.refreshToken},props),archiveConsentGrantId:props.archiveConsentGrantId};
}

// Explicit authorization revocation only, after a durable local stop.
// Never log or return the token or arbitrary provider responses.
export async function revokeGoogleToken(env,props){
 if(!configured(env)||props?.channelId!==env.YOUTUBE_OWNER_CHANNEL_ID||
    typeof props.refreshToken!=="string"||!props.refreshToken)return "unknown";
 try{
  const response=await fetch("https://oauth2.googleapis.com/revoke",{
    method:"POST",redirect:"manual",headers:{"content-type":"application/x-www-form-urlencoded"},
    body:new URLSearchParams({token:props.refreshToken})
  });
  return response.status===200?"confirmed":"unknown";
 }catch{return "unknown"}
}
