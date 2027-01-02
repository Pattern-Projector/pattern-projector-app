// What's been confirmed about what the app finds in the corpus, and what's still to ask: for review.mjs and corpus-check.mjs.
// The checkers are in review-kinds.mjs.
//
// Answers are { [kind]: { [pattern]: [answer] } }, one answer for each piece (or line of a list) looked at:
//   marks:       { box, sure, yes: [{ at, found, ends, shape }], no: [{ at, found }], date }
//   whole, list: { box or key, sure, right, places, was, date }
// `box` says which piece it is, and `key` which line. `at` is where a thing is, and `found` whether the app found it when last saved.
// `ends` is its shape when it was looked at, and `shape` whether that was "right" or "wrong": null for one that was missed.
// `look` is the kind's `look` when it was answered, where it had one.
// `was` is what was shown, `right` whether it was right, and `places` where it wasn't.
// `missed` is set on a whole or list answer when it isn't found any more and should be, and `unsure` on anything that's gone
// where it wasn't clear whether it should be. Something that's rightly gone is taken out.
// Everything is in points, 72 to the inch, as in what the review evals write to corpus-review/: { file, pieces, kinds }, where
// `kinds[kind]` is a list of { piece?, items, ... } and `piece` is the place in `pieces` of what's drawn under it.
import fs from "node:fs";
import path from "node:path";

/** Where the review evals write what the page shows, in each checkout: see review-pictures.ts. */
export const REVIEW_FOLDER = "corpus-review";

/** Boxes sharing at least this much of the two together are the same piece. */
const SAME_PIECE = 0.8;
/** Boxes sharing this much are in the same place, though one may be a changed or better version of the other. */
const SAME_PLACE = 0.5;
/** A length or size this much of itself away is the same. */
const SAME_SHARE = 0.005;

function sharedPart(a, b) {
  const w = Math.min(a[2], b[2]) - Math.max(a[0], b[0]);
  const h = Math.min(a[3], b[3]) - Math.max(a[1], b[1]);
  if (w <= 0 || h <= 0) return 0;
  const area = (r) => (r[2] - r[0]) * (r[3] - r[1]);
  return (w * h) / (area(a) + area(b) - w * h);
}

const apart = (p, q) => Math.hypot(p[0] - q[0], p[1] - q[1]);
const isNear = (kind, p, q) => apart(p, q) <= kind.tolerance * 72;

/** How far a place is from a line of points. */
function offLine(p, line) {
  let best = Infinity;
  for (let i = 0; i + 1 < line.length; i++) {
    const [a, b] = [line[i], line[i + 1]];
    const [dx, dy] = [b[0] - a[0], b[1] - a[1]];
    const t = Math.min(1, Math.max(0, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / (dx * dx + dy * dy || 1)));
    best = Math.min(best, apart(p, [a[0] + t * dx, a[1] + t * dy]));
  }
  return best;
}

function isInside(p, line) {
  let inside = false;
  for (let i = 0, j = line.length - 1; i < line.length; j = i++) {
    const [a, b] = [line[i], line[j]];
    if (a[1] > p[1] !== b[1] > p[1] && p[0] < ((b[0] - a[0]) * (p[1] - a[1])) / (b[1] - a[1]) + a[0]) inside = !inside;
  }
  return inside;
}

/** Whether something found is the thing in an answer. One that was missed is where someone clicked, so it's looser. */
function isIt(kind, item, { at, ends }) {
  if (isNear(kind, item.at, at)) return true;
  if (ends || !item.line) return false;
  return kind.missed === "line" ? offLine(at, item.line) <= kind.tolerance * 72 : kind.missed === "inside" && isInside(at, item.line);
}

/** Whether two shapes are the same: places in any order, or lengths in the same order. */
function sameEnds(kind, a, b) {
  if (a.length !== b.length) return false;
  if (Array.isArray(a[0])) return a.every((p) => b.some((q) => isNear(kind, p, q))) && b.every((p) => a.some((q) => isNear(kind, p, q)));
  return a.every((n, i) => Math.abs(n - b[i]) <= Math.max(kind.tolerance * 72, SAME_SHARE * Math.abs(n)));
}

/** Whether something in an answer is still found, but not in the shape that was looked at. */
function reshaped(kind, items, thing) {
  if (!thing.ends) return false;
  const now = items.filter((i) => isIt(kind, i, thing));
  return now.length > 0 && !now.some((i) => sameEnds(kind, i.ends, thing.ends));
}

const shown = (piece) => piece.items.map(({ key = "", ends }) => ({ key, ends }));
/** Whether what's shown now is what was shown before. */
const sameShown = (kind, now, was) => now.length === was.length && now.every((n, i) => n.key === was[i].key && (kind.type === "list" || sameEnds(kind, n.ends, was[i].ends)));

/** How sure it is that an answer and a piece are about the same one: 0 when they aren't. */
const match = (answer, piece) => {
  if (piece.key !== undefined || answer.key !== undefined) return answer.key === piece.key ? 1 : 0;
  const shared = sharedPart(answer.box, piece.box);
  return shared >= SAME_PIECE ? shared : 0;
};
const best = (list, how) => list.map((x) => ({ x, by: how(x) })).filter(({ by }) => by > 0).sort((a, b) => b.by - a.by)[0]?.x ?? null;
/** Each piece's own answer, as a map. Pieces can be nearly in the same place, so the closest are put together first, and none shares its answer. */
function ownAnswers(list = [], pieces) {
  const pairs = list.flatMap((answer) => pieces.map((piece) => ({ answer, piece, by: match(answer, piece) }))).filter(({ by }) => by > 0);
  const own = new Map();
  const taken = new Set();
  for (const { answer, piece } of pairs.sort((a, b) => b.by - a.by)) {
    if (own.has(piece) || taken.has(answer)) continue;
    own.set(piece, answer);
    taken.add(answer);
  }
  return own;
}
/** What's been said about each piece. Marks are places on the pattern, so what was said on a piece in the same spot will do for them. */
function answersFor(list = [], kind, pieces) {
  const own = ownAnswers(list, pieces);
  return new Map(pieces.map((p) => [p, own.get(p) ?? (kind.type === "marks" ? best(list, (a) => match(a, p)) : null)]));
}

/** Whether an answer is about the same place as a piece. */
const inPlace = (answer, piece) => (answer.box && piece.box ? sharedPart(answer.box, piece.box) >= SAME_PLACE : match(answer, piece) > 0);

/**
 * Puts an answer in place of any there was about the same piece, which is one of the pattern's `pieces`, and of any left over from a piece that
 * was in the same place and isn't found any more. For marks, `said` is { sure, yes, misshapen, no }, each a list
 * of places; for the rest it's { sure, right, places }.
 */
export function withAnswer(answers, kind, file, piece, said, date, pieces = [piece]) {
  const own = ownAnswers(answers[kind.id]?.[file], pieces);
  const others = new Set([...own].filter(([p]) => p !== piece).map(([, a]) => a));
  const which = piece.key === undefined ? { box: piece.box } : { key: piece.key };
  let answer;
  if (kind.type === "marks") {
    const { sure, yes, misshapen = [], no } = said;
    const exactly = (at) => (p) => p[0] === at[0] && p[1] === at[1];
    const thing = (at) => {
      const looked = piece.items.find((i) => exactly(at)(i.at));
      const ends = looked ? looked.ends : null;
      return { at, found: !!looked || piece.items.some((i) => isIt(kind, i, { at, ends })), ends, shape: looked ? (misshapen.some(exactly(at)) ? "wrong" : "right") : null };
    };
    answer = { ...which, sure, yes: yes.map(thing), no: no.map((at) => ({ at, found: piece.items.some((i) => isNear(kind, i.at, at)) })), date };
  } else {
    answer = { ...which, sure: said.sure, right: said.right, places: said.places, was: shown(piece), date };
  }
  if (kind.look) answer.look = kind.look;
  const forKind = answers[kind.id] ?? {};
  return { ...answers, [kind.id]: { ...forKind, [file]: [...(forKind[file] ?? []).filter((a) => others.has(a) || (own.get(piece) !== a && !inPlace(a, piece))), answer] } };
}

/** Why to ask about a piece: null when it's been answered and nothing's new, else "new" or "changed". */
function whyAsk(kind, piece, answer) {
  if (!answer) return "new";
  // Not being sure stands, unless it's drawn in a clearer way since.
  if (!answer.sure) return (answer.look ?? 1) < (kind.look ?? 1) ? "new" : null;
  if (kind.type !== "marks") return sameShown(kind, shown(piece), answer.was) ? null : "changed";
  const known = [...answer.yes, ...answer.no];
  const isNew = piece.items.some((i) => !known.some((k) => isIt(kind, i, k)));
  // One that was missed when it was asked about, and is found now, hasn't had its shape looked at.
  const unseen = !!kind.shape && answer.yes.some((y) => !y.ends && piece.items.some((i) => isIt(kind, i, y)));
  return isNew || unseen || (kind.shape && answer.yes.some((y) => reshaped(kind, piece.items, y))) ? "changed" : null;
}

/** Each answer that's about a piece found now, with the piece. */
const piecesOf = (list, pieces) => new Map([...ownAnswers(list, pieces)].map(([piece, answer]) => [answer, piece]));
/** The piece an answer is about, or null if it's gone. Marks can be on another piece in the same spot. */
const pieceFor = (kind, answer, own, pieces) => own.get(answer) ?? (kind.type === "marks" ? best(pieces, (p) => match(answer, p)) : null);

/**
 * What was confirmed on a pattern and isn't found any more, that hasn't been asked about: [{ answer, thing, ... }], with the places in the
 * pattern's answers, and in that answer's `yes` for marks. The rest is where it was: { at, ends, box, key }, and `again`: whether what's there
 * now has an answer of its own. What's in the same place as a
 * piece that hasn't been answered yet isn't here, as the answer to that one takes its place.
 */
export function goneFrom(kind, list = [], pieces) {
  const own = piecesOf(list, pieces);
  const answered = new Set(answersIn(list, kind, pieces));
  const unanswered = pieces.filter((p) => !answered.has(p));
  return list.flatMap((answer, index) => {
    if (!answer.sure) return [];
    const piece = pieceFor(kind, answer, own, pieces);
    if (!piece && unanswered.some((p) => inPlace(answer, p))) return [];
    const { box, key } = answer;
    const again = !piece && [...own.values()].some((p) => inPlace(answer, p));
    if (kind.type !== "marks") return piece || !answer.right || answer.missed || answer.unsure ? [] : [{ answer: index, thing: null, box, key, again, reading: answer.was[0]?.key }];
    return answer.yes.flatMap(({ at, ends, found, unsure }, thing) =>
      !found || unsure || piece?.items.some((i) => isIt(kind, i, { at, ends })) ? [] : [{ answer: index, thing, at, ends, box, again }],
    );
  });
}

/** A picture of where everything that's gone was, over all of a pattern's lines: a rectangle for a piece, the legs of a dart, or the line itself. */
export function gonePicture(gone, { pieces, kinds }) {
  const whole = kinds.pieces?.[0];
  const under = [whole, ...pieces, ...Object.values(kinds).flat()].filter((p) => p?.lines && p.box);
  const around = (boxes) => [0, 1, 2, 3].map((i) => Math[i < 2 ? "min" : "max"](...boxes.map((b) => b[i])));
  const items = gone.map(({ box, at, ends }) => {
    if (at && !ends) return { at };
    if (Array.isArray(ends?.[0])) return { at, d: `M${(ends.length === 2 && !ends.some((e) => apart(e, at) < 1) ? [ends[0], at, ends[1]] : ends).map((p) => p.join(" ")).join("L")}` };
    const [x0, y0, x1, y1] = ends ?? box;
    return { at: at ?? [(x0 + x1) / 2, (y0 + y1) / 2], d: `M${x0} ${y0}H${x1}V${y1}H${x0}Z` };
  });
  return { box: around([...gone.map((g) => g.box), ...(whole ? [whole] : under).map((p) => p.box)]), lines: whole?.lines ?? under.map((p) => p.lines).join(""), items };
}
/** The pieces that have an answer. */
const answersIn = (list, kind, pieces) => [...answersFor(list, kind, pieces)].filter(([, a]) => a).map(([p]) => p);

/** Saves what was said about things that are gone, from `goneFrom`: each { answer, thing, should }, where `should` is whether it should still be found. */
export function withGone(answers, kind, file, said, sure) {
  const about = (index, thing = null) => said.find((s) => s.answer === index && s.thing === thing);
  const list = answers[kind.id][file].flatMap((answer, index) => {
    if (kind.type !== "marks") {
      const one = about(index);
      if (!one) return [answer];
      return !sure ? [{ ...answer, unsure: true }] : one.should ? [{ ...answer, missed: true }] : [];
    }
    if (!said.some((s) => s.answer === index)) return [answer];
    const yes = answer.yes.flatMap((y, k) => {
      const one = about(index, k);
      if (!one) return [y];
      return !sure ? [{ ...y, unsure: true }] : one.should ? [{ ...y, found: false }] : [];
    });
    return [{ ...answer, yes }];
  });
  return { ...answers, [kind.id]: { ...answers[kind.id], [file]: list } };
}

/** One from each list in turn. */
function inTurn(lists) {
  const out = [];
  for (let i = 0; lists.some((l) => i < l.length); i++) for (const l of lists) if (i < l.length) out.push(l[i]);
  return out;
}

/**
 * The questions still to ask, most useful first: what's gone, a pattern at a time, then what changed, then what the app is less sure of, then the rest, those from the
 * patterns with the fewest answers first. Those about pieces where nothing was found are last: `nextQuestion` mixes them in.
 * `patterns` is from `patternsOf`. A question is { file, why, pieces }, each piece with its place in the pattern's list as
 * `index` and what was said before, if anything, as `before`. One about what's gone has no pieces, but `gone`, from `goneFrom`.
 */
export function questions(kind, answers, patterns) {
  const lists = { gone: [], changed: [], unsure: [], found: [], none: [] };
  const answered = ({ file }) => answers[kind.id]?.[file]?.length ?? 0;
  for (const { file, pieces } of [...patterns].sort((a, b) => answered(a) - answered(b))) {
    const gone = goneFrom(kind, answers[kind.id]?.[file], pieces);
    if (gone.length > 0) lists.gone.push([{ file, why: "gone", pieces: [], gone }]);
    const said = answersFor(answers[kind.id]?.[file], kind, pieces);
    const ask = pieces.map((p, index) => ({ ...p, index, why: whyAsk(kind, p, said.get(p)), before: said.get(p) })).filter((p) => p.why);
    const add = (why, list, at) => lists[why].push(Array.from({ length: Math.ceil(list.length / at) }, (_, i) => ({ file, why, pieces: list.slice(i * at, (i + 1) * at) })));
    const fresh = ask.filter((p) => p.why === "new" && (p.items.length > 0 || kind.type !== "marks"));
    add("changed", ask.filter((p) => p.why === "changed"), kind.type === "list" ? kind.together : 1);
    add("unsure", fresh.filter((p) => p.unsure), kind.together);
    add("found", fresh.filter((p) => !p.unsure), kind.together);
    add("none", ask.filter((p) => p.why === "new" && p.items.length === 0 && kind.type === "marks"), kind.noneTogether ?? kind.together);
  }
  return Object.values(lists).flatMap(inTurn);
}

/** Which question to ask after `given` answers: every fourth is about pieces where nothing was found. */
export const nextQuestion = (left, given) => (given % 4 === 3 && left.find((q) => q.why === "none")) || (left[0] ?? null);

/**
 * How the app does against the answers. For marks: how many it gets right, finds in the wrong shape, misses and wrongly finds. For
 * the rest: how many are right, and wrong. `worse` and `better` are what's changed since each was answered or last saved, and
 * `saved` is the answers with things as they are now.
 */
export function score(kind, answers, patterns) {
  const out = { right: 0, misshapen: 0, missed: 0, wrong: 0, looked: 0, worse: [], better: [] };
  const forKind = answers[kind.id] ?? {};
  const saved = { ...forKind };
  for (const { file, pieces } of patterns) {
    if (!forKind[file]) continue;
    const own = piecesOf(forKind[file], pieces);
    saved[file] = forKind[file].map((answer) => {
      if (!answer.sure) return answer;
      const piece = pieceFor(kind, answer, own, pieces);
      if (!piece && answer.unsure) return answer;
      // Something wrong that's gone isn't wrong any more.
      if (kind.type === "marks" || piece || answer.right) out.looked++;
      const at = (p) => `at ${(p[0] / 72).toFixed(0)},${(p[1] / 72).toFixed(0)} in`;
      if (kind.type !== "marks") {
        const what = answer.key === undefined ? (answer.box[0] === 0 && answer.box[1] === 0 ? "" : `, the piece ${at(answer.box)}`) : ` “${answer.key}”`;
        const same = !!piece && sameShown(kind, shown(piece), answer.was);
        if (piece || answer.right) out[answer.right && same ? "right" : "wrong"]++;
        if (answer.right && !same && (piece || !answer.missed)) out.worse.push(`${file}: ${piece ? "changed since you said it was right" : "gone, and you said it was right"}${what}`);
        if (!answer.right && !same) out.better.push(`${file}: changed since you said it was wrong${what}`);
        if (!piece) return answer.right ? { ...answer, missed: true } : answer;
        const { missed, unsure, ...found } = answer;
        return found;
      }
      const items = piece?.items ?? [];
      const yes = answer.yes.map((y) => {
        const found = items.some((i) => isIt(kind, i, y));
        if (!found && y.unsure) return y;
        const changed = !!kind.shape && found && reshaped(kind, items, y);
        out[!found ? "missed" : y.shape === "wrong" && !changed ? "misshapen" : "right"]++;
        if (y.found && !found) out.worse.push(`${file}: a ${kind.noun} you confirmed is lost, ${at(y.at)}`);
        if (changed && y.shape === "right") out.worse.push(`${file}: a ${kind.noun} you confirmed has changed shape, ${at(y.at)}`);
        if (!y.found && found) out.better.push(`${file}: a missed ${kind.noun} is found, ${at(y.at)}`);
        return { ...y, found };
      });
      const no = answer.no.map((n) => {
        const found = items.some((i) => isNear(kind, i.at, n.at));
        if (found) out.wrong++;
        if (!n.found && found) out.worse.push(`${file}: something you said isn't a ${kind.noun} is found again, ${at(n.at)}`);
        if (n.found && !found) out.better.push(`${file}: something that isn't a ${kind.noun} is no longer found, ${at(n.at)}`);
        return { ...n, found };
      });
      return { ...answer, yes, no };
    });
  }
  return { ...out, saved: { ...answers, [kind.id]: saved } };
}

/** What the review evals wrote for a kind's source, run from `root`: [{ file, pieces, kinds }]. */
export function readSource(root, source) {
  const folder = path.join(root, REVIEW_FOLDER, source);
  if (!fs.existsSync(folder)) return [];
  return fs.readdirSync(folder).filter((f) => f.endsWith(".json")).sort().map((f) => JSON.parse(fs.readFileSync(path.join(folder, f), "utf8")));
}

/** Each pattern's pieces as one kind asks about them, with what's drawn under them. */
export const patternsOf = (kind, source) => source.map(({ file, pieces, kinds }) => ({ file, pieces: (kinds[kind.id] ?? []).map((p) => ({ ...pieces[p.piece], ...p })) }));

/** The answers as first kept, when there were only darts, in today's words. */
function fromFirst(answer) {
  if (!answer.darts) return answer;
  const { darts, notDarts, ...rest } = answer;
  return { ...rest, yes: darts.map(({ legs, ...d }) => ({ ...d, ends: legs })), no: notDarts };
}

export function readAnswers(file) {
  const answers = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, "utf8")) : {};
  if (!answers.darts) return answers;
  return { ...answers, darts: Object.fromEntries(Object.entries(answers.darts).map(([f, list]) => [f, list.map(fromFirst)])) };
}

/** Saved whole, or not at all: it's work that can't be made again by a script. An answer to a line, so it isn't huge. */
export function writeAnswers(file, answers) {
  const patterns = (byFile) => Object.entries(byFile).map(([f, list]) => `  ${JSON.stringify(f)}: [\n${list.map((a) => `   ${JSON.stringify(a)}`).join(",\n")}\n  ]`);
  const kinds = Object.entries(answers).map(([kind, byFile]) => ` ${JSON.stringify(kind)}: {\n${patterns(byFile).join(",\n")}\n }`);
  fs.writeFileSync(`${file}.new`, `{\n${kinds.join(",\n")}\n}\n`);
  fs.renameSync(`${file}.new`, file);
}
