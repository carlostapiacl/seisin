/**
 * `tartaros`: the Seatbelt / Landlock sandbox, driven by its own CLI.
 *
 * tartaros reads seisin's settings file itself (`--settings`, the schema of
 * sandbox-runtime) and holds itself to the contract in docs/sandboxes.md:
 * every field enforced, or it refuses to start. So seisin does not translate
 * anything and does not keep its own list of what tartaros can do — a list
 * like that is out of date the day tartaros learns something. It asks:
 *
 *   tartaros explain --settings <file>
 *
 * reads the same file through the same preflight as `run` and exits non-zero,
 * with the reason, on a field it cannot guarantee (1 since 0.1.0-alpha.36, 78
 * before). seisin takes any exit but 0 as that no, so the code is not read;
 * `run` itself exits 125 on a policy it refuses. That answer is what `unmet` returns,
 * so a role tartaros cannot hold is passed over before it starts (or `seisin
 * check` says so), and the canary still checks every run that it can.
 */
import { existsSync, readFileSync, realpathSync, statSync, mkdirSync, writeFileSync, renameSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import { createHash } from "node:crypto";
import { join, dirname, delimiter } from "node:path";
import { fileURLToPath } from "node:url";
import { assessCheck, assessCheckAsync } from "./command.js";

const HERE = dirname(fileURLToPath(import.meta.url));
export const TARTAROS_PACKAGE = "@carlostapiacl/tartaros";

/**
 * The tartaros seisin depends on first, one on PATH second, and nothing third:
 * the order srt is found in (resolveSrt in sandboxes/srt.js), for the same reason. A tartaros built
 * once and left on PATH goes on answering after the pinned one has its fixes.
 *
 * The pinned one is a dependency: a main package whose binaryPath() finds the
 * binary of this platform's package (an optional dependency of its own) whether
 * npm nested it under the main package (a global install, measured) or hoisted
 * it. A platform without a binary, or `--omit=optional`, falls through to PATH.
 */
export function resolveTartaros({ from = HERE, path = process.env.PATH, minimum = PINNED } = {}) {
  const pinned = dependencyTartaros(from);
  if (pinned) return pinned;
  for (const dir of (path ?? "").split(delimiter)) {
    if (!dir) continue;
    const candidate = join(dir, "tartaros");
    // One on PATH only if it is at least the version seisin depends on: one
    // built long ago and left there answers `explain` for the fields it knows,
    // and the fixes it lacks are not fields it could refuse.
    if (existsSync(candidate) && atLeast(versionOf(candidate), minimum)) return candidate;
  }
  return null;
}

/** The tartaros version seisin's package.json depends on, or null. */
export const PINNED = (() => {
  try {
    const pkg = JSON.parse(readFileSync(join(HERE, "..", "..", "package.json"), "utf8"));
    return pkg.dependencies?.[TARTAROS_PACKAGE] ?? null;
  } catch { return null; }
})();

/** `tartaros 0.1.0-alpha.37 (macos/seatbelt)` → [0, 1, 0, 37]; a release without `-alpha` sorts after every alpha. */
export function parseVersion(text) {
  const m = /(\d+)\.(\d+)\.(\d+)(?:-alpha\.(\d+))?/.exec(String(text ?? ""));
  return m ? [Number(m[1]), Number(m[2]), Number(m[3]), m[4] === undefined ? Infinity : Number(m[4])] : null;
}

export function atLeast(version, minimum) {
  const want = parseVersion(minimum);
  if (!want) return true;
  const have = parseVersion(version);
  if (!have) return false;
  for (let i = 0; i < 4; i++) if (have[i] !== want[i]) return have[i] > want[i];
  return true;
}

const versions = new Map();
function versionOf(bin) {
  if (!versions.has(bin)) {
    const r = spawnSync(bin, ["--version"], { encoding: "utf8", timeout: 5000 });
    versions.set(bin, r.status === 0 ? `${r.stdout ?? ""}`.trim() : null);
  }
  return versions.get(bin);
}

/** The binary of the tartaros package that resolves from `from`, or null. */
export function dependencyTartaros(from = HERE) {
  try {
    const bin = createRequire(join(from, "noop.js"))(TARTAROS_PACKAGE).binaryPath();
    return bin && existsSync(bin) ? bin : null;
  } catch {
    return null;
  }
}

/** The command line for one run: the settings as they are, the role as a label. */
/** Whether this tartaros takes `--egress-log` (0.1.0-alpha.18): asked once per binary, and kept on disk with `cache`. */
const egressLog = new Map();
export function supportsEgressLog(bin, { cache = null } = {}) {
  if (!egressLog.has(bin)) {
    const key = cache && binaryKey(bin, "help:--egress-log");
    const kept = key && readKept(cache, key);
    if (kept && typeof kept.yes === "boolean") egressLog.set(bin, kept.yes);
    else {
      const r = spawnSync(bin, ["--help"], { encoding: "utf8", timeout: 5000 });
      const yes = `${r.stdout ?? ""}${r.stderr ?? ""}`.includes("--egress-log");
      egressLog.set(bin, yes);
      if (key && r.status === 0) writeKept(cache, key, { yes });
    }
  }
  return egressLog.get(bin);
}

/**
 * What tartaros said of a settings file, kept: by the binary (its real path,
 * inode, size and mtime, so a new build is asked again even with the same
 * version string) and the text of the settings, with `normalize` (the run's own
 * directory, a different name in every run) written as one placeholder.
 *
 * Only a yes is kept. A refusal is asked again every time, so a policy that
 * could not be held a minute ago is not refused for it now; and a yes that would
 * be a no today fails closed anyway: `tartaros run` reads the same file through
 * the same preflight and refuses it (exit 125). The canary is never kept: it is
 * the proof that the boundary holds in this run, now (canary.js).
 */
const EXPLAIN_FORMAT = 1;
const explained = new Map();

function binaryKey(bin, what) {
  try {
    const real = realpathSync(bin);
    const st = statSync(real);
    return createHash("sha256").update(`${EXPLAIN_FORMAT}\u0000${real}\u0000${st.ino}:${st.size}:${st.mtimeMs}\u0000${what}`).digest("hex");
  } catch { return null; }
}

function explainKey(bin, file, normalize = []) {
  let text;
  try { text = readFileSync(file, "utf8"); } catch { return null; }
  for (const n of normalize) if (n) text = text.split(n).join("\u0000RUN\u0000");
  return binaryKey(bin, `explain\u0000${process.platform}\u0000${text}`);
}

function readKept(dir, key) {
  try {
    const kept = JSON.parse(readFileSync(join(dir, `${key}.json`), "utf8"));
    return kept?.format === EXPLAIN_FORMAT ? kept : null;
  } catch { return null; }
}

function writeKept(dir, key, value) {
  try {
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    const tmp = join(dir, `.${key}.${process.pid}.tmp`);
    writeFileSync(tmp, JSON.stringify({ format: EXPLAIN_FORMAT, ...value }), { mode: 0o600 });
    renameSync(tmp, join(dir, `${key}.json`));
  } catch {}
}

/**
 * Ask tartaros about several files at once, at most `limit` at a time, so the
 * answers are at hand when tartarosAssess asks for them. For `seisin check`:
 * one `explain` per role, in turn, was most of what it took.
 */
export async function explainAll(jobs, { limit = 4 } = {}) {
  const todo = jobs.map(({ bin, file }) => ({ bin, file, key: explainKey(bin, file) })).filter((j) => j.key && !explained.has(j.key));
  const seen = new Set();
  const queue = todo.filter((j) => !seen.has(j.key) && seen.add(j.key));
  const keys = queue.map((j) => j.key);
  const worker = async () => {
    for (let j; (j = queue.shift());)
      explained.set(j.key, await assessCheckAsync([j.bin, "explain", "--settings", "{policy}"], j.file, "tartaros"));
  };
  await Promise.all(Array.from({ length: Math.min(limit, queue.length) }, worker));
  // Let go once read: a process that lives on (the console, the MCP) never answers from them later.
  return () => { for (const k of keys) explained.delete(k); };
}

export function tartarosArgv(bin, file, inner, { role = null, machRegister = [], log = null, cache = null } = {}) {
  // A browser role gets tartaros's browser grants — the shared memory, IOKit
  // classes and sysctls a headless Chromium dies without (f7edae1) — and a
  // run-private TMPDIR, the only place it may open a unix socket (bcb0c69):
  // where @playwright/mcp publishes its browser.
  const browser = machRegister.length ? ["--browser", "--private-tmp"] : [];
  // --inherit-env: the environment seisin hands tartaros is already the one
  // the role gets — built from the role's own list (env.js), with the hook's
  // socket, the role's name and its env-mode keys. tartaros's own scrub
  // (7f9925f) would drop those, and the hook would go silent.
  // --egress-log: tartaros's record of its egress broker's decisions, read back
  // into seisin's log at the end of the run (commands/run.js, brokerDenials).
  // Not --log, which also starts the effect collectors (more than a second a
  // run, measured). A tartaros older than the flag gets nothing: an unknown
  // option would refuse the run.
  const record = log && supportsEgressLog(bin, { cache }) ? ["--egress-log", log] : [];
  return [bin, "run", ...(role ? ["--role", role] : []), "--inherit-env", ...browser, ...record, "--settings", file, "--", ...inner];
}

/** What tartaros says of this file: what it cannot hold, and its warnings. Only asked of a binary that was found. */
export function tartarosAssess(bin, file, { platform = process.platform, cache = null, normalize = [] } = {}) {
  if (platform !== "darwin" && platform !== "linux") return { unmet: [`tartaros runs on macOS and Linux, not ${platform}`], warnings: [] };
  const key = platform === process.platform ? explainKey(bin, file, normalize) : null;
  // An answer explainAll fetched for this caller, until it lets them go.
  if (key && explained.has(key)) return explained.get(key);
  const kept = key && cache ? readKept(cache, key) : null;
  if (kept && Array.isArray(kept.warnings)) return { unmet: [], warnings: kept.warnings };
  const got = assessCheck([bin, "explain", "--settings", "{policy}"], file, "tartaros");
  if (key && cache && got.unmet.length === 0) writeKept(cache, key, { warnings: got.warnings });
  return got;
}

export const tartarosUnmet = (bin, file, ctx) => tartarosAssess(bin, file, ctx).unmet;

/**
 * `browsers`: tartaros takes the Mach names to register in its settings, as
 * network.allowMachRegister with sandbox-runtime's trailing `*` for a prefix
 * (tartaros 99b0117). Only when there is one: an unchanged role is handed the
 * same file as before, and srt, whose schema is strict, never sees the field.
 *
 * tartaros's own fields go in its own top-level `tartaros` object (0.1.0-alpha.36):
 * `trustHandoff.exempt` (its --handoff-exempt), `trustHandoff.scratch` (its
 * --handoff-scratch: writable roots thrown away after the run) and
 * `requestRules` (its --allow-request: the only requests an allowed host gets).
 * Inside `filesystem` and `network`, where they were first put, they still work
 * with a deprecation notice, and sandbox-runtime drops them there without a
 * word. A tartaros older than alpha.36 refuses the object in `explain`, so the
 * role is not handed to it: fails closed, with its reason.
 */
export function tartarosSettings(settings, { machRegister = [], handoffExempt = [], handoffScratch = [], requests = [] } = {}) {
  if (!machRegister.length && !handoffExempt.length && !handoffScratch.length && !requests.length) return settings;
  let out = settings;
  if (machRegister.length) out = { ...out, network: { ...out.network, allowMachRegister: machRegister.map((p) => `${p}*`) } };
  const trustHandoff = {
    ...(handoffExempt.length ? { exempt: handoffExempt } : {}),
    ...(handoffScratch.length ? { scratch: handoffScratch } : {}),
  };
  const own = {
    ...(Object.keys(trustHandoff).length ? { trustHandoff } : {}),
    ...(requests.length ? { requestRules: requests } : {}),
  };
  if (Object.keys(own).length) out = { ...out, tartaros: own };
  return out;
}

export const tartaros = {
  name: "tartaros",
  locate: (options) => resolveTartaros(options),
  missing: () => `tartaros not found: neither ${TARTAROS_PACKAGE}, which installs with seisin (it has no binary for ${process.platform}-${process.arch}), nor tartaros ${PINNED ?? ""} or later on PATH.`,
  // Its trust-handoff set holds the editors' folders (`.vscode`, `.idea`) at any
  // depth, whatever the settings say: a role given them cannot edit them here.
  keepsControlFiles: ["ide"],
  asksFile: true,
  // Masked credentials: tartaros says whether it masks them, through explain
  // (0.1.0-alpha.16 and later do; earlier ones refuse the field).
  masks: () => null,
  adapt: tartarosSettings,
  machRegister: true,
  // Takes tartaros.trustHandoff.exempt: a folder left out of its trust-handoff protection.
  handoffExempt: true,
  // Takes tartaros.trustHandoff.scratch: a writable root left out whole.
  handoffScratch: true,
  // Takes tartaros.requestRules: methods and paths per host.
  requestRules: true,
  assess: (_settings, { bin, file, platform, cache, normalize } = {}) => tartarosAssess(bin, file, { platform, cache, normalize }),
  unmet: (_settings, { bin, file, platform, cache, normalize } = {}) => tartarosUnmet(bin, file, { platform, cache, normalize }),
  wrap: (bin, file, _settings, inner, ctx) => tartarosArgv(bin, file, inner, ctx),
  // Every deny in its Seatbelt profile carries sandbox-runtime's tag
  // (`CMD64_<command>_END_<suffix>_SBX`), so violations.js attributes them
  // exactly as it does srt's. Measured 2026-10-13 with tartaros ad85515.
  tagsDenials: true,
};
