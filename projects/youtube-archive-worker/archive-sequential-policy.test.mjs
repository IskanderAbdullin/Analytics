import test from "node:test";
import assert from "node:assert/strict";
import {PREVIOUS_ARCHIVE_POLICY as v2,SEQUENTIAL_ARCHIVE_POLICY as v3,isSequentialPolicyTransition,isSequentialArchivePolicy,retentionPolicyMatches} from "./archive-sequential-policy.mjs";
const record={version:v2.version,sha256:v2.sha256,policyUrl:v2.url};
test("policy transition is exact, one-directional and never changes an old grant into new consent",()=>{
 assert.equal(isSequentialPolicyTransition(v2,v3),true);
 assert.equal(isSequentialPolicyTransition(v3,v2),false);
 assert.equal(isSequentialArchivePolicy(v2),false);
 for(const key of ["version","sha256","url"]){
  assert.equal(isSequentialPolicyTransition({...v2,[key]:"unexpected"},v3),false);
  assert.equal(isSequentialPolicyTransition(v2,{...v3,[key]:"unexpected"}),false);
 }
 assert.equal(retentionPolicyMatches(v3,record,true),true);
 assert.equal(retentionPolicyMatches(v3,record,false),false);
 assert.equal(retentionPolicyMatches(v3,record,"true"),false);
 assert.equal(retentionPolicyMatches(v2,record,false),true);
 assert.equal(retentionPolicyMatches({...v3,sha256:"0".repeat(64)},record,true),false);
 assert.equal(retentionPolicyMatches(v3,{...record,sha256:"0".repeat(64)},true),false);
});

import {FULL_ARCHIVE_POLICY as full} from "./archive-full-notice.mjs";
test("full-policy transition keeps legacy retention only, with generation-three distinct from older releases",()=>{
 const r2={version:v2.version,sha256:v2.sha256,policyUrl:v2.url},r3={version:v3.version,sha256:v3.sha256,policyUrl:v3.url};
 assert.equal(retentionPolicyMatches(full,r2),false);
 assert.equal(retentionPolicyMatches(full,r3),false);
 assert.equal(retentionPolicyMatches(full,r2,true),true);
 assert.equal(retentionPolicyMatches(full,r3,true),true);
 assert.equal(retentionPolicyMatches(full,r3,false,true),true);
 assert.equal(retentionPolicyMatches(full,r2,false,true),false);
 assert.equal(retentionPolicyMatches(v3,r2,false,true),false);
 assert.equal(retentionPolicyMatches({...full,sha256:"0".repeat(64)},r3,false,true),false);
});
