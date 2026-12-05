import test from "node:test";
import assert from "node:assert/strict";
import {ARCHIVE_WORKER_VERSION,waitForArchiveHealth,matchesArchiveHealth,fullPublicationPreflight} from "./archive-deployment-health.mjs";
const config={dispatchEnabled:false,quotaConfigured:true,projectIdConfigured:true,consentConfigured:true,policyConfigured:true};
const good={ok:true,service:"youtube-archive",version:ARCHIVE_WORKER_VERSION,cloudArchivePilot:true,googleOAuthConfigured:true,oauthDiagnostics:"private-stage-v1",manualRedirectSupported:true,captionCensusMaxIds:50,uploadsCaptionCensus:true,quotaDispatchEnabled:false,quotaCoordinatorConfigured:true,quotaProjectConfigured:true,archiveConsentConfigured:true,archivePolicyConfigured:true,archivePolicyPublished:true,fullPolicyPublished:false,fullConsentAvailable:false,fullMaintenanceEnabled:false,fullDispatchEnabled:false};
test("propagation waits past old code and same-version wrong configuration",async()=>{
 let calls=0,sleeps=0;
 const values=[{...good,version:"0.2.8"},{...good,quotaDispatchEnabled:true},{...good,archivePolicyPublished:false},good];
 const h=await waitForArchiveHealth("https://fixture.invalid",config,{fetcher:async(u,o)=>{
  assert.equal(u,"https://fixture.invalid/healthz");assert.equal(o.redirect,"error");assert.equal(o.cache,"no-store");return Response.json(values[calls++]);
 },sleep:async()=>{sleeps++}});
 assert.deepEqual(h,good);assert.equal(calls,4);assert.equal(sleeps,3);
});
test("unverified configuration fails closed after the bounded number of reads",async()=>{
 let calls=0;
 await assert.rejects(()=>waitForArchiveHealth("https://fixture.invalid",config,{attempts:3,sleep:async()=>{},fetcher:async()=>{calls++;return Response.json({...good,quotaCoordinatorConfigured:false})}}),/expected configuration not verified/);
 assert.equal(calls,3);
 assert.equal(matchesArchiveHealth(good,{...config,dispatchEnabled:true}),false);
 assert.equal(matchesArchiveHealth({...good,quotaDispatchEnabled:true},{...config,dispatchEnabled:true}),true);
});
test("transient read and malformed response cannot be accepted as health",async()=>{
 let calls=0;
 const h=await waitForArchiveHealth("https://fixture.invalid",config,{attempts:4,sleep:async()=>{},fetcher:async()=>{
  calls++;if(calls===1)throw Error("synthetic network failure");
  if(calls===2)return new Response("not json");
  if(calls===3)return Response.json(good,{status:503});
  return Response.json(good);
 }});
 assert.deepEqual(h,good);assert.equal(calls,4);
});

test("the previous deployed release cannot satisfy current generation-aware health",()=>{
 assert.equal(ARCHIVE_WORKER_VERSION,"0.2.19");
 assert.equal(matchesArchiveHealth({...good,version:"0.2.18"},config),false);
 assert.equal(matchesArchiveHealth(good,config),true);
});


test("full preparation health never accepts enabled dispatch or an unavailable enrollment form",()=>{
 const c={...config,fullPrepared:true},h={...good,fullPolicyPublished:true,fullConsentAvailable:true,fullMaintenanceEnabled:true,fullKeyReady:true};
 assert.equal(matchesArchiveHealth(h,c),true);
 for(const key of ["fullPolicyPublished","fullConsentAvailable","fullMaintenanceEnabled","fullKeyReady"])assert.equal(matchesArchiveHealth({...h,[key]:false},c),false);
 assert.equal(matchesArchiveHealth({...h,fullDispatchEnabled:true},c),false);
 assert.equal(matchesArchiveHealth(h,config),false);
});

test("full notice publication must follow a healthy legacy-first deployment with separately provisioned key",()=>{
 const c={...config,fullPrepared:true,fullPublicationChanged:true};
 const prior={...good,cloudArchiveConfigured:true,fullKeyReady:true};
 assert.equal(fullPublicationPreflight(prior,c),true);
 for(const key of ["cloudArchiveConfigured","archivePolicyPublished","archiveConsentConfigured","quotaCoordinatorConfigured","quotaProjectConfigured","fullKeyReady"])assert.equal(fullPublicationPreflight({...prior,[key]:false},c),false);
 for(const key of ["quotaDispatchEnabled","fullDispatchEnabled","fullPolicyPublished","fullConsentAvailable"])assert.equal(fullPublicationPreflight({...prior,[key]:true},c),false);
 assert.equal(fullPublicationPreflight({...prior,version:"0.2.18"},c),false);
 assert.equal(fullPublicationPreflight(null,c),false);
 assert.equal(fullPublicationPreflight(null,{...c,fullPublicationChanged:false}),true);
 assert.equal(fullPublicationPreflight(null,config),true);
});
