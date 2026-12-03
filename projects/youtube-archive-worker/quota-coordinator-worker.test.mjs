import test from "node:test";
import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import core from "./worker.mjs";
import { QuotaCoordinator } from "./quota-coordinator.mjs";
import { quotaDeploymentConfig } from "./quota-deployment-config.mjs";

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
      return { toArray: () => rows, one: () => {
        assert.equal(rows.length, 1);
        return rows[0];
      } };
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
      const value = callback();
      this.db.exec("COMMIT");
      return value;
    } catch (error) {
      this.db.exec("ROLLBACK");
      throw error;
    }
  }
}

const now = Date.parse("2026-11-30T18:00:00Z");
const channel = "UC" + "a".repeat(22);
const namespace = (() => {
  const coordinator = new QuotaCoordinator({ storage: new FakeStorage() }, { CLOCK: () => now, YOUTUBE_QUOTA_PROJECT_ID: "test-youtube-project", YOUTUBE_QUOTA_CONSOLE_OBSERVATION:JSON.stringify({projectId:"test-youtube-project",observedUtc:new Date(now-1000).toISOString(),limitUnits:10000,usedUnits:100,source:"google_cloud_console"}) });
  const stub = { fetch: request => coordinator.fetch(request) };
  return { coordinator, binding: { idFromName: name => name, get: id => stub } };
})();
const env = {
  allowedChannel: channel,
  cloudArchiveEnv: {
    ARCHIVE_GITHUB_TOKEN: "synthetic-only",
    ARCHIVE_REPOSITORY: "owner/archive",
    QUOTA_COORDINATOR: namespace.binding,
    YOUTUBE_QUOTA_PROJECT_ID: "test-youtube-project",
    OAUTH_KV: { get: async () => String(now) },
  },
};
const request = (name, args = {}) => new Request("https://test.invalid/mcp", {
  method: "POST",
  headers: { authorization: "Bearer fake_test_token", "content-type": "application/json" },
  body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }),
});

test("Worker exports the Cloudflare DurableObject adapter rather than the Node-only core", () => {
  const oauth = readFileSync(new URL("./oauth.mjs", import.meta.url), "utf8");
  const adapter = readFileSync(new URL("./quota-coordinator-do.mjs", import.meta.url), "utf8");
  assert.match(oauth, /export \{QuotaCoordinator\} from "\.\/quota-coordinator-do\.mjs";/);
  assert.match(adapter, /from "cloudflare:workers"/);
  assert.match(adapter, /extends DurableObject/);
});

test("deployment config keeps dispatch disabled and does not create a namespace by default", () => {
  const config = quotaDeploymentConfig([], "");
  assert.equal(config.configure, false);
  assert.deepEqual(config.bindings, [
    { type: "plain_text", name: "QUOTA_DISPATCH_ENABLED", text: "false" },
  ]);
  assert.equal(config.exports, undefined);
});

test("configured Google Cloud project ID is added as a server-side binding", () => {
  const config = quotaDeploymentConfig([], "", "t-invest-mcp-proxy");
  assert.equal(config.projectIdConfigured, true);
  assert.ok(config.bindings.some(binding =>
    binding.type === "plain_text" &&
    binding.name === "YOUTUBE_QUOTA_PROJECT_ID" &&
    binding.text === "t-invest-mcp-proxy"
  ));
});

test("existing Google Cloud project ID binding is preserved and validated", () => {
  const config = quotaDeploymentConfig([
    { type: "plain_text", name: "YOUTUBE_QUOTA_PROJECT_ID", text: "t-invest-mcp-proxy" },
  ]);
  assert.equal(config.projectIdConfigured, true);
  assert.equal(config.bindings.some(binding => binding.name === "YOUTUBE_QUOTA_PROJECT_ID"), false);
});

test("explicit namespace gate declares one SQLite Durable Object class while dispatch stays disabled", () => {
  const config = quotaDeploymentConfig([], "YES", "test-youtube-project");
  assert.equal(config.configure, true);
  assert.deepEqual(config.bindings, [
    { type: "plain_text", name: "QUOTA_DISPATCH_ENABLED", text: "false" },
    { type: "plain_text", name: "YOUTUBE_QUOTA_PROJECT_ID", text: "test-youtube-project" },
    { type: "durable_object_namespace", name: "QUOTA_COORDINATOR", class_name: "QuotaCoordinator" },
  ]);
  assert.deepEqual(config.exports, {
    QuotaCoordinator: { type: "durable-object", storage: "sqlite" },
  });
});

test("existing matching namespace is preserved without a creation request", () => {
  const config = quotaDeploymentConfig([
    { type: "durable_object_namespace", name: "QUOTA_COORDINATOR", class_name: "QuotaCoordinator" },
  ], "", "test-youtube-project");
  assert.equal(config.configure, true);
  assert.equal(config.bindings.length, 3);
});

test("deployment config rejects ambiguous, mismatched and malformed namespace requests", () => {
  assert.throws(() => quotaDeploymentConfig([
    { type: "durable_object_namespace", name: "QUOTA_COORDINATOR", class_name: "QuotaCoordinator" },
    { type: "durable_object_namespace", name: "QUOTA_COORDINATOR", class_name: "QuotaCoordinator" },
  ]), /quota_coordinator_binding_ambiguous/);
  assert.throws(() => quotaDeploymentConfig([
    { type: "durable_object_namespace", name: "QUOTA_COORDINATOR", class_name: "Other" },
  ]), /quota_coordinator_binding_mismatch/);
  assert.throws(() => quotaDeploymentConfig([], "true"), /quota_namespace_creation_gate_invalid/);
  assert.throws(() => quotaDeploymentConfig([], "", "INVALID_PROJECT_ID"), /quota_project_id_invalid/);
  assert.throws(() => quotaDeploymentConfig([], "YES"), /quota_project_identity_unconfigured/);
  assert.throws(() => quotaDeploymentConfig([
    { type: "plain_text", name: "YOUTUBE_QUOTA_PROJECT_ID", text: "t-invest-mcp-proxy" },
  ], "", "other-project-id"), /quota_project_id_binding_mismatch/);
  assert.throws(() => quotaDeploymentConfig([
    { type: "durable_object_namespace", name: "QUOTA_COORDINATOR", class_name: "QuotaCoordinator" },
  ]), /quota_project_identity_unconfigured/);
});

test("Worker rejects a Console observation for a different project ID", async () => {
  const response = await (await core.fetch(request("youtube_cloud_archive_quota_observe", {
    projectId: "wrong-project",
    observedUtc: new Date(now - 1000).toISOString(),
    limitUnits: 10000,
    usedUnits: 100,
    confirm: "owner-observed-google-cloud-console",
  }), env)).json();
  assert.equal(response.result.isError, true);
  assert.match(response.result.content[0].text, /quota_project_id_mismatch/);
});

test("Worker refuses quota observation until the expected project ID is configured", async () => {
  const noProject = { ...env, cloudArchiveEnv: { ...env.cloudArchiveEnv } };
  delete noProject.cloudArchiveEnv.YOUTUBE_QUOTA_PROJECT_ID;
  const response = await (await core.fetch(request("youtube_cloud_archive_quota_observe", {
    projectId: "test-youtube-project",
    observedUtc: new Date(now - 1000).toISOString(),
    limitUnits: 10000,
    usedUnits: 100,
    confirm: "owner-observed-google-cloud-console",
  }), noProject)).json();
  assert.equal(response.result.isError, true);
  assert.match(response.result.content[0].text, /quota_project_identity_unconfigured/);
});

test("Worker publishes separate owner quota observation and removes caller quota fields from one-shot schema", async () => {
  const list = await (await core.fetch(new Request("https://test.invalid/mcp", {
    method: "POST",
    headers: { authorization: "Bearer fake_test_token" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
  }), env)).json();
  const tools = list.result.tools;
  const observation = tools.find(tool => tool.name === "youtube_cloud_archive_quota_observe");
  const one = tools.find(tool => tool.name === "youtube_cloud_archive_one");
  assert.ok(observation);
  assert.ok(one);
  assert.equal(one.inputSchema.properties.quotaObservedUtc, undefined);
  assert.equal(one.inputSchema.properties.quotaLimit, undefined);
  assert.equal(one.inputSchema.properties.quotaUsed, undefined);
  assert.equal(one.inputSchema.properties.exclusive, undefined);
  assert.equal(observation.inputSchema.properties.confirm.enum[0], "owner-observed-google-cloud-console");

  const response = await (await core.fetch(request("youtube_cloud_archive_quota_observe", {
    projectId: "test-youtube-project",
    observedUtc: new Date(now - 1000).toISOString(),
    limitUnits: 10000,
    usedUnits: 100,
    confirm: "owner-observed-google-cloud-console",
  }), env)).json();
  assert.equal(response.result.isError, undefined);
  const result = JSON.parse(response.result.content[0].text);
  assert.equal(result.stored, true);
  assert.equal(result.source, "google_cloud_console");
  assert.equal(namespace.coordinator.status().snapshot.consoleUsedUnits, 100);
  assert.equal(namespace.coordinator.status().snapshot.projectIdentityMatches, true);
});

test("Worker refuses quota observation without the explicit owner confirmation or owner-bound channel", async () => {
  const missing = await (await core.fetch(request("youtube_cloud_archive_quota_observe", {
    observedUtc: new Date(now - 1000).toISOString(),
    limitUnits: 10000,
    usedUnits: 100,
  }), env)).json();
  assert.equal(missing.result.isError, true);
  assert.match(missing.result.content[0].text, /quota_console_confirmation_required/);

  const unbound = await (await core.fetch(request("youtube_cloud_archive_quota_observe", {
    observedUtc: new Date(now - 1000).toISOString(),
    limitUnits: 10000,
    usedUnits: 100,
    confirm: "owner-observed-google-cloud-console",
  }), { cloudArchiveEnv: env.cloudArchiveEnv })).json();
  assert.equal(unbound.result.isError, true);
  assert.match(unbound.result.content[0].text, /owner_grant_required/);
});

test("deployment accepts exact separate observation without enabling dispatch",()=>{
 const record=JSON.stringify({projectId:"test-youtube-project",observedUtc:new Date(now-1000).toISOString(),limitUnits:10000,usedUnits:100,source:"google_cloud_console_owner_authorized_agent"});
 const config=quotaDeploymentConfig([],"YES","test-youtube-project",record);
 assert.ok(config.bindings.some(b=>b.name==="YOUTUBE_QUOTA_CONSOLE_OBSERVATION"&&b.text===record));
 assert.ok(config.bindings.some(b=>b.name==="QUOTA_DISPATCH_ENABLED"&&b.text==="false"));
 assert.throws(()=>quotaDeploymentConfig([],"YES","other-project-id",record),/quota_observation_binding_invalid/);
 assert.throws(()=>quotaDeploymentConfig([],"","test-youtube-project",record),/quota_observation_binding_invalid/);
});
