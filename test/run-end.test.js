/**
 * What a run writes at its end, and how much one run may send through the hook.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { writeFileSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { boxed, CLI } from "./_tmp.js";
import { resolveSrt } from "../src/commands/run.js";
import { loadConfig } from "../src/config.js";
import { intake } from "../src/intake.js";
import { logPath } from "../src/log.js";
import { pending, requestsPath } from "../src/requests.js";
import { runsInLog } from "../src/runs.js";

const noSandbox = resolveSrt() || process.platform === "darwin" ? false : "no sandbox here";

const lines = (root) => readFileSync(logPath(root), "utf8").trim().split("\n").map((l) => JSON.parse(l));

test("the hook's socket takes so many lines from one run, says so once, and the run reads incomplete", () => {
  const dir = boxed("hook-cap-");
  writeFileSync(join(dir, "seisin.toml"), '[roles.a]\nwrites = ["a/**"]\n\n[roles.b]\nwrites = ["src/**"]\n');
  const cfg = loadConfig(join(dir, "seisin.toml"));
  const before = process.env.SEISIN_HOOK_MAX;
  process.env.SEISIN_HOOK_MAX = "5";
  try {
    const take = intake({ config: cfg, role: "a", runId: "cap-run-1", label: "cap-run-1", settings: { filesystem: {}, network: {} }, notify: null });
    for (let i = 0; i < 40; i++)
      take.fromHook("log", { action: "write", target: `src/f${i}.ts`, verdict: "denied", tool: "Write" });
    // Past the cap a request is not queued either.
    take.fromHook("requests", { action: "write", target: "src/late.ts" });
    assert.equal(take.stats.hookLines, 41);
    assert.equal(take.stats.hookCapped, 36);
  } finally {
    if (before === undefined) delete process.env.SEISIN_HOOK_MAX; else process.env.SEISIN_HOOK_MAX = before;
  }
  const all = lines(dir);
  assert.equal(all.filter((e) => e.target?.startsWith("src/f")).length, 5);
  assert.equal(all.filter((e) => e.event === "hook-capped").length, 1, "said once, not once per line");
  assert.deepEqual(pending(requestsPath(dir)), []);
  assert.equal(runsInLog(all, ["a"], cfg).find((r) => r.id === "cap-run-1").incomplete, true);
});

test("a run ends with a run-end line: its exit and what it counted", { skip: noSandbox }, () => {
  const dir = boxed("run-end-");
  writeFileSync(join(dir, "seisin.toml"), '[roles.plain]\nwrites = ["src/**"]\n');
  const r = spawnSync(process.execPath, [CLI, "run", "plain", "--run-id", "end-1", "--agent", "none", "--", "/bin/sh", "-c", "exit 3"],
    { cwd: dir, encoding: "utf8" });
  assert.equal(r.status, 3, r.stderr);
  const last = lines(dir).at(-1);
  assert.equal(last.event, "run-end");
  assert.equal(last.run, "end-1");
  assert.equal(last.exit, 3);
  for (const k of ["attributed", "foreign", "unattributed", "dropped", "recovered"]) assert.equal(typeof last.kernel[k], "number", k);
  assert.deepEqual(last.hook, { lines: 0, capped: 0 });
});

test("seisin log shows run-end, hook-capped and an unknown event for what they are, never as allowed", async () => {
  const { renderEntry } = await import("../src/render.js");
  const at = "2026-12-18T06:52:03.000Z";
  const end = renderEntry({ at, event: "run-end", role: "frontend", run: "r1", exit: 3,
    kernel: { attributed: 1, foreign: 0, unattributed: 0, dropped: 2, recovered: 2 }, hook: { lines: 9, capped: 0 } });
  const capped = renderEntry({ at, event: "hook-capped", role: "frontend", max: 5000 });
  const later = renderEntry({ at, event: "something-new", role: "frontend" });
  for (const line of [end, capped, later]) {
    assert.doesNotMatch(line, /allowed|undefined/, line);
  }
  assert.match(end, /run ended.*frontend.*exit 3.*2 log batch\(es\) lost, 2 recovered/);
  assert.match(renderEntry({ at, event: "run-end", role: "x", signal: "SIGKILL" }), /killed by SIGKILL/);
  assert.match(capped, /hook capped.*5000 lines.*incomplete/);
  assert.match(later, /something-new/);
});
