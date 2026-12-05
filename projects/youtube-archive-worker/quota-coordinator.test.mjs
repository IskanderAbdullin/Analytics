import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { QuotaCoordinator, historicalLeaseBinding } from "./quota-coordinator.mjs";

class FakeSql {
  constructor(db) { this.db = db; }
  exec(query, ...params) {
    if (params.length === 0 && !/^\s*(SELECT|PRAGMA)\b/i.test(query)) {
      this.db.exec(query);
      return { toArray: () => [], one: () => { throw new Error("no_row"); } };
    }
    const statement = this.db.prepare(query);
    if (/^\s*(SELECT|PRAGMA)\b/i.test(query)) {
      const rows = statement.all(...params);
      return {
        toArray: () => rows,
        one: () => {
          assert.equal(rows.length, 1, "expected exactly one row");
          return rows[0];
        },
      };
    }
    statement.run(...params);
    return { toArray: () => [], one: () => { throw new Error("no_row"); } };
  }
}

class FakeStorage {
  constructor() {
    this.db = new DatabaseSync(":memory:");
    this.sql = new FakeSql(this.db);
  }
  transactionSync(callback) {
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const result = callback();
      this.db.exec("COMMIT");
      return result;
    } catch (error) {
      this.db.exec("ROLLBACK");
      throw error;
    }
  }
}

function trustedBinding(when, patch={}) {
  return JSON.stringify({projectId:"test-youtube-project",source:"google_cloud_console",observedUtc:new Date(when-30000).toISOString(),limitUnits:10000,usedUnits:100,...patch});
}
function fixture(when = Date.parse("2026-11-30T18:00:00Z"), trustedPatch = {}) {
  const storage = new FakeStorage();
  const coordinator = new QuotaCoordinator({ storage }, { CLOCK: () => when, YOUTUBE_QUOTA_PROJECT_ID: "test-youtube-project", YOUTUBE_QUOTA_CONSOLE_OBSERVATION:trustedBinding(when,trustedPatch) });
  const observe = (patch = {}) => coordinator.observe({
    ownerVerification: "owner_grant_verified",
    ownerPrincipal: "UCaaaaaaaaaaaaaaaaaaaaaa",
    projectId: "test-youtube-project",
    source: "google_cloud_console",
    observedUtc: new Date(when - 30000).toISOString(),
    limitUnits: 10000,
    usedUnits: 100,
    ...patch,
  });
  const reserve = (operationId, patch = {}) => coordinator.reserve({
    operationId,
    clientId: "youtube-archive-owner",
    units: 291,
    projectId: "test-youtube-project",
    ...patch,
  });
  return { coordinator, storage, observe, reserve };
}

test("quota observation is bound to the configured Google Cloud project ID", () => {
  const f = fixture();
  assert.throws(() => f.coordinator.observe({
    ownerVerification: "owner_grant_verified",
    ownerPrincipal: "UCaaaaaaaaaaaaaaaaaaaaaa",
    projectId: "different-project",
    source: "google_cloud_console",
    observedUtc: new Date(Date.parse("2026-11-30T18:00:00Z") - 1000).toISOString(),
    limitUnits: 10000,
    usedUnits: 100,
  }), /quota_project_id_mismatch/);
  const missing = new QuotaCoordinator({ storage: new FakeStorage() }, { CLOCK: () => Date.parse("2026-11-30T18:00:00Z") });
  assert.throws(() => missing.observe({
    ownerVerification: "owner_grant_verified",
    ownerPrincipal: "UCaaaaaaaaaaaaaaaaaaaaaa",
    projectId: "test-youtube-project",
    source: "google_cloud_console",
    observedUtc: "2026-11-30T17:59:59Z",
    limitUnits: 10000,
    usedUnits: 100,
  }), /quota_project_identity_unconfigured/);
});

test("v1 database migration preserves operation replay and requires project-bound re-observation", () => {
  const storage = new FakeStorage();
  const id = "p3-download-aaaaaaaaaaaaaaaaaaaaaaaaaaaacafe";
  storage.db.exec(`
    CREATE TABLE quota_snapshots (
      pacific_day TEXT PRIMARY KEY,
      observed_utc TEXT NOT NULL,
      limit_units INTEGER NOT NULL,
      console_used INTEGER NOT NULL,
      effective_used INTEGER NOT NULL,
      ledger_total_at_observation INTEGER NOT NULL,
      source TEXT NOT NULL,
      owner_principal TEXT NOT NULL
    );
    CREATE TABLE quota_operations (
      operation_id TEXT PRIMARY KEY,
      pacific_day TEXT NOT NULL,
      client_id TEXT NOT NULL,
      units INTEGER NOT NULL,
      status TEXT NOT NULL,
      request_hash TEXT NOT NULL,
      reserved_utc TEXT NOT NULL,
      expires_utc TEXT NOT NULL,
      snapshot_observed_utc TEXT NOT NULL,
      started_utc TEXT,
      settled_utc TEXT
    );
    CREATE TABLE quota_active_lease (
      singleton INTEGER PRIMARY KEY CHECK(singleton = 1),
      operation_id TEXT NOT NULL UNIQUE,
      created_utc TEXT NOT NULL
    );
  `);
  storage.db.prepare(`
    INSERT INTO quota_snapshots
      (pacific_day, observed_utc, limit_units, console_used, effective_used, ledger_total_at_observation, source, owner_principal)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `).run("2026-11-30", "2026-11-30T17:59:00.000Z", 10000, 100, 100, 0, "google_cloud_console", "UCaaaaaaaaaaaaaaaaaaaaaa");
  storage.db.prepare(`
    INSERT INTO quota_operations
      (operation_id, pacific_day, client_id, units, status, request_hash, reserved_utc, expires_utc, snapshot_observed_utc, started_utc, settled_utc)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(id, "2026-11-30", "youtube-archive-owner", 291, "unknown",
    "youtube-quota-coordinator-v1|youtube-archive-owner|291",
    "2026-11-30T17:59:01.000Z", "2026-11-30T18:09:00.000Z", "2026-11-30T17:59:00.000Z",
    "2026-11-30T17:59:02.000Z", "2026-11-30T17:59:03.000Z");
  storage.db.prepare("INSERT INTO quota_active_lease (singleton, operation_id, created_utc) VALUES (1, ?, ?)").run(id, "2026-11-30T17:59:01.000Z");

  const coordinator = new QuotaCoordinator({ storage }, {
    CLOCK: () => Date.parse("2026-11-30T18:00:00Z"),
    YOUTUBE_QUOTA_PROJECT_ID: "test-youtube-project",
    YOUTUBE_QUOTA_CONSOLE_OBSERVATION:trustedBinding(Date.parse("2026-11-30T18:00:00Z")),
  });
  const replay = coordinator.reserve({ operationId: id, clientId: "youtube-archive-owner", units: 291, projectId: "test-youtube-project" });
  assert.equal(replay.status, "unknown");
  assert.equal(coordinator.status().snapshot.projectIdentityMatches, false);
  assert.equal(coordinator.status().snapshot.projectId, "");
  assert.throws(() => coordinator.reserve({
    operationId: "p3-download-bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
    clientId: "youtube-archive-owner",
    units: 291,
    projectId: "test-youtube-project",
  }), /quota_project_id_mismatch/);

  coordinator.observe({
    ownerVerification: "owner_grant_verified",
    ownerPrincipal: "UCaaaaaaaaaaaaaaaaaaaaaa",
    projectId: "test-youtube-project",
    source: "google_cloud_console",
    observedUtc: "2026-11-30T17:59:30.000Z",
    limitUnits: 10000,
    usedUnits: 100,
  });
  assert.equal(coordinator.status().snapshot.projectIdentityMatches, true);
  assert.equal(coordinator.status().snapshot.effectiveUsedUnits, 391);
  assert.equal(coordinator.status().activeLease.operationId, id);
});

test("owner verification, snapshot freshness, and quota day fail closed", () => {
  const f = fixture();
  assert.throws(() => f.coordinator.observe({
    ownerVerification: "caller_claimed",
    ownerPrincipal: "UCaaaaaaaaaaaaaaaaaaaaaa",
    source: "google_cloud_console",
    observedUtc: new Date(Date.parse("2026-11-30T18:00:00Z") - 1000).toISOString(),
    limitUnits: 10000,
    usedUnits: 0,
  }), /owner_verification_required/);
  assert.throws(() => f.observe({ observedUtc: "2026-11-30T17:00:00Z" }), /quota_observation_stale/);
  assert.throws(() => f.observe({ source: "cloud_monitoring" }), /unsupported_quota_source/);
  const nextDay = fixture(Date.parse("2026-12-01T08:01:00Z"));
  assert.throws(() => nextDay.observe({ observedUtc: "2026-12-01T07:59:00Z" }), /quota_day_mismatch/);
  assert.equal(f.coordinator.status().snapshot, null);
});

test("one snapshot creates a bounded reservation and records it durably", () => {
  const f = fixture();
  f.observe();
  const ticket = f.reserve("p3-download-aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa");
  assert.equal(ticket.reservedUnits, 291);
  assert.equal(ticket.status, "reserved");
  assert.equal(f.coordinator.status().chargedUnits, 291);
  assert.equal(f.coordinator.status().activeLease.operationId, ticket.operationId);
});

test("concurrent reservations from the active Worker cannot acquire two active leases", async () => {
  const f = fixture();
  f.observe();
  const results = await Promise.allSettled([
    Promise.resolve().then(() => f.reserve("p3-download-aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa1", { clientId: "youtube-archive-owner" })),
    Promise.resolve().then(() => f.reserve("p3-download-bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb2", { clientId: "youtube-archive-owner" })),
  ]);
  assert.equal(results.filter(x => x.status === "fulfilled").length, 1);
  assert.equal(results.filter(x => x.status === "rejected").length, 1);
  assert.equal(f.coordinator.status().operations.length, 1);
});

test("unregistered clients cannot reserve quota", () => {
  const f = fixture();
  f.observe();
  assert.throws(() => f.reserve("p3-download-99999999999999999999999999999999", { clientId: "unknown-client" }), /client_not_registered/);
  assert.equal(f.coordinator.status().operations.length, 0);
});

test("inactive Desktop and legacy local clients remain unregistered", () => {
  const f = fixture();
  f.observe();
  for (const clientId of ["stream-archive-desktop", "github-first-local", "legacy-main-sqlite"]) {
    const operationId = "p3-download-" + clientId.replace(/[^a-z0-9]/g, "").padEnd(32, "x").slice(0, 32);
    assert.throws(() => f.reserve(operationId, { clientId }), /client_not_registered/);
  }
  assert.equal(f.coordinator.status().operations.length, 0);
});

test("same operation replay is idempotent and returns its durable state", () => {
  const f = fixture();
  f.observe();
  const id = "p3-download-cccccccccccccccccccccccccccccccc";
  const first = f.reserve(id);
  const replay = f.reserve(id);
  assert.deepEqual(replay, first);
  const started = f.coordinator.transition({ operationId: id, projectId: "test-youtube-project" }, "started");
  assert.deepEqual(f.reserve(id), { ...first, status: "started" });
  assert.equal(started.newlyStarted,true);
  assert.deepEqual(f.coordinator.transition({ operationId: id, projectId: "test-youtube-project" }, "started"), {...started,newlyStarted:false});
  const success = f.coordinator.transition({ operationId: id }, "success");
  assert.deepEqual(f.coordinator.transition({ operationId: id }, "success"), success);
  assert.throws(() => f.reserve(id, { units: 292 }), /operation_replay_mismatch/);
  assert.equal(f.coordinator.status().operations.length, 1);
});

test("unknown outcome retains quota and blocks all clients", () => {
  const f = fixture();
  f.observe();
  const id = "p3-download-dddddddddddddddddddddddddddddddd";
  f.reserve(id);
  f.coordinator.transition({ operationId: id, projectId: "test-youtube-project" }, "started");
  const unknown = f.coordinator.transition({ operationId: id }, "unknown");
  assert.deepEqual(f.coordinator.transition({ operationId: id }, "unknown"), unknown);
  assert.equal(f.coordinator.status().chargedUnits, 291);
  assert.equal(f.coordinator.status().activeLease.operationId, id);
  assert.throws(() => f.reserve("p3-download-eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee"), /shared_executor_lease_busy/);
});

test("unknown lease blocks all clients across the Pacific quota reset", () => {
  const f = fixture();
  f.observe();
  const id = "p3-download-aaaaaaaaaaaaaaaaaaaaaaaaaaaacccc";
  f.reserve(id);
  f.coordinator.transition({ operationId: id, projectId: "test-youtube-project" }, "started");
  f.coordinator.transition({ operationId: id }, "unknown");
  const nextDayWhen = Date.parse("2026-12-01T08:01:00Z");
  const next = new QuotaCoordinator({ storage: f.storage }, { CLOCK: () => nextDayWhen, YOUTUBE_QUOTA_PROJECT_ID: "test-youtube-project",YOUTUBE_QUOTA_CONSOLE_OBSERVATION:trustedBinding(nextDayWhen,{usedUnits:0}) });
  next.observe({
    ownerVerification: "owner_grant_verified",
    ownerPrincipal: "UCaaaaaaaaaaaaaaaaaaaaaa",
    projectId: "test-youtube-project",
    source: "google_cloud_console",
    observedUtc: new Date(nextDayWhen - 30000).toISOString(),
    limitUnits: 10000,
    usedUnits: 0,
  });
  const replay = next.reserve({
    operationId: id,
    clientId: "youtube-archive-owner",
    units: 291,
    projectId: "test-youtube-project",
  });
  assert.equal(replay.status, "unknown");
  assert.equal(replay.pacificDay, "2026-11-30");
  assert.throws(() => next.reserve({
    operationId: "p3-download-bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
    clientId: "youtube-archive-owner",
    units: 291,
    projectId: "test-youtube-project",
  }), /shared_executor_lease_busy/);
  assert.equal(next.status().activeLease.operationId, id);
});

test("crash after reservation but before source start keeps the global lease", () => {
  const f = fixture();
  f.observe();
  const id = "p3-download-aaaaaaaaaaaaaaaaaaaaaaaaaaaacafe";
  f.reserve(id);
  const restarted = new QuotaCoordinator({ storage: f.storage }, { CLOCK: () => Date.parse("2026-11-30T18:09:00Z"), YOUTUBE_QUOTA_PROJECT_ID: "test-youtube-project" });
  assert.equal(restarted.status().activeLease.operationId, id);
  assert.equal(restarted.status().activeLease.status, "reserved");
  assert.equal(restarted.status().chargedUnits, 291);
  assert.throws(() => restarted.reserve({
    operationId: "p3-download-bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
    clientId: "youtube-archive-owner",
    units: 291,
    projectId: "test-youtube-project",
  }), /shared_executor_lease_busy/);
});

test("crash after started but before source response keeps the global lease", () => {
  const f = fixture();
  f.observe();
  const id = "p3-download-cccccccccccccccccccccccccccccccc";
  f.reserve(id);
  f.coordinator.transition({ operationId: id, projectId: "test-youtube-project" }, "started");
  const restarted = new QuotaCoordinator({ storage: f.storage }, { CLOCK: () => Date.parse("2026-11-30T18:01:00Z"), YOUTUBE_QUOTA_PROJECT_ID: "test-youtube-project" });
  assert.equal(restarted.status().activeLease.operationId, id);
  assert.equal(restarted.status().activeLease.status, "started");
  assert.equal(restarted.status().chargedUnits, 291);
  assert.throws(() => restarted.reserve({
    operationId: "p3-download-dddddddddddddddddddddddddddddddd",
    clientId: "youtube-archive-owner",
    units: 291,
    projectId: "test-youtube-project",
  }), /shared_executor_lease_busy/);
});

test("expired reservation cannot be replayed and remains unresolved", () => {
  const f = fixture();
  f.observe();
  const id = "p3-download-aaaaaaaaaaaaaaaaaaaaaaaaaaaabbbb";
  f.reserve(id);
  const later = new QuotaCoordinator({ storage: f.storage }, { CLOCK: () => Date.parse("2026-11-30T18:11:00Z"), YOUTUBE_QUOTA_PROJECT_ID: "test-youtube-project" });
  assert.throws(() => later.reserve({ operationId: id, clientId: "youtube-archive-owner", units: 291, projectId: "test-youtube-project" }), /reservation_expired/);
  assert.equal(later.status().activeLease.operationId, id);
});

test("successful operation releases the executor lease but remains charged", () => {
  const f = fixture();
  f.observe();
  const first = "p3-download-ffffffffffffffffffffffffffffffff";
  f.reserve(first);
  f.coordinator.transition({ operationId: first, projectId: "test-youtube-project" }, "started");
  f.coordinator.transition({ operationId: first }, "success");
  assert.equal(f.coordinator.status().chargedUnits, 291);
  assert.equal(f.coordinator.status().activeLease, null);
  const second = f.reserve("p3-download-11111111111111111111111111111111");
  assert.equal(second.reservedUnits, 291);
  assert.equal(f.coordinator.status().chargedUnits, 582);
});

test("unused reservation can close only before source start with explicit proof", () => {
  const f = fixture();
  f.observe();
  const id = "p3-download-22222222222222222222222222222222";
  f.reserve(id);
  f.coordinator.transition({ operationId: id, projectId: "test-youtube-project" }, "started");
  assert.throws(() => f.coordinator.transition({ operationId: id, proof: "source_not_started" }, "closed_unused"), /unused_close_requires_unstarted_operation/);
  const id2 = "p3-download-33333333333333333333333333333333";
  const f2 = fixture();
  f2.observe();
  f2.reserve(id2);
  const closed = f2.coordinator.transition({ operationId: id2, proof: "source_not_started" }, "closed_unused");
  assert.deepEqual(f2.coordinator.transition({ operationId: id2 }, "closed_unused"), closed);
  assert.equal(f2.coordinator.status().chargedUnits, 0);
  assert.equal(f2.coordinator.status().activeLease, null);
});

test("snapshot refresh never rebases usage downward and reconciles ledger delta", () => {
  const f = fixture();
  f.observe();
  const id = "p3-download-44444444444444444444444444444444";
  f.reserve(id);
  const when = Date.parse("2026-11-30T18:20:00Z");
  const next = new QuotaCoordinator({ storage: f.storage }, { CLOCK: () => when, YOUTUBE_QUOTA_PROJECT_ID: "test-youtube-project",YOUTUBE_QUOTA_CONSOLE_OBSERVATION:trustedBinding(when) });
  const snapshot = next.observe({
    ownerVerification: "owner_grant_verified",
    ownerPrincipal: "UCaaaaaaaaaaaaaaaaaaaaaa",
    projectId: "test-youtube-project",
    source: "google_cloud_console",
    observedUtc: new Date(when - 30000).toISOString(),
    limitUnits: 10000,
    usedUnits: 100,
  });
  assert.equal(snapshot.effectiveUsedUnits, 391);
  assert.equal(next.status().chargedUnits, 291);
  assert.equal(next.status().snapshot.effectiveUsedUnits, 391);
});

test("coordinator reconstruction reads durable lease and idempotent reservation state", () => {
  const f = fixture();
  f.observe();
  const id = "p3-download-66666666666666666666666666666666";
  const ticket = f.reserve(id);
  const restarted = new QuotaCoordinator({ storage: f.storage }, { CLOCK: () => Date.parse("2026-11-30T18:01:00Z"), YOUTUBE_QUOTA_PROJECT_ID: "test-youtube-project" });
  assert.deepEqual(restarted.reserve({ operationId: id, clientId: "youtube-archive-owner", units: 291, projectId: "test-youtube-project" }), ticket);
  assert.equal(restarted.status().activeLease.operationId, id);
  restarted.transition({ operationId: id, projectId: "test-youtube-project" }, "started");
  const reconstructedAgain = new QuotaCoordinator({ storage: f.storage }, { CLOCK: () => Date.parse("2026-11-30T18:02:00Z") });
  assert.equal(reconstructedAgain.status().activeLease.operationId, id);
  assert.equal(reconstructedAgain.reserve({ operationId: id, clientId: "youtube-archive-owner", units: 291, projectId: "test-youtube-project" }).status, "started");
});

test("quota cap refuses insufficient headroom in an attested observation", () => {
  const f = fixture(undefined,{usedUnits:8800});
  f.observe({ usedUnits: 8800 });
  assert.throws(() => f.reserve("p3-download-55555555555555555555555555555555"), /quota_allocation_insufficient/);
  assert.equal(f.coordinator.status().operations.length, 0);
});


test("live reservation replay and start reject a runtime project change without releasing old lease",()=>{
 const f=fixture(),id="p3-download-ffffffffffffffffffffffffffff1001";
 f.observe();
 const initial=f.reserve(id);
 const moved=new QuotaCoordinator({storage:f.storage},{CLOCK:f.coordinator.env.CLOCK,YOUTUBE_QUOTA_PROJECT_ID:"different-youtube-project"});
 const movedRequest={operationId:id,clientId:"youtube-archive-owner",units:291,projectId:"different-youtube-project"};
 assert.throws(()=>moved.reserve(movedRequest),/quota_project_id_mismatch/);
 assert.throws(()=>moved.transition({operationId:id,projectId:"different-youtube-project"},"started"),/quota_project_id_mismatch/);
 assert.equal(moved.status().activeLease.operationId,id);
 assert.equal(moved.status().activeLease.status,"reserved");
 assert.equal(moved.status().chargedUnits,291);
 assert.equal(initial.projectId,"test-youtube-project");
});
test("unbound legacy reserved lease cannot gain dispatch authority after migration",()=>{
 const f=fixture(),id="p3-download-ffffffffffffffffffffffffffff1002";
 f.observe();
 f.reserve(id);
 if(f.storage.db.prepare("PRAGMA table_info(quota_operations)").all().some(c=>c.name==="project_id"))f.storage.db.exec("ALTER TABLE quota_operations DROP COLUMN project_id");
 const upgraded=new QuotaCoordinator({storage:f.storage},f.coordinator.env);
 const prior={operationId:id,clientId:"youtube-archive-owner",units:291,projectId:"test-youtube-project"};
 assert.throws(()=>upgraded.reserve(prior),/quota_project_id_mismatch/);
 assert.throws(()=>upgraded.transition({operationId:id,projectId:"test-youtube-project"},"started"),/quota_project_id_mismatch/);
 assert.equal(upgraded.status().activeLease.operationId,id);
 assert.equal(upgraded.status().chargedUnits,291);
});

test("new reservation is clipped at Pacific midnight in standard and daylight time",()=>{
 for(const cut of ["2026-12-01T08:00:00.000Z","2026-07-01T07:00:00.000Z",
                   "2026-03-09T07:00:00.000Z","2026-11-02T08:00:00.000Z"]){
  const now=Date.parse(cut)-5000,f=fixture(now);
  f.observe();
  const ticket=f.reserve("p3-download-aaaaaaaaaaaaaaaaaaaaaaaaaaaa9f01");
  assert.equal(ticket.expiresUtc,cut);
 }
});
test("old restricted lease does not cross midnight; history and charge remain",()=>{
 const cut=Date.parse("2026-12-01T08:00:00.000Z");
 const f=fixture(cut-5000),id="p3-download-aaaaaaaaaaaaaaaaaaaaaaaaaaaa9f02";
 f.observe();
 f.reserve(id);
 // Simulate a pre-fix record whose expiry was not clipped at the day boundary.
 f.storage.db.prepare("UPDATE quota_operations SET expires_utc=? WHERE operation_id=?").run(new Date(cut+30000).toISOString(),id);
 const next=new QuotaCoordinator({storage:f.storage},{CLOCK:()=>cut,YOUTUBE_QUOTA_PROJECT_ID:"test-youtube-project"});
 const args={operationId:id,clientId:"youtube-archive-owner",units:291,projectId:"test-youtube-project"};
 assert.throws(()=>next.reserve(args),/quota_day_changed/);
 assert.throws(()=>next.transition(args,"started"),/quota_day_changed/);
 assert.equal(next.status().activeLease.operationId,id);
 assert.equal(next.status().activeLease.status,"reserved");
 assert.equal(f.coordinator.status().chargedUnits,291);
});


test("OAuth bootstrap shares the durable lease, is capped before observation, and cannot authorize a transfer", () => {
  const f = fixture(undefined,{usedUnits:1,source:"google_cloud_console_owner_authorized_agent"}), projectId = "test-youtube-project";
  const op = "oauth-bootstrap-12345678-1234-4123-8123-123456789abc";
  const b = f.coordinator.reserveBootstrap({operationId:op,projectId});
  assert.equal(b.reservedUnits,20);
  assert.equal(b.clientId,"youtube-archive-oauth-bootstrap");
  assert.equal(b.snapshotObservedUtc,"");
  assert.throws(()=>f.reserve("p3-download-before-snapshot"),/fresh_quota_observation_required/);
  assert.throws(()=>f.reserve("forged-bootstrap",{clientId:"youtube-archive-oauth-bootstrap",units:20}),/client_not_registered/);
  f.coordinator.transition({operationId:op,projectId},"started");
  f.coordinator.transition({operationId:op},"success");
  assert.throws(()=>f.coordinator.reserveBootstrap({operationId:"oauth-bootstrap-12345678-1234-4123-8123-123456789abd",projectId}),/bootstrap_quota_observation_required/);
  const snapshot=f.observe({usedUnits:1,source:"google_cloud_console_owner_authorized_agent"});
  assert.equal(snapshot.effectiveUsedUnits,21);
  assert.equal(f.coordinator.status().snapshot.source,"google_cloud_console_owner_authorized_agent");
  assert.equal(f.reserve("p3-download-after-snapshot").reservedUnits,291);
  assert.throws(()=>f.coordinator.reserveBootstrap({operationId:"oauth-bootstrap-12345678-1234-4123-8123-123456789abe",projectId}),/shared_executor_lease_busy/);
});
test("ambiguous bootstrap keeps the same active lease and blocks transfer after a fresh observation",()=>{
  const f = fixture(undefined,{usedUnits:1}), projectId = "test-youtube-project",op="oauth-bootstrap-12345678-1234-4123-8123-123456789abc";
 f.coordinator.reserveBootstrap({operationId:op,projectId});
 f.coordinator.transition({operationId:op,projectId},"started");
 f.coordinator.transition({operationId:op},"unknown");
 f.observe({usedUnits:1});
 assert.equal(f.coordinator.status().activeLease.status,"unknown");
 assert.throws(()=>f.reserve("p3-download-after-ambiguous"),/shared_executor_lease_busy/);
});

test("a fabricated first snapshot cannot establish an external quota baseline",()=>{
 const f=fixture(undefined,{usedUnits:9900,source:"google_cloud_console_owner_authorized_agent"});
 assert.throws(()=>f.observe({usedUnits:0,source:"google_cloud_console_owner_authorized_agent"}),/independent_quota_attestation_required/);
 assert.equal(f.coordinator.status().snapshot,null);
 assert.throws(()=>f.reserve("p3-download-audit-first-observation"),/fresh_quota_observation_required/);
});
test("missing separate administrative observation cannot authorize a snapshot",()=>{
 const f=fixture();
 delete f.coordinator.env.YOUTUBE_QUOTA_CONSOLE_OBSERVATION;
 assert.throws(()=>f.observe(),/independent_quota_attestation_required/);
 assert.equal(f.coordinator.status().chargedUnits,0);
});
test("old unattested snapshot and reservation are retained but cannot start",()=>{
 const f=fixture();
 f.observe();
 const op="p3-download-audit-legacy-observation";
 f.reserve(op);
 f.storage.db.exec("UPDATE quota_snapshots SET attested=0; UPDATE quota_operations SET observation_attested=0");
 assert.equal(f.coordinator.status().snapshot.independentlyAttested,false);
 assert.throws(()=>f.reserve(op),/independent_quota_attestation_required/);
 assert.throws(()=>f.coordinator.transition({operationId:op,projectId:"test-youtube-project"},"started"),/independent_quota_attestation_required/);
 assert.equal(f.coordinator.status().chargedUnits,291);
});

function terminalEvidence(){
 const ts="2026-11-30T18:00:00.000Z";
 return {outcome:"selected_track_changed",steps:[["channels",1],["videos",1],["captions",50]].map(([kind,units])=>({kind,units,httpStatus:200,startedUtc:ts,completedUtc:ts}))};
}
test("terminal no-content settlement preserves full charge and is atomic and idempotent",()=>{
 const f=fixture(),id="p3-download-11111111111111111111111111111111",projectId="test-youtube-project";
 f.observe();f.reserve(id);f.coordinator.transition({operationId:id,projectId},"started");
 const body={operationId:id,projectId,evidence:terminalEvidence()};
 assert.throws(()=>f.coordinator.terminalNoContent(body),/terminal_journal_mismatch/);
 for(const [i,kind] of ["channels","videos","captions"].entries()){
  const step={operationId:id,projectId,ordinal:i+1,kind};
  f.coordinator.sourceStep(step);f.coordinator.sourceStep({...step,httpStatus:200},true);
 }
 const r=f.coordinator.terminalNoContent(body);assert.equal(r.status,"terminal_no_content");assert.equal(r.chargedUnits,291);assert.equal(r.unitsAttempted,52);
 assert.equal(f.coordinator.status().activeLease,null);assert.equal(f.coordinator.status().chargedUnits,291);
 assert.deepEqual(f.coordinator.terminalNoContent(body),r);
 assert.equal(f.reserve(id).status,"terminal_no_content");assert.equal(f.reserve("p3-download-22222222222222222222222222222222").status,"reserved");
});
test("inspection journal rejects caption content and settles metadata with the full charge",()=>{
 const f=fixture(),id="p3-inspect-11111111111111111111111111111111",projectId="test-youtube-project";
 f.observe();f.reserve(id);f.coordinator.transition({operationId:id,projectId},"started");
 const evidence={...terminalEvidence(),outcome:"metadata_inspected"};
 assert.throws(()=>f.coordinator.terminalNoContent({operationId:id,projectId,evidence}),/terminal_journal_mismatch/);
 for(const [i,kind] of ["channels","videos","captions"].entries()){
  const s={operationId:id,projectId,ordinal:i+1,kind};f.coordinator.sourceStep(s);f.coordinator.sourceStep({...s,httpStatus:200},true);
 }
 assert.throws(()=>f.coordinator.sourceStep({operationId:id,projectId,ordinal:4,kind:"caption_content"}),/inspection_content_forbidden/);
 assert.equal(f.coordinator.sourceJournal(id).length,3);
 const result=f.coordinator.terminalNoContent({operationId:id,projectId,evidence});
 assert.equal(result.status,"terminal_no_content");assert.equal(result.unitsAttempted,52);assert.equal(result.chargedUnits,291);
 assert.equal(f.coordinator.status().activeLease,null);assert.equal(f.reserve(id).status,"terminal_no_content");
});
test("metadata-inspected evidence cannot settle a download operation",()=>{
 const f=fixture(),id="p3-download-11111111111111111111111111111111",projectId="test-youtube-project";
 f.observe();f.reserve(id);f.coordinator.transition({operationId:id,projectId},"started");
 assert.throws(()=>f.coordinator.terminalNoContent({operationId:id,projectId,evidence:{...terminalEvidence(),outcome:"metadata_inspected"}}),/terminal_evidence_invalid/);
 assert.equal(f.coordinator.status().activeLease.operationId,id);
});
test("unknown, wrong project and malformed source sequence cannot release the lease",()=>{
 const f=fixture(),id="p3-download-33333333333333333333333333333333",projectId="test-youtube-project";
 f.observe();f.reserve(id);f.coordinator.transition({operationId:id,projectId},"started");
 const bad=terminalEvidence();bad.steps[2].kind="caption_content";
 assert.throws(()=>f.coordinator.terminalNoContent({operationId:id,projectId,evidence:bad}),/terminal_evidence_invalid/);
 assert.throws(()=>f.coordinator.terminalNoContent({operationId:id,projectId:"other-project-id",evidence:terminalEvidence()}),/quota_project_id_mismatch/);
 f.coordinator.transition({operationId:id},"unknown");
 assert.throws(()=>f.coordinator.terminalNoContent({operationId:id,projectId,evidence:terminalEvidence()}),/terminal_not_started/);
 assert.equal(f.coordinator.status().activeLease.status,"unknown");
 assert.equal(f.coordinator.status().chargedUnits,291);
});

test("journal admits each source step once and preserves incomplete evidence on unknown",()=>{
 const f=fixture(),operationId="p3-download-journal-fixture",projectId="test-youtube-project";
 f.observe();f.reserve(operationId);f.coordinator.transition({operationId,projectId},"started");
 const first={operationId,projectId,ordinal:1,kind:"channels"};
 assert.equal(f.coordinator.sourceStep(first).newlyOpened,true);
 assert.throws(()=>f.coordinator.sourceStep(first),/source_step_already_opened/);
 assert.throws(()=>f.coordinator.sourceStep({...first,ordinal:2,kind:"videos"}),/source_step_already_opened/);
 assert.throws(()=>f.coordinator.sourceStep({...first,httpStatus:503},true),/invalid_source_step/);
 const done=f.coordinator.sourceStep({...first,httpStatus:200},true);assert.equal(done.newlyCompleted,true);
 assert.deepEqual(f.coordinator.sourceStep({...first,httpStatus:200},true),{...done,newlyCompleted:false});
 assert.throws(()=>f.coordinator.sourceStep({...first,ordinal:2,kind:"caption_content"}),/source_sequence_invalid/);
 f.coordinator.sourceStep({...first,ordinal:2,kind:"videos"});
 f.coordinator.transition({operationId},"unknown");
 assert.throws(()=>f.coordinator.sourceStep({...first,ordinal:2,kind:"videos",httpStatus:200},true),/source_journal_operation_not_started/);
 const j=f.coordinator.status().activeLease.sourceJournal;assert.equal(j.length,2);assert.equal(j[0].httpStatus,200);assert.equal(j[1].httpStatus,null);assert.equal(j[1].completedUtc,null);
 assert.equal(f.coordinator.status().chargedUnits,291);
});

function historicalFixture() {
  const when=Date.parse("2026-11-30T18:00:00Z"), f=fixture(when), id="fixture-legacy-unknown";
  f.observe();f.reserve(id);
  f.coordinator.transition({operationId:id,projectId:"test-youtube-project"},"started");
  f.coordinator.transition({operationId:id},"unknown");
  const row=()=>f.storage.sql.exec("SELECT * FROM quota_operations WHERE operation_id=?",id).one();
  const later=Date.parse("2026-12-01T18:00:00Z");
  const restart=(patch={})=>new QuotaCoordinator({storage:f.storage},{CLOCK:()=>later,YOUTUBE_QUOTA_PROJECT_ID:"test-youtube-project",YOUTUBE_QUOTA_CONSOLE_OBSERVATION:trustedBinding(later),QUOTA_DISPATCH_ENABLED:"false",...patch});
  return {...f,id,row,restart,later};
}
test("owner-approved exact historical deferral preserves original unknown row, full charge, journal and replay",async()=>{
  const f=historicalFixture(), original={...f.row()}, binding=await historicalLeaseBinding(original), c=f.restart();
  assert.equal(await c.reconcileApprovedHistoricalLease(binding),true);
  assert.deepEqual({...f.row()},original);
  assert.equal(c.status().activeLease,null);
  assert.deepEqual(c.status().historicalDeferrals.map(x=>[x.operationId,x.originalStatus,x.chargedUnits,x.reason]),[[f.id,"unknown",291,"owner_deferred_historical_unknown"]]);
  assert.equal(await c.reconcileApprovedHistoricalLease(binding),false);
  assert.equal(f.restart().status().historicalDeferrals.length,1);
  const previousTotal=f.storage.sql.exec("SELECT SUM(units) AS units FROM quota_operations WHERE pacific_day=?",original.pacific_day).one();
  assert.equal(previousTotal.units,291);
  const replay={operationId:f.id,clientId:"youtube-archive-owner",units:291,projectId:"test-youtube-project"};
  assert.equal(c.reserve(replay).status,"unknown");
  assert.throws(()=>c.transition({operationId:f.id,projectId:replay.projectId},"started"),/operation_not_reservable/);
  assert.throws(()=>c.reserve({...replay,operationId:"fixture-next-operation"}),/fresh_quota_observation_required/);
  c.observe({ownerVerification:"owner_grant_verified",ownerPrincipal:"UCaaaaaaaaaaaaaaaaaaaaaa",projectId:replay.projectId,source:"google_cloud_console",observedUtc:new Date(f.later-30000).toISOString(),limitUnits:10000,usedUnits:100});
  assert.equal(c.reserve({...replay,operationId:"fixture-next-operation"}).status,"reserved");
  assert.equal(await c.reconcileApprovedHistoricalLease(binding),false);
  assert.equal(c.status().activeLease.operationId,"fixture-next-operation");
});
test("historical deferral fails closed for different binding, enabled or absent dispatch gate, and wrong project",async()=>{
  const f=historicalFixture(), binding=await historicalLeaseBinding(f.row());
  assert.equal(await f.restart().reconcileApprovedHistoricalLease(),false);
  assert.equal(await f.restart().reconcileApprovedHistoricalLease("0".repeat(64)),false);
  assert.equal(await f.restart({QUOTA_DISPATCH_ENABLED:"true"}).reconcileApprovedHistoricalLease(binding),false);
  assert.equal(await f.restart({QUOTA_DISPATCH_ENABLED:undefined}).reconcileApprovedHistoricalLease(binding),false);
  assert.equal(await f.restart({YOUTUBE_QUOTA_PROJECT_ID:"different-project"}).reconcileApprovedHistoricalLease(binding),false);
  assert.equal(f.restart().status().activeLease.operationId,f.id);
  assert.equal(f.restart().status().historicalDeferrals.length,0);
});
test("historical deferral never releases a same-day, unexpired, altered, or journaled lease",async()=>{
  const f=historicalFixture(), binding=await historicalLeaseBinding(f.row());
  assert.equal(await f.restart({CLOCK:()=>Date.parse("2026-11-30T18:01:00Z")}).reconcileApprovedHistoricalLease(binding),false);
  f.storage.sql.exec("UPDATE quota_operations SET settled_utc=? WHERE operation_id=?","2026-11-30T18:00:01.000Z",f.id);
  assert.equal(await f.restart().reconcileApprovedHistoricalLease(binding),false);
  const altered=await historicalLeaseBinding(f.row());
  f.storage.sql.exec("INSERT INTO quota_source_journal(operation_id,ordinal,kind,units,started_utc) VALUES(?,1,'channels',1,?)",f.id,f.row().started_utc);
  assert.equal(await f.restart().reconcileApprovedHistoricalLease(altered),false);
  assert.equal(f.restart().status().activeLease.operationId,f.id);
});
test("historical deferral transaction rolls back audit if lease removal fails",async()=>{
  const f=historicalFixture(), binding=await historicalLeaseBinding(f.row()), c=f.restart();
  f.storage.db.exec("CREATE TRIGGER reject_deferral BEFORE DELETE ON quota_active_lease BEGIN SELECT RAISE(ABORT,'fixture rollback'); END;");
  await assert.rejects(()=>c.reconcileApprovedHistoricalLease(binding),/fixture rollback/);
  assert.equal(c.status().historicalDeferrals.length,0);
  assert.equal(c.status().activeLease.operationId,f.id);
});
test("historical deferral has no callable coordinator HTTP route",async()=>{
  const f=historicalFixture(), c=f.restart();
  const r=await c.fetch(new Request("https://quota.internal/reconcile-approved-historical-lease",{method:"POST",headers:{"content-type":"application/json"},body:"{}"}));
  assert.equal(r.status,404);
  assert.equal(c.status().activeLease.operationId,f.id);
});

test("journal-bound duration mismatch may settle only completed channels and exact video metadata",()=>{
 const f=fixture(),id="p3-download-44444444444444444444444444444444",projectId="test-youtube-project";
 f.observe();f.reserve(id);f.coordinator.transition({operationId:id,projectId},"started");
 const evidence={...terminalEvidence(),outcome:"public_pilot_duration_changed",steps:terminalEvidence().steps.slice(0,2)};
 const body={operationId:id,projectId,evidence};
 for(const [i,kind] of ["channels","videos"].entries()){
  const step={operationId:id,projectId,ordinal:i+1,kind};
  f.coordinator.sourceStep(step);
  if(i===1)assert.throws(()=>f.coordinator.terminalNoContent(body),/terminal_journal_mismatch/);
  f.coordinator.sourceStep({...step,httpStatus:200},true);
 }
 assert.throws(()=>f.coordinator.terminalNoContent({...body,evidence:{...evidence,steps:terminalEvidence().steps}}),/terminal_evidence_invalid/);
 const receipt=f.coordinator.terminalNoContent(body);
 assert.equal(receipt.chargedUnits,291);assert.equal(receipt.unitsAttempted,2);
 assert.equal(f.coordinator.status().activeLease,null);assert.equal(f.reserve(id).status,"terminal_no_content");
});


import {fullPlanUnits} from "./archive-full-quota-plan.mjs";
const fullProject="test-youtube-project",fullEvidence="e".repeat(64),fullReceipt="f".repeat(64);
const fullArgs=(i=1,kind="one_track")=>({operationId:"archive-q-00000000-0000-4000-8000-"+String(i).padStart(12,"0"),projectId:fullProject,kind,evidenceSha256:fullEvidence});
function fullStart(f,args){
 const t=f.coordinator.reserveFull(args);
 assert.equal(t.reservedUnits,fullPlanUnits(args.kind));
 assert.equal(f.coordinator.transition({operationId:args.operationId,projectId:fullProject},"started").newlyStarted,true);
 return t;
}
function fullSteps(f,args,kinds){
 for(const [i,kind] of kinds.entries()){
  const step={operationId:args.operationId,projectId:fullProject,ordinal:i+1,kind};
  f.coordinator.sourceStep(step);
  f.coordinator.sourceStep({...step,httpStatus:200},true);
 }
}
const finishArgs=(a,outcome)=>({operationId:a.operationId,projectId:a.projectId,evidenceSha256:a.evidenceSha256,receiptSha256:fullReceipt,outcome});
test("full source plans reserve fixed worst-case units; legacy and bootstrap cannot claim queue identity",async()=>{
 const f=fixture();f.observe();const a=fullArgs(1,"inspect");
 assert.equal(fullPlanUnits("inspect"),71);assert.equal(fullPlanUnits("one_track"),271);
 assert.throws(()=>f.reserve(a.operationId,{units:1}),/full_plan_required/);
 assert.throws(()=>f.coordinator.reserveFull({...a,units:1}),/full_plan_invalid/);
 assert.throws(()=>f.coordinator.reserveFull({...a,kind:"arbitrary"}),/full_plan_invalid/);
 assert.throws(()=>f.coordinator.reserveFull({...a,evidenceSha256:"0".repeat(64)}),/full_plan_evidence_invalid/);
 assert.throws(()=>f.coordinator.reserveFull({...a,projectId:"other-project-id"}),/quota_project_id_mismatch/);
 const t=f.coordinator.reserveFull(a);
 assert.equal(t.reservedUnits,71);assert.deepEqual(f.coordinator.reserveFull(a),t);
 assert.throws(()=>f.coordinator.reserveFull({...a,kind:"one_track"}),/operation_replay_mismatch/);
 assert.throws(()=>f.coordinator.reserveFull({...a,evidenceSha256:fullReceipt}),/operation_replay_mismatch/);
 assert.throws(()=>f.coordinator.reserveFull(fullArgs(2)),/shared_executor_lease_busy/);
 assert.equal(f.coordinator.status().chargedUnits,71);
 const res=await f.coordinator.fetch(new Request("https://quota.internal/reserve-full",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify(fullArgs(3))}));
 assert.equal(res.ok,false);
});
test("typed inspection journals forbid caption content and cannot settle through generic success",()=>{
 const f=fixture();f.observe();const a=fullArgs(1,"inspect");fullStart(f,a);
 fullSteps(f,a,["channels","videos","captions"]);
 assert.throws(()=>f.coordinator.sourceStep({operationId:a.operationId,projectId:fullProject,ordinal:4,kind:"caption_content"}),/inspection_content_forbidden/);
 assert.throws(()=>f.coordinator.transition({operationId:a.operationId},"success"),/full_receipt_required/);
 assert.throws(()=>f.coordinator.settleFull(finishArgs(a,"asset_verified")),/full_receipt_journal_mismatch/);
 const r=f.coordinator.settleFull(finishArgs(a,"metadata_verified"));
 assert.equal(r.unitsAttempted,52);assert.equal(r.chargedUnits,71);
 assert.deepEqual(f.coordinator.settleFull(finishArgs(a,"metadata_verified")),r);
 assert.throws(()=>f.coordinator.settleFull({...finishArgs(a,"metadata_verified"),receiptSha256:fullEvidence}),/full_receipt_replay_mismatch/);
 assert.equal(f.coordinator.status().activeLease,null);
});
test("combined single-track operation retains all owner and video checks and complete journal",()=>{
 const f=fixture();f.observe();const a=fullArgs();fullStart(f,a);
 assert.throws(()=>f.coordinator.settleFull(finishArgs(a,"asset_verified")),/full_receipt_journal_mismatch/);
 fullSteps(f,a,[...Array(20).fill("channels"),"videos","captions","caption_content"]);
 assert.throws(()=>f.coordinator.sourceStep({operationId:a.operationId,projectId:fullProject,ordinal:23,kind:"caption_content"}),/source_step_already_opened/);
 assert.throws(()=>f.coordinator.settleFull(finishArgs(a,"no_eligible_track")),/full_receipt_journal_mismatch/);
 const r=f.coordinator.settleFull(finishArgs(a,"asset_verified"));
 assert.equal(r.unitsAttempted,271);assert.equal(r.chargedUnits,271);
 assert.equal(f.coordinator.status().chargedUnits,271);
 const again=new QuotaCoordinator({storage:f.storage},f.coordinator.env);
 assert.deepEqual(again.settleFull(finishArgs(a,"asset_verified")),r);
 assert.equal(again.reserveFull(a).status,"success");
});
test("no eligible track is a completed no-content outcome with no quota refund",()=>{
 const f=fixture();f.observe();const a=fullArgs();fullStart(f,a);
 fullSteps(f,a,["channels","videos","captions"]);
 const result=f.coordinator.settleFull(finishArgs(a,"no_eligible_track"));
 assert.equal(result.unitsAttempted,52);assert.equal(result.chargedUnits,271);
 assert.equal(f.coordinator.status().chargedUnits,271);
});
test("full plan must have real attestation and cannot close an incomplete or unknown source call",()=>{
 const f=fixture();const a=fullArgs();
 assert.throws(()=>f.coordinator.reserveFull(a),/fresh_quota_observation_required/);
 f.observe();fullStart(f,a);
 const s={operationId:a.operationId,projectId:fullProject,ordinal:1,kind:"channels"};
 f.coordinator.sourceStep(s);
 assert.throws(()=>f.coordinator.settleFull(finishArgs(a,"video_unavailable")),/full_receipt_journal_mismatch/);
 f.coordinator.transition({operationId:a.operationId},"unknown");
 assert.throws(()=>f.coordinator.reserveFull(fullArgs(2)),/shared_executor_lease_busy/);
 assert.throws(()=>f.coordinator.transition({operationId:a.operationId,proof:"source_not_started"},"closed_unused"),/unused_close_requires_unstarted_operation/);
 assert.equal(f.coordinator.status().chargedUnits,271);
});
test("full reservations use existing daily cap and leave 1000-unit reserve untouched",()=>{
 const f=fixture();f.observe();
 for(let i=1;i<=32;i++){
  const a=fullArgs(i);fullStart(f,a);
  fullSteps(f,a,["channels","videos","captions","caption_content"]);
  f.coordinator.settleFull(finishArgs(a,"asset_verified"));
 }
 assert.equal(f.coordinator.status().chargedUnits,32*271);
 // Fixture observation includes 100 units of other usage: 33*271+100>9000.
 assert.throws(()=>f.coordinator.reserveFull(fullArgs(33)),/quota_allocation_insufficient/);
 assert.equal(f.coordinator.status().activeLease,null);
});

test("catalog page uses a separate bounded plan; no caption calls and no generic settlement",()=>{
 const f=fixture();f.observe();const a=fullArgs(1,"catalog_page");fullStart(f,a);
 assert.equal(fullPlanUnits("catalog_page"),22);
 fullSteps(f,a,["channels","playlist_items","videos"]);
 assert.throws(()=>f.coordinator.sourceStep({operationId:a.operationId,projectId:fullProject,ordinal:4,kind:"captions"}),/source_sequence_invalid/);
 assert.throws(()=>f.coordinator.transition({operationId:a.operationId},"success"),/full_receipt_required/);
 for(const outcome of ["asset_verified","no_eligible_track","video_unavailable"])assert.throws(()=>f.coordinator.settleFull(finishArgs(a,outcome)),/full_receipt_journal_mismatch/);
 const done=f.coordinator.settleFull(finishArgs(a,"catalog_page_verified"));assert.equal(done.unitsAttempted,3);assert.equal(done.chargedUnits,22);
 const again=new QuotaCoordinator({storage:f.storage},f.coordinator.env);
 assert.deepEqual(again.settleFull(finishArgs(a,"catalog_page_verified")),done);
 const b=fullArgs(2,"catalog_page");fullStart(f,b);fullSteps(f,b,["channels","playlist_items"]);
 assert.equal(f.coordinator.settleFull(finishArgs(b,"catalog_page_verified")).unitsAttempted,2);
 const c=fullArgs(3);fullStart(f,c);fullSteps(f,c,["channels"]);
 assert.throws(()=>f.coordinator.sourceStep({operationId:c.operationId,projectId:fullProject,ordinal:2,kind:"playlist_items"}),/source_sequence_invalid/);
});
test("catalog journal migration preserves complete and unknown historical rows exactly",()=>{
 const f=fixture();f.observe();const a=fullArgs(1);fullStart(f,a);fullSteps(f,a,["channels","videos"]);
 f.coordinator.transition({operationId:a.operationId},"unknown");
 const before=f.coordinator.sourceJournal(a.operationId),operation=f.coordinator.fullOperationState(a.operationId);
 // Recreate the exact pre-catalog schema with its historical rows and remove
 // the migration marker. The constructor must perform a real upgrade.
 f.storage.db.exec(`
 CREATE TABLE quota_source_journal_before_catalog(operation_id TEXT NOT NULL,ordinal INTEGER NOT NULL CHECK(ordinal BETWEEN 1 AND 23),kind TEXT NOT NULL CHECK(kind IN ('channels','videos','captions','caption_content')),units INTEGER NOT NULL CHECK(units > 0),started_utc TEXT NOT NULL,completed_utc TEXT,http_status INTEGER CHECK(http_status=200),CHECK((completed_utc IS NULL)=(http_status IS NULL)),PRIMARY KEY(operation_id,ordinal));
 INSERT INTO quota_source_journal_before_catalog SELECT * FROM quota_source_journal;
 DROP TABLE quota_source_journal;
 ALTER TABLE quota_source_journal_before_catalog RENAME TO quota_source_journal;
 DELETE FROM quota_schema_migrations WHERE name='catalog-journal-v1';
 `);
 const reopened=new QuotaCoordinator({storage:f.storage},f.coordinator.env);
 assert.deepEqual(reopened.sourceJournal(a.operationId),before);
 assert.deepEqual(reopened.fullOperationState(a.operationId),operation);
 assert.equal(reopened.status().activeLease.status,"unknown");assert.equal(reopened.status().chargedUnits,271);
});
