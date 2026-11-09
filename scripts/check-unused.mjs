#!/usr/bin/env node
// Finds UI strings and CSS classes that nothing uses. Exits 1 if it finds any.
// knip covers files, exports and packages; tsc's noUnusedLocals covers everything inside a file.
import fs from "node:fs";
import path from "node:path";

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
const srcDir = path.join(root, "src");

function walk(dir, exts) {
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walk(p, exts));
    else if (exts.some((e) => entry.name.endsWith(e))) out.push(p);
  }
  return out;
}

const escape = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const code = [...walk(srcDir, [".ts", ".html", ".md"]), path.join(root, "index.html")]
  .map((f) => fs.readFileSync(f, "utf8"))
  .join("\n");

// UI strings: a key counts as used if its full name ("Edit.grainShort") or its last
// part ("grainShort", for keys built like `Edit.${name}`) appears in the code.
function messageKeys(obj, prefix = []) {
  return Object.entries(obj).flatMap(([k, v]) =>
    v && typeof v === "object" ? messageKeys(v, [...prefix, k]) : [[...prefix, k]],
  );
}
const en = JSON.parse(fs.readFileSync(path.join(root, "messages/en.json"), "utf8"));
const unusedStrings = messageKeys(en)
  .filter((key) => !code.includes(key.join(".")) && !new RegExp(`\\b${escape(key.at(-1))}\\b`).test(code))
  .map((key) => key.join("."));

// Translations of keys English no longer has.
const enKeys = new Set(messageKeys(en).map((k) => k.join(".")));
const orphanTranslations = fs.readdirSync(path.join(root, "messages"))
  .filter((f) => f.endsWith(".json") && f !== "en.json")
  .flatMap((f) => {
    const m = JSON.parse(fs.readFileSync(path.join(root, "messages", f), "utf8"));
    return messageKeys(m).map((k) => k.join(".")).filter((k) => !enKeys.has(k)).map((k) => `${f}: ${k}`);
  });

// CSS classes: used if the class name appears as a whole word in the code, or starts
// with a prefix the code builds class names from (`step-${n}`).
const prefixes = [...code.matchAll(/([a-zA-Z][\w-]*-)\$\{/g)].map((m) => m[1]);
const unusedClasses = new Map();
for (const file of walk(srcDir, [".css"])) {
  const css = fs.readFileSync(file, "utf8").replace(/\/\*[\s\S]*?\*\//g, "").replace(/url\([^)]*\)/g, "");
  // Class names only appear in selectors, so skip declaration blocks.
  const selectors = css.replace(/\{[^{}]*\}/g, "{}");
  for (const [, name] of selectors.matchAll(/\.(-?[a-zA-Z_][\w-]*)/g)) {
    if (new RegExp(`(?<![\\w-])${escape(name)}(?![\\w-])`).test(code)) continue;
    if (prefixes.some((p) => name.startsWith(p))) continue;
    unusedClasses.set(name, path.relative(root, file));
  }
}

const sections = [
  ["UI strings in messages/en.json that nothing reads", unusedStrings],
  ["Translations of strings English no longer has", orphanTranslations],
  ["CSS classes that nothing uses", [...unusedClasses].map(([c, f]) => `.${c}  (${f})`)],
];
let found = 0;
for (const [title, items] of sections) {
  if (!items.length) continue;
  found += items.length;
  console.log(`${title} (${items.length}):\n  ${items.join("\n  ")}\n`);
}
if (found) {
  console.log("Remove these, or if one is used in a way this script can't see, use it by its full name.");
  process.exit(1);
}
console.log("No unused UI strings or CSS classes.");
