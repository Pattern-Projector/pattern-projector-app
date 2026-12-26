/**
 * Saving a big pattern writes all of it out as SVG each time, though usually only a line or two
 * has changed since the last save: on a slow tablet that's a good part of a second. So what's
 * written for each part of the pattern (each child of a layer), and how far its lines reach, is
 * kept and used again while the part's unchanged (see partMemo, which forgets it when paper.js
 * says something in the part changed).
 *
 * What's written is just what paper.js writes for the whole project, byte for byte: a kept part
 * goes in where paper.js would write it, and paper.js still writes its own attributes (its style,
 * name and data), as they depend on the layer it's in.
 */
import paper from "paper";
import { CLEAN_UP_DRAFT_LAYER } from "@/lib/pattern-layers";
import { partMemo } from "./pattern-snapshot";

/** The parts of paper.js this needs (not in its types). */
interface ItemInternals {
  _class: string;
  _visible: boolean;
  _children?: paper.Item[];
  _matrix: paper.Matrix;
  _data?: Record<string, unknown> | null;
  _clipMask?: boolean;
  _view?: { _matrix: paper.Matrix } | null;
  isEmpty(recursively?: boolean): boolean;
  _getClipItem?(): paper.Item | null;
}
const internals = (item: paper.Item | paper.Project) => item as unknown as ItemInternals;
interface BoundsResult {
  rect: paper.Rectangle;
}
const ItemStatics = paper.Item as unknown as {
  _getBounds(items: paper.Item[], matrix: paper.Matrix | null, options: object): BoundsResult;
};

/** paper.js's stroke bounds, as it works them out for a layer's children (see Item._getBounds). */
const STROKE = { stroke: true };

/**
 * How far a part's lines reach: x1, y1, x2, y2, as paper.js adds them up. Lines whose width doesn't
 * change with zoom reach as far as they're wide at the view's scale, so that's kept with it.
 */
function edgesOf(project: paper.Project, part: paper.Item): [number, number, number, number] {
  const m = internals(project)._view?._matrix;
  const key = m ? `edges ${m.a} ${m.b} ${m.c} ${m.d}` : "edges";
  const memo = partMemo(project, part);
  let edges = memo.get(key) as [number, number, number, number] | undefined;
  if (!edges) {
    const r = ItemStatics._getBounds([part], null, STROKE).rect;
    edges = [r.x, r.y, r.x + r.width, r.y + r.height];
    memo.set(key, edges);
  }
  return edges;
}

/** Adds up rectangles' edges, as paper.js does (Item._getBounds), into a rectangle. */
function unite(all: Iterable<[number, number, number, number]>): paper.Rectangle {
  let x1 = Infinity;
  let x2 = -x1;
  let y1 = x1;
  let y2 = x2;
  for (const [a, b, c, d] of all) {
    x1 = Math.min(a, x1);
    y1 = Math.min(b, y1);
    x2 = Math.max(c, x2);
    y2 = Math.max(d, y2);
  }
  return isFinite(x1) ? new paper.Rectangle(x1, y1, x2 - x1, y2 - y1) : new paper.Rectangle(0, 0, 0, 0);
}

/** Drawn, and with something to draw: what paper.js adds to bounds. An unfinished clean-up's lines aren't the pattern's, so they don't change how big it is. */
const counts = (item: paper.Item) => internals(item)._visible && internals(item)._data?.layer !== CLEAN_UP_DRAFT_LAYER && !internals(item).isEmpty(true);

function* edgesOfChildren(project: paper.Project, layer: paper.Item): Generator<[number, number, number, number]> {
  for (const child of internals(layer)._children ?? []) if (counts(child)) yield edgesOf(project, child);
}

/** Whether a layer's bounds are just its children's, added up (it's not clipped or moved as a whole). */
const plain = (layer: paper.Item) => internals(layer)._matrix.isIdentity() && !internals(layer)._getClipItem?.();

/** A layer's stroke bounds (as `layer.strokeBounds`), from its children's as kept. */
export function layerStrokeBounds(project: paper.Project, layer: paper.Layer): paper.Rectangle {
  if (!plain(layer)) return layer.strokeBounds;
  if (!internals(layer)._children?.length) return new paper.Rectangle(0, 0, 0, 0);
  return unite(edgesOfChildren(project, layer));
}

/** The project's stroke bounds, as paper.js works them out to write it with `bounds: "content"`. */
function contentBounds(project: paper.Project): paper.Rectangle {
  const all: [number, number, number, number][] = [];
  for (const layer of project.layers) {
    if (!counts(layer)) continue;
    const r = layerStrokeBounds(project, layer);
    all.push([r.x, r.y, r.x + r.width, r.y + r.height]);
  }
  return unite(all);
}

/** What's kept of a part as written: its element, without its own attributes, and its data then. */
interface KeptSvg {
  node: Element;
  data: string;
}

/** Each item's `data` in a part, in order, as JSON (paper.js doesn't say when `data` changes). */
function dataOfPart(part: paper.Item): string {
  const out: string[] = [];
  const walk = (item: paper.Item) => {
    const data = internals(item)._data;
    try {
      out.push(data ? JSON.stringify(data) : "");
    } catch {
      out.push(`\u0002${Math.random()}`);
    }
    for (const kid of internals(item)._children ?? []) walk(kid);
  };
  walk(part);
  return out.join("\u0001");
}

/** Points elsewhere in the file (a clip, a gradient, a symbol): written again each time, as paper.js numbers those afresh. */
function pointsElsewhere(node: Element): boolean {
  const refers = (el: Element) => {
    if (el.localName === "use") return true;
    for (const attr of Array.from(el.attributes)) if (attr.value.includes("url(#")) return true;
    return false;
  };
  if (refers(node)) return true;
  for (const el of Array.from(node.getElementsByTagName("*"))) if (refers(el)) return true;
  return false;
}

const KEPT_SVG = "svg";

/**
 * The project written out as SVG (as `project.exportSVG({ bounds: "content" })`, its <svg>
 * element), with each part that's unchanged since it was last written put in as it was then.
 */
export function exportProjectSVG(project: paper.Project): SVGSVGElement {
  const bounds = contentBounds(project);
  // Each part kept: in its place while it's written, a stand-in that's written as nothing
  // (an empty group), with all else the part's own (its style, data, name and layer).
  const stand = new Map<paper.Item, KeptSvg>();
  const parts = new Map<paper.Item, string>();
  const swapped: { layer: ItemInternals; children: paper.Item[] }[] = [];
  for (const layer of project.layers) {
    const children = internals(layer)._children;
    if (!children?.length) continue;
    let mine: paper.Item[] | null = null;
    children.forEach((part, i) => {
      if (internals(part)._clipMask) return;
      const data = dataOfPart(part);
      const kept = partMemo(project, part).get(KEPT_SVG) as KeptSvg | undefined;
      if (kept && kept.data === data) {
        const standIn = Object.create(part) as ItemInternals;
        standIn._class = "Group";
        standIn._children = [];
        standIn._matrix = new paper.Matrix();
        mine ??= children.slice();
        mine[i] = standIn as unknown as paper.Item;
        stand.set(standIn as unknown as paper.Item, kept);
      } else {
        parts.set(part, data);
      }
    });
    if (mine) {
      swapped.push({ layer: internals(layer), children });
      internals(layer)._children = mine;
    }
  }
  try {
    return project.exportSVG({
      bounds,
      onExport: (item: paper.Item, node: Element) => {
        const kept = stand.get(item);
        if (kept) return kept.node.cloneNode(true);
        const data = parts.get(item);
        // Written for the first time since it changed: kept as it is so far (paper.js then adds
        // its own attributes).
        if (data !== undefined && !pointsElsewhere(node)) partMemo(project, item).set(KEPT_SVG, { node: node.cloneNode(true) as Element, data });
        return node;
      },
    } as object) as SVGSVGElement;
  } finally {
    for (const { layer, children } of swapped) layer._children = children;
  }
}
