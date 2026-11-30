export function quotaDeploymentConfig(existingBindings = [], requested = "") {
  if (!Array.isArray(existingBindings)) throw new Error("invalid_existing_bindings");
  if (requested !== "" && requested !== "YES") throw new Error("quota_namespace_creation_gate_invalid");

  const matches = existingBindings.filter(binding => binding?.name === "QUOTA_COORDINATOR");
  if (matches.length > 1) throw new Error("quota_coordinator_binding_ambiguous");
  if (matches.length === 1 && (
    matches[0].type !== "durable_object_namespace" ||
    matches[0].class_name !== "QuotaCoordinator"
  )) {
    throw new Error("quota_coordinator_binding_mismatch");
  }

  const configure = matches.length === 1 || requested === "YES";
  return {
    configure,
    bindings: [
      { type: "plain_text", name: "QUOTA_DISPATCH_ENABLED", text: "false" },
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
