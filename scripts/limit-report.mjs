#!/usr/bin/env node
// Sums up what limit-check.mjs found, as a table in Markdown: node scripts/limit-report.mjs <folder> > limits.md
// With one of the kinds after it ("nothing tests it"), it lists only their names, for limit-check.mjs --only.
import fs from "node:fs";
import path from "node:path";
import { LEFT_OUT, LIMITS, moved } from "./limits.mjs";

const lines = fs.readFileSync(path.join(process.argv[2], "results.jsonl"), "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l));
// A run done twice counts once, the last time.
const results = [...new Map(lines.filter((r) => r.id).map((r) => [[r.finder, r.file, r.id, r.by].join("|"), r])).values()];

const MOVES = [-0.25, -0.1, 0.1, 0.25];
const FAR = ["-far", "far"];
const changes = (r) => !!r.changed && Object.keys(r.changed).length > 0;
const shortName = (file) => file.replace(/\.(svg|pdf)$/i, "").replace(/^A4-Pattern_PeppermintxPaper-Theory_|^A0-layout-Copy-Shop-printing-|[-_ ]?(a0_download1|a1-fr-pdf|Print-at-Home|sz00-16-PrintAtHome|yvgy5l)/gi, "").slice(0, 30);

/** One move of a limit: how many patterns change, what in, and the answers it comes nearer to and further from. */
function movedBy(all, by) {
  const runs = all.filter((r) => r.by === by);
  const files = [...new Set(runs.filter((r) => changes(r) || r.failed).map((r) => r.file))];
  const what = {};
  const says = { better: 0, worse: 0, unclear: 0 };
  const byKind = {};
  for (const r of runs) {
    for (const [kind, how] of Object.entries(r.changed ?? {})) for (const [k, n] of Object.entries(how)) (what[kind] ??= {})[k] = (what[kind][k] ?? 0) + n;
    for (const [kind, s] of Object.entries(r.judged ?? {})) for (const k of Object.keys(says)) { says[k] += s[k]; (byKind[kind] ??= { better: 0, worse: 0, unclear: 0 })[k] += s[k]; }
  }
  return { ran: runs.length > 0, files, what, says, byKind, failed: runs.filter((r) => r.failed).map((r) => r.failed) };
}

const summary = LIMITS.map((limit) => {
  const all = results.filter((r) => r.id === limit.id);
  const moves = Object.fromEntries([...MOVES, ...FAR].map((by) => [by, movedBy(all, by)]));
  const at = (bys) => bys.some((by) => moves[by].files.length > 0);
  const uses = all.reduce((n, r) => n + (r.reads ?? 0), 0);
  const kind = all.length === 0 ? "not run" : uses === 0 && !at([...MOVES, ...FAR]) ? "never used" : at([-0.1, 0.1]) ? "changes at 10%" : at(MOVES) ? "changes at 25%" : at(FAR) ? "steady" : moves.far.ran || moves["-far"].ran ? "nothing tests it" : "steady so far";
  // Pieces, sizes, darts and pages are what matter most. A shape that only shifts matters less than one that's lost.
  const weight = (by) => {
    const { what, says } = moves[by];
    const big = ["pieces", "sizes", "darts", "stitching", "clean-up", "size styles"].reduce((n, k) => n + (what[k]?.lost ?? 0) + (what[k]?.found ?? 0) + 0.3 * (what[k]?.reshaped ?? 0), 0);
    return says.worse * 5 + big;
  };
  return { ...limit, class: kind, moves, uses, score: 4 * (weight(-0.1) + weight(0.1)) + weight(-0.25) + weight(0.25) };
});

const number = (n) => String(+n.toPrecision(3));
const WORDS = { pieces: "pieces", sizes: "size outlines", darts: "darts", notches: "notches", grain: "grainlines and folds", "cut-lines": "lines to cut on", "new-sizes": "new sizes", "clean-up": "cleaned up outlines", guess: "", stitching: "pages" };
/** Those with a shape. The rest are only names, so one that's another now is a swap. */
const SHAPES = new Set(["pieces", "sizes", "darts", "notches", "grain", "cut-lines", "new-sizes", "clean-up", "stitching"]);
function cell({ ran, files, what, says, failed }) {
  if (!ran) return "not run";
  if (files.length === 0) return "–";
  let how = Object.entries(what).filter(([k]) => WORDS[k] !== "").map(([k, h]) => `${WORDS[k] ?? k}: ${Object.entries(h).map(([w, n]) => `${n} ${w !== "renamed" ? w : SHAPES.has(k) ? "called another size" : "swapped for others"}`).join(", ")}`).join("; ");
  if (how === "" && what.guess) how = "the guess's overlap or blank pages, with no page moved";
  const judged = says.better + says.worse + says.unclear > 0 ? ` **Answers: ${[says.worse && `${says.worse} worse`, says.better && `${says.better} better`, says.unclear && `${says.unclear} unclear`].filter(Boolean).join(", ")}.**` : "";
  return `${how}${judged} (${files.map(shortName).join(", ")})${failed.length > 0 ? ` FAILED: ${failed[0]}` : ""}`.replaceAll("|", "/");
}

if (process.argv[3]) {
  console.log(summary.filter((l) => l.class === process.argv[3]).map((l) => l.id).join(","));
} else {
  const table = (list) => ["| Limit | What it decides | Now | −25% | −10% | +10% | +25% |", "| --- | --- | --- | --- | --- | --- | --- |", ...list.map((l) => `| \`${l.id}\` (line ${l.line}) | ${l.about.replaceAll("|", "/")} | ${number(l.value)} → ${MOVES.map((by) => number(moved(l, by))).join(", ")} | ${MOVES.map((by) => cell(l.moves[by])).join(" | ")} |`)];
  const short = (list) => ["| Limit | What it decides | Now | At a quarter | At four times |", "| --- | --- | --- | --- | --- |", ...list.map((l) => `| \`${l.id}\` (line ${l.line}) | ${l.about.replaceAll("|", "/")} | ${number(l.value)} | ${cell(l.moves["-far"])} | ${cell(l.moves.far)} |`)];
  const of = (kind) => summary.filter((l) => l.class === kind).sort((a, b) => b.score - a.score);
  const sections = [["Changes something when moved 10%", "changes at 10%", table], ["Changes something when moved 25%, but not 10%", "changes at 25%", table], ["Steady: only a far move changes anything", "steady", short], ["Used, but not even a far move changes anything", "nothing tests it", short], ["Never used by what was run", "never used", short], ["Still to look at", "steady so far", table], ["Not run", "not run", short]];
  console.log(`${LIMITS.length} limits: ${sections.map(([, kind]) => [of(kind).length, kind]).filter(([n]) => n > 0).map(([n, kind]) => `${n} ${kind}`).join(", ")}.\n`);
  for (const [title, kind, how] of sections) if (of(kind).length > 0) console.log(`## ${title} (${of(kind).length})\n\n${how(of(kind)).join("\n")}\n`);
  console.log(`## Left out (${Object.values(LEFT_OUT).flat().length})\n\n${Object.entries(LEFT_OUT).map(([why, ids]) => `- ${why}: ${ids.map((id) => `\`${id}\``).join(", ")}`).join("\n")}`);
}
