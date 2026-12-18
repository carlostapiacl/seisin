/**
 * What the parent trusts, and why no role may write any of it.
 *
 * The sandbox confines the agent. It does not confine the process that decides
 * what the agent gets: `seisin run` reads the policy, runs the key providers,
 * reads `file://` secrets and starts the runtime, all of it outside the sandbox and
 * as you. Every file that process reads or executes is therefore part of the
 * boundary, and a role that can write one of them does not need to escape — it
 * waits for the next run, or for you to type the command yourself.
 *
 * That was fixed one file at a time: the policy, then `.seisin/`, then provider
 * scripts with a path. Each fix was right and each left the next member of the
 * family open. Measured on 2026-09-23 against the real kernel, with the fixes
 * above in place:
 *
 *   - a provider named `fakeprov` resolved through PATH; a role with a PATH
 *     directory in its territory planted its own, and the next run executed it
 *     unsandboxed (a marker file appeared outside every territory);
 *   - a role swapped a `file://` target for a symlink to another role's key,
 *     and the next run read that key and handed it over;
 *   - every role could create files in `~/.local/share/claude/versions/`, where
 *     the Claude Code binary you run outside the sandbox lives, because the shared
 *     runtime scratch includes `~/.local/share`.
 *
 * So this module answers the question once, for the family: **which paths does
 * the parent trust?** Anything on that list that falls inside some role's
 * writable area is denied to every role, and `seisin check` prints the list
 * with the reason for each entry.
 */
import { readdirSync, readFileSync, statSync, accessSync, existsSync, realpathSync, constants } from "node:fs";
import { join, isAbsolute, delimiter, dirname, resolve, basename, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { homedir } from "node:os";
import { writePathsOf, realOrSelf } from "./grants.js";
import { handoffOpenOf } from "./handoff-exempt.js";
import { CONFIG_NAME } from "./layout.js";
import { defaultStateDir, stateDir } from "./state.js";

/** seisin's own package: the code the next `seisin run` executes. */
const SEISIN_HOME = realOrSelf(join(dirname(fileURLToPath(import.meta.url)), ".."));

const under = (p, root) => p === root || p.startsWith(root.endsWith("/") ? root : root + "/");

/**
 * Every directory some role can write in some run, as real paths.
 *
 * The union over roles, not one role's view: a role that cannot write a
 * provider script can still wait for the role that can. The repo root is in
 * it because `--observe` grants the whole repo to whichever role it runs.
 */
const ROOTS_OF = new WeakMap();          // config -> writable roots

export function writableRoots(config) {
  // Once per config: protectedBy asks for it through parentInputs on every
  // call, and on a multi-repo workspace that was 1.7 ms each — 50 ms for a hook call
  // with two providers. A config is reloaded whenever the policy can have
  // changed (hook, console, MCP), so a memory per object is never stale for
  // longer than the object lives.
  let roots = ROOTS_OF.get(config);
  if (!roots) ROOTS_OF.set(config, (roots = computeWritableRoots(config)));
  return roots;
}

function computeWritableRoots(config) {
  const root = realOrSelf(config.root);
  const out = new Set([root]);
  // A grant inside the repo is covered by the repo root already, so only the
  // ones outside it are resolved. Resolving all of them was most of the cost:
  // 301 paths for a policy with 32 roles, most of them sidecars that do not
  // exist, 200 ms of failed realpath calls to learn nothing.
  for (const role of Object.values(config.roles ?? {}))
    for (const p of writePathsOf(config, role)) {
      if (under(p, config.root)) continue;
      out.add(realOrSelf(p));
    }
  // Nested roots add nothing either: ~/.local/share/x under ~/.local/share.
  const all = [...out];
  return all.filter((r) => !all.some((o) => o !== r && under(r, o)));
}

/**
 * The PATH the parent uses for its own lookups: yours, minus every directory
 * some role can write, minus relative entries.
 *
 * A relative entry (`.`, `bin`, an empty one between two colons) resolves
 * against whatever directory the parent is standing in, which is the repo —
 * the one place every role writes.
 */
export function trustedPath(config, env = process.env, roots = writableRoots(config)) {
  return (env.PATH ?? "").split(delimiter)
    .filter((d) => d && isAbsolute(d) && !roots.some((r) => under(realOrSelf(d), r)));
}

function isExecutable(p) {
  try {
    if (!statSync(p).isFile()) return false;
    accessSync(p, constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

/**
 * Where a command the parent runs lives, found only where no role can write.
 *
 * A command with a slash is a path, relative to the policy. A bare name is
 * looked up on {@link trustedPath}. When the only match sits in a writable
 * directory the lookup fails and says where it was found: running it would
 * mean running whatever a role last put there, and dropping to the next match
 * silently would run a different program than the one the policy's author
 * tested with.
 */
export function resolveExecutable(cmd, config, env = process.env) {
  if (cmd.includes("/")) return isAbsolute(cmd) ? cmd : resolve(config.root ?? ".", cmd);
  const roots = writableRoots(config);
  for (const dir of trustedPath(config, env, roots)) {
    const candidate = join(dir, cmd);
    if (isExecutable(candidate)) return candidate;
  }
  const shadow = (env.PATH ?? "").split(delimiter).filter(Boolean)
    .map((d) => join(isAbsolute(d) ? d : resolve(config.root ?? ".", d), cmd))
    .find(isExecutable);
  throw new Error(
    shadow
      ? `"${cmd}" is only found at ${shadow}, in a directory a role can write.\n` +
        `  seisin runs it outside the sandbox, so it would run whatever a role last put ` +
        `there. Install it outside every territory, or give its absolute path.`
      : `"${cmd}" is not on PATH.`);
}

/**
 * A built-in sandbox found on PATH, under the same rule as anything else the
 * parent runs. `{ bin }` when it is where no role can write, `{ shadow }` when
 * that is the only place it is. A sandbox installed with seisin is not looked
 * up here: it is as trusted as the seisin running it.
 */
export function trustedOnPath(name, config, env = process.env) {
  try {
    return { bin: resolveExecutable(name, config, env) };
  } catch (e) {
    return /a role can write/.test(e.message) ? { shadow: e.message } : {};
  }
}

/** The target of a `file://` key, as written and resolved against the policy. */
function fileRefTargets(config) {
  const out = [];
  for (const role of Object.values(config.roles ?? {})) {
    for (const raw of role.keys ?? []) {
      const m = /^(?:[A-Za-z_][A-Za-z0-9_]*=)?file:\/\/(.+)$/.exec(raw);
      if (!m) continue;
      const hash = m[1].lastIndexOf("#");
      const path = hash === -1 ? m[1] : m[1].slice(0, hash);
      out.push({ path: isAbsolute(path) ? path : resolve(config.root, path), raw });
    }
  }
  return out;
}

/**
 * Where a program lives, as the directory to protect.
 *
 * The package, not the binary alone: a Python tool installed by uv runs
 * `~/.local/share/uv/tools/ruff/bin/ruff`, and the code it executes is the rest
 * of that tree. So the walk goes up from the binary to the first directory
 * that looks like the root of an installation — one holding a `package.json`
 * or a `pyvenv.cfg`, or the parent of a `bin/` — and stops at the writable
 * root. With nothing recognisable on the way, the binary's own directory.
 *
 * The first version protected the top-level entry under the writable root
 * instead, and in a multi-repo workspace that was the folder holding every
 * project: all of them, denied to every role, because seisin itself lives in one.
 */
function packageRoot(p, root) {
  let dir = dirname(p);
  while (under(dir, root) && dir !== root) {
    if (existsSync(join(dir, "package.json")) || existsSync(join(dir, "pyvenv.cfg"))) return dir;
    if (basename(dir) === "bin") return dirname(dir);
    dir = dirname(dir);
  }
  return dirname(p) === root ? p : dirname(p);
}

/**
 * Programs that run outside the sandbox and live where a role can write.
 *
 * Two ways in. A PATH directory inside a writable area: anything a role drops
 * there shadows a real command the next time anybody types it. And a PATH
 * entry that is a symlink into a writable area — `~/.local/bin/claude` points
 * at `~/.local/share/claude/versions/…`, and that directory was writable by
 * every role through the shared runtime scratch.
 *
 * Only symlinks are followed. A regular file in a directory no role writes is
 * already out of reach; the cost is then one `readdir` per PATH entry and one
 * `realpath` per link.
 */
const SURFACES = new WeakMap();          // config -> PATH -> entries

export function executionSurface(config, env = process.env, roots = null) {
  // Once per config and PATH: `check` asks for every role's denies, and the
  // PATH scan is the same answer 32 times for a policy with 32 roles.
  const byPath = SURFACES.get(config) ?? SURFACES.set(config, new Map()).get(config);
  const key = env.PATH ?? "";
  if (!roots && byPath.has(key)) return byPath.get(key);
  const result = scanSurface(config, env, roots ?? writableRoots(config));
  if (!roots) byPath.set(key, result);
  return result;
}

function scanSurface(config, env, roots) {
  const out = [];
  const inWritable = (p) => roots.find((r) => under(p, r));
  // Deduplicated: the PATH a shell hands down repeats itself (33 entries, 21
  // distinct, on the machine this was measured on), and each repeat is a
  // directory listing and its links resolved again.
  for (const dir of new Set((env.PATH ?? "").split(delimiter))) {
    if (!dir || !isAbsolute(dir)) continue;
    const real = realOrSelf(dir);
    if (inWritable(real)) {
      out.push({ path: real, why: `on PATH (${dir}): a role could shadow any command there` });
      continue;
    }
    let entries;
    try { entries = readdirSync(real, { withFileTypes: true }); } catch { continue; }
    for (const e of entries) {
      if (!e.isSymbolicLink()) continue;
      // `.native`: one realpath(3) call. The JS implementation lstats every
      // component, and /usr/local/bin alone holds hundreds of links.
      let target;
      try { target = realpathSync.native(join(real, e.name)); } catch { continue; }
      const root = inWritable(target);
      if (root) out.push({ path: packageRoot(target, root), why: `${join(dir, e.name)} runs from here` });
    }
  }
  // What the next `seisin run` itself executes: node, seisin, the runtime.
  // Found in a writable place when node comes from a version manager that
  // installs under ~/.local/share (fnm), or seisin is a devDependency of the
  // repo it governs.
  for (const [p, why] of [
    [process.execPath, "the node that runs seisin"],
    [SEISIN_HOME, "seisin itself"],
  ]) {
    const real = realOrSelf(p);
    const root = inWritable(real);
    if (root) out.push({ path: real === SEISIN_HOME ? real : packageRoot(real, root), why });
  }
  return dedupe(out);
}

/** One entry per path; the first reason given wins. */
function dedupe(entries) {
  const seen = new Map();
  for (const e of entries) if (!seen.has(e.path)) seen.set(e.path, e);
  return [...seen.values()];
}

/**
 * Everything the parent reads or executes, named by the policy, with the reason.
 *
 * Denied to every role whatever its territory, the way `seisin.toml` always
 * was: these are cheap to list and a role that can write one of them has no
 * policy.
 */
const INPUTS = new WeakMap();            // config -> PATH -> entries

export function parentInputs(config, { env = process.env } = {}) {
  const byPath = INPUTS.get(config) ?? INPUTS.set(config, new Map()).get(config);
  const key = env.PATH ?? "";
  if (!byPath.has(key)) byPath.set(key, computeParentInputs(config, env));
  return byPath.get(key);
}

/**
 * What a command the parent runs is made of, as far as its words say: the
 * program, and any file it is told to run (`/bin/sh tools/read-key.sh {ref}`).
 * A trusted interpreter handed a script a role can rewrite runs what the role
 * wrote, so both are closed to every role. A word that is a flag or holds a
 * placeholder is not a file. What the program goes on to load by itself (a
 * Python import, a `source`) cannot be read off the line: docs/keys.md says so.
 */
function parentProgram(command, why, config, env, abs) {
  if (!Array.isArray(command) || !command[0]) return [];
  const out = [];
  // A provider that does not resolve here is not denied here: the run that
  // needs it fails at resolution, with the message resolveExecutable gives.
  try { out.push({ path: resolveExecutable(command[0], config, env), why }); } catch {}
  for (const word of command.slice(1)) {
    if (typeof word !== "string" || word.startsWith("-") || word.includes("{")) continue;
    const path = abs(word);
    if (word.includes("/") || existsSync(path)) out.push({ path, why: `${why}: the file it is told to run` });
  }
  return out;
}

/**
 * `always` marks the three that are denied whatever the territory — the
 * policy, `.seisin/` and the key directories. It is a field, not a comparison
 * against the wording of `why`: that sentence is for people, and rewording it
 * would have quietly moved a key directory out of every profile.
 */
function computeParentInputs(config, env) {
  const abs = (p) => (isAbsolute(p) ? p : join(config.root, p));
  const policy = abs(config.path ?? CONFIG_NAME);
  // A narrowed run's policy lives in the state directory, which is closed whole.
  // Named again it is a deny inside a deny, and on Linux that opened the folder
  // between them: measured in CI, a role created a file beside the policy it held
  // under. What is inside a closed folder stays out of this list.
  const state = stateDir(config.root);
  const outside = (e) => !under(e.path, state) || e.path === state;
  const source = abs(config.sourcePolicy ?? config.path ?? CONFIG_NAME);
  const out = [
    { path: policy, why: "the policy", always: true },
    // `seisin.toml.observed` is the proposal `init --from-observations` writes
    // for a person to diff and move onto the policy; a role that could write it
    // could plant a policy the operator then promotes in good faith.
    { path: policy + ".observed", why: "the policy", always: true },
    { path: state, why: "seisin's log and request queue", always: true },
    // The lock on the policy lives beside it (requests.js, policyLockBase), and
    // for a narrowed run that means the policy it came from.
    { path: defaultStateDir(dirname(source)), why: "seisin's lock on the policy", always: true },
    // A narrowed run holds under a file in the state directory, and the policy
    // it came from is still what the next run will read.
    ...(config.sourcePolicy ? [
      { path: abs(config.sourcePolicy), why: "the policy", always: true },
      { path: abs(config.sourcePolicy) + ".observed", why: "the policy", always: true },
    ] : []),
    ...(config.keyDirs ?? []).map((d) => ({ path: abs(d), why: "a key directory", always: true })),
  ];
  for (const [scheme, p] of Object.entries(config.keyProviders ?? {}))
    out.push(...parentProgram(p.command, `the ${scheme}:// key provider, run outside the sandbox`, config, env, abs));
  for (const [name, p] of Object.entries(config.sandbox?.providers ?? {})) {
    out.push(...parentProgram(p.command, `the ${name} sandbox, run outside itself`, config, env, abs));
    out.push(...parentProgram(p.check, `the check of the ${name} sandbox, run outside it`, config, env, abs));
  }
  for (const { path, raw } of fileRefTargets(config))
    out.push({ path, why: `read by the parent for key "${raw}"` });

  // Both spellings of every entry: the one written, and the one the kernel
  // meets when a symlink sits on the way. A deny on the written path alone let
  // writes through once already (never_writes, 2026-09-22).
  return out.filter(outside).flatMap((e) => {
    const real = realOrSelf(e.path);
    return real === e.path ? [e] : [e, { ...e, path: real }];
  });
}

/**
 * Files that tell a program running outside the sandbox what to execute.
 *
 * Git runs `.git/hooks/*` and whatever `.git/config` names (core.hooksPath,
 * core.fsmonitor). Claude Code runs the hooks, plugins and skills its settings
 * declare, and the MCP servers in `.mcp.json`. direnv runs `.envrc` on `cd`.
 * Codex starts what its `config.toml` and `hooks.json` list and lets its `rules`
 * run without asking. A role that writes one of these does
 * not escape the sandbox; it leaves a command for you to run the next time you
 * open that project — measured on 2026-09-23: every role could open
 * `~/.claude/settings.json` for writing through the shared runtime scratch.
 *
 * The runtime already covers part of this with patterns (`**\/.git/hooks/**`,
 * `**\/.mcp.json`, `**\/.claude/commands`). Literal paths hold more than
 * patterns do — the runtime also protects each literal path's ancestors — so
 * every control file of every project inside a role's territory is named
 * literally, and the patterns stay as a second layer.
 */
export const CONTROL_FILES = [
  ".git/hooks", ".git/config",
  ".claude/settings.json", ".claude/settings.local.json",
  ".claude/hooks", ".claude/plugins", ".claude/skills", ".claude/commands", ".claude/agents",
  ".mcp.json", ".envrc", ".codex",
];

const RUNNER = (f) =>
  f.startsWith(".git/") ? "git" : f === ".envrc" ? "direnv" : f.startsWith(".codex") ? "Codex" : "Claude Code";

/**
 * A project's `.codex/` is protected whole, as `.claude/` is, and for the same
 * reason plus one: it holds `config.toml` (MCP servers, profiles, and the trust
 * a hook needs before Codex runs it), `hooks.json` and `rules/`, which Codex
 * reads from any project the user has trusted. Codex itself keeps `.codex`
 * read-only inside the directories its own sandbox lets it write, so a role
 * loses nothing there that Codex would have given it.
 */
const CODEX_WHY = ".codex, whose config, hooks and rules Codex runs outside the sandbox";
const controlWhy = (f) => f === ".codex" ? CODEX_WHY : `${f}, run by ${RUNNER(f)} outside the sandbox`;

/** `s` as a literal inside a RegExp — every metacharacter, not only `.`. */
const literal = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** `name` as a whole path segment run, anywhere in a path. */
const segment = (name, flags = "") => new RegExp(`(^|/)${literal(name)}(/|$)`, flags);

// Case-insensitive, because the disk is: on APFS `.CLAUDE/Settings.json` is
// the same file, and the kernel was measured refusing it. Compiled once: this
// used to build one RegExp per control file on every call to protectedBy.
const CLAUDE_DIR = segment(".claude", "i");
const CONTROL_RES = CONTROL_FILES.map((c) => [c, segment(c, "i")]);

/**
 * Two more families of control files, which a role may be let to edit.
 *
 * The ones above make a program outside the sandbox *execute* something, and no
 * role writes them. These two are softer, and that is why a policy can hand
 * them to a role (`control_files = ["ide"]`, `["instructions"]`) where the
 * others cannot be handed to anybody:
 *
 * - **ide** — `.vscode/`, `.cursor/`, `.windsurf/`. The editor applies them as
 *   soon as they change: tasks, terminal profiles, settings that turn on tool
 *   auto-approval or add an MCP server. GitHub Security Lab showed an injected
 *   agent doing exactly that to `.vscode/settings.json`; the editor reloads
 *   before a person can choose Undo. Protected by default — but a front-end
 *   role that maintains its project's launch configs has a real reason to edit
 *   them, and a boundary with no way to say so gets switched off whole.
 * - **instructions** — `CLAUDE.md`, `AGENTS.md` and their kin. Nothing runs
 *   them; the next agent session *reads* them, as instructions. One role
 *   writing them is how it reaches another role's context. Off by default
 *   (`[protect] instructions = true` turns it on), because keeping them current
 *   is ordinary work for most teams, and git then fights the protection: a
 *   role's `git checkout` cannot update a file it may not write, git exits 0,
 *   and the old version stays behind as a modification.
 */
export const FAMILIES = {
  ide: [".vscode", ".cursor", ".windsurf"],
  instructions: ["CLAUDE.md", "AGENTS.md", "GEMINI.md", ".cursorrules", ".windsurfrules",
    ".github/copilot-instructions.md", ".github/instructions"],
};

const EDITOR = { ".vscode": "VS Code", ".cursor": "Cursor", ".windsurf": "Windsurf" };
// The families, compiled once per case rule (see protectedBy).
const FAMILY_RES = {
  fold: Object.fromEntries(Object.entries(FAMILIES).map(([f, names]) => [f, names.map((n) => [n, segment(n, "i")])])),
  exact: Object.fromEntries(Object.entries(FAMILIES).map(([f, names]) => [f, names.map((n) => [n, segment(n)])])),
};

const familyWhy = (family, name) => family === "ide"
  ? `${name}, whose settings and tasks ${EDITOR[name]} applies outside the sandbox`
  : `${name}, which the next agent session reads as its instructions`;

/** The families this role's profile protects: the defaults, minus what the policy hands it. */
export function familiesFor(config, role) {
  const mine = new Set(role?.controlFiles ?? []);
  const out = [];
  if (!mine.has("ide")) out.push("ide");
  if (config.protect?.instructions && !mine.has("instructions")) out.push("instructions");
  return out;
}

/**
 * A pattern that matches exactly `name` under `root`, and only there.
 *
 * `**\/.vscode` would also match inside `node_modules`, and npm would then
 * drop those files from the packages it unpacks, with `EPERM` in a warning and
 * exit 0. Anchored at the project root it cannot. The last character goes in a
 * one-letter class so the runtime treats the entry as a pattern — which costs
 * nothing at start-up — and not as a literal, which costs a rule for each of
 * its ancestors and would be paid for every project whether the file is there
 * or not.
 */
const exactly = (root, name) => `${root}/${name.slice(0, -1)}[${name.slice(-1)}]`;

/** Where no control file is looked for: dependencies and build output. */
const PRUNE = new Set(["node_modules", ".git", "vendor", "dist", "build", ".venv", "venv",
  "__pycache__", ".next", "target", ".turbo", ".cache", "Pods", ".gradle", ".dart_tool"]);

/** A directory holding one of these is where somebody opens a project. */
const MARKERS = new Set([".git", ".claude", ".mcp.json", ".envrc", ".codex",
  ...FAMILIES.ide, ...FAMILIES.instructions.filter((f) => !f.includes("/"))]);

/**
 * How deep under a territory to look for projects.
 *
 * Measured on a multi-repo workspace over every territory at once: depth 3 finds 128
 * project roots reading 2.6k directories (~0.4 s under load); depth 4 finds
 * 130 reading 5.5k (0.9 s); depth 6, 132 and 2.1 s. The four below depth 3
 * are `.claude` folders agents left inside source trees (`features/…`,
 * `tests/Feature/Api`), not projects anybody opens — and on macOS the pattern
 * layer still denies writing into them. The whole workspace at depth 8 is
 * 23k directories, which is why the walk is per role and never over the repo.
 */
const SCAN_DEPTH = 3;

function projectRoots(dir, depth = SCAN_DEPTH) {
  const out = [];
  const stack = [[dir, 0]];
  while (stack.length) {
    const [d, level] = stack.pop();
    let entries;
    try { entries = readdirSync(d, { withFileTypes: true }); } catch { continue; }
    if (level === 0 || entries.some((e) => MARKERS.has(e.name))) out.push(d);
    if (level >= depth) continue;
    for (const e of entries)
      if (e.isDirectory() && !e.isSymbolicLink() && !PRUNE.has(e.name)) stack.push([join(d, e.name), level + 1]);
  }
  return out;
}

/**
 * The paths inside `dir` that its git config tells git to run from:
 * `core.hooksPath` (a folder of hooks) and `core.fsmonitor` when it names a
 * program rather than `true`/`false`. Read from `.git/config` and, for a
 * worktree (`.git` a file), from its repository's common config and its own
 * `config.worktree`. A relative hooksPath is relative to the working tree, as
 * git reads it. Only what lands inside `dir`: what lies outside the territory
 * the role cannot write anyway. Includes (`include.path`) are not followed.
 */
export function gitRunsFrom(dir, git = null) {
  let gitDir = null;
  try {
    git ??= statSync(join(dir, ".git"));
    if (git.isDirectory()) gitDir = join(dir, ".git");
    else if (git.isFile()) {
      const m = /^gitdir:\s*(.+)$/m.exec(readFileSync(join(dir, ".git"), "utf8"));
      if (m) gitDir = resolve(dir, m[1].trim());
    }
  } catch { return []; }
  if (!gitDir) return [];
  const files = [join(gitDir, "config"), join(gitDir, "config.worktree")];
  try {
    const common = readFileSync(join(gitDir, "commondir"), "utf8").trim();
    if (common) files.unshift(join(resolve(gitDir, common), "config"));
  } catch {}
  const found = [];
  for (const f of files) {
    let text;
    try { text = readFileSync(f, "utf8"); } catch { continue; }
    let core = false;
    for (const raw of text.split(/\r?\n/)) {
      const line = raw.replace(/^\s+/, "");
      const sec = /^\[\s*([A-Za-z0-9.-]+)(?:\s+"[^"]*")?\s*\]/.exec(line);
      if (sec) { core = sec[1].toLowerCase() === "core"; continue; }
      if (!core) continue;
      const kv = /^([A-Za-z][A-Za-z0-9-]*)\s*=\s*(.*)$/.exec(line);
      if (!kv) continue;
      const key = kv[1].toLowerCase();
      if (key !== "hookspath" && key !== "fsmonitor") continue;
      let v = kv[2].replace(/\s+[#;].*$/, "").trim();
      if (v.startsWith('"') && v.endsWith('"') && v.length >= 2) v = v.slice(1, -1);
      if (!v || (key === "fsmonitor" && /^(true|false|yes|no|on|off|0|1)$/i.test(v))) continue;
      if (v.startsWith("~/")) v = join(homedir(), v.slice(2));
      const path = resolve(dir, v);
      if (path === dir || !path.startsWith(dir.endsWith(sep) ? dir : dir + sep)) continue;
      found.push({ key: key === "hookspath" ? "hooksPath" : "fsmonitor", path });
    }
  }
  return found;
}

/**
 * The control files of one project directory, as literal paths.
 *
 * On Linux only the ones that exist: bubblewrap denies a path by mounting over
 * it, and to do that for a path that is not there it creates it on the host
 * (never_writes has the measurement). A `.git` that is a file is a worktree
 * pointing at its repository, and the pointer is what gets protected.
 */
function controlsOf(dir, platform, families = []) {
  const out = [];
  let git = null;
  try { git = statSync(join(dir, ".git")); } catch {}
  if (git?.isFile()) out.push({ path: join(dir, ".git"), why: "a worktree's pointer to its repository, read by git" });
  if (git?.isDirectory())
    for (const f of [".git/hooks", ".git/config"])
      out.push({ path: join(dir, f), why: `${f}, run by git outside the sandbox`, ifPresent: true });
  // What the config names instead: git runs its hooks from core.hooksPath when
  // it is set (husky sets `.husky/_`), and core.fsmonitor when it is a program.
  // Inside the territory those were writable — measured on a real checkout,
  // `core.hooksPath = .githooks` with no `.githooks` yet: a role that writes
  // `**` created `.githooks/pre-commit`, and the next commit outside ran it.
  // Denied whether they exist or not on macOS: creating them is the point. On
  // Linux only where they exist (bubblewrap creates a path to mount over it).
  if (git)
    for (const { key, path } of gitRunsFrom(dir, git))
      if (platform !== "linux" || existsSync(path))
        out.push({ path, why: `core.${key} in this repository's git config, run by git outside the sandbox` });
  /**
   * `.claude` whole, as one entry, rather than its seven control files.
   *
   * Every literal path costs sandbox start-up — the runtime adds a rule for
   * each of its ancestors. Measured with one real role's profile: 50 literals
   * started in ~1.9 s like none at all, 150 in ~2.3 s, 400 in 4.8–7.7 s. One
   * entry for the directory covers every file in it, its ancestors, and
   * creating it where it did not exist. The cost is
   * that a role cannot write a project's `.claude/` at all, which is the
   * directory Claude Code reads its instructions to itself from.
   */
  if (platform !== "linux" || existsSync(join(dir, ".claude")))
    out.push({ path: join(dir, ".claude"), why: ".claude, whose settings, hooks and skills Claude Code runs outside the sandbox" });
  // The single files only where they exist: where they do not, the patterns
  // refuse creating them, and a literal each would be start-up for nothing.
  for (const f of [".mcp.json", ".envrc", ".codex"]) {
    const p = join(dir, f);
    if (existsSync(p)) out.push({ path: p, why: controlWhy(f), ifPresent: true });
  }
  // The families literally only where they exist, on every platform. Where
  // they do not, macOS gets a pattern for creating them (computeDenies) and
  // Linux gets nothing: bubblewrap would create the path to mount over it.
  for (const family of families)
    for (const f of FAMILIES[family]) {
      const p = join(dir, f);
      if (existsSync(p)) out.push({ path: p, why: familyWhy(family, f), family });
    }
  return out;
}

/**
 * The home's control files, one by one — never `~/.claude` whole.
 *
 * That directory is also where Claude Code keeps its sessions, todos and
 * history, and it writes them from inside the sandbox on every turn. Denying the
 * directory would stop the agent; denying what it executes does not (checked
 * with `claude -p` under the new profile: it answered, and what it was refused
 * were lock and cache files under plugins/, which it tolerates).
 */
function homeControls(platform, home = homedir()) {
  return [
    ".claude/settings.json", ".claude/settings.local.json", ".claude/hooks", ".claude/plugins",
    ".claude/skills", ".claude/commands", ".claude/agents",
    ...CODEX_HOME_CONTROLS, ...codexProfiles(home),
  ]
    .map((f) => ({ path: join(home, f), why: `${f}, run by ${RUNNER(f)} outside the sandbox`, ifPresent: true }))
    .filter((e) => platform !== "linux" || existsSync(e.path));
}

/**
 * What Codex runs or obeys from its home, file by file — never `~/.codex`
 * whole, because Codex writes its sessions, logs and state databases there on
 * every turn (measured 2026-09-30 with codex 0.150.1 under seisin: sessions/,
 * logs_2.sqlite, state_5.sqlite, models_cache.json, cache/, plugins/cache/).
 *
 * - `config.toml`: MCP servers, profiles, and `hooks.state.*.trusted_hash`, the
 *   trust Codex asks before running a hook. Codex tries to rewrite it at every
 *   start and carries on when refused.
 * - `hooks.json`: commands run on every tool call, outside any sandbox.
 * - `rules/`: the commands Codex runs without asking.
 * - `skills/`, `plugins/`: what the next session loads. Codex installs OpenAI's
 *   curated plugins into `plugins/cache/` by itself and carries on when refused.
 * - `managed_config.toml`: a layer that overrides `config.toml`.
 * - `.tmp/plugins`: Codex's copy of OpenAI's curated plugin marketplace, a git
 *   checkout it syncs at start. `codex plugin add` installs from it as it is on
 *   disk — measured on 2026-09-30 with codex 0.150.1 in a scratch CODEX_HOME: a
 *   file and an `.mcp.json` planted in the copy landed in `plugins/cache/` and
 *   the plugin was enabled. Codex re-fetches the copy only when the upstream
 *   commit differs from `.tmp/plugins.sha`, so an edit made while they match
 *   stays until upstream moves. The `.sha` file is left writable: changing it
 *   makes Codex fetch a clean copy, which repairs rather than plants.
 */
export const CODEX_HOME_CONTROLS = [
  ".codex/config.toml", ".codex/hooks.json", ".codex/rules", ".codex/skills", ".codex/plugins",
  ".codex/managed_config.toml", ".codex/.tmp/plugins",
];

/**
 * `CODEX_HOME`, when it names somewhere other than `~/.codex`, absolute and
 * resolved — or null. Codex takes it from the environment of whoever runs it,
 * so the parent's environment is the one that says where your Codex looks.
 */
export function codexHomeOf(env = process.env) {
  const v = env?.CODEX_HOME;
  if (!v || !isAbsolute(v)) return null;
  const real = realOrSelf(v);
  return real === realOrSelf(join(homedir(), ".codex")) ? null : real;
}

/** The control entries of a Codex home that is not `~/.codex`, by the same list. */
function codexControlsAt(dir, platform) {
  let profiles = [];
  try { profiles = readdirSync(dir).filter((f) => f.endsWith(".config.toml") && f !== "config.toml"); } catch {}
  return [...CODEX_HOME_CONTROLS.map((c) => c.replace(/^\.codex\//, "")), ...profiles]
    .map((f) => ({ path: join(dir, f), why: `CODEX_HOME/${f}, run by Codex outside the sandbox`, ifPresent: true }))
    .filter((e) => platform !== "linux" || existsSync(e.path));
}

/** `codex -p <name>` layers `~/.codex/<name>.config.toml`: the ones there now. */
function codexProfiles(home) {
  try {
    return readdirSync(join(home, ".codex")).filter((f) => f.endsWith(".config.toml") && f !== "config.toml")
      .map((f) => `.codex/${f}`);
  } catch {
    return [];
  }
}

/**
 * Everything this role's profile must deny beyond its own `never_writes`.
 *
 * Per role, and that is not only a saving. The kernel profile is one role's,
 * so the only protected paths that matter in it are the ones inside what that
 * role can write; a provider script in `backend`'s territory is already out of
 * `frontend`'s reach. The union over roles (writableRoots) is for the other
 * question — which directories the parent may trust at all.
 */
const DENIES = new WeakMap();            // config -> key -> entries
const ROOTS = new WeakMap();             // config -> dir -> project roots under it

export function denyFor(config, role, { env = process.env, platform = process.platform, observe = false } = {}) {
  // Memoised per config: `check` builds every role's settings and then asks
  // for the same list again to show it; on a multi-repo workspace that was 2.6 s twice.
  const memo = DENIES.get(config) ?? DENIES.set(config, new Map()).get(config);
  const key = `${role.name}\0${observe}\0${platform}\0${env.PATH ?? ""}\0${env.CODEX_HOME ?? ""}`;
  if (memo.has(key)) return memo.get(key);
  const result = computeDenies(config, role, { env, platform, observe });
  memo.set(key, result);
  return result;
}

/** Project roots under `dir`, once per config: roles share directories. */
function rootsUnder(config, dir) {
  const memo = ROOTS.get(config) ?? ROOTS.set(config, new Map()).get(config);
  if (!memo.has(dir)) memo.set(dir, projectRoots(dir));
  return memo.get(dir);
}

function computeDenies(config, role, { env, platform, observe }) {
  const mine = writePathsOf(config, role, { observe });
  const minePaths = [...new Set(mine.flatMap((p) => [p, realOrSelf(p)]))];
  const inMine = (p) => minePaths.some((w) => under(p, w));

  const surface = executionSurface(config, env).filter((e) => inMine(e.path));

  const dirs = mine.filter((p) => { try { return statSync(p).isDirectory(); } catch { return false; } });
  const repoDirs = dirs.filter((p) => under(p, config.root));
  const families = familiesFor(config, role);
  // Discover projects from the policy root, not from the territory. A territory
  // may itself be .claude; starting the walk there called <repo>/.claude/.claude
  // protected and left the real settings and hooks writable. A project's
  // control files win over every grant that covers or sits inside the project.
  const roots = [...new Set(rootsUnder(config, config.root)
    .filter((d) => minePaths.some((p) => under(p, d) || under(d, p))))];
  const controls = roots.flatMap((d) => controlsOf(d, platform, families))
    .filter((e) => inMine(e.path) || minePaths.some((p) => under(p, e.path)));
  // The home is a project too, for Claude Code and Codex: ~/.claude/settings.json
  // is read by every session. Not walked — only its own control files.
  const codexHome = join(homedir(), ".codex");
  if (["~/.claude", "~/.codex"].some((h) => inMine(join(homedir(), h.slice(2)))))
    controls.push(...homeControls(platform));

  /**
   * Patterns, macOS only (bubblewrap does not take them), and anchored to this
   * role's own directories so that `.claude` means a project's and never the
   * home's, where Claude Code keeps its sessions.
   *
   * Anchored patterns cost nothing at start-up (measured with 24: the same as
   * none) and cover what the literals cannot: a `.claude` deeper than the walk,
   * or one a role creates where there was none. The home's
   * files stay literal (homeControls).
   *
   * A pattern cannot leave a folder out, and a deny wins over any exemption, so
   * `**\/.envrc` kept `handoff_exempt` from opening `vendor/`: `composer install`
   * failed on the `.envrc` that fidry/cpu-core-counter ships (measured
   * 2026-11-04), and `resolve` ships a `.claude` in `node_modules`. A root holding
   * an exempt folder does without the names packages ship. Only tartaros is handed
   * such a role, and outside the folder it still refuses `.envrc`, `.mcp.json`,
   * `.codex` and the `.claude` files that run, at any depth (measured the same day
   * on alpha.24); the literals in `controls` keep each project's `.claude` whole.
   */
  const holes = handoffOpenOf(config, role);
  const opened = (d) => holes.some((h) => under(h, d) || under(d, h));
  const globs = platform === "darwin"
    ? roots.flatMap((d) => [
        ...(opened(d) ? [] : [`${d}/**/.claude`, `${d}/**/.claude/**`]),
        `${d}/**/.git/hooks/**`, `${d}/**/.git/config`,
        // What git runs that lives beside, not in, `.git/config`: a submodule's
        // own config and hooks, and the files that redirect a worktree to
        // another gitdir or config. Ordinary commits never write these, so
        // denying them costs a working role nothing; a role that could write
        // one would leave a command for the next `git` outside the sandbox. The
        // subtree of `.git` stays writable on purpose, so the agent can commit.
        `${d}/**/.git/config.worktree`,
        `${d}/**/.git/modules/**/config`, `${d}/**/.git/modules/**/hooks/**`,
        `${d}/**/.git/worktrees/**/config.worktree`, `${d}/**/.git/worktrees/**/commondir`,
        ...(opened(d) ? [] : [`${d}/**/.mcp.json`, `${d}/**/.envrc`, `${d}/**/.codex`, `${d}/**/.codex/**`]),
      ]).map((path) => ({ path, why: "any project's control files in this territory, by pattern" }))
    : [];
  // A profile created after the walk: `codex -p x` reads `~/.codex/x.config.toml`.
  if (platform === "darwin" && inMine(codexHome))
    globs.push({ path: `${codexHome}/*.config.toml`, why: "a Codex profile, if it is created" });
  // `CODEX_HOME` moves all of it. Codex run with it set — by you, outside the
  // sandbox — reads its config, hooks, rules and plugins from there, so when a
  // role can write that directory the same entries are taken back there.
  const elsewhere = codexHomeOf(env);
  if (elsewhere && inMine(elsewhere)) {
    controls.push(...codexControlsAt(elsewhere, platform));
    if (platform === "darwin")
      globs.push({ path: `${elsewhere}/*.config.toml`, why: "a Codex profile under CODEX_HOME, if it is created" });
  }
  // Creating one of the families where it is not there yet: one exact pattern
  // per project root, never `**` (see `exactly`).
  if (platform === "darwin")
    for (const root of roots)
      for (const family of families)
        for (const f of FAMILIES[family])
          if (inMine(join(root, f)) && !existsSync(join(root, f)))
            globs.push({ path: exactly(root, f), why: `${familyWhy(family, f)}, if it is created`, family });

  // The policy, `.seisin/` and the key directories are denied whatever the
  // territory, as they always were. What the providers and `file://` keys
  // point at is denied where this role can write it: `/usr/bin/security` in
  // every profile would be a rule about the machine, and no role reaches it.
  const inputs = parentInputs(config, { env }).filter((e) => e.always || inMine(e.path));

  return dedupe([...inputs, ...surface, ...controls, ...globs]);
}

/**
 * The protection covering a repo-relative path, or null — what `explain` asks.
 *
 * So the sentence and the kernel agree: a request to write `seisin.toml` used
 * to be filed as "belongs to dev" for a role with `writes = ["**"]`, and
 * granting it would have granted nothing.
 */
export function protectedBy(config, target, { platform = process.platform, role = null, env = process.env } = {}) {
  /**
   * A project's `.claude/`, any file in it, and the other control files — the
   * same rule the kernel is given. On Linux the kernel only holds the ones
   * that exist, so only those are called protected there: a sentence stricter
   * than the boundary is the direction this project refuses.
   */
  /**
   * Codex's home is not a project's `.codex`: Codex writes its sessions there
   * on every turn and the kernel lets it. Only the entries it runs or obeys are
   * protected, so only those are called protected.
   */
  const codexHome = join(homedir(), ".codex");
  const elsewhere = codexHomeOf(env);
  if (elsewhere && isAbsolute(target) && under(target, elsewhere)) {
    const rel = target.slice(elsewhere.length + 1);
    const hit = CODEX_HOME_CONTROLS.map((c) => c.replace(/^\.codex\//, "")).find((c) => under(rel, c)) ??
      (dirname(target) === elsewhere && target.endsWith(".config.toml") ? rel : null);
    return hit && (platform !== "linux" || existsSync(join(elsewhere, hit)))
      ? { path: target, why: `CODEX_HOME/${hit}, run by Codex outside the sandbox` }
      : null;
  }
  if (isAbsolute(target) && under(target, codexHome)) {
    const rel = target.slice(homedir().length + 1);
    const hit = [...CODEX_HOME_CONTROLS].find((c) => under(rel, c)) ??
      (dirname(target) === codexHome && target.endsWith(".config.toml") ? rel : null);
    return hit && (platform !== "linux" || existsSync(join(homedir(), hit)))
      ? { path: target, why: `${hit}, run by Codex outside the sandbox` }
      : null;
  }
  const f = CLAUDE_DIR.test(target)
    ? ".claude"
    : CONTROL_RES.find(([, re]) => re.test(target))?.[0];
  const re = f === ".claude" ? CLAUDE_DIR : CONTROL_RES.find(([name]) => name === f)?.[1];
  // Inside a role's `handoff_exempt` the kernel lets these through (computeDenies).
  const whole = isAbsolute(target) ? target : join(config.root, target);
  const exempt = handoffOpenOf(config, role).some((e) => under(whole, e)) &&
    [".claude", ".mcp.json", ".envrc", ".codex"].includes(f);
  if (f && !exempt && (platform !== "linux" || heldOnLinux(config, target, re))) {
    const why = f === ".claude"
      ? ".claude, whose settings, hooks and skills Claude Code runs outside the sandbox"
      : controlWhy(f);
    return { path: target, why };
  }
  /**
   * The two families, as the kernel is given them. Case-insensitive on macOS
   * only: APFS folds case and the kernel refuses `.VSCODE/`, ext4 does not, and
   * saying "protected" about a spelling the kernel lets through is the one
   * direction this project refuses. With a role, what the policy hands that
   * role is not protected for it; without one, the answer carries the family
   * so the caller can ask whose it is.
   */
  const active = role ? familiesFor(config, config.roles?.[role]) : familiesFor(config, null);
  const compiled = platform === "darwin" ? FAMILY_RES.fold : FAMILY_RES.exact;
  for (const family of active)
    for (const [name, re] of compiled[family]) {
      if (!re.test(target)) continue;
      if (platform === "linux" && !heldOnLinux(config, target, re)) continue;
      return { path: target, why: familyWhy(family, name), family };
    }
  const full = realBriefly(isAbsolute(target) ? target : join(config.root, target));
  return parentInputs(config)
    .find((e) => under(full, realBriefly(e.path)) || under(join(config.root, target), e.path)) ?? null;
}

/**
 * `realOrSelf`, remembered for a few seconds.
 *
 * Reading a directory of runs asks this for every denial, and for every one the
 * same parent inputs again: a realpath(3) per call, and an exception per path
 * that is gone. Over 1,137 real runs, remembering it took the read from about
 * 20 s of CPU to 16, and halved its system time. A path does not
 * move within one read; a console left open for hours still sees a symlink that
 * changed, a few seconds later.
 */
const REALS = new Map();                 // path -> { real, at }
const REAL_FOR_MS = 5000;
function realBriefly(p) {
  const now = Date.now();
  const hit = REALS.get(p);
  if (hit && now - hit.at < REAL_FOR_MS) return hit.real;
  if (REALS.size > 50_000) REALS.clear();
  const real = realOrSelf(p);
  REALS.set(p, { real, at: now });
  return real;
}

/**
 * Whether the Linux kernel holds `target`: the path itself, or a directory
 * above it that the same rule names, exists — bubblewrap denies what exists,
 * and a denied directory takes everything created inside it. Checking only the
 * target called `web/.vscode/settings.json` unprotected while `web/.vscode` was
 * denied whole, so a grant for it went through and changed nothing.
 */
function heldOnLinux(config, target, re) {
  const full = isAbsolute(target) ? target : join(config.root, target);
  for (let at = full; ; at = dirname(at)) {
    const rel = at.startsWith(config.root + sep) ? at.slice(config.root.length + 1) : at;
    if (re.test(rel) && existsSync(at)) return true;
    if (at === config.root || dirname(at) === at || !re.test(rel)) return false;
  }
}

/**
 * What `seisin check` shows: every protection that takes something away from a
 * role — a path inside its territory that it will not be able to write — with
 * the reason and the roles it applies to.
 *
 * The policy, `.seisin/` and the key directories are left out: they have been
 * closed to every role since the first release and saying so on every check
 * is noise. Patterns are left out too; they are a second layer, listed in
 * surface.js.
 */
export function protections(config, roles = Object.values(config.roles), opts = {}) {
  const byPath = new Map();
  for (const role of roles) {
    let entries;
    try { entries = denyFor(config, role, opts); } catch { continue; }
    for (const e of entries) {
      if (e.always || /[*?[\]]/.test(e.path)) continue;
      // Only what the role could otherwise write: a literal control-file path
      // is listed for every project in the territory whether it exists or not,
      // and the ones that do not exist are shown only if their project does.
      const hit = byPath.get(e.path) ??
        byPath.set(e.path, { path: e.path, why: e.why, roles: [], ifPresent: e.ifPresent === true }).get(e.path);
      hit.roles.push(role.name);
    }
  }
  return [...byPath.values()]
    .filter((e) => !e.ifPresent || existsSync(e.path))
    .map(({ ifPresent, ...e }) => e);
}
