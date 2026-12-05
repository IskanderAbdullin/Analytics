import { configuredArchivePolicy } from "./archive-consent.mjs";
import { ORIGIN } from "./oauth-logic.mjs";
import { FULL_ARCHIVE_NOTICE_TEXT, FULL_ARCHIVE_NOTICE_BINDING, FULL_ARCHIVE_NOTICE_BYTES, FULL_ARCHIVE_POLICY, isFullArchivePolicy } from "./archive-full-notice.mjs";

export const ARCHIVE_NOTICE_PATH = "/privacy";
export const ARCHIVE_NOTICE_URL = ORIGIN + ARCHIVE_NOTICE_PATH;
export const MAX_NOTICE_BYTES = 4800;
const encoder = new TextEncoder();

// Only owner-reviewed public notice text may be supplied. This validates exact
// byte identity and destination, not the accuracy or legal sufficiency of text.
export function archivePublicationShape(env) {
  const policy = configuredArchivePolicy(env);
  const binding = env?.ARCHIVE_CONSENT_POLICY_TEXT;
  const bundled = binding === FULL_ARCHIVE_NOTICE_BINDING;
  if (bundled && !isFullArchivePolicy(policy)) return null;
  if (policy?.version === FULL_ARCHIVE_POLICY.version && (!bundled || !isFullArchivePolicy(policy))) return null;
  const text = bundled ? FULL_ARCHIVE_NOTICE_TEXT : binding;
  if (!policy || policy.url !== ARCHIVE_NOTICE_URL ||
      typeof text !== "string" || !text.trim() || text.startsWith("\uFEFF") ||
      /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(text)) return null;
  const bytes = encoder.encode(text);
  if ((bundled ? bytes.length !== FULL_ARCHIVE_NOTICE_BYTES : bytes.length > MAX_NOTICE_BYTES) || new TextDecoder().decode(bytes) !== text) return null;
  return { policy, text, bytes };
}

export async function verifiedArchivePublication(env) {
  const publication = archivePublicationShape(env);
  if (!publication) return null;
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", publication.bytes));
  const hex = Array.from(digest, x => x.toString(16).padStart(2, "0")).join("");
  return hex === publication.policy.sha256 ? publication : null;
}

export async function archiveNoticeResponse(request, env) {
  const headers = {
    "content-type": "text/plain; charset=utf-8",
    "cache-control": "no-store",
    "x-content-type-options": "nosniff",
    "x-frame-options": "DENY",
    "content-security-policy": "default-src 'none'; frame-ancestors 'none'",
    "referrer-policy": "no-referrer",
  };
  if (request.method !== "GET" && request.method !== "HEAD") {
    return new Response("Method not allowed", {status:405, headers:{...headers, allow:"GET, HEAD"}});
  }
  const publication = await verifiedArchivePublication(env);
  if (!publication) {
    return new Response(request.method === "HEAD" ? null : "Notice unavailable", {status:404, headers});
  }
  return new Response(request.method === "HEAD" ? null : publication.bytes, {
    status:200, headers,
  });
}
