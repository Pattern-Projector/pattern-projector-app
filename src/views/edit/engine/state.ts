
import type { EditLine } from "@/lib/math/geometry";
import type { PatternLayer } from "@/lib/pattern-layers";
import { PATH_COLOR } from "./ink";
import { MAIN_FABRIC_ID, newFabric, type Fabric } from "@/lib/cutting";

export let paperScope: paper.PaperScope | null = null;
export let activeTracePath: paper.Path | null = null;

export function setPaperScope(scope: paper.PaperScope) {
  paperScope = scope;
}

export function setActiveTracePath(path: paper.Path | null) {
  const before = activeTracePath;
  activeTracePath = path;
  if (before && before !== path && before !== editedLine && before.isInserted()) styleLine(before, false, settings.zoom);
  if (path) styleLine(path, true, settings.zoom);
}

export const EDIT_ANNOTATION_COLOR = PATH_COLOR;
/** How wide lines drawn in the edit view are, on screen, when the view is fitted: wide enough to see over the pattern. */
export const DRAWN_LINE_WIDTH = 2;
const MAX_DRAWN_LINE_WIDTH = 8;
/** The most a line being worked on is wide, on screen. */
const MAX_WORKING_LINE_WIDTH = 60;
/**
 * TRYING OUT: how a drawn line looks while it's being drawn or its points are being moved, so
 * the printed line under it shows. Pick one in the console: `localStorage.traceLook = "multiply"`.
 * Looks: "see-through" (as it was), "multiply", "multiply-wide", "wide", "hairline".
 */
export type TraceLook = "see-through" | "multiply" | "multiply-wide" | "wide" | "hairline";
const TRACE_LOOKS: TraceLook[] = ["see-through", "multiply", "multiply-wide", "wide", "hairline"];

function currentTraceLook(): TraceLook {
  let saved: string | null = null;
  try {
    saved = localStorage.getItem("traceLook");
  } catch {
    // no storage: the default
  }
  return TRACE_LOOKS.find((l) => l === saved) ?? "multiply";
}

/** The line whose points are being moved: it keeps the look it's drawn with. */
let editedLine: paper.Path | null = null;

/** Whether a line is one that's drawn with the pen here (not a line of the pattern). */
const isDrawnLine = (path: paper.Path | null): path is paper.Path => !!path?.data?.drawn;

/** How wide a pattern line is on the page (its width times how much its groups scale it), or 0 if it has no stroke to measure. */
function printedWidthOf(item: paper.Item): number {
  if (item.className !== "Path" || !item.strokeColor || !(item.strokeWidth > 0) || !item.strokeScaling) return 0;
  const m = item.globalMatrix;
  return item.strokeWidth * Math.sqrt(Math.abs(m.a * m.d - m.b * m.c));
}

/** A pattern line, not something drawn here or a helper. */
const isPrintedLine = (i: paper.Item) => !i.data?.drawn && !i.data?.isHelper && printedWidthOf(i) > 0;

/**
 * How wide the printed line is that a line is being drawn over: the widest pattern line by any
 * of its points. Falls back to the wide end of the pattern's lines (not the middle: a pattern has
 * many fine details), and to 1.
 */
function printedWidthUnder(path: paper.Path): number {
  if (!paperScope?.project) return 1;
  const tolerance = 6 / (settings.zoom || 1);
  let widest = 0;
  const step = Math.max(1, Math.floor(path.segments.length / 20));
  for (let i = 0; i < path.segments.length; i += step) {
    const hit = paperScope.project.hitTest(path.localToGlobal(path.segments[i].point), { stroke: true, tolerance, match: (h: paper.HitResult) => isPrintedLine(h.item) });
    if (hit) widest = Math.max(widest, printedWidthOf(hit.item));
  }
  if (widest > 0) return widest;
  const widths = paperScope.project.getItems({ match: isPrintedLine }).map(printedWidthOf).sort((x, y) => x - y);
  return widths.length ? widths[Math.floor(widths.length * 0.9)] : 1;
}

/** How many times the printed line's width each look is, so the printed line shows inside it. */
const LOOK_SPREAD: Record<TraceLook, number> = { "see-through": 2, multiply: 2.5, "multiply-wide": 4, wide: 4, hairline: 0 };
/** The least each look is wide, as a share of a normal drawn line's width. */
const LOOK_FLOOR: Record<TraceLook, number> = { "see-through": 1, multiply: 1, "multiply-wide": 2, wide: 2, hairline: 0 };

/** Gives a line the look it's worked on with, or its normal look. `zoom` is how its width scales. */
function styleLine(path: paper.Path, working: boolean, zoom: number) {
  const base = drawnLineWidth(zoom);
  const look = working ? currentTraceLook() : null;
  // The printed line gets wider as you zoom in, so the working line keeps wider than it.
  const width = look ? (look === "hairline" ? 1 : Math.max(base * LOOK_FLOOR[look], printedWidthUnder(path) * zoom * LOOK_SPREAD[look])) : base;
  path.strokeWidth = Math.min(width, MAX_WORKING_LINE_WIDTH);
  path.blendMode = look === "multiply" || look === "multiply-wide" ? "multiply" : "normal";
  if (path.strokeColor) path.strokeColor.alpha = look === "see-through" ? 0.6 : 1;
}

/** Sets the line whose points are being moved (or null): it takes the working look, the last one its normal look. */
export function setEditedLine(path: paper.Path | null) {
  if (path === editedLine) return;
  const before = editedLine;
  editedLine = isDrawnLine(path) ? path : null;
  if (before && before !== activeTracePath && before.isInserted()) styleLine(before, false, settings.zoom);
  if (editedLine) styleLine(editedLine, true, settings.zoom);
}

/** Runs `fn` with the working look off (for what's saved), then puts it back. */
export function withPlainLines<T>(fn: () => T): T {
  const working = [activeTracePath, editedLine].filter((p): p is paper.Path => !!p && p.isInserted());
  working.forEach((p) => styleLine(p, false, settings.zoom));
  try {
    return fn();
  } finally {
    working.forEach((p) => styleLine(p, true, settings.zoom));
  }
}

/** Drawn lines get wider as the view zooms in, so they keep up with the printed line being traced. */
export function drawnLineWidth(zoom: number): number {
  return Math.min(MAX_DRAWN_LINE_WIDTH, DRAWN_LINE_WIDTH * Math.max(1, Math.sqrt(zoom || 1)));
}

/** Marks a line as drawn here, so it's widened with the zoom (see `restyleDrawnLines`). */
export function markDrawnLine<T extends paper.Item>(item: T): T {
  item.data = { ...(item.data || {}), drawn: true };
  item.strokeWidth = drawnLineWidth(settings.zoom);
  return item;
}

/** Sets the width of every drawn line for the zoom. Saving uses zoom 1, so a file's lines are the same however far in it was saved. */
export function restyleDrawnLines(zoom: number, working = true): void {
  if (!paperScope?.project) return;
  const width = drawnLineWidth(zoom);
  paperScope.project.getItems({ match: (i: paper.Item) => !!i.data?.drawn }).forEach((i) => {
    i.strokeWidth = width;
  });
  if (working) [activeTracePath, editedLine].forEach((p) => p?.isInserted() && styleLine(p, true, zoom));
}
/** A piece's name on the pattern: black, like the pattern's own. Text added with the text tool is in the drawn colour, like lines and notches. */
export const EDIT_TEXT_COLOR = '#000000';

export type GrainlineArrowMode = "none" | "start" | "end" | "both";

export type { EditLine } from "@/lib/math/geometry";

interface EditText {
  x: number;
  y: number;
  text: string;
  fontSize: number;
  rotation: number;
}

interface EditStamp {
  x: number;
  y: number;
  icon: string;
  size: number;
  rotation: number;
  svgData?: string;
}

interface EditFoldLine {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  lineIndex?: number;
}

export interface PatternGroup {
  id: string;
  name: string;
  visible: boolean;
  x: number;
  y: number;
  rotation: number;
  scaleX: number;
  scaleY: number;
  clipSrc?: string;
  fileData?: File | null;
  foldLine?: EditFoldLine | null;
  lines: EditLine[];
  texts: EditText[];
  stamps: EditStamp[];
}

export interface EditGuideline {
  points: [{ x: number; y: number }, { x: number; y: number }];
  distance: string;
  unit: "in" | "cm";
  arrowEndIndex: 0 | 1;
}

/** The Lines tool's modes, each a tool of its own underneath: Pen, Notch and Seam. */
export const LINES_MODES = ["trace", "notch", "seam_allowance"] as const;
export type LinesMode = (typeof LINES_MODES)[number];

/** Whether a tool is one of the Lines tool's modes. */
export function isLinesTool(tool: string): tool is LinesMode {
  return (LINES_MODES as readonly string[]).includes(tool);
}

export interface EditSettings {
  zoom: number;
  panX: number;
  panY: number;

  paperJSON?: string;
  activeLayerName?: string;
  hiddenPieceNames?: string[];
  /** The pattern's layers (sizes, views): each path names its layer in data.layer. */
  patternLayers?: PatternLayer[];

  activeTool: "select" | "trace" | "rectangle" | "notch" | "grainline" | "guideline" | "measure" | "text" | "stamp" | "seam_allowance" | "alter" | "layout";
  selectTool?: "pointer" | "lasso" | "style";
  nodeSelectTool?: "pointer" | "lasso";
  nodeUnit?: "in" | "cm" | "px" | "pt";

  // legacy props for toolbar.ts
  groups: PatternGroup[];
  activeGroupId: string | null;
  selectedLineIndex: number;
  selectedTextIndex: number;
  selectedStampIndex: number;
  selectedNotchIndex: number;
  selectedPathId?: string | null;
  selectedPathIds?: string[];
  selectedLineIndices?: number[];
  currentTracePoints: { x: number; y: number }[];
  importedSvgData?: string | null;
  clipboard?: any;
  previewSeamAllowancePathId?: string | null;
  previewSeamAllowanceDistances?: Record<number, number>;
  isSelectingFoldLine?: boolean;
  currentTracePathId?: string;

  traceArrowMode: "none" | "start" | "end" | "both";
  guidelines: EditGuideline[];

  rectangleWidth: string;
  rectangleHeight: string;
  rectangleUnit: "in" | "cm";

  currentStampIcon: string;
  stampSize: number;
  stampRotation: number;
  notchType: number;
  grainlineArrows: GrainlineArrowMode;
  currentText: string;
  /** New text's size: the last one placed or resized. A new name, so patterns saved with the old small default start at the new one. */
  textSize: number;

  seamAllowanceDistance: string;
  seamAllowanceUnit: "in" | "cm";

  /** The fabrics the pattern is cut from. The first is Main. */
  fabrics: Fabric[];
  /** The fabric Lay out is working on. */
  activeFabricId: string;

  drawerCollapsedSections?: Record<string, boolean>;
  svgBounds?: { x: number; y: number; width: number; height: number } | null;
  svgBackgroundColor?: string | null;
  hasFittedInitialPattern?: boolean;
}

/** A unit fabric is measured in. */
export type FabricUnit = "in" | "yd" | "cm" | "m";

export const defaultSettings: EditSettings = {
  zoom: 1,
  panX: 0,
  panY: 0,
  hasFittedInitialPattern: false,
  svgBackgroundColor: "#ffffff",
  svgBounds: null,
  hiddenPieceNames: [],
  patternLayers: [],
  
  activeTool: "select",
  selectTool: "pointer",
  nodeSelectTool: "pointer",
  nodeUnit: "in",

  groups: [],
  activeGroupId: null,
  selectedLineIndex: -1,
  selectedTextIndex: -1,
  selectedStampIndex: -1,
  selectedNotchIndex: -1,
  currentTracePoints: [],

  traceArrowMode: "none",
  guidelines: [],

  rectangleWidth: "4.00",
  rectangleHeight: "4.00",
  rectangleUnit: "in",

  currentStampIcon: "svg-buttonhole",
  stampSize: 20,
  stampRotation: 0,
  notchType: 1,
  grainlineArrows: "none",
  currentText: "Label",
  textSize: 72,

  seamAllowanceDistance: "0.5",
  seamAllowanceUnit: "in",

  fabrics: [newFabric("main")],
  activeFabricId: MAIN_FABRIC_ID,
  drawerCollapsedSections: {
    pieces: false,
    fabric: true,
    history: true,
    download: true,
  },
};

export const settings: EditSettings = JSON.parse(JSON.stringify(defaultSettings));

/** The fabric Lay out is working on (Main when the saved one is gone). */
export function activeFabric(): Fabric {
  return settings.fabrics.find((f) => f.id === settings.activeFabricId) ?? settings.fabrics[0];
}

/**
 * The outermost selected items: a selected item inside a selected group is left out, so the
 * group moves, copies or deletes as a whole.
 */
export function getTopLevelItems(items: paper.Item[]): paper.Item[] {
  const selectedSet = new Set(items);
  const topItems = new Set<paper.Item>();
  for (const item of items) {
    let top: paper.Item = item;
    let curr: paper.Item | null = item.parent;
    while (curr && curr.className !== 'Layer' && curr.className !== 'Project') {
      if (selectedSet.has(curr)) top = curr;
      curr = curr.parent;
    }
    topItems.add(top);
  }
  return Array.from(topItems);
}

/** Lay out's copies of pieces (see layout-copies.ts): shown while laying out, never part of the
 * pattern, so not saved, not in the history and not downloaded. */
export function isLayoutCopy(item: paper.Item | null | undefined): boolean {
  return !!item?.data?.isLayoutCopy;
}

/** The highest visible pattern layer (so helpers sit above every visible piece). */
export function getTopVisibleLayer(): paper.Layer | null {
  const layers = paperScope?.project?.layers;
  if (!layers) return null;
  for (let i = layers.length - 1; i >= 0; i--) {
    if (layers[i].visible && layers[i].name !== "Background") return layers[i];
  }
  return layers[layers.length - 1] || null;
}

/** Takes Lay out's copies out of the project, and returns what puts them back where they were. */
export function detachLayoutCopies(): () => void {
  const project = paperScope?.project;
  if (!project) return () => {};
  const layers = project.layers.filter(isLayoutCopy).map((layer) => ({ layer, index: layer.index }));
  const items = project
    .getItems({ match: (i: paper.Item) => i.className !== "Layer" && isLayoutCopy(i) && !isLayoutCopy(i.layer) })
    .map((item) => ({ item, parent: item.parent, index: item.index }));
  if (layers.length === 0 && items.length === 0) return () => {};
  items.forEach(({ item }) => item.remove());
  layers.forEach(({ layer }) => layer.remove());
  return () => {
    layers.forEach(({ layer, index }) => project.insertLayer(Math.min(index, project.layers.length), layer));
    items.forEach(({ item, parent, index }) => parent?.insertChild(Math.min(index, parent.children.length), item));
  };
}

/** Takes transient helpers (handles, previews, highlight paths) out of non-Background layers during
 * export, and returns what puts them back where they were. */
function detachHelpers(): () => void {
  const project = paperScope?.project;
  if (!project) return () => {};
  const helperLayers = project.layers
    .filter((l) => l.name !== "Background" && !isLayoutCopy(l) && !!l.data?.isHelper)
    .map((layer) => ({ layer, index: layer.index }));
  const helperLayerSet = new Set(helperLayers.map((h) => h.layer));
  const items: { item: paper.Item; parent: paper.Item; index: number }[] = [];
  for (const layer of project.layers) {
    if (layer.name === "Background" || isLayoutCopy(layer) || helperLayerSet.has(layer)) continue;
    const found = layer.getItems({
      match: (i: paper.Item) => i !== layer && !!i.data?.isHelper && !isLayoutCopy(i),
    });
    if (found.length === 0) continue;
    const topHelpers = getTopLevelItems(found);
    topHelpers.sort((a, b) => a.index - b.index);
    for (const item of topHelpers) {
      if (item.parent) {
        items.push({ item, parent: item.parent, index: item.index });
      }
    }
  }
  if (helperLayers.length === 0 && items.length === 0) return () => {};
  items.forEach(({ item }) => item.remove());
  helperLayers.forEach(({ layer }) => layer.remove());
  return () => {
    helperLayers.forEach(({ layer, index }) => project.insertLayer(Math.min(index, project.layers.length), layer));
    items.forEach(({ item, parent, index }) => parent.insertChild(Math.min(index, parent.children.length), item));
  };
}

/** Run first when the project is saved: Lay out records where its copies are (on their pieces). */
let beforeSnapshot: (() => void) | null = null;
export function setBeforeSnapshot(fn: () => void) {
  beforeSnapshot = fn;
}

/** Saves the project into settings.paperJSON, leaving out the background layer, helpers, and Lay out's
 * copies. */
/** Pieces hidden only on screen (in Lay out, the ones not cut from the fabric shown). They aren't hidden in the pattern: shown while it's saved or kept in the history. */
let focusHidden: paper.Layer[] = [];

export function setFocusHidden(layers: paper.Layer[]) {
  focusHidden = layers;
}

export function getFocusHidden(): paper.Layer[] {
  return focusHidden;
}

export function withFocusShown<T>(fn: () => T): T {
  const hidden = focusHidden.filter((l) => l.isInserted() && l.visible === false);
  hidden.forEach((l) => (l.visible = true));
  try {
    return fn();
  } finally {
    hidden.forEach((l) => (l.visible = false));
  }
}

export function snapshotProject() {
  if (!paperScope || !paperScope.project) return;
  const activeLayer = paperScope.project.activeLayer;
  if (activeLayer && activeLayer.name !== 'Background') {
    settings.activeLayerName = activeLayer.name;
  }
  beforeSnapshot?.();
  const bgLayers = paperScope.project.layers.filter(l => l.name === 'Background');
  bgLayers.forEach(l => l.remove());
  const reattachCopies = detachLayoutCopies();
  const reattachHelpers = detachHelpers();
  settings.paperJSON = withPlainLines(() => withFocusShown(() => paperScope!.project.exportJSON({ asString: true })));
  reattachHelpers();
  reattachCopies();
  bgLayers.forEach(l => {
    paperScope!.project.insertLayer(0, l);
  });
}
