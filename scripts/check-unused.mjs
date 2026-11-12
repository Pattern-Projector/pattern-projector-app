#!/usr/bin/env node
// Finds UI strings, CSS classes and icons that nothing uses, and UI strings the code uses that
// messages/en.json doesn't have. Exits 1 if it finds any.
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
const PLURAL_FORMS = new Set(["zero", "one", "two", "few", "many", "other"]);
const en = JSON.parse(fs.readFileSync(path.join(root, "messages/en.json"), "utf8"));
const unusedStrings = messageKeys(en)
  .filter((key) => !code.includes(key.join(".")) && !new RegExp(`\\b${escape(key.at(-1))}\\b`).test(code))
  // Plural forms ("Select.paths.one") are used through tCount("Select.paths", n).
  .filter((key) => !(PLURAL_FORMS.has(key.at(-1)) && code.includes(`tCount("${key.slice(0, -1).join(".")}"`)))
  .map((key) => key.join("."));

// Strings the code asks for by name that en.json doesn't have: t() shows the key instead.
// A `t("…") || "fallback"` never shows its fallback, for the same reason.
const appCode = walk(srcDir, [".ts"])
  .filter((f) => !/\.(test|spec)\.ts$/.test(f))
  .map((f) => [path.relative(root, f), fs.readFileSync(f, "utf8")]);
const hasKey = (key) => {
  let o = en;
  for (const part of key.split(".")) {
    if (!o || typeof o !== "object" || !(part in o)) return false;
    o = o[part];
  }
  return typeof o === "string";
};
const missingStrings = [];
const deadFallbacks = [];
for (const [file, text] of appCode) {
  for (const m of text.matchAll(/\bt\(\s*["'`]([A-Za-z]+\.[\w.]+)["'`]\s*\)(\s*\|\|)?/g)) {
    if (!hasKey(m[1])) missingStrings.push(`${m[1]}  (${file})`);
    if (m[2]) deadFallbacks.push(`t("${m[1]}") ||  (${file})`);
  }
}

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

// Icons (made into src/lib/icon-data.ts by scripts/update-icons.mjs): used if the code names
// one in quotes, as icon("name") does. Names are typed as IconName, so code can't build one.
const iconDataFile = path.join("src", "lib", "icon-data.ts");
const iconData = fs.readFileSync(path.join(root, iconDataFile), "utf8");
const iconCode = appCode.filter(([file]) => file !== iconDataFile).map(([, text]) => text).join("\n");
const unusedIcons = [...iconData.matchAll(/^ {2}(\w+): \[/gm)]
  .map((m) => m[1])
  .filter((name) => !new RegExp(`["'\`]${name}["'\`]`).test(iconCode));

// The list of machine translations still to check (messages/review): only strings English has.
const reviewPath = path.join(root, "messages/review/machine-translated.json");
const staleReview = fs.existsSync(reviewPath)
  ? Object.entries(JSON.parse(fs.readFileSync(reviewPath, "utf8")))
      .flatMap(([lang, keys]) => keys.filter((k) => !enKeys.has(k)).map((k) => `${lang}: ${k}`))
  : [];

const sections = [
  ["UI strings in messages/en.json that nothing reads", unusedStrings],
  ["UI strings the code uses that messages/en.json doesn't have", [...new Set(missingStrings)]],
  ["Fallbacks after t() that never show (add the string to en.json instead)", deadFallbacks],
  ["Translations of strings English no longer has", orphanTranslations],
  ["Strings in messages/review/machine-translated.json that English no longer has", staleReview],
  ["CSS classes that nothing uses", [...unusedClasses].map(([c, f]) => `.${c}  (${f})`)],
  ["Icons in scripts/update-icons.mjs that nothing uses (remove them and run npm run update-icons)", unusedIcons],
];
let found = 0;
for (const [title, items] of sections) {
  if (!items.length) continue;
  found += items.length;
  console.log(`${title} (${items.length}):\n  ${items.join("\n  ")}\n`);
}
if (found) {
  console.log("Fix these. If a string, class or icon is used in a way this script can't see, use it by its full name.");
  process.exit(1);
}
console.log("UI strings, CSS classes and icons all match up.");
