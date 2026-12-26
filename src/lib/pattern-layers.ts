/**
 * Layers in a pattern SVG are tags, not groups: each layer group carries data-layer="<id>", and
 * which layers are hidden is kept in one <style> in the SVG. That way a layer can run through
 * every piece, and pieces stay free to be groups of their own.
 */

export interface PatternLayer {
  id: string;
  name: string;
  visible: boolean;
}

/**
 * The id of the layer a pattern's old outlines are kept on, once they're drawn again as clean lines
 * (views/edit/engine/original-lines.ts). It's known by its id, not its name: it isn't a size, and
 * it's never projected.
 */
export const ORIGINAL_LINES_LAYER = "pp-original-lines";

/**
 * The id of the layer an unfinished clean-up's new lines are on until they're applied
 * (views/edit/engine/clean-up-draft.ts). It's hidden, and isn't listed with the pattern's layers.
 */
export const CLEAN_UP_DRAFT_LAYER = "pp-clean-up-draft";

/** Whether a layer is one the app keeps lines on that aren't the pattern's: not a size, and never projected. */
export const isSetAsideLayer = (id: unknown): boolean => id === ORIGINAL_LINES_LAYER || id === CLEAN_UP_DRAFT_LAYER;

/**
 * Layers and pieces are each hidden with one <style> in the pattern SVG, which names what's
 * hidden (so it can be read back) and hides it by its attribute.
 */
const KINDS = {
  layer: { styleId: "pp-layer-visibility", attr: "data-layer", list: "data-hidden-layers" },
  piece: { styleId: "pp-piece-visibility", attr: "data-piece", list: "data-hidden-pieces" },
} as const;
type Kind = keyof typeof KINDS;
const SVG_NS = "http://www.w3.org/2000/svg";
const INKSCAPE_NS = "http://www.inkscape.org/namespaces/inkscape";

/** Groups that are layers: Inkscape layers, which is also how PDF layers are written. */
/** Whether a pattern's SVG can have layers: a quick look at the text, without opening it. */
export function mayHaveLayers(svgText: string): boolean {
  return /groupmode\s*=\s*["']layer|data-layer\s*=/.test(svgText);
}

function isLayerGroup(el: Element): boolean {
  if (el.localName !== "g") return false;
  return (
    el.getAttribute("inkscape:groupmode") === "layer" ||
    el.getAttributeNS(INKSCAPE_NS, "groupmode") === "layer" ||
    el.hasAttribute("data-layer")
  );
}

function layerLabel(g: Element, index: number): string {
  const label = g.getAttribute("inkscape:label") ?? g.getAttributeNS(INKSCAPE_NS, "label") ?? g.getAttribute("label") ?? g.id;
  return (label || `Layer ${index + 1}`).trim();
}

/** A layer's full name: nested layers are named "Parent / Child". */
function layerName(g: Element, groups: Element[]): string {
  const names: string[] = [];
  for (let el: Element | null = g; el; el = el.parentElement) {
    if (!isLayerGroup(el)) continue;
    const label = layerLabel(el, groups.indexOf(el));
    // A layer's content can be marked more than once inside itself (PDF marked content).
    if (names[0] !== label) names.unshift(label);
  }
  return names.join(" / ");
}

function parseHiddenList(raw: string | null | undefined): string[] {
  if (!raw) return [];
  try {
    const ids = JSON.parse(decodeURIComponent(raw));
    return Array.isArray(ids) ? ids.map(String) : [];
  } catch {
    return [];
  }
}

function readHiddenIds(svg: Element, kind: Kind): Set<string> {
  const { styleId, list } = KINDS[kind];
  return new Set(parseHiddenList(svg.querySelector(`style#${styleId}`)?.getAttribute(list)));
}

/**
 * The layers (by id) and pieces (by name) hidden in a pattern SVG, read from its text without
 * opening it, for a view that keeps the pattern its own way (the edit view).
 */
export function readHiddenInSvgText(svgText: string): { layers: string[]; pieces: string[] } {
  const read = (kind: Kind) => {
    const { styleId, list } = KINDS[kind];
    const tag = svgText.match(new RegExp(`<style\\b[^>]*\\bid="${styleId}"[^>]*>`))?.[0];
    return parseHiddenList(tag?.match(new RegExp(`\\b${list}="([^"]*)"`))?.[1]);
  };
  return { layers: read("layer"), pieces: read("piece") };
}

/** Takes a layer's own display:none off it, returning whether it had one. */
function takeInlineHide(g: Element): boolean {
  let hidden = false;
  if (g.getAttribute("display") === "none") {
    g.removeAttribute("display");
    hidden = true;
  }
  const style = g.getAttribute("style");
  if (style && /display\s*:\s*none/i.test(style)) {
    const rest = style.replace(/display\s*:\s*none\s*;?/gi, "").trim();
    if (rest) g.setAttribute("style", rest);
    else g.removeAttribute("style");
    hidden = true;
  }
  return hidden;
}

/**
 * Finds the layers in a pattern SVG and tags every layer group with data-layer. A layer hidden
 * the old way (display:none on its group, as Inkscape writes it) is moved to the visibility style.
 */
export function readLayers(svg: Element): PatternLayer[] {
  const hiddenIds = readHiddenIds(svg, "layer");
  const groups = Array.from(svg.querySelectorAll("g")).filter(isLayerGroup);
  const byName = new Map<string, PatternLayer>();
  const usedIds = new Set(groups.map((g) => g.getAttribute("data-layer")).filter((id): id is string => !!id));
  let next = 0;
  const newId = () => {
    while (usedIds.has(`layer-${next}`)) next++;
    usedIds.add(`layer-${next}`);
    return `layer-${next}`;
  };

  groups.forEach((g) => {
    const name = layerName(g, groups);
    let layer = byName.get(name);
    if (!layer) {
      const id = g.getAttribute("data-layer") || newId();
      layer = { id, name, visible: !hiddenIds.has(id) };
      byName.set(name, layer);
    }
    g.setAttribute("data-layer", layer.id);
    if (takeInlineHide(g)) layer.visible = false;
  });

  const layers = Array.from(byName.values());
  applyLayerVisibility(svg, layers);
  return layers;
}

const cssString = (s: string) => `"${s.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;

function visibilityCss(kind: Kind, hidden: string[]): string {
  if (!hidden.length) return "";
  return `${hidden.map((id) => `[${KINDS[kind].attr}=${cssString(id)}]`).join(",\n")} { display: none !important; }\n`;
}

/**
 * The same as applyLayerVisibility / applyPieceVisibility, on the pattern's text: the project
 * view keeps it up to date this way, so the edit view (and the project view, opened again)
 * shows what was hidden.
 */
export function setHiddenInSvgText(svgText: string, kind: Kind, items: PatternLayer[]): string {
  const { styleId, list } = KINDS[kind];
  const hidden = items.filter((l) => !l.visible).map((l) => l.id);
  const without = svgText.replace(new RegExp(`<style\\b[^>]*\\bid="${styleId}"[^>]*>[^<]*</style>`), "");
  if (!hidden.length) return without;
  const css = visibilityCss(kind, hidden).replace(/&/g, "&amp;").replace(/</g, "&lt;");
  const tag = `<style id="${styleId}" ${list}="${encodeURIComponent(JSON.stringify(hidden))}">${css}</style>`;
  return without.replace(/<svg\b[^>]*>/, (open) => `${open}${tag}`);
}

function applyVisibility(root: Element, kind: Kind, items: PatternLayer[]) {
  const { styleId, list } = KINDS[kind];
  const hidden = items.filter((l) => !l.visible).map((l) => l.id);
  const css = visibilityCss(kind, hidden);
  const svgs = root.localName === "svg" ? [root] : Array.from(root.querySelectorAll("svg"));
  svgs.forEach((svg) => {
    let style = svg.querySelector(`style#${styleId}`);
    if (!css) {
      style?.remove();
      return;
    }
    if (!style) {
      style = svg.ownerDocument.createElementNS(SVG_NS, "style");
      style.setAttribute("id", styleId);
      svg.insertBefore(style, svg.firstChild);
    }
    style.setAttribute(list, encodeURIComponent(JSON.stringify(hidden)));
    style.textContent = css;
  });
}

/** Shows and hides layers in every pattern SVG under root (or root itself). */
export function applyLayerVisibility(root: Element, layers: PatternLayer[]) {
  applyVisibility(root, "layer", layers);
}

/** Shows and hides pieces (by name) in every pattern SVG under root (or root itself). */
export function applyPieceVisibility(root: Element, pieces: PatternLayer[]) {
  applyVisibility(root, "piece", pieces);
}

/**
 * The pieces in a pattern SVG saved by the edit view, by name: a piece is a data-piece group,
 * or one in each layer it's on.
 */
export function readPieces(svg: Element): PatternLayer[] {
  const hidden = readHiddenIds(svg, "piece");
  const names = new Set<string>();
  svg.querySelectorAll("g[data-piece]").forEach((g) => names.add(g.getAttribute("data-piece")!));
  return Array.from(names, (name) => ({ id: name, name, visible: !hidden.has(name) }));
}

/** The most (in characters of SVG) a hidden layer can be and still be kept in the file: past this it's left out. */
const MAX_HIDDEN_LAYER_CHARS = 2_000_000;

/**
 * Tags the layers of an SVG made at import and hides the ones turned off there. They stay in
 * the file so they can be shown again when projecting. With `leftOut`, a hidden layer too big
 * to be worth keeping (it slows every opening and save) is taken out instead, and its name is
 * added to `leftOut`.
 */
export function tagLayersInSvg(
  svgText: string,
  hiddenNames: string[],
  opts: { leftOut?: string[]; maxHiddenChars?: number } = {},
): string {
  if (!/groupmode="layer"/.test(svgText)) return svgText;
  const doc = new DOMParser().parseFromString(svgText, "image/svg+xml");
  const svg = doc.documentElement;
  if (svg.localName !== "svg") return svgText;
  const hidden = new Set(hiddenNames.map((n) => n.trim()));
  let layers = readLayers(svg).map((l) => (hidden.has(l.name) ? { ...l, visible: false } : l));
  const { leftOut, maxHiddenChars = MAX_HIDDEN_LAYER_CHARS } = opts;
  if (leftOut) {
    const serializer = new XMLSerializer();
    layers = layers.filter((layer) => {
      if (layer.visible) return true;
      const groups = Array.from(svg.querySelectorAll(`g[data-layer=${cssString(layer.id)}]`));
      const size = groups.reduce((total, g) => total + serializer.serializeToString(g).length, 0);
      if (size <= maxHiddenChars) return true;
      groups.forEach((g) => g.remove());
      leftOut.push(layer.name);
      return false;
    });
  }
  applyLayerVisibility(svg, layers);
  return new XMLSerializer().serializeToString(doc);
}
