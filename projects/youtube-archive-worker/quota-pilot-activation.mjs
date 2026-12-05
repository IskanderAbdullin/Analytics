import {parseQuotaObservation} from "./quota-observation.mjs";

// Administrative, short-lived authorization of one exact pilot request.
// A review digest references external evidence; it does not prove the review occurred.
export const PILOT_AUTHORIZATION_BINDING="YOUTUBE_QUOTA_PILOT_AUTHORIZATION";
const MAX_AGE=10*60*1000;
const HEX=/^[a-f0-9]{64}$/;
const legacyKeys="coverageReviewSha256,expiresUtc,projectId,quotaObservedUtc,requestSha256";
const isNextDestination=d=>d&&typeof d==="object"&&!Array.isArray(d)&&Object.keys(d).sort().join(",")==="generation,legacyClaimSha,legacyReleaseBodySha256,legacyReleaseId"&&d.generation===2&&typeof d.legacyClaimSha==="string"&&/^[a-f0-9]{40}$/.test(d.legacyClaimSha)&&typeof d.legacyReleaseBodySha256==="string"&&HEX.test(d.legacyReleaseBodySha256)&&Number.isSafeInteger(d.legacyReleaseId)&&d.legacyReleaseId>0;
const isThirdDestination=d=>d&&typeof d==="object"&&!Array.isArray(d)&&Object.keys(d).sort().join(",")==="generation,previousAssetId,previousClaimSha,previousReleaseBodySha256,previousReleaseId"&&d.generation===3&&Number.isSafeInteger(d.previousAssetId)&&d.previousAssetId>0&&Number.isSafeInteger(d.previousReleaseId)&&d.previousReleaseId>0&&typeof d.previousClaimSha==="string"&&/^[a-f0-9]{40}$/.test(d.previousClaimSha)&&typeof d.previousReleaseBodySha256==="string"&&HEX.test(d.previousReleaseBodySha256);
const iso=v=>typeof v==="string"&&Number.isFinite(Date.parse(v))&&new Date(Date.parse(v)).toISOString()===v;
export function parsePilotAuthorization(raw,projectId,observation,now=Date.now()){
 if(typeof raw!=="string"||raw.length>768||!Number.isFinite(now))return null;
 let x;try{x=JSON.parse(raw)}catch{return null}
 if(!x||typeof x!=="object"||Array.isArray(x))return null;
 const keys=Object.keys(x).sort().join(",");
 const nextKeys="coverageReviewSha256,destination,expiresUtc,projectId,quotaObservedUtc,requestSha256";
 const nextDurationKeys="coverageReviewSha256,destination,expectedDurationSeconds,expiresUtc,projectId,quotaObservedUtc,requestSha256";
 const third=keys===nextDurationKeys&&isThirdDestination(x.destination)&&x.expectedDurationSeconds===681;
 if(!third&&keys!==legacyKeys&&(keys!==nextKeys&&keys!==nextDurationKeys||!isNextDestination(x.destination)))return null;
 // Only reviewed exact durations are allowed; each activation binds one candidate.
 // A caller cannot set this administrative field or widen the existing 18-second pilot.
 if(!third&&keys===nextDurationKeys&&![23,40,60].includes(x.expectedDurationSeconds))return null;
 if(typeof projectId!=="string"||x.projectId!==projectId||!observation||observation.projectId!==projectId||
    typeof x.coverageReviewSha256!=="string"||!HEX.test(x.coverageReviewSha256)||
    typeof x.requestSha256!=="string"||!HEX.test(x.requestSha256)||
    !iso(x.quotaObservedUtc)||!iso(x.expiresUtc)||x.quotaObservedUtc!==observation.observedUtc)return null;
 const observed=Date.parse(x.quotaObservedUtc),expires=Date.parse(x.expiresUtc);
 return observed<=now&&now<expires&&expires<=observed+MAX_AGE?x:null;
}
export function pilotAuthorization(env,now){
 const projectId=env?.YOUTUBE_QUOTA_PROJECT_ID;
 const observation=parseQuotaObservation(env?.YOUTUBE_QUOTA_CONSOLE_OBSERVATION,projectId);
 return parsePilotAuthorization(env?.[PILOT_AUTHORIZATION_BINDING],projectId,observation,now);
}
export function pilotRequestCanonical(a){
 return JSON.stringify([a.videoId,a.trackSha256,a.operation,a.sourceExpiresUtc]);
}
export async function pilotRequestDigest(a){
 const raw=await crypto.subtle.digest("SHA-256",new TextEncoder().encode(pilotRequestCanonical(a)));
 return Array.from(new Uint8Array(raw),x=>x.toString(16).padStart(2,"0")).join("");
}

