#!/usr/bin/env node
// Runs the corpus evals and compares what they count in each pattern with tests/corpus-baseline.json: `npm run corpus-check`.
// Exits 1 if any pattern comes out worse, and says which. Needs a local corpus/ folder.
//   npm run corpus-check -- grade dart             runs only those evals
//   npm run corpus-check -- --quick                runs a small set of the patterns (quick-set.mjs), for everyday
//   UPDATE_BASELINE=1 npm run corpus-check         saves the counts as the new baseline
//   SAVE_ANSWERS=1 npm run corpus-check            saves in the review's answers what's found now, which accepts what's changed
//   CORPUS_JOBS=2 npm run corpus-check             runs that many at a time (3 unless told otherwise)
// Only one check or review gathering runs at a time on this computer: another waits its turn (turn.mjs).
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { baselineText, compareCounts, updatedBaseline } from "./corpus-compare.mjs";
import { baselineFor, makeQuickView } from "./quick-set.mjs";
import { patternsOf, readAnswers, readSource, score, writeAnswers } from "./review-answers.mjs";
import { KINDS, SOURCES } from "./review-kinds.mjs";
import { waitForTurn } from "./turn.mjs";

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
const corpus = path.join(root, "corpus");
const baselineFile = path.join(root, "tests/corpus-baseline.json");
const geometry = "src/lib/pattern-geometry";
const engine = "src/views/edit/engine";

/** Each eval: its test, what turns it on, and how many parts it's run in (all the patterns at once don't fit in memory). */
const EVALS = {
  filled: { test: `${engine}/filled-dashes-eval.test.ts`, on: "OUTLINE_EVAL", part: "OUTLINE_PART", parts: 12 },
  outline: { test: `${engine}/clean-outline-eval.test.ts`, on: "OUTLINE_EVAL", part: "OUTLINE_PART", parts: 4 },
  flat: { test: `${engine}/flat-size-eval.test.ts`, on: "FLAT_SIZE_EVAL", part: "FLAT_PART", parts: 4 },
  // Only the SVGs: reading a PDF is slow, and loses its size layers here.
  "cut-options": { test: `${geometry}/cut-options-eval.test.ts`, on: "CUT_OPTIONS_EVAL", env: { CUT_OPTIONS_ONLY: ".svg" } },
  grade: { test: `${geometry}/grade-eval.test.ts`, on: "GRADE_EVAL" },
  "new-size": { test: `${geometry}/new-size-eval.test.ts`, on: "NEW_SIZE_EVAL" },
  keep: { test: `${geometry}/keep-extras-corpus.test.ts`, on: "KEEP_EVAL" },
  dart: { test: `${geometry}/dart-eval.test.ts`, on: "DART_EVAL" },
  alterations: { test: "src/views/edit/alter/alterations-eval.test.ts", on: "ALTER_EVAL", part: "ALTER_PART", parts: 8 },
  layout: { test: `${engine}/layout-eval.test.ts`, on: "LAYOUT_EVAL", part: "LAYOUT_PART", parts: 12 },
  cut: { test: `${geometry}/cut-eval.test.ts`, on: "CUT_EVAL" },
  stitch: { test: "src/lib/auto-stitch-corpus.test.ts", on: "STITCH_EVAL" },
  // What `npm run review` shows. Also compared with the answers given there.
  ...Object.fromEntries(Object.entries(SOURCES).map(([source, how]) => [`review-${source}`, how])),
};

if (!fs.existsSync(corpus)) {
  console.error("There's no corpus/ folder here, so there's nothing to check.");
  process.exit(1);
}
const quick = process.argv.includes("--quick");
const asked = process.argv.slice(2).filter((a) => a !== "--quick");
const unknown = asked.filter((name) => !(name in EVALS));
if (unknown.length > 0) {
  console.error(`No eval called ${unknown.join(", ")}. There are: ${Object.keys(EVALS).join(", ")}.`);
  process.exit(1);
}
const names = asked.length > 0 ? [...new Set(asked)] : Object.keys(EVALS);
if (quick && process.env.UPDATE_BASELINE) {
  console.error("The baseline is of every pattern: save it from a full run, without --quick.");
  process.exit(1);
}

await waitForTurn("corpus-check", root);

const folder = fs.mkdtempSync(path.join(os.tmpdir(), "corpus-check-"));
/** Where the evals run: their corpus/ is the one here, or only the quick set's. */
const base = quick ? makeQuickView(fs.realpathSync(corpus), folder) : root;
const config = quick ? ["--config", path.join(root, "scripts/vitest.quick.config.mjs"), "--root", root] : [];
/** Fewer patterns need fewer parts. */
const partsOf = (name) => (quick ? Math.ceil((EVALS[name].parts ?? 1) / 3) : (EVALS[name].parts ?? 1));
const jobs = names.flatMap((name) => {
  const parts = partsOf(name);
  return Array.from({ length: parts }, (_, i) => ({ name, part: `${i + 1}/${parts}`, label: parts > 1 ? `${name} ${i + 1}-of-${parts}` : name }));
});

/** Settings that pick patterns: left over in the terminal, they'd leave some out. */
const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/_(ONLY|PART)$/.test(key) && key !== "KEEP_SIZE"));

const running = new Set();
// Stopped part way, it takes its evals with it: left behind, they'd run beside whoever's turn is next.
for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"]) {
  process.on(signal, () => {
    for (const child of running) child.kill();
    process.exit(1);
  });
}

/** Runs one eval, or a part of one, with its report in a file. Whether the test passed doesn't matter: its counts do. */
function runJob({ name, part, label, memory }) {
  const { test, on, part: partKey, env: extra } = EVALS[name];
  const log = fs.openSync(path.join(folder, `${label.replaceAll(" ", "-")}.txt`), "w");
  const started = Date.now();
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [path.join(root, "node_modules/vitest/vitest.mjs"), "run", ...config, "--maxWorkers=1", "--minWorkers=1", test], {
      cwd: root,
      env: { ...env, ...extra, [on]: "1", ...(partKey && { [partKey]: part }), CORPUS_COUNTS: folder, ...(quick && { CORPUS_VIEW: base }), ...(memory && { NODE_OPTIONS: `--max-old-space-size=${memory}` }) },
      stdio: ["ignore", log, log],
    });
    running.add(child);
    child.on("close", () => {
      running.delete(child);
      fs.closeSync(log);
      console.log(`  ${label} (${Math.round((Date.now() - started) / 1000)} s)`);
      resolve();
    });
  });
}

console.log(`Running ${names.join(", ")}. Full reports go in ${folder}`);
const waiting = [...jobs];
await Promise.all(
  Array.from({ length: Number(process.env.CORPUS_JOBS) || 3 }, async () => {
    for (let job = waiting.shift(); job; job = waiting.shift()) await runJob(job);
  }),
);

const patterns = fs.readdirSync(path.join(base, "corpus"));
/** The patterns an eval should have counts for, each null until it's found to have them. */
const expected = (name) => (name === "stitch" ? [] : patterns.filter((f) => (EVALS[name].files ?? /\.svg$/i).test(f)));
/** What's been counted so far: { [eval]: { [file]: counts, or null if it didn't finish } }. */
function readResults() {
  const results = Object.fromEntries(names.map((name) => [name, Object.fromEntries(expected(name).map((file) => [file, null]))]));
  for (const file of fs.readdirSync(folder).filter((f) => f.endsWith(".jsonl"))) {
    for (const line of fs.readFileSync(path.join(folder, file), "utf8").split("\n").filter(Boolean)) {
      const { evalName, file: pattern, counts } = JSON.parse(line);
      results[evalName][pattern] = Object.fromEntries(
        Object.entries(counts).flatMap(([better, group]) => Object.entries(group).map(([count, n]) => [count, { n, better }])),
      );
    }
  }
  return results;
}

// A pattern that runs out of memory stops the ones after it too, so those left are tried by themselves, with more memory.
const first = readResults();
for (const name of names.filter((n) => EVALS[n].part)) {
  const all = expected(name).sort();
  // The review's are shared out by size, the biggest first.
  if (name.startsWith("review-")) all.sort((a, b) => fs.statSync(path.join(corpus, b)).size - fs.statSync(path.join(corpus, a)).size);
  for (const [i, file] of all.entries()) {
    if (first[name][file] === null) await runJob({ name, part: `${i + 1}/${all.length}`, label: `${name} again ${i + 1}`, memory: 4096 });
  }
}
const results = readResults();

const baseline = fs.existsSync(baselineFile) ? JSON.parse(fs.readFileSync(baselineFile, "utf8")) : {};
const { worse, better, notes } = compareCounts(quick ? baselineFor(baseline, patterns) : baseline, results, (file) => patterns.includes(file));
/** What's worse than the review's answers, which only SAVE_ANSWERS accepts. */
const lost = [];

const answersFile = process.env.REVIEW_ANSWERS || path.join(corpus, "answers.json");
const given = readAnswers(answersFile);
let answers = given;
for (const kind of KINDS.filter((k) => names.includes(`review-${k.source}`) && given[k.id])) {
  const { saved, looked, right, misshapen, missed, wrong, ...changes } = score(kind, answers, patternsOf(kind, readSource(base, kind.source)));
  answers = saved;
  lost.push(...changes.worse.map((l) => `${kind.name}: ${l}`));
  better.push(...changes.better.map((l) => `${kind.name}: ${l}`));
  console.log(`\n${kind.name}, against ${looked} answers from the review: ${right} right, ${kind.type === "marks" ? `${misshapen} in the wrong shape, ${missed} missed, ${wrong} wrongly found` : `${wrong} wrong`}.`);
}
const unfinished = names.flatMap((name) => Object.entries(results[name]).filter(([, counts]) => counts === null).map(([file]) => `${name}: ${file}`));
const list = (title, lines) => lines.length > 0 && console.log(`\n${title}\n${lines.map((l) => `  ${l}`).join("\n")}`);
list("Notes:", notes);
list("Didn't finish, now or in the baseline:", unfinished.filter((l) => !worse.includes(`${l}: didn't finish`)));
list("Better:", better);
list("Worse, or changed in a way that needs a look:", worse);
list("Worse than what you said in the review:", lost);

if (process.env.SAVE_ANSWERS && answers !== given) {
  writeAnswers(answersFile, answers);
  console.log(`\nSaved the answers in ${answersFile}.`);
} else if (lost.length > 0) {
  console.log(`\n${lost.length} worse than your answers. "npm run review" asks about anything that's gone or changed, or accept it all with SAVE_ANSWERS=1.`);
  process.exitCode = 1;
}
if (process.env.UPDATE_BASELINE) {
  fs.writeFileSync(baselineFile, baselineText(updatedBaseline(baseline, results)));
  console.log(`\nSaved the baseline in ${path.relative(root, baselineFile)}.`);
} else if (worse.length > 0) {
  console.log(`\n${worse.length} worse. If that's what you meant to do, save the new counts with UPDATE_BASELINE=1.`);
  process.exitCode = 1;
} else if (lost.length === 0) {
  console.log(`\nNothing's worse.${!quick && better.length + notes.length > 0 ? " Save the new counts with UPDATE_BASELINE=1." : ""}`);
}
