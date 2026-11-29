// Short-lived administrator-only stage markers. Never store OAuth inputs or private data.
const PREFIX="ytarchive:diag:v1:";
const TTL=900;
const STAGES=new Set([
 "callback_validated","google_declined_or_missing_code","google_token_network",
 "google_token_invalid_client","google_token_invalid_grant","google_token_denied",
 "google_token_http_error","google_token_invalid_response","google_token_scope_missing",
 "google_token_refresh_missing","google_token_ok","owner_api_unauthorized","owner_api_forbidden",
 "owner_api_error","owner_not_matched","owner_verified","mcp_grant_failed","mcp_grant_completed",
 "mcp_code_exchange_accepted","mcp_authenticated","mcp_scope_denied","unknown_callback_error"
]);
export function newDiagnostic(){return {id:crypto.randomUUID(),until:Date.now()+TTL*1000}}
export async function mark(env,diagnostic,stage){
 if(!STAGES.has(stage)||!diagnostic||typeof diagnostic.id!=="string"||
    !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(diagnostic.id)||
    !Number.isFinite(diagnostic.until)||diagnostic.until<=Date.now()||
    diagnostic.until>Date.now()+TTL*1000)return false;
 // No public diagnostics endpoint. Only the Worker administrator can inspect these KV keys.
 // Best effort: diagnostics must not affect the authorization decision.
 try{
  await env.OAUTH_KV.put(PREFIX+diagnostic.id+":"+stage,JSON.stringify({stage,utc:new Date().toISOString()}),{expirationTtl:TTL});
  return true;
 }catch{return false}
}
export function safeStage(error){return STAGES.has(error?.diagnosticStage)?error.diagnosticStage:"unknown_callback_error"}
