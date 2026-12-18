/**
 * Everything that decides how output looks, and nothing that decides anything else.
 *
 * This exists because the commands used to do both. A function that computes a
 * verdict and paints it in the same breath can only be tested by running the
 * binary and matching a regular expression against its stdout — which is what
 * the suite was doing eight times, and which tests the renderer as much as the
 * logic. Split apart, the decision returns data and the test reads a field.
 *
 * Nothing here reads config, touches the filesystem, or exits. If a change to
 * this file could alter what seisin allows, it is in the wrong file.
 */

/**
 * ANSI codes, or empty strings when nobody is watching.
 *
 * Resolved once at import: a pipe does not become a terminal halfway through a
 * command. `NO_COLOR` is honoured because this prints into logs and CI.
 */
export const C =
  process.stdout.isTTY && !process.env.NO_COLOR
    ? {
        dim: "\x1b[2m", b: "\x1b[1m", off: "\x1b[0m",
        red: "\x1b[31m", green: "\x1b[32m", yellow: "\x1b[33m", blue: "\x1b[34m",
      }
    : { dim: "", b: "", off: "", red: "", green: "", yellow: "", blue: "" };

/**
 * A value chosen by an agent (a target, a grant, an id) made safe to print.
 *
 * `target` and the id built from it are strings the agent picked, and they were
 * written to the terminal raw. Terminal escape sequences (ESC, CR, other C0
 * controls) let such a string repaint the line a person reads before approving.
 * On disk they are already JSON-escaped; this is for the screen. Stripped, not
 * rendered, so what shows is the literal path with the control bytes removed.
 */
// Also the characters that change what is shown without showing themselves:
// bidirectional overrides and isolates (U+202A–202E, U+2066–2069), zero-width
// ones (U+200B–200F, U+2060, U+FEFF) and the line and paragraph separators.
export const safe = (s) => String(s ?? "").replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2060-\u2069\ufeff]/g, "");

export const out = (s) => process.stdout.write(s);
/**
 * stderr is its own stream. `C` is resolved on stdout, and `seisin run` prints
 * its banner and its denials here: `seisin run x -- agent 2> run.log` filled the
 * log with escape codes. Taken out when nobody watches this stream.
 */
const ERR_COLOR = Boolean(process.stderr.isTTY) && !process.env.NO_COLOR;
export const ANSI = /\x1b\[[0-9;]*m/g;
export const err = (s) => process.stderr.write(ERR_COLOR ? s : String(s).replace(ANSI, ""));

/**
 * Settles once stdout and stderr have handed over all that was written to them.
 *
 * Through a pipe, a write takes what the kernel's buffer holds and queues the
 * rest, and `process.exit` throws that queue away: a large answer reached its
 * reader cut at a multiple of 64 KB, with status 0 and nothing on stderr. No
 * timer here, for the same reason: a timer is a way to lose the end of the
 * output. A reader that has gone away settles this at once, with EPIPE, which
 * is not the exit status's business and is not reported.
 */
export function drained() {
  return Promise.all([process.stdout, process.stderr].map((s) => new Promise((done) => {
    s.on("error", () => {});
    if (!s.writableLength) return done();
    s.write("", () => done());
  })));
}

/* ── the map ──────────────────────────────────────────────────────────── */

/**
 * A database's sidecars, shown as the database.
 *
 * `writes` carries the expansion because the grant and the sentence have to
 * agree — see config.js. Printing all four is then honest and unreadable: on a
 * real policy it turned eight databases into thirty-two rows of the same name
 * with three suffixes, which is what the expansion existed to remove.
 *
 * So the list is collapsed back for DISPLAY only, and only where the base is
 * present, and it says the sidecars are there rather than hiding them. A
 * sidecar declared without its database still prints on its own line — that is
 * unusual enough to be worth seeing.
 */
const SIDECAR_RE = /-(wal|shm|journal)$/;

export function collapseSidecars(paths) {
  const have = new Set(paths);
  const out = [];
  for (const p of paths) {
    const base = p.replace(SIDECAR_RE, "");
    if (SIDECAR_RE.test(p) && have.has(base)) continue;      // shown on its base
    out.push(SIDECAR_RE.test(p) || !have.has(p + "-wal") ? p : `${p}${C.dim}+wal+shm+journal${C.off}`);
  }
  return out;
}

/**
 * The `check` report, as text. Takes the object `inspect()` returns.
 *
 * The map and one line per warning first; the paragraphs behind `verbose`.
 * On a three-role repo the full report ran to forty lines of explanation under
 * a six-line map, and the one warning a person could act on sat in the middle.
 * Nothing is dropped: the protected paths, each warning's reason and the
 * standing limits are one flag away, and the footer says how many.
 */
export function renderReport(report, { verbose = true } = {}) {
  const lines = [`\n${C.b}${report.where}${C.off}\n\n`];
  const width = Math.max(...report.roles.map((r) => r.name.length), 4);

  for (const r of report.roles) {
    const writes = collapseSidecars(r.writes).join(" ") || `${C.dim}nothing${C.off}`;
    const keys = r.keys.length ? r.keys.join(" ") : `${C.dim}none${C.off}`;
    lines.push(`  ${C.b}${r.name.padEnd(width)}${C.off}  ${C.blue}writes${C.off} ${writes}\n`);
    // Only when present: absent is the default, and a "never_writes nothing" line
    // on every role is noise that teaches the reader to skip the one that matters.
    if (r.private?.length)
      lines.push(`  ${" ".repeat(width)}  ${C.yellow}private${C.off} ${r.private.join(" ")} ${C.dim}(only this role reads or writes it)${C.off}\n`);
    if (r.neverWrites?.length)
      lines.push(`  ${" ".repeat(width)}  ${C.yellow}never${C.off}  ${collapseSidecars(r.neverWrites).join(" ")}\n`);
    if (r.trustd)
      lines.push(`  ${" ".repeat(width)}  ${C.yellow}trustd${C.off} TLS through the system verifier (trustd)\n`);
    if (r.localBinding)
      lines.push(`  ${" ".repeat(width)}  ${C.yellow}listen${C.off} local ports (local_binding)\n`);
    if (r.mcp)
      lines.push(`  ${" ".repeat(width)}  ${C.yellow}mcp${C.off}    ${r.mcp.length ? r.mcp.join(" ") : "none"} ${C.dim}(declared; the launcher enforces it)${C.off}\n`);
    if (r.localPorts?.length)
      lines.push(`  ${" ".repeat(width)}  ${C.yellow}reach${C.off}  localhost ${r.localPorts.join(" ")} ${C.dim}(local_ports, through the proxy)${C.off}\n`);
    if (r.reads?.length)
      lines.push(`  ${" ".repeat(width)}  ${C.blue}reads${C.off}  ${r.reads.join(" ")}\n`);
    if (r.toolchain?.length)
      lines.push(`  ${" ".repeat(width)}  ${C.blue}tools${C.off}  ${r.toolchain.join(" ")}\n`);
    if (r.verify)
      lines.push(`  ${" ".repeat(width)}  ${C.blue}verify${C.off} ${r.verify.join(" ")}\n`);
    lines.push(`  ${" ".repeat(width)}  ${C.green}keys${C.off}   ${keys}\n\n`);
  }

  if (report.providers?.length) {
    lines.push(`  ${C.b}key providers${C.off} ${C.dim}— seisin runs these itself, outside the sandbox, as you${C.off}\n`);
    for (const p of report.providers)
      lines.push(`  ${C.green}${p.name}${C.off}  ${p.command.join(" ")}${p.mode ? `  ${C.dim}(${p.mode})${C.off}` : ""}\n`);
    lines.push("\n");
  }

  // What the kernel refuses inside a territory, and why. Shown because each one
  // takes something from a territory as written; capped because a monorepo has
  // a hooks directory per package and the reader needs the shape, not all 200.
  if (report.protected?.length && verbose) {
    const root = report.where ? report.where.replace(/\/[^/]*$/, "/") : "";
    const show = (p) => (root && p.startsWith(root) ? p.slice(root.length) : p.replace(/^\/Users\/[^/]+|^\/home\/[^/]+/, "~"));
    lines.push(`  ${C.b}protected${C.off} ${C.dim}— inside a territory, denied anyway: something outside the sandbox runs or reads it${C.off}\n`);
    const LIMIT = 12;
    for (const e of report.protected.slice(0, LIMIT)) {
      const who = e.roles.length > 3 ? `${e.roles.slice(0, 3).join(", ")} +${e.roles.length - 3}` : e.roles.join(", ");
      lines.push(`  ${show(e.path)}  ${C.dim}${e.why} · ${who}${C.off}\n`);
    }
    if (report.protected.length > LIMIT)
      lines.push(`  ${C.dim}… and ${report.protected.length - LIMIT} more${C.off}\n`);
    lines.push("\n");
  }

  if (!verbose) {
    for (const w of report.warnings) lines.push(`  ${C.yellow}${w.headline}${C.off}\n`);
    if (report.warnings.length) lines.push("\n");
    const more = [
      report.protected?.length ? `${report.protected.length} protected path(s)` : "",
      report.warnings.some((w) => w.detail) ? "why each warning matters" : "",
    ].filter(Boolean);
    if (more.length) lines.push(`  ${C.dim}seisin check --verbose: ${more.join(", ")}${C.off}\n`);
    lines.push(limitsLine(report), "\n");
    return lines.join("");
  }

  for (const w of report.warnings) {
    lines.push(`  ${C.yellow}${w.headline}${C.off}\n`);
    if (w.detail) lines.push(`  ${C.dim}${w.detail}${C.off}\n`);
    // A list is a list: one entry per line, not a sentence of twenty paths.
    for (const item of w.items ?? []) lines.push(`    ${C.dim}${item}${C.off}\n`);
    lines.push("\n");
  }

  // The standing limits are the same in every repo, so they are one line here
  // and the paragraphs are `seisin help limits` — six of them closed every
  // verbose report, under the part that was about this repo.
  lines.push(limitsLine(report), "\n");
  return lines.join("");
}

/** Where the standing limits are, or nothing when the report carries none. */
function limitsLine(report) {
  const n = report.limits?.length ?? 0;
  return n ? `  ${C.dim}${n} standing limit(s) apply to every repo: seisin help limits${C.off}\n` : "";
}

/* ── one verdict ──────────────────────────────────────────────────────── */

/** The `explain` answer, as text. Takes what `owners.explain()` returns. */
export function renderVerdict(role, action, target, verdict) {
  const head = verdict.allowed ? `${C.green}allowed${C.off}` : `${C.yellow}denied${C.off}`;
  return `\n  ${head}  ${C.b}${role}${C.off} ${action} ${safe(target)}\n  ${C.dim}${safe(verdict.reason)}${C.off}\n\n`;
}

/* ── the log ──────────────────────────────────────────────────────────── */

/**
 * One log entry, one line, always the same shape.
 *
 * Denials are amber and not red on purpose: a role stopped at its own border is
 * the system working, and painting routine correctness as an error teaches
 * people to stop reading the colour.
 */
export function renderEntry(e) {
  if (e.event === "canary") {
    const mark = e.confined ? `${C.green}canary passed${C.off}` : `${C.red}canary failed${C.off}`;
    const why = e.reasons?.length ? `  ${C.dim}${e.reasons.join("; ")}${C.off}` : "";
    return `  ${C.dim}${(e.at ?? "").slice(11, 19)}${C.off}  ${mark}  ${C.b}${e.role}${C.off}${why}\n`;
  }
  if (e.event === "narrowed") {
    const what = [...(e.only ?? []).map((g) => `only ${g}`), ...(e.deny ?? []).map((g) => `not ${g}`)].map(safe).join(", ");
    return `  ${C.dim}${(e.at ?? "").slice(11, 19)}${C.off}  ${C.dim}narrowed${C.off}  ${C.b}${e.role}${C.off} ${C.dim}${what || "as written"}${C.off}\n`;
  }
  if (e.event === "log-dropped") {
    const mark = `${C.yellow}log dropped${C.off}`;
    return `  ${C.dim}${(e.at ?? "").slice(11, 19)}${C.off}  ${mark}  ${C.b}${e.role}${C.off} ${C.dim}${e.batches} batch(es) of live system log messages lost${C.off}\n`;
  }
  // What the stored log gave back. A failure is the case where kernel denials
  // really are missing, so it carries the warning the drop alone used to.
  if (e.event === "log-recovered") {
    const t = `  ${C.dim}${(e.at ?? "").slice(11, 19)}${C.off}  `;
    return e.error
      ? `${t}${C.yellow}log not recovered${C.off}  ${C.b}${e.role}${C.off} ${C.dim}${safe(String(e.error))} — kernel denials may be missing${C.off}\n`
      : `${t}${C.dim}log recovered${C.off}  ${C.b}${e.role}${C.off} ${C.dim}${Number(e.recovered) || 0} denial(s) read back from the stored log${C.off}\n`;
  }
  if (e.event === "key") {
    const mark = e.ok ? `${C.green}key resolved${C.off}` : `${C.red}key failed${C.off}`;
    return `  ${C.dim}${(e.at ?? "").slice(11, 19)}${C.off}  ${mark}  ${C.b}${e.role}${C.off} ${safe(e.key)}  ${C.dim}${e.mode}${C.off}\n`;
  }
  // The last line a run writes, and the line written once when the hook was
  // cut off. Neither is a verdict: said as one, they read as "allowed".
  if (e.event === "run-end") {
    const k = e.kernel ?? {};
    const how = e.signal ? `killed by ${safe(String(e.signal))}` : `exit ${e.exit ?? "?"}`;
    const lost = Number(k.dropped) > 0 ? ` · ${Number(k.dropped)} log batch(es) lost, ${Number(k.recovered) || 0} recovered` : "";
    const capped = e.hook?.capped ? ` · hook cut off after ${Number(e.hook.lines) || 0} line(s)` : "";
    return `  ${C.dim}${(e.at ?? "").slice(11, 19)}${C.off}  ${C.dim}run ended${C.off}  ${C.b}${e.role}${C.off} ${C.dim}${how}${lost}${capped}${C.off}\n`;
  }
  if (e.event === "hook-capped")
    return `  ${C.dim}${(e.at ?? "").slice(11, 19)}${C.off}  ${C.yellow}hook capped${C.off}  ${C.b}${e.role}${C.off} ${C.dim}past ${Number(e.max) || 0} lines the rest of this run's hook was not read — the record is incomplete${C.off}\n`;
  // An event this version does not know: named, never shown as a verdict.
  if (e.event)
    return `  ${C.dim}${(e.at ?? "").slice(11, 19)}${C.off}  ${C.dim}${safe(String(e.event))}${C.off}  ${C.b}${e.role ?? ""}${C.off}\n`;
  const mark =
    e.verdict === "denied" ? `${C.yellow}denied ${C.off}`
    : e.verdict === "observed" ? `${C.dim}seen   ${C.off}`
    : `${C.green}allowed${C.off}`;
  const owners =
    e.owners?.length && e.verdict === "denied" ? `  ${C.dim}→ ${e.owners.join(", ")}${C.off}` : "";
  // Which writer saw this. The hook reports an attempt and can be talked
  // around; the kernel reports a refusal and cannot. When the two disagree
  // about a run, a reader needs to know which line is which without going to
  // the file — so the one that carries more weight is the one that is marked.
  // The process rides on the mark: for a refused connection it is the only
  // witness to who dialled, since the kernel never gives the host.
  const from = e.source === "kernel" ? `  ${C.dim}[kernel${e.process ? ` ${e.process}` : ""}]${C.off}` : "";
  return `  ${C.dim}${(e.at ?? "").slice(11, 19)}${C.off}  ${mark}  ${C.b}${e.role}${C.off} ${e.action} ${safe(e.target)}${owners}${from}\n`;
}

/* ── the scan ─────────────────────────────────────────────────────────── */

/**
 * Two lists, never one.
 *
 * A provider-issued string and a line that merely mentions a password are
 * different claims. Merging them is how a scanner earns a reputation for crying
 * wolf, and the first real run of this one returned 200 findings of which 2
 * mattered. The split is the whole reason the output is readable.
 */
export function renderScan(result, keyDirs) {
  const { certain, review, skipped, truncated } = result;
  const links = result.links ?? [];
  const where = keyDirs.length ? keyDirs.join(", ") : `${C.yellow}nowhere — [keys] dir is unset${C.off}`;
  const lines = [`\n  ${C.dim}protected: ${where}${C.off}\n`];
  // Scoped to the territories: say where it looked, and how to look everywhere.
  if (result.scope) {
    const shown = result.scope.slice(0, 10).map(safe).join(", ");
    const more = result.scope.length > 10 ? ` and ${result.scope.length - 10} more` : "";
    lines.push(`  ${C.dim}scanned: where the territories are — ${shown}${more}. ${C.b}seisin scan --all${C.off}${C.dim} walks the whole folder${C.off}\n`);
  }
  lines.push("\n");

  // A pruned checkout is part of what a clean result means, so it is said
  // even when there is nothing else to say — in yellow, not dim: every role
  // can still read it, and a dim line under a green verdict read as clean.
  const paths = result.nestedPaths ?? [];
  let nested = "";
  if (skipped.nested) {
    nested = `  ${C.yellow}not scanned: ${skipped.nested} nested checkout(s)${C.off} — another repository each; every role can still read them. Scan one with ${C.b}cd <dir> && seisin scan${C.off}\n`;
    for (const p of paths.slice(0, 15)) nested += `    ${safe(p)}\n`;
    if (paths.length > 15) nested += `    ${C.dim}… and ${paths.length - 15} more${C.off}\n`;
    nested += "\n";
  }
  const named = result.named ?? [];
  if (certain.length === 0 && review.length === 0 && links.length === 0 && named.length === 0) {
    lines.push(skipped.nested
      ? `  nothing credential-shaped in what was scanned ${C.dim}(outside the declared directories)${C.off}\n\n`
      : `  ${C.green}nothing credential-shaped outside the declared directories${C.off}\n\n`, nested);
    return lines.join("");
  }

  if (certain.length) {
    lines.push(`  ${C.red}${certain.length} credential(s)${C.off} — issued shapes, or a password in a URL: a credential, not a word that mentions one\n\n`);
    for (const h of certain) {
      const whose = h.owners?.length ? `  ${C.dim}in ${h.owners.map(safe).join(", ")}'s territory${C.off}` : "";
      lines.push(`    ${C.b}${safe(h.file)}${C.off}${C.dim}:${h.line}${C.off}  ${h.shape}${whose}\n`);
    }
    lines.push("\n");
  }

  if (review.length) {
    const byFile = new Map();
    for (const h of review) byFile.set(h.file, (byFile.get(h.file) ?? 0) + 1);
    lines.push(`  ${C.yellow}${review.length} line(s) to look at${C.off} in ${byFile.size} file(s) — a secret-shaped name with a literal value\n\n`);
    for (const [file, n] of [...byFile].slice(0, 15))
      lines.push(`    ${file}${C.dim}${n > 1 ? `  ×${n}` : ""}${C.off}\n`);
    if (byFile.size > 15) lines.push(`    ${C.dim}… and ${byFile.size - 15} more file(s)${C.off}\n`);
    lines.push("\n");
  }

  // By name, not by content, and said that way: a .env of DEBUG=1 is on this
  // list too. What it is for is the .env nobody declared.
  if (named.length) {
    lines.push(`  ${C.yellow}${named.length} file(s) that usually hold secrets${C.off} — by their name, not certain; every role reads them\n\n`);
    for (const h of named.slice(0, 15)) {
      const whose = h.owners?.length ? `  ${C.dim}in ${h.owners.map(safe).join(", ")}'s territory${C.off}` : "";
      lines.push(`    ${C.b}${safe(h.file)}${C.off}${whose}\n`);
    }
    if (named.length > 15) lines.push(`    ${C.dim}… and ${named.length - 15} more${C.off}\n`);
    lines.push("\n");
  }

  // Links are their own finding, not a line with a secret-shaped name in it.
  // What is reported is that the link leaves the repo — the destination is
  // named and never opened, because the point is that it exists.
  if (links.length) {
    lines.push(`  ${C.yellow}${links.length} symlink(s) out of the repo${C.off} — present in the tree, stored somewhere else\n\n`);
    for (const h of links.slice(0, 15)) lines.push(`    ${C.b}${h.file}${C.off} ${C.dim}→${C.off} ${h.shape}\n`);
    lines.push("\n");
  }

  // What was thrown away matters as much as what was kept: it is the only way
  // to tell a quiet scan from a broken one.
  const quiet = [];
  if (skipped.reference) quiet.push(`${skipped.reference} value(s) read from the environment`);
  if (skipped.placeholder) quiet.push(`${skipped.placeholder} placeholder(s)`);
  if (skipped.ignored) quiet.push(`${skipped.ignored} ignored path(s)`);
  if (skipped.protectedDirs) quiet.push(`${skipped.protectedDirs} inside declared key dir(s)`);
  if (quiet.length) lines.push(`  ${C.dim}not reported: ${quiet.join(" · ")}${C.off}\n`);
  // Only the ones to review are capped; a certain hit is always listed above.
  if (truncated) lines.push(`  ${C.yellow}${result.omitted ?? "more"} more to review were not listed — the cap applies to review, never to certain hits${C.off}\n`);
  if (nested) lines.push(nested);
  lines.push(`  ${C.dim}seisin does not move these. Where a credential lives is your call.${C.off}\n\n`);
  return lines.join("");
}
