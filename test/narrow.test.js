/**
 * One policy, a role per agent, and a run that can only take away from its role.
 * Which of these hold is a question for the kernel, so most of them ask it.
 */
import { test, before } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { boxed, CLI, sandboxSkip } from "./_tmp.js";
import { coveredBy, effectiveConfig, narrowingOf } from "../src/narrow.js";
import { expandVars, setVars } from "../src/vars.js";
import { loadConfig } from "../src/config.js";
import { sameAcrossRuns } from "../src/runs.js";
import { settingsFor } from "../src/srt-settings.js";
import { setStateDir } from "../src/state.js";
import { editPolicy, policyLockBase } from "../src/requests.js";

const skip = sandboxSkip();
const POLICY = `
[runtime]
writes = []
[roles.planner]
writes = []
reads = ["$RUN/config"]
[roles.executor]
writes = ["src/**"]
never_writes = ["src/never.ts"]
reads = ["$RUN/config"]
`;

let repo, inst;
before(() => {
  inst = boxed("narrow-inst-");
  repo = boxed("narrow-repo-");
  for (const d of ["src/api", "src/web", "docs"]) mkdirSync(join(repo, d), { recursive: true });
  writeFileSync(join(inst, "seisin.toml"), POLICY);
  mkdirSync(join(inst, "run", "config"), { recursive: true });
});

const seisin = (args, cwd = repo) => spawnSync(process.execPath, [CLI, ...args], { cwd, encoding: "utf8" });
const run = (role, flags, script, cwd = repo) => seisin(
  ["run", role, "--policy", join(inst, "seisin.toml"), "--state-dir", join(inst, "state"), "--var", `RUN=${join(inst, "run")}`,
    ...flags, "--agent", "none", "--", "/bin/sh", "-c", script], cwd);

/* ── what covers what: a wrong yes is a run with more than the policy says ── */

test("a glob is inside a ceiling only when that is certain", () => {
  assert.ok(coveredBy("anything/at/all.ts", "**"));
  assert.ok(coveredBy("src/api/**", "src/**"));
  assert.ok(coveredBy("src/api/a.ts", "src/**"));
  assert.ok(coveredBy("src/*.ts", "src/**"));
  assert.ok(coveredBy("src/a.ts", "src/a.ts"));
  assert.ok(coveredBy("src/a/b.ts", "src/a"));
  assert.ok(coveredBy("src", "src/**"), "src/** matches src itself");
  assert.equal(coveredBy("docs/**", "src/**"), false);
  assert.equal(coveredBy("src-old/a", "src/**"), false, "a prefix of the text is not a parent");
  assert.equal(coveredBy("**", "src/**"), false);
  assert.equal(coveredBy("*/a.ts", "src/**"), false, "a head that is not literal is not certain");
  assert.equal(coveredBy("src/a.ts", "src/*.ts"), false, "a ceiling with a wildcard in it is not worked out");
  assert.equal(coveredBy("src/**", "src/a.ts"), false);
});

test("--only and --deny are read off the line, repeatable, and need a value", () => {
  assert.deepEqual(narrowingOf(["--only", "a", "--deny", "b", "--only", "c"]), { only: ["a", "c"], deny: ["b"] });
  assert.throws(() => narrowingOf(["--only"]), /needs a path/);
  assert.throws(() => narrowingOf(["--only", "--deny", "x"]), /needs a path/);
});

/* ── variables: only where a role reads or connects, never what the parent runs ── */

test("--var fills what a role reads and connects to, and a port becomes a number", () => {
  const p = { runtime: { writes: ["$RUN/tmp"] }, roles: { a: { reads: ["$RUN/x", "/fixed"], local_ports: ["$P"], verify: ["/bin/sh", "$RUN/v.sh"] } } };
  assert.deepEqual(expandVars(p, new Map([["RUN", "/r"], ["P", "8769"]])), []);
  assert.deepEqual(p.runtime.writes, ["/r/tmp"]);
  assert.deepEqual(p.roles.a.reads, ["/r/x", "/fixed"]);
  assert.deepEqual(p.roles.a.local_ports, [8769]);
  assert.deepEqual(p.roles.a.verify, ["/bin/sh", "/r/v.sh"]);
});

test("a variable decides nothing the parent executes, nor a role's territory", () => {
  const vars = new Map([["X", "/evil"]]);
  const p = {
    keys: { providers: { v: { command: ["$X/read"] } } },
    sandbox: { providers: { b: { command: ["$X/box"], check: ["$X/check"] } } },
    network: { allow: ["$X"] },
    roles: { a: { writes: ["$X/**"], network: ["$X"], keys: ["$X"] } },
  };
  const before = JSON.stringify(p);
  expandVars(p, vars);
  assert.equal(JSON.stringify(p), before);
});

test("what nobody gave is left out with a name, and a command missing a word goes whole", () => {
  const p = { roles: { a: { reads: ["$RUN/x", "/fixed"], verify: ["/bin/sh", "$RUN/v.sh"] } } };
  const unbound = expandVars(p, new Map());
  assert.deepEqual(p.roles.a.reads, ["/fixed"]);
  assert.equal(p.roles.a.verify, undefined);
  assert.deepEqual(unbound.map((u) => [u.name, u.role]), [["RUN", "a"], ["RUN", "a"]]);
});

test("--var refuses a bad name, an empty value and two different values", () => {
  assert.throws(() => setVars(["run=/x"]), /capitals/);
  assert.throws(() => setVars(["RUN"]), /needs a value/);
  assert.throws(() => setVars(["RUN=/a\n/b"]), /one line/);
  assert.throws(() => setVars(["RUN=/a", "RUN=/b"]), /different values/);
  setVars([]);
});

test("--var takes an absolute path written the one way it resolves, or a word: never one that climbs or is filled in again", () => {
  for (const bad of ["RUN=/x/../../Users/me/.ssh", "RUN=relative/dir", "RUN=/a//b", "RUN=/a/./b", "RUN=..", "RUN=/a/$P", "RUN=/a/**", "RUN=/a/{b,c}"])
    assert.throws(() => setVars([bad]), /absolute and written the one way|cannot hold/, bad);
  // What a launcher passes: its run folder and agent binary through realpath, and ports.
  setVars(["RUN=/Users/me/.wapentake/turns/01ABC", "AGENT_BIN=/Users/me/.local/share/claude/versions/2.1.300", "MCP_PORT=60061", "TOOLS=/opt/x/"]);
  setVars([]);
});

test("a policy with a variable still loads for whatever has no run to ask, and check says so", () => {
  const cfg = loadConfig(join(inst, "seisin.toml"), undefined, { root: repo });
  assert.deepEqual(cfg.roles.planner.reads ?? [], []);
  const r = seisin(["check", "--policy", join(inst, "seisin.toml")]);
  assert.match(r.stdout + r.stderr, /no value for \$RUN/);
});

/* ── a run that cannot be what was asked does not start ── */

test("a run does not start with a value missing for its role", () => {
  const r = seisin(["run", "executor", "--policy", join(inst, "seisin.toml"), "--state-dir", join(inst, "state"),
    "--agent", "none", "--", "/bin/sh", "-c", "touch src/started"]);
  assert.equal(r.status, 2, r.stderr);
  assert.match(r.stderr, /\$RUN .*has no value/);
  assert.equal(existsSync(join(repo, "src/started")), false);
});

test("--only outside the role is refused before anything runs, and --only never widens", () => {
  for (const g of ["docs/**", "**", "../elsewhere/**", "/etc/**"]) {
    const r = run("executor", ["--only", g], "touch ran");
    assert.equal(r.status, 2, `${g}: ${r.stderr}`);
    assert.equal(existsSync(join(repo, "ran")), false);
  }
  const none = run("planner", ["--only", "src/**"], "true");
  assert.equal(none.status, 2);
  assert.match(none.stderr, /cannot write that/);
});

test("--observe and a narrowing are refused together: one opens what the other closes", () => {
  const r = run("executor", ["--observe", "--only", "src/api/**"], "true");
  assert.equal(r.status, 2);
  assert.match(r.stderr, /choose one/);
});

/* ── the kernel ── */

const OUT = (p) => `(echo x > ${p}) 2>/dev/null && echo "yes ${p}" || echo "no ${p}"`;

test("the kernel holds a narrowed run to what it was narrowed to", { skip }, () => {
  // All of them there already: on Linux a path has to exist to be closed, and
  // Landlock cannot let a role create entries beside one that is.
  for (const p of ["src/api/a.ts", "src/api/held.ts", "src/never.ts", "src/web/w.ts", "docs/d.md"]) writeFileSync(join(repo, p), "");
  const r = run("executor", ["--only", "src/api/**", "--deny", "src/api/held.ts"],
    [OUT("src/api/a.ts"), OUT("src/api/held.ts"), OUT("src/never.ts"), OUT("src/web/w.ts"), OUT("docs/d.md")].join("; "));
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /yes src\/api\/a\.ts/);
  for (const p of ["src/api/held.ts", "src/never.ts", "src/web/w.ts", "docs/d.md"]) assert.match(r.stdout, new RegExp(`no ${p}`));
});

test("without --only the run has its whole role, and nothing else", { skip }, () => {
  const r = run("executor", [], [OUT("src/web/w2.ts"), OUT("docs/d2.md")].join("; "));
  assert.match(r.stdout, /yes src\/web\/w2\.ts/, r.stderr);
  assert.match(r.stdout, /no docs\/d2\.md/);
});

test("on Linux a --deny on a path that is not there does not start the run", { skip: process.platform !== "linux" && "Linux only: mounts" }, () => {
  const r = run("executor", ["--deny", "src/api/not-there.ts"], "touch src/api/started");
  assert.equal(r.status, 2, r.stderr);
  assert.match(r.stderr, /has to exist/);
  assert.equal(existsSync(join(repo, "src/api/started")), false);
});

test("the role a run names is the one it gets: a planner writes nothing", { skip }, () => {
  const r = run("planner", [], OUT("src/p.ts"));
  assert.match(r.stdout, /no src\/p\.ts/);
});

test("a role that may write everything cannot write the policy it came from, nor what the run holds under", { skip }, () => {
  const dir = boxed("narrow-self-");
  mkdirSync(join(dir, "src"));
  // There already: on Linux a path has to exist to be closed, and Landlock cannot
  // let a role create entries beside one that is.
  for (const p of ["src/held.ts", "src/ok.ts"]) writeFileSync(join(dir, p), "");
  writeFileSync(join(dir, "seisin.toml"), '[runtime]\nwrites = []\n[roles.all]\nwrites = ["**"]\n');
  const r = seisin(["run", "all", "--deny", "src/held.ts", "--var", "A=/x", "--agent", "none", "--", "/bin/sh", "-c",
    [OUT("seisin.toml"), OUT(".seisin/policies/x.json"), OUT("src/ok.ts")].join("; ")], dir);
  assert.equal(r.status, 0, r.stderr);
  const seen = `${r.stdout}\n${r.stderr}\n${seisin(["check", "--json"], dir).stdout.slice(0, 600)}`;
  assert.match(r.stdout, /no seisin\.toml/, seen);
  assert.match(r.stdout, /no \.seisin\/policies\/x\.json/, seen);
  assert.match(r.stdout, /yes src\/ok\.ts/, seen);
  assert.match(readFileSync(join(dir, "seisin.toml"), "utf8"), /roles\.all/);
});

test("a role that may write everything cannot write seisin's own folder, on a run with nothing to narrow", { skip }, () => {
  const dir = boxed("narrow-plain-state-");
  mkdirSync(join(dir, "src"));
  writeFileSync(join(dir, "src/ok.ts"), "");
  writeFileSync(join(dir, "seisin.toml"), '[runtime]\nwrites = []\n[roles.all]\nwrites = ["**"]\n');
  seisin(["run", "all", "--agent", "none", "--", "/usr/bin/true"], dir);
  mkdirSync(join(dir, ".seisin/sub"), { recursive: true });
  const r = seisin(["run", "all", "--agent", "none", "--", "/bin/sh", "-c",
    [OUT(".seisin/new"), OUT(".seisin/log.jsonl"), OUT(".seisin/sub/new"), OUT("src/ok.ts")].join("; ")], dir);
  const json = seisin(["check", "--json"], dir).stdout;
  const seen = `${r.stdout}\n${r.stderr}\n${json.slice(0, 600)}\n${process.env.TMPDIR ?? "no TMPDIR"} ${dir}`;
  for (const p of [".seisin/new", ".seisin/log.jsonl", ".seisin/sub/new"]) assert.match(r.stdout, new RegExp(`no ${p}`), seen);
  assert.match(r.stdout, /yes src\/ok\.ts/, seen);
});

test("a narrowed run names nothing inside the folder it closes whole: a deny inside a deny opened it on Linux", () => {
  const dir = boxed("narrow-nested-");
  mkdirSync(join(dir, "src"));
  writeFileSync(join(dir, "src/held.ts"), "");
  writeFileSync(join(dir, "seisin.toml"), '[runtime]\nwrites = []\n[roles.all]\nwrites = ["**"]\n');
  const r = seisin(["run", "all", "--deny", "src/held.ts", "--agent", "none", "--", "/usr/bin/true"], dir);
  assert.equal(r.status, 0, r.stderr);
  const policies = join(dir, ".seisin/policies");
  const cfg = loadConfig(join(policies, readdirSync(policies)[0]), undefined, { root: dir });
  cfg.sourcePolicy = join(dir, "seisin.toml");
  const deny = settingsFor(cfg, "all", "/tmp/s", false, { agent: null }).filesystem.denyWrite;
  assert.ok(deny.includes(join(dir, ".seisin")));
  assert.ok(deny.includes(join(dir, "seisin.toml")));
  assert.deepEqual(deny.filter((p) => p.startsWith(join(dir, ".seisin") + "/")), []);
});

/* ── what is left behind ── */

test("the log says what the run came from, what it took away, and which variables; the file is the hash", { skip }, () => {
  const state = join(boxed("narrow-log-"), ".seisin");
  const r = seisin(["run", "executor", "--policy", join(inst, "seisin.toml"), "--state-dir", state, "--run-id", "RUN1",
    "--var", `RUN=${join(inst, "run")}`, "--only", "src/api/**", "--agent", "none", "--", "/bin/sh", "-c", "echo x > docs/refused; true"]);
  assert.equal(r.status, 0, r.stderr);
  const lines = readFileSync(join(state, "log.jsonl"), "utf8").trim().split("\n").map((l) => JSON.parse(l));
  const n = lines.find((e) => e.event === "narrowed");
  assert.ok(n, "a narrowed line");
  assert.deepEqual(n.only, ["src/api/**"]);
  assert.deepEqual(n.vars, ["RUN"]);
  assert.equal(n.run, "RUN1");
  assert.equal(n.source, join(inst, "seisin.toml"));
  assert.match(n.sourcePolicy, /^[0-9a-f]{12}$/);
  assert.equal(JSON.stringify(n).includes(join(inst, "run")), false, "the log names a variable, not its value");
  const files = readdirSync(join(state, "policies"));
  assert.deepEqual(files, [`${n.policy}.json`]);
  // The kernel's denials are read on macOS; Linux has no such log to read.
  if (process.platform === "darwin") {
    const denied = lines.find((e) => e.verdict === "denied" && e.target === "docs/refused");
    assert.equal(denied?.policy, n.policy, "a denial joins to the file that held at the time");
  }
  assert.deepEqual(JSON.parse(readFileSync(join(state, "policies", files[0]), "utf8")).roles.executor.writes, ["src/api/**"]);
  assert.equal(seisin(["log", "verify", "--policy", join(inst, "seisin.toml"), "--state-dir", state]).status, 0);
});

test("the same run twice is one file; two different runs never share one", () => {
  const state = boxed("narrow-hash-");
  setStateDir(state);
  setVars([`RUN=/a`]);
  const cfg = loadConfig(join(inst, "seisin.toml"), undefined, { root: repo });
  const a = effectiveConfig(cfg, "executor", { only: ["src/api/**"], deny: [] });
  const b = effectiveConfig(cfg, "executor", { only: ["src/api/**"], deny: [] });
  const c = effectiveConfig(cfg, "executor", { only: ["src/web/**"], deny: [] });
  assert.equal(a.config.path, b.config.path);
  assert.notEqual(a.config.path, c.config.path);
  assert.equal(a.config.root, repo, "still rooted where the run is");
  setVars([]);
  // setStateDir hands itself to everything this process starts; no later test may inherit it.
  delete process.env.SEISIN_STATE_DIR;
});

test("a run with nothing to work out holds under the policy itself, and writes nothing new", () => {
  const dir = boxed("narrow-plain-");
  writeFileSync(join(dir, "seisin.toml"), '[roles.a]\nwrites = ["src/**"]\n');
  const cfg = loadConfig(join(dir, "seisin.toml"));
  const held = effectiveConfig(cfg, "a", { only: [], deny: [] });
  assert.equal(held.config, cfg);
  assert.equal(held.narrowed, null);
});

/* ── across runs ── */

test("a path under the run's own folder reads the same in every run", () => {
  assert.equal(sameAcrossRuns("/d/turns/01ABC/home/.claude/plugins", "01ABC"), "$RUN/home/.claude/plugins");
  assert.equal(sameAcrossRuns("/d/turns/01ABC", "01ABC"), "$RUN");
  assert.equal(sameAcrossRuns("/d/other/home", "01ABC"), "/d/other/home");
  assert.equal(sameAcrossRuns("/d/01ABCD/x", "01ABC"), "/d/01ABCD/x", "a longer name is another folder");
});

test("review --runs --json sums the runs for a program, and a narrowed run reads as a run", { skip }, () => {
  const dir = boxed("narrow-runs-");
  for (const id of ["R1", "R2"]) {
    const folder = join(dir, id);
    const home = join(folder, "home");
    mkdirSync(home, { recursive: true });
    const r = seisin(["run", "executor", "--policy", join(inst, "seisin.toml"), "--state-dir", join(folder, ".seisin"), "--run-id", id,
      "--var", `RUN=${join(inst, "run")}`, "--only", "src/api/**", "--agent", "none", "--", "/bin/sh", "-c", "echo x > docs/wall.md; true"]);
    assert.equal(r.status, 0, r.stderr);
  }
  const r = seisin(["review", "--runs", dir, "--json"]);
  assert.equal(r.status, 0, r.stderr);
  const view = JSON.parse(r.stdout);
  assert.equal(view.total, 2);
  assert.equal(view.runs.every((x) => x.outcome !== "unread"), true, JSON.stringify(view.runs.map((x) => x.error)));
  // The sum, against what the two logs hold. Not a fixed 2: the kernel's line
  // comes through `log stream`, and a loaded runner has missed one.
  const denied = ["R1", "R2"].filter((id) => /"target":"docs\/wall\.md"/.test(readFileSync(join(dir, id, ".seisin", "log.jsonl"), "utf8")));
  if (process.platform === "darwin") assert.equal(view.causes.find((c) => c.target === "docs/wall.md")?.runs ?? 0, denied.length);
  assert.equal(seisin(["review", "--runs", dir]).status, 2, "only for a program");
});

test("a run with --only tells the hook what its role has; a run without it does not", { skip }, () => {
  const show = 'printf "[%s]" "${SEISIN_ROLE_WRITES:-none}"';
  const go = (...flags) => seisin(["run", "executor", "--policy", join(inst, "seisin.toml"), "--state-dir", join(boxed("narrow-env-"), ".seisin"),
    "--var", `RUN=${join(inst, "run")}`, ...flags, "--agent", "none", "--", "/bin/sh", "-c", show]);
  const only = go("--only", "src/api/**");
  assert.equal(only.status, 0, only.stderr);
  assert.match(only.stdout, /\["src\/\*\*"\]/);
  const deny = go("--deny", "src/api/held.ts");
  assert.equal(deny.status, 0, deny.stderr);
  assert.match(deny.stdout, /\[none\]/);
});

test("an --only another --only covers adds nothing to the policy, and the run still writes only that", { skip }, () => {
  const state = join(boxed("narrow-compact-"), ".seisin");
  const paths = [];
  for (let i = 0; i < 60; i++) paths.push("--only", `src/api/deep/f${i}.ts`);
  const r = seisin(["run", "executor", "--policy", join(inst, "seisin.toml"), "--state-dir", state,
    "--var", `RUN=${join(inst, "run")}`, ...paths, "--only", "src/api/**", "--only", "src/api/**", "--only", "src/web/one.ts",
    "--agent", "none", "--", "/bin/sh", "-c", "mkdir -p src/api/deep; echo x > src/api/deep/new.ts; echo y > src/web/other.ts; true"]);
  assert.equal(r.status, 0, r.stderr);
  const dir = join(state, "policies");
  const written = JSON.parse(readFileSync(join(dir, readdirSync(dir)[0]), "utf8")).roles.executor.writes;
  assert.deepEqual(written, ["src/api/**", "src/web/one.ts"]);
  assert.equal(existsSync(join(repo, "src/api/deep/new.ts")), true);
  assert.equal(existsSync(join(repo, "src/web/other.ts")), false);
  rmSync(join(repo, "src/api/deep"), { recursive: true });
});

/* ── one repo, one record ── */

function repoWithWorktree(prefix) {
  const dir = boxed(prefix);
  const main = join(dir, "main");
  mkdirSync(join(main, "src"), { recursive: true });
  const git = (...a) => spawnSync("git", a, { cwd: main, encoding: "utf8" });
  git("init", "-q");
  writeFileSync(join(main, "seisin.toml"), '[runtime]\nwrites = []\n[roles.api]\nwrites = ["src/**"]\n[roles.docs]\nwrites = ["docs/**"]\n');
  writeFileSync(join(main, ".gitignore"), ".seisin/\n");
  writeFileSync(join(main, "src/a"), "a");
  git("add", "-A");
  git("-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qm", "i");
  git("worktree", "add", "-q", "../wt", "-b", "t");
  return { main, wt: join(dir, "wt"), git };
}

test("what a role asked for in a worktree is there from the checkout, and outlives the worktree", { skip }, () => {
  const { main, wt, git } = repoWithWorktree("narrow-wt-");
  mkdirSync(join(wt, "docs"));
  const r = seisin(["run", "api", "--agent", "none", "--", "/bin/sh", "-c", "echo x > docs/d; true"], wt);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(existsSync(join(wt, ".seisin")), false, "nothing of seisin's in the worktree");
  const darwin = process.platform === "darwin";    // the kernel's denials are read on macOS
  if (darwin) assert.match(seisin(["requests"], main).stdout, /api wants write on docs/);
  git("worktree", "remove", "--force", wt);
  if (darwin) assert.match(seisin(["requests"], main).stdout, /api wants write on docs/);
  assert.match(seisin(["log"], main).stdout, darwin ? /docs\/d/ : /canary passed/);
});

test("a role in a worktree cannot write the record it now shares with the checkout", { skip }, () => {
  const { main, wt } = repoWithWorktree("narrow-wt2-");
  const r = seisin(["run", "api", "--agent", "none", "--", "/bin/sh", "-c", OUT(join(main, ".seisin/log.jsonl"))], wt);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /^no /m);
});

test("a policy in a folder inside a worktree keeps its record beside it, and writes nothing in the main checkout", { skip }, () => {
  const { main, wt } = repoWithWorktree("narrow-wt3-");
  const sub = join(wt, "sub");
  mkdirSync(join(sub, "src"), { recursive: true });
  writeFileSync(join(sub, "seisin.toml"), '[runtime]\nwrites = []\n[roles.a]\nwrites = ["src/**"]\n');
  const r = seisin(["run", "a", "--agent", "none", "--", "/bin/sh", "-c", "echo x > other; true"], sub);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(existsSync(join(main, "sub")), false);
  assert.equal(existsSync(join(sub, ".seisin")), true);
});

/* ── one policy is one thing to lock ── */

test("two grants on one policy take one lock, whatever state folder each was given", () => {
  const dir = boxed("narrow-lock-");
  const policy = join(dir, "seisin.toml");
  writeFileSync(policy, '[roles.a]\nwrites = ["a/**"]\n[roles.b]\nwrites = ["b/**"]\n');
  const mine = loadConfig(policy, undefined, { root: boxed("narrow-lock-a-") });
  const other = loadConfig(policy, undefined, { root: boxed("narrow-lock-b-") });
  setStateDir(boxed("narrow-lock-sa-"));
  const a = policyLockBase(mine);
  setStateDir(boxed("narrow-lock-sb-"));
  const b = policyLockBase(other);
  delete process.env.SEISIN_STATE_DIR;
  assert.equal(a, b);
  assert.equal(a, join(dir, ".seisin", "policy"));
  writeFileSync(`${a}.lock`, `${process.pid} holder\n`);
  assert.throws(() => editPolicy(other, (t) => ({ toml: t + "\n", changed: true }), { waitMs: 50 }), /lock|in progress|busy/i);
  rmSync(`${a}.lock`);
  assert.equal(readFileSync(policy, "utf8").endsWith("\n\n"), false, "nothing written while another edit held it");
});

/* ── the MCP server ── */

test("seisin mcp --policy serves that policy, from wherever it was started", () => {
  const dir = boxed("narrow-mcp-");
  const call = JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "seisin_explain",
    arguments: { role: "planner", action: "write", target: "src/a" } } }) + "\n";
  const r = spawnSync(process.execPath, [CLI, "mcp", "--policy", join(inst, "seisin.toml")], { cwd: dir, input: call, encoding: "utf8" });
  const answer = JSON.parse(r.stdout.trim().split("\n")[0]);
  assert.equal(answer.result.isError, undefined, r.stdout);
  assert.equal(answer.result.structuredContent.allowed, false);
});

test("--only does not start in a repo inside scratch, where it could not hold", () => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "seisin-only-scratch-")));
  writeFileSync(join(dir, "seisin.toml"), '[roles.dev]\nwrites = ["**"]\n');
  const r = spawnSync(process.execPath, [CLI, "run", "dev", "--only", "src/**", "--", "/usr/bin/true"],
    { cwd: dir, encoding: "utf8", input: "", env: (({ SEISIN_STATE_DIR, SEISIN_SPOOL, ...e }) => e)(process.env) });
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /--only cannot hold here/);
  assert.match(r.stderr, /The run did not start/);
});

test("--only gets past that check once the runtime leaves the repo out of scratch", () => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "seisin-only-scratch-")));
  writeFileSync(join(dir, "seisin.toml"), '[runtime]\nwrites = []\n\n[roles.dev]\nwrites = ["**"]\n');
  const r = spawnSync(process.execPath, [CLI, "run", "dev", "--only", "src/**", "--", "/usr/bin/true"],
    { cwd: dir, encoding: "utf8", input: "", env: (({ SEISIN_STATE_DIR, SEISIN_SPOOL, ...e }) => e)(process.env) });
  assert.doesNotMatch(r.stderr, /--only cannot hold here/);
});

test("a write named inside the repo that a symlink takes outside it stops the run", async () => {
  const { refuseEscapingWrites } = await import("../src/commands/run.js");
  const { mkdtempSync, mkdirSync, symlinkSync, writeFileSync: w } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const repo = mkdtempSync(join(tmpdir(), "seisin-esc-"));
  const outside = mkdtempSync(join(tmpdir(), "seisin-out-"));
  mkdirSync(join(repo, "src"));
  // What a role that writes the repo can leave for the next run.
  symlinkSync(outside, join(repo, "docs"));
  const cfg = (writes) => ({ root: repo, roles: { r: { name: "r", writes } } });
  assert.throws(() => refuseEscapingWrites(cfg(["docs/**"]), "r"), /outside the repository/);
  assert.throws(() => refuseEscapingWrites(cfg(["docs/a.md"]), "r"), /outside the repository/);
  // Inside, `**`, and an entry that climbs on purpose: left alone.
  for (const writes of [["src/**"], ["**"], ["../shared/**"], ["new/not-there/**"]])
    assert.doesNotThrow(() => refuseEscapingWrites(cfg(writes), "r"), writes.join());
  // A folder left out of trust-handoff protection that is a link.
  symlinkSync(outside, join(repo, "vendor"));
  const exempt = { root: repo, roles: { r: { name: "r", writes: ["**"], handoffExempt: ["vendor"] } } };
  assert.throws(() => refuseEscapingWrites(exempt, "r"), /handoff_exempt .* a symlink/);
  mkdirSync(join(repo, "lib"));
  assert.doesNotThrow(() => refuseEscapingWrites({ root: repo, roles: { r: { name: "r", writes: ["**"], handoffExempt: ["lib"] } } }, "r"));
  w(join(repo, "seisin.toml"), "");
});

test("--only takes a role's private folder away too, unless it covers it", async () => {
  const { effectiveConfig } = await import("../src/narrow.js");
  const { explain } = await import("../src/owners.js");
  const { mkdtempSync, mkdirSync: md, writeFileSync: w } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const repo = mkdtempSync(join(tmpdir(), "seisin-priv-"));
  // On Linux a never_writes entry holds only over a folder that exists
  // (enforcedNeverWrites): a private folder that is there is the case.
  md(join(repo, "notes"));
  w(join(repo, "seisin.toml"), '[roles.r]\nwrites = ["src/**"]\nprivate = ["notes"]\n');
  const base = loadConfig(join(repo, "seisin.toml"), undefined, { root: repo });
  const run = effectiveConfig(base, "r", { only: ["src/api/**"], deny: [] }).config;
  assert.equal(explain(run, "r", "write", "notes/a.md").allowed, false, "notes/ is not this run's to write");
  assert.equal(explain(run, "r", "write", "src/api/x.ts").allowed, true);
  const kept = effectiveConfig(base, "r", { only: ["src/api/**", "notes/**"], deny: [] }).config;
  assert.equal(explain(kept, "r", "write", "notes/a.md").allowed, true, "named by --only, it stays");
});
