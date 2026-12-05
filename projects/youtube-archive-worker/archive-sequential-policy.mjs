import {isFullArchivePolicy} from "./archive-full-notice.mjs";
// Exact notice identities. V3 requires owner review before publication.
// Prior acceptance is usable ONLY for retention checks of an already created V1/V2 copy.
const url="https://youtube-archive-owner.videns42.workers.dev/privacy";
export const PREVIOUS_ARCHIVE_POLICY=Object.freeze({version:"archive-cloud-v2",sha256:"de610e23f30d87e7ed9f7a217c64dd51d87c99905b26ebc50f815ae1b3fbf7dc",url});
export const SEQUENTIAL_ARCHIVE_POLICY=Object.freeze({version:"archive-cloud-v3",sha256:"d255b81cc5d4c679f1d18ee0c640f14a00aadf49ba8774af6e2ae1c503151662",url});
export function policyMatches(a,b){return !!(a&&b&&a.version===b.version&&a.sha256===b.sha256&&a.url===b.url)}
export function isSequentialArchivePolicy(p){return policyMatches(p,SEQUENTIAL_ARCHIVE_POLICY)}
export function isSequentialPolicyTransition(old,next){return policyMatches(old,PREVIOUS_ARCHIVE_POLICY)&&isSequentialArchivePolicy(next)}
export function retentionPolicyMatches(current,record,existingLegacyCopy,existingThirdCopy=false){
 const previous={version:record?.version,sha256:record?.sha256,url:record?.policyUrl};
 return policyMatches(current,previous)||(existingLegacyCopy===true&&isSequentialPolicyTransition(previous,current))||
  (isFullArchivePolicy(current)&&((existingLegacyCopy===true&&(policyMatches(previous,PREVIOUS_ARCHIVE_POLICY)||policyMatches(previous,SEQUENTIAL_ARCHIVE_POLICY)))||(existingThirdCopy===true&&policyMatches(previous,SEQUENTIAL_ARCHIVE_POLICY))));
}
