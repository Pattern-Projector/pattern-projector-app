// What's different between two runs of the finders on one pattern, and whether that's nearer Courtney's answers: for limit-check.mjs.
import { patternsOf, score } from "./review-answers.mjs";
import { KINDS } from "./review-kinds.mjs";

/** Lengths this close, in points or as a share, are the same. */
const SAME = 1;
const SAME_SHARE = 0.005;

const close = (a, b) => a.length === b.length && a.every((n, i) => (Array.isArray(n) ? Math.hypot(n[0] - b[i][0], n[1] - b[i][1]) <= SAME : Math.abs(n - b[i]) <= Math.max(SAME, SAME_SHARE * Math.abs(n))));

/** How much two boxes share, of both together. */
function shared(a, b) {
  const w = Math.min(a[2], b[2]) - Math.max(a[0], b[0]);
  const h = Math.min(a[3], b[3]) - Math.max(a[1], b[1]);
  if (w <= 0 || h <= 0) return 0;
  const area = (r) => (r[2] - r[0]) * (r[3] - r[1]);
  return (w * h) / (area(a) + area(b) - w * h);
}
const near = (reach) => (a, b) => Math.hypot(a.at[0] - b.at[0], a.at[1] - b.at[1]) <= reach;

/** How a kind's things are told to be the same one, in another shape. */
const ALIKE = {
  pieces: (a, b) => shared(a.ends, b.ends) >= 0.8,
  sizes: (a, b) => a.key === b.key && shared(a.ends, b.ends) >= 0.6,
  "new-sizes": (a, b) => a.key === b.key && shared(a.ends, b.ends) >= 0.6,
  "clean-up": (a, b) => a.key === b.key && shared(a.ends, b.ends) >= 0.6,
  darts: near(36),
  notches: near(3),
  grain: near(36),
  "cut-lines": near(36),
  // The rest are the same or they aren't.
};

/** What's lost, found, in another shape, or the same but called another size, of one kind of thing: { ends, key?, at? } each. */
export function compareItems(kind, before, now) {
  const left = [...before];
  let rest = [...now];
  const take = (same) => {
    let n = 0;
    rest = rest.filter((x) => {
      const i = left.findIndex((y) => same(y, x));
      if (i < 0) return true;
      left.splice(i, 1);
      n++;
      return false;
    });
    return n;
  };
  take((a, b) => a.key === b.key && close(a.ends, b.ends));
  const renamed = take((a, b) => close(a.ends, b.ends));
  const reshaped = ALIKE[kind] ? take(ALIKE[kind]) : 0;
  return { lost: left.length, found: rest.length, reshaped, renamed };
}

/** The kinds of things that changed, each with how: {} when nothing did. `found` is { [kind]: pieces with `items` }. */
export function compareFound(before, now) {
  const items = (found, kind) => (found[kind] ?? []).flatMap((p) => p.items);
  const out = {};
  for (const kind of new Set([...Object.keys(before), ...Object.keys(now)])) {
    const how = compareItems(kind, items(before, kind), items(now, kind));
    if (Object.values(how).some((n) => n > 0)) out[kind] = Object.fromEntries(Object.entries(how).filter(([, n]) => n > 0));
  }
  return out;
}

const inside = (p, line) => {
  let is = false;
  for (let i = 0, j = line.length - 1; i < line.length; j = i++) {
    const [a, b] = [line[i], line[j]];
    if (a[1] > p[1] !== b[1] > p[1] && p[0] < ((b[0] - a[0]) * (p[1] - a[1])) / (b[1] - a[1]) + a[0]) is = !is;
  }
  return is;
};

/**
 * How each thing Courtney answered stands: "right", "wrong", or "unclear" for one marked wrong that has another shape now.
 * Answers about a piece that isn't found (in `known`, the pieces of the run with no limit moved) are left out.
 */
function standing(kind, list, file, pieces, known) {
  const out = new Map();
  const one = (answer) => score(kind, { [kind.id]: { [file]: [answer] } }, [{ file, pieces }]);
  for (const [i, answer] of list.entries()) {
    if (!answer.sure || !known.some((p) => shared(p.box, answer.box) >= 0.8)) continue;
    if (kind.type !== "marks") {
      const { worse, better } = one(answer);
      out.set(`${i}`, answer.right ? (worse.length > 0 ? "wrong" : "right") : better.length > 0 ? "unclear" : "wrong");
      continue;
    }
    for (const [n, y] of answer.yes.entries()) {
      // As it was found and in its shape, or not: what's said since it was last saved doesn't matter here.
      const { missed, misshapen, worse } = one({ ...answer, yes: [{ ...y, found: false }], no: [] });
      out.set(`${i} yes ${n}`, missed > 0 || misshapen > 0 || worse.length > 0 ? "wrong" : y.shape === "wrong" ? "unclear" : "right");
    }
    for (const n of answer.no.keys()) out.set(`${i} no ${n}`, one({ ...answer, yes: [], no: [answer.no[n]] }).wrong > 0 ? "wrong" : "right");
  }
  return out;
}

/** Things found now that weren't, on pieces where Courtney said what all of them are, and this isn't one. */
function madeUp(kind, list, before, now) {
  const reach = kind.tolerance * 72;
  const apart = (p, q) => Math.hypot(p[0] - q[0], p[1] - q[1]);
  const were = before.flatMap((p) => p.items);
  return now.reduce((n, piece) => {
    const answer = list.find((a) => a.sure && shared(a.box, piece.box) >= 0.8);
    if (!answer) return n;
    const known = [...answer.yes, ...answer.no];
    return n + piece.items.filter((i) => !were.some((w) => apart(w.at, i.at) <= reach) && !known.some((k) => apart(k.at, i.at) <= reach || (kind.missed === "inside" && !k.ends && i.line && inside(k.at, i.line)))).length;
  }, 0);
}

/** How many of Courtney's answers each kind comes nearer to and further from: { [kind]: { better, worse, unclear } }. Both are { pieces, kinds }. */
export function judge(answers, file, before, now) {
  const out = {};
  for (const kind of KINDS) {
    const list = answers[kind.id]?.[file];
    if (!list || !(before.kinds[kind.id] || now.kinds[kind.id])) continue;
    const [was, is] = [before, now].map((f) => patternsOf(kind, [{ file, ...f }])[0].pieces);
    const [a, b] = [was, is].map((pieces) => standing(kind, list, file, pieces, was));
    const says = { better: 0, worse: kind.type === "marks" ? madeUp(kind, list, was, is) : 0, unclear: 0 };
    for (const [key, then] of a) {
      const later = b.get(key);
      if (then === later && then !== "unclear") continue;
      if (later === "right") says.better++;
      else if (then === "right") says.worse++;
      else if (then !== later) says.unclear++;
    }
    if (says.better + says.worse + says.unclear > 0) out[kind.id] = says;
  }
  return out;
}

/** How many of Courtney's answers there are to go by on a pattern, by kind: on pieces that are found now. */
export function answered(answers, file, found) {
  return Object.fromEntries(KINDS.flatMap((kind) => {
    const list = answers[kind.id]?.[file];
    if (!list || !found.kinds[kind.id]) return [];
    const { pieces } = patternsOf(kind, [{ file, ...found }])[0];
    const all = [...standing(kind, list, file, pieces, pieces).values()];
    return [[kind.id, { right: all.filter((s) => s === "right").length, of: all.length }]];
  }));
}
