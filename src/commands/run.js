/**
 * `seisin run` — the whole point of the tool.
 *
 * Writes the role's sandbox settings, builds the child's environment from the
 * policy instead of inheriting it, wraps the command in the sandbox runtime,
 * and masks the role's own secrets on the way out.
 *
 * Everything in here is ordering that was wrong once. The comments say which.
 */
import { spawn } from "node:child_process";
import { finished } from "node:stream/promises";
import { constants as osConstants } from "node:os";
import { mkdirSync, writeFileSync, existsSync, readFileSync, statSync, lstatSync } from "node:fs";
import { join, dirname, delimiter, resolve } from "node:path";
import { settingsFor, roleHome, loopbackVia } from "../srt-settings.js";
import { buildEnv } from "../env.js";
import { traceFields } from "../trace.js";
import { resolveKeys } from "../keys.js";
import { nestedSandboxWarning } from "../nested.js";
import { spool, SOCK_ENV, FIFO_SUFFIX } from "../spool.js";
import { openRun, runsRootOf, TMP_NAME } from "../rundir.js";
import { secretsOf, redactor } from "../redact.js";
import { C, err, drained } from "../render.js";
import { pending, requestsPath, queueOf, recordHandoff } from "../requests.js";
import { MAX_DEPTH, CHAIN_ENV, ROLE_WRITES_ENV } from "../handoff.js";
import { notifier } from "../notify.js";
import { renderAdded } from "./requests.js";
import { unknownRole } from "../suggest.js";
import { watchDenials } from "../violations.js";
import { intake } from "../intake.js";
import { toolchainBins, writableButUnreadable } from "../territory.js";
import { writePathsOf, realOrSelf, SOCKET_MAX } from "../grants.js";
import { runCanary, CANARY_EXIT } from "../canary.js";
import { runSummary } from "./attention.js";
import { scratchWarnings } from "../inspect/machine.js";
import { append, logPath } from "../log.js";
import { realAncestor } from "../paths.js";
import { chooseSandbox, settingsOf, DEFAULT_SANDBOX } from "../sandboxes/index.js";
import { machOf } from "../browsers.js";
import { handoffExemptOf, handoffScratchOf } from "../handoff-exempt.js";
import { effectiveConfig, narrowingOf } from "../narrow.js";
import { startWatchdog } from "../watchdog.js";
import { policyId } from "../config.js";
import { MACH_FILE } from "../sandboxes/mach-profile.js";


/**
 * The ceiling on waiting for the kernel's last word when a run ends.
 *
 * A ceiling, not a delay: the drain resolves as soon as `log stream` stops
 * talking, which on a run with nothing pending is immediate. The number only
 * matters on a machine under enough load that the stream is behind, and there
 * a quarter second is cheaper than a denial that never made it into the record.
 */
const DRAIN_MS = 250;

// Read off the argv in run-flags.js; exported from here still, as before.
import { splitRunArgv, agentFor, runIdOf, handoffOf, expectedDenials } from "./run-flags.js";
export { splitRunArgv, agentFor, runIdOf, handoffOf, expectedDenials };

// Moved with the rest of what is particular to sandbox-runtime (sandboxes/srt.js);
// exported from here still, where callers and the tests have always found them.
export { resolveSrt, dependencySrt, installHint } from "../sandboxes/srt.js";

/**
 * The egress refusals in a sandbox's own JSON-lines log (tartaros `--log`:
 * `{axis: "network", outcome: "denied", target: "host:port", action}`), one per
 * target with how many times: a client retrying a refused host is one wall, not
 * fifty lines. Missing or unreadable: none, the run's own record still stands.
 */
export function brokerDenials(file) {
  let text;
  try { text = readFileSync(file, "utf8"); } catch { return []; }
  const by = new Map();
  for (const line of text.split("\n")) {
    let e;
    try { e = JSON.parse(line); } catch { continue; }
    if (e?.axis !== "network" || e.outcome !== "denied" || typeof e.target !== "string") continue;
    // A request refused on a terminated connection says `host:port (why)`: the
    // host is the wall, the why (method and path) is its reason.
    const m = /^(\S+) \((.*)\)$/.exec(e.target);
    const target = (m ? m[1] : e.target).replace(/\/$/, "").slice(0, 300);
    const reason = m ? m[2].slice(0, 300) : String(e.action ?? "denied");
    const d = by.get(`${target}\u0000${reason}`) ?? { target, reason, times: 0 };
    d.times++;
    by.set(`${target}\u0000${reason}`, d);
  }
  return [...by.values()];
}

/**
 * A write written inside the repository has to stay inside it.
 *
 * `writes = ["docs/**"]` or `--only docs/**` names a folder of the repo, but
 * the sandbox is handed the path it resolves to: when `docs` is a symlink —
 * one a role that writes the repo can leave behind for the next run — the
 * run could write, and in `read = "territory"` read, wherever it points.
 * Measured with a toy repo: `docs -> <outside>` and `--only docs/**` put the
 * outside folder in the settings, and nothing said so. An entry that climbs on
 * purpose (`../shared/**`) is the policy's own choice and is left alone; one
 * that does not, and resolves outside the root, stops the run before anything
 * starts.
 */
export function refuseEscapingWrites(config, role) {
  const r = config.roles[role];
  if (!r || !Array.isArray(r.writes)) return;
  const root = realOrSelf(config.root);
  const inside = (p) => p === root || p.startsWith(root.endsWith("/") ? root : root + "/");
  for (const g of r.writes) {
    if (typeof g !== "string" || g.startsWith("../") || g === "..") continue;
    const cut = g.search(/[*?[\]{}]/);
    const literal = (cut === -1 ? g : g.slice(0, cut)).replace(/\/+$/, "");
    if (!literal) continue;
    const real = realAncestor(join(config.root, literal));
    if (!inside(real))
      throw new Error(
        `role "${role}" writes ${g}, which resolves to ${real}, outside the repository (a symlink on the way). ` +
        `The run does not start: remove the link, or name the outside path in the policy as "../…" if it is meant.`);
  }
  // The same for a folder left out of the trust-handoff protection: a link
  // there (a role that writes the repo can leave one) would exempt where it
  // points, not the folder the policy names.
  for (const p of handoffExemptOf(config, role)) {
    let link = false;
    try { link = lstatSync(p).isSymbolicLink(); } catch {}
    const real = realAncestor(p);
    if (link || !inside(real))
      throw new Error(
        `role "${role}" has handoff_exempt ${p}, which is ${link ? "a symlink" : `resolved to ${real}`}: an exemption ` +
        `covers the folder the policy names, not where a link points. The run does not start: remove the link.`);
  }
}

export async function run(config, argv) {
  const { role, mine, cmd } = splitRunArgv(argv);
  if (!role || cmd.length === 0) throw new Error("usage: seisin run <role> -- <command...>");
  if (!config.roles[role]) throw unknownRole(config, role);
  // What this run takes away from its role, and the values its role left open.
  // From here on `config` is the policy the run holds under (narrow.js).
  const ceiling = config;
  const held = effectiveConfig(config, role, { ...narrowingOf(mine), observe: mine.includes("--observe") });
  config = held.config;
  refuseEscapingWrites(config, role);
  /**
   * `--only` promises all this run may write, and scratch is written around it.
   *
   * Measured with a real agent: a repo in `~/.cache`, `--only compras/back/**`,
   * and the agent wrote `compras/front/` with one warning among the run's lines.
   * A launcher does not read those. `--deny` is not refused: a deny closes the
   * path inside scratch too (measured in the same run).
   */
  if (narrowingOf(mine).only.length) {
    const leak = scratchWarnings(config).find((w) => w.kind === "scratch" || (w.kind === "territory-in-scratch" && w.role === role));
    if (leak) throw new Error(`--only cannot hold here: ${leak.headline}.\n  ${leak.detail}\n  The run did not start.`);
  }
  const agent = agentFor(mine, cmd);

  /**
   * seisin does not run inside seisin, and says so here rather than later.
   *
   * Measured in both directions, with the inner role both wider and narrower
   * than the outer one: the inner run dies in the runtime with rc=13 and a Node
   * warning about an unsettled await — no role named, no boundary named, and it
   * reads as seisin crashing rather than as a refusal. Before that it failed
   * even earlier, on a $TMPDIR the outer sandbox had already reshaped.
   *
   * This is the refusal, not a fix, because the shape it is usually reached for
   * is wrong anyway: a dispatcher that starts roles from inside one role's sandbox
   * makes every worker a descendant of the sandbox that should hold the least. Such
   * a dispatcher belongs above the roles and gets asked, rather than running
   * inside one of them.
   */
  const outer = process.env.SEISIN_ROLE;
  if (outer)
    throw new Error(
      `already inside a seisin sandbox as "${outer}" — seisin does not nest.\n` +
      `  Starting "${role}" from in here does not give it its own territory: the run dies in the\n` +
      `  sandbox runtime, and what territory a second sandbox would even hold is undefined.\n` +
      `  Run roles as siblings from outside instead. Something that needs to start roles belongs\n` +
      `  above them — asked by the role that wants the work done, not run inside it.`,
    );

  const handed = handoffOf(config, role, mine);
  const expectDenied = expectedDenials(mine);

  /**
   * The audit spool: this process holds the log and the queue, and the hook
   * inside the sandbox gets a socket instead of a directory. That is the whole
   * reason `.seisin/` is no longer in anybody's allowWrite — see spool.js.
   *
   * Entries arrive with their own `at` already set by the sender, so what lands
   * on disk is when the decision happened, not when the parent got around to it.
   */
  const observe = mine.includes("--observe");
  // Built before the first request can arrive; the POST leaves from here, the
  // parent, never from inside the sandbox (notify.js).
  const notify = notifier(config);
  // Everything that belongs to this run alone — socket, settings, run-file keys
  // — in one private directory, with one id. See rundir.js.
  const runId = runIdOf(mine);
  const theRun = openRun(runId ? { id: runId } : undefined);
  // How the log names this run: the launcher's id when it gave one, so its
  // records and seisin's join on the same key; else the first 8 of seisin's.
  const runLabel = runId ?? theRun.id.slice(0, 8);
  /**
   * From here on, every way out removes what this run made.
   *
   * The happy path closed the spool, the kernel watcher and the directory; the
   * failures did not. A key provider that failed, a spool that would not bind,
   * a runtime that would not start — each left the directory behind with its
   * socket and, past the key step, its `run-file` keys on disk until some later
   * run swept it, and the `log stream` process running. An `exit` handler,
   * because every one of those ends in `process.exit`, from cli.js or from here,
   * and everything it has to do is synchronous. Idempotent: the normal exit
   * below runs it first and the handler finds nothing left.
   */
  let audit = null;
  let denials = null;
  let closed = false;
  const cleanup = () => {
    if (closed) return;
    closed = true;
    try { audit?.close(); } catch {}
    try { denials?.close(); } catch {}
    theRun.close();
  };
  process.once("exit", cleanup);
  // What was already waiting, so the end of the run can say what it added.
  const before = new Set(pending(requestsPath(config.root)).map((q) => q.key));
  const sockPath = theRun.sock;
  // The program, as the role's PATH will find it: `read = "territory"` keeps
  // that one file readable (territory.js). Same order run uses below — the
  // declared toolchain first, then the parent's PATH.
  const isDir = (d) => { try { return statSync(d).isDirectory(); } catch { return false; } };
  const searchPath = config.read === "territory"
    ? [...toolchainBins(config, config.roles[role], isDir), process.env.PATH ?? ""].join(delimiter)
    : process.env.PATH;
  const program = whichOn(cmd[0], searchPath);
  const runTmp = runTmpFor({ config, role, theRun, observe, agent });
  const generated = settingsFor(config, role, sockPath, observe, { agent, program, tmp: runTmp, forRun: true });

  /**
   * The sandbox this role runs under: the first one `[sandbox] provider` names
   * that is installed and enforces every part of these settings
   * (sandboxes/index.js). None is an error that names what each one lacked —
   * never a run under one that enforces less. Chosen before the settings are
   * written, because the file is the chosen sandbox's version of them
   * (settingsOf: tartaros takes a browser's Mach names in a field of its own).
   */
  // `browsers`: the Mach names to register (browsers.js).
  const { register: machRegister } = machOf(config.roles[role]);
  const box = chooseSandbox(config, generated, { role });
  if (box.error) throw box.error;
  const { sandbox, bin } = box;
  const handoffExempt = handoffExemptOf(config, role);
  const requests = config.roles[role].requests ?? [];
  const settings = settingsOf(sandbox, generated, { machRegister, handoffExempt, handoffScratch: handoffScratchOf(config), requests });
  // Per run, never per role: `.seisin/<role>.json` was one file for every run
  // of that role, and two at once wrote each other's socket path into it.
  const file = theRun.writeSettings(settings);

  // What arrives from the hook and from the kernel, checked against the policy
  // this run started with and written with the run's id on it. See intake.js.
  // The launcher's W3C trace, read from the parent's environment once: every line
  // this run writes carries it, so the log joins the launcher's trace (trace.js).
  const trace = traceFields(process.env);
  const take = intake({ config, role, runId: theRun.id, label: runLabel, observe, settings, notify, chain: handed?.chain ?? null, expectDenied, trace, ceiling: held.narrowed ? ceiling : null });
  // The channel is a unix socket on macOS, and a socket path is capped. Past
  // the cap the listen dies on `EINVAL` and a path, which says nothing about
  // TMPDIR — the one thing that decides how long it is.
  if (!sockPath.endsWith(FIFO_SUFFIX) && Buffer.byteLength(sockPath) >= SOCKET_MAX)
    throw new Error(
      `TMPDIR is too long for this run's socket: ${Buffer.byteLength(sockPath)} bytes, and a unix socket ` +
      `path is capped near ${SOCKET_MAX}.\n  Run seisin with a shorter TMPDIR (TMPDIR=/tmp/<short> seisin run …).`);
  audit = await spool(take.fromHook, sockPath);

  // srt's settings have no field for the Mach names to register: beside them,
  // where srt-mach.mjs looks for them.
  if (machRegister.length && sandbox.name === "srt")
    writeFileSync(join(dirname(file), MACH_FILE), JSON.stringify({ register: machRegister }), { mode: 0o600 });
  const wrap = (inner) => sandbox.wrap(bin, file, settings, inner, { role, machRegister });

  const { env, dropped } = prepareEnvironment({ config, role, sockPath, handed, isDir,
    roleWrites: narrowingOf(mine).only.length ? ceiling.roles[role].writes : null });
  // Resolve in the parent, then deliver, before the canary or agent can start.
  const resolved = deliverCredentials({ config, role, runLabel, trace, theRun, env });
  prepareRunHome({ config, role, env, runTmp, observe });
  if (mine.includes("--debug-env")) err(`${C.dim}seisin: dropped ${dropped.join(" ")}${C.off}\n`);

  /**
   * A command the role cannot find, said as that — before the sandbox starts.
   *
   * It used to reach the runtime, which runs it through `env`, and the only
   * word on screen was `env: nosuchcmd: No such file or directory`: seisin's
   * own wrapper named as the thing that failed. 127, the shell's code for it.
   */
  if (!onPath(cmd[0], env.PATH)) {
    const e = new Error(`"${cmd[0]}" not found on the role's PATH`);
    e.exitCode = 127;
    throw e;
  }

  sayWhatItGets({ config, role, env, dropped, settings, agent, observe, sockPath });

  const { outStream, errStream } = redaction({ config, role, settings, resolved });

  // `--` before the user's command, and it is not cosmetic. Without it the
  // sandbox's own argument parser reaches into what the agent was invoked with
  // and eats anything resembling one of its flags: `claude --settings`,
  // `claude -c`, `claude --debug`. Found by passing --settings to claude and
  // watching the sandbox reject it as its own malformed config.
  /**
   * The kernel's own denials, alongside the hook's.
   *
   * Started BEFORE the spawn, and that ordering is the whole difference between
   * this working and this recording nothing. `log stream` is a separate process
   * with its own startup; a `sh -c` that gets denied is over in single-digit
   * milliseconds. Started after the spawn, the first version of this caught
   * zero denials on exactly the short commands an agent runs most.
   *
   * Attribution still needs the child's pid, so it is handed over the moment
   * there is one — `attributeTo` below — and anything that arrived in between is
   * held and re-examined rather than credited to this role on faith.
   *
   * What each denial becomes — a log line, a request, or a count — is decided
   * in intake.js, beside the hook's lines: the kernel is the thing that
   * actually denied, so when the two disagree, it is the one that is right.
   */
  // What actually runs inside the sandbox, computed once and used by both ends. The
  // watcher recognises a denial by comparing the runtime's command tag with this
  // argv; handed `cmd` while `srt` was handed `env NO_PROXY=… cmd`, it recognised
  // nothing for a role with `local_ports`, and every short denial of those roles
  // — writes included — left no line (measured: 0 of 5, and 5 of 5 without the key).
  //
  // And a nonce in front, because the tag alone does not tell runs apart: an
  // orchestrator starts several roles with the SAME command, the kernel tags
  // each denial with that command, and every watcher listening recognised it
  // as its own. One write outside territory became one line per role running,
  // one request per role, and a denial logged against the role that owns the
  // path (measured: 3 lines and 3 requests for one write by one of 3 roles).
  // The nonce makes each run's command unique, so the tag names one run.
  /**
   * Linux, `read = "territory"`: the runtime's own temp directory moves into
   * this run's, and the agent gets its TMPDIR back.
   *
   * sandbox-runtime makes the sockets its in-sandbox bridge reaches the proxy
   * through in `os.tmpdir()` — of the runtime's process. With /tmp a data root
   * and denied, the bridge found nothing and the whole network died in
   * silence: every allowed host and `local_ports` refused like the rest
   * (measured in Docker, Debian 12, bwrap 0.8.0). The run's directory is
   * already readable from inside, so the sockets go there; the `env` the
   * command runs through puts the agent's TMPDIR back as it was.
   */
  const agentTmp = env.TMPDIR;
  const restoreTmp = [];
  if (sandbox.name === "srt" && process.platform === "linux" && config.read === "territory") {
    const srtTmp = join(theRun.dir, "srt");
    mkdirSync(srtTmp, { recursive: true, mode: 0o700 });
    env.TMPDIR = srtTmp;
    restoreTmp.push(...(agentTmp ? [`TMPDIR=${agentTmp}`] : ["-u", "TMPDIR"]));
  }

  /**
   * The canary, before anything of the agent's starts — and before the kernel
   * watcher below, so its own denials are not recorded as the agent's. See
   * canary.js. A failure stops the run with its own exit code and a line in
   * the log; there is no flag to skip it.
   */
  const canary = await canaryOrStop({ wrap, file, settings, env, theRun, config, role, observe, agent, runLabel, trace, sandbox });
  // The canary's own network probe, refused as it wanted: macOS's system log
  // delivered that refusal a quarter of a second after the probe, past the
  // watcher's start, in 2,165 of one pilot's 2,302 runs — every one of them
  // then read "denied" for the probe that proved it confined.
  if (canary.port) take.expectCanary(`tcp:${canary.port}`);
  if (held.narrowed) append(logPath(config.root), { event: "narrowed", role, run: runLabel, ...trace, policy: policyId(config), ...held.narrowed });
  // Said once, only when it is not the default: which sandbox holds this run
  // is a fact a reader of the terminal would otherwise have to guess.
  if (sandbox.name !== DEFAULT_SANDBOX) err(`${C.dim}seisin: ${role} runs under ${sandbox.name}${C.off}\n`);
  // Said at the start, not discovered from a log that stayed empty.
  if (!sandbox.tagsDenials && process.platform === "darwin")
    err(`${C.yellow}seisin: ${sandbox.name} does not tag its denials, so none of the kernel's denials in this run are recorded ` +
      `(tags_denials in docs/sandboxes.md)${C.off}\n`);
  // Recorded once the receiver is confined and about to start, not before: a
  // run that failed its canary did not take the work.
  if (handed) {
    recordHandoff(requestsPath(config.root), handed.request.key, handed.request.handoff);
    err(`${C.dim}seisin: ${role} took ${handed.request.key} — handoff chain ${handed.chain.visited.join(" → ")}, ` +
        `${handed.chain.depth} of ${MAX_DEPTH}${C.off}\n`);
  }

  const boxed = ["env", ...restoreTmp, `SEISIN_RUN_ID=${runLabel}`, ...loopbackVia(config.roles[role], cmd, sandbox.name)];
  // The tag is sandbox-runtime's: under any other sandbox there is none to
  // match, and attribution goes by the process tree alone (violations.js).
  denials = watchDenials(take.fromKernel, { argv: sandbox.tagsDenials ? boxed : null });

  // Deliberately NOT announced here. On Linux this branch is taken every time,
  // so saying it per run puts a line the reader cannot act on in front of every
  // command they type — and a notice that appears five hundred times is one
  // nobody reads the five hundred and first. It is a standing property of the
  // platform, so it belongs with the other standing limits, in `seisin check`.
  void denials.available;

  /**
   * An agent that sandboxes itself has to be told about, before it starts.
   *
   * Said here and not by `check`, because `check` never sees the command. And
   * said rather than fixed: passing somebody's bypass flag for them is exactly
   * the kind of quiet widening this tool exists to refuse.
   */
  const nested = nestedSandboxWarning(cmd);
  if (nested) err(`${C.yellow}seisin: ${nested}${C.off}\n`);

  // The sandbox's own record of what its egress broker refused (tartaros
  // `--log`), in this run's private directory: read back into seisin's log when
  // the run ends, so a denied host is a wall like any other instead of a line
  // on stderr. Only the agent's run gets it, not the canary's.
  const brokerLog = join(theRun.dir, "sandbox-log.jsonl");
  const [runner, ...runnerArgs] = sandbox.wrap(bin, file, settings, boxed, { role, machRegister, log: brokerLog });
  const child = spawn(runner, runnerArgs, {
    stdio: outStream ? ["inherit", "pipe", "pipe"] : "inherit",
    env,
  });
  denials.attributeTo(child.pid);
  // SIGKILL runs no handler below: what is left of the run if this process goes (watchdog.js).
  const watchdog = startWatchdog(child.pid);
  child.once("exit", () => watchdog.stop());

  const statusOf = passSignals(child);
  if (outStream) { child.stdout.pipe(outStream); child.stderr.pipe(errStream); }

  child.on("exit", (code, signal) => finishRun({
    config, role, runLabel, trace, audit, denials, brokerLog, sandbox,
    cleanup, take, before, notify, statusOf, outStream, errStream,
  }, code, signal));
  // Not a `throw`: in a listener it is an uncaught exception — exit 1, a
  // stack trace, and none of the cleanup. Said the way cli.js says any other
  // failure, with its code; the `exit` handler above removes the run.
  child.on("error", (e) => {
    err(`${C.red}seisin:${C.off} could not start the sandbox: ${e.message}\n`);
    process.exit(2);
  });
}

/**
 * The run's temp directory: one the role may write, never the runtime's.
 *
 * sandbox-runtime hands every child `/tmp/claude` as TMPDIR, and that
 * directory is now denied (srt-settings.js, SHARED_TMP). It takes CLAUDE_CODE_TMPDIR
 * instead when set, so that is where the run's goes: the role's own tmp under
 * `isolate = "home"`, else the parent's TMPDIR when the role may already write
 * it, else one made for this run beside the runs root, granted to it alone. A caller's
 * own CLAUDE_CODE_TMPDIR is kept only if the role may write it: an
 * environment variable is not a way to widen the policy.
 */
function runTmpFor({ config, role, theRun, observe, agent }) {
  const granted = writePathsOf(config, config.roles[role], { observe, agent });
  const writable = (p) => !!p && [p, realOrSelf(p)].some((q) =>
    granted.some((g) => q === g || q === realOrSelf(g) || q.startsWith(g + "/") || q.startsWith(realOrSelf(g) + "/")));
  const isolatedHome = config.isolate === "home" || config.isolate === true;
  const runTmp = [process.env.CLAUDE_CODE_TMPDIR,
    isolatedHome ? join(roleHome(config, role), "tmp") : process.env.TMPDIR].find(writable);
  return runTmp || theRun.tmp();
}

/** The run's first lines: what the role gets, and what it can write but not read. */
function sayWhatItGets({ config, role, env, dropped, settings, agent, observe, sockPath }) {
  // What the role gets, in the policy's own words: `writes 8 path(s)` counted
  // the runtime's scratch directories as territory and named none of it.
  const r = config.roles[role];
  const territory = observe ? "the whole repo" : r.writes.length ? r.writes.join(" ") : "nothing";
  const scratch = settings.filesystem.allowWrite.length - (observe ? 1 : r.writes.length);
  err(
    `${C.dim}seisin: ${role} · writes ${territory}${scratch > 0 ? ` (+${scratch} scratch)` : ""} · ` +
    `keys ${r.keys.length ? r.keys.join(" ") : "none"} · ` +
    `${agent ? `runs ${agent}` : "runs no agent seisin knows"} · ` +
    `env ${Object.keys(env).length} kept, ${dropped.length} dropped · read ${config.read}` +
    `${observe ? ` · ${C.yellow}OBSERVING — the repo is writable, the network is NOT${C.off}${C.dim}` : ""}${C.off}\n`
  );
  // `check` says this, and a run is where it costs: the role writes another role's
  // files and the banner above reads as if it could not.
  if (!observe) {
    const around = scratchWarnings(config).find((w) => w.kind === "scratch");
    if (around) err(`${C.yellow}seisin: ${around.headline}. ${around.detail}${C.off}\n`);
  }

  // A tool that creates one of these and looks again fails on EPERM, and the
  // refused stat leaves no line in the log.
  // The runs' shared roots are shut to every run on purpose, and no tool goes there.
  const ownRoots = runsRootOf(sockPath) ? [runsRootOf(sockPath), join(dirname(runsRootOf(sockPath)), TMP_NAME)] : [];
  const blind = writableButUnreadable(settings.filesystem, realAncestor)
    .filter((p) => !ownRoots.some((o) => p === realAncestor(o) || p.startsWith(realAncestor(o) + "/")));
  if (blind.length) {
    const named = blind.slice(0, 3).join(", ") + (blind.length > 3 ? ` and ${blind.length - 3} more` : "");
    err(`${C.yellow}seisin: ${role} can write but not read ${named}. A tool that creates a directory there and checks it again fails with EPERM, and the denied stat is not logged.${C.off}\n`);
  }
}

function redaction({ config, role, settings, resolved }) {
  // Redaction needs the output to pass through this process, and piping breaks
  // anything that draws its own screen. So it turns itself off on a terminal
  // and on for the runs that end up in a log, which is where a leaked key
  // actually survives. Say so rather than deciding it quietly.
  const wantRedact = config.redact !== false && config.roles[role].keys.length > 0;
  const canRedact = wantRedact && !process.stdout.isTTY;
  if (wantRedact && !canRedact) err(`${C.dim}seisin: redaction off — interactive terminal${C.off}\n`);

  // Resolved references are masked alongside the key files. They never touched
  // the disk under a path `secretsOf` could find, so without this the one kind
  // of key that is supposed to be better looked after would be the one kind
  // that sails through the redactor into a log.
  const secrets = canRedact
    ? [...secretsOf(settings, readFileSync), ...resolved.map((r) => r.value)]
        .filter((v) => v.length >= 8)
        .sort((a, b) => b.length - a.length)
    : [];
  const outStream = secrets.length ? redactor(secrets) : null;
  const errStream = secrets.length ? redactor(secrets) : null;
  if (outStream) { outStream.pipe(process.stdout); errStream.pipe(process.stderr); }
  return { outStream, errStream };
}

/** Runs the canary and records it; a failure ends the process with CANARY_EXIT. */
async function canaryOrStop({ wrap, file, settings, env, theRun, config, role, observe, agent, runLabel, trace, sandbox }) {
  const probe = await runCanary({
    wrap, settingsFile: file, settings, env, cwd: process.cwd(),
    runDir: theRun.dir, runsRoot: theRun.root, role: config.roles[role],
    granted: writePathsOf(config, config.roles[role], { observe, agent }),
  });
  if (!probe.ok) {
    append(logPath(config.root), {
      event: "canary", role, run: runLabel, ...trace, agent: agent ?? null, confined: false, reasons: probe.failed,
      sandbox: sandbox.name,
    });
    if (probe.exposed) {
      err(`${C.red}seisin: ${role} was NOT started — another process holds a real value the agent would see:${C.off}\n` +
        probe.failed.map((f) => `  - ${f}\n`).join("") +
        `  A process's environment and arguments are readable by every process of your user (on macOS no sandbox ` +
        `hides them), so masking would hide nothing. Usually a shell that exported the token, and what it started. ` +
        `Unset it there or end that process, and keep the value only where seisin's key points (docs/keys.md).\n`);
      process.exit(CANARY_EXIT);
    }
    err(`${C.red}seisin: ${role} was NOT started — the sandbox failed its canary:${C.off}\n` +
      probe.failed.map((f) => `  - ${f}\n`).join("") +
      `  The policy as generated does not hold on this machine, so no agent runs under it. ` +
      `This is recorded in the log (confined=false). Exit 86 means the boundary did not hold; ` +
      `run seisin check, fix the reported policy or machine setup, and try again. There is no flag to skip it.\n`);
    process.exit(CANARY_EXIT);
  }
  append(logPath(config.root), {
    event: "canary", role, run: runLabel, ...trace, agent: agent ?? null, confined: true, reasons: [],
    sandbox: sandbox.name, ...(probe.port ? { port: probe.port } : {}),
  });
  return probe;
}

/**
 * Signals: seisin must not die of one, and must not double one.
 *
 * Without handlers Node dies on SIGTERM and SIGINT at once: the agent kept
 * running with nobody holding its audit channel, and the run's directory
 * stayed behind (74 had piled up on one machine). An orchestrator's timeout
 * is a SIGTERM to seisin's pid alone, so SIGTERM and SIGHUP are passed on,
 * and the run exits 128 + the signal — the runtime itself ends 0 when told
 * to stop, which reported success for a killed run.
 *
 * SIGINT is NOT passed on. It comes from the terminal, which sends it to the
 * whole foreground group: the runtime gets it too and forwards it to the
 * agent. Measured with one Ctrl-C: the agent received 2 SIGINTs before any
 * of this (the runtime already duplicates), and 3 when seisin forwarded as
 * well — and two in a row is how Claude Code tells "cancel" from "quit". So
 * seisin only stops dying of it.
 *
 * And an interrupted run is never reported as a success. The runtime exits 0
 * whenever its child dies of a signal (measured: SIGINT and SIGTERM, to the
 * group or to its pid, all 0), so from here "the agent caught the Ctrl-C and
 * finished" and "the agent was killed by it" look the same. The run exits
 * 130 in both until the runtime passes the status through; the other choice
 * reports a killed run as done, which is the one an orchestrator acts on.
 */
function passSignals(child) {
  let stoppedBy = null;
  let interrupted = false;
  process.on("SIGINT", () => { interrupted = true; });
  for (const sig of ["SIGTERM", "SIGHUP"])
    process.on(sig, () => { stoppedBy ??= sig; try { child.kill(sig); } catch {} });

  /**
   * The status is worked out when the run is about to leave, not when the
   * child exits. A Ctrl-C reaches the runtime and seisin at once; when the
   * runtime is quicker, the child's `exit` is handled before seisin's own
   * SIGINT, `interrupted` is still false, and an interrupted run left with 0.
   * Seen once in a full suite run under load; by the end of the drains below
   * the pending signal has been handled.
   */
  // A runtime that itself dies of a signal (SIGKILL, the OOM killer) exits
  // the shell's way, 128 + n, the same as a run seisin was told to stop — it
  // was reported as 1, a plain failure, which hides that it was killed.
  return (code, signal) => stoppedBy ? 128 + osConstants.signals[stoppedBy]
    : signal ? 128 + (osConstants.signals[signal] ?? 0)
    : interrupted && !code ? 130
    : code ?? 0;
}

// Keep environment filtering ahead of credential resolution: providers run in
// the parent, and only the sandbox receives the resulting environment.
function prepareEnvironment({ config, role, sockPath, handed, isDir, roleWrites }) {
  // The hook runs inside the child and has to know which role it is. These are
  // the only variables seisin injects, and none carries a secret.
  const { env, dropped } = buildEnv(process.env, config.roles[role]);
  env.SEISIN_ROLE = role;
  env.SEISIN_CONFIG = config.path;
  // A policy read with --policy is rooted where the run started, not beside the
  // file; the hook must agree, or it would judge paths against the wrong repo.
  if (config.root !== dirname(config.path)) env.SEISIN_ROOT = config.root;
  else delete env.SEISIN_ROOT;
  env[SOCK_ENV] = sockPath;
  // The handoff chain, for the hook's words only (handoff.js, CHAIN_ENV): set
  // from the decision checked above, and removed otherwise, so a value the
  // parent happened to have never reaches a run that was not handed work.
  delete env[CHAIN_ENV];
  if (handed) env[CHAIN_ENV] = JSON.stringify(handed.chain);
  // The same for what --only took away (handoff.js, ROLE_WRITES_ENV).
  delete env[ROLE_WRITES_ENV];
  if (roleWrites) env[ROLE_WRITES_ENV] = JSON.stringify(roleWrites);
  /**
   * The declared toolchain goes first on PATH, under `read = "territory"`.
   *
   * Declaring `~/.venvs/api` and then having `python` resolve to whatever the
   * parent's PATH found first is not having the toolchain. Only in that mode:
   * under "all" the PATH is the parent's, as it has always been.
   */
  if (config.read === "territory") {
    const bins = toolchainBins(config, config.roles[role], isDir);
    if (bins.length) env.PATH = [...bins, ...(env.PATH ? [env.PATH] : [])].join(delimiter);
  }
  return { env, dropped };
}

function deliverCredentials({ config, role, runLabel, trace, theRun, env }) {
  /**
   * Reference keys: resolved here, by the parent, before anything is spawned.
   *
   * The ordering is the security property, not a convenience. The provider
   * command holds the vault's own credential — the keychain prompt, the
   * 1Password session — and running it inside the sandbox would mean putting that
   * credential in there too, which is the thing this feature exists to avoid.
   * The confined side cannot reach the parent; the parent can reach the vault;
   * so the parent resolves and hands over the result.
   *
   * A failure here stops the run. Not an empty value, not the file of the same
   * name, not a skipped key: a role that starts without a credential it
   * declared fails later, somewhere else, looking like something it is not.
   */
  /**
   * Each resolution is a line in the log: which key, which provider, which
   * mode, whether it resolved. Never the value — the log is the record of what
   * the policy did, and a secret in it would be a second plaintext copy with
   * worse access control than the first. Shaped like the canary's line, a
   * run-level event beside the verdicts, so readers that count verdicts skip it.
   */
  const resolved = resolveKeys(config, config.roles[role], {
    record: ({ entry, mode, ok }) => append(logPath(config.root), {
      // The variable's name and the provider, never the reference: a reference
      // can carry what it points at (a provider that echoes it, a path that
      // names the secret), and the log is read by more people than the policy.
      event: "key", role, run: runLabel, ...trace, key: entry.name, provider: entry.scheme, mode, ok,
    }),
  });
  const runFileKeys = theRun.keys;
  if (resolved.some((r) => r.mode === "run-file")) mkdirSync(runFileKeys, { recursive: true, mode: 0o700 });
  for (const { entry, mode, value } of resolved) {
    if (mode === "env") { env[entry.name] = value; continue; }
    /**
     * `inject`: the real value goes into the environment of `srt` — not the
     * agent's. The settings this run already generated declare it under
     * `credentials.envVars` with `mode: "mask"`, so the runtime reads the real
     * value from its own environment, hands the sandboxed child a sentinel, and
     * substitutes the real value back only on egress to the credential's hosts.
     * `srt` runs outside the sandbox, and the sandboxed child gets the sentinel.
     * This mode is Linux-only for now — see injectGate in keys.js. The value is
     * still masked on stdout/stderr below, so a sentinel the agent reflects into
     * its own output is covered too.
     */
    if (mode === "inject") { env[entry.name] = value; continue; }
    // `run-file`: the value lands in the per-run directory this process already
    // makes for the spool and already removes on exit, so its lifetime is the
    // run's by construction rather than by a cleanup somebody has to remember.
    // The variable carries the PATH, which is the convention every tool that
    // wants a secret from a file already reads (`_FILE`), and it means the
    // value itself is not in the environment of a process that may print it.
    const file = join(runFileKeys, entry.name);
    writeFileSync(file, value, { mode: 0o600 });
    /**
     * Both names, because the world has two conventions and neither is ours.
     *
     * `<NAME>_FILE` is the Docker-secrets shape, read by tools that normally
     * take the value in `<NAME>`. But a large family of tools already expects
     * a PATH in the plain variable — `KUBECONFIG`,
     * `GOOGLE_APPLICATION_CREDENTIALS`, `AWS_SHARED_CREDENTIALS_FILE` — and
     * for those, `KUBECONFIG_FILE` is a name nothing reads.
     *
     * Found by running `kubectl` against it rather than reasoning about it:
     * the file was there and correct, and the variable it was announced under
     * was one kubectl has never heard of.
     *
     * Setting both costs nothing and leaks nothing: in `run-file` mode the
     * value is deliberately not in the environment, so both variables hold a
     * path and neither holds a secret.
     */
    env[entry.name] = file;
    env[`${entry.name}_FILE`] = file;
  }
  return resolved;
}

// Home and tmp overrides follow key delivery, as they did in the inline setup.
function prepareRunHome({ config, role, env, runTmp, observe }) {
  /**
   * Isolated mode: point the toolchain at a home of this role's own.
   *
   * Granting `~/.claude` to every role is what made "its own folders" only
   * true of the repo. A CLI that keeps session state — or a token — under the
   * real home put it somewhere every other role could read and write.
   *
   * The XDG variables are set as well as HOME, because a tool that reads
   * `XDG_CACHE_HOME` directly would otherwise still land in the real one, and
   * that failure is silent: the run works and the isolation does not.
   */
  // Only the `home` level moves HOME. `credentials` closes the places
  // credentials live and leaves the home where it is — which is what keeps the
  // agent logged in, since on macOS its credential is in the login keychain and
  // the keychain is found through HOME.
  if (config.isolate === "home" || config.isolate === true) {
    const home = roleHome(config, role);
    for (const d of [home, join(home, ".config"), join(home, ".local", "share"),
                     join(home, ".local", "state"), join(home, ".cache"), join(home, "tmp")])
      mkdirSync(d, { recursive: true });
    env.HOME = home;
    env.XDG_CONFIG_HOME = join(home, ".config");
    env.XDG_DATA_HOME = join(home, ".local", "share");
    env.XDG_STATE_HOME = join(home, ".local", "state");
    env.XDG_CACHE_HOME = join(home, ".cache");
    env.TMPDIR = join(home, "tmp");
    // zsh writes its heredocs to $TMPPREFIX, not $TMPDIR, and defaults it to
    // /tmp/zsh — which the role cannot write. Every heredoc in every zsh script
    // failed with the role's own tmp a directory away (measured by an orchestrator running zsh scripts).
    env.TMPPREFIX = join(home, "tmp", "zsh");
  }
  env.TMPDIR = runTmp;
  env.CLAUDE_CODE_TMPDIR = runTmp;
  // zsh writes heredocs to $TMPPREFIX (default /tmp/zsh), not $TMPDIR: see
  // the isolated-home note above. Same answer for every run now.
  env.TMPPREFIX = join(runTmp, "zsh");
  delete env.CLAUDE_TMPDIR;
  if (observe) env.SEISIN_OBSERVE = "1";
}

// Do not pass resolved keys or env to closing: it needs audit/output state.
// statusOf reads live signal state after the drains, not a snapshot at exit.
async function finishRun({
  config, role, runLabel, trace, audit, denials, brokerLog, sandbox,
  cleanup, take, before, notify, statusOf, outStream, errStream,
}, code, signal) {
  // The exit code is the child's, and the output has to be all the way out
  // before we leave. Both halves were wrong once and neither was loud:
  //
  //   - Calling exit() the moment the child exits discards whatever is still in
  //     the redaction stream, so the command looks like it produced nothing.
  //   - Waiting for `finish` but subscribing AFTER it fired left nothing to call
  //     exit: first the process drifted out with status 0 (every failure
  //     reported as a success), later the 2-second guard below caught it and
  //     every keyed run paid two seconds. `finished()` has no such window.
  //
  // Keep a real timer (not unref'd, or it cannot save anything) as the ceiling.
  // Drain and record before cleanup removes the run's broker log and keys.
  // The notice rides on what you are already looking at. A queue nobody opens
  // is not human-in-the-loop, and this is the terminal that just showed you
  // the denial — so it goes to stderr, beside it, not into the agent's stdout
  // where a pipeline would swallow it.
  // Close the spool before reading the queue: a line the hook sent on the
  // agent's last turn may still be in flight, and reporting a queue that is
  // one entry behind is how a request goes unnoticed for a day.
  audit.close();
  // Same reason, one layer further out: the kernel writes its line through a
  // separate process, so the last denial of a run can still be in flight
  // here. This is the only wait the mechanism adds and it is per run — it
  // returns as soon as the stream goes quiet, so a run that was denied
  // nothing pays a tick.
  await denials.close({ drain: DRAIN_MS });
  // Before the directory goes: the hosts the sandbox's broker refused.
  for (const d of brokerDenials(brokerLog))
    append(logPath(config.root), { role, run: runLabel, ...trace, tool: "broker", source: sandbox.name, action: "connect",
      kind: "network", target: d.target, verdict: "denied", owners: [], reason: d.reason, times: d.times });
  // The last line of the run: what it counted, so a reader can tell a run
  // that ended from one whose tail is missing (a log cut short, or a seisin
  // killed before it got here), and see the denials that left no line of
  // their own — another run's, unattributed, or past the hook's cap. A
  // launcher that keeps this line's hash outside the state dir can tell, later,
  // that nothing after it was cut (docs/log.md).
  {
    const d = denials.stats ?? {};
    const h = take.stats ?? {};
    append(logPath(config.root), { event: "run-end", role, run: runLabel, ...trace,
      exit: code ?? null, ...(signal ? { signal } : {}),
      kernel: { attributed: d.attributed ?? 0, foreign: d.foreign ?? 0, unattributed: d.unattributed ?? 0,
        dropped: d.dropped ?? 0, recovered: d.recovered ?? 0 },
      hook: { lines: h.hookLines ?? 0, capped: h.hookCapped ?? 0 } });
  }
  // The run made this directory, so the run removes it.
  cleanup();

  // Say what was dropped rather than only what was kept. A filter nobody can
  // see is indistinguishable from a monitor that is not working, and this one
  // drops the majority of what the kernel says on a busy run.
  // Only when something was actually recorded. A run where every denial was
  // filtered out has nothing to contextualise, and `0 recorded, 1 outside the
  // policy's paths` is a line that answers a question nobody asked — the
  // counts exist to explain a filter, not to announce that one ran.
  const { attributed, dropped, recovered, recoverMs, recoverError } = denials.stats;
  // The one loss the filter above does not explain: the live stream could not
  // keep up and threw lines away before seisin saw them. The boundary held;
  // the record did not, until the run read its own window back from the stored
  // log (recoverDenials). Both written down: how much the stream lost, and
  // whether the stored log closed the gap — a recovery that failed is the
  // case where denials really are missing, and the only one worth a warning.
  if (dropped) {
    append(logPath(config.root), { event: "log-dropped", role, run: runLabel, ...trace, batches: dropped });
    append(logPath(config.root), { event: "log-recovered", role, run: runLabel, ...trace,
      recovered, ms: recoverMs, ...(recoverError ? { error: recoverError } : {}) });
    if (recoverError)
      err(`${C.yellow}seisin: the system log dropped ${dropped} batch(es) of messages during this run, and reading ` +
          `them back failed (${recoverError}): kernel denials may be missing from the log and the queue. ` +
          `\`seisin check --system-log\` says what is flooding it.${C.off}\n`);
    else
      err(`${C.dim}seisin: the live system log dropped ${dropped} batch(es); ${recovered} denial(s) recovered ` +
          `from the stored log in ${(recoverMs / 1000).toFixed(1)} s.${C.off}\n`);
  }
  const { offPolicy, walks, probes, canaryProbes, atomic, browsers } = take.stats;
  // A browser that died at start on its Mach rendezvous: the crash the agent
  // saw does not say why, and this is the line that does.
  for (const b of browsers)
    err(`${C.yellow}seisin: ${role} started ${b} and the sandbox denied the Mach service it registers at start, so it ` +
      `exited. Add browsers = ["${b}"] to [roles.${role}] in seisin.toml (docs/browsers.md).${C.off}\n`);
  // A save refused at its temporary file, beside a file this role may write:
  // the file was not saved, and nothing was queued because there is nothing
  // to grant (the temporary name changes every time). Said whether or not
  // anything else was recorded, because the agent's error said neither.
  if (atomic.length) {
    const files = [...new Set(atomic)];
    err(`${C.yellow}seisin: ${files.length} file(s) ${role} may write were not saved: the save's temporary file beside ` +
        `${files.slice(0, 3).join(", ")}${files.length > 3 ? ` and ${files.length - 3} more` : ""} was denied ` +
        `(Claude Code's Edit and Write). \`seisin check ${role}\` says whether a grant can fix it.${C.off}\n`);
  }
  // The canary's probe is the boundary answering, not something to report.
  const recorded = attributed - offPolicy - walks - canaryProbes;
  // The summary reads the log, so the hook's and the broker's denials count too: on
  // Linux, where the kernel watcher attributes nothing, they are all there is.
  let summary = null;
  try { summary = runSummary(config, role, runLabel); } catch {}
  if (summary && recorded <= 0) err(summary);
  if (recorded > 0) {
    // What this run was denied, in the words every screen uses (attention.js):
    // what is the boundary working said in one line, and only what needs a
    // person spelled out, with the command that says more. A count alone told
    // nobody whether to do anything; most people who sandbox an agent learn
    // what it was refused here, in this terminal, and nowhere else.
    err((summary ?? `${C.dim}seisin: ${recorded} kernel denial(s) recorded${C.off}\n`) +
        (walks || offPolicy
          ? `${C.dim}seisin: ${[walks && `${walks} directory scan(s)`, offPolicy && `${offPolicy} outside the policy's paths`].filter(Boolean).join(", ")} not counted${C.off}\n`
          : "") +
        // The caller's own probes: denied as it asked, and nothing to grant.
        (probes ? `${C.dim}seisin: ${probes} of them expected by the caller (--expect-denied) — nothing queued${C.off}\n` : ""));
  }

  // Only what this run added, with the numbers `grant` takes, and one line
  // for the rest. The whole queue after every run buried the new request
  // under the ones already seen; nothing new, nothing said.
  const queue = queueOf(config);
  const added = queue.map((q, i) => ({ ...q, n: i + 1 })).filter((q) => !before.has(q.key));
  if (added.length) err(renderAdded(added, queue.length - added.length));
  const failed = await notify.settle();
  if (failed.length) err(`${C.yellow}seisin: could not notify about a new request (${failed[0]})${C.off}\n`);
  // One more turn of the loop, so a signal that arrived with the child's exit
  // has run its handler before the status is decided.
  await new Promise((r) => setImmediate(r));
  const status = statusOf(code, signal);
  if (!outStream) return process.exit(status);
  // `finished()` and not `once("finish")`, because the event is usually over
  // before this line runs: `child.stdout.pipe(outStream)` ends the redactor
  // itself when the child's stdout closes, so the listener was attached to an
  // event that had already fired and the 2-second guard was the only way out.
  // Every run with a key paid it — measured 3.0 s against 1.2 s without keys.
  // `finished()` settles at once for a stream that is already done.
  //
  // The guard is for a descendant that holds the child's pipes open, not for a
  // reader that is behind: with output still queued for the reader, exiting at
  // 2 s cut what a slow one received, measured at 65536 of 100016 bytes.
  let guard;
  const giveUp = () => {
    if (process.stdout.writableLength || process.stderr.writableLength) guard = setTimeout(giveUp, 2000);
    else process.exit(status);
  };
  guard = setTimeout(giveUp, 2000);
  // A child's exit is not its pipes' EOF. Let pipe() end the redactors
  // after the remaining stdout/stderr arrives; ending them here lost that
  // output. The guard still bounds a descendant that keeps a pipe open.
  await Promise.all([finished(outStream), finished(errStream)]).catch(() => {});
  clearTimeout(guard);
  await drained();
  process.exit(status);
}

/** Where `name` resolves on `path`, absolute, or null. */
function whichOn(name, path) {
  if (!name) return null;
  if (name.includes("/")) return existsSync(name) ? resolve(name) : null;
  for (const d of (path ?? "").split(delimiter)) if (d && existsSync(join(d, name))) return join(d, name);
  return null;
}

/** Is `name` a program the role can start with this PATH? */
function onPath(name, path) {
  if (!name) return false;
  if (name.includes("/")) return existsSync(name);
  return (path ?? "").split(delimiter).some((d) => d && existsSync(join(d, name)));
}
