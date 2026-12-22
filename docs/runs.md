# The console's runs

`seisin ui` is one console, read by **role**. With runs it opens on **Overview**: whether the
boundary held, every role of the policy in one table (its runs, what needs a person, its canary,
its last run), and what needs a person across all of them, sorted the way `seisin attention` sorts
it (docs/log.md). Each role is in the sidebar, and its page says what it may do (writes, reads,
keys, network, the sandbox that holds it), what it was denied across its runs, and its runs. A run
opens in place, under the role, as that role lived it: the canary, each denial once with its count
and where it stands, what the record dropped. **Runs** lists every run, and one opens under its
role. Every view shares one filter (window, team, the launcher's word for the run, work item,
status, outcome), so a work item picked there is that work item whole. The runs come from one of
three places:

- **A repository with no launcher:** from its own log. Every line `seisin run` writes names its
  run, so there is nothing to set up.
- **A launcher that keeps a folder per run:** a policy names the directory, relative to the
  policy file, and the launcher it is lent by:

  ```toml
  [console]
  runs = ".my-harness/seisin/runs"
  launcher = "my-harness"
  ```

- **No policy at hand:** `seisin ui --runs <dir>` is the same console over the directory alone,
  on port 4179 unless told otherwise.

```bash
seisin ui                                    # the policy, and its runs, on 127.0.0.1:4178
seisin ui --link                             # the link of the one already running
seisin ui --runs <dir>                       # the directory alone, on 127.0.0.1:4179
seisin ui --runs <dir> --link --json         # its link, for a program: nothing opened
```

**Runs** lists every run, newest first, filtered by team, role, work item, status and
outcome. A run opens under the role it ran as, as a timeline: its canary, each denial once with its
count and where it stands, what the record dropped, what it asked for, and the policy it held under
(with what `--only` and `--deny` took away). There is no console of one run.

## Read only

A run is never granted from. What it was lent is the launcher's to lend, and a grant written
into an archived policy would change nothing anywhere. With `[console] launcher` the whole
console reads this way, because two places that approve the same thing are one too many:

- every route that writes (`/api/decide`, `/api/decline-all`, `/api/control-files`) answers
  **405**, as does any method but `GET` and `HEAD`, when there is no policy or a launcher lends it;
- the page has no **Waiting on you**. A denial says *Not granted here: access is asked for in
  `<launcher>`*. A request the run asked for is in its timeline (`/api/timeline`), to ask for there;
- a request queue an older seisin left in the old form is shown as an error, never migrated.

`[console] launcher` closes the console, not the CLI: `seisin grant` still does what a person
at a terminal tells it.

The token travels only in the link's fragment, never in
a response, and every `/api/` route asks for it.

## The directory: the contract

`<dir>` holds **one folder per run, named by the run's id.** That name is what `run=` takes,
so it may hold letters, digits, `.`, `_` and `-`, start with a letter or a digit, and run up
to 128 characters. Anything else in `<dir>` (a file, a folder with another name) is skipped.

```
<dir>/
  <run_id>/
    seisin.toml          the policy the run ran under, as it was written for it. A run
                         narrowed from one policy has none here: what it held under is
                         in .seisin/policies/, and the newest there is read instead
    .seisin/             what seisin kept beside it: log.jsonl (and rotated log.jsonl.N),
                         requests.jsonl
    run.json             the launcher's word on the run (optional)
```

`run.json` is one JSON object. The console reads these fields, as strings, and ignores the
rest:

| field | what it is |
|---|---|
| `run_id` | shown as the run's name; defaults to the folder's name |
| `team` | filter and grouping |
| `work_item` | filter, e.g. `WI-41` |
| `role` | the launcher's role for the run (planner, executor, reviewer…), a filter. Not a seisin role: those are in `seisin.toml` |
| `repo` | shown, and searched |
| `started_at`, `ended_at` | ISO dates. Newest first by `started_at` |
| `status` | the launcher's verdict (done, failed…), a filter |
| `launcher` | named in "ask for it in …" (e.g. `my-harness`) |

Beside the launcher's `status`, each run gets seisin's own `outcome`:

| outcome | when |
|---|---|
| `refused` | its canary failed: the boundary did not hold, nothing ran |
| `denied` | it ran, and was denied at least one file or host |
| `clean` | its canary passed, and it was denied neither. The OS's own housekeeping (`kind: "system"`) and the canary's expected probes do not count |
| `no-record` | nothing says the boundary held: no log, or no passed canary in it. It was not found clean, there is nothing to tell |
| `unread` | its policy is missing or does not load; the error is shown |

A run whose system log dropped kernel messages (macOS, a flooded unified log) reads its own window
back from the stored log once at the end (`log-recovered`, bounded by `SEISIN_RECOVER_MS`, 60 s by
default). If that could not read everything back, the run also says **record incomplete**: the
boundary held, but some of its denials may be missing from the log.

A run may send at most `SEISIN_HOOK_MAX` lines (5,000 by default) through the hook's socket. Past
that the rest is not written, `hook-capped` says so once, and the run also reads **record
incomplete**: a run that sends lines in a loop would otherwise rotate its own kernel denials out
of the log.

The last line of every run is `run-end`: its exit (and signal), the kernel denials attributed to
it, to other runs (`foreign`) and to nobody (`unattributed`), the batches the system log dropped
and the ones recovered, and how many lines the hook sent and how many were capped. A run without
one did not end through seisin (killed, or its log cut short). A launcher that keeps the hash of
that line outside the state directory can tell later that nothing after it was removed: the chain
alone shows an edit or a deletion inside the log, not a tail cut off.

**When something is missing:**

- **No `run.json`**, or one that is not a JSON object: the run is listed under its folder's
  name, with no team, role, work item or status. Its start and end come from the first and
  last line of its log.
- **`.seisin/` missing or empty**: the run is listed as `no-record`, with nothing denied.
- **No policy at all** (no `seisin.toml`, no `seisin.json`, nothing in `.seisin/policies/`), or one that does not parse: the run is listed as `unread`, with the
  reason, and does not open.

**What counts as a retry.** Across runs, every denial after the first of the same thing in
the same run, system denials aside. An archived run's policy does not change, so a repeat is a
retry against a wall that was still there.

**The policy a run held under**, in its timeline, is read again from its archived
`seisin.toml` (or `.seisin/policies/`), against the archive folder. Relative territory resolves
there, not in the worktree the run had.

## Writing runs in this shape: `--policy`, `--state-dir`, `--run-id`

A launcher does not have to copy anything out of a worktree. Give each run a folder under
`<dir>`, write the policy into it, and start the run from the worktree with:

```bash
cd <worktree>
seisin run agent --policy <dir>/<run_id>/seisin.json --state-dir <dir>/<run_id>/.seisin \
  --run-id <run_id> -- claude -p "…"
```

`--run-id` is stricter than a folder name: letters, digits, `_` and `-`, up to 64 characters (no
`.`). An id that fits it fits both.

- `--policy <file>` reads the policy from that file and roots it at the working directory,
  so the territory is the worktree and nothing of seisin's is written into it (no
  `seisin.toml` to keep out of git, no `.seisin/` to copy). The file may be `seisin.toml`, or
  `seisin.json` for a launcher that generates the policy: JSON can hold a quote in a value,
  and it is read as strictly (same settings, a key written twice refused). A JSON policy is
  changed where it is generated, so `grant` does not edit it.
- `--state-dir <dir>` keeps the log and the request queue there. With `<dir>/<run_id>/.seisin`
  the run is already in the shape this console reads, while it runs and after.
- `--run-id <id>` names the run in the log with the launcher's id, so one run's lines and the
  launcher's records join on the same key.
- `seisin check --json` says which of these the installed seisin supports (`capabilities`),
  and the sandbox, path and version each role gets.

`--policy` and `--state-dir` work with any command (`seisin whose`, `seisin walls`…), the same
way.

## One policy for every run: `--only`, `--deny`, `--var`

Most of what a launcher writes per run is the same every time. Measured on a pilot over 275 runs: four
of its five kinds of agent never wrote anything, and what changed between runs of the fifth was which
folders that task could write and which tests it could not touch. So a launcher can keep one policy with
a role per kind of agent, and say the rest on the line:

```toml
[runtime]
read = "territory"
isolate = "credentials"
writes = ["$RUN/home", "$RUN/tmp"]

[roles.planner]
writes = []
reads = ["$RUN/config", "$AGENT_BIN"]
local_ports = ["$MCP_PORT"]

[roles.executor]
writes = ["**"]
reads = ["$RUN/config", "$AGENT_BIN"]
local_ports = ["$MCP_PORT"]
```

```bash
cd <worktree>
seisin run executor --policy <dir>/seisin.toml --state-dir <dir>/runs/<run_id>/.seisin --run-id <run_id> \
  --var RUN=<run folder> --var AGENT_BIN=<agent's folder> --var MCP_PORT=8769 \
  --only "src/api/**" --deny "src/api/held.test.ts" -- claude -p "…"
```

- **`--only <glob>`** is all this run may write. Each one has to be inside what the role may write, or the
  run does not start. It is worked out only when the answer is certain: the same text, `**`, or a subtree
  that holds it. Under a ceiling with a wildcard in the middle, name the same glob or widen the ceiling.
- **`--deny <glob>`** is added to the role's `never_writes` for this run. On Linux a path has to exist to be
  closed, so a `--deny` on one that does not exist stops the run.
- **`--var NAME=value`** fills `$NAME` in `reads`, `toolchain`, `local_ports`, `verify` and `[runtime]
  writes`. Nowhere else: a variable cannot name a territory, a host, a key, or anything seisin executes.
  A run with a value missing for its role does not start. `check`, `explain` and the MCP server have no run
  to ask, so they leave that entry out, and `check` says which.

The role in the file is the most a run can have, and that is what a person reviews. What a run held under
is written to `<state-dir>/policies/<hash>.json`, and `<hash>` is the `policy` on its log lines. A line
with `event: "narrowed"` names the policy it came from, what it took away and which variables it was given,
by name. A folder with no `seisin.toml` or `seisin.json` of its own is read from there, so these runs need
nothing else to appear in this console.

An `--only` another one covers (`src/api/a.ts` beside `src/api/**`) is left out of the policy, which changes nothing
the run may write. Each path left costs rules in the sandbox's profile, and on macOS the profile has a size limit:
measured with a policy of 16 reads and paths of about 100 characters, 45 distinct paths start and 46 do not. Past it
the run does not start.

`--only` is refused before anything starts when the repo, or a path of the role, sits inside what `[runtime] writes`
gives every role as scratch (`/tmp` and `~/.cache` by default), because scratch is written around it. Move the repo,
or set `[runtime] writes` to a list that leaves it out. `--deny` closes its path inside scratch too.

A write refused only because of `--only` or `--deny` is in the log and not in the request queue: the role
already has it in the policy, so no grant could answer it. What the role does not have at all is still asked.
The agent is told the same: `--only` left it out of this run, no grant changes that, and nothing was queued.

## When `seisin run` is killed

A SIGTERM or SIGHUP is passed on to the agent. A SIGKILL runs no handler, and the agent has a process group of its own,
so a kill of seisin's group does not reach it. A small process outside the group and the sandbox holds a pipe from the
run, and if the pipe closes without the run having said it finished, it kills what it has followed from the runtime
down by parent pid, a child in its own session included, and the `log stream` that was reading the kernel's denials
for the run (before 0.10.8 a SIGKILL to seisin alone left that stream running, measured alive 37 s later).

It looks at the process table every two seconds. On macOS it reads it from the kernel through proc_info(2), with a
perl that ships with the system kept running for the whole run: about 8 ms of CPU a look, where `ps` cost ~90 ms
with ~870 processes (2.5 to 4.5 % of a core for each run, for as long as the run lasts). Without that perl, or if
its first answer does not show itself, it uses `ps` as before.

Measured on macOS. **A process that double-forks is not caught**: once it has left the tree it cannot be found, and on
macOS there is no way to adopt orphans. It stays confined by the sandbox and can keep writing inside its territory. A
launcher with a folder only that run uses can look for what still has it open.

## Links

The console's link, as `seisin ui --runs` prints it:

```
http://127.0.0.1:4179/#t=<token>
```

One run: the same link with `&run=<run_id>` after the token:

```
http://127.0.0.1:4179/#t=<token>&run=01M5EXEC0A
```

The page takes the token and the run from the fragment, keeps the token for the tab, and opens
the run under the role it ran as (`#role/<role>/run/<run_id>`, which a reload keeps). A run it
cannot find is searched for in **Runs**. One server serves every run: a panel links to each
without starting anything per run.

A program reads one run as `GET /api/timeline?run=<run_id>&role=<role>` (with the token in
`x-seisin-token`): its events in order, `held` (what the role could do), `narrowed`, and
`requests`.

`seisin ui --runs <dir> --link --json` prints, without starting or opening anything:

```json
{"running":true,"url":"http://127.0.0.1:4179/#t=…","port":4179,"mode":"runs","dir":"/…/runs"}
```

or `{"running":false,"port":4179}` when no console is up on that port. The URL carries the
token, so whatever reads it should hand it on as a link, never log it. The record it is read
from is a 0600 file under this user's runs root, removed when the console stops.

## How many

Measured on 2026-10-26 with 600 runs, 31 MB of logs copied from a real pilot (macOS, Node
24). The first read of the directory took **4–5 s**; the server starts it as soon as it
listens. After that each run is remembered by the signature of its files (stats only, no
directory listing), and a poll of `/api/runs` took **~0.2 s** warm, or less with a filter. A run
that is archived does not change, so it is never read twice.

Measured again on 2026-11-27 with 1,137 runs, 101 MB, on a machine running a pilot: the first read
took 20 to 60 s. It is done a slice at a time, so the page loads at once and says how far the
read got ("Reading the runs: 383 of 1,141…"); `/api/info` carries the same count as `reading`
while it lasts, and only `/api/runs` waits for it.

Measured again on 2026-12-22 with a copy of a pilot's 12,501 runs (811 MB, macOS, Node 24, a load
average of 10 to 33 from other work). Before 0.10.8 every reader summarized every run and applied
`--since` after: `seisin attention --since 24h` took **51 s** (and 75 s, measured that morning
under a heavier load), an MCP's first `seisin_attention` 84 s. Three changes:

- **A window reads only the runs written in it.** A run whose log and `run.json` were both last
  written before `--since` (or `?since=`, or the MCP's `since`) did not start in it: its start is
  the log's first line or what `run.json` says, and neither was written after the file that holds
  it. Two stats a run, and nothing more for those. `total` still counts every folder; the
  filters' counts (`facets`) are over the runs read.
- **What a run comes to is kept on disk**, keyed by the stats of its files and by the format and
  the seisin version that wrote it, in seisin's own runs root (`$TMPDIR/snr/.cache/`, private to
  the user and shut to every sandboxed run), never in the runs directory, which stays read only.
  Each `seisin mcp`, the console and `seisin attention` share it: the first to read a run pays
  for it. `SEISIN_RUNS_CACHE=off` keeps it in memory only. 136 MB for the 12,501.
- **A policy the runs share is parsed once.** It was a third of a cold read.

| over 12,501 runs | before | 0.10.8 |
|---|---|---|
| `attention --since 24h` (653 runs in it), nothing kept on disk | 51 s | 1.8 s |
| the same, kept on disk | — | 0.5 s |
| `attention`, every run, nothing kept | — | 61 s (once) |
| `attention`, every run, kept | — | 3.3–5 s |

The results are the same as before, compared field by field over the 653 runs of the window.
