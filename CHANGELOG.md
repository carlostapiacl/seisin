# Changelog

What changed for someone who installs it. Every dated version below was published to npm,
except where it says otherwise; **Unreleased** is what the next one will contain, and gets its
date the day it is published. What changed in the repository between versions is in the git
history.

The config format may still move before `1.0`. When it does, `seisin check` says what
changed rather than failing on the old spelling.

## Unreleased

## 0.10.9 — 2026-12-22

- **Runs under tartaros 0.1.0-alpha.39.** On Linux a run walks its writable roots once instead of two or
  three times before the agent starts: the start-up warning is read off the run's own carve, and the carve
  reuses the plan's walk. With `TARTAROS_GUARD_STATS=1` in seisin's environment, the trust-handoff guard
  ends the run with one line on stderr saying how many calls it served and how long they took. Nothing
  changes in what a role may read or write.

## 0.10.8 — 2026-12-22

Measured on a Mac with a load average of 20 to 90 from other work; each figure was taken against 0.10.7 in
the same batch.

- **The run's watchdog no longer runs `ps` every two seconds on macOS.** With ~870 processes each `ps` cost
  ~90 ms of CPU, and the watchdog lives as long as the run: 2.15 s of CPU a minute, now ~0.5 s with its perl (one look at the
  table, ~8 ms). It reads the process table from the kernel through proc_info(2), with a perl that ships with
  macOS kept running for the run, and goes back to `ps` if that perl is missing or its first answer does not
  show itself. A SIGKILL to seisin still kills the agent and its tree.
- **A SIGKILL to seisin no longer leaves the kernel's `log stream` behind.** With the stricter predicate of
  0.10.5 it seldom writes, so it seldom learned its reader was gone (alive 37 s after a `kill -9` of seisin).
  The watchdog now kills it with the tree.
- **`seisin attention`, `seisin ui --runs` and the MCP's `seisin_attention` read only the runs a window can
  hold, and keep what each run comes to on disk.** Over a copy of a pilot's 12,501 runs:
  `attention --since 24h` 51 s → 1.8 s, and 0.5 s once the summaries are kept; the MCP's first call 84 s →
  3 s (`since 24h`) or 11 s (every run, kept); the console's first `/api/runs` 87 s → 11.5 s, and its memory
  1.2 GB → 0.7 GB. The answers are the same, compared field by field. The summaries live in seisin's runs
  root (`$TMPDIR/snr/.cache/`, private, shut to every sandboxed run), keyed by the stats of each run's files,
  the format and the seisin version; `SEISIN_RUNS_CACHE=off` keeps them in memory. With a window, the counts
  beside each filter are over the runs in it (docs/runs.md).
- **`seisin check` asks tartaros about every role at once**, four at a time, and its version once per binary
  (22 roles: 1.6 s → 1.4 s; most of what is left is working out the settings).
- **`seisin run` keeps tartaros's yes to a role's settings between runs** (`explain` ~54 ms and `--help`
  ~16 ms a run): 1.01 s → 0.93 s. A no is asked again every time; a kept yes that would be a no today still
  fails closed, because `tartaros run` refuses the same file. The canary runs in every run, as before.

## 0.10.7 — 2026-12-22

- **Runs under tartaros 0.1.0-alpha.38.** On Linux its trust-handoff guard no longer runs out of file descriptors
  in a long run (after some 250 short processes every file the agent created was refused).
- **`seisin check` no longer says a role that writes nothing cannot be held.** A run always hands the role a temp
  directory of its own, so tartaros gets a writable root; check built the settings without it, and since tartaros
  0.1.0-alpha.36 `explain` refuses settings with none (`no writable roots`). So `check` (and `check --json`, which
  launchers read before starting) answered "no sandbox can hold it" for a role that every `seisin run` held.
  check now names the same temp directory a run would get, without making it. Nothing is opened in the repo.

## 0.10.6 — 2026-12-18

- **A run opened from Runs, or from a link to it, is put in view.** It was opened two screens down, under the
  role's header, with nothing saying where. The rows of a role's runs open from the keyboard (Enter or Space)
  as they do on a click, and say whether they are open.
- **The tab says which view it is** (`Runs · seisin console`, `backend · seisin console`), not only `seisin
  console`: the history, the bookmarks and a screen reader can tell them apart.
- **The console's server sends `frame-ancestors 'none'`, `X-Frame-Options: DENY`, `nosniff` and
  `Referrer-Policy: no-referrer`** with every answer. The page carries Grant and Decline; nothing else may frame it.
- **What seisin writes to stderr carries no escape codes when stderr is not a terminal.** The colour was decided
  on stdout, and `seisin run x -- agent 2> run.log` filled the log with them.
- **`tcp:<ephemeral>` names its likeliest cause first:** a launcher's own probe that it did not declare with
  `--expect-denied`. In the pilot that is what 180 of 200 runs carried, and the line blamed seisin's old canary.

## 0.10.5 — 2026-12-18

- **Only the kernel's denials are read from the system log.** The watcher and its recovery asked `log` for
  every message ending in `_SBX`, from any process. Measured under tartaros 0.1.0-alpha.37: a role's own
  `logger "Sandbox: … deny(1) … CMD64_…_END_x_SBX"` reached the stream, and a line naming the run's command
  taught attribution a false suffix, after which the run's real denials counted as another run's and left no
  line. The predicate now also asks for `processID == 0`; the kernel's denials still arrive, a forged one does not.
- **A request is granted only under the plain path it opens.** A target from the hook's socket was queued as
  written: `src/../**` passed the rule that a request never grants the whole repository and, joined to the root,
  granted it; `tests/../../**` granted the folder above; `.secrets/x/../k` another role's key under a name the
  queue did not show. The socket now drops a target with a `.` or `..` segment, an empty one, an absolute path or
  a hidden character, and `grant` refuses one, reading the whole-repository rule on the path it resolves to.
- **`--var` takes a value that names one place:** an absolute path written the one way it resolves, or a word
  without `/` (a port). `..`, `.`, `//`, a relative path, a glob character or `$` are refused: the policy is
  filled in again when it loads, and a `$NAME` inside a value was filled in twice.
- **A run cannot rotate its own evidence out of the log.** Every line the hook's socket received was appended,
  as many as came; at 8 MiB a segment the log keeps six, so ~27,000 lines sent in a loop pushed the run's own
  kernel denials out, and `log verify` read the pruned start as intact. One run now sends at most
  `SEISIN_HOOK_MAX` lines (5,000); past that nothing is written or queued, `hook-capped` says so once, and the
  run reads *record incomplete*.
- **Every run ends with a `run-end` line**: its exit and signal, the kernel denials attributed to it, to other
  runs and to nobody, the system log's dropped and recovered batches, and the hook's lines and capped ones.
  Those counts were not written anywhere, and a run whose tail was cut looked like one that ended
  (docs/runs.md).
  `seisin log` shows it, and `hook-capped`, for what they are: a line with an `event` and no verdict printed as
  `allowed … undefined`, and so would the next kind of event.
- **`seisin walls <role>` no longer says "no recent walls"** right under the walls it just listed.
- **What `core.hooksPath` and `core.fsmonitor` name is a control file.** The comment said git's config was
  covered; only `.git/hooks` and `.git/config` were. Measured with a real run under tartaros: in a repository
  with `core.hooksPath = .githooks` and no `.githooks`, a role that writes `**` created
  `.githooks/pre-commit`, which the next commit outside ran. That folder (husky's `.husky/_` included) and an
  fsmonitor program inside the territory are now denied, existing or not on macOS, and read from a worktree's
  common config too.
- **What configures the sandbox's launcher never crosses into the role's environment, named or not:**
  `TARTAROS_*`, `DYLD_*`, `LD_PRELOAD`, `LD_AUDIT`. The same environment starts tartaros outside the sandbox
  (`--inherit-env`). `NODE_OPTIONS` and `LD_LIBRARY_PATH` still cross when named.
- **A write named inside the repository that a symlink takes outside it stops the run.** `writes = ["docs/**"]`
  or `--only docs/**` with `docs` a link (one a role that writes the repo can leave for the next run) handed
  the sandbox the folder it points to. tartaros 0.1.0-alpha.37 already refuses such a writable root; seisin now
  says so before any sandbox, for srt too. A `handoff_exempt` folder that is a link, or resolves outside the
  repository, stops the run the same way. An entry that climbs on purpose (`../shared/**`) is unchanged.
- **On macOS a request is granted only as the disk spells it.** APFS does not tell `Secret/a` from `secret/a`,
  and the checks a grant passes did: a request for `Secret/a` read as unowned and was not refused as another
  role's private folder. A request from the hook is queued in the disk's spelling, and `grant` refuses one that
  differs from it.
- **A tartaros on PATH is used only if it is at least the version seisin depends on.** The pinned package is
  still found first; one built long ago and left on PATH was used without a look at its version.
- **`--only` takes a role's `private` folders away too**, unless it names them: `--only src/api/**` left
  `notes/` writable. They stay the role's to read and nobody else's.
- **A grant's provenance comment names the run that last asked for it** (`· run <id>`): a policy many runs
  share said only the date and the count.
- **`~/.npm/_logs` is not denied where the policy already gives the role the folder around it.** A launcher
  that runs each agent with a home of its own had every npm log in it refused.
- What `grant` and `decline` print back (the grant, the reason) goes through the same cleaning as the queue, and
  that cleaning also drops bidirectional, zero-width and separator characters, which change what a line shows
  without showing themselves.
- **Runs under tartaros 0.1.0-alpha.37** (from alpha.28). On the way: `.git/commondir` and `.git/config.worktree`
  join the trust-handoff set (alpha.32), runs start faster (alpha.34 and 35), `explain` and `run` refuse the same
  policies (alpha.36), and on macOS the agent can no longer read its run's Seatbelt profile (alpha.37).
  `handoff_exempt`, `[runtime] scratch` and `requests` now reach tartaros in its own `tartaros` object
  (`trustHandoff.exempt`, `trustHandoff.scratch`, `requestRules`) instead of inside `filesystem` and `network`,
  where alpha.36 reads them with a deprecation notice. A tartaros older than alpha.36 refuses that object, so a
  role that uses one of them is not handed to it: the run does not start, and `seisin check` says why. tartaros's
  new exit codes (125 for its own refusal, 1 from `explain`) change nothing: seisin reads any non-zero as no.

## 0.10.4 — 2026-12-01

- **Runs under tartaros 0.1.0-alpha.28.** It adds per-port destinations (`HOST:PORT`) and Git over SSH through
  the broker. Its new default that every `--profile` denies reading credential locations does not touch seisin,
  which does not pass `--profile`. The suite gives the same result as with alpha.26.

## 0.10.3 — 2026-11-30

- Listed in the official MCP Registry as `io.github.carlostapiacl/seisin`: `package.json` carries `mcpName`, and
  `server.json` describes the server (`seisin mcp`, stdio). Nothing else changed.

## 0.10.2 — 2026-11-27

- **The console over a large directory of runs opens at once.** Its first read of the runs held
  the whole process: over 1,137 real runs the page itself did not load for 20 to 60 s. The read is
  done a slice at a time now. The page loads in under a second and says how far it got ("Reading the
  runs: 383 of 1,141…"), `/api/info` carries that count as `reading` while it lasts, and only
  `/api/runs` waits for it.

## 0.10.1 — 2026-11-27

- **The console opens a role without asking for it twice.** Opening a role while the two-second
  poll was out asked the server for that role's view a second time, and the server answers one
  request after another: over 1,137 real runs the page waited 11.5 s for the first answer and
  23.5 s for the second. One read of a view is on its way at a time now, and the poll skips its
  turn while one is.
- **Reading a directory of runs costs less.** Classifying each denial resolved its path on disk
  again, and the policy's parent inputs again for every denial. Remembered for a few seconds now:
  over 1,137 real runs the first read went from about 20 s of CPU to 16, with half the system time.
  It is still the first thing a console over a large directory does, and the page waits for it.
- **`seisin attention` says its window in local time.** `--since 2d` printed the hour in UTC
  without saying so, three hours off in Chile.
- **`seisin --help` lists `attention`**, and the README's table of exit codes has it.
- **Docs that had fallen behind 0.10.0:** a run that lost kernel messages reads them back before
  it is called incomplete (`seisin help limits`, docs/runs.md, docs/guide.md); a refused
  connection is one line per process and target (docs/configure.md, docs/glossary.md).
  docs/configure.md now has every setting the parser takes, the less common ones explained
  (`env`, `verify`, `requests`, `handoff_exempt`, `[runtime] scratch`, `[scan] ignore`) and a table
  of where each one is. In docs/runs.md a paragraph sat inside the table of outcomes and cut it in
  two. The README's dependency badge had tartaros and the sandbox runtime the wrong way round.
- **SECURITY.md:** `npm audit` reports one advisory, not two. The `node-forge` one covers forge up
  to 1.4.0 and the runtime now installs 1.4.3.

**Runtime: bumped to `@anthropic-ai/sandbox-runtime` 0.0.83** (from 0.0.81). Nothing in it reaches a
seisin role. A SOCKS connection to a `network.mitmProxy` host now goes through that proxy, but seisin
does not set `mitmProxy` (masking uses `tlsTerminate`). The HTTP proxy no longer logs an upstream
error's message or stack, which could carry credentials. The rest is Windows: a narrower profile
read grant and an opt-in MXC backend, whose `@microsoft/mxc-sdk` is an optional peer dependency
that npm does not install. Where the runtime uses `zod` and `node-forge` is unchanged, so
SECURITY.md's reading of both advisories holds. Full suite green on macOS (1282: 1274 pass,
8 skip). In Linux under a privileged Docker container (node:22-bookworm) the sandbox core is 26/26
and the full suite is 1281: 1243 pass, 8 fail, 30 skip; the same eight fail with 0.0.81 in that
container, so they are the container's, not the runtime's.

## 0.10.0 — 2026-11-25

- **Ships with tartaros 0.1.0-alpha.26** (was alpha.24): `--handoff-scratch`, `AGENT_ID`
  passed through to the agent, and from alpha.25 `tartaros setup apparmor` and placeholders git
  does not see.
- **A run that loses kernel denials reads them back.** `log stream` throws batches away under a
  burst on the machine, before the predicate runs. A run that saw it now reads its own window
  from the stored log (`log show`) once at the end, adds only what the live stream did not
  deliver, and writes `log-recovered` beside `log-dropped`. "Record incomplete" now means lost
  and not read back. A log from before this release has no `log-recovered` line, so its losses
  still count. Bounded by `SEISIN_RECOVER_MS` (default 60 s).
- **Every kernel denial names its process** (`"process"`, `[kernel dartvm]`). The kernel never
  gives the host of a refused connection, so the process is the only witness to who dialled.
  Refused connections are now one line per process and target, so a second program on the same
  port no longer hides behind the first.
- **`[runtime] scratch`: a run's own TMPDIR without trust-handoff protection.** Tests `git init`
  throwaway repos there, and each one writes `.git/hooks` samples, which tartaros refused at any
  depth: 2,881 denials of pytest's temp tree in one fleet's baseline. A scratch root is written
  like a runtime write and handed to tartaros as `handoffScratch`. It needs tartaros
  0.1.0-alpha.26; an older one refuses the field, and the run does not start. It is refused at
  load if it is the root, the home, the repo, or overlaps any of them or a runtime write.
- The role's `handoff_exempt` folders are computed in one module (`src/handoff-exempt.js`)
  instead of four copies.

## 0.9.0 — 2026-11-13

- **The console is read by role.** With runs it opens on an overview: whether the boundary held,
  every role of the policy in one table, and what needs a person across them — every denial sorted
  into no owner, outside, another role's, protected and expected, and only the first three listed, by
  how many runs hit each. The same file name in many places is one line, and so are the ports the
  system hands out. Each role has a page in the sidebar: what it may do, what it was denied across its
  runs, and its runs, each opening in place as that role lived it. Every view shares one filter, with a
  window, so a work item is read whole. A repository with no run yet is read the same way. Nothing is
  drawn until the server answers.
- **Gone from the console: Denied, Walls, Activity, the counters across the top, the time window and
  the console of one run.** What they said is on each role's page and in each run's timeline, which
  also says the policy the run held under and, over a directory of runs, what it asked for. A
  launcher's link with `&run=<id>` opens that run under its role; `/api/run` is gone, and
  `/api/timeline?run=<id>&role=<role>` is what a program reads. `seisin walls`, `seisin log` and the
  MCP server are unchanged. Opened as a file, the example is now drawn by the server's own code from
  made-up runs (`node ui/demo.js`). The example's "Run every role unconfined" button is gone.
- **`seisin review --runs <dir> --json` is deprecated.** It still answers the same JSON, and says on
  stderr to use `seisin attention --runs <dir> --json`.
- **`seisin attention`.** The same, in the terminal, over `--runs <dir>`, the policy's `[console] runs`
  or the runs in its own log, with `--since` and the console's filters, and `--json`. Exits 1 when a
  run's canary failed in the window.
- **`seisin run` ends by saying what needs a person.** Its own denials in the same five words: the
  boundary working in one line, the rest spelled out with the command that says more.
- **The canary's network probe is no longer a denial of the agent's.** On macOS the system log
  delivered the refusal of the canary's loopback probe after the kernel watcher had started, so it was
  recorded as the agent's: one pilot had it in 2,165 of 2,302 runs, every one of them then read
  "denied". It is now logged as expected (`probe: "canary"`), and the canary's line names the port.
- **macOS's global preferences are expected.** `~/Library/Preferences/.GlobalPreferences*.plist`, read
  by every program at start, were the top denial of a role that reads only its territory.
- **CI runs Linux on `ubuntu-24.04`.** On 26.04, sandbox-runtime's `apply-seccomp` cannot nest its user
  namespace and no role runs under srt (anthropics/sandbox-runtime#428, #429, #498).

## 0.8.8 — 2026-11-07

- **A read the policy leaves open asks nobody.** When the kernel denied a read that the policy allows, the queue got a
  request, and granting it put the file in `keys`, where a path outside every key directory is refused: `check` and
  `run` then refused the role. The denial is still logged. `seisin grant` also refuses a read outside the key
  directories, with nothing written, so a request already in a queue cannot do this either.
- **`check`: a `reads` entry inside a credential home is said to stay shut.** Under `isolate`, `~/.ssh`, `~/.config`
  and the rest are closed whole, and an entry inside one opened nothing without anything saying so.

## 0.8.7 — 2026-11-07

- **Nothing changes in how seisin behaves.** The code that reads a policy, writes a role's sandbox settings, starts a run
  and records what the kernel refused is split into smaller functions, and `src/` no longer has an import cycle. A role's
  settings come out byte for byte as before. The tests now also cover lines forged from inside the sandbox, kernel
  refusals that ask nobody, and how a shell command's arguments are read.

## 0.8.6 — 2026-11-06

- **Output through a pipe arrives whole.** `seisin review --runs <dir> --json` could reach a pipe cut at a multiple of 64 KB,
  with status 0: the process left before stdout had drained. Every command that returns a status now waits for it. A keyed
  `seisin run` also stopped cutting its child's output when the reader was more than two seconds behind. A reader that never
  reads now holds a keyed run open, as it already held a run without keys.

## 0.8.5 — 2026-11-06

- **`seisin ui --runs`: a run narrowed from one policy opens with its own record.** Its detail page looked for the log
  beside the policy kept in `.seisin/policies/`, found none, and showed nothing denied, while the list counted its denials.
- **One console.** `seisin ui` now holds the runs too, as one more item in its menu, and a run opens as the same views.
  A repository finds its runs in its own log. A launcher names its directory with `[console] runs`, and `[console] launcher`
  makes the console read only and says where to ask. `seisin ui --runs <dir>` still works, for what has no policy to open.
- **A run's numbers agree.** The list and the page of a run now count the same denials, and say the housekeeping beside them.
  Claude Code's plugin updater in a home a launcher moved counts as expected, as it does in `~/.claude`.
- **`--expect-denied tcp:<port>`.** A canary that dials a decoy port can say so, and that denial stops counting against the run.
  `seisin check --json` lists it as `expect-denied-tcp`.
- **No request queue in a run.** Nothing could be decided there, so a run shows its denials and where to ask.
- **The list of runs comes first.** The denials summed across runs are one click away instead of two screens above it.
- **Smaller:** a long run id no longer overflows the sidebar, an archived run with no requests no longer speaks of
  pending decisions, and the sidebar links to tartaros, the default sandbox.

## 0.8.4 — 2026-11-06

- **`isolate = "credentials"` follows the account when `HOME` moves.** The credential homes were found through `$HOME`
  alone. They are now closed in the account's home, from the user database, whatever `$HOME` says. A `$HOME` a launcher
  moved stays closed too, except what the role may write there: that home is the run's own, so a tool can read back
  the settings it wrote in `$HOME/.config`. *What to do:* a launcher that gives each run its own `HOME` should move to
  this version.
- **`seisin run` warns when a role may write a path it may not read.** A tool that creates a directory there and looks
  again fails with EPERM, and the denied `stat` is not in the log. Said once, before the run. *What to do:* nothing,
  unless the warning names a path a tool of yours uses.
- **Claude Code's plugin locks read as expected.** On start it locks its built-in plugins in `~/.claude/plugins/store`,
  and the refusal showed as a wall in every run. It now reads like the plugin cache: expected, nothing to grant. The
  write is still refused. *What to do:* nothing.

## 0.8.3 — 2026-11-05

- **An agent does not outlive a killed `seisin run`, unless it has double-forked.** A SIGKILL to seisin or its group left
  the agent running with nobody holding its record. A small process outside the sandbox now kills what it has followed
  from the runtime down when the run disappears. A double fork escapes it (docs/runs.md). *What to do:* a launcher still
  has to deal with a process that detached itself.
- **An `--only` another one covers no longer costs anything.** Every path takes rules in the macOS profile, and a run
  with 53 of them stopped with `sandbox-exec: profile too large`, nothing started. What another path already covers is
  now left out of the policy, which changes nothing the run may write. Distinct paths still have a limit, measured at
  45 with paths of about 100 characters (docs/runs.md). *What to do:* nothing.

## 0.8.2 — 2026-11-05

- **The parent limits what it takes per line from the sandbox.** The audit channel took lines of up to 1 MB. It
  now takes 16 KB, more than any path and reason a hook sends, and drops a longer line with its connection. Some
  parsers of those lines are linear now, so a long or odd line costs the parent less. *What to do:* nothing. A
  launcher that pins seisin should move to this version.

## 0.8.1 — 2026-11-05

- **An agent stopped by its run's `--only` is told so.** In a repo where `seisin wire` ran, it read that a person
  would decide and that a request was queued, naming the roles that own the path, when nothing is queued for
  that denial and no grant changes it. Now it reads that `--only` left the path out of this run. Without the
  hook an agent still sees only the kernel's error. *What to do:* nothing.
- **A long list of owners is cut.** With a `prepare-<team>` per team, a denial named nine roles. More than four
  now reads as the first three and how many else. `seisin whose` and the log keep them all. *What to do:* nothing.

## 0.8.0 — 2026-11-05

- **A decision is recorded, or seisin says it was not.** `seisin grant` and `decline` and the console
  reported success when the request queue could not be written: a decline left nothing behind, and a grant
  stayed open beside a policy that already gave it. Now a queue that cannot take the line refuses the
  decision before the policy changes, and if the line alone fails, the error says the policy changed and
  that the same grant closes it. Exit 2 from the CLI, an error from the console. Declining something the
  policy already gives now says the role keeps it, and granting what the role's writes already cover closes
  the request without adding a line. *What to do:* nothing.
- **One policy, a role per agent, and a run that narrows its role.** `seisin run <role> --only <glob>
  --deny <glob>` takes away from what the role may write and can never add to it: an `--only` outside
  the role is refused before anything starts. A role can leave a path or a port open as `$NAME` in
  `reads`, `toolchain`, `local_ports`, `verify` and `[runtime] writes`, and the run gives it with
  `--var NAME=value`. A launcher no longer has to generate a policy per run (docs/runs.md). The log says
  what each run took away, and the policy it held under is kept in `.seisin/policies/`, named by the
  hash on its log lines. A denial that only the run's narrowing caused goes to the log and not to the request
  queue, because no grant can answer it. `--only` refuses to start when the repo sits in scratch every
  role can write, because it could not hold there. *What to do:* nothing. A policy with a `$NAME` in one of those fields now reads
  it as a variable.
- **A worktree keeps its record in the main checkout.** A policy at the root of a git worktree writes its
  log and its request queue to `.seisin/` in the main checkout, so what a role asked for in a worktree can
  be seen and granted from there, and is still there once the worktree is gone. `--state-dir` still wins.
  *What to do:* nothing. What an old worktree has in its own `.seisin/` stays there and is no longer read.
- **Two grants on one policy take one lock.** The lock was kept in the state directory, so runs with a
  `--state-dir` each could edit the same file at once and lose a grant. It now lives in `.seisin/` beside the policy.
- **What the parent runs is found where no role can write, for sandboxes too.** A declared sandbox and its
  `check`, and a built-in one looked up on PATH, now follow the rule key providers already had: a program
  of that name in a folder a role writes is passed over and never started. Once a sandbox can hold the role,
  the next ones are not asked. A file a provider's command names (`/bin/sh tools/read-key.sh`) is closed to
  every role. *What to do:* if `check` now says a provider is only found where a role can write, install it
  outside every territory or give its absolute path.
- **A run with no evidence is no longer `clean`.** In `seisin ui --runs` and `review --runs --json`, a run with no
  log, or no passed canary in its log, was listed as `clean`. It now reads `no-record`. *What to do:* a launcher that
  filters on `outcome=clean` keeps seeing only runs whose canary passed.
- **`seisin mcp --policy <file>` serves that policy.** The flag was ignored, and the server looked for a
  `seisin.toml` from the working directory up.
- **`seisin review --runs <dir> --json`** gives a program what `seisin ui --runs` shows.
- **`seisin ui --runs` puts one wall on one line.** A path under the run's own folder read differently in
  every run, so a denial in 364 runs showed as 364 rows, and now it reads `$RUN/home/…`.
- **`handoff_exempt` opens the folder for the names packages ship.** `composer install` under a role
  with `handoff_exempt = ["vendor"]` failed with "Operation not permitted" on the `.envrc` that
  `fidry/cpu-core-counter` carries, because seisin's own `**/.envrc` pattern won over the exemption;
  `.mcp.json`, `.codex` and `.claude` had the same problem. For a root holding an exempt folder those
  four patterns are gone. tartaros still refuses them outside the folder, except `.claude` files
  that run nothing, deeper than a project seisin finds. *What to do:* nothing.

## 0.7.2 — 2026-11-04

- **`seisin ui --runs` names the sandbox of every run.** A run under the default sandbox left the
  field empty, so since 0.7.0 a launcher read `null` for every run under tartaros. The canary line in
  the log now always names it. *What to do:* nothing; runs already archived keep the empty field.

## 0.7.1 — 2026-11-04

- **Codex starts under tartaros on macOS.** It stopped within seconds with "Failed to
  synchronize managed preferences": the profile denied the shared memory macOS reads
  to keep preferences current. tartaros now allows reading those three segments, by
  exact name. *What to do:* nothing; a role that fell back to `provider = "srt"` for
  this can go back. tartaros is now 0.1.0-alpha.24.
- **`seisin run` says when the repo sits inside scratch.** A repo under `/tmp` is writable by
  every role, whatever the territories say. `check` said so and the run did not, and the
  banner read as if the role's `writes` held. *What to do:* move the repo out of scratch, or
  set `[runtime] writes` to a list that leaves that directory out.

## 0.7.0 — 2026-11-04

- **tartaros is the default sandbox, and seisin installs nothing else.** It was
  sandbox-runtime (`srt`), with tartaros optional. tartaros is now a dependency
  (0.1.0-alpha.23, prebuilt for macOS and Linux) and srt is not: it is used where
  it is installed apart, after tartaros, for a role tartaros cannot hold (a blanket
  `local_binding`, `deny_addresses`, a Linux host without Landlock), or wherever
  `[sandbox] provider` names it. A role neither one can hold does not run, and
  says what each one lacked, with the command that installs srt. *What to do:*
  nothing, if your roles run today under tartaros or `check` shows them under it.
  If a role needs srt, `npm install -g @anthropic-ai/sandbox-runtime@0.0.81`. On
  Linux, tartaros needs neither bubblewrap nor unprivileged user namespaces.
- **A role given `control_files = ["ide"]` is not handed to tartaros**, which
  protects `.vscode` and `.idea` at any depth whatever the policy says. It runs
  under srt where it is installed; `check` says so.
- **`local_ports` reach a client that skips the proxy** (a database driver, `psql`)
  under tartaros, which grants the listed port in the kernel. Under srt they still
  do not.

- **Why srt cannot hold an `inject` role on macOS, said right.** `check` and the refusal said
  sandbox-runtime does not mask there. It does; the reason is that it holds the real value in its
  own environment, which the agent can read from inside the sandbox. Nothing changes in which
  sandbox is chosen. *What to do:* nothing; on macOS `inject` still needs tartaros.

## 0.6.5 — 2026-11-02

- **`check --json --verify` runs the verify**, and `--system-log` its measurement, and the JSON
  says how each went. They were skipped and `ok` came back `true`. *What to do:* a script that
  read `ok` from `check --json --verify` now gets the real answer.
- **`walls <role> --all` lists every wall.** It stopped at six; without `--all` the rest are now
  counted, and the exit status is over all of them.
- **A flag that takes a value and has none is refused** (`seisin log --role` answered for every
  role), and `--min` takes a whole number from 1 (`--min banana` read as no walls).
- **`seisin watch` shows a line that reaches the log in two pieces**, once it is whole. It was
  dropped as half-written.
- **The console says why it cannot read `seisin.toml`** (the parser's message) instead of
  "not answering", or the example policy on a reload.
- Inside, with no change in behaviour: `run()` reads as the order of its steps, with the
  environment, the credentials, the run's home and the end of the run in functions of their own;
  the CLI and the console grant and decline through one transaction (`decide-request.js`); the
  attribution of kernel denials is its own component (`denial-attribution.js`), tested without
  the system log.
- Docs: how the log rotates and what it deletes, where a `file://` key resolves under
  `--policy`, the `--run-id` limits, and how to set up `[notify]`.

Three things found running 0.6.4 under a launcher with a folder per run:

- **`--run-id` names every line of the run**, the kernel's denials included: they carried
  the first 8 characters of seisin's own id, so a launcher could not join them with its
  records. The "denied N times in this run" count also matches the run again under
  `--run-id`. *What to do:* nothing.
- **`check --verify` honours `--policy`**: each role's verify ran without it and stopped on
  "no seisin.toml found". *What to do:* nothing.
- **`~/.CFUserTextEncoding` is kept readable from the account's home, not `$HOME`.** macOS
  reads it from the account even when a launcher gives each run its own HOME, so under
  `read = "territory"` the real read was denied. *What to do:* a launcher that added it to
  `reads` can drop that.

Inside, with no change in behaviour:

- **`src/config.js` in three:** the TOML subset (`toml.js`), the reader of each field
  (`config-fields.js`) and the load. `src/srt.js` is now `srt-settings.js`, so it is not
  mistaken for the adapter in `src/sandboxes/srt.js`. The package's API is the same.
- **The README is half as long.** Configuration in full, the JavaScript API, the log, console,
  MCP server and walls, and prior art moved to `docs/` (`configure.md`, `api.md`, `log.md`,
  `prior-art.md`). `--help` names tartaros as a sandbox too.

## 0.6.4 — 2026-10-27

With tartaros 0.1.0-alpha.18.

For a launcher that runs agents in worktrees it throws away (found reviewing how my own harness
runs seisin):

- **`--policy <file>` and `--state-dir <dir>`, on every command, and `run --run-id <id>`.**
  The policy is read from the file and rooted at the working directory; the log and the
  request queue go to the state directory; the run is named with the launcher's id. A
  launcher writes each run straight into the shape `seisin ui --runs` reads, and nothing of
  seisin's lands in the worktree. *What to do:* nothing, unless you launch runs; then see
  docs/runs.md.
- **A policy can be JSON** (`--policy x.json`, or `seisin.json` in a run folder), for a
  launcher that generates it: a value can hold a quote. Read as strictly as the TOML (a key
  written twice is refused); `grant` does not edit it.
- **`seisin check --json`**: seisin's version and capabilities, the sandbox each role gets
  with its path and version, the warnings. A launcher stops parsing `--help` and `--version`.
- **`seisin ui --runs` says when a run's record is incomplete**: the system log dropped
  kernel messages during it, so some denials may be missing.
- **macOS housekeeping is expected, not a wall**: the shared memory and preferences every
  framework reaches for at start (notification center, cfprefs, two compatibility sysctls).
  Under `read = "territory"`, `~/.CFUserTextEncoding` is readable: every process reads it at
  start, and it holds a text-encoding code. Together they were most of one launcher's
  denials.
- **Vite's bundled config (`*.timestamp-<n>-<hash>.mjs`) is a temporary file**: it files no
  request.
- **`handoff_exempt = ["vendor"]`, a role key, for a setup phase** (`composer install`,
  `npm install`): the trust-handoff set is not protected in those folders, whose packages ship
  their own `.git/` and `.github/`. Only tartaros can hold the role (0.1.0-alpha.18 and later);
  srt cannot leave a folder out, and `check` says so. *What to do:* a launcher that ran its
  setup phase under a profile of its own can run it under seisin again.
- **`requests = ["GET api.github.com", "POST api.github.com/repos/acme/"]`, a role key**: the
  only requests a role may send to a host in its `network`. A host is otherwise all of it: a
  token for api.github.com pushes to any repository it reaches. Only tartaros enforces it
  (0.1.0-alpha.18 and later); srt takes such rules only as a library callback, and `check`
  says so. A refused request is in the log with its method and path.
- **The hosts tartaros's egress broker refused are in seisin's log** (with tartaros 0.1.0-alpha.18
  and later, which records them with `--egress-log`): a denied host is a network entry like
  any other, not a line on stderr.

## 0.6.3 — 2026-10-26

`key_mode = "inject"` on macOS, under tartaros 0.1.0-alpha.16.

- **tartaros is 0.1.0-alpha.16.** It masks `inject` credentials (Linux and macOS), reads
  `tlsTerminate` under `network` as seisin writes it, and refuses a run (exit 78) when another
  process exposes the real value in its environment, which on macOS no sandbox can hide from the
  agent. seisin says that refusal as itself: the variable and the process, not a canary that failed
  (exit 86 still: nothing started). *What to do:* on macOS, keep an injected token out of
  `export`ed shells.
- **`key_mode = "inject"` on macOS, under tartaros.** Whether a sandbox can mask is now the
  sandbox's to say: srt masks on Linux (macOS is still upstream, sandbox-runtime#593), tartaros
  masks on Linux and macOS from 0.1.0-alpha.16, and `check` says when a macOS provider list has
  no tartaros. *What to do:* on macOS, `[sandbox] provider = ["tartaros", "srt"]`.
- **A sandbox of your own is never handed an `inject` role.** It is started with the real value
  in its environment and seisin cannot know it masks; before, on Linux, it could be chosen.
  *What to do:* nothing, unless a role with `inject` ran under one; `check` now says no.

## 0.6.2 — 2026-10-26

A read-only console over many runs, and tartaros 0.1.0-alpha.15.

- **tartaros is 0.1.0-alpha.15.** On Linux its `explain` now warns exactly when a writable root
  cannot take new entries, and it no longer falls back to its Landlock carve for a denied path
  outside every writable root; its broker's TLS crates are past six RustSec advisories.
  *What to do:* nothing.
- **`seisin ui --runs <dir>`: a read-only console over a directory of runs.** For a launcher
  that writes a policy per run and throws the worktree away: it archives each run's
  `seisin.toml`, `.seisin/` and a `run.json` into one folder per run, and this lists them all.
  It filters by team, role, work item, status and outcome, and sums what they were denied and
  what that cost in retries. One run opens with `&run=<run_id>` in the link. Nothing is
  written from it: every write answers 405 and the page draws no grant. `--link --json`
  prints `{running, url, port, mode}` for a program, opening nothing. The folder's contract
  is [docs/runs.md](docs/runs.md). On port 4179 by default. *What to do:* nothing; `seisin ui`
  without `--runs` is as it was.

## 0.6.1 — 2026-10-26

Fixes tartaros on Linux, where 0.6.0 started no run wherever tartaros falls back to its Landlock
carve, and installs tartaros with seisin.

- **tartaros installs with seisin.** `@carlostapiacl/tartaros` 0.1.0-alpha.14 is an optional
  dependency: a prebuilt binary for macOS and Linux, so `[sandbox] provider = "tartaros"` no
  longer needs cargo. seisin runs that one first and a `tartaros` on PATH only when the package
  is not installed, the order srt is found in. *What to do:* nothing; a tartaros you built and
  put on PATH stops being the one used, unless you install with `--omit=optional`.
- **The canary's granted write goes into a directory made for it.** Under tartaros on Linux,
  where it falls back to its Landlock carve (no mount namespace, or a denied path that does not
  exist yet), a granted root with a deny below it (`/tmp`, with `/tmp/claude`
  denied) takes no new entries at its top, so the control failed and no run started (exit 86).
  *What to do:* nothing.

## 0.6.0 — 2026-10-23

**Breaking:** every run now starts with a mandatory canary. A machine or policy where 0.5.0
started despite a boundary that did not hold now stops with exit 86. Wrapper commands that hide
Claude Code must name it with `--agent claude`, so its home and sign-in are handled as Claude's.
The JavaScript package surface now exports policy decisions; sandbox tuning constants and
execution helpers are no longer public exports.

**Breaking: five names now say what the [glossary](docs/glossary.md#renamed-in-060) says.** No
aliases — the old name does nothing and says what to write instead. Why, and how the queue is
moved, is in [docs/decisions.md](docs/decisions.md#the-060-renames-one-name-and-the-old-one-stopped).

- **`key_mode = "scratch"` is now `key_mode = "run-file"`** (and `[keys.providers.*] mode`). The
  file has been in the run directory, not in scratch, since 2026-09-23. A policy that still says
  `"scratch"` does not load: the error names the line to write. *What to do:* replace
  `"scratch"` with `"run-file"` in `seisin.toml`; nothing else changes — same file, same `_FILE`
  variable.
- **A decline is stored as `"kind":"declined"`** in `.seisin/requests.jsonl`, not `"denied"`: a
  person declines, the boundary denies. The first time a person's seisin opens the queue
  (`seisin run`, `requests`, `grant`, `decline`, the console), it rewrites the old lines once,
  under the queue's lock, keeping every line, its order, time and reason, and copies the queue as
  it was to `.seisin/requests.jsonl.pre-0.6.0`. The MCP server writes nothing, so until then it
  answers with an error that says to run `seisin requests`. *What to do:* nothing, or
  `seisin requests` once; a script that parses the queue should read `"declined"`. The console's
  API takes `decision: "declined"` only; `"denied"` is a 400.
- **`seisin deny` is removed.** It exits 2 and names `seisin decline <n|id> [--reason "…"]`, which
  takes the same arguments. *What to do:* change scripts that call it.
- **MCP `seisin_causes`: `stillRefused` is now `stillDenied`.** *What to do:* read the new field.
- **`docs/permission-requests.md` is now [`docs/requests.md`](docs/requests.md)**, away from Claude
  Code's `PermissionRequest`. *What to do:* update links.

**New: `key_mode = "inject"`, where the agent never sees the value (Linux).** A masked
credential: the sandbox gets a sentinel (`fake_value_…`) and the runtime substitutes the real
token on egress to the hosts you declare per credential, under `[roles.<r>.inject_hosts]`. seisin
emits `credentials.envVars` with `mode: "mask"` and terminates TLS only for those hosts — every
other allowed domain is left alone; a wildcard allow that covers an inject host is terminated
whole, and `seisin check` names it. `check` also prints what inject does not close: the token is
still recoverable if an inject host stores what the agent sends and returns it (an issue, a gist,
a note), so use a least-scope token. **Linux-only for now** — masked delivery is validated on the
Linux backend; the macOS path is not enabled yet and is tracked upstream
([sandbox-runtime#593](https://github.com/anthropics/sandbox-runtime/pull/593)), with the mode
held off Linux and the alternatives in the message. Each injected credential needs a host and
each host a credential, or the policy is refused. See [docs/keys.md](docs/keys.md).

**New: `browsers = ["chromium"]`, a headless Chromium inside the sandbox on macOS.** Chromium
exited at start: the kernel denied the Mach service its browser process registers
(`org.chromium.Chromium.MachPortRendezvousServer.<pid>`) and, once that is allowed, the lookup
its children make of it. The preset grants those two, by that prefix, per role and nothing
else; the lookup through the runtime's `allowMachLookup`, the register rule through a preload
that appends it to the runtime's profile and fails closed (exit 86) if the profile is not
shaped as expected. tartaros takes the names as `network.allowMachRegister`, written only into
the file it is handed, and runs such a role with `--browser --private-tmp`; under tartaros
`@playwright/mcp` runs too. Any other sandbox is passed over for such a role. tartaros is now
always run with `--inherit-env`: seisin hands it the role's environment already built, and
tartaros's own scrub dropped the hook's socket, the role's name and env-mode keys. Playwright needs the
proxy credentials apart from `HTTP_PROXY` (the proxy answers `407` without them); see
[docs/browsers.md](docs/browsers.md). Chrome and Chrome for Testing are not covered yet.
Under tartaros it takes 0.1.0-alpha.5 or later: alpha.4 broke the keychain in such a role and
left no room for the socket `@playwright/mcp` opens in its private TMPDIR.

**New: kernel denials that are not about a file are recorded.** A Mach service, a `sysctl`:
by operation and name, once per run each, never as a request. A denied `mach-register` of a
browser with a preset ends the run with the line to add.

**New: a run joins its launcher's trace.** When the launcher sets a W3C `TRACEPARENT`, every
line of that run's log carries its `trace_id` and `span_id`, so the log joins the launcher's
trace, and whatever else observed the same run, in any OpenTelemetry tool. It is read by the
parent, in the same stamp as the run id, so a line from inside the sandbox cannot claim another
trace. A malformed value is ignored. `TRACEPARENT` and `TRACESTATE` also reach the agent: they
are ids, not secrets.

**New: the sandbox is a choice, `[sandbox] provider`.** `srt` (sandbox-runtime) stays the
default and nothing changes without the table. `tartaros` is built in (it reads the settings file
itself, and seisin asks it beforehand whether it can hold a role), and any other sandbox can be
declared as a command that takes the run's settings file (`[sandbox.providers.<name>] command =
["…", "{policy}", "--"]`), with an optional `check` command that answers the same question, and
`tags_denials = true` when its Seatbelt denials carry sandbox-runtime's tag (otherwise its
denials are not recorded on macOS, and `run` and `check` say so). Warnings the sandbox prints
while saying yes are shown by `seisin check` under the role. A list is an order of preference:
each role gets the first sandbox that is installed and enforces every part of its settings, and
one that would enforce less is passed over with the reason. `seisin check` shows the choice per role and exits 1 when a role has none;
a single name means that sandbox or no run. The canary runs under the chosen sandbox, so one that
ignores the policy starts nothing. See [docs/sandboxes.md](docs/sandboxes.md).

**Fixed: on Linux, `read = "territory"` with seisin installed under a home directory started
nothing.** The runtime runs its `apply-seccomp` inside the sandbox, from wherever the package is
installed; with seisin under nvm, a user npm prefix or a CI checkout in `/home`, the territory
shut that directory and every run stopped before the canary with `apply-seccomp: No such file or
directory`. The runtime's `vendor/seccomp` is now kept readable in that mode, found from the
`srt` that actually runs. Measured on `ubuntu-latest` and in Debian 12 with the checkout in
`/root`.

**Fixed: under tartaros, a role with `local_ports` and `network` reaches its ports directly.**
seisin took loopback out of `NO_PROXY` for every such role, so under tartaros it went through
tartaros's egress broker, which as a forward proxy never passed a POST body on (0.1.0-alpha.7):
curl got no answer, and Claude Code retried until `ECONNRESET`, against an MCP server or a model
proxy on a listed port. tartaros holds the port list in its kernel profile and exempts loopback
in its own `NO_PROXY`, so under it seisin now leaves the route alone: a listed port answers, any
other is still refused. Under srt nothing changes. `seisin check` no longer says a role's
`local_ports` reaches only clients that use `HTTP_PROXY` when tartaros is the only provider.

- **`[network] deny_addresses`: keep an allowed domain out of your LAN.** IP addresses or CIDR
  ranges an allowed name may not resolve to, on top of the loopback, link-local and metadata
  addresses the runtime already denies. Passed to `srt` as `network.deniedResolvedAddresses`; a
  value that is not an address or a range does not load, with its line. *What to do:* nothing
  unless your agents reach allowed domains from a network with hosts you care about; then add
  the private ranges (README, Configure).
- **The limits are said per sandbox.** What a process the agent leaves running does, and whether
  deleting inside the territory can be denied, depend on the sandbox a role runs under, and the
  README now says which, measured where it could be.

**Security: a territory can no longer reopen a project's `.claude`.** Settings, hooks, skills
and commands there are read or executed by Claude Code outside the sandbox, so their protection
wins over `writes = [".claude"]`, `[".claude/**"]`, nested hook grants and `["**"]`.
`seisin check` rejects a territory aimed at `.claude`; broad territories keep working with
the protected directory subtracted.

**Security: the runtime's shared temp directory is no longer writable.** sandbox-runtime grants
`/tmp/claude` to every sandbox it starts and hands it over as TMPDIR; every Claude Code session on
the machine keeps its temp files there, so any role could write beside them. seisin now denies it
in every mode and gives each run a temp directory of its own — the role's when it has one
(`isolate = "home"`, or `$TMPDIR` among its writes), else one made for that run alone — as both
`TMPDIR` and `CLAUDE_CODE_TMPDIR`. The canary probes it.

- **A file name the runtime would read as a glob no longer stops every run.** With
  `read = "territory"`, a name holding `[`, `]`, `*` or `?` beside the way to the repo (one with
  two unclosed `[` was enough) turned into an invalid pattern inside the runtime, and no run on
  that machine started. Names beside the repo no longer become rules at all (below).
- **A canary the runtime refused to start says why.** "The sandbox did not run the canary at all"
  now carries the runtime's own last lines.
- **A TMPDIR too long for the run's socket is named as such**, instead of `listen EINVAL` and a path.
- **A handoff chain always counts the role that asked.** A caller that started a chain with an
  empty or partial history let the work be handed straight back to the role that began it; the
  requester is now part of the history whatever the caller supplied.
- **Every request says where it goes.** `seisin requests`, the end of `seisin run`, the
  notification, the console and `seisin_requests` show one decision per request, made from the
  policy as it stands when the queue is read: *handed to* the owning role, *a person decides*
  (nobody or several roles own it, or it is a key), or *no handoff needed*. "Owned by" is now
  today's owner everywhere, not the one recorded at the denial; the console and the MCP used to
  say "(unowned)" about a key another role declares. `seisin requests --json` prints the queue
  as data, in the shape `seisin_requests` returns, with the decision as `handoff`.
- **`seisin run <role> --handoff <id>`** runs the role a pending request is handed to, and
  starts nothing unless the policy routes that request to that role. The requests that run
  files join its handoff chain, so work that would go back to a role it came from, or past four
  hops, stops in front of a person. seisin still starts no agent on its own: whatever starts
  roles reads the decision and runs this. `requests.jsonl` gains an optional `chain` on `asked`
  lines; queues written before read as before.
- **A denied agent is told where the work goes.** The PreToolUse hook's reason, the note after
  a failed tool call and `seisin whose` now word the same handoff decision the queue shows:
  *handed to* the owner; with two owners, *a person decides* and the agent is told not to pick
  one (it used to read "belongs to a, b — hand it over"); with no owner, *a person decides*; in a
  run started with `--handoff`, a way back is said to be a cycle and a long chain to stop. The
  sentence informs only: the roles in it are the policy's, and nothing the agent answers changes
  who takes the work. `SEISIN_HANDOFF_CHAIN` is set for a `--handoff` run and reserved: a key
  cannot be delivered under that name.
- **The package exports `requestQueue`, `decideHandoff`, `MAX_DEPTH` and `recordHandoff`**, for
  a caller that starts roles and has its own admission limits.
- **`seisin run <role> --expect-denied <path>`**, repeatable: a path the caller will probe and
  expects to be denied — an orchestrator's own canary. A denial of exactly that path is logged
  with `"expected": true` and files no request, sends no notification and is left out of
  `walls`, `review` and the console's causes; the end of the run counts it apart. Any other path,
  the directory around it included, is asked as before, and a glob is refused. The list is read
  from the parent's own argv and applied by the parent; the hook inside never suppresses
  anything.
- **`handoff = false` on a role** marks a pipeline phase rather than a worker: it keeps its
  territory and is never handed work. A write it owns goes to another owner when exactly one
  other takes handed work, and otherwise to a person, with the reason `no-receiver` — *a person
  decides: prepare owns this and takes no handed work*. `seisin run <role> --handoff <id>` for
  such a role is refused.
- **The end of a denial, measured again with real runs.** The literal sentence for a stopped
  chain is now *"Not written: <path>. A person has to decide who does it; the request <id> is
  waiting in seisin requests."*, to be passed on *"word for word and whole"*, after being told not
  to add whose file it is, who should do it or where else it could go — passed on in three runs
  of three, it was first contradicted in two; then an agent named the owner, and agents that
  headed the line with the path dropped it from a sentence that began with it. Where a chain stops, the
  agent is no longer told whose the file is or the chain it came along (with them, two runs of
  three added the owner), and the denial ends on the quoted sentence: what not to add is said
  before it, and *"Already queued…"* not at all. The session-start map does the same in a handed
  run: a wall where the chain stops is listed without its owner, and the map no longer asks the
  agent to say whose a file is — measured, an agent took the owner from there. A
  repeated denial inside `seisin run` counts this run's tries (from its canary) and names earlier
  runs apart: *"It was denied 3 time(s) in earlier runs too; this run gets the same answer"*,
  instead of telling a fresh run about its fourth try.
- **An atomic save refused at its temporary file is about the file it was saving.** Claude
  Code's Write writes `<file>.tmp.<pid>.<hex>` and renames it; refused there, nothing was queued
  and the agent looked for a missing directory. Another role's file is now asked for like any
  write (the log line carries `destination`); a file the role may write queues nothing — no grant
  can name the temporary file — and the run ends saying which files were not saved. The note
  after the failed call says the same, and to write the file with the shell.
- **A run says when the system log lost messages, and `check --system-log` measures it
  (macOS).** A flooded unified log (measured: a network filter's kernel extension at ~6,700
  lines a second) dropped kernel denials before `seisin run` read them, so a denied write filed
  no request and left nothing in `seisin log`. The run now counts the stream's *messages
  dropped* markers, ends with *"the system log dropped N batch(es) of messages during this run:
  kernel denials may be missing"*, and logs `{"event":"log-dropped","batches":N}`. `seisin check
  --system-log` measures for 3 s and names the busiest writers. The stream is now stopped with
  SIGINT: under SIGTERM `log` discarded the markers it still held. `check --system-log` exits 1
  when it measured a loss, like a failed `--verify` (and its help says so). Listed in `seisin help limits`.
- **A denied agent is told where the queued work goes, and that another path is no way
  round it.** The hook's denial ends *"Already queued as a handoff to backend: a run of backend,
  or a person, picks it up"* when the work routes to a role, and *"queued for a person"* only
  otherwise. Every denied write adds *"Do not put the change somewhere else instead (another
  path, a copy, /tmp)."* A route inside a handoff chain names the chain and its depth;
  where a chain stops (a cycle, or too deep) the agent is told neither the owner nor the chain,
  and is given, literally, the sentence to pass on: *"Not written: src/web/app.ts. A person has
  to decide who does it; the request backend:write:src/web is waiting in seisin requests."* The request a chain started from says where its chain stopped (`chainStopped`), instead of reading as handed and done. At session start, walls outside the repository
  are listed apart — *nothing to hand over; leave it* — instead of under "hand it over".
- **`check` says what a repo inside scratch costs:** *every role can write the whole repo*, with
  the fix (move it, or set `[runtime] writes`). Measured against the scratch the policy really
  gives — `[runtime] writes` when set, none under `isolate = "home"`, which used to be warned
  about anyway. New kind `territory-in-scratch`: a `writes` entry whose real path is in scratch,
  through a symlink or `..`, is every role's.
- **`seisin run <role> --handoff <id>` without `--` checked the id as a flag.** The flags that
  take a value now come from one table in both places that skip them.

**`[runtime] read = "territory"`, a canary before every run, measured on macOS and Linux**
(Debian 12, bubblewrap 0.8.0). What it closes and what it costs is in
[docs/scratch.md](docs/scratch.md#reading-only-what-the-role-needs).

- **`read = "territory"` denies the places data lives** — homes, temp directories, volumes —
  and leaves each role its repo, its territory, its run and the program it started. Opt-in;
  `"all"` stays the default and changes nothing. Roles get `reads`, `toolchain` and `verify`.
- **…including what is created there after the run starts.** Each data root is denied whole and
  what the role keeps is allowed back; earlier builds denied the siblings found at launch, so
  another run's directory made beside this one later (its MCP config, its transcript) was
  readable. Measured on both platforms with a regression test that creates the entries during
  the run. `ls` along the way to the repo no longer lists the neighbours either (on Linux it
  shows the mount points of what is kept). On Linux, a directory on the way to a write path is
  allowed back entry by entry, so an entry created there during the run is not visible until
  the next run, and one with more than 1,000 entries is refused.
- **Every run starts with a canary**, in every mode: a write outside the territory, a planted
  secret, the run's own settings and a decoy loopback port are tried from inside, beside a
  positive control. Any wrong answer and the agent is not started: exit 86, `confined=false` in
  the log. No flag skips it; it costs ~0.7 s per run. It probes with `curl`, or with `node` when
  there is no `curl`. A role with `local_binding = true` omits the loopback probe because its
  policy deliberately opens that path; every other probe still runs.
- **The run's settings are denied to the run.** They are the map of what is open.
- **The run header names the read mode.** The denial summary leaves out counts attributed to
  unrelated sandboxes.
- **`check --verify`** runs each role's `verify` inside its sandbox. `check` names PATH entries
  the mode shuts, a missing `toolchain`, a role with no `verify`, and on macOS that Claude Code
  will be signed out (its sign-in is in the login keychain; hand it a token as a key).
  `check --verify --parallel` is an experimental opt-in for speed; shared build outputs, caches,
  ports or generated files may race. Plain `--verify` stays serial.
- **`TMPPREFIX`** is set with `isolate = "home"`, so zsh heredocs land in the role's own tmp.

**Policy edits, credential output, notifications and the console, hardened** — two reviews,
[first](docs/reviews/2026-10-02.md) and [follow-up](docs/reviews/2026-10-02-followup.md).

- **Observation proposals keep the whole policy.** `init --from-observations` starts from
  the current file and adds territory and keys without discarding isolation, subtractions,
  providers, per-role network/MCP settings or comments. Removed roles and paths outside the
  repo do not become territory, and keys retain their declared directory.
- **Approvals use the policy held under the lock.** CLI and console decisions re-check the
  current policy, validate the edited text before writing or settling a request, and retain
  the file's mode. Grants accept indented lists and commented table headers and preserve CRLF.
- **Credential handling fails without exposing malformed values.** JSON fragments only
  resolve own properties; dotenv errors omit trailing credential text. The exported redactor
  handles unsorted and empty inputs, and reference resolution accepts hand-built roles.
  Scans recognise absolute protected directories, too.
- **Input caps apply to each complete message.** MCP and the audit channel count UTF-8 bytes,
  accept bursts of bounded messages, and discard an oversized frame through its newline.
  An unreadable lock respects its waiting deadline instead of spinning indefinitely.
  Seventeen regression tests and the [review evidence](docs/reviews/2026-10-02.md) cover these changes.

- **Redaction retains original input until a match is complete.** A short credential sharing
  a longer credential's prefix no longer leaves the longer value's suffix visible at a chunk
  boundary. Replacement markers are never processed as input to another replacement.
- **Notification credentials stay out of role delivery and failure messages.** Validation
  compares canonical paths, directory reads and builtin file references against the URL file.
  Fetch diagnostics report known categories without echoing the secret URL, and completed
  notifications clear their settlement timer.
- **Console links are replaced atomically with mode `0600`.** Updating an old record neither
  retains loose permissions nor writes through a planted symlink. A writer that cannot be
  signalled is no longer reported as gone.
- **Keyed runs drain their output before exiting.** The redactors end at pipe EOF rather
  than the runtime's exit event, preserving late stdout/stderr and the exit status within the
  existing drain deadline. `run --agent codex --help` also recognises the agent option's value.
  Fifteen additional regressions and the [follow-up evidence](docs/reviews/2026-10-02-followup.md)
  cover these changes.
- **CI passes the sandbox half only when all of it ran.** The gate pins the TAP reporter and
  requires tests and passes above zero and no failure, cancellation or skip; the spec reporter's
  `ℹ skipped` used to slip past it. A regression runs the workflow's actual shell step against
  passing, skipped and failing fixtures.

- **`check` no longer reports a database's implicit sidecars.** A granted `data/app.sqlite`
  warned "matches nothing in this repo" for each `-wal`, `-shm` and `-journal` not on disk, and
  counted them as individual files (`dev (3 of 5)` for a role that names two). They come with the
  database, as docs/keys.md says; a sidecar declared without its database still counts.
- **`explain <role> read keychain://x` answers about the key.** It printed `keychain:/x` and called
  it a file outside the key directories. A reference now says whether the role declares it and
  which provider resolves it.
- **`check <role>` names the files its warning points at.** The "individual files" warning sent
  the reader to `seisin check <role>` for the paths, and that command did not list them.
- **`seisin walls` says what kind of thing an unowned path is.** `dist/` and `.env` read "no role
  can write it until one claims it"; the terminal now gives the console's kind and hint
  (`unowned · build: …`, `unowned · credential: …`).

**Codex under seisin, measured** (codex 0.150.1, signed in with ChatGPT, five turns in a toy
repository). What it needs and what changed is in [docs/agents.md](docs/agents.md).

- **`-s danger-full-access` is no longer warned about.** It turns Codex's own sandbox off, and
  the turn ran; seisin said it would fail on the first command. The warning now suggests that
  flag rather than `--dangerously-bypass-approvals-and-sandbox`, which also turns off approvals.
- **Codex's control files are protected.** A project's `.codex/` whole, as `.claude/`: it holds
  `config.toml`, `hooks.json` and `rules/`, which Codex reads from any project you trust. In your
  home, file by file, since Codex writes its sessions there every turn: `config.toml`,
  `hooks.json`, `rules/`, `skills/`, `plugins/`, `managed_config.toml` and `<name>.config.toml`
  profiles. Until now only `config.toml` was. `explain` says the same: a session file under
  `~/.codex` is not protected, a rule is.
- **`seisin hook` works for Codex.** It prints only `hookSpecificOutput`: Codex drops a hook's
  answer that carries any other field, so a denial was ignored and the command ran into the
  kernel. And it reads Codex's `apply_patch`, so a file edit is recorded as `allowed` or denied
  before it runs, like a `Write`.
- **An agent's home goes to a run of that agent, and its sign-in to no other run.** `~/.claude`
  and `~/.codex` were scratch for every run, and reads are open, so any role — a `cat` — read
  `~/.codex/auth.json`, the ChatGPT tokens. `seisin run` now reads the agent off the command
  (`claude`, `codex`, through `env`, `node`/`npx` and `sh -c`), grants only that agent's home,
  and denies the other agents' sign-in files, read and write (`~/.codex/auth.json`,
  `~/.claude/.credentials.json`). A command that is no agent gets neither home. An explicit
  `[runtime] writes` is filtered the same way. `--agent claude|codex|none` names it for a wrapper
  script. `check`, the console and `explain`, which have no command, show the most a run gets,
  and `check` lists it among the standing limits. What stays open: a run of Codex reads its own
  `auth.json`.
  *Breaking for a run whose command hides the agent* (`./wrapper.sh` that starts `claude`): add
  `--agent claude`, or the agent cannot write its home.
- **`explain` and `walls` call a sign-in a sign-in.** A denied read of `~/.codex/auth.json` said
  "add it to a role's keys", which would hand a token to a role by policy.
- **`~/.codex/.tmp/plugins` is protected.** It is Codex's copy of the curated plugin marketplace,
  and `codex plugin add` installs from it as it is on disk.
- **`CODEX_HOME` is followed.** When it is set, the files Codex runs or obeys are protected
  where it points, as they are under `~/.codex`.
- **`check` warns a role that a ChatGPT sign-in cannot reach.** When Codex on this machine is
  signed in with ChatGPT and a role's list names something under `openai.com` but not
  `chatgpt.com` (or `auth.openai.com`), it says so: without `chatgpt.com` a Codex run hangs
  without printing anything. A role whose `env` passes `OPENAI_API_KEY` is left out.
- **`check` says what `local_ports` reaches.** For every role with `local_ports` it warns that
  the port list is enforced by the sandbox's proxy, so only clients that use `HTTP_PROXY` get
  there; database drivers, `psql` and `redis-cli` dial directly and are denied, on a listed port
  too. The runtime has no kernel rule for one localhost port; the evidence is in
  docs/decisions.md and a test pins it.
- **A request can be granted as its one file, not its folder.** The queue keys a write by its
  folder and granting widened to it; the console now offers "only the file" beside the folder,
  and `seisin grant <n|id> --file` does the same. It takes the same lock, checks and edit as the
  folder and lands in `seisin.toml` as a literal path. A sibling asked for later reopens the
  request instead of folding into the settled one. Because Claude Code's Write and Edit save
  through a temporary beside the file, choosing the file for a role whose last run was Claude
  Code says, in one line, that it will not be able to edit it. The canary line now records the
  agent a run ran.
- **The console is edited in `ui/src/`** (`page.html`, `style.css`, `console.js`) and built
  into the one file that ships, `ui/index.html`, by `npm run build:ui` — plain node, no new
  dependency, byte for byte. A test fails when the shipped file is not what the source builds.
  The package ships `ui/index.html` only.
- **`private = ["dir/**"]`: a folder only one role reads and writes.** Keys are read and never
  written, and a territory is read by every role, so material one role had to write ended up
  readable by all of them. A private folder is part of its owner's territory; every other role
  gets a `denyRead` and a `denyWrite` on it, in both read modes and under `isolate`. Deny-only,
  so it holds on macOS and Linux alike. Two roles cannot name the same folder or nested ones.
  `explain` says denied and names the owner, the hook stops another role's read of it, and
  neither the hook nor a run queues a request for it; `grant` refuses one. `check` shows it on
  the map and warns when it sits inside another role's territory. On Linux another role's write
  into the folder lands in a discarded tmpfs instead of being denied; the folder is untouched.
  A missing private folder is created empty on Linux by `seisin run` only; `check` and `explain`
  write nothing.
- **Claude Code updating its plugins is said as expected.** Claude Code writes plugin updates
  into `~/.claude/plugins/cache` from inside the run and the kernel denies it, correctly: plugins
  run and update outside the sandbox. Those denials read as a role stuck on something to grant.
  Now `seisin run` counts them as expected at the end, `seisin walls` and the console mark them
  "expected" and count no retries, `seisin review` lists them under "Denied as expected" instead of
  "Denied repeatedly" (so they no longer make it exit 1), and the agent is no longer told about
  them as walls.
- **`seisin review --since <date|duration>`.** `--since 2026-10-01` or `--since 7d` (also `12h`,
  `2w`) reviews only that stretch of the log, so old paths stop leading "Denied repeatedly". A
  value it cannot read is an error, not the whole log. `seisin walls --since` and the MCP's
  `seisin_causes` take the same durations.
- **`check` tells a role that names a file that Claude Code's Edit on it fails.** Claude Code
  edits by writing `<file>.tmp.<pid>.<hex>` beside the file and renaming it; a grant on the file
  does not cover that, and no grant can name it. `check` now says so per role, with the folder to
  grant instead, or the choice to let the agent write it with its shell. See docs/scratch.md.
- **`check --verbose` is about this repo.** The standing limits, the same paragraphs in every
  repo, moved to `seisin help limits`; `check` says how many there are in one line. A list of
  PATH entries prints one per line.
- **A denied temporary file no longer queues a request, and no request grants the whole repo.**
  The kernel denying `BACKLOG.md.tmp.<pid>.<hex>` at the root of the repo queued `dev:write:.`,
  which read as asking for everything. A write to a temporary file is now logged (with
  `nature: "temporary"`) and not queued, and `grant` and the console refuse a request whose grant
  would be the whole repository (`.`, `**`), with what to do instead.
- **A failed key provider's output is no longer shown.** stdout was taken out of stderr before
  stderr was printed, so a provider that printed the value only on stderr, or beside other text
  on stdout, put it in the console. The error now gives the exit status, how many bytes went to
  stderr, and the command to run by hand.
- **A key value with a NUL byte is refused** by a message that does not carry it. Node's own
  refusal to set the variable quoted the whole value.
- **A provider that ignores SIGTERM no longer holds the run.** At the deadline it is killed with
  SIGKILL, and the error says so. So is every process below it: a child the provider was waiting on
  no longer lives on after the deadline. A provider that exits on its own keeps what it started.
- **A provider's answer is taken when it exits.** One that printed the value and left a background
  process holding stdout made the run wait 60 s and report that it "did not answer".
- **A provider that prints more than 1 MiB is stopped with a message naming the limit**, not
  `ENOBUFS`.
- **`key_mode = "run-file"` writes the value exactly as given.** The trailing newline was dropped,
  which made an ed25519 ssh key invalid. `env` still drops the one newline a shell adds.
- **Each key resolution is a line in the log** (`event: "key"`: the variable's name, provider, mode,
  whether it resolved; never the value, nor the reference), as the code and docs/keys.md already said.
- **docs/keys.md:** the 1Password recipe passes `op://{ref}`, since `op read` takes the full
  reference; the keychain recipe says that `security -w` answers in hexadecimal for a value with a
  newline, tab or non-ASCII character, and how to store such a value instead.

**Runtime: bumped to `@anthropic-ai/sandbox-runtime` 0.0.79** (from 0.0.78). A path entry may
now be marked `{ "path": …, "literal": true }`, and an entry holding `*`, `?`, `[` or `]` is also
read as the path it names when that path exists. seisin still writes plain strings, so the
bracketed spelling of a deny kept shut around its allows (`.secret[s]`) matches what it did
before unless a file is literally named `.secret[s]`. The runtime's new `credentials` block is
not used. Full suite green on macOS (1061: 1055 pass, 6 skip) and Linux in Docker (1060: 1032
pass, 28 skip).

**Runtime: bumped to `@anthropic-ai/sandbox-runtime` 0.0.81** (from 0.0.79). What reaches a
seisin role: on Linux a sandboxed command can no longer create a user or mount namespace of its
own, so Chromium's own namespace sandbox, rootless podman or a nested bubblewrap stop working
inside a role (seisin does not set `allowNestedUserNamespaces`); a `denyWrite` now wins over an
`allowWrite` beneath it on Linux, as it already did on macOS; and a `credentials.files` entry wins
over read and write grants. git over SSH works through the proxy on macOS. Node's built-in HTTP
clients use the proxy by themselves (`NODE_USE_ENV_PROXY`), which seisin already set. The rest of
0.0.81 is Windows, which seisin does not run on. Full suite green on macOS (1076: 1070 pass,
6 skip; `browsers` end to end with Playwright 16/16) and Linux in Docker (1075: 1047 pass,
28 skip).

## 0.5.0 — 2026-09-30

**Breaking for a policy whose roles edit editor settings.** A role that writes a project's
`.vscode/`, `.cursor/` or `.windsurf/` is denied from this version on, unless the policy hands it
`control_files = ["ide"]`. `seisin check` names every role that has it.

**Breaking for a policy with a misspelt setting.** An unknown key or table outside `[roles.*]`
is refused with its line and the nearest real name (`"isolaet" … did you mean "isolate"`). It
used to be ignored, and a misspelt `isolate` loaded as isolation off. `runtime.redact` must be a
boolean, and `[network] allow = "one.domain"` is read as a list of one, not of its characters.

### Answers that were wrong

- **`explain` no longer calls a path outside the repository "inside" a role.** `**` matched
  `../anything`, so a role with `writes = ["**"]` was told it owned paths the kernel denies. A
  path above the root now matches only a glob that also climbs (`../shared/**` still works).
- **Only a file key grants a read.** A `keychain://` or `NAME=file://…#X` key made `explain` say
  the role declares a file it cannot read.
- **Redaction decodes across chunks.** A multi-byte character split between two chunks of the
  agent's output came out as `a��o`, and a secret containing one could pass unmasked.
- **`scan` never hides a certain hit behind the cap.** The limit counted everything, so 500 lines
  to review before a real token left it out and the command exited 0. The cap now applies only to
  what needs review, and says how many it left out. A key directory written with a trailing slash
  is excluded, the root is resolved and `.pyc` is skipped.
- **`scan` looks where the agents work.** A policy inside a repository scans that repository, as before, and prunes a checkout nested in it (somebody else's repository), naming it
  in yellow with how to scan it. A policy at the root of a folder of repositories scans the
  repositories its territories live in, whole — a credential at a repository's root is read by an
  agent working anywhere in it — and names them; each finding says whose territory it is in.
  `seisin scan --all` walks the whole folder. On one such folder: pruning every checkout read 20
  certain hits and missed the projects; walking everything took ≈155 s and reported 1,137, most in
  archives no agent works in; following the territories took ≈72 s and reported 45.
- **A denial is counted with this attempt included** under `seisin run` too; the count was one
  behind when the entry went through the socket.
- **`--help` is a question.** No command looked for it, so each took it as an argument: `ui --help`
  started the console on 4178, `wire --help` wrote `.claude/settings.json`, `watch` and `mcp` sat
  waiting, and `seisin --help` exited 2. Every command now prints its own usage for `--help` or
  `-h` and exits 0 without reading a policy; `seisin help <command>` does the same. Words after
  `--`, or after `run <role> <command>`, are still the agent's.

### The audit trail

- **`log verify` detects a chain stripped whole.** Removing `prev` from every line made an edited
  log read as a legacy one, and `verify` said intact. The start of the chain is now recorded
  beside the log the first time a chained line is written, and checked. A record made after
  chained lines already stood — a log chained by 0.4, or a record deleted and re-made — says
  `late` and how many, and `verify` repeats it: tampering before it cannot be excluded. Chained
  lines with no record are a yellow warning, not a footnote. A record left behind when the log
  was archived by hand is named as belonging to another log, with what to move or remove, and
  still fails `verify`. A last line longer than
  64 KB no longer breaks the chain, and every reader crosses rotated segments, so the console,
  `seisin_causes` and `walls` keep their history after the log rotates.
- **The time of an entry is the parent's.** A line sent from inside the sandbox carried its own `at`,
  which could move its requests out of a window or mark them as stale.
- **A decision is looked up, applied and settled under one lock** — in the console and in
  `seisin grant` / `decline` alike, so the two can no longer both act on the same request.
- Slack notifications escape `& < >` in what an agent chose.

### The hook and `seisin run`

- **The hook fails open.** A malformed event (`tool_input: null`, a path that is not a string)
  threw, the CLI exited 2, and Claude Code read that as a block. It now exits 0 and says why on
  stderr.
- **The hook runs only for the tools it reads.** `seisin wire` installed it for every tool; it now
  matches `Write|Edit|MultiEdit|NotebookEdit|Read|NotebookRead|Bash|mcp__.*`, and narrows an
  existing seisin-only `"*"` entry in place. A command's code is loaded when it runs, not all of it
  up front: a hook call went from about 140–170 ms to 90–100 ms, and Grep, Glob and TodoWrite no
  longer start it at all.
- **`seisin check` says when the hook still matches `"*"`.** A repo wired before 0.5.0 keeps
  working, so nothing asked anyone to re-run `wire`; `check` now names it (`hook-matcher-broad`) and
  says `seisin wire` narrows it in place. A `"*"` entry that also runs another command is not
  seisin's alone, `wire` leaves it, and `check` stays quiet about it.
- **A successful Bash is not searched for denials.** Output that merely contained "Permission
  denied" waited ~400 ms for a kernel line that was never coming.
- **A run that fails after it started cleans up.** A runtime that cannot start, or a key that
  cannot be resolved, exits 2 and removes the run directory and its scratch keys. A runtime killed
  by a signal exits 128+n. Attribution checks the process table at most every 250 ms instead of on
  every foreign denial.
- **A child that outlives its parent stays this run's.** A descendant reparented to init
  (`cmd &`, a package manager's daemon) made the run's own suffix look foreign, and its denials
  were counted as another run's and dropped with their requests. A suffix is foreign now only when
  its ancestry reaches another run; a line without one that arrives inside the throttle window is
  held for the re-check instead of dropped.
- **A run directory is swept only when its process is known to be gone.** The sweep called any
  error from `kill(pid, 0)` other than EPERM "dead", and removed the directory — socket and scratch
  keys — of a run it could not rule out. The log lock and the sweep now share one `alive()`: only
  ESRCH is gone, and a pid file that is not a positive pid is left alone.
- **seisin installed as a project's dependency uses the runtime it pins.** `run` looked for `srt`
  only inside seisin's own `node_modules`, where npm does not put it once it hoists the runtime to
  the project's. `npx seisin` found it anyway through PATH; `./node_modules/.bin/seisin` and
  `node node_modules/seisin/src/cli.js` said "not found", or ran under a global `srt` of another
  version. The runtime is now found the way Node finds a dependency, up through every
  `node_modules`, before PATH.

### Faster

- `seisin check` on a 32-role policy: ~1.8 s → ~0.6 s, same output byte for byte. `explain` with
  key providers: 40–80 ms → under 1 ms.
- The console answers an unchanged poll with 304, drops the per-role sandbox profile from the
  poll (it is fetched for the role on screen, and is now the real one, not a profile rebuilt in the
  page), polls only after the last answer arrives, and keeps the form you are typing in. A repeat
  of the full state costs milliseconds instead of a second. `HEAD` is refused; an oversized body
  gets 413, a failed write 500, a held lock 503.
- The MCP server no longer loads the HTTP console to share one function, and `seisin_walls` reads
  the log once.

### Runtime

- **Bumped to `@anthropic-ai/sandbox-runtime` 0.0.78** (from 0.0.77). Its changes are on Linux
  (a failing command reported 0 under zsh with the network restricted; a deny path created while
  the wrap is set up is bound), `srt --version` reports the real version, and it imports `zod/v3`
  so a tree that resolves zod 4 does not break it. Nothing in the macOS profile changed. Full suite
  green on macOS against it; the Linux half runs in CI.

### Editor settings and instruction files

- **Editor settings are control files.** `.vscode/`, `.cursor/` and `.windsurf/` are protected in
  every project inside a role's territory, like `.claude/` and git hooks: the editor applies them
  outside the sandbox as soon as they change — tasks, auto-approval, MCP servers. `sandbox-runtime`
  protects `.vscode` only under the directory a run starts in
  ([#432](https://github.com/anthropics/sandbox-runtime/issues/432)), so anywhere else it was the
  role's to change.
- **Instruction files, when the policy asks.** `[protect] instructions = true` protects
  `CLAUDE.md`, `AGENTS.md`, `GEMINI.md`, `.cursorrules`, `.windsurfrules`,
  `.github/copilot-instructions.md` and `.github/instructions/`. Off by default: nothing runs
  them, and keeping them current is ordinary work for most teams.
- **`control_files = ["ide", "instructions"]` hands a family to one role**, inside its own
  territory. Nothing else can be handed: `.claude`, git hooks, `.mcp.json` and `.envrc` stay closed
  to every role, and an unknown value refuses to load. `explain` says which setting would change a
  denial and files no request, because it is a decision about the policy, not a grant.
- **Never by `**`, never in `node_modules`.** Both families are denied literally where they exist
  and, on macOS, by one exact pattern per project root where they do not, so npm still unpacks a
  package's own `.vscode` or `AGENTS.md`, and the literal count — which is what start-up pays
  for — grows only with the files that are really there. On Linux only existing ones are
  protected, and `explain` says so; it also stops calling a different spelling protected there,
  since ext4 does not fold case.
- **The runtime's own log directories are closed.** The pinned `sandbox-runtime` makes
  `~/.npm/_logs` and `~/.claude/debug` writable behind the caller's back; a confined role created a
  file in the first while its printed territory said nothing of it. Both are denied to every role.
- A role's `git checkout` cannot update a protected file it may not write; git exits 0 and leaves
  the old version as a modification. The README's first-day section says what to do.
- **Both settings can be changed from the console.** Each role's panel has a toggle per family,
  and there is one for `[protect] instructions` (the `instructions` toggle is disabled, and says
  why, while nothing protects them). A toggle saves nothing: the console first shows the
  `denyWrite` entries each role's sandbox settings gain or lose — computed by the server from the edited
  policy — and who could then write each family; a second button saves. The edit touches only that
  role's table (or creates `[protect]` above the first role), keeps every comment, is stamped
  `# set in the console <date>`, and goes through the grants' lock. A policy that moved since the
  preview is a 409, a held lock a 503, an unknown role or family a 400. The MCP server still
  writes nothing.

### Granting and declining

- **The policy's lock and temp file moved into `.seisin/`.** Both sat beside `seisin.toml` under
  names anyone could predict, in a directory an `--observe` run or `writes = ["**"]` can write.
  A symlink planted at the temp name made the next grant turn the policy into a link into the
  role's territory; a `seisin.toml.lock` holding a live pid stopped every grant and decline. The
  temp name is now random and opened exclusively, and no role can reach either.
- **No request for a protected file, and no grant of one.** The hook still queued a denial of
  `.vscode/` or `.claude/` outside `seisin run`, and granting it added `web/.vscode/**` to
  `writes` while the kernel kept denying it. The hook now says nothing was queued, and `grant`
  and the console refuse such a request: a family names `control_files`, the rest can never be
  granted.
- **"Already has it" closes the request everywhere.** The console settled it as granted;
  `seisin grant` threw and left it pending for good. It now says it was already granted, closes
  it, and exits 0.
- **The console's memory expires after a minute.** It kept the loaded policy, and everything
  derived from it, for as long as the files it hashes stayed the same — so what depends on the
  disk around them (a key file that became a link, a provider that was installed, a control file
  that now exists) showed as first seen for the server's life. The state's tag and body also
  come from one reading now, not two.
- **An unowned path says what kind of thing it is, not who should own it.** Suggesting an owner
  was measured first, on one deployment's 318 unowned paths: right about one time in twenty, and
  the rest widened a role over git's lock files, a test's scratch and a credential. Each unowned
  cause now carries `kind` — `git`, `credential`, `temporary`, `build` or `territory` — and a
  one-line `hint` with the move that fits (a git lock: `GIT_OPTIONAL_LOCKS`, grant the
  repository and never the file; a credential: declare it as a key, never grant a write).
  Additive: in the console's causes, `seisin_causes` (and `standing.unowned.kinds`, the count per
  kind) and each `seisin review` row, which lists `territory` first and tallies the rest. A name
  made unique per run in three or more sibling places counts as scratch. On that log, 318 paths
  and 3,161 denials read as decisions; 22 and 69 are. Nothing about what is allowed changed.

### The console

- **A decision from the console needs a reason.** Approve, Decline and Decline all were one click
  with an optional box beside them, so most grants reached `seisin.toml` with no word of why. The
  server now refuses `/api/decide` and `/api/decline-all` without one (400), and a grant
  answers with the line it wrote and its number in the file, so the page can say exactly what
  changed. `seisin grant` and `seisin decline` are unchanged.
- **Walls and Denied say the same thing about one path.** Walls said `.env.local` "has no owner —
  no role can write it until one claims it", an invitation to give it one, while Denied said it is
  a credential and never to grant it. A wall on an unowned path now carries the same `kind` and
  `hint` as the cause, and every wall says what it was about (a file, a key, the network or an MCP
  tool) and how many of its hits were retries. The MCP's walls are unchanged.
- **Denied is no longer cut at twelve without saying so**, and keys, network and MCP denials are
  counted apart from files (`about` on each cause and `causes.about` per kind). The page is sent up
  to 200 causes and shows how many there are.
- **Granting says what it covers before the click.** "Asked for `docs/api.md` → granting covers
  all of `docs/**`", with whose it is today. Granting another role's path takes a second click that
  names it ("Click again to share src/api/** with frontend"), like Decline all; a Decline with an
  empty reason fills in the default and asks again, so what is recorded is on screen first. After
  a decision a notice stays with the line written and a link to it, marked, in Config file.
  Grant is the filled button; Decline is neutral. The grant is still the folder the request is
  keyed by: granting the one file would need the queue keyed by file, or a later ask for a
  sibling would fold into the settled request unseen.
- **Live, the roles table is read-only.** Its × on a path, "+ folder" and key toggles were thrown
  away on the next poll without a word. The only writes are decisions and control-files saves;
  the table stays editable in the example, under a banner that says nothing is saved.
- **The console says when it is offline.** The header kept "live" in green over a server that was
  gone or restarted with a new token, and Approve stayed clickable. After two failed polls it says
  "offline since hh:mm" or "link expired — open the new one: `seisin ui --link`", turns every write
  off, and turns them back on when the server answers. A failed decision shows its error on its own
  line instead of over the request's context.
- **Opened as a file, the example is a whole example.** Three requests, denials and walls, all
  computed from one example log the way the server computes the live state, so Activity, the KPIs
  and Denied agree; a line on top says what seisin is and to run `seisin ui`. Texts that only hold
  live ("on disk") say so only live.
- **Control files: policy-wide apart from per role, and the preview says it plainly.** The
  `[protect] instructions` switch has its own box. The preview groups the paths ("28 instruction
  files in frontend, backend, ops become denied", the list behind a disclosure), shows "becomes
  denied" in amber, names the roles the edit leaves alone and why, and shows the exact lines written
  to `seisin.toml` and where. A save needs a reason and leaves a notice with the line.
- **Smaller fixes.** "Top cause" says "none" under 40% with the largest beside it, matching the
  page. Walls count retries and denials in the same units at every level, and the nav badges say
  their unit. Causes is a tab of Denied, not a view the nav could not reach. Activity is newest
  first as it says, shows "3 min ago · 14:02" with the instant on hover, and a network or MCP denial
  says what it was ("not in the network allow list"), not "no role owns this path". Grey text
  meets AA in both themes; the role cell is a button; focus rings reach inputs; a toggle's name
  starts with its visible words. On a phone, requests stack with full-width actions and roles
  become cards. The KPI cards are full only on the landing view. Links to the README and glossary.
- **Walls and Denied say the same sentence of the same path**, from one function. Walls checked
  "has an owner" before "protected" and had no case for a path outside the repository, so on a
  real console a read of `~/.npmrc` read "add it to a role's keys" where Denied said there was
  nothing to grant; 16 of 97 paths differed. Every file wall now carries its standing, owned or not.

### Words

One word per thing, across the CLI, the console, the MCP server, the hook, the README and the
site. [The glossary](docs/glossary.md) was rewritten by context (policy, enforcement, decisions,
audit, observation, surfaces), each term with what the same word means in the tools people
already use, and a warning where that meaning differs. No setting, command, MCP tool name or
JSON field was renamed.

- **Three actors, three verbs.** The boundary — the kernel, and the runtime's proxy — **denies**.
  A person **grants** or **declines**. seisin **refuses** only input it will not accept. The npm
  description, the README and the site said the kernel "blocks" or "refuses"; they say denies.
  Diagnose's message no longer calls seisin the sandbox: the sandbox seisin set up denied it.
- **Grant, not Approve.** The console's button, its texts, the notification (`Grant: seisin grant
  …`) and the MCP descriptions say grant, which is the command. An approval elsewhere lets one
  action run now; a grant edits the policy for the next run.
- **The console's Decline sends `"declined"`.** `/api/decide` still accepts `"denied"`, and the
  queue still stores it: renaming a stored value is breaking and waits for its own release.
- **Unconfined, not unsandboxed or open.** It exists only in the example's what-if, because
  `seisin.toml` cannot express it; the live console no longer shows a card that could only say 0.
  Observed log entries are labelled observed, not "you", and the unowned kind `territory` is shown
  as *ownable*.
- **A person, not the operator or a human**, in the MCP server's texts; **team** and **run**, not
  the author's own *cell* and *round*, in the docs; example paths and test fixtures that named
  the author's repositories are neutral now.
- **New lines in the glossary:** run directory, unconfined, revoke, repeated denials, standing,
  kind, id, a person. The key mode `scratch` is documented as landing in the run's private
  directory, which it has since the run-directory fix.
- **`test/words.test.js`** reads what each surface says and fails on a word the glossary does
  not use, with each exception written down beside its reason.
- **The CLI, in the same words.** `review` says *Denied repeatedly*, *Denied connections*,
  *Unowned* and *60 entries*; `walls`, `whose`, `explain`, `check`, `grant`/`decline` help and
  the handoff notes say denied, sandbox, setting and handoff chain — and the lint now covers them.

### At the prompt

From a first-run review with a small sample repo.

- **`explain <role> read <file>` answers the read that happens.** Reads are open outside the
  `[keys]` dirs, and `explain dev read .env` said *denied — no role declares .env* about a file
  every role reads. It now says allowed, and why: outside every key dir, so every role reads it;
  move it into the key dir to make it a key. A read inside a key dir, or of a key by name, keeps
  its answer, and the advice for an undeclared key names it the way keys are written
  (`"new.txt"`, not `".secrets/new.txt"`). The MCP server's `seisin_explain` answers the same.
- **A relative path is relative to where you stand.** `explain` and `whose` read it against the
  policy's root, so from `frontend/src`, `explain frontend write app.js` said *no owner*. The
  answer prints the path the policy was asked about, root-relative.
- **`explain` refuses an action it does not know** (`unknown action "delete" — use read, write or
  mcp`, exit 2) instead of answering it as a write, and an unknown role lists the known ones with
  the nearest.

- **A request for another role's key says whose it is.** It showed `(unowned)`, because a key
  was looked up as write territory. It now shows `(declared by backend)`; `grant` warns that the
  key is shared (`shared: stripe.txt is also declared by backend — both roles read it now`) and
  writes `stripe.txt`, the form hand-written keys use, instead of `.secrets/stripe.txt`.
- **Numbers are positions, and the CLI says so.** `requests` notes that `#n` shifts as requests
  are settled and the id does not; `grant` and `decline` end with the queue renumbered on one line
  (`left, renumbered: #1 …`). Without an argument they print a usage line pointing at
  `seisin requests`.

- **`run` says only what it added.** It reprinted the whole pending queue after every run. Now
  it lists the requests this run filed, with the numbers `grant` takes, and one line —
  `this run: 1 new request(s) · 3 older pending — seisin requests` — and nothing when nothing is new.
- **`run`'s header names the territory:** `writes frontend/** (+7 scratch) · keys netlify.txt`
  instead of `writes 8 path(s) · reads 1 key(s)`. A command the role cannot find is
  `seisin: "nosuchcmd" not found on the role's PATH`, exit 127, instead of the runtime's
  `env: nosuchcmd: No such file or directory`. A missing sandbox runtime is fixed the way seisin
  was installed (in the project, globally, or in a checkout), not always with `npm i -g`.
- **Mistakes are one line, exit 2.** An unknown command says `unknown command "chek" — did you
  mean "check"?` instead of printing the whole usage; a flag a command does not take is refused
  (`check --bogus`); every unknown role lists the known ones with the nearest; `log --verdict` is
  checked, and `log --role x` with nothing for x says which roles the log does hold. `review` in a
  wired repo with no allowed action yet says so, instead of asking for `seisin wire` again.
- **`seisin <command> --help`** lists that command's flags, one or two examples and its exit
  codes. The README has the exit codes too.

- **`init` proposes what is there.** In a repo with no `.claude/agents` and no CODEOWNERS it
  proposed `src/web/**` and `src/api/**` whatever the repo held; now it is one role per top-level
  folder that holds code (dot-folders, dependencies and build output skipped), and `[keys] dir` is
  written when `.secrets/`, `secrets/` or `.keys/` exists. From CODEOWNERS it makes one role per
  owner with all of that owner's paths, instead of one per line cut at eight. The file says each
  role runs as its own `seisin run`, and that a Claude Code subagent has its parent's role. A
  second `init` points at `--force`, which keeps the old policy as `seisin.toml.bak`; `.seisin/` is
  added to an existing `.gitignore`, and said. With one agent or none, one line says what seisin
  adds over the agent's own sandbox and that it earns its setup at two roles.
- **`--observe` is described as what it does.** The README said it "records, denies nothing"; the
  key dirs, the policy and the network stay shut, and what is recorded comes from the hook. `init
  --from-observations` with nothing observed says so: run `seisin wire`, observe an agent, not a
  plain shell command.

- **`check` puts the map first.** Each warning is one line under the map; the protected paths,
  why each warning matters and the standing limits are behind `--verbose`, and the last line says
  how many there are. Exit codes are unchanged. A new warning names a territory that is not on
  disk: `frontend writes src/web/** — matches nothing in this repo`.

- **`wire` writes a hook that runs.** It wrote a bare `seisin hook`; with seisin installed in a
  project there is no `seisin` on PATH, and the hook failed on every call without a word (exit
  127). It now writes `seisin hook` when this version is on PATH, the project's
  `node_modules/.bin/seisin` when there is one, and this seisin by its full path otherwise — and
  says which. An existing bare `seisin hook` with no seisin on PATH is repointed. Outside a git
  repository it no longer says to commit the file.

- **`ui --link` says which policy it serves.** The link record is per port, so in one repo it
  returned the console another repo had started. The record now carries the policy's path;
  `--link` prints it and warns when it is not this directory's, and `ui` prints the full path of
  the policy it reads.

- **`scan` finds the `.env` it called clean.** A password in a URL (`postgres://u:p@h/db`) is a
  certain finding unless the password is a stand-in (`password`, `${DB_PASS}`, `<pass>`). And files
  that usually hold secrets by their name — `.env*`, `*.pem`, `*.key`, `id_rsa`, `id_ed25519`… but
  not `.example`, `.sample` or `.template` — found outside the key dirs are always listed, as
  *files that usually hold secrets*, not certain and without changing the exit code.

- **`walls` at a terminal speaks to the operator** (`frontend keeps hitting:` … `2 of its calls
  went into retrying these`). The second-person voice — *you have already been denied these* —
  stays where an agent reads it: the hook and the MCP server.
- **`check` says when a territory sits inside the key directory.** A key directory is closed to
  every role, so a role whose territory lies under it can write nothing — and `check` printed that
  territory as if it held. Now: `lead writes private/notes/** — inside the key directory private,
  which no role can write`. Seen in use.


## 0.4.2 — 2026-09-29

- **Small hardening across the launcher.** A `--observe` written after the command
  (with no `--`) is the command's flag, not seisin's. The console token is compared
  in constant time. Agent-chosen strings (a target, a grant, an id) are stripped of
  terminal control characters before they are printed, so they cannot repaint the
  line a person approves. `tools/call` ignores inherited property names, answers a
  null `params`, and `seisin_explain` refuses a non-string role. A request's target
  is capped like the log. `seisin.toml.observed` is denied to every role, and
  `seisin review` no longer counts a disputed line as use.

- **`init --from-observations` ignores observations the parent disputed**, so a
  `verdict:"observed"` line an agent sent for a path outside its territory can no
  longer be proposed as its policy.
- **Concurrent grants are serialized and the policy is written atomically.** Two
  approvals racing (two terminals, or a terminal and the console) used to lose
  one edit while the queue marked both done; they now take a lock and a
  temp-file + rename.
- **A leading-slash CODEOWNERS path maps to a repo-relative territory** (`/apps/`
  → `apps/**`), so `explain` and the kernel agree instead of one naming the
  machine's absolute `/apps`.
- **Glob matching no longer backtracks catastrophically.** `covers()` used a
  regex whose adjacent `.*` hung on a crafted path (nine `**` took ~26 s); it now
  uses a memoised linear matcher. A request's target becomes a glob here, so this
  was a denial of service on the hook and on `explain`.

- **A grant adds exactly what was approved.** `seisin grant` and the console rebuilt a role's list
  from every quoted string between its brackets — including paths written in a comment, and the
  reason a previous approval had left quoted in its provenance line. Approving one thing could grant
  another. The list is now read for its real items and the new entry appended; earlier provenance
  survives, and the reason is set off with «» so no reader takes it for a value.
- **The console and MCP address a request by its id, not its place in the queue.** The console
  approved by row number, counted against the queue as it stood when the page was drawn; if another
  channel settled one in between, the approval landed on whatever had moved into that place, and
  re-sending approved the next. Now the console, the MCP draft and the notify message all name the
  request's id (shell-quoted in the suggested command), and the CLI no longer matches an id by
  prefix.
- **A key can no longer be replaced by a table declared elsewhere in the file.** A `[roles]` block
  written below `[roles.a]` replaced the whole role, so a `network = []` came back as the global
  allow list, with a clean `seisin check`. A name cannot be both a key and a table in either order;
  `roles` and each role must be tables; and an unclosed array is refused in linear time.
- **The git files that execute in submodules and worktrees are denied.** `.git/config` and hooks
  were covered; the files beside them that git also runs or follows — a submodule's own config and
  hooks, `.git/config.worktree`, a worktree's `commondir` — were not. The rest of `.git` stays
  writable, so an ordinary commit is untouched.

## 0.4.1 — 2026-09-28 — tagged, not published to npm

Tagged as `v0.4.1` in git; npm never received it, and 0.4.2 carries these changes.

- **"Paths no role owns" is counted against the policy, as it always said it was.** The console's
  headline and `seisin_causes` took each path's owners from the log line written the day it was
  refused. Every grant made since left its paths counted as nobody's, so the number got worse the
  more seisin was used the way it is meant to be — measured on one deployment, 1,178 of 1,486
  refused paths shown as unowned where the policy of that day said 316. Protected surfaces, ports,
  key directories and paths outside the repository were counted too, although nobody can ever own
  them. Each refused path now has a `standing` — `unowned`, `owned`, `protected` or `outside` —
  computed from the policy as it stands; `unowned` keeps its name and now means what the page
  said. The owners the log recorded stay on each cause as `ownersThen`. `seisin review` uses the
  same classification, so the word means one thing everywhere: it used to skip keys and ports and
  count protected paths, while the console counted all four.
- **`seisin_causes` reads the whole log, as the console does.** It still read the last 4000 lines
  after the console had stopped, so an agent and a person looking at the same log saw different
  totals (3,999 against 6,630, measured) and the agent was not told. It also takes `since`, like
  the console. Its description promised that "a cause that has been granted since stops
  counting"; the counts are history and say so now, and what is measured against today's policy
  is named: `standing`, and `stillRefused` per cause.
- **The console greys a cause nobody is refused any more.** It read a field the server never
  sent, so nothing was ever greyed. Protected causes now say they are protected, instead of
  "owned by nobody".
- **A busy audit log never writes without its lock.** If another writer held the lock beyond
  the two-second ceiling, seisin used to append anyway and then remove the other writer's lock,
  allowing the hash chain to fork. The lock now names its holder: a lock left by a writer that
  died is taken over at once, and one that names nobody is taken over when stale, inside the
  wait. Only an entry that waited six seconds on a writer still alive is dropped — bookkeeping
  may fail without taking the agent down, but it may not manufacture evidence — and a drop is
  counted in `log.jsonl.dropped` and reported by `seisin log verify`, because a missing line
  leaves no break in the chain and would otherwise not show.
- **A misspelt `runtime.isolate` is refused — the config no longer loads.** Only absent/`false`,
  `true`/`"home"`, and `"credentials"` are accepted. An unknown value (`"yes"`, `1`, `"false"`)
  used to silently turn isolation off; it is now an error, so a config that loaded under 0.4.0
  may stop loading. The fix is to write one of the four values.
- **The landing now leads with ownership and coordination**, brings the field measurements and
  `seisin review` forward, and separates the enforced boundary from the things it does not
  promise. The console also points at the runtime's current repository.

## 0.4.0 — 2026-09-24

- **The console's link can be found again.** The token that authorizes the console travels only
  in the link's fragment and never in an HTTP response, so a tab that lost it had nowhere to
  recover it but the terminal that printed it once — and when that terminal was gone, so was the
  link, with `seisin ui` erroring `port is busy` at the console that was already running. Now a
  running `seisin ui` records its live link in a file only you can read (`$TMPDIR/snr/`, 0600,
  removed on exit). `seisin ui` on a busy port reopens that link instead of failing, and
  `seisin ui --link` prints it. The token now rests on disk for the life of the run rather than
  only in memory — a bounded, local-user exposure — and it still never appears in a response.
- **An MCP tool call is no longer invisible.** Until now the hook judged file
  tools and `Bash` and returned nothing for anything else, so a call like
  `mcp__supabase__execute_sql` got no verdict, no owner and no line in the log —
  the kernel does not see it either, since the MCP server runs outside the box.
  Measured first (the PreToolUse event does arrive, with the tool's own
  arguments), then read: a call is resolved to the *server* it belongs to and
  answered by the same `mcp = [...]` a role already declares. A server the role
  may not load is denied and said so; a name that is not a real
  `mcp__server__tool` is closed, not waved through; every call is recorded, so a
  policy can be written from what a run actually reached for. Nothing is queued —
  which servers a role loads is a change to its `mcp` list, not a grant a person
  approves. The finer question (which table, which project a call touches) is
  left for later, on purpose: reading it means a per-server adapter, and that is
  the line past which this would stop being "whose is it" and become a tool
  gateway.
- **The log rotates.** An append-only file that only grows is the right default
  and the wrong forever. When a segment fills (8 MiB, `SEISIN_LOG_MAX_BYTES`) it
  is retired and a fresh one is seeded whose first line chains from the retired
  segment's last hash, so `seisin log verify` holds across the cut and now walks
  every segment as one chain — a whole segment deleted or reordered in the
  middle shows, not only an edit inside one. Retired segments beyond the keep
  count (`SEISIN_LOG_KEEP`, default 5) are dropped from the oldest end; that is
  retention, and the count of segments is reported so it is not silent.

## 0.3.0 — 2026-09-24

- **Runtime bumped to `@anthropic-ai/sandbox-runtime` 0.0.77** (from 0.0.76). Full suite green on
  both kernels against it.
- **Nothing a role can write decides what runs outside the box.** seisin reads the policy, runs
  key providers and reads `file://` keys outside the sandbox, as you; git, Claude Code and direnv
  run hooks and settings from your projects outside it too. A role that could write any of those
  didn't need to escape. Measured against the kernel, each of these worked and now doesn't: a
  provider planted in a PATH directory the role writes ran on the next run; a `file://` target
  swapped for a symlink handed over another role's key; every role could open
  `~/.claude/settings.json` for writing; a nested repo's hooks could be replaced. All of them are
  now denied to the roles that could write them, from one list with a reason per entry, and
  `seisin check` shows it under **protected**. Providers are looked up only in PATH directories
  no role writes.
- **One private directory per run.** Socket, sandbox settings and `scratch` keys live in
  `$TMPDIR/snr/<run>/`, readable by that run only. Before, one role could read another's scratch
  key while both ran, and two runs of one role shared `.seisin/<role>.json`. Directories left by
  killed runs are swept.
- **Signals reach the agent, once.** SIGTERM and SIGHUP are passed to the agent and the run exits
  `128 + signal`; SIGINT is not passed on, because the terminal already sends it to the agent.
  Before, a SIGTERM or a Ctrl-C killed seisin and left the agent running with nobody recording it.
  An interrupted run exits 130, never 0: the runtime exits 0 whenever the agent dies of a signal.
- **The hook's record works on Linux.** The runtime blocks every unix socket inside the box on
  Linux, so the channel the hook reports through never arrived there. It is a FIFO on Linux now.
- **Every log line says which run wrote it and under which policy** (`run`, `policy`). Stale
  requests and walls count real runs instead of guessing from 10-minute gaps. A hook line the
  policy doesn't back is marked `disputed`.
- **`file://…#NAME` reads a `.env` the way dotenv does, or refuses.** A trailing comment was
  kept in the value; a name defined twice gave the first instead of the last; a quoted value
  across lines came back as its first line; `\n` inside double quotes (how a PEM key sits in a
  `.env`) came back as a backslash and an n. Now 16 line shapes read exactly as dotenv 16 reads
  them, and the shapes loaders disagree on (a name twice, an unquoted `#`, text after the closing
  quote, a quote that does not close) are refused.
- **Key providers stop after 60 s**, and a provider's error output has the value it printed
  taken out before it is shown.
- **Faster runs with keys.** Every run with a key waited out a 2-second exit guard; 3.0 s → 1.2 s.
- **No requests nobody can grant.** Writes to protected paths no longer file a request, a key's
  request names who declares the key, and paths outside the repo have no owner.

- **The console says when its link is stale.** Every `seisin ui` run mints a new token, so a tab
  opened before a restart used to reload into the example policy with nothing saying why. It now
  says the link is from an earlier run and to open the new one.
- **Shorter `walls` and `review`.** `walls` hides walls the role stopped hitting (three runs, same
  rule as old requests; `--all` shows them) and says "belongs to X" instead of repeating the path.
  `review` shows ten rows per section (`--all` for everything): 1,557 lines became 78 on a real log.
- **`mcp` per role.** `mcp = ["playwright"]` declares which MCP servers a role may load (`[]` is
  none, no key is "not limited"). `check`, `explain <role> mcp <server>` and the MCP tool show it.
  seisin doesn't start MCP servers, so the launcher enforces the list.
- **Time window in the console.** Quick presets (1h, 4h, 24h, 7d, 30d, all) and a "from" date.
  It filters what comes from the log: activity, denials, walls and per-role counts. The request
  queue is not filtered. `/api/state?since=<ISO>` does the same.
- **Old requests are marked.** If a role has run three times since it last asked and hasn't
  asked again, the queue says so. It is not declined or moved: that stays with a person.
- **Chromium's Mach error is explained.** The after-failure hook recognises
  `bootstrap_check_in … Permission denied (1100)` and points to `--single-process`. Real fix:
  upstream PR #598.
- **`local_ports`.** `local_ports = [8001, 8081]` lets a role reach those local ports and no
  others, through the runtime's proxy. Clients that skip the proxy (database drivers, raw
  sockets) are still refused. Arrays in `seisin.toml` now accept numbers, for this key only.
- **Refused connections are logged**, as `connect tcp:<port>` or a socket path, and `walls`
  explains them. Refusals by the proxy itself still aren't visible.
- **New mark**: an S drawn as a boundary line, used as the favicon and in the console sidebar.
- **The log is chained, and `seisin log verify` checks it.** Every line carries `prev`, the hash of
  the line before it, so editing, deleting or reordering a line shows — the log is the record of
  who was refused what, and it could be rewritten without a trace. A lock keeps several roles of
  one round, each with its own parent writing the same file, from forking the chain (tested with
  four processes at once). Lines from before this version are an unchained prefix, not tampering.
  Exit 1 on a break, for CI or a pre-commit hook. From nono's audit trail; the Merkle root and
  signature it adds on top are left for when someone asks.

- **The agent hears the refusals only the kernel saw.** PreToolUse sees the path a tool call
  names; a child process, a script or a path the regex missed reaches the agent as `Operation not
  permitted` with nothing else, and it retries — 72% of 5,617 refusals on one portfolio were the
  same role hitting the same path again. `seisin hook` now also answers PostToolUseFailure and
  PostToolUse (Bash): it reads the kernel's line from the log (it lands ~30 ms after the refusal,
  measured inside the box) and tells the agent whose the path is, how many times it has been
  refused, and to hand it over. And SessionStart — startup, resume and compact — hands the agent
  its territory and its walls before the first one. `seisin wire` installs all four, and a repo
  wired before only had PreToolUse is no longer reported as already wired. Taken from nono's
  hook-driven diagnostics, without its suggestion to widen the profile: seisin assumes the file
  is somebody else's.
- **A person hears about a new request.** `[notify]` sends one message per new request from the
  parent process — never from the role — with the role, the path, the owner and the command that
  answers it. The URL is a credential: it must live in a key directory no role declares or in the
  parent's `SEISIN_NOTIFY_URL`, which never crosses into the box even if a role names it.

- **Security: the console no longer hands its token to whoever asks.** `seisin ui` used to inline
  the token that approves requests into the page, and `/api/state` answered with no token at all
  — both resting on "an agent cannot reach loopback". `local_binding = true` makes that false on
  macOS, and a read-only review reproduced a role reading the token off `GET /` and approving its
  own request into another role's territory. The token now travels only in the fragment of the
  link `ui` opens (`#t=…`, never sent to any server), the page keeps it for the tab and wipes it
  from the address bar and history, every `/api/` route requires it, and the server only answers
  to its own `Host`. Found before release; no published version had `local_binding`.
- **Paths are read the same way everywhere.** `seisin_explain` over MCP answered "no owner" for an
  absolute path the CLI called allowed, and no surface resolved symlinks, so a path under `/tmp`
  on macOS was refused by the sentence and allowed by the kernel. One function now serves the
  CLI, the hook, `run`, `whose` and the MCP server, with a test that asks all three the same thing.

- **`never_writes`: a role can give back part of its own territory.** `writes = ["repo/**"]`
  cannot say "the whole repo except its `.git/index.lock`", and that is exactly what a role
  working in a worktree needs: it has its own index and no use for the canonical one. The
  alternative was enumerating every top-level entry of the repo but `.git` — a list that goes
  stale the day somebody adds a directory.

  - **Additive.** Absent, or an empty list, means exactly what it meant before. Nobody who
    upgrades without writing the key sees a change, and `check` says nothing about its absence.
  - **Per role, never global.** A global deny on a lock file breaks every role that commits
    there legitimately.
  - **It wins.** Its entries go to the kernel profile's `denyWrite`, which beats `allowWrite`
    however wide — the same property the config file and the key directories already rely on.
  - **A refusal names it and queues nothing.** "denied by never_writes of backend", not "belongs
    to nobody": said the second way, the agent asks, a person approves, and the subtraction is
    undone from the other side without anyone deciding to.
  - **`check` catches the ways it can look written and not be.** An unknown key in a role table
    used to be ignored in silence; for `never_write` that is failing open. It is now named, with
    the key it most likely meant. So is an entry no `writes` of the same role covers, which
    subtracts from nothing. An absolute path or a `..` refuses to load.
  - **On Linux, only paths that exist when the role starts.** bubblewrap denies by mounting over
    a path and creates it on the host if it is missing — for `.git/index.lock` that locks every
    other user out, and for good if the role is killed (measured). seisin skips those there;
    `explain` says so and `check` names them. A symlink on the way is resolved, and a database's
    sidecars (`-wal`, `-shm`, `-journal`) are subtracted with it.

- **`local_binding = true`: a role can listen on a local port.** Until now the profile set
  `allowLocalBinding: false` for everyone, so no role could start a dev server or the backend
  an end-to-end test drives — `php -S 127.0.0.1:…` and `node`'s `listen()` both died with
  `Operation not permitted`. Off by default and per role, because most roles never need it.

  **It is wider than its name**, and `check` says so. The runtime turns it into three rules:
  listen on *any* interface (`0.0.0.0` included, so a server can be reachable from the LAN),
  accept inbound, and connect to *every* port on localhost. That last one means the role can
  reach whatever else is listening on the machine — found the same day it was written, against
  a local control API with no authentication. Grant it to a role only where nothing on
  localhost would act on an unauthenticated request.

  **That is macOS.** On Linux the runtime drops the network namespace, so every role already
  has a loopback of its own: it can serve and reach its own server without the key, and reaches
  nothing on the host with it — measured in Docker (Debian 12, bubblewrap 0.8.0). `check` only
  warns on macOS.

- **TLS on macOS: Go and Node work inside the box, and `trustd = true` for what still cannot.**
  Go and Dart verify certificates by asking `com.apple.trustd.agent`, which the sandbox closes,
  so `gh`, `go get` and `flutter pub get` failed with the domain allowed — with a plain tunnel,
  no interception. seisin now sets `SSL_CERT_FILE` to the system bundle (only where it exists,
  and never over one the parent set), which Go 1.27+ uses instead of the system verifier, and
  `NODE_USE_ENV_PROXY=1` so `fetch()` uses the proxy. For Dart and for Go built before 1.27,
  `trustd = true` opens that one service for that one role, and `check` says what it costs.
  Measured: Go 1.27 and Node pass by default; `gh` (Go 1.26) and Dart pass only with the key.
  [Why, and how the other sandboxes answered it →](docs/decisions.md#trustd-every-sandbox-chose-a-side)

## 0.2.0 — 2026-09-21

- **Written down: HTTP(S) works and SSH does not, and the reason is not the one anybody
  guessed.** A field report found it and called it a design boundary; the first version of
  the docs agreed and said there is no TCP egress. Reading the runtime settled it: there is.
  It ships a SOCKS5 proxy, starts it by default, filters it by `(port, host)`, and even sets
  `GIT_SSH_COMMAND` with a `ProxyCommand` pointing at it.

  It breaks at the last link. That proxy requires SOCKS5 authentication so a denial can be
  attributed, and the helper in the `ProxyCommand` cannot send credentials — the runtime's
  own source names it: *"BSD `nc -X 5`, the stock macOS ssh ProxyCommand. Such a connection
  is NEVER tunnelled."*

  The ask that would close it is [written and verified](docs/upstream/ssh-proxycommand.md)
  against both versions, and deliberately **not filed**: two earlier asks are open and
  unanswered, and a third in ten days reads as volume rather than signal.

  Measured three ways, and the differences are the diagnosis: `curl https://…` returns 200;
  bare `ssh` cannot resolve the hostname because it never looks at a proxy; `git ls-remote`
  over SSH reaches the proxy and dies at the handshake. Use an HTTPS remote, run SSH deploys
  outside the turn, and [the write-up](docs/decisions.md#ssh-does-not-work-and-it-is-not-seisin-that-decided-that)
  says whose gap it is rather than calling it a decision.

- **The README is 1,151 lines shorter by about a third**, with the long material moved to
  `docs/` rather than cut: [keys](docs/keys.md), [agents](docs/agents.md),
  [day one](docs/first-day.md) and [scratch](docs/scratch.md) are their own pages now, and
  the front page keeps the diagram, the two GIFs and a paragraph pointing at each.

- **Written down: seisin is read through three surfaces, and a change lands in all of them.**
  The CLI, the console and the MCP server are not layers of one another — they have different
  readers and neither can do the other's work. Both halves of that rule broke on the day it
  was written: `causes` and `walls` shipped in the console and not over MCP, and a rename from
  *refuse* to *decline* reached everything except a button. A test now holds the first shape:
  anything the console derives must have an MCP tool.

- **The MCP server exposes what it had only been computing for the console.** `seisin_causes`
  returns the window grouped by path and by name, with how many causes are on paths no role
  owns; `seisin_walls` returns what a role keeps being denied and would still be denied
  today, with the calls it spent retrying. Both recompute against the policy.

  Until now an assistant got `seisin_activity` — the raw log — and had to re-derive the
  grouping without the policy, which is the half that makes the grouping mean anything. A
  person opens the console; an agent calls these; neither can do the other's work.

- **`seisin_draft_grant` now says it is read-only**, which it always was. Found by a test
  asserting every tool says so: that one did not, and it is the one where it matters, because
  the name says grant and it does not grant.

- **The console's Refuse button says Decline**, which is the word a person's action has had
  since earlier in this release. Found while re-recording the GIF.

- **The console's headline says something the log does not contain.** It led with *"74% of
  the denials is one name"*, and a field review applied this project's own test to it: did
  the number tell you anything you did not know? For somebody who reads the raw log, no —
  they had already counted it, and the console was reading the log back to them. It now also
  says how many causes are on paths **no role owns**, which needs the policy and which no
  grant settles until a person decides who owns them. On the deployment that prompted it:
  28 of 159.

- **The missing-key-floor warning reads content, not just names.** It looked for `.env`,
  `*.pem` and friends, so a credential in `notas.txt` produced nothing. Root-level small
  files are now checked against the same shapes `seisin scan` uses — root only, first hit
  only, because the full walk is `scan`'s job and this runs on every `check`.

- **`file://…#NAME` reads a JSON object as well as an env file**, sniffed from the content
  because the name lies: the file that prompted this was JSON-shaped data in a `.txt`. `#a.b`
  reaches a nested key, a literal `a.b` beats that reading, and an object or array is refused
  rather than stringified into a variable that says `[object Object]` and is called a token.

  **Those two, and no more.** A secret inside a document — a runbook, a table, a page of notes
  — is not reachable by a fragment and should not be. Extracting from prose is guessing, and a
  tool that guesses at credentials hands over the wrong one instead of failing. The error now
  distinguishes *"this file has no `TOKEN=`"* from *"nothing in this file looks like
  `NAME=value`"*, and the second says the fix is to move the secret out of the document.

- **The "no delivery mode" error no longer sends you into a second error.** It offered
  `[keys.providers.file] mode = "env"` as an alternative to `key_mode`, and that is refused —
  a built-in scheme cannot be redefined. Found in the field, on the first wall somebody hit
  trying the feature.

- **The counter's effect is not claimed.** `denied N times` ships; whether it makes an agent
  stop is not shown and will not be for a while, because 86% of the repeats it would reduce
  were one lock file that the previous release deleted outright. Both landed days apart and
  the larger cause ate the other's test case. Said in the README and in the field notes rather
  than smoothed over.

- **A policy with no credential floor, in a repo that has credentials, is now warned about.**
  `[keys] dir` is what produces `denyRead`; without it the emitted settings deny no reads at
  all, so every role reads every secret in the repository — and nothing said so. Verified
  before the fix: `keyDirs []`, `denyRead []`, and four warnings fired, none of them this one.

  The dangerous shape is a policy a script generates, which is not hypothetical. A shallow
  look at the repository root, one `readdir`, conventional names only — a project with no
  secrets is not nagged, because that is the noise that teaches people to skip warnings.

  Credit: this is `L-01` of an outside code review, which observed that the file path was
  protected and only the object path was exposed. Checking that turned out to be generous —
  the file path had the same hole.

- **`scratch` announces its path under both conventions.** It set `<NAME>_FILE`, which is the
  Docker-secrets shape — and a large family of tools already expects a path in the plain
  variable: `KUBECONFIG`, `GOOGLE_APPLICATION_CREDENTIALS`, `AWS_SHARED_CREDENTIALS_FILE`. For
  those, `KUBECONFIG_FILE` is a name nothing reads.

  Found by running `kubectl` against it instead of reasoning about it: the file was there, was
  correct, was parsed — and the variable it had been announced under was one kubectl has never
  heard of. Both are set now, both hold the path, and in this mode neither holds the value.

- **An agent that sandboxes itself is named before it starts.** `codex` confines every command
  it runs with its own Seatbelt profile, and the OS will not apply a second one to a process
  that already has one. Inside `seisin run` that is
  `sandbox-exec: sandbox_apply: Operation not permitted` — a message that names neither seisin,
  nor the agent, nor the fix.

  Worse, it does not fail at the start: the agent launches, reads, thinks, and dies on the
  first command it tries to confine, so the operator sees a turn that did nothing, which looks
  exactly like an agent with nothing to do. Re-measured while adding this: exit 71, and the
  inner command produced no output at all.

  A short **closed** list — codex on by default, gemini only with `-s` — checked before the
  spawn. It warns only when the agent's own sandbox is actually on, and it says the flag rather
  than passing it: handing somebody a bypass flag they did not write is the quiet widening this
  tool exists to refuse.

- **Every KPI is a link to its own page.** The console had five numbers on one screen and they
  pointed at two; now *waiting on you*, *unsandboxed*, *denied*, *one cause* and *spent
  retrying* each open the detail of exactly that number. A number you cannot click is
  decoration.

  **Denied, by name** is the new one worth having: `index.lock` — 1,081 denials, 74%, across
  eight paths and six roles, with every path and its count. That is the cut that says whether a
  day was a tooling problem or a territory one, and by path alone it reads backwards.
  **Walls** lists it per role with what retrying cost.

  The row itself sits outside the views, so the same five numbers are on every screen. Four of
  the five it replaces were constants — 31 roles, 31 sandboxed, 0 unsandboxed, 31 with no keys
  — and the only live one was last and the same size. Emphasis is now conditional: at zero a
  card goes quiet and says so in words.

- **A view that throws no longer takes the rest of the page with it.** Found while building the
  above: one renderer kept a reference to a box that had moved to its own page, threw on its
  first line, and every number on the screen rendered as `0` — including the ones that had
  nothing to do with it. A console whose KPIs read zero because of a typo is worse than one
  that is down, because zero is a plausible answer.

- **The console serves `/?anything`.** It matched `req.url` exactly, so any query string got a
  404 on the one page it has.

- **One word per actor, and there is a glossary now.** The tool's product is the sentence you
  read when something is stopped, and it had four words for one event — `block`, `denial`,
  `refusal`, `deny` — with `deny` naming both what the boundary does and what a person does
  about it.

  **The boundary denies. A person declines. seisin refuses a configuration it will not
  accept.** Three actors that were sharing two verbs now have three.

  `seisin decline <n>` replaces `seisin deny <n>`; the old spelling still works and is no
  longer documented. Nothing else moved: `verdict: "denied"` stays in the log and in the MCP
  schema, because that is 1,452 stored lines and a published enum against one line of command
  dispatch — the earlier attempt at this distinction renamed the expensive side.

  In the console, the panel that groups denials is `causes`, not `friction`: `seisin review`
  already had a `friction` that counts something narrower, and two screens reporting different
  numbers under one label is a thing nobody notices until they compare them.

  [docs/glossary.md](docs/glossary.md) is new and is the point — every term drifted because
  there was nowhere for a new one to collide. `CONTRIBUTING.md` now says a term reaches the
  CLI, the console, the log or the README with its line in the glossary or it does not arrive.

- ⚠️ **For embedders: `loadConfig().roles[x].writes` now includes the sidecar expansion.** A
  role declaring `["data/x.sqlite", "src/**"]` comes back with five entries, not two. That is
  deliberate — the grant and the sentence have to agree, so `ownersOf` and `explain` see them
  too — but a caller that renders `writes` as "what the user typed" wants the new
  **`writesDeclared`**, which is the unexpanded list. Nothing else on the public surface
  changed shape; the rest of this release is additive.

- **A SQLite database is declared once, not four times.** `writes = ["x.sqlite"]` now also
  grants `-wal`, `-shm` and `-journal`. Measured on one real policy: **744 of 1,248 write
  lines — 60% — were sidecars**, every one of them beside its own `.sqlite`. Verified against
  that policy after the change: **31 of 31 roles receive exactly the same paths from the
  kernel**, and the file is 504 lines instead of 1,248.

  It grants nothing new — the `-wal` is that database's pending transactions, so whoever can
  write the database can already empty it. The expansion happens when the policy loads, so
  `whose` and `explain` see it too: the owner of a database owns its `-wal`, or the boundary
  and the sentence would disagree. Closed suffix list, and only after `.sqlite` / `.sqlite3`;
  `.db` is excluded on purpose.

- **`seisin check` prints them back collapsed**, as `x.sqlite+wal+shm+journal`, and the
  "claimed by more than one role" list counts a shared database once. That list was already
  counting each sidecar separately before any of this: 77 entries where 53 was the honest
  number.

- **The README says in one sentence how this differs from a sandbox runtime**, now that there
  are good ones: they isolate the agent from your machine, seisin separates roles from each
  other inside one repository and names the owner when it blocks. They compose.

- **The console opens on what needs you, not on the policy.** It landed on Roles — a wall of
  paths rendered before anybody asked a question — while the queue of decisions sat behind a
  nav item. Reference is looked up; decisions are shown.

- **Refusals are grouped by what was refused, not by who asked**, in a new *Where the day
  went* panel, with a bar per cause and a sentence that says what the shape means. Per role
  the same list appears a hundred times: on one deployment 1,081 of 1,452 refusals were a
  single lock file across eight paths.

  **The grouping goes one level coarser than the path, and that changes the answer.** By
  path, no single cause passed 17% and the page concluded "no cause dominates" — right
  arithmetic, backwards reading. By name, 74% was one thing. One kind of thing at that scale
  is a tooling problem with a mechanical fix; the same volume spread across unrelated paths
  is a territory question that needs a person. The page now says which of the two it is
  looking at.

  A cause is greyed when the policy no longer refuses it — recomputed, not read out of the
  log — so a grant retires its row instead of leaving somebody to fix what is fixed.

- **"Retried anyway"** lists the roles still hitting walls they have already been refused,
  with the calls each one spent retrying.

- **`file://` ships built in**, because a secret in a plain file is the case this exists for
  and making it declare a provider that runs `cat` was a papercut on the only path most people
  take. `keys = ["TOKEN=file://.secrets/netlify.txt"]`, or one variable out of a file that
  holds a dozen: `"RESEND_KEY=file://.secrets/all.env#RESEND_KEY"`. Paths resolve against the
  policy's directory, not the current one. `export` and quotes come off. A fragment naming a
  key the file does not have is an error, never an empty value.

  **It grants no read**, which is the thing `keys = ["all.env"]` cannot do: a file grant is a
  file grant, so that form hands the role every variable in the file. Verified against the
  kernel. It is the only builtin and cannot be redefined — one scheme meaning two things in
  two repos is the failure this feature removes.

- **The provider contract is written down**, so a third party can add one without reading the
  source: `{ref}` substituted into an `argv` (no shell), exit 0 with the value on stdout,
  stderr passed through to the human and stdout never, any failure stops the run. With
  recipes for 1Password, Bitwarden, sops, pass, Vault, AWS and gcloud — marked for which were
  measured here and which follow the tool's documented CLI.

- **A provider script inside the repo is denied to every role**, exactly as `seisin.toml` is.
  The parent executes the provider command, unsandboxed — so a role that could rewrite
  `bin/open-vault.sh` would decide what runs outside the box. Verified against the kernel: the
  owning role writes its siblings and is refused that one file. A command found on `PATH`
  (`security`, `op`, `gpg`) is left alone; that is a machine, not a repo.

  Found by writing the documentation, which is the part worth saying: every worked example
  ended up being a script, because the config format has no escapes and a one-line shell
  pipeline cannot be spelled. The shape this protects is the shape the tool pushes you into.

- **An escaped quote says so.** `command = ["sh", "-c", "… \"$(…)\" …"]` used to fail with
  `missing comma` pointing into the middle of a pipeline. It now names the cause and the way
  out — put it in a script.

- **A key's delivered name cannot collide with one the child already needs.** Found reviewing
  the feature above as a stranger would install it: `keys = ["keychain://path"]` derived `PATH`,
  overwrote it with the secret, and the sandbox died with `env: node: No such file or directory`
  — a config mistake shaped exactly like a broken installation. Worse, `SEISIN_ROLE` is how the
  hook inside the box learns which role it is, and a key could set it. Both refused when the
  config loads, along with one name claimed by two keys, which used to deliver the second and
  drop the first in silence.

- **`seisin check` prints the provider commands**, because `[keys.providers] command` is the one
  thing in a `seisin.toml` that *executes* — in the parent, unsandboxed, as you. A config that
  arrived with a cloned repository is code you are about to run. Now named in the README and in
  `docs/decisions.md`, and `check` still runs nothing.

- **The refusal counter reads the tail of the log, not all of it.** It runs inside the hook, and
  the log never rotates: 3 ms at 372 KB, 300 ms at 37 MB, on every refusal forever.

- **A refusal remembers that it has been given before.** From the second time a role is refused
  the same thing, the sentence says so: *"you have been refused this 3 times now; it is not
  going to work on the fourth try."* Measured on a real team, **88 of 345 blocks (25%) were a
  repeat** — one role hit the same wall nineteen times. Every refusal was correct; none was a
  false positive; it still cost the calls, because correct and heard are different properties.

  **`seisin walls <role>`** prints the standing list with what retrying cost. A wall is
  **recomputed against the current policy**, not read out of the log: if the role would be
  allowed today it is not a wall, so a grant clears it on the next turn rather than when a time
  window expires. Silent on the first refusal — a counter reading `1×` every time is noise.

- **A key can be a reference instead of a file.** `keys = ["keychain://netlify-token"]`,
  resolved by a provider declared in the same file — a command with a `{ref}` placeholder, so
  adding 1Password, Bitwarden, `sops` or Vault is TOML and not code. Path keys are unchanged
  and the two forms coexist in one list.

  The parent resolves, never the confined process: the provider command holds the vault's own
  credential, and running it inside the box would put that credential in there too. An unknown
  scheme is **refused**, not ignored. A provider that fails **does not degrade** — not to
  empty, not to the file of the same name, not to a skipped key.

  **What it does not do:** it resolves the secret *at rest*, not in the agent's context. The
  value still reaches the process. That is `inject`, and `inject` is declarable but refused by
  name, because the runtime only masks a credential when the role's TLS is terminated with a CA
  of seisin's own — MITM over all of that role's traffic.

- **How a key is delivered is declared beside the permission.** `key_mode` on the role, `mode`
  on the provider, role wins. `env` passes the value as a variable; `scratch` writes it to a
  file in the run's scratch space, hands over the path as `<NAME>_FILE`, and removes it when
  the turn ends. There is **no default** — a reference with no mode is an error, because the
  two answers differ in what the agent can walk away with.

  It is called `scratch` and not `file` deliberately: the runtime has a `credentials.files`
  that takes paths and, on macOS, makes them unreadable instead of masking — failing as though
  the feature did not exist. Two names that close together, one of which fails silently, is a
  trap with a date on it.

- **`seisin check` validates references without resolving them** — the scheme, the provider,
  the mode, and whether the provider's command is on `PATH`. A broken key policy is visible
  without asking anyone's keychain for a password.

## 0.1.1 — 2026-09-20

- **`git status` in a repo you do not own stops filing permission requests.** The sandbox
  now sets `GIT_OPTIONAL_LOCKS=0`, which turns off the index refresh that `status` and
  `diff` perform as a courtesy — and it is that refresh, not the read, that takes
  `.git/index.lock`. Measured on a live portfolio before the change: of the last 60
  refusals **58 were `.git/index.lock`**, and most carried no owner at all, so not one of
  them was a territory question. A human approving those is arbitrating a mutex.

  This **removes the need for a grant rather than widening one** — the boundary does not
  move. Writing git still works: `add`, `commit` and `checkout -b` take the locks they
  require, verified against a real repo, not read from the manual. A role that wants the
  old behaviour names `GIT_OPTIONAL_LOCKS` in its `env` and sets it in the parent.

## 0.1.0 — 2026-09-17

First published version. What it is at this point:

- **`seisin run <role> -- <cmd>`** — runs any command as that role, with the boundary in the
  kernel via [`@anthropic-ai/sandbox-runtime`][srt]: Seatbelt on macOS, bubblewrap on Linux.
  Territory, keys and network egress, all deny-by-default.
- **`whose` / `explain`** — the question the boundary cannot answer on its own. When a write
  is refused, these name the role that owns the path, from inside or outside the box, and
  across a worktree and its canonical checkout.
- **The hook** (`seisin wire`) — turns a refusal into a message the agent can act on instead
  of an `EPERM` it has to guess about.
- **Requests** — a refusal leaves a queued ask behind; `seisin grant <n>` rewrites the policy
  with its provenance, and `seisin deny <n>` records why not. Approving is a terminal
  command on purpose, never a tool call.
- **`init`**, **`check`**, **`review`**, **`scan`**, **`log`**, **`ui`**, and an MCP server
  (`seisin mcp`) that is read-only by construction.
- **`[runtime] isolate`** — a role can run with its own home directory, losing the
  credentials the ordinary mode leaves reachable.

Measured, not asserted: 225 tests, 18 of which run real commands through the real kernel and
fail the build if they *skip*. Green on macOS 15 and on Debian 12.15 with bubblewrap 0.8.0,
and on Node 18/20/22 in CI at every push. What has been run against which platform, what
broke on the way, and what is still open is in
[docs/what-it-has-been-put-through.md](docs/what-it-has-been-put-through.md).

Known and documented rather than fixed: deleting inside your own territory is permitted (the
ask is [upstream](https://github.com/anthropics/sandbox-runtime/issues/545)), Windows has
never been pointed at, and `init` only reads `.claude/agents/` and `CODEOWNERS`.

[srt]: https://github.com/anthropics/sandbox-runtime
