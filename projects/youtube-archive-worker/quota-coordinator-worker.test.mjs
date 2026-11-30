import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import core from "./worker.mjs";
import { QuotaCoordinator } from "./quota-coordinator.mjs";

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
  const coordinator = new QuotaCoordinator({ storage: new FakeStorage() }, { CLOCK: () => now });
  const stub = { fetch: request => coordinator.fetch(request) };
  return { coordinator, binding: { idFromName: name => name, get: id => stub } };
})();
const env = {
  allowedChannel: channel,
  cloudArchiveEnv: {
    ARCHIVE_GITHUB_TOKEN: "synthetic-only",
    ARCHIVE_REPOSITORY: "owner/archive",
    QUOTA_COORDINATOR: namespace.binding,
    OAUTH_KV: { get: async () => String(now) },
  },
};
const request = (name, args = {}) => new Request("https://test.invalid/mcp", {
  method: "POST",
  headers: { authorization: "Bearer fake_test_token", "content-type": "application/json" },
  body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }),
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
