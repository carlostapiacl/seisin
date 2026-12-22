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
