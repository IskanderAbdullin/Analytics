import { QUOTA_OBSERVATION_BINDING, parseQuotaObservation } from "./quota-observation.mjs";
import { PILOT_AUTHORIZATION_BINDING, parsePilotAuthorization } from "./quota-pilot-activation.mjs";

export function quotaDeploymentConfig(existingBindings = [], requested = "", projectId = "", observation = "", authorization = "", now = Date.now()) {
  if (!Array.isArray(existingBindings)) throw new Error("invalid_existing_bindings");
  if (requested !== "" && requested !== "YES") throw new Error("quota_namespace_creation_gate_invalid");

  const projectBindings = existingBindings.filter(binding => binding?.name === "YOUTUBE_QUOTA_PROJECT_ID");
  if (projectBindings.length > 1) throw new Error("quota_project_id_binding_ambiguous");
  if (projectBindings.length === 1 && projectBindings[0].type !== "plain_text") {
    throw new Error("quota_project_id_binding_mismatch");
  }
  const existingProjectId = projectBindings[0]?.text ?? "";
  if (projectId !== "" && !/^[a-z][a-z0-9-]{4,28}[a-z0-9]$/.test(projectId)) {
    throw new Error("quota_project_id_invalid");
  }
  if (existingProjectId !== "" && !/^[a-z][a-z0-9-]{4,28}[a-z0-9]$/.test(existingProjectId)) {
    throw new Error("quota_project_id_invalid");
  }
  if (projectId !== "" && existingProjectId !== "" && projectId !== existingProjectId) {
    throw new Error("quota_project_id_binding_mismatch");
  }
  const effectiveProjectId = projectId || existingProjectId;

  const matches = existingBindings.filter(binding => binding?.name === "QUOTA_COORDINATOR");
  if (matches.length > 1) throw new Error("quota_coordinator_binding_ambiguous");
  if (matches.length === 1 && (
    matches[0].type !== "durable_object_namespace" ||
    matches[0].class_name !== "QuotaCoordinator"
  )) {
    throw new Error("quota_coordinator_binding_mismatch");
  }

  const configure = matches.length === 1 || requested === "YES";
  if (configure && effectiveProjectId === "") {
    throw new Error("quota_project_identity_unconfigured");
  }
  const attestations = existingBindings.filter(b => b?.name === QUOTA_OBSERVATION_BINDING);
  if (attestations.length > 1 || (attestations.length && attestations[0].type !== "plain_text")) throw new Error("quota_observation_binding_ambiguous");
  const previous = attestations.length ? parseQuotaObservation(attestations[0].text, effectiveProjectId) : null;
  if (attestations.length && !previous) throw new Error("quota_observation_binding_invalid");
  const supplied = observation ? parseQuotaObservation(observation, effectiveProjectId) : null;
  if (observation && (!configure || !supplied)) throw new Error("quota_observation_binding_invalid");
  if (supplied && previous && Date.parse(supplied.observedUtc) < Date.parse(previous.observedUtc)) throw new Error("quota_observation_binding_regression");
  if (supplied && previous && supplied.observedUtc === previous.observedUtc &&
      (supplied.usedUnits !== previous.usedUnits || supplied.limitUnits !== previous.limitUnits || supplied.source !== previous.source)) throw new Error("quota_observation_binding_conflict");
  const activation = authorization ? parsePilotAuthorization(authorization,effectiveProjectId,supplied??previous,now) : null;
  if (authorization && (!configure || !activation)) throw new Error("quota_pilot_authorization_invalid");
  return {
    dispatchEnabled: !!activation,
    configure,
    projectIdConfigured: effectiveProjectId !== "",
    bindings: [
      { type: "plain_text", name: "QUOTA_DISPATCH_ENABLED", text: activation ? "true" : "false" },
      ...(projectId ? [{ type: "plain_text", name: "YOUTUBE_QUOTA_PROJECT_ID", text: projectId }] : []),
      ...(supplied ? [{ type: "plain_text", name: QUOTA_OBSERVATION_BINDING, text: JSON.stringify(supplied) }] : []),
      ...(activation ? [{ type:"plain_text",name:PILOT_AUTHORIZATION_BINDING,text:JSON.stringify(activation) }] : []),
      ...(configure ? [{
        type: "durable_object_namespace",
        name: "QUOTA_COORDINATOR",
        class_name: "QuotaCoordinator",
      }] : []),
    ],
    exports: configure
      ? { QuotaCoordinator: { type: "durable-object", storage: "sqlite" } }
      : undefined,
  };
}
