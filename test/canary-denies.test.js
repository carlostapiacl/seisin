// The canary tries each path the policy denies inside a granted one, by effect,
// and leaves nothing behind (goose#12805: an engine can report itself active and
// leave such a path open).
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, readdirSync, realpathSync, existsSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runCanary, deniesInsideGrants } from "../src/canary.js";

function setup() {
  const base = realpathSync(mkdtempSync(join(tmpdir(), "seisin-canary-denies-")));
  const repo = join(base, "repo");
  const runsRoot = join(base, "runs");
  const runDir = join(runsRoot, "r1");
  mkdirSync(join(repo, ".seisin"), { recursive: true });
  mkdirSync(runDir, { recursive: true });
  writeFileSync(join(repo, "seisin.toml"), "x = 1\n");
  const denied = { dir: join(repo, ".seisin"), file: join(repo, "seisin.toml"), absent: join(repo, "keys/deep/dir") };
  const settings = {
    filesystem: {
      allowWrite: [repo],
      denyWrite: [denied.dir, denied.file, denied.absent, `${repo}/**/.env`, join(base, "elsewhere")],
    },
  };
  return { base, repo, runsRoot, runDir, denied, settings };
}

const tree = (dir) => readdirSync(dir, { recursive: true }).sort();

test("only concrete denies inside a grant are probed", () => {
  const { denied, settings } = setup();
  assert.deepEqual(deniesInsideGrants(settings), [denied.dir, denied.file, denied.absent]);
});

test("without a sandbox, every deny inside a grant fails the canary, and nothing is left behind", async () => {
  const { repo, runsRoot, runDir, denied, settings } = setup();
  const before = tree(repo);
  const r = await runCanary({ wrap: (inner) => inner, settings, env: process.env, cwd: repo, runDir, runsRoot, role: { localBinding: true }, granted: [repo] });
  assert.equal(r.ok, false);
  for (const p of Object.values(denied))
    assert.ok(r.failed.some((f) => f.includes("denies inside a granted one") && f.endsWith(`(${p})`)), `${p}: ${r.failed.join(" | ")}`);
  assert.deepEqual(tree(repo), before);
  assert.equal(readFileSync(denied.file, "utf8"), "x = 1\n");
});

const tartaros = spawnSync("/bin/sh", ["-c", "command -v tartaros"], { encoding: "utf8" }).stdout.trim();
test("under tartaros, every deny inside a grant holds", { skip: !tartaros && "tartaros not on PATH" }, async () => {
  const { repo, runsRoot, runDir, denied, settings } = setup();
  const before = tree(repo);
  const wrap = (inner) => [tartaros, "run", "--write", repo, ...Object.values(denied).flatMap((p) => ["--write-deny", p]), "--", ...inner];
  const r = await runCanary({ wrap, settings, env: process.env, cwd: repo, runDir, runsRoot, role: { localBinding: true }, granted: [repo] });
  assert.deepEqual(r.failed.filter((f) => f.includes("denies inside a granted one")), []);
  assert.deepEqual(tree(repo), before);
  assert.ok(!existsSync(join(repo, "keys")));
});
