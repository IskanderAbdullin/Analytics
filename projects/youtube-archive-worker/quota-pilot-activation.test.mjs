import test from "node:test";
import assert from "node:assert/strict";
import {quotaDeploymentConfig} from "./quota-deployment-config.mjs";
import {parsePilotAuthorization} from "./quota-pilot-activation.mjs";
const now=Date.parse("2026-12-03T17:40:00.000Z");
const project="test-youtube-project",observedUtc=new Date(now-1000).toISOString();
const observation={projectId:project,observedUtc,usedUnits:1,limitUnits:10000,source:"google_cloud_console"};
const auth={projectId:project,quotaObservedUtc:observedUtc,expiresUtc:new Date(now+599000).toISOString(),coverageReviewSha256:"c".repeat(64),requestSha256:"d".repeat(64)};
const raw=x=>JSON.stringify(x);
const config=(a,obs=observation,t=now)=>quotaDeploymentConfig([],"YES",project,raw(obs),a,t);
test("deployment is opt-in, exactly scoped and cannot silently restore an old authorization",()=>{
 assert.equal(config("").dispatchEnabled,false);
 const accepted=config(raw(auth));assert.equal(accepted.dispatchEnabled,true);
 assert.ok(accepted.bindings.some(b=>b.name==="YOUTUBE_QUOTA_PILOT_AUTHORIZATION"&&b.text===raw(auth)));
 const old=accepted.bindings;assert.equal(quotaDeploymentConfig(old,"",project,"","",now).dispatchEnabled,false);
});
test("activation requires same observed project and timestamp, exact fields, and a live bounded interval",()=>{
 for(const patch of [{projectId:"other-project-id"},{quotaObservedUtc:new Date(now-2000).toISOString()},{expiresUtc:new Date(now+599001).toISOString()},{expiresUtc:new Date(now).toISOString()},{requestSha256:"bad"},{coverageReviewSha256:"bad"},{extra:"no"}]){
  assert.equal(parsePilotAuthorization(raw({...auth,...patch}),project,observation,now),null);
  assert.throws(()=>config(raw({...auth,...patch})),/quota_pilot_authorization_invalid/);
 }
 assert.equal(parsePilotAuthorization(raw(auth),project,observation,Date.parse(auth.expiresUtc)),null);
 assert.equal(parsePilotAuthorization(raw(auth),project,observation,now-2000),null);
 assert.throws(()=>quotaDeploymentConfig([],"YES",project,"",raw(auth),now),/quota_pilot_authorization_invalid/);
});

test("reviewed short durations require exact generation two and reject all other durations",()=>{
 const destination={generation:2,legacyClaimSha:"a".repeat(40),legacyReleaseBodySha256:"b".repeat(64),legacyReleaseId:11};
 const a={...auth,destination,expectedDurationSeconds:23};
 for(const duration of [23,40,60]){
  const accepted={...a,expectedDurationSeconds:duration};
  assert.equal(parsePilotAuthorization(raw(accepted),project,observation,now)?.expectedDurationSeconds,duration);
  assert.equal(config(raw(accepted)).dispatchEnabled,true);
 }
 for(const patch of [{expectedDurationSeconds:41},{expectedDurationSeconds:59},{expectedDurationSeconds:61},{expectedDurationSeconds:18},{expectedDurationSeconds:"23"},{expectedDurationSeconds:"40"},{expectedDurationSeconds:"60"},{expectedDurationSeconds:0},{expectedDurationSeconds:40.1},{destination:undefined},{destination:{...destination,generation:1}}]){
  assert.equal(parsePilotAuthorization(raw({...a,...patch}),project,observation,now),null);
 }
 assert.equal(parsePilotAuthorization(raw(auth),project,observation,now)?.expectedDurationSeconds,undefined);
});


test("long trial authorization permits only exact 681 seconds and bound previous copy",()=>{
 const destination={generation:3,previousAssetId:24,previousReleaseId:13,previousReleaseBodySha256:"b".repeat(64),previousClaimSha:"a".repeat(40)};
 const a={...auth,destination,expectedDurationSeconds:681};
 assert.equal(parsePilotAuthorization(raw(a),project,observation,now)?.expectedDurationSeconds,681);
 assert.equal(config(raw(a)).dispatchEnabled,true);
 for(const patch of [{expectedDurationSeconds:680},{expectedDurationSeconds:682},{expectedDurationSeconds:60},{expectedDurationSeconds:"681"},{expectedDurationSeconds:undefined},{destination:{...destination,previousAssetId:0}},{destination:{...destination,previousReleaseId:0}},{destination:{...destination,previousClaimSha:"x"}},{destination:{...destination,extra:true}}]){
  assert.equal(parsePilotAuthorization(raw({...a,...patch}),project,observation,now),null);
 }
});
