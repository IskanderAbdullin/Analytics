import test from "node:test";
import assert from "node:assert/strict";
import {DatabaseSync} from "node:sqlite";
import {QuotaCoordinator} from "./quota-coordinator.mjs";
const oldDdl=`
        CREATE TABLE IF NOT EXISTS quota_snapshots (
          pacific_day TEXT PRIMARY KEY,
          observed_utc TEXT NOT NULL,
          limit_units INTEGER NOT NULL CHECK(limit_units > 0),
          console_used INTEGER NOT NULL CHECK(console_used >= 0),
          effective_used INTEGER NOT NULL CHECK(effective_used >= 0),
          ledger_total_at_observation INTEGER NOT NULL CHECK(ledger_total_at_observation >= 0),
          source TEXT NOT NULL,
          owner_principal TEXT NOT NULL,
          project_id TEXT NOT NULL,
          attested INTEGER NOT NULL DEFAULT 0 CHECK(attested IN (0,1))
        );
        CREATE TABLE IF NOT EXISTS quota_operations (
          operation_id TEXT PRIMARY KEY,
          pacific_day TEXT NOT NULL,
          client_id TEXT NOT NULL,
          units INTEGER NOT NULL CHECK(units > 0),
          status TEXT NOT NULL CHECK(status IN ('reserved', 'started', 'success', 'unknown', 'closed_unused')),
          request_hash TEXT NOT NULL,
          reserved_utc TEXT NOT NULL,
          expires_utc TEXT NOT NULL,
          snapshot_observed_utc TEXT NOT NULL,
          project_id TEXT NOT NULL,
          started_utc TEXT,
          settled_utc TEXT,
          observation_attested INTEGER NOT NULL DEFAULT 0 CHECK(observation_attested IN (0,1))
        );
        CREATE TABLE IF NOT EXISTS quota_active_lease (
          singleton INTEGER PRIMARY KEY CHECK(singleton = 1),
          operation_id TEXT NOT NULL UNIQUE,
          created_utc TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS quota_operations_by_day
          ON quota_operations(pacific_day, status);
      `;
const projectId="test-youtube-project",ts="2026-11-30T18:00:00.000Z",now=Date.parse(ts);
const op="p3-download-aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
test("exact production v2 SQLite schema migrates without releasing historical unknown",()=>{
 const db=new DatabaseSync(":memory:");
 db.exec(oldDdl);
 db.prepare("INSERT INTO quota_snapshots VALUES (?,?,?,?,?,?,?,?,?,?)").run("2026-11-30",ts,10000,1,292,291,"google_cloud_console","UC"+"a".repeat(22),projectId,1);
 db.prepare("INSERT INTO quota_operations VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)").run(op,"2026-11-30","youtube-archive-owner",291,"unknown","youtube-quota-coordinator-v2|youtube-archive-owner|291",ts,"2026-11-30T18:10:00.000Z",ts,projectId,ts,ts,1);
 db.prepare("INSERT INTO quota_active_lease VALUES (?,?,?)").run(1,op,ts);
 const storage={sql:{exec(query,...args){
  if(!args.length&&!/^\s*(SELECT|PRAGMA)\b/i.test(query)){db.exec(query);return {toArray:()=>[]}}
  const s=db.prepare(query);if(/^\s*(SELECT|PRAGMA)\b/i.test(query)){const rows=s.all(...args);return {toArray:()=>rows,one:()=>{assert.equal(rows.length,1);return rows[0]}}}
  s.run(...args);return {toArray:()=>[]}
 }},transactionSync(fn){db.exec("BEGIN IMMEDIATE");try{const r=fn();db.exec("COMMIT");return r}catch(e){db.exec("ROLLBACK");throw e}}};
 const env={CLOCK:()=>now,YOUTUBE_QUOTA_PROJECT_ID:projectId};
 for(let i=0;i<2;i++){
  const c=new QuotaCoordinator({storage},env);
  assert.equal(c.status().activeLease.operationId,op);
  assert.equal(c.status().activeLease.status,"unknown");
  assert.equal(c.status().activeLease.startedUtc,ts);
  assert.equal(c.status().activeLease.settledUtc,ts);
  assert.equal(c.status().activeLease.reservedUnits,291);
  assert.equal(c.status().chargedUnits,291);
  assert.equal(c.status().snapshot.effectiveUsedUnits,292);
  const body={operationId:op,projectId,evidence:{outcome:"selected_track_changed",steps:[["channels",1],["videos",1],["captions",50]].map(([kind,units])=>({kind,units,httpStatus:200,startedUtc:ts,completedUtc:ts}))}};
  assert.throws(()=>c.terminalNoContent(body),/terminal_not_started/);
  assert.equal(c.reserve({operationId:op,projectId,clientId:"youtube-archive-owner",units:291}).status,"unknown");
  assert.throws(()=>c.reserve({operationId:"p3-download-bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",projectId,clientId:"youtube-archive-owner",units:291}),/shared_executor_lease_busy/);
 }
 const row=db.prepare("SELECT * FROM quota_operations").get();assert.equal(row.status,"unknown");assert.equal(row.terminal_evidence,null);
 assert.equal(db.prepare("SELECT COUNT(*) AS n FROM quota_active_lease").get().n,1);
});
