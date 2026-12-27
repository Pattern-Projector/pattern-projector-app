/**
 * The pattern's layers in the edit view. A layer is a tag on each path (data.layer), not a
 * group, so a piece can hold every size and a size can run through every piece. Pieces are the
 * paper.js layers; these are the pattern's layers (sizes, views) as the PDF or SVG had them.
 */
import { readLayers, applyLayerVisibility, CLEAN_UP_DRAFT_LAYER, isSetAsideLayer, ORIGINAL_LINES_LAYER, readPieceLayers, type PatternLayer, type PieceLayers } from "@/lib/pattern-layers";
import { isShownOnPiece, withoutPieceLayers } from "@/lib/piece-layers";
import { t } from "@/lib/i18n";
import { isLayoutCopy, paperScope, settings } from "./state";

const LAYER_GROUP_KEEPS = new Set(["id", "style", "transform", "display"]);

function setPaperData(el: Element, data: Record<string, unknown>) {
  let saved: Record<string, unknown> = {};
  try {
    saved = JSON.parse(el.getAttribute("data-paper-data") || "{}") || {};
  } catch {
    // not ours: start afresh
  }
  el.setAttribute("data-paper-data", JSON.stringify({ ...saved, ...data }));
}

/** Whether a layer group only says it's a layer (no fill, clip or other look of its own). */
function isPlainLayerGroup(g: Element): boolean {
  return Array.from(g.attributes).every((a) => {
    if (a.name.startsWith("data-") || a.name.startsWith("inkscape:") || a.name.startsWith("sodipodi:")) return true;
    if (!LAYER_GROUP_KEEPS.has(a.name)) return false;
    return a.name !== "style" || /^\s*(display\s*:\s*[a-z]+\s*;?\s*)?$/i.test(a.value);
  });
}

/**
 * Takes the layers out of a pattern SVG before it's opened for editing: every element in a
 * layer is tagged with it (data-paper-data), the layer groups are taken away so pieces can be
 * the groups, and a piece split across layers (as saved, see exportPatternSvg) is one piece
 * again. Returns the layers, with the ids already used in this pattern kept for the same names, and
 * what each piece shows for itself, by those ids.
 */
export function liftLayers(svg: Element, existing: PatternLayer[] = []): { layers: PatternLayer[]; pieceLayers: PieceLayers } {
  const found = readLayers(svg);
  const saved = readPieceLayers(svg);
  svg.querySelector("style#pp-layer-visibility")?.remove();
  const usedIds = new Set(existing.map((l) => l.id));
  const byName = new Map(existing.map((l) => [l.name, l]));
  const remap = new Map<string, string>();
  const added: PatternLayer[] = [];
  let next = 0;
  for (const layer of found) {
    // An unfinished clean-up's lines are known by the id, and aren't a layer of the pattern's.
    if (layer.id === CLEAN_UP_DRAFT_LAYER) continue;
    // The old outlines are one layer, whatever each file calls it.
    const same = (layer.id === ORIGINAL_LINES_LAYER && existing.find((l) => l.id === layer.id)) || byName.get(layer.name);
    if (same) {
      remap.set(layer.id, same.id);
      continue;
    }
    let id = layer.id;
    while (usedIds.has(id)) id = `layer-${next++}`;
    usedIds.add(id);
    remap.set(layer.id, id);
    added.push({ ...layer, id });
  }

  // The layer each piece's group was saved in: one piece's parts are each in a different layer.
  for (const g of Array.from(svg.querySelectorAll("g[data-piece]"))) {
    g.setAttribute(PART_LAYER, g.parentElement?.closest("g[data-layer]")?.getAttribute("data-layer") ?? "");
  }
  const groups = Array.from(svg.querySelectorAll("g[data-layer]"));
  // Outer layers first, so an element in a nested layer ends up with the inner one.
  for (const g of groups) {
    const id = remap.get(g.getAttribute("data-layer")!) ?? g.getAttribute("data-layer")!;
    g.querySelectorAll("*").forEach((el) => {
      // A piece is a piece in every layer: only what's in it is tagged.
      if (!el.matches("g[data-piece]")) setPaperData(el, id === CLEAN_UP_DRAFT_LAYER ? { layer: id, isHelper: undefined } : { layer: id });
    });
  }
  // Inner layers first, so each group's children are moved out before its parent's.
  for (const g of groups.reverse()) {
    const transform = g.getAttribute("transform");
    if (!isPlainLayerGroup(g)) {
      // Keeps its look: stays a plain group, tagged with its layer.
      setPaperData(g, { layer: remap.get(g.getAttribute("data-layer")!) });
      ["inkscape:groupmode", "inkscape:label", "data-layer"].forEach((a) => g.removeAttribute(a));
      continue;
    }
    for (const child of Array.from(g.childNodes)) {
      if (transform && child instanceof Element) {
        child.setAttribute("transform", `${transform} ${child.getAttribute("transform") || ""}`.trim());
      }
      g.parentNode!.insertBefore(child, g);
    }
    g.remove();
  }

  mergeSplitPieces(svg);
  const byNewId = (own: Record<string, boolean>) => Object.fromEntries(Object.entries(own).map(([id, shown]) => [remap.get(id) ?? id, shown]));
  return {
    layers: [...existing, ...added],
    pieceLayers: Object.fromEntries(Object.entries(saved).map(([piece, own]) => [piece, byNewId(own)])),
  };
}

/** Where liftLayers notes the layer a piece's group was in, until mergeSplitPieces has used it. */
const PART_LAYER = "data-pp-part-layer";

/**
 * A piece saved as one group per layer: its groups made one again. Two groups with one name in
 * the same layer are two pieces (prepareSvgForPaperImport numbers the second).
 */
function mergeSplitPieces(svg: Element) {
  const pieces = new Map<string, { group: Element; layers: Set<string> }[]>();
  for (const g of Array.from(svg.querySelectorAll("g[data-piece]"))) {
    const layer = g.getAttribute(PART_LAYER) ?? "";
    g.removeAttribute(PART_LAYER);
    if (g.parentElement !== svg || g.hasAttribute("transform")) continue;
    const name = g.getAttribute("data-piece")!;
    const same = pieces.get(name) ?? [];
    pieces.set(name, same);
    const into = layer ? same.find((p) => !p.layers.has(layer)) : undefined;
    if (!into) {
      same.push({ group: g, layers: new Set([layer]) });
      continue;
    }
    into.layers.add(layer);
    into.group.append(...Array.from(g.childNodes));
    g.remove();
  }
}

/** What a piece shows for itself. A piece made by altering another shows what that one does, until it has its own. */
function ownLayersOf(piece: paper.Layer): Record<string, boolean> | undefined {
  const own = settings.pieceLayers[piece.name];
  if (own) return own;
  const original = alterationOriginalName(piece);
  return original ? settings.pieceLayers[original] : undefined;
}

/** The ids of the layers hidden on a piece, or on what's in no piece. */
export function hiddenLayersOn(piece: paper.Layer | null | undefined): Set<string> {
  const own = piece && ownLayersOf(piece);
  const shown = (l: PatternLayer) => (own ? isShownOnPiece(l, piece.name, { [piece.name]: own }) : l.visible);
  return new Set((settings.patternLayers || []).filter((l) => !shown(l)).map((l) => l.id));
}

/** Makes a piece show the layers another does: a copy of it, to alter or to keep. */
export function copyPieceLayers(from: paper.Layer, to: paper.Layer) {
  const own = ownLayersOf(from);
  const others = withoutPieceLayers(settings.pieceLayers, to.name);
  settings.pieceLayers = own ? { ...others, [to.name]: { ...own } } : others;
}

/** Forgets what pieces that are gone showed for themselves. */
export function dropPieceLayers(names: Iterable<string>) {
  for (const name of names) settings.pieceLayers = withoutPieceLayers(settings.pieceLayers, name);
}

/**
 * Takes what each piece shows for itself, from a pattern's file or as chosen in the drawer. A piece an alteration started from is
 * put away, so only the altered piece could be changed: the one it started from follows it. `also` are
 * more of those pairs, for an alteration that's being made.
 */
export function takePieceLayers(saved: PieceLayers, also: { piece: string; original: string }[] = []) {
  settings.pieceLayers = saved;
  for (const { piece, original } of [...alterationOriginalPairs(), ...also]) {
    const others = withoutPieceLayers(settings.pieceLayers, original);
    settings.pieceLayers = saved[piece] ? { ...others, [original]: saved[piece] } : others;
  }
}

/** What each of these pieces shows for itself, to save. */
export function pieceLayersToSave(pieces: readonly paper.Layer[]): PieceLayers {
  const saved: PieceLayers = {};
  for (const piece of pieces) {
    const own = ownLayersOf(piece);
    if (own) saved[piece.name] = own;
  }
  return saved;
}

/** Finds the layers hidden where each item is: on its piece, or for a copy on a fabric, on the piece it's a copy of. */
function hiddenLayersFinder(project: paper.Project): (item: paper.Item) => Set<string> {
  const onPattern = hiddenLayersOn(null);
  if (Object.keys(settings.pieceLayers).length === 0) return () => onPattern;
  const found = new Map<string, Set<string>>();
  return (item) => {
    let copy: paper.Item | null = item;
    while (copy && !isLayoutCopy(copy)) copy = copy.parent;
    const name = String(copy ? copy.data.layoutCopyOf : item.layer?.name);
    let hidden = found.get(name);
    if (!hidden) found.set(name, (hidden = hiddenLayersOn(project.layers.find((l) => l.name === name))));
    return hidden;
  };
}

/** Shows and hides the paths of each layer, as settings.patternLayers and settings.pieceLayers say. */
export function showPatternLayers() {
  const project = paperScope?.project;
  if (!project) return;
  const hiddenAt = hiddenLayersFinder(project);
  project.getItems({ match: (i: paper.Item) => typeof i.data?.layer === "string" }).forEach((item) => {
    // A line hidden on its own (the one a seam allowance is made from) stays hidden.
    const visible = !hiddenAt(item).has(item.data.layer) && item.data.layer !== CLEAN_UP_DRAFT_LAYER && !item.data.seamHidden;
    if (!visible) item.selected = false;
    item.visible = visible;
    // Only to look at, not to pick.
    if (isSetAsideLayer(item.data.layer)) item.locked = true;
  });
}

/** Shows or hides layers (not a step in the history: it's how the pattern is shown). */
export function setPatternLayersVisible(ids: string[], visible: boolean) {
  const wanted = new Set(ids);
  (settings.patternLayers || []).forEach((l) => {
    if (wanted.has(l.id)) l.visible = visible;
  });
  showPatternLayers();
}

/** A path made from another (seam allowance, a bridged gap) is on the same layer. */
export function keepLayer(from: paper.Item, to: paper.Item) {
  const layer = from.data?.layer;
  if (typeof layer === "string") to.data = { ...to.data, layer };
}

/**
 * Runs fn with every layer and piece shown: paper.js writes a hidden item as
 * visibility="hidden", and an SVG opened for editing loses what's hidden like that. Saved files
 * hide them with the layer and piece styles instead.
 */
export function withEverythingShown<T>(fn: () => T): T {
  const project = paperScope?.project;
  if (!project) return fn();
  return showingEverything(project, fn);
}

/** The piece an altered piece was made from (slash and spread, bust adjustment or an added seam), if it was. */
export function alterationOriginalName(layer: paper.Layer | null | undefined): string | null {
  const original = layer?.data?.alterationOriginal ?? layer?.data?.alterationRecord?.originalLayerName;
  return typeof original === "string" && original !== layer?.name ? original : null;
}

/** A piece's name without what an altered copy adds to it. */
export function withoutAltered(name: string): string {
  return name.replace(/ \(Altered( \d+)?\)$/, "");
}

const ALTERATION_DATA = ["isAlteredLayer", "alterationRecord", "alterationSteps", "alterationOriginal", "isStepBase"];

/** A piece's data without what says how it was altered: it's a piece of its own. */
export function withoutAlteration(data: Record<string, unknown> | null | undefined): Record<string, unknown> {
  const kept: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(data ?? {})) {
    if (!ALTERATION_DATA.includes(key)) kept[key] = value;
  }
  return kept;
}

/** Each altered piece with the piece it was altered from. */
export function alterationOriginalPairs(project: paper.Project | undefined = paperScope?.project): { piece: string; original: string }[] {
  const pairs: { piece: string; original: string }[] = [];
  for (const layer of project?.layers ?? []) {
    if (isLayoutCopy(layer)) continue;
    const original = alterationOriginalName(layer);
    if (original) pairs.push({ piece: layer.name, original });
  }
  return pairs;
}

/**
 * The layers that are kept but aren't pieces of their own: the pieces alterations started from
 * (hidden while the altered piece stands in for them, and kept so the alteration can be changed
 * or taken back), and the piece before a step while the step is changed. They're not listed,
 * shown, laid out or cut.
 */
export function putAwayPieceNames(project: paper.Project | undefined = paperScope?.project): Set<string> {
  const names = new Set(alterationOriginalPairs(project).map((p) => p.original));
  for (const layer of project?.layers ?? []) if (layer.data?.isStepBase) names.add(layer.name);
  return names;
}

/**
 * Does `fn` (which takes pieces away, or puts others in their place), then takes away the pieces
 * alterations started from that no piece stands in for any more. Left, they'd be hidden pieces
 * the drawer lists but no file keeps.
 */
export function dropOrphanedOriginals<T>(fn: () => T): T {
  const before = putAwayOriginals();
  const result = fn();
  const still = putAwayOriginals();
  const project = paperScope?.project;
  for (const name of before) {
    if (!still.has(name)) project?.layers.find((l) => l.name === name && !l.data?.isStepBase)?.remove();
  }
  return result;
}

function putAwayOriginals(): Set<string> {
  return new Set(alterationOriginalPairs().map((p) => p.original));
}

function showingEverything<T>(project: paper.Project, fn: () => T): T {
  const hiddenPieces = new Set([...(settings.hiddenPieceNames || []), ...putAwayPieceNames(project)]);
  const hidden: paper.Item[] = [
    ...project.layers.filter((l) => l.visible === false && hiddenPieces.has(l.name)),
    ...project.getItems({
      match: (i: paper.Item) => typeof i.data?.layer === "string" && i.visible === false,
    }),
  ];
  hidden.forEach((i) => (i.visible = true));
  try {
    return fn();
  } finally {
    hidden.forEach((i) => (i.visible = false));
  }
}

/** The layer an exported element is on: its own, or the one everything in it shares. */
function exportedLayerOf(el: Element): string | null {
  const own = paperDataLayer(el);
  if (own) return own;
  const inside = new Set<string>();
  el.querySelectorAll("[data-paper-data]").forEach((d) => {
    const id = paperDataLayer(d);
    if (id) inside.add(id);
  });
  return inside.size === 1 ? [...inside][0] : null;
}

function paperDataLayer(el: Element): string | null {
  try {
    const layer = JSON.parse(el.getAttribute("data-paper-data") || "{}")?.layer;
    return typeof layer === "string" ? layer : null;
  } catch {
    return null;
  }
}

/**
 * An exported element cut up by layer: its layer's id (or "" for what's on no layer) and the
 * part of it on that layer. An element on one layer goes whole. A group holding several (the
 * page's group, with a clip or transform, round everything) is copied for each layer, bare, and
 * each copy takes that layer's parts, so the layers can be told apart again.
 */
function splitByLayer(el: Element, layerGroups: Map<string, Element>): Map<string, Element> {
  const id = exportedLayerOf(el);
  if (id && layerGroups.has(id)) return new Map([[id, el]]);
  const kids = Array.from(el.children);
  if (kids.length === 0) return new Map([["", el]]);
  const parts = new Map<string, Element>();
  for (const kid of kids) {
    for (const [layer, node] of splitByLayer(kid, layerGroups)) {
      let part = parts.get(layer);
      if (!part) {
        part = el.cloneNode(false) as Element;
        part.removeAttribute("id");
        parts.set(layer, part);
      }
      part.append(node);
    }
  }
  // All of it on no layer: as it was.
  const bare = parts.get("");
  if (bare && parts.size === 1) {
    el.append(...Array.from(bare.childNodes));
    return new Map([["", el]]);
  }
  return parts;
}

/**
 * Writes the layers the way vector editors show them: one Inkscape layer for each, holding a
 * group for each piece's part on that layer (data-piece, so opening the file again makes each
 * piece whole). What's on no layer stays in the piece's own group. Hidden layers are hidden
 * with the layer style, so they can be shown again. The lines of an unfinished clean-up are a hidden
 * layer too. `pieceLayers` is what each piece shows for itself.
 */
export function putLayersOutside(svg: Element, patternLayers: PatternLayer[], pieceLayers: PieceLayers = {}) {
  const layers = settings.cleanUp ? [...patternLayers, draftLayer(patternLayers)] : patternLayers;
  if (layers.length === 0) return;
  const doc = svg.ownerDocument;
  const ns = svg.namespaceURI || "http://www.w3.org/2000/svg";
  const layerGroups = new Map<string, Element>();
  for (const layer of layers) {
    const g = doc.createElementNS(ns, "g");
    g.setAttribute("inkscape:groupmode", "layer");
    g.setAttribute("inkscape:label", layer.name);
    g.setAttribute("data-layer", layer.id);
    layerGroups.set(layer.id, g);
  }

  for (const piece of Array.from(svg.children).filter((c) => c.matches("g[data-piece]"))) {
    const parts = new Map<string, Element>();
    for (const child of Array.from(piece.children)) {
      const split = splitByLayer(child, layerGroups);
      // Nothing on a layer in it: it stays as it is.
      if (split.size === 1 && split.get("") === child) continue;
      for (const [id, node] of split) {
        if (id === "") {
          piece.insertBefore(node, child);
          continue;
        }
        let part = parts.get(id);
        if (!part) {
          part = piece.cloneNode(false) as Element;
          part.removeAttribute("id");
          parts.set(id, part);
          layerGroups.get(id)!.append(part);
        }
        part.append(node);
      }
      // Cut into parts, what's left of it is an empty shell.
      if (child.parentNode === piece) child.remove();
    }
    if (piece.children.length === 0) piece.remove();
  }

  for (const g of layerGroups.values()) {
    if (g.children.length > 0) svg.append(g);
  }
  // Versions of the app from before clean-ups were saved leave helpers alone, and out of what they save.
  layerGroups.get(CLEAN_UP_DRAFT_LAYER)?.querySelectorAll("[data-paper-data]").forEach((el) => setPaperData(el, { isHelper: true }));
  applyLayerVisibility(svg, layers, pieceLayers);
}

/** The layer an unfinished clean-up's lines are saved on. Two layers with one name would be opened as one, so it has its own. */
function draftLayer(others: readonly PatternLayer[]): PatternLayer {
  const base = t("Edit.cleanUpUnfinished");
  let name = base;
  for (let n = 2; others.some((l) => l.name === name); n++) name = `${base} ${n}`;
  return { id: CLEAN_UP_DRAFT_LAYER, name, visible: false };
}
