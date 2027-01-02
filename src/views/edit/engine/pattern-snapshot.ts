/**
 * The pattern as paper.js's JSON, kept in parts: each pattern layer without its children, and each
 * of its children (a "part") on its own. A big pattern is megabytes of JSON, and writing it all out
 * on every change, or reading it all back in on every Undo, takes a slow tablet a good part of a
 * second. In parts, only the parts that changed are written out again: the rest are the very same
 * strings as before, so the steps of the history share them too. Going back puts in only the parts
 * that differ.
 *
 * What's written out is exactly what paper.js writes for the whole project once the background and
 * the helpers are taken out (snapshotProject did that before), byte for byte: see assemble.
 *
 * A part is written out again when paper.js says something in it changed, or its `data` changed
 * (paper.js doesn't say when `data` changes, so that's compared each time; it's quick).
 */
import paper from "paper";
import { asItWas } from "../pan-snapshot";

/** A pattern layer: itself without its children, and each child's JSON. */
export interface LayerSnap {
  head: string;
  kids: string[];
}

/** The pattern in parts (see the top of this file). */
export interface PatternSnap {
  layers: LayerSnap[];
}

type Internal = {
  _data?: Record<string, unknown> | null;
  _children?: paper.Item[];
  _parent?: paper.Item | null;
};

interface PaperBase {
  serialize(obj: unknown, options: object): unknown;
  importJSON(json: string): paper.Item;
}
const Base = (paper as unknown as { Base: PaperBase }).Base;

/** paper.js says it's a change to the view (zoom, pan), not to anything in it. */
const VIEW_CHANGE = 4096;

interface KeptPart {
  json: string;
  /** Each item's `data` in the part, in order, as JSON. */
  data: string;
}

interface Tracker {
  parts: WeakMap<paper.Item, KeptPart>;
  /** Each layer without its children, and its `data` as JSON. */
  heads: WeakMap<paper.Item, KeptPart>;
  /** While the snapshot takes helpers out and puts them back: nothing's changed by it. */
  muted: number;
  /** What's been worked out from each child of a layer, while it's unchanged (see partMemo). */
  memos: WeakMap<paper.Item, Map<string, unknown>>;
}

const trackers = new WeakMap<paper.Project, Tracker>();

/** Notes what paper.js says changed in the project, from now on. */
function trackerOf(project: paper.Project): Tracker {
  let tracker = trackers.get(project);
  if (tracker) return tracker;
  const t: Tracker = { parts: new WeakMap(), heads: new WeakMap(), muted: 0, memos: new WeakMap() };
  tracker = t;
  trackers.set(project, t);
  const p = project as unknown as { _changed: (flags: number, item?: paper.Item) => void };
  const changed = p._changed;
  p._changed = function (flags, item) {
    changed.call(this, flags, item);
    if (t.muted) return;
    if (!item) {
      // Without saying what: anything may have changed (symbols), but not for the view alone.
      if (!(flags & VIEW_CHANGE)) {
        t.parts = new WeakMap();
        t.heads = new WeakMap();
        t.memos = new WeakMap();
      }
      return;
    }
    // The item, the part it's in and its layer are written out again.
    for (let x: paper.Item | null | undefined = item; x; x = (x as unknown as Internal)._parent) {
      if (x instanceof paper.Layer) {
        t.heads.delete(x);
        break;
      }
      t.parts.delete(x);
      t.memos.delete(x);
    }
  };
  return t;
}

/**
 * What's been worked out from a child of a layer (by a name of the caller's), kept until paper.js
 * says something in it changed. (Not its `data`: paper.js doesn't say when that changes.)
 */
export function partMemo(project: paper.Project, part: paper.Item): Map<string, unknown> {
  const t = trackerOf(project);
  let memo = t.memos.get(part);
  if (!memo) t.memos.set(part, (memo = new Map()));
  return memo;
}

/**
 * Stands for a layer as it is, its helpers aside: the same until something in it changes (its
 * `data` too, which paper.js doesn't tell of). Changed and changed back, it's a different one.
 */
export function layerStamp(layer: paper.Layer): string {
  const keepHelpers = isLayoutCopyItem(layer);
  const parts = partsOf(layer).map((part) => {
    const memo = partMemo(layer.project, part);
    if (!memo.has("stamp")) memo.set("stamp", ++lastStamp);
    return `${memo.get("stamp")}${readPart(part, keepHelpers).data}`;
  });
  return [layer.id, layer.matrix.values.join(), dataJSON(dataOf(layer)), ...parts].join("\u0000");
}
let lastStamp = 0;

/** Does fn with what it changes in the project not noted: it puts back all it changes. */
export function unnoted<T>(project: paper.Project, fn: () => T): T {
  const t = trackerOf(project);
  t.muted++;
  try {
    return asItWas(project, fn);
  } finally {
    t.muted--;
  }
}

const dataOf = (item: paper.Item) => (item as unknown as Internal)._data;
const isLayoutCopyItem = (item: paper.Item) => !!dataOf(item)?.isLayoutCopy;
/** A helper the snapshot leaves out (layout copies are kept, helpers or not). */
const isLeftOut = (item: paper.Item) => !!dataOf(item)?.isHelper && !isLayoutCopyItem(item);

/** The layers the pattern's in (the background and helper layers aren't). */
function patternLayers(project: paper.Project): paper.Layer[] {
  return project.layers.filter((l) => l.name !== "Background" && !isLeftOut(l));
}

/** A layer's parts: its children but its helpers (all of them, in a layer of layout copies). */
function partsOf(layer: paper.Layer): paper.Item[] {
  const kids = (layer as unknown as Internal)._children ?? [];
  return isLayoutCopyItem(layer) ? kids.slice() : kids.filter((k) => !isLeftOut(k));
}

function dataJSON(data: Record<string, unknown> | null | undefined): string {
  if (!data) return "{}";
  try {
    return JSON.stringify(data);
  } catch {
    // Can't be compared (something in it refers back to itself): taken as changed each time.
    return `\u0002${Math.random()}`;
  }
}

/**
 * Each item's `data` in a part, in order; and the helpers in it (the outermost ones), which are
 * left out of what's written out, unless the part's in a layer of layout copies.
 */
function readPart(part: paper.Item, keepHelpers: boolean): { data: string; helpers: paper.Item[] } {
  const data: string[] = [];
  const helpers: paper.Item[] = [];
  const walk = (item: paper.Item) => {
    data.push(dataJSON(dataOf(item)));
    const kids = (item as unknown as Internal)._children;
    if (!kids) return;
    for (const k of kids) {
      if (!keepHelpers && isLeftOut(k)) {
        helpers.push(k);
        data.push("\u0001");
      } else walk(k);
    }
  };
  walk(part);
  return { data: data.join("\u0000"), helpers };
}

/** Thrown when paper.js would write out a dictionary (symbols, gradients): then it's written out whole. */
class NeedsWhole extends Error {}

function serialize(item: paper.Item): string {
  const res = Base.serialize(item, {});
  if (Array.isArray(res) && Array.isArray(res[0]) && res[0][0] === "dictionary") throw new NeedsWhole();
  return JSON.stringify(res);
}

/** A part as JSON, without the helpers in it, as written out when its helpers are taken out. */
function writePart(project: paper.Project, part: paper.Item, helpers: paper.Item[]): string {
  if (helpers.length === 0) return serialize(part);
  return unnoted(project, () => {
    const placed = helpers.map((item) => ({ item, parent: item.parent!, index: item.index }));
    placed.forEach(({ item }) => item.remove());
    try {
      return serialize(part);
    } finally {
      placed.forEach(({ item, parent, index }) => parent.insertChild(Math.min(index, parent.children.length), item));
    }
  });
}

/** A layer as JSON without its children, as written out with only `parts` in it. */
function writeHead(layer: paper.Layer, parts: paper.Item[]): string {
  // Its children aren't written; whether it's selected is worked out from them (paper.js says a
  // layer's selected when anything in it is).
  const bare = Object.create(layer);
  bare._children = parts;
  Object.defineProperty(bare, "children", { value: [] });
  return serialize(bare);
}

/** A pattern layer and its parts, as they are. */
interface LiveLayer {
  layer: paper.Layer;
  parts: paper.Item[];
}

function scan(project: paper.Project): { snap: PatternSnap; live: LiveLayer[] } | null {
  const t = trackerOf(project);
  const snap: PatternSnap = { layers: [] };
  const live: LiveLayer[] = [];
  try {
    for (const layer of patternLayers(project)) {
      const parts = partsOf(layer);
      const keepHelpers = isLayoutCopyItem(layer);
      const kids: string[] = [];
      for (const part of parts) {
        const read = readPart(part, keepHelpers);
        let kept = t.parts.get(part);
        if (!kept || kept.data !== read.data) {
          kept = { json: writePart(project, part, read.helpers), data: read.data };
          t.parts.set(part, kept);
        }
        kids.push(kept.json);
      }
      const data = dataJSON(dataOf(layer));
      let head = t.heads.get(layer);
      if (!head || head.data !== data) {
        head = { json: writeHead(layer, parts), data };
        t.heads.set(layer, head);
      }
      snap.layers.push({ head: head.json, kids });
      live.push({ layer, parts });
    }
  } catch (err) {
    if (err instanceof NeedsWhole) return null;
    throw err;
  }
  return { snap, live };
}

/**
 * The pattern as it is now, in parts; null when it has to be written out whole (it has symbols or
 * gradients).
 */
export function snapshotPattern(project: paper.Project): PatternSnap | null {
  return scan(project)?.snap ?? null;
}

function layerJSON(layer: LayerSnap): string {
  if (layer.kids.length === 0) return layer.head;
  const open = layer.head.slice(0, -2);
  return `${open}${open.endsWith("{") ? "" : ","}"children":[${layer.kids.join(",")}]}]`;
}

/** The pattern as one string: what paper.js's exportJSON gives for it. */
export function assemble(snap: PatternSnap): string {
  return `[${snap.layers.map(layerJSON).join(",")}]`;
}

/** Each string the pattern's kept as (to count what the history keeps, each once). */
export function* snapStrings(snap: PatternSnap): Generator<string> {
  for (const layer of snap.layers) {
    yield layer.head;
    yield* layer.kids;
  }
}

/** What's selected, taken out (see history.ts's patternText); `normal` does the same to a part. */
const withoutSelection = (json: string) =>
  json.replace(/,"(?:selected|fullySelected)":(?:true|false)/g, "").replace(/\{"(?:selected|fullySelected)":(?:true|false),?/g, "{");

/**
 * Whether two snapshots hold the same pattern, what's selected and helpers aside, as comparing
 * them whole with `normal` (history.ts's patternText) would say. Parts that are the very same
 * string aren't looked at.
 */
export function sameSnaps(a: PatternSnap, b: PatternSnap, normal: (json: string) => string): boolean {
  if (a === b) return true;
  if (a.layers.length !== b.layers.length) return false;
  // A part that's a helper itself (in a layer of layout copies) is left out when comparing, as
  // patternText leaves out any child that's a helper.
  const helperPart = (json: string) => {
    if (!json.includes('"isHelper":true')) return false;
    try {
      return !!(JSON.parse(json) as [string, { data?: { isHelper?: unknown } }])[1]?.data?.isHelper;
    } catch {
      return false;
    }
  };
  for (let i = 0; i < a.layers.length; i++) {
    const x = a.layers[i];
    const y = b.layers[i];
    if (x.head !== y.head && withoutSelection(x.head) !== withoutSelection(y.head)) return false;
    if (x.kids.length === y.kids.length && x.kids.every((k, j) => k === y.kids[j])) continue;
    const xs = x.kids.filter((k) => !helperPart(k));
    const ys = y.kids.filter((k) => !helperPart(k));
    if (xs.length !== ys.length) return false;
    for (let j = 0; j < xs.length; j++) {
      if (xs[j] !== ys[j] && normal(xs[j]) !== normal(ys[j])) return false;
    }
  }
  return true;
}

/**
 * Puts `target` in place of the pattern there, changing only the parts that differ. False, having
 * changed nothing, when the layers themselves differ (in number, order or what they are): then
 * the pattern's read in whole. The parts put in are given back (to be tidied as anything read in
 * is). Helpers and the background are left where they are.
 */
export function restorePattern(project: paper.Project, target: PatternSnap): paper.Item[] | null {
  const now = scan(project);
  if (!now || now.snap.layers.length !== target.layers.length) return null;
  for (let i = 0; i < target.layers.length; i++) {
    const a = now.snap.layers[i].head;
    const b = target.layers[i].head;
    if (a !== b && withoutSelection(a) !== withoutSelection(b)) return null;
  }
  const t = trackerOf(project);
  project.activate();
  const added: paper.Item[] = [];
  for (let i = 0; i < target.layers.length; i++) {
    const { layer, parts } = now.live[i];
    const was = now.snap.layers[i].kids;
    const want = target.layers[i].kids;
    let start = 0;
    while (start < was.length && start < want.length && was[start] === want[start]) start++;
    let end = 0;
    while (end < was.length - start && end < want.length - start && was[was.length - 1 - end] === want[want.length - 1 - end]) end++;
    if (start + end === was.length && start + end === want.length) continue;
    for (let j = start; j < was.length - end; j++) parts[j].remove();
    // Put in after the part before, or before the part after, or at the top of the layer.
    let after: paper.Item | null = start > 0 ? parts[start - 1] : null;
    const before: paper.Item | null = end > 0 ? parts[was.length - end] : null;
    for (let j = start; j < want.length - end; j++) {
      const item = Base.importJSON(want[j]);
      if (after) item.insertAbove(after);
      else if (before) item.insertBelow(before);
      else layer.addChild(item);
      after = item;
      // Written out as it was kept, it's the same string, which steps go on sharing (written out
      // afresh if it isn't: something paper.js reads in differently).
      const read = readPart(item, isLayoutCopyItem(layer));
      const json = writePart(project, item, read.helpers);
      t.parts.set(item, { json: json === want[j] ? want[j] : json, data: read.data });
      added.push(item);
    }
  }
  return added;
}
