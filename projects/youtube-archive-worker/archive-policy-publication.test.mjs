import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { ARCHIVE_NOTICE_URL, MAX_NOTICE_BYTES, archivePublicationShape, verifiedArchivePublication, archiveNoticeResponse } from "./archive-policy-publication.mjs";
import { archiveDeploymentConfig } from "./archive-deployment-config.mjs";
const body="Synthetic public notice.\n";
const policy={
 ARCHIVE_CONSENT_POLICY_VERSION:"fixture-1",
 ARCHIVE_CONSENT_POLICY_URL:ARCHIVE_NOTICE_URL,
 ARCHIVE_CONSENT_POLICY_SHA256:createHash("sha256").update(body).digest("hex"),
 ARCHIVE_CONSENT_POLICY_TEXT:body,
};
test("verified notice returns precisely the configured public bytes and hardened headers",async()=>{
 const p=await verifiedArchivePublication(policy);
 assert.equal(p.text,body);
 const res=await archiveNoticeResponse(new Request(ARCHIVE_NOTICE_URL),policy);
 assert.equal(res.status,200);
 assert.equal(await res.text(),body);
 assert.equal(res.headers.get("cache-control"),"no-store");
 assert.equal(res.headers.get("x-content-type-options"),"nosniff");
 const head=await archiveNoticeResponse(new Request(ARCHIVE_NOTICE_URL,{method:"HEAD"}),policy);
 assert.equal(head.status,200);assert.equal(await head.text(),"");
 assert.equal((await archiveNoticeResponse(new Request(ARCHIVE_NOTICE_URL,{method:"POST"}),policy)).status,405);
});
test("missing, altered, oversize, foreign URL or malformed notice cannot be served or authorize deployment",async()=>{
 for(const env of [{},{...policy,ARCHIVE_CONSENT_POLICY_TEXT:""},{...policy,ARCHIVE_CONSENT_POLICY_TEXT:body+"changed"},
  {...policy,ARCHIVE_CONSENT_POLICY_URL:"https://other.invalid/privacy"},
  {...policy,ARCHIVE_CONSENT_POLICY_TEXT:"a".repeat(MAX_NOTICE_BYTES+1)},
  {...policy,ARCHIVE_CONSENT_POLICY_TEXT:"\uFEFF"+body},
  {...policy,ARCHIVE_CONSENT_POLICY_TEXT:body+"\u0000"},
  {...policy,ARCHIVE_CONSENT_POLICY_TEXT:"\ud800"}]){
   assert.equal(await verifiedArchivePublication(env),null);
   assert.equal((await archiveNoticeResponse(new Request(ARCHIVE_NOTICE_URL),env)).status,404);
   assert.throws(()=>archiveDeploymentConfig([],{consentNamespace:"YES",policy:env}));
 }
 assert.ok(archivePublicationShape(policy));
 assert.ok(archiveDeploymentConfig([],{consentNamespace:"YES",policy}).policyConfigured);
});
test("UTF-8 size measured in bytes, not characters",()=>{
 const text="я".repeat(MAX_NOTICE_BYTES/2+1);
 assert.equal(archivePublicationShape({...policy,ARCHIVE_CONSENT_POLICY_TEXT:text}),null);
});
