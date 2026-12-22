/** `seisin check` — print the map and every way it does not hold. Runs nothing, unless `--verify`. */
import { spawn, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { inspect } from "../inspect.js";
import { renderReport, out, C } from "../render.js";
import { readFileSync } from "node:fs";
import { dirname } from "node:path";
import { stateDir } from "../state.js";

const say = out;
import { measureSystemLog } from "../violations.js";
import { join } from "node:path";
import { settingsFor, runTmpFor } from "../srt-settings.js";
import { weigh, explainAhead, DEFAULT_PROVIDERS } from "../sandboxes/index.js";
import { runsRoot, TMP_NAME } from "../rundir.js";
import { channelName } from "../spool.js";

/**
 * What this seisin can be asked to do, for a launcher deciding which flags to
 * pass: one list, instead of a version compared against minimums or a search
 * through `--help`. A name is added when the feature ships and never removed
 * while it works.
 */
export const CAPABILITIES = [
  "policy-flag", "state-dir", "run-id", "expect-denied", "expect-denied-tcp", "agent-flag", "handoff", "handoff-false",
  "browsers", "local-ports", "key-mode-inject", "check-json", "ui-runs", "narrow", "vars",
];

export async function check(config, argv = []) {
  if (argv.includes("--parallel") && !argv.includes("--verify"))
    throw new Error("--parallel is experimental and requires --verify");
  const json = argv.includes("--json");
  const role = argv.find((a) => !a.startsWith("-")) ?? null;
  const report = inspect(config, role, config.path);
  if (!json) out(renderReport(report, { verbose: argv.includes("--verbose") }));
  if (config.sandbox?.provider || json) {
    const release = await explainAheadOf(config, role);
    try { report.sandboxes = sandboxes(config, role, { quiet: json }); } finally { release(); }
  }
  // What a flag asked for runs in --json too, quietly, and lands in the JSON:
  // skipping it answered "ok" about a check that never ran.
  if (argv.includes("--verify")) report.verify = await verify(config, role, argv.includes("--parallel"), { quiet: json });
  if (argv.includes("--system-log")) report.systemLog = await systemLog({ quiet: json });
  if (json) out(JSON.stringify(asJson(config, report), null, 2) + "\n");
  return report;
}

/**
 * `--system-log`: is the log a run reads denials from dropping messages now?
 *
 * A flooded unified log loses lines before they are filtered, and a kernel
 * denial lost there files nothing: the run says so afterwards, and this says
 * it before, with who is writing the most — the only lead to a fix. A flag,
 * because it takes seconds and `check` otherwise answers at once.
 */
async function systemLog({ quiet = false } = {}) {
  const out = quiet ? () => {} : say;
  const m = await measureSystemLog({ seconds: SYSTEM_LOG_SECONDS });
  if (!m.available) {
    out(`\n${C.dim}system log: not measured — ${m.reason}${C.off}\n`);
    return m;
  }
  const top = m.top.map((t) => `${t.who} ${t.perSecond}/s`).join(", ");
  out(m.dropped
    ? `\n${C.yellow}⚠ system log: ${m.dropped} batch(es) of messages dropped in ${m.seconds} s — kernel denials can go unrecorded now.${C.off}\n` +
      `  ${m.perSecond} messages/s; most from ${top}. Stop or quiet the busiest writer, then measure again.\n`
    : `\n${C.green}✓${C.off} system log: nothing dropped in ${m.seconds} s (${m.perSecond} messages/s; most from ${top})\n`);
  return m;
}

const SYSTEM_LOG_SECONDS = 3;

/**
 * `[sandbox] provider`: which sandbox each role would get, and why the others not.
 *
 * Said before anything starts, because the alternative is finding out at
 * `seisin run` that a role cannot be held by the sandbox the config asked for.
 * The settings are the ones a run would build, down to a channel in the runs
 * root, so a sandbox that cannot re-open this run's directory is caught here
 * too, and the temp directory a run hands the role (srt-settings.js, runTmpFor):
 * without it a role that writes nothing reached tartaros with no writable root,
 * which its `explain` refuses since 0.1.0-alpha.36, so check said "no sandbox
 * can hold it" of a role every run held. Named, not made: check writes nothing. Printed only when `[sandbox] provider` is set: without it every role
 * runs under srt, as it always has, and there is nothing to choose.
 */
/** The settings check weighs for a role, as a run would build them; throws as settingsFor does. */
function checkSettings(config, role, platform) {
  const sock = join(runsRoot(), "check", channelName(platform));
  const tmp = runTmpFor({ config, role, theRun: { tmp: () => join(dirname(runsRoot()), TMP_NAME, "check") } });
  return settingsFor(config, role, sock, false, { tmp });
}

/** Every role's `explain` started at once (four at a time) before sandboxes() reads them in order. */
async function explainAheadOf(config, only, { platform = process.platform } = {}) {
  const items = [];
  for (const r of Object.values(config.roles)) {
    if (only && r.name !== only) continue;
    try { items.push({ settings: checkSettings(config, r.name, platform), role: r.name }); } catch {}
  }
  try { return await explainAhead(config, items, { platform }); } catch { return () => {}; }
}

export function sandboxes(config, only = null, { platform = process.platform, quiet = false } = {}) {
  const out = quiet ? () => {} : say;
  const rows = [];
  out(`\n${C.b}sandboxes${C.off} (${(config.sandbox?.provider ?? DEFAULT_PROVIDERS).join(" → ")})\n`);
  for (const r of Object.values(config.roles)) {
    if (only && r.name !== only) continue;
    let settings;
    try { settings = checkSettings(config, r.name, platform); } catch (e) { rows.push({ role: r.name, chosen: null, error: e.message }); continue; }
    const { chosen, options } = weigh(config, settings, { platform, role: r.name });
    rows.push({ role: r.name, chosen: chosen?.sandbox.name ?? null, bin: chosen?.bin ?? null,
      options: options.map((o) => ({ name: o.sandbox.name, missing: o.missing, unmet: o.unmet, warnings: o.warnings })) });
    out(chosen ? `  ${C.green}✓${C.off} ${r.name}: ${chosen.sandbox.name}\n` : `  ${C.red}✗${C.off} ${r.name}: no sandbox can hold it\n`);
    // Held, but not the way the role may expect: the sandbox's own words.
    for (const w of chosen?.warnings ?? []) out(`      ${C.yellow}⚠ ${chosen.sandbox.name}: ${w}${C.off}\n`);
    // Recorded nowhere otherwise: a run under it would still be held, and say nothing of what it refused.
    if (chosen && !chosen.sandbox.tagsDenials && platform === "darwin")
      out(`      ${C.yellow}⚠ ${chosen.sandbox.name} does not tag its denials, so none of the kernel's denials under it are recorded${C.off}\n`);
    for (const o of options) {
      if (o === chosen) break;
      if (o.missing) out(`      ${o.sandbox.name}: ${o.missing}\n`);
      else for (const u of o.unmet) out(`      ${o.sandbox.name}: ${u}\n`);
    }
  }
  return rows;
}

/** `--version`'s first line from a sandbox binary, or null: what a launcher would otherwise parse itself. Once per binary. */
const versions = new Map();
function versionOf(bin) {
  if (!bin || bin === "(not looked up)") return null;
  if (!versions.has(bin)) {
    const r = spawnSync(bin, ["--version"], { encoding: "utf8", timeout: 5000 });
    versions.set(bin, r.status === 0 ? (r.stdout || "").split("\n")[0].trim() || null : null);
  }
  return versions.get(bin);
}

/** `check --json`: the same answer as the text, for a program. */
function asJson(config, report) {
  const pkg = JSON.parse(readFileSync(join(dirname(fileURLToPath(import.meta.url)), "..", "..", "package.json"), "utf8"));
  return {
    seisin: pkg.version,
    platform: process.platform,
    capabilities: CAPABILITIES,
    policy: config.path,
    root: config.root,
    stateDir: stateDir(config.root),
    roles: (report.sandboxes ?? []).map((s) => ({
      role: s.role, sandbox: s.chosen, bin: s.bin ?? null, version: versionOf(s.bin), error: s.error ?? null,
      unmet: (s.options ?? []).filter((o) => o.name !== s.chosen).map((o) => ({ sandbox: o.name, missing: o.missing, unmet: o.unmet })),
    })),
    warnings: report.warnings.map((w) => ({ kind: w.kind, role: w.role ?? null, headline: w.headline ?? w.message ?? null })),
    ...(report.verify ? { verify: report.verify.map((v) => ({ role: v.role, ok: v.ok, status: v.status ?? null })) } : {}),
    ...(report.systemLog ? { systemLog: { available: report.systemLog.available, dropped: report.systemLog.dropped ?? 0, reason: report.systemLog.reason ?? null } } : {}),
    ok: checkStatus(report) === 0,
  };
}

/**
 * The exit status: 1 when a role cannot be enforced as written, or when what a
 * flag asked for failed. `--system-log` is asked for like `--verify` and fails
 * the same way — a log dropping messages now is a run that would lose denials
 * now, and a CI step has only the status to go on.
 */
export function checkStatus(report) {
  return report.warnings.some((w) => w.kind === "cannot-be-enforced") || report.verify?.some((v) => !v.ok) ||
    report.sandboxes?.some((s) => !s.chosen) ||
    report.systemLog?.dropped > 0 ? 1 : 0;
}

/**
 * `--verify`: each role's `verify` command, run inside that role's sandbox.
 *
 * Through `seisin run` itself and not a copy of its setup, so what passes here
 * is what the agent will get: the same settings, environment and PATH. With
 * `--agent none`, because the question is the toolchain, not the agent's home.
 * In the repo root, where a test command expects to start.
 *
 * The one thing `check` executes, which is why it is a flag: without it
 * `check` still runs nothing.
 */
async function verify(config, only, parallel = false, { quiet = false } = {}) {
  const out = quiet ? () => {} : say;
  const cli = fileURLToPath(new URL("../cli.js", import.meta.url));
  const roles = Object.values(config.roles).filter((r) => (only ? r.name === only : true) && r.verify);
  const results = [];
  if (!roles.length) out(`\n${C.yellow}verify: no role ${only ? `"${only}" ` : ""}declares a verify command${C.off}\n`);
  // The policy check read, passed on by name: one given with --policy (a JSON
  // file outside the repo) is not where the child would look for seisin.toml.
  // The state directory already travels as SEISIN_STATE_DIR.
  const policy = config.path ? ["--policy", config.path] : [];
  const run = async (r) => {
    const argv = [cli, "run", ...policy, r.name, "--agent", "none", "--", ...r.verify];
    const res = parallel
      ? await runParallel(process.execPath, argv, config.root)
      : spawnSync(process.execPath, argv, {
        cwd: config.root, encoding: "utf8", timeout: 300_000, env: process.env,
      });
    const ok = res.status === 0;
    const result = { role: r.name, ok, status: res.status };
    const output = `${res.stderr ?? ""}${res.stdout ?? ""}`.trim().split("\n");
    const tail = output.slice(-20).join("\n    ");
    const denied = output.filter((line) => /denied|Operation not permitted|Permission denied|not readable/i.test(line));
    const suggestion = denied.some((line) => (r.reads ?? []).some((p) => line.includes(p)))
      ? "The command reached a declared reads path; check that the entry names the needed subtree and exists."
      : `If the missing path is data, add the narrow path to reads; if it is an interpreter, runtime or library, add its stack to toolchain${r.toolchain?.length ? ` (currently ${r.toolchain.join(", ")})` : ""}.`;
    out(`\n${ok ? C.green + "✓" : C.red + "✗"} verify ${r.name}${C.off}: ${r.verify.join(" ")}` +
      (ok ? "\n" : ` — exit ${res.status ?? res.signal}\n    ${tail}\n` +
        `  This role cannot run its own checks inside its sandbox. ${suggestion}\n`));
    return result;
  };
  if (parallel) {
    out(`\n${C.yellow}experimental: verify commands are running concurrently; shared builds, caches, ports, or generated files may race. Use plain --verify for serial checks.${C.off}\n`);
    results.push(...await Promise.all(roles.map(run)));
  } else {
    for (const r of roles) results.push(await run(r));
  }
  return results;
}

function runParallel(command, args, cwd) {
  return new Promise((resolve) => {
    const child = spawn(command, args, { cwd, env: process.env });
    let stdout = "", stderr = "", timedOut = false, forceTimer;
    const timer = setTimeout(() => {
      timedOut = true;
      child.kill("SIGTERM");
      forceTimer = setTimeout(() => child.kill("SIGKILL"), 2_000);
    }, 300_000);
    child.stdout.setEncoding("utf8").on("data", (s) => { stdout += s; });
    child.stderr.setEncoding("utf8").on("data", (s) => { stderr += s; });
    child.on("error", (error) => {
      clearTimeout(timer); clearTimeout(forceTimer);
      resolve({ status: null, signal: null, stdout, stderr: `${stderr}${error.message}\n` });
    });
    child.on("close", (status, signal) => {
      clearTimeout(timer); clearTimeout(forceTimer);
      resolve({ status: timedOut ? null : status, signal: timedOut ? "SIGTERM (timeout)" : signal, stdout, stderr });
    });
  });
}
