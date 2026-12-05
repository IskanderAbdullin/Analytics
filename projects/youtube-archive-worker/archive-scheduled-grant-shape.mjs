// Shape checks shared by the private consent store and the Worker-only vault.
import {FULL_ARCHIVE_POLICY} from "./archive-full-notice.mjs";
const HEX=/^[a-f0-9]{64}$/,GRANT=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/,CHANNEL=/^UC[A-Za-z0-9_-]{22}$/,PROJECT=/^[a-z][a-z0-9-]{4,28}[a-z0-9]$/;
const valid=(r,v)=>typeof v==="string"&&r.test(v);
export function scheduledEnvelopeShape(e){
 return !!(e&&typeof e==="object"&&!Array.isArray(e)&&Object.keys(e).sort().join(",")==="channel,ciphertext,clientSha256,grantId,iv,policySha256,projectId,providerGrantSha256,revision"&&valid(CHANNEL,e.channel)&&valid(PROJECT,e.projectId)&&valid(GRANT,e.grantId)&&valid(GRANT,e.revision)&&valid(HEX,e.clientSha256)&&valid(HEX,e.providerGrantSha256)&&e.providerGrantSha256!=="0".repeat(64)&&e.policySha256===FULL_ARCHIVE_POLICY.sha256&&valid(/^[A-Za-z0-9_-]{16}$/,e.iv)&&valid(/^[A-Za-z0-9_-]{24,8192}$/,e.ciphertext));
}
export async function scheduledClientBinding(env){
 if(!valid(/^[a-zA-Z0-9_-]+\.apps\.googleusercontent\.com$/,env?.GOOGLE_CLIENT_ID)||!valid(PROJECT,env?.YOUTUBE_QUOTA_PROJECT_ID))return null;
 return Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(env.GOOGLE_CLIENT_ID))),x=>x.toString(16).padStart(2,"0")).join("");
}
