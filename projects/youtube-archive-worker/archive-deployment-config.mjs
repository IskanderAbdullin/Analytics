import {FULL_ARCHIVE_POLICY,isFullArchivePolicy} from "./archive-full-notice.mjs";
import {isSequentialPolicyTransition,isSequentialArchivePolicy,policyMatches,PREVIOUS_ARCHIVE_POLICY,SEQUENTIAL_ARCHIVE_POLICY} from "./archive-sequential-policy.mjs";
import {configuredArchivePolicy} from "./archive-consent.mjs";
import { createHash } from "node:crypto";
import { archivePublicationShape } from "./archive-policy-publication.mjs";
import { quotaDeploymentConfig } from "./quota-deployment-config.mjs";

export const POLICY_KEYS = [
  "ARCHIVE_CONSENT_POLICY_VERSION",
  "ARCHIVE_CONSENT_POLICY_SHA256",
  "ARCHIVE_CONSENT_POLICY_URL",
  "ARCHIVE_CONSENT_POLICY_TEXT",
];
export const FULL_PREPARATION_FLAGS=Object.freeze({
 ARCHIVE_FULL_DISPATCH_ENABLED:"false",
 ARCHIVE_FULL_MAINTENANCE_ENABLED:"true",
 ARCHIVE_SCHEDULED_GRANTS_ENABLED:"true",
 ARCHIVE_FULL_CONSENT_TRANSITION_ENABLED:"true"
});
export const FULL_PREPARATION_KEYS=[...Object.keys(FULL_PREPARATION_FLAGS),"ARCHIVE_SCHEDULED_GRANT_KEY"];
const NAME = "youtube-archive-owner";
const need = (ok, code) => { if (!ok) throw new Error(code); };

// This is a publication/enrollment preparation gate, NOT authorization to
// fetch YouTube data. No deployment path in this generation enables full
// dispatch. Secret values are never read or supplied by this script.
export function fullPreparationConfig({existingBindings,requested,oldPolicy,nextPolicy,consentExists,quotaExists,legacyDispatchEnabled}){
 need(requested===""||requested==="YES","full_archive_prepare_gate_invalid");
 const current=isFullArchivePolicy(oldPolicy),next=isFullArchivePolicy(nextPolicy);
 const flags=Object.keys(FULL_PREPARATION_FLAGS);
 const records={};
 for(const name of FULL_PREPARATION_KEYS){
  const rows=existingBindings.filter(b=>b?.name===name);
  need(rows.length<=1,"full_archive_binding_ambiguous");
  if(rows.length){
   const b=rows[0];
   need(name==="ARCHIVE_SCHEDULED_GRANT_KEY"?b.type==="secret_text":b.type==="plain_text"&&["true","false"].includes(b.text),"full_archive_binding_invalid");
   records[name]=b;
  }
 }
 // A staged secret alone is harmless while the legacy policy is active.
 if(!current&&!next){
  need(requested===""&&flags.every(k=>records[k]?.text!=="true"),"full_archive_runtime_not_ready");
  return {prepared:false,bindings:[]};
 }
 need(next&&consentExists&&quotaExists&&!legacyDispatchEnabled&&records.ARCHIVE_SCHEDULED_GRANT_KEY?.type==="secret_text","full_archive_runtime_not_ready");
 need(records.ARCHIVE_FULL_DISPATCH_ENABLED?.text!=="true","full_archive_dispatch_not_supported");
 if(!current){
  need(requested==="YES"&&(policyMatches(oldPolicy,PREVIOUS_ARCHIVE_POLICY)||policyMatches(oldPolicy,SEQUENTIAL_ARCHIVE_POLICY)),"full_archive_runtime_not_ready");
 }else if(requested===""){
  need(flags.every(k=>records[k]?.text===FULL_PREPARATION_FLAGS[k]),"full_archive_preparation_binding_mismatch");
 }
 return {prepared:true,bindings:flags.map(name=>({type:"plain_text",name,text:FULL_PREPARATION_FLAGS[name]}))};
}
export function archiveDeploymentConfig(existingBindings = [], options = {}) {
  need(Array.isArray(existingBindings), "invalid_existing_bindings");
  const requested = options.consentNamespace ?? "";
  need(requested === "" || requested === "YES", "consent_namespace_creation_gate_invalid");

  // Never replace or bind another Worker's Durable Object namespace.
  for (const b of existingBindings.filter(b =>
    b?.name === "ARCHIVE_CONSENT" || b?.name === "QUOTA_COORDINATOR")) {
    need((!b.script_name || b.script_name === NAME) && !b.environment,
      "archive_external_namespace_binding");
  }
  const quota = quotaDeploymentConfig(existingBindings, options.quotaNamespace ?? "",
    options.projectId ?? "", options.quotaObservation ?? "",options.pilotAuthorization ?? "", options.now ?? Date.now());
  const matches = existingBindings.filter(b => b?.name === "ARCHIVE_CONSENT");
  need(matches.length <= 1, "consent_namespace_binding_ambiguous");
  if (matches.length) {
    need(matches[0].type === "durable_object_namespace" &&
      matches[0].class_name === "ArchiveConsent", "consent_namespace_binding_mismatch");
  }

  // Policy identity is atomic. Do not publish, replace, or guess a policy here.
  const old = {};
  for (const key of POLICY_KEYS) {
    const rows = existingBindings.filter(b => b?.name === key);
    need(rows.length <= 1, "consent_policy_binding_ambiguous");
    if (rows.length) {
      need(rows[0].type === "plain_text" && typeof rows[0].text === "string",
        "consent_policy_binding_mismatch");
      old[key] = rows[0].text;
    }
  }
  const supplied = options.policy ?? {};
  const provided = POLICY_KEYS.filter(k => supplied[k] !== undefined && supplied[k] !== "");
  need(provided.length === 0 || provided.length === POLICY_KEYS.length,
    "consent_policy_incomplete");
  const oldCount = Object.keys(old).length;
  need(oldCount === 0 || oldCount === POLICY_KEYS.length, "consent_policy_incomplete");
  for (const candidate of [oldCount ? old : null, provided.length ? supplied : null]) {
    if (!candidate) continue;
    const publication = archivePublicationShape(candidate);
    need(publication && publication.policy.url === candidate.ARCHIVE_CONSENT_POLICY_URL &&
      createHash("sha256").update(publication.bytes).digest("hex") === publication.policy.sha256,
      "consent_policy_invalid");
  }
  // Supplying all four exact new policy variables is the administrative transition
  // request. Only the pinned V2 -> V3 identity is accepted, and never with dispatch.
  // The owner's new grant must still be accepted separately before acquisition.
  const oldPolicy=configuredArchivePolicy(old),nextPolicy=configuredArchivePolicy(provided.length?supplied:old);
  const full=fullPreparationConfig({existingBindings,requested:options.prepareFullArchive??"",oldPolicy,nextPolicy,consentExists:matches.length===1,quotaExists:existingBindings.some(b=>b?.name==="QUOTA_COORDINATOR")&&quota.configure,legacyDispatchEnabled:quota.dispatchEnabled});
  const policyChanged=!!(oldCount&&provided.length&&!POLICY_KEYS.every(k=>old[k]===supplied[k]));
  if(policyChanged){
    need(!quota.dispatchEnabled&&
      (full.prepared||isSequentialPolicyTransition(oldPolicy,nextPolicy)),
      "consent_policy_binding_mismatch");
  }
  if(provided.length&&isSequentialArchivePolicy(configuredArchivePolicy(supplied)))need(!!oldCount,"consent_policy_binding_mismatch");
  if(quota.dispatchEnabled&&isSequentialArchivePolicy(configuredArchivePolicy(provided.length?supplied:old))){
    need(!!oldCount&&!policyChanged,"consent_policy_binding_mismatch");
  }
  const consentConfigured = matches.length === 1 || requested === "YES";
  const policyConfigured = !!(oldCount || provided.length);
  need(consentConfigured === policyConfigured, "consent_namespace_and_policy_required");
  const policyBindings = provided.length && (!oldCount||policyChanged)
    ? POLICY_KEYS.map(name => ({type: "plain_text", name, text: supplied[name]})) : [];
  const exports = {
    ...quota.exports,
    ...(consentConfigured ? { ArchiveConsent: {type: "durable-object", storage: "sqlite"} } : {}),
  };
  need(!quota.dispatchEnabled || (consentConfigured && policyConfigured), "pilot_authorization_requires_consent_policy");
  return {
    dispatchEnabled:quota.dispatchEnabled,
    fullPrepared:full.prepared,
    fullPublicationChanged:full.prepared&&!isFullArchivePolicy(oldPolicy),
    quotaConfigured: quota.configure,
    projectIdConfigured: quota.projectIdConfigured,
    consentConfigured,
    policyConfigured,
    bindings: [
      ...quota.bindings,
      ...policyBindings,
      ...full.bindings,
      ...(consentConfigured ? [{
        type: "durable_object_namespace", name: "ARCHIVE_CONSENT", class_name: "ArchiveConsent",
      }] : []),
    ],
    exports: Object.keys(exports).length ? exports : undefined,
  };
}
