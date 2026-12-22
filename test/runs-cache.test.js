/**
 * A directory of runs read in a window, and kept between processes.
 *
 * `seisin attention`, `seisin ui --runs` and every `seisin mcp` summarized all
 * of a pilot's 12,465 runs before applying `--since` (75 s for a day's window,
 * 84 s for an MCP's first answer). Now a run whose record was last written
 * before the window is not read, and what a run comes to is kept on disk in
 * seisin's own runs root, keyed by the stats of its files.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync, readFileSync, readdirSync, utimesSync, existsSync } from "node:fs";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { boxed, scratch, CLI } from "./_tmp.js";
import { runsView, roleDefsOf } from "../src/runs.js";
import { loadConfig } from "../src/config.js";

const POLICY = { roles: { web: { writes: ["web/**"] } } };

function run(dir, id, { at, log = [], policy = JSON.stringify(POLICY) } = {}) {
  const root = join(dir, id);
  mkdirSync(join(root, ".seisin", "policies"), { recursive: true });
  // As a launcher keeps it: the policy the run held under, by hash, and no seisin.toml.
  writeFileSync(join(root, ".seisin", "policies", "abc123.json"), policy);
  writeFileSync(join(root, "run.json"), JSON.stringify({ run_id: id, launcher: "test" }));
  writeFileSync(join(root, ".seisin", "log.jsonl"), log.map((e) => JSON.stringify({ at, run: id, ...e }) + "\n").join(""));
  return root;
}
const canary = { event: "canary", role: "web", confined: true };
const denied = (target) => ({ role: "web", source: "kernel", action: "write", kind: "file", target, verdict: "denied", owners: [] });

/** Its files last written `days` ago, as an archived run's are. */
function age(root, days) {
  const t = new Date(Date.now() - days * 86_400_000);
  for (const f of ["run.json", ".seisin/log.jsonl"]) utimesSync(join(root, f), t, t);
}

function attention(dir, tmp, args = [], env = {}) {
  const r = spawnSync(process.execPath, [CLI, "attention", "--runs", dir, "--json", ...args],
    { encoding: "utf8", env: { ...process.env, TMPDIR: tmp, ...env } });
  assert.equal(r.status, 0, r.stderr);
  return JSON.parse(r.stdout);
}

/** The summaries kept for one directory of runs, under the runs root of this TMPDIR. */
function kept(tmp) {
  const base = readdirSync(tmp).find((n) => n === "snr") ? join(tmp, "snr", ".cache") : null;
  assert.ok(base && existsSync(base), "nothing kept on disk");
  const [fmt] = readdirSync(base);
  const [dir] = readdirSync(join(base, fmt));
  return join(base, fmt, dir);
}

test("a window reads only the runs written in it, and still counts every run", () => {
  const dir = boxed("runs-window-");
  const tmp = scratch("runs-tmp-");
  const now = new Date().toISOString();
  run(dir, "new1", { at: now, log: [canary, denied("docs/a.md")] });
  // Old, and its policy is not JSON: had it been read, it would be a run whose policy could not be read.
  age(run(dir, "old1", { at: "2026-01-01T00:00:00.000Z", log: [canary], policy: "{ not json" }), 30);
  const day = attention(dir, tmp, ["--since", "24h"]);
  assert.equal(day.total, 2, "every folder is counted");
  assert.equal(day.totals.runs, 1);
  assert.equal(day.attention.health.unread, 0, "the old run was read");
  assert.equal(readdirSync(kept(tmp)).filter((f) => f.endsWith(".json")).length, 1, "only the run in the window was kept");
  // Without the window the old one is read, and says why it could not be.
  const all = attention(dir, tmp);
  assert.equal(all.totals.runs, 2);
  assert.equal(all.attention.health.unread, 1);
});

test("a run's summary is read back from disk while its files stay the same, and worked out again when they move", () => {
  const dir = boxed("runs-disk-");
  const tmp = scratch("runs-tmp-");
  const root = run(dir, "r1", { at: new Date().toISOString(), log: [canary, denied("docs/a.md")] });
  const first = attention(dir, tmp);
  assert.equal(first.attention.piles.decide.denials, 1);
  const file = join(kept(tmp), "r1.json");
  const disk = JSON.parse(readFileSync(file, "utf8"));
  assert.equal(disk.format, 1);
  // What another process would find: changed by hand, to tell a read-back from a fresh summary.
  disk.summary.byClass.decide = 7;
  writeFileSync(file, JSON.stringify(disk));
  assert.equal(attention(dir, tmp).attention.piles.decide.denials, 7, "the kept summary was not read");
  // Off: memory only.
  assert.equal(attention(dir, tmp, [], { SEISIN_RUNS_CACHE: "off" }).attention.piles.decide.denials, 1);
  // Another format, or another seisin: worked out again.
  writeFileSync(file, JSON.stringify({ ...disk, format: 0 }));
  assert.equal(attention(dir, tmp).attention.piles.decide.denials, 1);
  writeFileSync(file, JSON.stringify({ ...disk, seisin: "0.0.0" }));
  assert.equal(attention(dir, tmp).attention.piles.decide.denials, 1);
  // The log moves: worked out again, with what it says now.
  writeFileSync(file, JSON.stringify(disk));
  writeFileSync(join(root, ".seisin", "log.jsonl"),
    [canary, denied("docs/a.md"), denied("docs/b.md")].map((e) => JSON.stringify({ at: new Date().toISOString(), run: "r1", ...e }) + "\n").join(""));
  assert.equal(attention(dir, tmp).attention.piles.decide.denials, 2);
});

test("runs that hold the same JSON policy each get their own config, and a bad one each its own error", () => {
  process.env.SEISIN_RUNS_CACHE = "off";
  const dir = boxed("runs-same-");
  const at = new Date().toISOString();
  run(dir, "a", { at, log: [canary, denied("web/x.js"), denied("docs/a.md")] });
  run(dir, "b", { at, log: [canary, denied("docs/a.md")] });
  run(dir, "c", { at, log: [canary], policy: '{ "roles": 1, "roles": 2 }' });
  run(dir, "d", { at, log: [canary], policy: '{ "roles": 1, "roles": 2 }' });
  const by = Object.fromEntries(runsView(dir, {}).runs.map((r) => [r.id, r]));
  for (const id of ["a", "b"]) assert.deepEqual(by[id].roles, Object.keys(policyFor(dir, id).roles), id);
  // The view of one role is made from each run's own definitions.
  assert.deepEqual(runsView(dir, {}).roles.find((r) => r.name === "web").def, roleDefsOf(policyFor(dir, "a")).web);
  assert.equal(by.a.byClass.decide, 1, "web/x.js is web's own, docs/a.md nobody's");
  assert.equal(by.b.byClass.decide, 1);
  for (const id of ["c", "d"]) {
    assert.equal(by[id].outcome, "unread");
    assert.ok(by[id].error.includes(join(dir, id)), `${id}: ${by[id].error}`);
  }
});

const policyFor = (dir, id) => loadConfig(join(dir, id, ".seisin", "policies", "abc123.json"), undefined, { root: join(dir, id) });
