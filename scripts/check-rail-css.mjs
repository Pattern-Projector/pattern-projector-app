#!/usr/bin/env node
// Finds CSS outside the rail's own files that styles the rail or its parts. Exits 1 if it finds any.
// The rail is shared by every view, and a view's own rule for it can break it in that view
// alone (an edit-only height cap once squashed it to an empty strip on iPhone). Its styles go
// in src/components/header or src/components/toolbar, for every view at once.
// Styling a button on the rail is fine, and so is `:has(.app-rail)` to lay out around it.
import fs from "node:fs";
import path from "node:path";

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
const srcDir = path.join(root, "src");
const OWN = ["components/header/", "components/toolbar/"].map((d) => path.join(srcDir, d));
const RAIL_PART = /\.(app-rail|rail-content|rail-top|rail-actions|rail-tools|rail-toolbar|edit-rail)(?![\w-])/;

function walk(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const p = path.join(dir, entry.name);
    if (entry.isDirectory()) return walk(p);
    return entry.name.endsWith(".css") ? [p] : [];
  });
}

/** Splits at commas (or combinators) that aren't inside brackets. */
function splitTopLevel(selector, separator) {
  const parts = [];
  let depth = 0;
  let current = "";
  for (const ch of selector) {
    if (ch === "(" || ch === "[") depth++;
    if (ch === ")" || ch === "]") depth--;
    if (depth === 0 && separator.test(ch)) {
      parts.push(current);
      current = "";
    } else {
      current += ch;
    }
  }
  return [...parts, current].map((s) => s.trim()).filter(Boolean);
}

/** The part of a selector the rule styles: its last compound, without what's in :has() and the like. */
function subject(selector) {
  const last = splitTopLevel(selector, /[\s>+~]/).at(-1) ?? "";
  let out = "";
  let depth = 0;
  for (const ch of last) {
    if (ch === "(") depth++;
    if (depth === 0) out += ch;
    if (ch === ")") depth--;
  }
  return out;
}

const problems = [];
for (const file of walk(srcDir)) {
  if (OWN.some((dir) => file.startsWith(dir))) continue;
  const css = fs.readFileSync(file, "utf8").replace(/\/\*[\s\S]*?\*\//g, (c) => c.replace(/[^\n]/g, " "));
  for (const match of css.matchAll(/([^{};]+)\{/g)) {
    const prelude = match[1].trim();
    if (prelude.startsWith("@")) continue;
    for (const selector of splitTopLevel(prelude, /,/)) {
      if (!RAIL_PART.test(subject(selector))) continue;
      const line = css.slice(0, match.index + match[0].indexOf(prelude[0])).split("\n").length;
      problems.push(`${path.relative(root, file)}:${line}  ${selector}`);
    }
  }
}

if (problems.length) {
  console.error("These rules style the rail from outside its own files. Move them to src/components/header or src/components/toolbar:\n");
  for (const p of problems) console.error(`  ${p}`);
  process.exit(1);
}
console.log("Rail CSS: only the rail's own files style it.");
