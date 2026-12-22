/**
 * Turns one role into a settings file for @anthropic-ai/sandbox-runtime.
 *
 * The schema is not guessed: it was read off the installed package and checked
 * against the real binary. Two things it taught us, both load-bearing here:
 *
 *   1. `network` and `filesystem` are top level. They are NOT nested under a
 *      `sandbox` key — that shape belongs to Claude Code's settings.json, which
 *      is a different file with a similar vocabulary. Mixing them up produces a
 *      config that parses as empty and denies everything.
 *   2. Every field is required. Leaving out `network.deniedDomains` or
 *      `filesystem.denyWrite` makes the runtime refuse to start rather than fall
 *      back to its defaults. Emitting the whole object removes that class of
 *      error, which is most of what this file is for.
 */
import { unknownRole } from "./suggest.js";
import { privateDir } from "./config.js";
import { existsSync, mkdirSync } from "node:fs";
import { join, dirname } from "node:path";
import { homedir } from "node:os";
import { STATE_DIR, CONFIG_NAME } from "./layout.js";
import { entriesOf, injectKeysOf } from "./keys.js";
import { enforcedNeverWrites } from "./owners.js";
import { realAncestor } from "./paths.js";
import { denyFor } from "./surface.js";
import { runsRootOf, SETTINGS_NAME, TMP_NAME } from "./rundir.js";
import { FIFO_SUFFIX } from "./spool.js";
import { machOf } from "./browsers.js";
import { territoryReads, outlastAllows, dataRoots, keptFor } from "./territory.js";
import { seccompDir } from "./sandboxes/srt.js";
import {
  SOCKET_MAX, isLink, realOrSelf, expand, homeFits, roleHome, roleHomeRoot,
  CREDENTIAL_HOMES, credentialHomes, accountHome, toWritePath, writePathsOf, otherAgentsCredentials,
} from "./grants.js";

// Re-exported: these were srt-settings.js's exports before grants.js existed, and
// callers (the CLI, the tests, anyone embedding seisin) import them from here.
export {
  expand, homeFits, roleHome, roleHomeRoot, CREDENTIAL_HOMES, RUNTIME_WRITES,
  AGENTS, AGENT_HOMES, AGENT_CREDENTIALS, agentOf,
} from "./grants.js";


/**
 * `local_ports`, as the allowlist entries that let the proxy dial them.
 *
 * Why the proxy and not the kernel. The kernel profile has exactly two answers
 * for loopback: nothing, or `localhost:*` (`allowLocalBinding`), and the runtime
 * exposes no third. The proxy is the one component that sees a destination
 * port, and it already takes `host:port` entries. It refuses loopback unless
 * the literal and port are listed, which is the property this relies on: 9000
 * stays refused when 8001 is open. Measured, 2026-09-23: curl, Node's fetch
 * and Python's urllib reach a listed port and get "Connection blocked by
 * network allowlist" on an unlisted one.
 *
 * All three spellings, because a client says whichever it says.
 */
export function localPortDomains(ports = []) {
  return (ports ?? []).flatMap((p) => [`localhost:${p}`, `127.0.0.1:${p}`, `[::1]:${p}`]);
}

/**
 * What the runtime puts in NO_PROXY, minus loopback.
 *
 * The runtime always exempts localhost from the proxy, so a client talks to
 * 127.0.0.1:8001 directly — and the kernel, which has no port list, refuses
 * it. For a role with `local_ports` the exemption is taken back, so loopback
 * goes through the proxy, where the port list is. Only for those roles: for
 * every other role loopback is refused either way and nothing changes.
 *
 * Kept in step with sandbox-utils.js of the pinned runtime by a test.
 */
export const NO_PROXY_WITHOUT_LOOPBACK = "169.254.0.0/16,10.0.0.0/8,172.16.0.0/12,192.168.0.0/16";

/**
 * The command a role runs, with loopback routed through the proxy when it
 * has `local_ports` and the sandbox is sandbox-runtime.
 *
 * An `env` in front and not a variable in the environment seisin passes: the
 * runtime sets NO_PROXY itself, after seisin's environment, so the only place
 * that wins is inside the sandbox. Clients that ignore HTTP_PROXY — a MySQL driver,
 * Chromium, which exempts loopback on its own — still get refused. They need
 * to be pointed at the proxy, or the port needs `local_binding`, which opens
 * every port.
 */
export function loopbackVia(role, cmd, sandbox = "srt") {
  // tartaros holds the port list in the kernel's profile itself: a listed port
  // is reached directly, any other refused, and its own NO_PROXY already exempts
  // loopback. Its egress broker, made to carry loopback as a forward proxy, cut
  // POST bodies (measured on 0.1.0-alpha.7: curl got no answer, and Claude Code
  // retried until ECONNRESET), so under it the route is left as it sets it.
  if (!role?.localPorts?.length || sandbox === "tartaros") return cmd;
  return ["env", `NO_PROXY=${NO_PROXY_WITHOUT_LOOPBACK}`, `no_proxy=${NO_PROXY_WITHOUT_LOOPBACK}`, ...cmd];
}

/** The temp directory sandbox-runtime grants every sandbox it starts. See settingsFor. */
export const SHARED_TMP = { darwin: ["/tmp/claude", "/private/tmp/claude"], linux: ["/tmp/claude"] };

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
 *
 * Here, and not in commands/run.js, because `check` asks the same question: a
 * run always gets one writable root, even for a role that writes nothing, and
 * tartaros refuses settings without any (its preflight, since 0.1.0-alpha.36,
 * which `explain` runs too). `theRun.tmp` makes the directory; check passes one
 * that only names it.
 */
export function runTmpFor({ config, role, theRun, observe, agent }) {
  const granted = writePathsOf(config, config.roles[role], { observe, agent });
  const writable = (p) => !!p && [p, realOrSelf(p)].some((q) =>
    granted.some((g) => q === g || q === realOrSelf(g) || q.startsWith(g + "/") || q.startsWith(realOrSelf(g) + "/")));
  const isolatedHome = config.isolate === "home" || config.isolate === true;
  const runTmp = [process.env.CLAUDE_CODE_TMPDIR,
    isolatedHome ? join(roleHome(config, role), "tmp") : process.env.TMPDIR].find(writable);
  return runTmp || theRun.tmp();
}

/**
 * The settings one role gets.
 *
 * `spool` is the path of the parent's audit socket, when a parent is holding
 * one. It is granted by path so the hook can report what it decided without
 * the repo's state directory being writable from inside — see spool.js. With
 * no parent there is nothing to grant and nothing to reach.
 *
 * `agent` is what the run's command runs — `agentOf(cmd)`, or `--agent`. It
 * decides which agent's home is scratch for this run and whose sign-in files
 * are closed to it. Left out (check, console, explain: no command), the
 * settings are the most the role can get, which is every agent's home.
 */
export function settingsFor(config, roleName, spool = null, observe = false, { agent, program, tmp, forRun = false } = {}) {
  const role = config.roles[roleName];
  if (!role) throw unknownRole(config, roleName);
  refuseClaudeGrant(role, roleName);

  const abs = (p) => (p.startsWith("/") ? p : join(config.root, p));
  // "credentials" closes the places credentials live; "home" does that and
  // gives the role a home of its own. Only the second one needs a new HOME,
  // and only the second one signs every CLI in the sandbox out. See config.js.
  //
  // `true` is normalised here as well as in the config reader, because a caller
  // embedding the library builds this object itself and `isolate: true` has
  // meant "home" since before there was a second level.
  const level = config.isolate === true ? "home" : config.isolate;
  const shielded = level === "credentials" || level === "home";
  const isolated = level === "home";
  /**
   * `sandbox-runtime` silently makes these writable as conveniences even when
   * they are absent from `allowWrite`. That gives every role a shared host
   * directory outside its territory. A denyRead makes the runtime drop its
   * implicit grant; denyWrite also wins over Seisin's explicit `~/.claude`
   * runtime scratch grant for the nested debug directory.
   *
   * On macOS both are named whether they exist or not: the profile is a set of
   * patterns, and a missing directory costs nothing. On Linux only the ones
   * that exist are. bubblewrap denies a missing path by placing something on
   * the host for the length of the run, in the user's home, where other tools
   * see it — and a run that is killed leaves it behind. So a missing one is
   * either not needed or made first:
   * - its parent is not one a role may write (`~/.npm`): nothing can create
   *   it inside the sandbox, and there is nothing to deny;
   * - its parent is (`~/.claude`, the runtime scratch every role gets): a role
   *   could create it, so it is created here, outside the sandbox, and denied like
   *   any directory that exists. It is the directory Claude Code itself logs
   *   to; making it empty changes nothing for anyone.
   */
  const scratch = writePathsOf(config, config.roles[roleName] ?? { name: roleName, writes: [] }, { agent });
  // `~/.npm/_logs` is left alone where the policy already gives the role the
  // folder around it: a launcher that runs each agent with a home of its own
  // (HOME = the run's home, in `[runtime] writes`) had every npm log refused
  // there — 63 runs in three days of one pilot — for a folder nobody shares.
  const grantedAround = (p) => scratch.some((w) => p.startsWith(w.endsWith("/") ? w : w + "/"));
  const runtimeConvenience = ["~/.npm/_logs", "~/.claude/debug"]
    .map(expand)
    .filter((p, i) => i !== 0 || !grantedAround(p))
    .filter((p) => process.platform !== "linux" || existsSync(p) || madeFirst(p, scratch));
  /**
   * The runtime's own temp directory, shared by every sandbox on the machine.
   *
   * sandbox-runtime grants `/tmp/claude` to every sandbox it starts, outside
   * any allowWrite and "never left out", and hands it to the child as TMPDIR.
   * Every Claude Code session on the machine keeps its own temp files there
   * too, so a confined role could write beside them — caches, locks — with
   * nothing in the policy saying so (measured: `echo x > /tmp/claude/…` from
   * a role with `read = "territory"` and no scratch, rc=0). Only a denyWrite
   * takes it back. The run gets a temp directory of its own instead
   * (`tmp`, passed in, through CLAUDE_CODE_TMPDIR in commands/run.js), so
   * nothing the runtime does needs the shared one.
   */
  const sharedTmp = SHARED_TMP[process.platform === "linux" ? "linux" : "darwin"]
    .filter((p) => process.platform !== "linux" || existsSync(p) || madeFirst(p, scratch));

  if (isolated) refuseHomeTooDeep(config, roleName);

  const home = isolated ? roleHome(config, roleName) : null;
  const denyRead = [];
  const allowRead = [];
  denyRead.push(...runtimeConvenience);

  // Every declared directory is denied, then each key the role names is
  // re-allowed. A key written without a directory resolves against the first
  // one, which keeps the ordinary single-directory config short.
  const dirs = config.keyDirs ?? [];
  denyRead.push(...keyDirDenies(dirs, abs));

  /**
   * Isolated mode also narrows what a role may READ, which the ordinary mode
   * does not touch at all.
   *
   * By default the model is "read anything except the declared key
   * directories", and that is a real limit worth saying out loud: `~/.ssh`,
   * `~/.aws`, `~/.npmrc`, `~/.config/gh/hosts.yml` and `~/.kube/config` are all
   * ordinary readable files to every role unless they happen to sit under a
   * key directory. For agents you run yourself that is a reasonable trade —
   * they need to read the machine to work. For anything you would not trust,
   * it is the whole game.
   *
   * These are denies rather than an allowlist on purpose. A default-deny read
   * set has to enumerate every library, interpreter and cache a toolchain
   * touches, gets one wrong, and fails as an unexplainable crash inside the
   * agent. Naming the places credentials actually live is narrower than the
   * ideal and it is a boundary that holds up in practice.
   *
   * For agents you would not trust there is `[runtime] read = "territory"`,
   * below: not that allowlist, but its useful half — the places data lives are
   * denied, the system stays readable, and what a toolchain needs from a home
   * is declared and checked before the run. decisions.md has both halves.
   */
  if (shielded) denyRead.push(...credentialHomes(writePathsOf(config, role, { observe, agent })));

  /**
   * The other agents' sign-in, closed to this run both ways. See AGENT_HOMES
   * in grants.js. Under `isolate = "home"` the agent signs in inside the role's
   * own home, so that is where the files are looked for too.
   *
   * On Linux only the ones that exist: bubblewrap would otherwise put a file
   * where the agent will later want to write its own. The directory around a
   * missing one is not this run's to write (it is another agent's home), so
   * nothing in the run can create it either — except under `isolate = "home"`,
   * where the whole role home is writable and a missing one stays creatable.
   */
  const notMine = [...new Set([isolated ? roleHome(config, roleName) : homedir(), accountHome()])]
    .flatMap((h) => otherAgentsCredentials(agent, h))
    .filter((p) => process.platform !== "linux" || existsSync(p));
  denyRead.push(...notMine);

  /**
   * `~/.claude` and `~/.codex` are closed only at the `home` level, and the
   * difference is the whole reason the two levels exist.
   *
   * They hold a session, so closing them is right when each role is meant to be
   * a separate identity. But on macOS the agent's credential is not in there at
   * all — it is in the login keychain, reached through `$HOME`. At the
   * `credentials` level HOME is untouched, so the agent stays logged in and
   * every role shares that one session, exactly as they already do today.
   * Closing these two here would cost the session without buying the
   * separation, which is the worst of both.
   */
  if (isolated) {
    denyRead.push(...["~/.claude", "~/.codex"].map(expand));
    // And the other roles' homes. Giving each role its own HOME closed writing
    // between them and left reading wide open — so `a` could read the session
    // token `b`'s CLI had just written. Worse, the audit page said this was
    // closed, because the only thing measured was the write.
    //
    // Same shape as the key directories: deny the parent, allow your own.
    denyRead.push(realOrSelf(roleHomeRoot(config)));
    allowRead.push(realOrSelf(home));
  }
  allowRead.push(...keyFileReads(role, dirs, abs));

  const runs = runsRootOf(spool);
  const isFifo = spool?.endsWith(FIFO_SUFFIX) === true;
  if (runs) {
    const { deny, allow } = runDirReads(runs, spool, tmp);
    denyRead.push(...deny);
    allowRead.push(...allow);
  }

  /**
   * Other roles' private folders: denied to read and to write, whatever this
   * role's territory says and in either read mode.
   *
   * Deny-only, and never an allow for the owner: the owner reaches its folder
   * the way it reaches the rest of its territory, and nobody else gets an
   * allow anywhere near it. That is the shape that holds on both platforms —
   * an allow around a deny is re-emitted after it on macOS, and a read allow
   * is mounted over the writable mounts on Linux (territory.js).
   *
   * On Linux the folder is made first when it is missing: bubblewrap denies a
   * missing path by putting something on the host in its place, and the owner
   * would find a file where its folder should be. It is the owner's territory,
   * so an empty folder there is what the policy already says. Only for a run
   * (`forRun`, passed by `seisin run`): check, explain and the console ask for
   * these settings too, and they write nothing to disk. For them a missing
   * folder on Linux is left out — there is no run for it to be denied in.
   */
  const shut = othersPrivate(config, roleName, abs, { make: forRun });
  denyRead.push(...shut);

  const allowWrite = [
    // Observing means the kernel stops refusing, because otherwise there is
    // nothing to observe. `--observe` used to relax only the hook, so the
    // sandbox denied the write anyway and the banner said "nothing denied"
    // over a transcript of denials — and `init --from-observations` builds
    // a policy out of that transcript. It would read "the agent needs
    // nothing outside its territory", which is the opposite of the truth.
    //
    // The repo, and only the repo. Everything in denyWrite below still
    // holds: the config, the state directory and the key directories stay
    // shut even here, because observing is not a reason to hand over the
    // paperwork of the confinement.
    // One function answers "what may this role write" for the settings and
    // for surface.js, which needs the union over every role. Two copies of
    // that arithmetic would be two answers the day one of them changes.
    ...writePathsOf(config, role, { observe, agent }),
    ...(isFifo ? [spool] : []),
    ...(tmp ? [tmp] : []),
  ];

  if (config.read === "territory") {
    const { deny, allow } = territoryFor(config, role, { observe, agent, program, allowWrite, denyRead, allowRead });
    denyRead.push(...deny);
    allowRead.push(...allow);
  }
  // The key directory inside a repo that is now an allow: see outlastAllows.
  const spelt = config.read === "territory" && process.platform === "darwin"
    ? outlastAllows(denyRead, allowRead, realAncestor) : denyRead;

  const allowedDomains = role.localPorts?.length
    ? [...(role.network ?? config.allowedDomains ?? []), ...localPortDomains(role.localPorts)]
    : role.network ?? config.allowedDomains;
  const { credentials, tlsTerminate } = injectSettings(config, role, allowedDomains);

  return {
    network: {
      // `local_ports` rides the same allowlist as the domains: the runtime's
      // proxy is the one place that sees the destination PORT. See loopbackVia.
      // Without ports the value is passed through untouched, `undefined` included: that
      // is how a config with no network list has always read, and a spread would throw.
      allowedDomains,
      deniedDomains: [],
      // `[network] deny_addresses`: what an allowed name may not resolve to, on
      // top of the runtime's own loopback / link-local / metadata set. Left out
      // when empty, so a policy without it emits the settings it always did.
      ...(config.deniedAddresses?.length ? { deniedResolvedAddresses: config.deniedAddresses } : {}),
      /**
       * `inject` keys terminate TLS, because substituting a header needs reading
       * it. Only the hosts that carry a masked credential are terminated; every
       * other allowed domain is excluded, so the MITM is as narrow as the policy
       * lets it be. A wildcard allow that covers an inject host is terminated
       * whole — srt cannot terminate one host out of `*.x` — and `check` says so.
       */
      ...(tlsTerminate ? { tlsTerminate } : {}),
      // Exactly one socket: the parent's audit spool, when there is a parent.
      // Granted by path, not by turning unix sockets on.
      allowUnixSockets: spool && !isFifo ? [spool] : [],
      // Per role, `local_binding = true`. Off by default: listening is a
      // capability, and most roles never need it.
      allowLocalBinding: role.localBinding === true,
      // `browsers = ["chromium"]`: the Mach services the browser's own
      // processes look up to find each other, by prefix (browsers.js). The
      // register half has no field here; srt-mach.mjs adds it.
      ...(machOf(role).lookup.length ? { allowMachLookup: machOf(role).lookup.map((p) => `${p}*`) } : {}),
    },
    filesystem: {
      denyRead: spelt,
      allowRead,
      allowWrite,
      /**
       * The confinement's own paperwork, never writable — not even by a role
       * that was granted the whole repo.
       *
       * `writes = ["**"]` is a reasonable thing to write for a solo agent, and
       * it used to hand that agent its own policy file: rewrite seisin.toml,
       * get a wider territory on the next run. Measured against the real
       * kernel, not reasoned about. denyWrite wins over allowWrite in the
       * profile, so this holds however wide the territory gets.
       *
       * The key directories are already unreachable through denyRead — the
       * runtime turns a read-denied path into an unlink/create denial too — but
       * they are named here as well, because relying on that coupling is
       * relying on someone else's implementation detail staying put.
       */
      denyWrite: [
        ...runtimeConvenience,
        ...sharedTmp,
        ...notMine,
        /**
         * The role's own subtractions, `never_writes`.
         *
         * Here and not as a hole cut out of allowWrite, because the profile
         * cannot cut holes: it grants prefixes and denies prefixes, and a deny
         * wins over any grant however wide. That is the property the key is
         * built on, and the same one the entries below rely on.
         */
        ...enforcedNeverWrites(config, role)
          .map((g) => abs(toWritePath(g, "never_writes")))
          // Both spellings: the one written and the one the kernel will meet.
          // With a symlink on the way (`app/data -> store`) the write lands on
          // `store/…`, and a deny on the written path alone let it through —
          // measured by the review of 2026-09-22 (rc=0, file created).
          .flatMap((p) => { const r = realAncestor(p); return r === p ? [p] : [p, r]; }),
        /**
         * Everything the parent reads or executes, and every file that tells a
         * program outside the sandbox what to run — the policy, `.seisin/`, the key
         * directories, the key providers, `file://` targets, programs on PATH
         * installed where a role writes, and each project's hooks and settings.
         * One list with a reason per entry, built in surface.js, which says why
         * each member of the family is on it. `seisin check` prints it.
         */
        ...denyFor(config, role, { observe }).map((e) => e.path),
        ...shut,
        // The audit socket, and the directory holding it. Denying only the
        // socket left `mv /tmp/seisin-xxxx /tmp/gone` as a way to take the
        // channel out without ever touching the file that was protected.
        // Connecting is `network-outbound` and both of those are
        // `file-write-unlink`, so denying them leaves the first working.
        // And the root all runs live under, so no role can put a symlink where
        // the next run will write its settings and keys.
        // A FIFO channel (Linux) is written, so it is granted below and only
        // its directory is denied here: the role writes lines into it and can
        // neither remove it nor put anything beside it (measured in Docker).
        ...(spool ? [...(isFifo ? [] : [spool]), dirname(spool), ...(runs ? [runs] : [])] : []),
      ],
    },
    /**
     * `trustd = true`: the one Mach service TLS needs on macOS for tools that
     * verify through the Security framework — Go before 1.27 (gh, kubectl,
     * terraform) and every Dart/Flutter. The runtime ships it as
     * `enableWeakerNetworkIsolation` and warns it is an exfiltration path:
     * trustd fetches, outside the sandbox, the URLs a certificate carries. Per role
     * and off by default, so the answer is written next to the role that needs it.
     */
    ...(role.trustd === true ? { enableWeakerNetworkIsolation: true } : {}),
    /**
     * Masked credentials: the real value reaches the runtime's own environment
     * (run.js), never the sandbox, which sees `fake_value_…`. `mode: "mask"`
     * and the per-credential `injectHosts` are all that is emitted — no
     * `extract`, `decode`, files or `awsPairs`, and never `allowPlaintextInject`,
     * which over HTTPS carries the sentinel and so is deny with extra steps.
     * An AWS pair under its usual names (AWS_ACCESS_KEY_ID, AWS_SECRET_ACCESS_KEY)
     * is paired by the sandbox itself and re-signed (srt; tartaros from
     * 0.1.0-alpha.18).
     */
    ...(credentials ? { credentials } : {}),
  };
}

/** A project's `.claude` is read by Claude Code outside the sandbox, so no role is granted it. */
function refuseClaudeGrant(role, roleName) {
  const claudeGrant = role.writes.find((g) => /^(?:\.\/)?\.claude(?:\/|$)/.test(g));
  if (claudeGrant)
    throw new Error(
      `roles.${roleName}.writes includes "${claudeGrant}", but a project's .claude cannot be granted.\n` +
      "  Claude Code reads its settings and hooks outside the sandbox. Remove this territory; " +
      "a broad territory such as ** keeps working with .claude protected.",
    );
}

/**
 * Refuse before the runtime does, because the runtime's refusal says nothing.
 *
 * With an isolated home too deep for the socket the runtime puts inside it,
 * `srt` dies on `listen EINVAL: invalid argument` and a path — no role, no
 * mention of `isolate`, nothing a reader could act on. This is the same
 * failure seisin already documents in spool.js, reached from the other side.
 */
function refuseHomeTooDeep(config, roleName) {
  const room = homeFits(config, roleName);
  if (room < 0)
    throw new Error(
      `\`isolate = true\` cannot hold role "${roleName}" here: its home leaves ` +
      `${-room} byte(s) too little for the runtime's socket, and a unix socket path ` +
      `is capped near ${SOCKET_MAX} bytes.\n` +
      `  Shorten the role name, or run with a shorter TMPDIR.`,
    );
}

/**
 * The declared key directories, each one denied to read. One that is a
 * symlink is refused, because the sandbox enforces on the destination.
 */
function keyDirDenies(dirs, abs) {
  const out = [];
  for (const dir of dirs) {
    // A key *file* that is a symlink is refused below. The directory itself is
    // the same hole one level up: denyRead names the path as written, and the
    // runtime enforces on the destination — so `.secrets -> /tmp/elsewhere`
    // gives a deny that covers nothing and an allow that reaches out of the
    // repo. Refused rather than resolved, because a key directory that is not
    // where it says it is has nothing to gain from being clever about.
    const here = abs(dir);
    // lstat on the directory itself, not a comparison of resolved paths: on
    // macOS /var is a link to /private/var, so a repo under a temp directory
    // would fail this check for an ancestor it does not control.
    if (isLink(here))
      throw new Error(
        `[keys] dir "${dir}" is a symlink to ${realOrSelf(here)}.\n` +
        `  The sandbox enforces on the destination, so the deny would not cover what the ` +
        `allow reaches. Point [keys] dir at the real location instead.`);
    out.push(here);
  }
  return out;
}

/**
 * Only a key that IS a file becomes a read grant.
 *
 * A reference has no path, so there is nothing here to allow: it is resolved
 * by the parent before the sandbox starts and handed over as an environment
 * variable or as a file in the run directory. See keys.js. Filtering here rather than
 * upstream keeps the two kinds from having to know about each other — the
 * settings this function emits are still, entirely, about the filesystem.
 */
function keyFileReads(role, dirs, abs) {
  const out = [];
  for (const entry of entriesOf(role).filter((e) => e.kind === "file")) {
    const key = entry.raw;
    const path = key.includes("/") ? abs(key) : abs(join(dirs[0] ?? ".", key));
    // A key has to live in a declared key directory. Without this check a
    // slash in the name made the path relative to the repo root instead, so
    // `keys = ["../.ssh/id_rsa"]` re-opened a read outside `.secrets` — which
    // is a read grant written in the one list nobody reads twice, because
    // everything in it is supposed to be a key.
    // Resolved, not compared as text. The sandbox enforces on the destination
    // of a symlink — the same property that made a `/tmp` grant grant nothing —
    // so `.secrets/github-token.txt -> ~/.ssh/id_rsa` is a read grant on the
    // ssh key, written in the one list nobody audits twice. Measured: the read
    // succeeded through the link and through the real path.
    const real = realOrSelf(path);
    const inside = dirs.some((d) => {
      const root = realOrSelf(abs(d));
      return real === root || real.startsWith(root.endsWith("/") ? root : root + "/");
    });
    if (!inside)
      throw new Error(
        `keys = "${key}" for role ${role.name} resolves to ${real}, outside every [keys] dir ` +
        `(${dirs.join(", ") || "none declared"}).\n` +
        `${real === path ? "" : `  (it is a symlink: ${path} → ${real})\n`}` +
        `  A key must live in a declared key directory. To use another location, declare it: ` +
        `[keys] dir = ["${dirs[0] ?? ".secrets"}", "<the other one>"].`
      );
    out.push(path);
  }
  return out;
}

/**
 * Other runs' directories are unreadable; this run's is readable.
 *
 * Every run keeps its socket and `run-file` keys under one root (rundir.js),
 * and every role runs as the same user, so the directory mode protects
 * nothing between roles. Measured: one role read another's run-file key while
 * both ran. Same shape as the key directories: deny the parent, allow your own.
 */
function runDirReads(runs, spool, tmp) {
  const deny = [], allow = [];
  deny.push(runs);
  allow.push(dirname(spool));
  /**
   * And the temp directories runs are given when their role may write no
   * other (rundir.js, TMP_NAME): denied as a whole, this run's own allowed
   * back. Same shape again, and for the same reason — every run is the same
   * user, so a run could otherwise read what another left in its temp.
   */
  const tmps = join(dirname(runs), TMP_NAME);
  deny.push(tmps);
  if (tmp && (tmp === tmps || tmp.startsWith(tmps + "/"))) allow.push(tmp);
  /**
   * This run's settings are not this run's to read.
   *
   * They sit in the run's own directory, which the run reads for its run-file
   * keys, so they were readable from inside: a map of every path left open
   * and every one shut, handed to the process it confines. Not a defence on
   * its own — the policy has to be right either way — but there is no reason
   * to give an agent the list of doors to try. Named here, by the path
   * rundir.js writes them to, because they do not exist yet.
   */
  deny.push(join(dirname(spool), SETTINGS_NAME));
  return { deny, allow };
}

/**
 * `[runtime] read = "territory"`: the data roots are denied whole and what
 * this role needs is allowed back inside them. See territory.js for why
 * allowed back and no longer carved.
 *
 * Allowed back: the repo (key directories inside it stay denied by name,
 * above), what the role writes, and what it declares in `reads` and
 * `toolchain` — except where a deny above already covers it. A `reads`
 * entry under `~/.ssh` stays shut, as it did when the mode only denied.
 *
 * Not allowed back twice: what is already re-allowed above — this run's
 * directory, the role's own home, the key files.
 */
function territoryFor(config, role, { observe, agent, program, allowWrite, denyRead, allowRead }) {
  const reopened = allowRead.map(realOrSelf);
  const inReopened = (p) => { const r = realAncestor(p); return reopened.some((a) => r === a || r.startsWith(a + "/")); };
  // On Linux the runtime's apply-seccomp runs inside: see seccompDir.
  const seccomp = process.platform === "linux" ? seccompDir() : null;
  const keep = [...keptFor(config, role, { observe, agent, program }), ...(seccomp ? [seccomp] : [])]
    .filter((p) => !inReopened(p));
  const { deny, allow } = territoryReads(dataRoots(), keep, { writes: allowWrite, denied: [...denyRead] });
  return { deny, allow };
}

/**
 * A domain pattern covers a host — srt's rule, narrowed to what seisin needs.
 * `*` covers all; `*.base` covers any `x.base`; otherwise an exact, case-folded
 * match. Mirrors `matchesDomainPattern` in the runtime's domain-pattern.js;
 * written here rather than imported because seisin generates settings and does
 * not embed the library, and exported so `inspect/inject.js` shares the one
 * rule. Inject hosts are exact (config.js rejects a wildcard), so
 * this is only ever asked "does this allowedDomains pattern cover this host".
 */
export function coversHost(pattern, host) {
  const p = String(pattern).toLowerCase(), h = host.toLowerCase();
  if (p === "*") return true;
  if (p.startsWith("*.")) return h.endsWith("." + p.slice(2));
  return h === p;
}

/**
 * The `credentials` block and `tlsTerminate.excludeDomains` for a role's
 * `inject` keys, or `{}` when it has none. One `envVars` entry per credential,
 * `mode: "mask"` with its own `injectHosts`; TLS is terminated only for the
 * domains that carry one, every other allowed domain excluded. Throws when an
 * inject host is not reachable through the role's `allowedDomains` — a masked
 * credential aimed at a host the role cannot connect to is a policy mistake,
 * not a thing to emit silently.
 */
export function injectSettings(config, role, allowedDomains) {
  const inject = injectKeysOf(config, role);
  if (inject.length === 0) return {};
  const allowed = allowedDomains ?? [];
  for (const c of inject)
    for (const h of c.hosts)
      if (!allowed.some((p) => coversHost(p, h)))
        throw new Error(
          `roles.${role.name}: inject host ${h} (for ${c.name}) is not reachable.\n` +
          `  A masked credential is substituted only on egress to its host, and this role's ` +
          `network does not allow ${h}. Add it: [roles.${role.name}] network = ["${h}", …], ` +
          `or correct the host in inject_hosts.`);
  const credentials = {
    envVars: inject.map((c) => ({ name: c.name, mode: "mask", injectHosts: c.hosts })),
  };
  // Terminate a domain only if it carries an inject host; exclude the rest.
  const targets = inject.flatMap((c) => c.hosts);
  const excludeDomains = allowed.filter((d) => !targets.some((h) => coversHost(d, h)));
  return { credentials, tlsTerminate: { excludeDomains } };
}

/**
 * The private folders of every role but `roleName`, absolute, in both
 * spellings (as written and as the kernel meets it through a symlink).
 */
export function othersPrivate(config, roleName, abs = (p) => (p.startsWith("/") ? p : join(config.root, p)), { make = false } = {}) {
  const out = [];
  for (const r of Object.values(config.roles))
    if (r.name !== roleName)
      for (const entry of r.private ?? []) {
        const p = abs(privateDir(entry));
        if (process.platform === "linux" && !existsSync(p)) {
          if (!make) continue;
          try { mkdirSync(p, { recursive: true }); } catch { continue; }
        }
        const real = realAncestor(p);
        out.push(...(real === p ? [p] : [p, real]));
      }
  return out;
}

/** Creates `p` when its parent exists and a role may write there; says whether it now exists. */
function madeFirst(p, writable) {
  const parent = dirname(p);
  if (!existsSync(parent) || !writable.some((w) => parent === w || parent.startsWith(w + "/"))) return false;
  try { mkdirSync(p, { recursive: true }); return true; } catch { return false; }
}
