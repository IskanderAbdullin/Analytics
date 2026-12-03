import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { ARCHIVE_NOTICE_URL } from "./archive-policy-publication.mjs";
import { readFileSync } from "node:fs";
import { archiveDeploymentConfig, POLICY_KEYS } from "./archive-deployment-config.mjs";
import { archivePolicyForForm } from "./archive-consent.mjs";
const noticeText="Synthetic notice for local tests only.\n";
const policy = {
  ARCHIVE_CONSENT_POLICY_VERSION: "fixture-1",
  ARCHIVE_CONSENT_POLICY_SHA256: createHash("sha256").update(noticeText).digest("hex"),
  ARCHIVE_CONSENT_POLICY_URL: ARCHIVE_NOTICE_URL,
  ARCHIVE_CONSENT_POLICY_TEXT: noticeText,
};
const quota = {quotaNamespace: "YES", projectId: "test-youtube-project"};
const consent = {consentNamespace: "YES", policy};
const doBinding = (name, class_name) => ({type: "durable_object_namespace", name, class_name});
const policyBindings = POLICY_KEYS.map(name => ({type: "plain_text", name, text: policy[name]}));
const old = [
  ...policyBindings,
  doBinding("ARCHIVE_CONSENT", "ArchiveConsent"),
  doBinding("QUOTA_COORDINATOR", "QuotaCoordinator"),
  {type:"plain_text",name:"YOUTUBE_QUOTA_PROJECT_ID",text:"test-youtube-project"},
];
test("default keeps dispatch disabled and creates no namespace", () => {
  const c = archiveDeploymentConfig();
  assert.deepEqual(c.bindings,[{type:"plain_text",name:"QUOTA_DISPATCH_ENABLED",text:"false"}]);
  assert.equal(c.exports,undefined);
  assert.equal(c.consentConfigured,false);
  assert.equal(c.policyConfigured,false);
});
test("combined explicit gates declare both SQLite classes and the exact policy", () => {
  const c = archiveDeploymentConfig([], {...quota,...consent});
  assert.equal(c.quotaConfigured,true);
  assert.equal(c.consentConfigured,true);
  assert.equal(c.policyConfigured,true);
  assert.deepEqual(c.exports,{
    QuotaCoordinator:{type:"durable-object",storage:"sqlite"},
    ArchiveConsent:{type:"durable-object",storage:"sqlite"},
  });
  assert.ok(c.bindings.some(b=>b.name==="QUOTA_DISPATCH_ENABLED"&&b.text==="false"));
  assert.deepEqual(c.bindings.filter(b=>POLICY_KEYS.includes(b.name)),policyBindings);
  const env = Object.fromEntries(c.bindings.map(b=>[b.name,b.text]));
  env.ARCHIVE_CONSENT={};
  assert.deepEqual(archivePolicyForForm(env),{version:policy.ARCHIVE_CONSENT_POLICY_VERSION,sha256:policy.ARCHIVE_CONSENT_POLICY_SHA256,url:policy.ARCHIVE_CONSENT_POLICY_URL});
});
test("existing consent and quota namespaces retained without policy rewrite", () => {
  const c=archiveDeploymentConfig(old);
  assert.equal(c.consentConfigured,true);
  assert.equal(c.projectIdConfigured,true);
  assert.equal(c.bindings.filter(b=>POLICY_KEYS.includes(b.name)).length,0);
  assert.ok(c.bindings.some(b=>b.name==="ARCHIVE_CONSENT"));
  assert.ok(c.bindings.some(b=>b.name==="QUOTA_COORDINATOR"));
  assert.deepEqual(archiveDeploymentConfig(old,{...consent,...quota}).exports,c.exports);
});
test("reject partial or malformed policy and half-configured consent",()=>{
  assert.throws(()=>archiveDeploymentConfig([], {consentNamespace:"YES"}),/consent_namespace_and_policy_required/);
  assert.throws(()=>archiveDeploymentConfig([], {policy}),/consent_namespace_and_policy_required/);
  assert.throws(()=>archiveDeploymentConfig([], {consentNamespace:"yes",policy}),/consent_namespace_creation_gate_invalid/);
  assert.throws(()=>archiveDeploymentConfig([], {consentNamespace:"YES",policy:{ARCHIVE_CONSENT_POLICY_VERSION:"v1"}}),/consent_policy_incomplete/);
  for(const url of ["http://fixture.invalid/privacy","https://fixture.invalid/privacy?q=1","https://fixture.invalid/privacy#fragment"]){
    assert.throws(()=>archiveDeploymentConfig([], {consentNamespace:"YES",policy:{...policy,ARCHIVE_CONSENT_POLICY_URL:url}}),/consent_policy_invalid/);
  }
  assert.throws(()=>archiveDeploymentConfig([], {consentNamespace:"YES",policy:{...policy,ARCHIVE_CONSENT_POLICY_SHA256:"fake"}}),/consent_policy_invalid/);
});
test("reject ambiguous/mismatched/cross-Worker namespaces and policy changes",()=>{
  assert.throws(()=>archiveDeploymentConfig([...old,old[0]]),/consent_policy_binding_ambiguous/);
  assert.throws(()=>archiveDeploymentConfig([...old,old[4]]),/consent_namespace_binding_ambiguous/);
  assert.throws(()=>archiveDeploymentConfig(old,{policy:{...policy,ARCHIVE_CONSENT_POLICY_VERSION:"v2"}}),/consent_policy_binding_mismatch/);
  assert.throws(()=>archiveDeploymentConfig([doBinding("ARCHIVE_CONSENT","Wrong")]),/consent_namespace_binding_mismatch/);
  assert.throws(()=>archiveDeploymentConfig([{...old[4],script_name:"different-worker"}]),/archive_external_namespace_binding/);
  assert.throws(()=>archiveDeploymentConfig([{...old[5],environment:"production"}]),/archive_external_namespace_binding/);
  assert.throws(()=>archiveDeploymentConfig([old[0],old[4]]),/consent_policy_incomplete/);
});
test("deployment entrypoint uses combined bindings, explicit exports and safe health checks",()=>{
  const deploy=readFileSync(new URL("./deploy-oauth.mjs",import.meta.url),"utf8");
  const oauth=readFileSync(new URL("./oauth.mjs",import.meta.url),"utf8");
  const health=readFileSync(new URL("./archive-deployment-health.mjs",import.meta.url),"utf8");
  assert.ok(deploy.includes("archiveDeploymentConfig("));
  assert.ok(deploy.includes("await waitForArchiveHealth(base,archiveConfig)"));
  assert.ok(oauth.includes("version:ARCHIVE_WORKER_VERSION"));
  assert.ok(deploy.includes("...archiveConfig.bindings"));
  assert.ok(deploy.includes("exports:archiveConfig.exports"));
  assert.ok(health.includes("h.archiveConsentConfigured===config.consentConfigured"));
  assert.ok(health.includes("h.archivePolicyConfigured===config.policyConfigured"));
  assert.ok(health.includes("h.quotaDispatchEnabled===config.dispatchEnabled"));
  assert.ok(oauth.includes('export {ArchiveConsent} from "./archive-consent-do.mjs"'));
  assert.ok(oauth.includes("archivePolicyConfigured:!!configuredArchivePolicy(env)"));
  assert.ok(health.includes("h.archivePolicyPublished===config.policyConfigured"));
});
