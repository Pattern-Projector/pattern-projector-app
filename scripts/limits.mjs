// The fixed limits the app finds things by, for limit-check.mjs: a list of them read from the code, and a step that changes one
// as its file is loaded by a test. Nothing in the app reads this.
//
// A limit is a number at the top of one of the files below, or in one of its DEFAULT_*_OPTIONS. Its id is "file:NAME",
// "file:NAME.key" or "file:NAME[0]".
import fs from "node:fs";
import path from "node:path";
import ts from "typescript";

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
const GEOMETRY = "src/lib/pattern-geometry";
const FILES = [
  ...["along", "annotations", "connectivity", "corner-dashes", "cut-match", "cut-options", "cut-sizes", "dart-points", "darts", "follow", "grade-sizes", "guess-outline", "keep-extras", "layout-picture", "line-neighbours", "loops", "match-sizes", "missed-sizes", "move-lines", "outline-network", "piece-darts", "pieces", "seam-allowance", "short-sizes", "similar-lines", "size-lines", "size-outlines", "size-place", "sizes", "solid-stretches", "style-places"].map((f) => `${GEOMETRY}/${f}.ts`),
  "src/lib/auto-stitch.ts",
];

/** Numbers that aren't limits on what's found, and why. */
export const LEFT_OUT = {
  "how finely something is looked at": ["cut-options:STEP", "guess-outline:DEFAULT_GUESS_OPTIONS.step", "guess-outline:PART", "line-neighbours:EVERY", "line-neighbours:CELL", "missed-sizes:MISSED_OPTIONS.every", "outline-network:SIMPLIFY_TOLERANCE", "seam-allowance:SAMPLES", "short-sizes:STEP", "size-lines:COMPARED", "size-place:EVERY", "style-places:STEADY_EVERY"],
  "limits on time": ["guess-outline:TIMES", "follow:MOST_CORNERS", "line-neighbours:MOST_ACROSS", "auto-stitch:MAX_CANDIDATES", "auto-stitch:MAX_OTHERS"],
  "for something else (piece names, making new sizes, how close is exact)": ["annotations:MIN_REPEATED_PIECES", "annotations:MIN_NAME_SHARE", "annotations:MAX_POSSIBLE_NAMES", "annotations:MAX_SIZE_RATIO", "grade-sizes:FIT_SIZES", "grade-sizes:SMOOTH_REACH", "cut-options:DRAWN_WITHIN", "darts:DEFAULT_DART_OPTIONS.unitsPerInch"],
};
const leftOut = new Set(Object.values(LEFT_OUT).flat());

/** How many of something: moved by one each way, as part of one means nothing. */
const COUNTS = new Set(["dart-points:MOST_LINES", "follow:MOST_SKIPPED", "layout-picture:MIN_COPIES", "missed-sizes:MARKING_GAPS", "pieces:DASHED_SIZES_AT_LEAST", "sizes:LETTER_RUN", "style-places:PLACES", "auto-stitch:MAX_SKIPPED", "auto-stitch:SHARED_MARK", "auto-stitch:MIN_MATCHED"]);
/** Shares, ratios and cosines near 1, where 25% goes past it: how far they are from 1 is moved instead. */
const FROM_ONE = new Set([
  "corner-dashes:STRETCH", "corner-dashes:PROPORTION", "cut-options:STRAIGHT", "dart-points:SAME_WAY", "darts:DEFAULT_DART_OPTIONS.legRatio", "darts:MOUTH_SLANT", "darts:TRIANGLE_RATIO", "keep-extras:MAX_WANDER", "keep-extras:WHOLE_AREA_RATIO",
  "keep-extras:SAME_PIECE_AREA", "keep-extras:SAME_PIECE_ALONG", "keep-extras:SAME_WAY", "layout-picture:RECTANGLE_SHARE", "line-neighbours:ALONG", "outline-network:SAME_OUTLINE", "piece-darts:SAME_WAY", "pieces:DRAWN_AGAIN_SHARE",
  "pieces:SAME_AREA", "pieces:DASH_GAP_REACH", "pieces:UPRIGHT_SHARE", "short-sizes:MUCH_SMALLER", "similar-lines:STRAIGHT", "size-outlines:SIZE_OVERLAP", "solid-stretches:MOST_GAP", "solid-stretches:SAME_WAY", "style-places:AGREE", "style-places:STEADY",
  "auto-stitch:LONG_MARK", "auto-stitch:MARKED_FIT", "auto-stitch:OTHER_GAIN", "auto-stitch:LABEL_SHARE",
]);
/** Degrees near 180, where 25% goes past a straight line: how far they are from straight is moved. */
const FROM_STRAIGHT = new Set(["darts:GOES_ON"]);

/** The value of a number written out, or null when it isn't one. */
function valueOf(node) {
  if (ts.isNumericLiteral(node)) return Number(node.text);
  if (ts.isParenthesizedExpression(node)) return valueOf(node.expression);
  if (ts.isPrefixUnaryExpression(node) && node.operator === ts.SyntaxKind.MinusToken) return -valueOf(node.operand);
  if (ts.isPropertyAccessExpression(node) && node.getText() === "Math.PI") return Math.PI;
  if (!ts.isBinaryExpression(node)) return null;
  const [a, b] = [valueOf(node.left), valueOf(node.right)];
  if (a === null || b === null) return null;
  return node.operatorToken.kind === ts.SyntaxKind.AsteriskToken ? a * b : node.operatorToken.kind === ts.SyntaxKind.SlashToken ? a / b : null;
}

/** The numbers at the top of a file: { id, value, line, from, to, about }, `from` and `to` being where in it the number is. */
function numbersIn(file, code) {
  const source = ts.createSourceFile(file, code, ts.ScriptTarget.Latest, true);
  const name = path.basename(file, ".ts");
  const found = [];
  const about = (node) => (ts.getLeadingCommentRanges(code, node.pos) ?? []).map((r) => code.slice(r.pos, r.end).replace(/^\/\*\*?|\*\/$|^\s*\* ?/gm, "").replace(/\s+/g, " ").trim()).join(" ");
  const add = (id, node, says) => {
    const value = valueOf(node);
    if (value !== null) found.push({ id: `${name}:${id}`, file, value, line: source.getLineAndCharacterOfPosition(node.getStart()).line + 1, from: node.getStart(), to: node.end, about: says });
  };
  // What each option is for is said where its type is.
  const says = new Map();
  for (const s of source.statements) if (ts.isInterfaceDeclaration(s)) for (const m of s.members) says.set(`${s.name.text}.${m.name?.getText()}`, about(m));
  for (const s of source.statements) {
    if (!ts.isVariableStatement(s)) continue;
    for (const { name: at, initializer: is, type } of s.declarationList.declarations) {
      if (!is || !/^[A-Z][A-Z0-9_]*$/.test(at.getText())) continue;
      if (ts.isObjectLiteralExpression(is)) for (const p of is.properties) { if (ts.isPropertyAssignment(p)) add(`${at.getText()}.${p.name.getText()}`, p.initializer, says.get(`${type?.getText()}.${p.name.getText()}`) ?? ""); }
      else if (ts.isArrayLiteralExpression(is)) is.elements.forEach((e, i) => add(`${at.getText()}[${i}]`, e, about(s)));
      else add(at.getText(), is, about(s));
    }
  }
  return found;
}

/** Every limit, as { id, file, value, line, kind, about }. */
export const LIMITS = FILES.flatMap((file) => numbersIn(file, fs.readFileSync(path.join(root, file), "utf8")))
  .filter(({ id }) => !leftOut.has(id))
  .map(({ from, to, ...l }) => ({ ...l, kind: COUNTS.has(l.id) ? "count" : FROM_ONE.has(l.id) ? "from one" : FROM_STRAIGHT.has(l.id) ? "from straight" : "plain" }));

for (const id of [...leftOut, ...COUNTS, ...FROM_ONE, ...FROM_STRAIGHT]) {
  const [name] = id.split(":");
  const file = FILES.find((f) => path.basename(f, ".ts") === name);
  if (!file || !numbersIn(file, fs.readFileSync(path.join(root, file), "utf8")).some((l) => l.id === id)) throw new Error(`There's no limit called ${id} any more: change scripts/limits.mjs`);
}

/**
 * A limit moved by `by` (0.25 up a quarter, -0.25 down one). "far" and "-far" are four times as much, and a quarter. For one near 1,
 * up is still up: it's further from 1 or nearer to it.
 */
export function moved({ value, kind }, by) {
  const far = by === "far" || by === "-far";
  const up = far ? by === "far" : by > 0;
  if (kind === "count") return far ? (up ? value * 4 : 0) : value + Math.sign(by);
  const middle = kind === "from one" ? 1 : kind === "from straight" ? 180 : 0;
  const off = value - middle;
  // Below the middle, a bigger gap is a lower limit.
  const wider = off > 0 === up;
  return middle + off * (far ? (wider ? 4 : 0.25) : 1 + (wider ? 1 : -1) * Math.abs(by));
}

/**
 * Vite's step for the tests that move limits: each limit's number is asked for from `globalThis.limitValue(id, number)` as its file
 * is loaded, if there is one. The review's eval also hands over what it finds, rather than writing it down.
 */
export function limitsPlugin() {
  const swap = (code, pairs) => pairs.reduce((c, [from, to]) => {
    if (!c.includes(from)) throw new Error(`limits.mjs looks for this in an eval, and it's gone: ${from}`);
    return c.replace(from, () => to);
  }, code);
  return {
    name: "limits",
    enforce: "pre",
    transform(code, id) {
      const file = path.relative(root, id.split("?")[0]).split(path.sep).join("/");
      if (process.env.LIMITS_EVAL && file === `${GEOMETRY}/review-pieces.test.ts`) {
        return swap(code, [
          ['import { describe, it, expect } from "vitest";', "const describe = { runIf: () => () => {} }; const it = null, expect = null;"],
          ["function reviewOf(", "export function reviewOf("],
          ['const svg = fs.readFileSync(`${CORPUS}/${file}`, "utf8");', ""],
          ["const pages = svgPages(svg);", ""],
          ["const read = pages.length > 0 ? readStrokes(pages) : savedSvgStrokes(svg);", "const read = globalThis.limitStrokes(file);"],
          ['writeReview("pieces", file, { pieces, kinds });', "globalThis.limitFound = { pieces: pieces.map(({ box }) => ({ box })), kinds };"],
        ]);
      }
      if (!FILES.includes(file)) return null;
      let out = code;
      for (const l of numbersIn(file, code).filter((n) => !leftOut.has(n.id)).reverse()) {
        out = `${out.slice(0, l.from)}(globalThis.limitValue ? globalThis.limitValue(${JSON.stringify(l.id)}, ${out.slice(l.from, l.to)}) : ${out.slice(l.from, l.to)})${out.slice(l.to)}`;
      }
      return out;
    },
  };
}
