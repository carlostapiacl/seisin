/**
 * What happens to the agent when `seisin run` is killed outright.
 *
 * SIGKILL runs no handler, and the agent sits in a process group of its own, so
 * a kill of seisin's group leaves it running with nobody holding its record. A
 * process outside the group and the sandbox holds a pipe from the run: the pipe
 * closing with no "stop" on it means the run is gone, and it kills what it has
 * followed down from the runtime.
 *
 * Followed by parent pid, so a process that has already left the tree when it is
 * looked at (a double fork) is not found: that is a limit, said in docs/runs.md.
 * A pid is remembered with its start time, so a pid the system has handed to
 * something else since is never signalled.
 *
 * Also the run's other helpers that no sandbox holds: the `log stream` that reads
 * the kernel's denials (violations.js) is seisin's child, in seisin's group, and
 * a SIGKILL to seisin alone left it running with nobody reading it — measured
 * alive 37 s later with 0.10.7, whose predicate lets so little through that it
 * seldom writes to the dead pipe and is seldom told. Named to the watchdog by pid
 * (`also`), killed with the tree, and never followed down.
 *
 * It gets an empty environment: a run's keys are in the parent's and have no
 * business here.
 */
import { spawn, execFile } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const SCAN_MS = 2_000;

/**
 * macOS: the table without `ps`.
 *
 * `ps -axo pid=,ppid=,lstart=` every two seconds was the watchdog's whole cost:
 * with ~870 processes, 90 ms of CPU each (most of it in the kernel, ps asking
 * about every task as root), ~2.5 to 4.5 % of a core for every run, and the
 * watchdog lives as long as the run. The kernel hands the same three numbers
 * out through proc_info(2), the call libproc's proc_listpids and proc_pidinfo
 * wrap: PROC_INFO_CALL_LISTPIDS (1) with PROC_ALL_PIDS (1), then
 * PROC_INFO_CALL_PIDINFO (2) with PROC_PIDTBSDINFO (3) for each pid, whose
 * struct proc_bsdinfo has pbi_pid at 12, pbi_ppid at 16 and pbi_start_tvsec at
 * 120 (sys/proc_info.h). Node has no way to make that call, so a perl that
 * ships with macOS makes it, kept running for the whole run and asked once a
 * scan: ~6 ms a table, no new process each time. A pid it may not ask about
 * (another user's) is left out, as it could not be signalled anyway.
 *
 * Checked before it is trusted: the first table has to show the lister itself,
 * as the watchdog's child. Anything else (no perl, a layout that moved, a
 * syscall that fails) and the watchdog goes back to `ps` for the rest of the run.
 * The start is the second the process started, the resolution `lstart` has, so
 * the two sources agree and a switch in the middle of a run drops nobody.
 */
const PERL = "/usr/bin/perl";
const LISTER = String.raw`$|=1;my $N=336;
while(defined(my $l=<STDIN>)){my $b="\0"x(4*65536);my $n=syscall($N,1,1,0,0,$b,length $b);
if($n>0){for my $p(unpack "l*",substr($b,0,$n)){next unless $p>0;my $i="\0"x136;
next unless syscall($N,2,$p,3,0,$i,136)==136;my($q,$pp)=unpack "x12 L L",$i;my $s=unpack "x120 Q",$i;print "$q $pp $s\n"}}
print ".\n"}`;

/** A lister started once and asked for a table at each scan; null where it cannot start. */
export function darwinLister({ perl = PERL } = {}) {
  let child;
  try { child = spawn(perl, ["-e", LISTER], { env: {}, cwd: "/", stdio: ["pipe", "pipe", "ignore"] }); }
  catch { return null; }
  let dead = false, buf = "", rows = [];
  const waiting = [];
  const fail = () => { dead = true; for (const w of waiting.splice(0)) w(null); };
  child.on("error", fail);
  child.on("exit", fail);
  child.stdin.on("error", fail);
  child.stdout.setEncoding("utf8");
  // One "pid ppid start" line per process, and "." at the end of a table.
  child.stdout.on("data", (d) => {
    const lines = (buf + d).split("\n");
    buf = lines.pop();
    for (const line of lines) {
      if (line === ".") { const done = waiting.shift(); const got = rows; rows = []; done?.(got); continue; }
      const m = /^(\d+) (\d+) (\d+)$/.exec(line);
      if (m) rows.push({ pid: Number(m[1]), ppid: Number(m[2]), start: m[3] });
    }
  });
  return {
    pid: child.pid,
    table(done) {
      if (dead) return done(null);
      waiting.push(done);
      try { child.stdin.write("\n"); } catch { fail(); }
    },
    close() { dead = true; try { child.kill("SIGKILL"); } catch {} },
  };
}

/** `lstart` ("Tue Dec 22 05:07:50 2026", local time) as the second it names. */
const startSecond = (lstart) => {
  const t = Date.parse(lstart);
  return Number.isNaN(t) ? lstart : String(Math.floor(t / 1000));
};

/** [{ pid, ppid, start }] of every process, by /proc where there is one, else ps. */
export function processTable(done) {
  if (process.platform === "linux") {
    const rows = [];
    for (const name of readdirSync("/proc")) {
      if (!/^\d+$/.test(name)) continue;
      try {
        const stat = readFileSync(`/proc/${name}/stat`, "utf8");
        // The name in parentheses may hold spaces: the fields count from its end.
        const f = stat.slice(stat.lastIndexOf(")") + 2).split(" ");
        rows.push({ pid: Number(name), ppid: Number(f[1]), start: f[19] });
      } catch {}                       // gone between the listing and the read
    }
    return done(rows);
  }
  execFile("/bin/ps", ["-axo", "pid=,ppid=,lstart="], { env: { LC_ALL: "C" }, maxBuffer: 16 * 1024 * 1024 }, (e, out) => {
    if (e) return done([]);
    done(out.split("\n").flatMap((line) => {
      const m = /^\s*(\d+)\s+(\d+)\s+(.+?)\s*$/.exec(line);
      return m ? [{ pid: Number(m[1]), ppid: Number(m[2]), start: startSecond(m[3]) }] : [];
    }));
  });
}

/**
 * The table this watchdog reads: /proc on Linux, the lister on macOS once it has
 * shown it reads true, `ps` otherwise.
 */
export function tableSource({ platform = process.platform, lister = platform === "darwin" ? darwinLister() : null, self = process.pid } = {}) {
  let trusted = null;                         // null: not checked yet
  const drop = () => { trusted = false; lister?.close(); };
  return {
    get mode() { return lister && trusted !== false ? (trusted ? "proc_info" : "proc_info?") : platform === "linux" ? "proc" : "ps"; },
    table(done) {
      if (!lister || trusted === false) return processTable(done);
      lister.table((rows) => {
        if (!rows) { drop(); return processTable(done); }
        if (trusted === null) {
          trusted = rows.some((r) => r.pid === lister.pid && r.ppid === self);
          if (!trusted) { drop(); return processTable(done); }
        }
        done(rows);
      });
    },
    close() { lister?.close(); },
  };
}

/**
 * What is followed so far, with this table added: `known` is pid → start.
 * A pid whose start has changed is another process, and is dropped.
 */
export function follow(known, table) {
  const now = new Map(table.map((r) => [r.pid, r]));
  for (const [pid, start] of known) if (now.has(pid) && now.get(pid).start !== start) known.delete(pid);
  for (let grew = true; grew;) {
    grew = false;
    for (const r of table)
      if (known.has(r.ppid) && !known.has(r.pid)) { known.set(r.pid, r.start); grew = true; }
  }
  return known;
}

/** The ones in `known` still alive as the same process. */
export const alive = (known, table) => table.filter((r) => known.get(r.pid) === r.start).map((r) => r.pid);

/**
 * Started by the run, for its runtime's pid and the pids of its other helpers
 * (`also`). `ended()` when the runtime has exited: the tree is no longer the
 * watchdog's, the helpers still are. `stop()` when the run is done with them too.
 */
export function startWatchdog(rootPid, { also = [] } = {}) {
  let child;
  try {
    child = spawn(process.execPath, [fileURLToPath(import.meta.url), String(rootPid), ...also.filter(Number.isInteger).map(String)], {
      detached: true, env: {}, cwd: "/", stdio: ["pipe", "ignore", "ignore"],
    });
  } catch { return { pid: null, ended() {}, stop() {} }; }
  child.on("error", () => {});
  child.stdin.on("error", () => {});
  child.unref();
  child.stdin.unref?.();
  return {
    pid: child.pid,
    ended() { try { child.stdin.write("ended\n"); } catch {} },
    stop() { try { child.stdin.end("stop\n"); } catch {} },
  };
}

function main(rootPid, also) {
  const known = new Map();
  const helpers = new Map();                 // pid → start, never followed down
  const source = tableSource();
  let scanning = false, treeDone = false;
  const scan = (then) => {
    if (scanning && !then) return;
    scanning = true;
    source.table((table) => {
      scanning = false;
      if (known.size === 0 && !treeDone) {
        const root = table.find((r) => r.pid === rootPid);
        if (root) known.set(rootPid, root.start);
      }
      for (const pid of also) if (!helpers.has(pid)) {
        const r = table.find((x) => x.pid === pid);
        if (r) helpers.set(pid, r.start);
      }
      if (!treeDone) follow(known, table);
      then?.(table);
    });
  };
  let timer = setInterval(scan, SCAN_MS);
  scan();

  let said = "";
  process.stdin.setEncoding("utf8");
  process.stdin.on("data", (d) => {
    said += d;
    // The runtime has exited: what it left behind is not followed any more,
    // and once the helpers are known there is nothing left to scan for.
    if (!treeDone && said.includes("ended")) {
      treeDone = true;
      known.clear();
      if (helpers.size === also.length) { clearInterval(timer); timer = null; }
    }
  });
  process.stdin.on("error", () => {});
  process.stdin.on("end", () => {
    clearInterval(timer);
    if (said.includes("stop")) { source.close(); process.exit(0); }
    // A round for what was forked while the first was being killed.
    let rounds = 3;
    const sweep = () => scan((table) => {
      const targets = [...alive(known, table), ...alive(helpers, table)];
      for (const pid of targets) {
        if (pid === process.pid || pid === rootPid && treeDone) continue;
        try { process.kill(pid, "SIGKILL"); } catch {}
      }
      if (--rounds > 0) setTimeout(sweep, 100);
      else { source.close(); process.exit(0); }
    });
    sweep();
  });
}

if (process.argv[1] === fileURLToPath(import.meta.url))
  main(Number(process.argv[2]), process.argv.slice(3).map(Number).filter(Number.isInteger));
