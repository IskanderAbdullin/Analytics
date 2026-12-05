import {FULL_ARCHIVE_POLICY} from "./archive-full-notice.mjs";
import {isSequentialPolicyTransition,isSequentialArchivePolicy} from "./archive-sequential-policy.mjs";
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
const NAME = "youtube-archive-owner";
const need = (ok, code) => { if (!ok) throw new Error(code); };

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
    // The bundled full notice is implemented and testable, but publishing it
    // before the consent-update flow and full executor are ready is forbidden.
    need(candidate.ARCHIVE_CONSENT_POLICY_VERSION !== FULL_ARCHIVE_POLICY.version, "full_archive_runtime_not_ready");
    const publication = archivePublicationShape(candidate);
    need(publication && publication.policy.url === candidate.ARCHIVE_CONSENT_POLICY_URL &&
      createHash("sha256").update(publication.bytes).digest("hex") === publication.policy.sha256,
      "consent_policy_invalid");
  }
  // Supplying all four exact new policy variables is the administrative transition
  // request. Only the pinned V2 -> V3 identity is accepted, and never with dispatch.
  // The owner's new grant must still be accepted separately before acquisition.
  const policyChanged=!!(oldCount&&provided.length&&!POLICY_KEYS.every(k=>old[k]===supplied[k]));
  if(policyChanged){
    need(!quota.dispatchEnabled&&
      isSequentialPolicyTransition(configuredArchivePolicy(old),configuredArchivePolicy(supplied)),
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
    quotaConfigured: quota.configure,
    projectIdConfigured: quota.projectIdConfigured,
    consentConfigured,
    policyConfigured,
    bindings: [
      ...quota.bindings,
      ...policyBindings,
      ...(consentConfigured ? [{
        type: "durable_object_namespace", name: "ARCHIVE_CONSENT", class_name: "ArchiveConsent",
      }] : []),
    ],
    exports: Object.keys(exports).length ? exports : undefined,
  };
}
