export function quotaDeploymentConfig(existingBindings = [], requested = "", projectId = "") {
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
  return {
    configure,
    projectIdConfigured: effectiveProjectId !== "",
    bindings: [
      { type: "plain_text", name: "QUOTA_DISPATCH_ENABLED", text: "false" },
      ...(projectId ? [{ type: "plain_text", name: "YOUTUBE_QUOTA_PROJECT_ID", text: projectId }] : []),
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
