// Separate administrative control-plane attestation of an actual Console read.
// MCP callers cannot create or change this binding.
export const QUOTA_OBSERVATION_BINDING = "YOUTUBE_QUOTA_CONSOLE_OBSERVATION";
const SOURCES = ["google_cloud_console", "google_cloud_console_owner_authorized_agent"];
export function parseQuotaObservation(value, projectId) {
  if (typeof value !== "string" || value.length > 512) return null;
  let x;
  try { x = JSON.parse(value); } catch { return null; }
  if (!x || typeof x !== "object" || Array.isArray(x) ||
      Object.keys(x).sort().join(",") !== "limitUnits,observedUtc,projectId,source,usedUnits" ||
      typeof projectId !== "string" || !/^[a-z][a-z0-9-]{4,28}[a-z0-9]$/.test(projectId) ||
      x.projectId !== projectId || !SOURCES.includes(x.source) ||
      !Number.isSafeInteger(x.limitUnits) || x.limitUnits <= 0 ||
      !Number.isSafeInteger(x.usedUnits) || x.usedUnits < 0 || x.usedUnits > x.limitUnits ||
      typeof x.observedUtc !== "string" || !Number.isFinite(Date.parse(x.observedUtc)) ||
      new Date(Date.parse(x.observedUtc)).toISOString() !== x.observedUtc) return null;
  return x;
}
export function observationMatches(env, body, observed) {
  const record = parseQuotaObservation(env[QUOTA_OBSERVATION_BINDING], env.YOUTUBE_QUOTA_PROJECT_ID);
  return !!record && record.projectId === body.projectId &&
    record.observedUtc === new Date(observed).toISOString() &&
    record.limitUnits === body.limitUnits && record.usedUnits === body.usedUnits &&
    record.source === body.source;
}
