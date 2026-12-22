/**
 * What tartaros says of a policy, asked fewer times: `seisin check` asks about
 * every role at once (at most four at a time) instead of one after another,
 * and `seisin run` keeps a yes between runs. The canary is never kept.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { writeFileSync, readFileSync, chmodSync, utimesSync, readdirSync, existsSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { scratch, boxed, CLI, sandboxSkip } from "./_tmp.js";
import { tartarosAssess, explainAll } from "../src/sandboxes/tartaros.js";

/**
 * A stand-in for tartaros: records each `explain` it is asked (start and end,
 * in ms), takes `ms` to answer, and says no to a file that has "refuse" in it.
 */
function fakeTartaros(dir, ms = 0) {
  const bin = join(dir, "tartaros");
  const calls = join(dir, "calls");
  writeFileSync(bin, `#!/bin/sh
start=$(perl -MTime::HiRes=time -e 'printf "%d", time*1000')
${ms ? `sleep ${ms / 1000}` : ""}
end=$(perl -MTime::HiRes=time -e 'printf "%d", time*1000')
echo "$1 $start $end" >> "${calls}"
if grep -q refuse "$3"; then echo "tartaros: this host cannot enforce this policy: refused"; exit 1; fi
echo "warning: held"
exit 0
`);
  chmodSync(bin, 0o755);
  const read = () => (existsSync(calls) ? readFileSync(calls, "utf8").trim().split("\n").filter(Boolean).map((l) => l.split(" ")) : []);
  return { bin, read };
}

function settingsFile(dir, name, text) {
  const f = join(dir, name);
  writeFileSync(f, text);
  return f;
}

test("check's explains run at most four at a time, and the answers are read without asking again", async () => {
  const dir = scratch("explain-ahead-");
  const fake = fakeTartaros(dir, 300);
  const files = Array.from({ length: 8 }, (_, i) => settingsFile(dir, `s${i}.json`, `{"role": ${i}}`));
  const t = Date.now();
  const release = await explainAll(files.map((file) => ({ bin: fake.bin, file })), { limit: 4 });
  const took = Date.now() - t;
  const calls = fake.read();
  assert.equal(calls.length, 8);
  // How many were running at each start: never more than four, and more than one.
  const most = Math.max(...calls.map(([, s]) => calls.filter(([, s2, e2]) => Number(s2) <= Number(s) && Number(e2) > Number(s)).length));
  assert.ok(most <= 4, `${most} at once`);
  assert.ok(most > 1, "one after another");
  assert.ok(took < 8 * 300, `${took} ms: no faster than in turn`);
  // weigh's synchronous question finds the answer waiting.
  for (const f of files) assert.deepEqual(tartarosAssess(fake.bin, f), { unmet: [], warnings: ["held"] });
  assert.equal(fake.read().length, 8, "asked again");
  // Once let go, asked again.
  release();
  tartarosAssess(fake.bin, files[0]);
  assert.equal(fake.read().length, 9);
});

test("a run's yes is kept on disk by binary and settings, a no never is", () => {
  const dir = scratch("explain-kept-");
  const cache = join(dir, "cache");
  const fake = fakeTartaros(dir);
  // Two runs' settings: the same but for each run's own directory.
  const a = settingsFile(dir, "a.json", `{"allowWrite": ["/tmp/snr/aaaaaa-111111/x"]}`);
  const b = settingsFile(dir, "b.json", `{"allowWrite": ["/tmp/snr/bbbbbb-222222/x"]}`);
  assert.deepEqual(tartarosAssess(fake.bin, a, { cache, normalize: ["aaaaaa-111111"] }).unmet, []);
  assert.equal(fake.read().length, 1);
  assert.equal(readdirSync(cache).filter((f) => f.endsWith(".json")).length, 1);
  assert.deepEqual(tartarosAssess(fake.bin, b, { cache, normalize: ["bbbbbb-222222"] }), { unmet: [], warnings: ["held"] });
  assert.equal(fake.read().length, 1, "the next run asked again");
  // Without the run's directory written as one placeholder, it is another question.
  tartarosAssess(fake.bin, b, { cache });
  assert.equal(fake.read().length, 2);
  // A new build of the binary is asked again.
  const later = new Date(Date.now() + 5000);
  utimesSync(fake.bin, later, later);
  tartarosAssess(fake.bin, a, { cache, normalize: ["aaaaaa-111111"] });
  assert.equal(fake.read().length, 3);
  // A no is asked every time.
  const no = settingsFile(dir, "no.json", `{"refuse": true}`);
  for (let i = 0; i < 2; i++) assert.match(tartarosAssess(fake.bin, no, { cache }).unmet[0], /cannot hold this policy: this host cannot enforce/);
  assert.equal(fake.read().length, 5);
});

test("with the explain kept, every run still starts with its canary", { skip: sandboxSkip() }, () => {
  const dir = boxed("explain-canary-");
  writeFileSync(join(dir, "seisin.toml"), '[roles.dev]\nwrites = ["src/**"]\n');
  mkdirSync(join(dir, "src"));
  const tmp = scratch("explain-tmp-");
  const env = { ...process.env, TMPDIR: tmp };
  for (let i = 0; i < 2; i++) {
    const r = spawnSync(process.execPath, [CLI, "run", "dev", "--agent", "none", "--", "/usr/bin/true"], { cwd: dir, env, encoding: "utf8" });
    assert.equal(r.status, 0, r.stderr);
  }
  const kept = readdirSync(join(tmp, "snr", ".cache", "tartaros")).filter((f) => f.endsWith(".json"));
  assert.ok(kept.length >= 1, "nothing kept");
  const log = readFileSync(join(dir, ".seisin", "log.jsonl"), "utf8").trim().split("\n").map((l) => JSON.parse(l));
  const canaries = log.filter((e) => e.event === "canary");
  assert.equal(canaries.length, 2);
  assert.ok(canaries.every((e) => e.confined === true));
});
