// Internal fixed source plans for the future full-archive executor.
// A plan is a conservative upper bound, not permission, an API request,
// or a replacement for the authoritative shared quota coordinator.
export const FULL_QUEUE_OPERATION=/^archive-q-[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const HEX=/^[a-f0-9]{64}$/;
const plans=Object.freeze({catalog_page:22,inspect:71,one_track:271});
const need=(ok,code)=>{if(!ok)throw new Error(code)};
export function fullPlanUnits(kind){
 need(typeof kind==="string"&&Object.hasOwn(plans,kind),"full_plan_invalid");
 return plans[kind];
}
export function fullPlanBinding(kind,evidenceSha256){
 need(typeof evidenceSha256==="string"&&HEX.test(evidenceSha256)&&evidenceSha256!=="0".repeat(64),"full_plan_evidence_invalid");
 return "full-v1|"+kind+"|"+evidenceSha256+"|"+fullPlanUnits(kind);
}
export function readFullPlan(row){
 if(!row||typeof row.operation_id!=="string"||!FULL_QUEUE_OPERATION.test(row.operation_id))return null;
 const m=typeof row.request_hash==="string"?row.request_hash.match(/^youtube-quota-coordinator-v2\|youtube-archive-owner\|full-v1\|(catalog_page|inspect|one_track)\|([a-f0-9]{64})\|(22|71|271)$/):null;
 need(m&&m[2]!=="0".repeat(64)&&Number(m[3])===fullPlanUnits(m[1])&&Number(row.units)===fullPlanUnits(m[1]),"full_plan_binding_invalid");
 return {kind:m[1],evidenceSha256:m[2]};
}
// A successful journal ends at the exact planned step. Absence is a separate
// verified source outcome; a transport error or incomplete response is UNKNOWN.
export function fullOutcomeAllowed(plan,outcome,entries){
 if(!plan||!Array.isArray(entries)||entries.length<2||entries.some(s=>s.completedUtc===null||s.httpStatus!==200))return false;
 const kinds=entries.map(s=>s.kind),n=kinds.findIndex(k=>k!=="channels");
 if(n<1||n>20)return false;
 const tail=kinds.slice(n).join(",");
 if(plan.kind==="catalog_page")return outcome==="catalog_page_verified"&&(tail==="playlist_items"||tail==="playlist_items,videos");
 if(outcome==="video_unavailable")return tail==="videos";
 if(outcome==="no_eligible_track")return tail==="videos,captions";
 if(outcome==="multiple_eligible_tracks"||outcome==="target_track_unavailable")return plan.kind==="one_track"&&tail==="videos,captions";
 if(outcome==="metadata_verified")return plan.kind==="inspect"&&tail==="videos,captions";
 if(outcome==="asset_verified")return plan.kind==="one_track"&&tail==="videos,captions,caption_content";
 return false;
}
