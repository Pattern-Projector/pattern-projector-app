#!/usr/bin/env node
// Finds text shown to people that doesn't go through t(): titles, labels, aria-labels,
// placeholders, toasts and element text. Exits 1 if it finds any. Add the string to
// messages/en.json and use t("Section.key") instead.
import fs from "node:fs";
import path from "node:path";
import ts from "typescript";

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");

// Names that look like text but aren't shown as text, or are names that stay the same in every language.
const ALLOWED = new Set([
  "Background", // the edit view's background layer, found by name
  "Base Pattern", // the layer imported SVGs go in, found by name
  "YouTube", "Facebook", "Instagram",
]);

const UI_PROPS = new Set(["title", "label", "aria-label", "placeholder", "data-label", "hint", "text", "message",
  "body", "description", "tooltip", "heading", "confirmText", "cancelText", "confirmLabel", "cancelLabel", "okText",
  "subtitle", "caption", "emptyText", "ariaLabel", "name"]);
const UI_CALLS = new Set(["showToast", "alert", "confirm", "prompt", "createModal", "showConfirm", "setStatus"]);
const UI_ATTRS = new Set(["title", "aria-label", "placeholder", "data-label", "alt"]);
const UI_ASSIGN = new Set(["textContent", "innerText", "title", "placeholder", "ariaLabel", "innerHTML"]);

// Prose: has a letter, and looks like words people read (not an id, class, icon or selector).
function isProse(s) {
  const t = s.trim();
  if (!/[A-Za-z]/.test(t)) return false;
  if (/^[a-z0-9_]+$/.test(t)) return false; // icon names, ids
  if (/^[a-z0-9-]+( [a-z0-9-]+)*$/.test(t) && !/ /.test(t)) return false; // css-ish single token
  if (/^[.#\[]/.test(t) || /^(https?:|mailto:|\/|data:|blob:)/.test(t)) return false;
  if (/^[A-Z0-9_]+$/.test(t)) return false; // constants
  if (/^<|^\s*\{|^#?[0-9a-f]{3,8}$/i.test(t)) return false;
  if (/^(Pattern Projector|PDF|SVG|PNG|JPEG|GitHub|PayPal|OK)$/.test(t)) return false;
  if (/^[a-z][a-zA-Z]*\.[a-zA-Z.]+$/.test(t)) return false; // i18n keys, dotted ids
  if (/^[a-z-]+( [a-z-]+)+$/.test(t) && /-/.test(t)) return false; // class lists
  return /[A-Z]/.test(t[0]) || / /.test(t) || /[.!?…:]$/.test(t);
}

function textOf(node) {
  if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) return node.text;
  if (ts.isTemplateExpression(node)) return node.head.text + node.templateSpans.map((s) => "${…}" + s.literal.text).join("");
  return null;
}
function inT(node) {
  for (let p = node.parent; p; p = p.parent) {
    if (ts.isCallExpression(p) && ts.isIdentifier(p.expression) && /^(t|tNode)$/.test(p.expression.text)) return true;
    if (ts.isCallExpression(p) && p.expression.getText().startsWith("console.")) return true;
    if (ts.isNewExpression(p) && /Error$/.test(p.expression.getText())) return true;
    if (ts.isImportDeclaration(p) || ts.isExportDeclaration(p)) return true;
    if (ts.isFunctionLike(p) || ts.isSourceFile(p)) return false;
  }
  return false;
}
function context(node) {
  const p = node.parent;
  // { title: "…" }
  if (ts.isPropertyAssignment(p) && p.initializer === node) {
    const name = p.name.getText().replace(/["']/g, "");
    return UI_PROPS.has(name) ? `${name}:` : null;
  }
  // a ? "x" : "y" inside a UI prop
  if (ts.isConditionalExpression(p) || ts.isBinaryExpression(p) || ts.isParenthesizedExpression(p)) return context(p);
  if (ts.isCallExpression(p)) {
    const fn = p.expression.getText();
    const last = fn.split(".").pop();
    if (UI_CALLS.has(last)) return `${last}()`;
    if (last === "setAttribute" && p.arguments[1] === node) {
      const attr = textOf(p.arguments[0]);
      return UI_ATTRS.has(attr) ? `setAttribute(${attr})` : null;
    }
    if (last === "createTextNode" || last === "append" || last === "prepend" || last === "replaceChildren") return `${last}()`;
    if (last === "el" && p.arguments.indexOf(node) === 2) return "el() child";
    if (last === "withShortcut" && p.arguments[0] === node) return "withShortcut()";
    return null;
  }
  // el("span", {}, ["text"])
  if (ts.isArrayLiteralExpression(p)) {
    const call = p.parent;
    if (call && ts.isCallExpression(call) && call.expression.getText().split(".").pop() === "el" && call.arguments[2] === p) return "el() child";
    return null;
  }
  if (ts.isBinaryExpression(p) && p.operatorToken.kind === ts.SyntaxKind.EqualsToken) {
    const lhs = p.left.getText().split(".").pop();
    return UI_ASSIGN.has(lhs) ? `.${lhs} =` : null;
  }
  return null;
}

const found = [];
function scan(file) {
  const text = fs.readFileSync(file, "utf8");
  const sf = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
  (function visit(node) {
    const s = textOf(node);
    if (s !== null && isProse(s) && !ALLOWED.has(s) && !inT(node)) {
      const ctx = context(node);
      if (ctx) {
        const { line } = sf.getLineAndCharacterOfPosition(node.getStart(sf));
        found.push(`${path.relative(root, file)}:${line + 1}  ${ctx}  ${JSON.stringify(s)}`);
      }
    }
    ts.forEachChild(node, visit);
  })(sf);
}
(function walk(dir) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) { if (!["e2e", "worker"].includes(e.name)) walk(p); }
    else if (/\.ts$/.test(e.name) && !/\.(test|spec|testing|d)\.ts$/.test(e.name)) scan(p);
  }
})(path.join(root, "src"));

if (found.length) {
  console.log(`Text shown to people that isn't translated (${found.length}):\n  ${found.join("\n  ")}\n`);
  console.log('Put it in messages/en.json and use t("Section.key"). If it isn\'t shown as text, add it to ALLOWED in scripts/check-ui-text.mjs.');
  process.exit(1);
}
console.log("All UI text goes through t().");
