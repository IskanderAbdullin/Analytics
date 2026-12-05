import { observationMatches } from "./quota-observation.mjs";
import {FULL_QUEUE_OPERATION,fullPlanUnits,fullPlanBinding,readFullPlan,fullOutcomeAllowed} from "./archive-full-quota-plan.mjs";

const VERSION = "youtube-quota-coordinator-v2";
const PACIFIC = "America/Los_Angeles";
const SNAPSHOT_MAX_AGE_MS = 10 * 60 * 1000;
const DAILY_RESERVE = 1000;
const LOCAL_CAP = 9000;
// Only the Worker is integrated today. Desktop and legacy local callers stay unregistered until they share this lease.
const ALLOWED_CLIENTS = new Set(["youtube-archive-owner"]);
const BOOTSTRAP_CLIENT = "youtube-archive-oauth-bootstrap";
const BOOTSTRAP_UNITS = 20;
// One owner-authorized historical incident only. This binds the exact operation digest,
// original quota day, client, full charge, state and all four recorded UTC times.
// No raw historical identifier, public reset route, terminality claim or refund.
const APPROVED_HISTORICAL_DEFERRAL = "cdaf543c422e429bc4ab34429ef795c47526e793abde8a1f52ac3e7fc9e6ad42";
async function sha256Text(text) {
  return Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(text))), b=>b.toString(16).padStart(2,"0")).join("");
}
function historicalLeaseTuple(row) {
  return [row.operation_id,row.pacific_day,row.client_id,Number(row.units),row.status,row.reserved_utc,row.started_utc,row.settled_utc,row.expires_utc];
}
export async function historicalLeaseBinding(row) {
  const [operation,...facts]=historicalLeaseTuple(row);
  return sha256Text(JSON.stringify(["archive-owner-historical-deferral-v1",await sha256Text(operation),...facts]));
}
const SOURCE_COSTS = Object.freeze({channels:1,playlist_items:1,videos:1,captions:50,caption_content:200});

function need(condition, code) {
  if (!condition) throw new Error(code);
}

function isoTime(value, code) {
  need(typeof value === "string", code);
  const parsed = Date.parse(value);
  need(Number.isFinite(parsed), code);
  return parsed;
}

function pacificDay(ms) {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: PACIFIC,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date(ms));
}

function nextPacificMidnight(now) {
  const day = pacificDay(now);
  let before = now, after = now + 27 * 60 * 60 * 1000;
  // The next local date change is at most 25h away with daylight transitions.
  // Find it without assuming a fixed UTC offset at either end of the day.
  while (after - before > 1) {
    const mid = before + Math.floor((after - before) / 2);
    if (pacificDay(mid) === day) before = mid; else after = mid;
  }
  return after;
}

function json(value, status = 200) {
  return new Response(JSON.stringify(value), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
  });
}

function operationShape(value) {
  return typeof value === "string" && /^[A-Za-z0-9][A-Za-z0-9._:-]{7,127}$/.test(value);
}

const projectShape = value => typeof value === "string" && /^[a-z][a-z0-9-]{4,28}[a-z0-9]$/.test(value);

function clientShape(value) {
  return typeof value === "string" && /^[a-z][a-z0-9-]{2,63}$/.test(value);
}

function ledgerTotal(sql, day) {
  const row = sql.exec(
    "SELECT COALESCE(SUM(units), 0) AS units FROM quota_operations WHERE pacific_day = ? AND status IN ('reserved', 'started', 'success', 'unknown', 'terminal_no_content')",
    day,
  ).one();
  return Number(row.units);
}

export class QuotaCoordinator {
  constructor(ctx, env = {}) {
    this.ctx = ctx;
    this.env = env;
    this.sql = ctx.storage.sql;
    need(typeof ctx.storage.transactionSync === "function", "sqlite_transaction_sync_required");
    ctx.storage.transactionSync(() => {
      this.sql.exec(`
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
          status TEXT NOT NULL CHECK(status IN ('reserved', 'started', 'success', 'unknown', 'closed_unused', 'terminal_no_content')),
          request_hash TEXT NOT NULL,
          reserved_utc TEXT NOT NULL,
          expires_utc TEXT NOT NULL,
          snapshot_observed_utc TEXT NOT NULL,
          project_id TEXT NOT NULL,
          started_utc TEXT,
          settled_utc TEXT,
          observation_attested INTEGER NOT NULL DEFAULT 0 CHECK(observation_attested IN (0,1)),
          terminal_evidence TEXT,
          CHECK((status = 'terminal_no_content' AND terminal_evidence IS NOT NULL) OR (status != 'terminal_no_content' AND terminal_evidence IS NULL))
        );
        CREATE TABLE IF NOT EXISTS quota_active_lease (
          singleton INTEGER PRIMARY KEY CHECK(singleton = 1),
          operation_id TEXT NOT NULL UNIQUE,
          created_utc TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS quota_operations_by_day
          ON quota_operations(pacific_day, status);
        CREATE TABLE IF NOT EXISTS quota_historical_deferrals (
          operation_id TEXT PRIMARY KEY,
          approved_binding_sha256 TEXT NOT NULL UNIQUE,
          deferred_utc TEXT NOT NULL,
          reason TEXT NOT NULL CHECK(reason='owner_deferred_historical_unknown')
        );
        CREATE TABLE IF NOT EXISTS quota_full_receipts (
          operation_id TEXT PRIMARY KEY,
          evidence TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS quota_source_journal (
          operation_id TEXT NOT NULL,
          ordinal INTEGER NOT NULL CHECK(ordinal BETWEEN 1 AND 23),
          kind TEXT NOT NULL CHECK(kind IN ('channels','videos','captions','caption_content')),
          units INTEGER NOT NULL CHECK(units > 0),
          started_utc TEXT NOT NULL,
          completed_utc TEXT,
          http_status INTEGER CHECK(http_status = 200),
          CHECK((completed_utc IS NULL) = (http_status IS NULL)),
          PRIMARY KEY(operation_id,ordinal)
        );
      `);
      const snapshotColumns = this.sql.exec("PRAGMA table_info(quota_snapshots)").toArray();
      if (!snapshotColumns.some(column => column.name === "project_id")) {
        this.sql.exec("ALTER TABLE quota_snapshots ADD COLUMN project_id TEXT NOT NULL DEFAULT ''");
      }
      if (!snapshotColumns.some(column => column.name === "attested")) {
        this.sql.exec("ALTER TABLE quota_snapshots ADD COLUMN attested INTEGER NOT NULL DEFAULT 0");
      }
      const operationColumns = this.sql.exec("PRAGMA table_info(quota_operations)").toArray();
      if (!operationColumns.some(column => column.name === "observation_attested")) {
        this.sql.exec("ALTER TABLE quota_operations ADD COLUMN observation_attested INTEGER NOT NULL DEFAULT 0");
      }
      if (!operationColumns.some(column => column.name === "project_id")) {
        // Do not guess which GCP project hosted previously reserved operations.
        this.sql.exec("ALTER TABLE quota_operations ADD COLUMN project_id TEXT NOT NULL DEFAULT ''");
      }
      // Upgrade the status constraint without changing historical rows or their leases.
      // The table and index replacement is in the same storage transaction.
      if (!operationColumns.some(column => column.name === "terminal_evidence")) {
        this.sql.exec(`
          CREATE TABLE quota_operations_terminal_v3 (
          operation_id TEXT PRIMARY KEY,
          pacific_day TEXT NOT NULL,
          client_id TEXT NOT NULL,
          units INTEGER NOT NULL CHECK(units > 0),
          status TEXT NOT NULL CHECK(status IN ('reserved', 'started', 'success', 'unknown', 'closed_unused', 'terminal_no_content')),
          request_hash TEXT NOT NULL,
          reserved_utc TEXT NOT NULL,
          expires_utc TEXT NOT NULL,
          snapshot_observed_utc TEXT NOT NULL,
          project_id TEXT NOT NULL,
          started_utc TEXT,
          settled_utc TEXT,
          observation_attested INTEGER NOT NULL DEFAULT 0 CHECK(observation_attested IN (0,1)),
          terminal_evidence TEXT,
          CHECK((status = 'terminal_no_content' AND terminal_evidence IS NOT NULL) OR (status != 'terminal_no_content' AND terminal_evidence IS NULL))
        );
          INSERT INTO quota_operations_terminal_v3
            (operation_id,pacific_day,client_id,units,status,request_hash,reserved_utc,expires_utc,snapshot_observed_utc,project_id,started_utc,settled_utc,observation_attested,terminal_evidence)
          SELECT operation_id,pacific_day,client_id,units,status,request_hash,reserved_utc,expires_utc,snapshot_observed_utc,project_id,started_utc,settled_utc,observation_attested,NULL
          FROM quota_operations;
          DROP TABLE quota_operations;
          ALTER TABLE quota_operations_terminal_v3 RENAME TO quota_operations;
          CREATE INDEX quota_operations_by_day ON quota_operations(pacific_day,status);
        `);
      }
      // Add the catalog-only journal step without reinterpreting old rows.
      // A version marker makes this transactional migration restart-safe.
      this.sql.exec("CREATE TABLE IF NOT EXISTS quota_schema_migrations (name TEXT PRIMARY KEY)");
      if(!this.sql.exec("SELECT name FROM quota_schema_migrations WHERE name='catalog-journal-v1'").toArray().length){
        this.sql.exec(`
          CREATE TABLE quota_source_journal_catalog_v1 (
            operation_id TEXT NOT NULL,
            ordinal INTEGER NOT NULL CHECK(ordinal BETWEEN 1 AND 23),
            kind TEXT NOT NULL CHECK(kind IN ('channels','playlist_items','videos','captions','caption_content')),
            units INTEGER NOT NULL CHECK(units > 0),
            started_utc TEXT NOT NULL,
            completed_utc TEXT,
            http_status INTEGER CHECK(http_status = 200),
            CHECK((completed_utc IS NULL) = (http_status IS NULL)),
            PRIMARY KEY(operation_id,ordinal)
          );
          INSERT INTO quota_source_journal_catalog_v1 SELECT operation_id,ordinal,kind,units,started_utc,completed_utc,http_status FROM quota_source_journal;
          DROP TABLE quota_source_journal;
          ALTER TABLE quota_source_journal_catalog_v1 RENAME TO quota_source_journal;
          INSERT INTO quota_schema_migrations(name) VALUES ('catalog-journal-v1');
        `);
      }
      // Preserve idempotent replay when upgrading records written by coordinator v1.
      this.sql.exec(
        "UPDATE quota_operations SET request_hash = replace(request_hash, 'youtube-quota-coordinator-v1|', ?) WHERE request_hash LIKE 'youtube-quota-coordinator-v1|%'",
        VERSION + "|",
      );
    });
  }

  now() {
    return typeof this.env.CLOCK === "function" ? this.env.CLOCK() : Date.now();
  }

  observe(body) {
    const now = this.now();
    const observed = isoTime(body.observedUtc, "invalid_observation_time");
    const limit = body.limitUnits;
    const used = body.usedUnits;
    const owner = body.ownerPrincipal;
    const source = body.source;
    const projectId = body.projectId;
    const configuredProjectId = this.env.YOUTUBE_QUOTA_PROJECT_ID;
    need(body.ownerVerification === "owner_grant_verified", "owner_verification_required");
    need(typeof configuredProjectId === "string" && /^[a-z][a-z0-9-]{4,28}[a-z0-9]$/.test(configuredProjectId), "quota_project_identity_unconfigured");
    need(projectId === configuredProjectId, "quota_project_id_mismatch");
    need(typeof owner === "string" && /^UC[A-Za-z0-9_-]{22}$/.test(owner), "owner_principal_required");
    need(["google_cloud_console","google_cloud_console_owner_authorized_agent"].includes(source), "unsupported_quota_source");
    need(Number.isSafeInteger(limit) && limit > 0, "invalid_quota_limit");
    need(Number.isSafeInteger(used) && used >= 0 && used <= limit, "invalid_quota_usage");
    need(observed <= now && now - observed <= SNAPSHOT_MAX_AGE_MS, "quota_observation_stale");
    const day = pacificDay(observed);
    need(day === pacificDay(now), "quota_day_mismatch");
    need(observationMatches(this.env, body, observed), "independent_quota_attestation_required");

    return this.ctx.storage.transactionSync(() => {
      const previous = this.sql.exec("SELECT * FROM quota_snapshots WHERE pacific_day = ?", day).toArray()[0];
      const currentLedger = ledgerTotal(this.sql, day);
      let effectiveUsed = used;
      if (previous) {
        need(observed > isoTime(previous.observed_utc, "stored_snapshot_invalid"), "quota_observation_not_newer");
        const ledgerDelta = Math.max(0, currentLedger - Number(previous.ledger_total_at_observation));
        const previousEffective = Number(previous.effective_used) + ledgerDelta;
        effectiveUsed = Math.max(used, previousEffective);
      } else {
        const anyTransfer = this.sql.exec("SELECT 1 AS found FROM quota_operations WHERE pacific_day = ? AND client_id != ? LIMIT 1", day, BOOTSTRAP_CLIENT).toArray().length > 0;
        need(!anyTransfer, "quota_snapshot_required_before_first_operation");
        // OAuth bootstrap is separately bounded and may precede a Console snapshot.
        // Conservatively add its full reserved units, even if Console has already counted them.
        effectiveUsed += currentLedger;
      }
      need(effectiveUsed <= limit, "quota_usage_exceeds_limit");
      this.sql.exec(
        `INSERT INTO quota_snapshots
          (pacific_day, observed_utc, limit_units, console_used, effective_used, ledger_total_at_observation, source, owner_principal, project_id, attested)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1)
         ON CONFLICT(pacific_day) DO UPDATE SET
          observed_utc=excluded.observed_utc,
          limit_units=excluded.limit_units,
          console_used=excluded.console_used,
          effective_used=excluded.effective_used,
          ledger_total_at_observation=excluded.ledger_total_at_observation,
          source=excluded.source,
          owner_principal=excluded.owner_principal,
          project_id=excluded.project_id,
          attested=1`,
        day, new Date(observed).toISOString(), limit, used, effectiveUsed, currentLedger, source, owner, projectId,
      );
      return {
        stored: true,
        pacificDay: day,
        observedUtc: new Date(observed).toISOString(),
        limitUnits: limit,
        consoleUsedUnits: used,
        effectiveUsedUnits: effectiveUsed,
        ledgerUnitsAtObservation: currentLedger,
        projectId,
        projectIdentityMatches: true,
        independentlyAttested: true,
      };
    });
  }

  reserveBootstrap(body) {
    need(body && /^oauth-bootstrap-[a-f0-9-]{36}$/.test(body.operationId??""), "invalid_bootstrap_operation");
    return this.reserve({operationId:body.operationId,projectId:body.projectId,clientId:BOOTSTRAP_CLIENT,units:BOOTSTRAP_UNITS},true);
  }

  // Internal candidate only. No fetch route or MCP tool calls this method.
  // A future trusted executor must verify the owner, full consent, exact queue
  // job/source evidence and admission gates before calling it.
  reserveFull(body) {
    need(body&&Object.keys(body).sort().join(",")==="evidenceSha256,kind,operationId,projectId"&&FULL_QUEUE_OPERATION.test(body.operationId??""),"full_plan_invalid");
    const binding=fullPlanBinding(body.kind,body.evidenceSha256);
    return this.reserve({operationId:body.operationId,clientId:"youtube-archive-owner",units:fullPlanUnits(body.kind),projectId:body.projectId},false,binding);
  }

  reserve(body, bootstrap = false, fullBinding = null) {
    const now = this.now();
    const operationId = body.operationId;
    const clientId = body.clientId;
    const units = body.units;
    need(operationShape(operationId), "invalid_operation_id");
    need(fullBinding===null?!operationId.startsWith("archive-q-"):(!bootstrap&&FULL_QUEUE_OPERATION.test(operationId)),"full_plan_required");
    need(clientShape(clientId), "invalid_client_id");
    need(bootstrap ? clientId === BOOTSTRAP_CLIENT && units === BOOTSTRAP_UNITS : ALLOWED_CLIENTS.has(clientId), "client_not_registered");
    need(Number.isSafeInteger(units) && units > 0 && units <= LOCAL_CAP, "invalid_reservation_units");
    const day = pacificDay(now);
    // Operation identity and request shape remain stable across Pacific quota-day boundaries.
    const requestHash = fullBinding===null?`${VERSION}|${clientId}|${units}`:`${VERSION}|${clientId}|${fullBinding}`;

    return this.ctx.storage.transactionSync(() => {
      const existing = this.sql.exec("SELECT * FROM quota_operations WHERE operation_id = ?", operationId).toArray()[0];
      if (existing) {
        need(existing.request_hash === requestHash, "operation_replay_mismatch");
        if (existing.status === "reserved") {
          const projectId = this.env.YOUTUBE_QUOTA_PROJECT_ID;
          need(projectShape(projectId), "quota_project_identity_unconfigured");
          need(projectId === body.projectId && projectId === existing.project_id, "quota_project_id_mismatch");
          need(existing.pacific_day === day, "quota_day_changed");
          need(now < isoTime(existing.expires_utc, "stored_ticket_invalid"), "reservation_expired");
          if (existing.client_id !== BOOTSTRAP_CLIENT) need(Number(existing.observation_attested) === 1, "independent_quota_attestation_required");
        }
        // Replays return the durable state; the caller must only dispatch when status is reserved.
        return this.ticket(existing);
      }

      const snapshot = this.sql.exec("SELECT * FROM quota_snapshots WHERE pacific_day = ?", day).toArray()[0];
      const projectId = this.env.YOUTUBE_QUOTA_PROJECT_ID;
      need(projectShape(projectId), "quota_project_identity_unconfigured");
      need(body.projectId === projectId && (!snapshot || snapshot.project_id === projectId), "quota_project_id_mismatch");
      const observed = snapshot ? isoTime(snapshot.observed_utc, "stored_snapshot_invalid") : null;
      const attested = Number(snapshot?.attested) === 1;
      const fresh = attested && observed !== null && observed <= now && now - observed <= SNAPSHOT_MAX_AGE_MS;
      if (!bootstrap) {
        need(snapshot, "fresh_quota_observation_required");
        need(attested, "independent_quota_attestation_required");
        need(fresh, "quota_observation_stale");
      } else if (!fresh) {
        // Only the authorization bootstrap can precede a fresh Console observation;
        // cap it at one 20-unit reservation per Pacific day. Never authorize a transfer this way.
        const prior = this.sql.exec("SELECT 1 AS found FROM quota_operations WHERE pacific_day = ? AND client_id = ? AND status != 'closed_unused' LIMIT 1",day,BOOTSTRAP_CLIENT).toArray();
        need(!prior.length, "bootstrap_quota_observation_required");
      }
      const total = ledgerTotal(this.sql, day);
      if(snapshot){
        const effectiveUsed = Number(snapshot.effective_used) + Math.max(0, total - Number(snapshot.ledger_total_at_observation));
        const cap = Math.min(LOCAL_CAP, Number(snapshot.limit_units) - DAILY_RESERVE);
        need(cap > 0 && effectiveUsed + units <= cap, "quota_allocation_insufficient");
      }
      const active = this.sql.exec("SELECT operation_id FROM quota_active_lease WHERE singleton = 1").toArray()[0];
      need(!active, "shared_executor_lease_busy");

      const reservedUtc = new Date(now).toISOString();
      const expiresUtc = new Date(Math.min(fresh ? observed + SNAPSHOT_MAX_AGE_MS : now + 120000, now + (bootstrap ? 120000 : SNAPSHOT_MAX_AGE_MS), nextPacificMidnight(now))).toISOString();
      const snapshotObservedUtc = snapshot?.observed_utc ?? "";
      this.sql.exec(
        `INSERT INTO quota_operations
          (operation_id, pacific_day, client_id, units, status, request_hash, reserved_utc, expires_utc, snapshot_observed_utc, project_id, observation_attested)
         VALUES (?, ?, ?, ?, 'reserved', ?, ?, ?, ?, ?, ?)`,
        operationId, day, clientId, units, requestHash, reservedUtc, expiresUtc, snapshotObservedUtc, projectId, attested ? 1 : 0,
      );
      this.sql.exec("INSERT INTO quota_active_lease (singleton, operation_id, created_utc) VALUES (1, ?, ?)", operationId, reservedUtc);
      return this.ticket({
        operation_id: operationId,
        pacific_day: day,
        client_id: clientId,
        units,
        status: "reserved",
        reserved_utc: reservedUtc,
        expires_utc: expiresUtc,
        snapshot_observed_utc: snapshotObservedUtc,
        project_id: projectId,
      });
    });
  }

  ticket(row) {
    return {
      schema: VERSION,
      operationId: row.operation_id,
      clientId: row.client_id,
      pacificDay: row.pacific_day,
      reservedUnits: Number(row.units),
      status: row.status,
      reservedUtc: row.reserved_utc,
      expiresUtc: row.expires_utc,
      snapshotObservedUtc: row.snapshot_observed_utc,
      projectId: row.project_id || null,
    };
  }

  // Deployment-time, local-storage-only migration. Never exposed via fetch or a public tool.
  // The old unknown record (including charge and timestamps) is deliberately unchanged.
  // The owner has accepted deferring this exact legacy incident on aggregate evidence,
  // not reconstructing individual source records. Future unknowns remain blocked.
  async reconcileApprovedHistoricalLease(approvedBinding=APPROVED_HISTORICAL_DEFERRAL) {
    if(this.env.QUOTA_DISPATCH_ENABLED!=="false")return false;
    const active=()=>this.sql.exec("SELECT o.* FROM quota_active_lease l JOIN quota_operations o ON o.operation_id=l.operation_id WHERE l.singleton=1").toArray()[0];
    const eligible=row=>!!row&&row.status==="unknown"&&row.client_id==="youtube-archive-owner"&&Number(row.units)===291&&Number(row.observation_attested)===1&&
      projectShape(this.env.YOUTUBE_QUOTA_PROJECT_ID)&&row.project_id===this.env.YOUTUBE_QUOTA_PROJECT_ID&&
      typeof row.started_utc==="string"&&typeof row.settled_utc==="string"&&
      Date.parse(row.reserved_utc)<=Date.parse(row.started_utc)&&Date.parse(row.started_utc)<=Date.parse(row.settled_utc)&&
      Date.parse(row.settled_utc)<Date.parse(row.expires_utc)&&Date.parse(row.expires_utc)<this.now()&&
      pacificDay(this.now())!==row.pacific_day&&row.terminal_evidence===null&&this.sourceJournal(row.operation_id).length===0;
    const candidate=active();
    if(!eligible(candidate)||await historicalLeaseBinding(candidate)!==approvedBinding)return false;
    const tuple=JSON.stringify(historicalLeaseTuple(candidate));
    return this.ctx.storage.transactionSync(()=>{
      const row=active();
      if(!eligible(row)||JSON.stringify(historicalLeaseTuple(row))!==tuple)return false;
      if(this.sql.exec("SELECT 1 AS found FROM quota_historical_deferrals WHERE approved_binding_sha256=? OR operation_id=?",approvedBinding,row.operation_id).toArray().length)return false;
      this.sql.exec("INSERT INTO quota_historical_deferrals(operation_id,approved_binding_sha256,deferred_utc,reason) VALUES(?,?,?,'owner_deferred_historical_unknown')",row.operation_id,approvedBinding,new Date(this.now()).toISOString());
      this.sql.exec("DELETE FROM quota_active_lease WHERE singleton=1 AND operation_id=?",row.operation_id);
      return true;
    });
  }

  // Private source journal, written before fetch and after complete response read.
  sourceJournal(operationId) {
    return this.sql.exec("SELECT ordinal,kind,units,started_utc,completed_utc,http_status FROM quota_source_journal WHERE operation_id=? ORDER BY ordinal",operationId).toArray().map(r=>({ordinal:Number(r.ordinal),kind:r.kind,units:Number(r.units),startedUtc:r.started_utc,completedUtc:r.completed_utc,httpStatus:r.http_status===null?null:Number(r.http_status)}));
  }

  sourceStep(body,complete=false) {
    const now=this.now();
    need(body&&Object.keys(body).sort().join(",")===(complete?"httpStatus,kind,operationId,ordinal,projectId":"kind,operationId,ordinal,projectId")&&operationShape(body.operationId)&&Number.isSafeInteger(body.ordinal)&&body.ordinal>=1&&body.ordinal<=23&&Object.hasOwn(SOURCE_COSTS,body.kind),"invalid_source_step");
    if(complete)need(body.httpStatus===200,"invalid_source_step");
    return this.ctx.storage.transactionSync(()=>{
      const row=this.sql.exec("SELECT * FROM quota_operations WHERE operation_id=?",body.operationId).toArray()[0];
      const full=readFullPlan(row);
      need(row&&row.status==="started"&&row.client_id==="youtube-archive-owner"&&(full||Number(row.units)===291)&&Number(row.observation_attested)===1,"source_journal_operation_not_started");
      need(!((row.operation_id.startsWith("p3-inspect-")||full?.kind==="inspect")&&body.kind==="caption_content"),"inspection_content_forbidden");
      need(projectShape(this.env.YOUTUBE_QUOTA_PROJECT_ID)&&row.project_id===body.projectId&&this.env.YOUTUBE_QUOTA_PROJECT_ID===body.projectId,"quota_project_id_mismatch");
      const lease=this.sql.exec("SELECT operation_id FROM quota_active_lease WHERE singleton=1").toArray()[0];
      need(lease?.operation_id===body.operationId,"source_lease_mismatch");
      const entries=this.sourceJournal(body.operationId),last=entries.at(-1),stamp=new Date(now).toISOString();
      if(complete){
        need(last&&last.ordinal===body.ordinal&&last.kind===body.kind&&now>=isoTime(last.startedUtc,"source_journal_time_invalid"),"source_step_mismatch");
        if(last.completedUtc!==null)return {...last,newlyCompleted:false};
        this.sql.exec("UPDATE quota_source_journal SET completed_utc=?,http_status=200 WHERE operation_id=? AND ordinal=? AND completed_utc IS NULL",stamp,body.operationId,body.ordinal);
        return {...last,completedUtc:stamp,httpStatus:200,newlyCompleted:true};
      }
      need(now>=isoTime(row.started_utc,"source_journal_time_invalid")&&now<isoTime(row.expires_utc,"stored_ticket_invalid"),"source_step_expired");
      need(body.ordinal===entries.length+1&&(!last||last.completedUtc!==null),"source_step_already_opened");
      if(last)need(now>=isoTime(last.completedUtc,"source_journal_time_invalid"),"source_journal_time_invalid");
      const catalog=full?.kind==="catalog_page";
      const afterOwner=catalog?"playlist_items":"videos";
      const allowed=!last?["channels"]:last.kind==="channels"?(entries.length<20?["channels",afterOwner]:[afterOwner]):catalog?(last.kind==="playlist_items"?["videos"]:[]):last.kind==="videos"?["captions"]:last.kind==="captions"?["caption_content"]:[];
      need(allowed.includes(body.kind),"source_sequence_invalid");
      const units=SOURCE_COSTS[body.kind];
      need(entries.reduce((sum,r)=>sum+r.units,0)+units<=Number(row.units),"source_budget_exhausted");
      this.sql.exec("INSERT INTO quota_source_journal(operation_id,ordinal,kind,units,started_utc) VALUES(?,?,?,?,?)",body.operationId,body.ordinal,body.kind,units,stamp);
      return {ordinal:body.ordinal,kind:body.kind,units,startedUtc:stamp,completedUtc:null,httpStatus:null,newlyOpened:true};
    });
  }

  // Only the private Worker-to-Durable-Object boundary may supply this evidence.
  // No public RPC exposes the transition; no historical unknown row is eligible.
  terminalNoContent(body) {
    const now=this.now();
    need(body&&Object.keys(body).sort().join(",")==="evidence,operationId,projectId"&&operationShape(body.operationId),"invalid_terminal_request");
    return this.ctx.storage.transactionSync(()=>{
      const row=this.sql.exec("SELECT * FROM quota_operations WHERE operation_id = ?",body.operationId).toArray()[0];
      need(row&&row.client_id==="youtube-archive-owner"&&Number(row.units)===291,"terminal_operation_invalid");
      need(projectShape(this.env.YOUTUBE_QUOTA_PROJECT_ID)&&body.projectId===this.env.YOUTUBE_QUOTA_PROJECT_ID&&row.project_id===body.projectId,"quota_project_id_mismatch");
      const ev=body.evidence;
      need(ev&&Object.keys(ev).sort().join(",")==="outcome,steps"&&["selected_track_changed","public_pilot_duration_changed","metadata_inspected"].includes(ev.outcome)&&Array.isArray(ev.steps),"terminal_evidence_invalid");
      need(ev.outcome!=="metadata_inspected"||/^p3-inspect-[a-f0-9]{32}$/.test(row.operation_id),"terminal_evidence_invalid");
      const tail=ev.outcome==="public_pilot_duration_changed"?["videos"]:["videos","captions"];
      need(ev.steps.length>=1+tail.length&&ev.steps.length<=20+tail.length,"terminal_evidence_invalid");
      const opened=isoTime(row.started_utc,"terminal_not_started"),deadline=isoTime(row.expires_utc,"stored_ticket_invalid");
      let prev=opened,used=0;
      const normalized=ev.steps.map((step,i)=>{
        const kind=i<ev.steps.length-tail.length?"channels":tail[i-(ev.steps.length-tail.length)];
        const units=kind==="captions"?50:1;
        need(step&&Object.keys(step).sort().join(",")==="completedUtc,httpStatus,kind,startedUtc,units"&&step.kind===kind&&step.units===units&&step.httpStatus===200,"terminal_evidence_invalid");
        const start=isoTime(step.startedUtc,"terminal_evidence_invalid"),end=isoTime(step.completedUtc,"terminal_evidence_invalid");
        need(start>=prev&&start<=end&&start<deadline&&end<=now,"terminal_evidence_invalid");
        prev=end;used+=units;
        return {kind,units,httpStatus:200,startedUtc:new Date(start).toISOString(),completedUtc:new Date(end).toISOString()};
      });
      const evidence=JSON.stringify({outcome:ev.outcome,steps:normalized});
      if(row.status==="terminal_no_content"){
        need(row.terminal_evidence===evidence,"terminal_replay_mismatch");
        return {operationId:body.operationId,status:row.status,chargedUnits:Number(row.units),unitsAttempted:used};
      }
      need(row.status==="started"&&Number(row.observation_attested)===1,"terminal_not_started");
      const journal=this.sourceJournal(body.operationId).map(({ordinal,...step})=>step);
      need(JSON.stringify(journal)===JSON.stringify(normalized.map(step=>({kind:step.kind,units:step.units,startedUtc:step.startedUtc,completedUtc:step.completedUtc,httpStatus:step.httpStatus}))),"terminal_journal_mismatch");
      const lease=this.sql.exec("SELECT operation_id FROM quota_active_lease WHERE singleton=1").toArray()[0];
      need(lease?.operation_id===body.operationId,"terminal_lease_mismatch");
      this.sql.exec("UPDATE quota_operations SET status='terminal_no_content', settled_utc=?, terminal_evidence=? WHERE operation_id=? AND status='started'",new Date(now).toISOString(),evidence,body.operationId);
      this.sql.exec("DELETE FROM quota_active_lease WHERE singleton=1 AND operation_id=?",body.operationId);
      return {operationId:body.operationId,status:"terminal_no_content",chargedUnits:Number(row.units),unitsAttempted:used};
    });
  }

  // Read exact durable full operation status for internal reconciliation.
  fullOperationState(operationId) {
    need(FULL_QUEUE_OPERATION.test(operationId??""),"full_plan_invalid");
    const row=this.sql.exec("SELECT * FROM quota_operations WHERE operation_id=?",operationId).toArray()[0];
    if(!row)return null;
    const plan=readFullPlan(row);
    return {...this.ticket(row),plan,sourceJournal:this.sourceJournal(operationId)};
  }

  // Internal candidate only. Settle a full operation against its own durable
  // journal and exact evidence binding. The whole reserved amount remains
  // charged; no refunds or changes to existing quota observations.
  settleFull(body) {
    need(body&&Object.keys(body).sort().join(",")==="evidenceSha256,operationId,outcome,projectId,receiptSha256"&&FULL_QUEUE_OPERATION.test(body.operationId??"")&&typeof body.receiptSha256==="string"&&/^[a-f0-9]{64}$/.test(body.receiptSha256)&&body.receiptSha256!=="0".repeat(64),"full_receipt_invalid");
    return this.ctx.storage.transactionSync(()=>{
      const row=this.sql.exec("SELECT * FROM quota_operations WHERE operation_id=?",body.operationId).toArray()[0];
      const plan=readFullPlan(row);
      need(plan&&plan.evidenceSha256===body.evidenceSha256&&Number(row.observation_attested)===1,"full_plan_binding_invalid");
      need(projectShape(this.env.YOUTUBE_QUOTA_PROJECT_ID)&&body.projectId===row.project_id&&body.projectId===this.env.YOUTUBE_QUOTA_PROJECT_ID,"quota_project_id_mismatch");
      const journal=this.sourceJournal(row.operation_id);
      need(fullOutcomeAllowed(plan,body.outcome,journal),"full_receipt_journal_mismatch");
      const evidence=JSON.stringify([body.evidenceSha256,body.outcome,body.receiptSha256]);
      const prior=this.sql.exec("SELECT evidence FROM quota_full_receipts WHERE operation_id=?",row.operation_id).toArray()[0];
      const result={operationId:row.operation_id,status:"success",outcome:body.outcome,chargedUnits:Number(row.units),unitsAttempted:journal.reduce((sum,step)=>sum+step.units,0)};
      if(row.status==="success"){
        need(prior?.evidence===evidence,"full_receipt_replay_mismatch");
        return result;
      }
      let recovered=false;
      if(row.status==="unknown"&&body.outcome==="asset_verified"&&plan.kind==="one_track"){
        // Only the private full queue can stage a verified-copy recovery.
        // A bare unknown operation or a caller assertion is insufficient.
        const tables=this.sql.exec("SELECT name FROM sqlite_master WHERE type='table' AND name IN ('archive_full_reconciled_receipts','archive_queue_combined_receipts')").toArray();
        if(tables.length===2){
          const r=this.sql.exec("SELECT * FROM archive_full_reconciled_receipts WHERE operation_id=?",row.operation_id).toArray()[0];
          const s=this.sql.exec("SELECT * FROM archive_queue_combined_receipts WHERE operation_id=?",row.operation_id).toArray()[0];
          recovered=!!r&&!!s&&r.evidence_sha256===body.evidenceSha256&&s.evidence_sha256===body.evidenceSha256&&r.receipt_sha256===body.receiptSha256&&s.receipt_sha256===body.receiptSha256&&r.prior_settled_utc===row.settled_utc;
        }
      }
      need(!prior&&(row.status==="started"||recovered),"full_operation_not_started");
      const lease=this.sql.exec("SELECT operation_id FROM quota_active_lease WHERE singleton=1").toArray()[0];
      need(lease?.operation_id===row.operation_id,"source_lease_mismatch");
      this.sql.exec("INSERT INTO quota_full_receipts(operation_id,evidence) VALUES(?,?)",row.operation_id,evidence);
      this.sql.exec("UPDATE quota_operations SET status='success',settled_utc=? WHERE operation_id=? AND status=?",new Date(this.now()).toISOString(),row.operation_id,row.status);
      this.sql.exec("DELETE FROM quota_active_lease WHERE singleton=1 AND operation_id=?",row.operation_id);
      return result;
    });
  }

  transition(body, target) {
    const now = this.now();
    need(operationShape(body.operationId), "invalid_operation_id");
    return this.ctx.storage.transactionSync(() => {
      const row = this.sql.exec("SELECT * FROM quota_operations WHERE operation_id = ?", body.operationId).toArray()[0];
      need(row, "operation_not_found");
      const full=readFullPlan(row);
      need(!(full&&target==="success"),"full_receipt_required");
      // A repeated identical transition is a read of the committed result, not a second mutation.
      if (row.status === target) {
        return { operationId: body.operationId, status: target, chargedUnits: target === "closed_unused" ? 0 : Number(row.units), ...(target==="started"?{newlyStarted:false}:{}) };
      }
      if (target === "started") {
        need(row.status === "reserved", "operation_not_reservable");
        const projectId = this.env.YOUTUBE_QUOTA_PROJECT_ID;
        need(projectShape(projectId), "quota_project_identity_unconfigured");
        need(projectId === body.projectId && projectId === row.project_id, "quota_project_id_mismatch");
        need(row.pacific_day === pacificDay(now), "quota_day_changed");
        need(now < isoTime(row.expires_utc, "stored_ticket_invalid"), "reservation_expired");
        if (row.client_id !== BOOTSTRAP_CLIENT) need(Number(row.observation_attested) === 1, "independent_quota_attestation_required");
        const active=this.sql.exec("SELECT operation_id FROM quota_active_lease WHERE singleton=1").toArray()[0];
        need(active?.operation_id===body.operationId,"source_lease_mismatch");
        this.sql.exec("UPDATE quota_operations SET status='started', started_utc=? WHERE operation_id=? AND status='reserved'", new Date(now).toISOString(), body.operationId);
        return {operationId:body.operationId,status:"started",chargedUnits:Number(row.units),newlyStarted:true};
      } else if (target === "success") {
        need(row.status === "started", "operation_not_started");
        this.sql.exec("UPDATE quota_operations SET status='success', settled_utc=? WHERE operation_id=? AND status='started'", new Date(now).toISOString(), body.operationId);
        this.sql.exec("DELETE FROM quota_active_lease WHERE singleton=1 AND operation_id=?", body.operationId);
      } else if (target === "unknown") {
        need(row.status === "reserved" || row.status === "started", "operation_not_open");
        this.sql.exec("UPDATE quota_operations SET status='unknown', settled_utc=? WHERE operation_id=? AND status IN ('reserved','started')", new Date(now).toISOString(), body.operationId);
      } else if (target === "closed_unused") {
        need(row.status === "reserved", "unused_close_requires_unstarted_operation");
        need(body.proof === "source_not_started", "unused_close_proof_required");
        this.sql.exec("UPDATE quota_operations SET status='closed_unused', settled_utc=? WHERE operation_id=? AND status='reserved'", new Date(now).toISOString(), body.operationId);
        this.sql.exec("DELETE FROM quota_active_lease WHERE singleton=1 AND operation_id=?", body.operationId);
      } else {
        throw new Error("invalid_transition");
      }
      return { operationId: body.operationId, status: target, chargedUnits: target === "closed_unused" ? 0 : Number(row.units) };
    });
  }

  status() {
    const now = this.now();
    const day = pacificDay(now);
    const snapshot = this.sql.exec("SELECT * FROM quota_snapshots WHERE pacific_day = ?", day).toArray()[0] ?? null;
    const operations = this.sql.exec(
      "SELECT operation_id, client_id, units, status, reserved_utc, expires_utc, started_utc, settled_utc FROM quota_operations WHERE pacific_day = ? ORDER BY reserved_utc",
      day,
    ).toArray();
    const activeLease = this.sql.exec(
      "SELECT l.operation_id, o.status, o.pacific_day, o.client_id, o.units, o.reserved_utc, o.started_utc, o.settled_utc, o.expires_utc FROM quota_active_lease l JOIN quota_operations o ON o.operation_id = l.operation_id WHERE l.singleton = 1",
    ).toArray()[0] ?? null;
    const total = ledgerTotal(this.sql, day);
    let effectiveUsed = null;
    if (snapshot) effectiveUsed = Number(snapshot.effective_used) + Math.max(0, total - Number(snapshot.ledger_total_at_observation));
    return {
      schema: VERSION,
      pacificDay: day,
      snapshot: snapshot ? {
        observedUtc: snapshot.observed_utc,
        limitUnits: Number(snapshot.limit_units),
        consoleUsedUnits: Number(snapshot.console_used),
        effectiveUsedUnits: effectiveUsed,
        source: snapshot.source,
        ownerPrincipal: snapshot.owner_principal,
        projectId: snapshot.project_id,
        projectIdentityMatches: snapshot.project_id === this.env.YOUTUBE_QUOTA_PROJECT_ID,
        independentlyAttested: Number(snapshot.attested) === 1,
      } : null,
      projectConfigured: typeof this.env.YOUTUBE_QUOTA_PROJECT_ID === "string" && /^[a-z][a-z0-9-]{4,28}[a-z0-9]$/.test(this.env.YOUTUBE_QUOTA_PROJECT_ID),
      chargedUnits: total,
      activeLease: activeLease ? {
        operationId: activeLease.operation_id,
        status: activeLease.status,
        pacificDay: activeLease.pacific_day,
        clientId: activeLease.client_id,
        reservedUnits:Number(activeLease.units),
        reservedUtc:activeLease.reserved_utc,
        startedUtc:activeLease.started_utc,
        settledUtc:activeLease.settled_utc,
        expiresUtc:activeLease.expires_utc,
        sourceJournal:this.sourceJournal(activeLease.operation_id),
      } : null,
      operations,
      historicalDeferrals:this.sql.exec("SELECT d.operation_id AS operationId, d.deferred_utc AS deferredUtc, d.reason, o.status AS originalStatus, o.pacific_day AS pacificDay, o.units AS chargedUnits FROM quota_historical_deferrals d JOIN quota_operations o ON o.operation_id=d.operation_id ORDER BY d.deferred_utc").toArray(),
    };
  }

  async fetch(request) {
    try {
      const url = new URL(request.url);
      if (url.pathname === "/status" && request.method === "GET") return json(this.status());
      if (request.method !== "POST") return json({ error: "method_not_allowed" }, 405);
      const body = await request.json();
      let result;
      if (url.pathname === "/observe") result = this.observe(body);
      else if (url.pathname === "/reserve") result = this.reserve(body);
      else if (url.pathname === "/reserve-bootstrap") result = this.reserveBootstrap(body);
      else if (url.pathname === "/started") result = this.transition(body, "started");
      else if (url.pathname === "/success") result = this.transition(body, "success");
      else if (url.pathname === "/unknown") result = this.transition(body, "unknown");
      else if (url.pathname === "/terminal-no-content") result = this.terminalNoContent(body);
      else if (url.pathname === "/source-open") result = this.sourceStep(body);
      else if (url.pathname === "/source-complete") result = this.sourceStep(body,true);
      else if (url.pathname === "/close-unused") result = this.transition(body, "closed_unused");
      else return json({ error: "not_found" }, 404);
      return json(result);
    } catch (error) {
      const code = error instanceof Error ? error.message : "coordinator_failed";
      return json({ error: /^[a-z0-9_]+$/.test(code) ? code : "coordinator_failed" }, 409);
    }
  }
}

