import test from "node:test";
import assert from "node:assert/strict";
import {archivePolicyFromForm,archivePolicyForForm,configuredArchivePolicy} from "./archive-consent.mjs";
const env={ARCHIVE_CONSENT:{},ARCHIVE_CONSENT_POLICY_VERSION:"p1",ARCHIVE_CONSENT_POLICY_SHA256:"a".repeat(64),ARCHIVE_CONSENT_POLICY_URL:"https://fixture.invalid/privacy"};
const accept={archive_opt_in:"accept",archive_policy_version:env.ARCHIVE_CONSENT_POLICY_VERSION,archive_policy_sha256:env.ARCHIVE_CONSENT_POLICY_SHA256};
const form=(values,duplicate=null)=>{const f=new FormData;for(const [k,v] of Object.entries(values))f.set(k,v);if(duplicate)f.append(duplicate,values[duplicate]);return f;};
test("form opt-in is separate and absent by default",()=>{
 assert.equal(archivePolicyFromForm(form({decision:"approve"}),env),null);
 assert.equal(archivePolicyForForm({...env,ARCHIVE_CONSENT:null}),null);
 assert.deepEqual(archivePolicyFromForm(form(accept),env),configuredArchivePolicy(env));
});
test("form rejects stale, duplicate, forged and missing policy bindings",()=>{
 for(const key of Object.keys(accept)){
  assert.throws(()=>archivePolicyFromForm(form({...accept,[key]:"untrusted"}),env),/archive_policy_changed/);
  assert.throws(()=>archivePolicyFromForm(form(accept,key),env),/archive_policy_changed/);
 }
 assert.throws(()=>archivePolicyFromForm(form(accept),{...env,ARCHIVE_CONSENT_POLICY_URL:"http://fixture.invalid/privacy"}),/archive_policy_changed/);
 assert.throws(()=>archivePolicyFromForm(form(accept),{...env,ARCHIVE_CONSENT:null}),/archive_policy_changed/);
});
