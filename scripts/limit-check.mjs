#!/usr/bin/env node
// Finds out which of the app's fixed limits are fragile: moves one at a time and says what changes on the pattern corpus. The
// limits are in limits.mjs, and what's looked at in src/lib/pattern-geometry/limits-eval.test.ts. Needs a local corpus/ folder.
//   node scripts/limit-check.mjs --to <folder> --finder review --by 0.25,-0.25
//     --finder review,extras,clean-up,stitch    what to look with (or "exact": outlines and pieces to the last decimal, for --whole)
//     --files small                             a few patterns of different kinds (or "quick", all of quick-set.mjs; "rest", the others; or part of a name: ".svg" is all of them)
//     --by 0.1,-0.1,0.25,-0.25,far,-far         how far to move them
//     --only darts:,pieces:SAME_AREA            only limits with one of these in their name
//     --if-changed 0.25                         only those that something changed with, moved this far or less, on any pattern
//     --if-steady 0.25                          only those that nothing did
//     --jobs 2                                  how many patterns at a time
//     --whole                                   moves nothing: saves all that's found in <folder>, to compare with another version's
//                                               (diff -rq <folder> <the other's>)
// What's found is added to <folder>/results.jsonl, and what's there already isn't done again, so it can be stopped at any time.
// It has its turn with corpus-check (turn.mjs), and gives it up every few minutes.
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";
import { LIMITS, moved } from "./limits.mjs";
import { QUICK } from "./quick-set.mjs";
import { waitForTurn } from "./turn.mjs";

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
/** How long a turn is, in seconds. */
const TURN = 300;
/** How much longer than its share of the turn a pattern may take, in seconds. A move can make the app thousands of times slower. */
const STUCK = 180;
/** Between them: size layers and none, darts drawn both ways, styles, notches, lines to cut on, and shared edges. */
const SMALL = ["A4-Pattern_PeppermintxPaper-Theory_Pocket-Skirt.svg", "M8503H5.svg", "S9884-graded.svg", "TheRothwellTop_SmallBust_A4_0-20.svg", "TheRothwellTop_FullBust_A0_22-34.svg", "catalina-a1-fr-pdf.svg", "isa-shirts.svg", "raine-emery.svg", "up1014-a4-letter.svg"];

/** Half of the time for all of them, with few answers to go by. */
const SLOW = ["elizabeth_6074-schnitt_original.svg", "Lizzie_Pattern_Lola_Skirt_EU32_EU54 (1).svg"];

const { values: asked } = parseArgs({ options: { to: { type: "string" }, finder: { type: "string", default: "review" }, files: { type: "string", default: "small" }, by: { type: "string", default: "0.25,-0.25" }, only: { type: "string" }, "if-changed": { type: "string" }, "if-steady": { type: "string" }, jobs: { type: "string", default: "2" }, whole: { type: "boolean", default: false } } });
if (!asked.to || !fs.existsSync(path.join(root, "corpus"))) {
  console.error("It needs a corpus/ folder, and --to <folder> to keep what's found in.");
  process.exit(1);
}
const folder = path.resolve(asked.to);
const outlines = path.join(folder, "outlines");
fs.mkdirSync(outlines, { recursive: true });
const results = path.join(folder, "results.jsonl");
const readResults = () => (fs.existsSync(results) ? fs.readFileSync(results, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l)) : []);
const keyOf = ({ file, finder, id, by }) => [finder, file, id, by].join("|");

/** The limits that could matter to a finder. Auto stitch has its own. */
const isFor = (finder) => (l) => l.file.endsWith("auto-stitch.ts") === (finder === "stitch");
const changedBy = (most) => new Set(readResults().filter((r) => r.changed && typeof r.by === "number" && Math.abs(r.by) <= Number(most) && Object.keys(r.changed).length > 0).map((r) => r.id));

const by = asked.by.split(",").map((b) => (b.endsWith("far") ? b : Number(b)));
const only = asked.only?.split(",");
const [changed, notSteady] = [asked["if-changed"], asked["if-steady"]].map((most) => most && changedBy(most));
const limits = LIMITS.filter(({ id }) => (!only || only.some((o) => id.includes(o))) && (!changed || changed.has(id)) && (!notSteady || !notSteady.has(id)));
/** Where all that's found in a pattern goes, with --whole. */
const wholeOf = (finder, file) => path.join(folder, "whole", `${finder}-${file}.json`);
if (asked.whole) fs.mkdirSync(path.join(folder, "whole"), { recursive: true });
const runs = asked.whole ? [] : limits.flatMap((l) => by.map((b) => ({ id: l.id, by: b, value: moved(l, b), file: l.file })));

const corpus = fs.readdirSync(path.join(root, "corpus")).sort();
/** Those auto stitch's right answer is known for, from the saved layouts or the review. */
const known = () => {
  const { stitching = {} } = JSON.parse(fs.readFileSync(path.join(root, "corpus/answers.json"), "utf8"));
  const saved = JSON.parse(fs.readFileSync(path.join(root, "corpus/stitch-answers.json"), "utf8"));
  return corpus.filter((f) => /\.pdf$/i.test(f) && (stitching[f] || saved[f]));
};
const filesFor = (finder) => (finder === "stitch" ? known() : asked.files === "small" ? SMALL : asked.files === "quick" ? QUICK : corpus.filter((f) => /\.svg$/i.test(f) && (asked.files === "rest" ? !QUICK.includes(f) && !SLOW.includes(f) : f.includes(asked.files))));

const running = new Set();
for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"]) {
  process.on(signal, () => {
    for (const child of running) stop(child);
    process.exit(1);
  });
}

/** Stops a pattern's process, and those it started. */
function stop(child) {
  try {
    process.kill(-child.pid, "SIGKILL");
  } catch {
    child.kill("SIGKILL"); // Already gone, or it has no group of its own.
  }
}

/** One pattern with one finder, in a process of its own. Resolves to whether it went well. */
function look(finder, file, left, seconds, n) {
  const plan = path.join(folder, `task-${n}.json`);
  fs.writeFileSync(plan, JSON.stringify({ finder, file, runs: left.map(({ id, by, value }) => ({ id, by, value })), ...(asked.whole ? { whole: wholeOf(finder, file) } : {}), out: results, seconds, outlines }));
  const log = fs.openSync(path.join(folder, `log-${n}.txt`), "w");
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [path.join(root, "node_modules/vitest/vitest.mjs"), "run", "--config", path.join(root, "scripts/vitest.limits.config.mjs"), "--maxWorkers=1", "--minWorkers=1", "src/lib/pattern-geometry/limits-eval.test.ts"], { cwd: root, env: { ...process.env, LIMITS_EVAL: plan }, stdio: ["ignore", log, log], detached: process.platform !== "win32" });
    running.add(child);
    const stuck = setTimeout(() => {
      stop(child);
      // They're done in order: it was on the first without a result.
      const [on] = leftOf(finder, file, left, new Set(readResults().map(keyOf)));
      if (on) fs.appendFileSync(results, `${JSON.stringify({ file, finder, id: on.id, by: on.by, failed: "far too slow: stopped" })}\n`);
    }, (seconds + STUCK) * 1000);
    child.on("close", (code) => {
      clearTimeout(stuck);
      running.delete(child);
      fs.closeSync(log);
      if (code !== 0) fs.copyFileSync(path.join(folder, `log-${n}.txt`), path.join(folder, `failed-${finder}-${file}.txt`));
      resolve(code === 0);
    });
  });
}

/** What's still to do on a pattern: its runs without a result, or, with --whole, the one file. */
const leftOf = (finder, file, all, done) => (asked.whole ? (fs.existsSync(wholeOf(finder, file)) ? [] : [{ id: "whole", by: 0, value: 0 }]) : all.filter((r) => !done.has(keyOf({ finder, ...r, file }))));
const done = new Set(readResults().map(keyOf));
const waiting = asked.finder.split(",").flatMap((finder) => {
  const mine = runs.filter(isFor(finder));
  return filesFor(finder).map((file) => ({ finder, file, left: leftOf(finder, file, mine, done) }));
}).filter(({ left }) => left.length > 0);
console.log(`${asked.whole ? "All that's found" : `${limits.length} limits`}, ${waiting.reduce((n, w) => n + w.left.length, 0)} runs left on ${waiting.length} patterns`);

const started = Date.now();
let last = 0;
while (waiting.length > 0) {
  const giveUp = await waitForTurn("limit-check", root);
  const until = Date.now() + TURN * 1000;
  await Promise.all(Array.from({ length: Number(asked.jobs) }, async () => {
    while (waiting.length > 0 && Date.now() < until - 20_000) {
      const job = waiting.shift();
      const went = await look(job.finder, job.file, job.left, (until - Date.now()) / 1000, ++last);
      const left = leftOf(job.finder, job.file, job.left, new Set(readResults().map(keyOf)));
      console.log(`${Math.round((Date.now() - started) / 60_000)} min: ${job.finder} ${job.file}: ${job.left.length - left.length} done, ${left.length} left${went ? "" : " (FAILED: see its log)"}`);
      // One that fails without getting anywhere would do so forever.
      if (left.length > 0 && (went || left.length < job.left.length)) waiting.push({ ...job, left });
    }
  }));
  giveUp();
  // A moment for whoever's next.
  await new Promise((resolve) => setTimeout(resolve, 3000));
}
console.log("Done.");
