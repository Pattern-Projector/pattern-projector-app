
import type { MeasuredEnd, MeasuredLine } from "./tools/measure-follow";
import type { EditLine } from "@/lib/math/geometry";
import type { CleanUpDraft } from "@/lib/clean-up-draft";
import type { PatternLayer, PieceLayers } from "@/lib/pattern-layers";
import type { MeasurementSizes } from "@/lib/pattern-geometry/sizes";
import { PATH_COLOR } from "./ink";
import { MAIN_FABRIC_ID, newFabric, type Fabric } from "@/lib/cutting";
import { setBeingDrawn } from "../pan-snapshot";
import { assemble, snapshotPattern, unnoted, type PatternSnap } from "./pattern-snapshot";

export let paperScope: paper.PaperScope | null = null;
export let activeTracePath: paper.Path | null = null;

/** The canvas the edit view draws on. paper.js makes new shapes in the active canvas, so it's made active too. */
export function setPaperScope(scope: paper.PaperScope) {
  paperScope = scope;
  scope?.activate();
}

export function setActiveTracePath(path: paper.Path | null) {
  activeTracePath = path;
  setBeingDrawn(path);
}

export const EDIT_ANNOTATION_COLOR = PATH_COLOR;
/** How wide lines drawn in the edit view are, on screen, when the view is fitted: wide enough to see over the pattern. */
export const DRAWN_LINE_WIDTH = 6;
const MAX_DRAWN_LINE_WIDTH = 18;
/** The least a drawn line is wide on screen, zoomed far out, so it can still be seen. */
const MIN_DRAWN_LINE_WIDTH = 1.5;
/** Drawn lines scale with the zoom, as the printed lines do, so a line is the same width while it's drawn and after it's saved and opened again. */
export function drawnLineWidth(zoom: number): number {
  return Math.min(MAX_DRAWN_LINE_WIDTH, Math.max(MIN_DRAWN_LINE_WIDTH, DRAWN_LINE_WIDTH * (zoom || 1)));
}

/** Marks a line as drawn here, so it's widened with the zoom (see `restyleDrawnLines`). */
export function markDrawnLine<T extends paper.Item>(item: T): T {
  item.data = { ...(item.data || {}), drawn: true };
  item.strokeWidth = drawnLineWidth(settings.zoom);
  return item;
}

/** Sets the width of every drawn line for the zoom. Saving uses zoom 1, so a file's lines are the same however far in it was saved. */
export function restyleDrawnLines(zoom: number): void {
  if (!paperScope?.project) return;
  const width = drawnLineWidth(zoom);
  paperScope.project.getItems({ match: (i: paper.Item) => !!i.data?.drawn }).forEach((i) => {
    i.strokeWidth = width;
  });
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
  /** Measured along a line of the pattern: the line's points, from the first end to the second. */
  along?: { x: number; y: number }[];
  /** The line it's along, from how far along it to how far, to follow it (measure-follow.ts). */
  line?: MeasuredLine & { from: number; to: number };
  /** For one straight across: what each end's kept from. */
  ends?: [MeasuredEnd, MeasuredEnd];
}

/** The Lines tool's modes, each a tool of its own underneath: Pen, Points, Notch and Seam. */
export const LINES_MODES = ["trace", "node", "notch", "seam_allowance"] as const;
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
  /** The pieces' names in the order they're listed, once they've been put in one (see piece-order.ts). Null until then. */
  pieceOrder: string[] | null;
  /** The pattern's layers (sizes, views): each path names its layer in data.layer. */
  patternLayers?: PatternLayer[];
  /** The layers each piece shows or hides for itself, by the piece's name. Like which layers are shown, it isn't a step in the history. */
  pieceLayers: PieceLayers;
  /** The size picked for each body measurement, for blending between sizes. Null until one is picked. */
  measurementSizes: MeasurementSizes | null;
  /** The line styles picked as a size each, when a pattern's sizes weren't found (see blend sizes). Null until one is picked. */
  styleSizes: string[] | null;
  /** An unfinished clean-up of the outlines (see clean-up-draft.ts). Null when there's none. */
  cleanUp: CleanUpDraft | null;

  activeTool: "select" | "trace" | "node" | "rectangle" | "notch" | "grainline" | "guideline" | "measure" | "text" | "stamp" | "seam_allowance" | "alter";
  selectTool?: "pointer" | "rect" | "lasso" | "style";
  nodeSelectTool?: "pointer" | "rect" | "lasso";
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
  /** Measure: the length of each line between corners is shown. */
  lineLengths: boolean;
  /** Measure: measurements show whatever tool is on, and a new one is added to them. */
  keepMeasurements: boolean;
  /** Measure: the unit picked for measurements. Null until one is: they're in the fabric's. */
  measureUnit: "in" | "cm" | null;
  /** The pattern's curves drawn in tiny pieces have been fitted again (on its first opening): not done again. */
  curvesRefitted: boolean;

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
  /** The fabric being laid out: its settings are in the top bar, and Fit on fabric fits its copies. */
  activeFabricId: string;
  /** Whether the fabrics are shown beside the pattern (unset: shown). */
  showFabrics?: boolean;

  drawerActiveTab?: "pieces" | "fabrics" | "layers";
  svgBounds?: { x: number; y: number; width: number; height: number } | null;
  svgBackgroundColor?: string | null;
  hasFittedInitialPattern?: boolean;
}

/** A unit fabric is measured in. */
export type FabricUnit = "in" | "yd" | "cm" | "m";

/** How big a stamp is when it's first placed, in pattern units (96 per inch). */
export const DEFAULT_STAMP_SIZE = 40;

export const defaultSettings: EditSettings = {
  zoom: 1,
  panX: 0,
  panY: 0,
  hasFittedInitialPattern: false,
  svgBackgroundColor: "#ffffff",
  svgBounds: null,
  hiddenPieceNames: [],
  pieceOrder: null,
  patternLayers: [],
  pieceLayers: {},
  measurementSizes: null,
  styleSizes: null,
  cleanUp: null,
  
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
  lineLengths: false,
  keepMeasurements: false,
  measureUnit: null,
  curvesRefitted: false,

  rectangleWidth: "4.00",
  rectangleHeight: "4.00",
  rectangleUnit: "in",

  currentStampIcon: "svg-buttonhole",
  stampSize: DEFAULT_STAMP_SIZE,
  stampRotation: 0,
  notchType: 1,
  grainlineArrows: "none",
  currentText: "Label",
  textSize: 72,

  seamAllowanceDistance: "0.5",
  seamAllowanceUnit: "in",

  fabrics: [newFabric("main")],
  activeFabricId: MAIN_FABRIC_ID,
  drawerActiveTab: "pieces",
};

export const settings: EditSettings = JSON.parse(JSON.stringify(defaultSettings));

/** The fabric being laid out (Main when the saved one is gone). */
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

/** A copy of a piece on a fabric (see layout-copies.ts), or what's in one. */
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

/**
 * The group the copies on the fabrics are in (see layout-copies.ts): in the Background layer, so
 * they're never part of the pattern (not saved, not in the history, not downloaded) and the
 * drawing tools pass them by. Made when `create` is set and it isn't there.
 */
export function layoutCopiesGroup(create = false): paper.Group | null {
  const project = paperScope?.project;
  if (!project) return null;
  let bg = project.layers.find((l) => l.name === "Background");
  if (!bg) {
    if (!create) return null;
    const active = project.activeLayer;
    bg = new paperScope!.Layer({ name: "Background", locked: true });
    project.insertLayer(0, bg);
    if (active && active !== bg) active.activate();
  }
  let group = bg.children.find((c) => c.data?.isLayoutCopies) as paper.Group | undefined;
  if (!group && create) {
    group = new paperScope!.Group({ insert: false });
    group.data = { isLayoutCopies: true };
    bg.addChild(group);
  }
  return group ?? null;
}

/** The copies on the fabrics, every fabric's. */
export function layoutCopies(): paper.Group[] {
  return (layoutCopiesGroup()?.children.filter(isLayoutCopy) ?? []) as paper.Group[];
}

/** The copies picked on the fabrics, as which fabric, piece and copy each is (the copies are made afresh often). */
let selectedCopyKeys: string[] = [];
const copyKey = (copy: paper.Item) => `${copy.data.layoutFabric}\n${copy.data.layoutCopyOf}\n${copy.data.layoutCopyIndex}`;

/** Picks one copy and no others, or none. */
export function setSelectedCopy(copy: paper.Item | null) {
  selectedCopyKeys = copy ? [copyKey(copy)] : [];
}

/** Adds a copy to the ones picked, or takes it out if it's one of them. */
export function toggleSelectedCopy(copy: paper.Item) {
  const key = copyKey(copy);
  selectedCopyKeys = selectedCopyKeys.includes(key) ? selectedCopyKeys.filter((k) => k !== key) : [...selectedCopyKeys, key];
}

/** The copies picked on the fabrics that are still there. */
export function getSelectedCopies(): paper.Group[] {
  if (selectedCopyKeys.length === 0) return [];
  return layoutCopies().filter((c) => selectedCopyKeys.includes(copyKey(c)));
}

/** The fabric picked on the canvas (its page or its tab): its settings are in the top bar. */
let selectedFabricId: string | null = null;

export function setSelectedFabric(id: string | null) {
  selectedFabricId = id;
  if (id && settings.fabrics.some((f) => f.id === id)) settings.activeFabricId = id;
}

export function getSelectedFabric(): Fabric | null {
  return (selectedFabricId && settings.fabrics.find((f) => f.id === selectedFabricId)) || null;
}

/** Takes the copies on the fabrics out while saving, and returns what puts them back. */
export function detachLayoutCopies(): () => void {
  const group = layoutCopiesGroup();
  const parent = group?.parent;
  if (!group || !parent) return () => {};
  group.remove();
  return () => parent.addChild(group);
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
    if (found.length > 0) {
      const topHelpers = getTopLevelItems(found);
      topHelpers.sort((a, b) => a.index - b.index);
      for (const item of topHelpers) {
        if (item.parent) {
          items.push({ item, parent: item.parent, index: item.index });
        }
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

/** Run first when the project is saved: where the copies on the fabrics and the measurements are is recorded. */
let beforeSnapshot: (() => void) | null = null;
export function setBeforeSnapshot(fn: () => void) {
  beforeSnapshot = fn;
}

/** Whether a piece is being altered: the copy being altered stays the piece picked, whatever paper.js has as the active layer. */
let isAltering: () => boolean = () => false;
export function setIsAltering(fn: () => boolean) {
  isAltering = fn;
}

/** The pattern as snapshotProject last kept it, in parts, and as the string settings.paperJSON has. */
let lastSnap: { snap: PatternSnap; json: string } | null = null;

/** The parts `json` (settings.paperJSON) was made of, when it's the pattern as last kept. */
export function patternSnapOf(json: string | undefined): PatternSnap | undefined {
  return json !== undefined && lastSnap && lastSnap.json === json ? lastSnap.snap : undefined;
}

/** Keeps a pattern put back in parts (by Undo) as settings.paperJSON. */
export function notePatternSnap(snap: PatternSnap) {
  const json = assemble(snap);
  lastSnap = { snap, json };
  settings.paperJSON = json;
}

/** In tests and while the app's worked on, each snapshot is checked against writing the pattern out whole. */
const checkSnapshots = import.meta.env.MODE === "test" || import.meta.env.DEV;

/** Where two strings first differ, and a little of each there. */
export function whereDiffers(a: string, b: string): string {
  let i = 0;
  while (i < a.length && i < b.length && a[i] === b[i]) i++;
  return `at ${i}: …${a.slice(Math.max(0, i - 100), i + 100)}… and …${b.slice(Math.max(0, i - 100), i + 100)}…`;
}

/** Saves the project into settings.paperJSON, leaving out the background layer (and the copies
 * on the fabrics in it) and helpers. Only what changed since is written out again (pattern-snapshot.ts). */
export function snapshotProject() {
  if (!paperScope || !paperScope.project) return;
  const activeLayer = paperScope.project.activeLayer;
  if (activeLayer && activeLayer.name !== 'Background' && !isAltering()) {
    settings.activeLayerName = activeLayer.name;
  }
  beforeSnapshot?.();
  const snap = snapshotPattern(paperScope.project);
  if (!snap) {
    lastSnap = null;
    settings.paperJSON = exportPatternJSON();
    return;
  }
  const json = assemble(snap);
  if (checkSnapshots) {
    const whole = exportPatternJSON();
    if (whole !== json) {
      const message = `The pattern kept in parts isn't the pattern written out whole, ${whereDiffers(whole, json)}`;
      if (import.meta.env.MODE === "test") throw new Error(message);
      console.error(message);
      lastSnap = null;
      settings.paperJSON = whole;
      return;
    }
  }
  lastSnap = { snap, json };
  settings.paperJSON = json;
}

/**
 * The project as JSON without the background layer and helpers, written out whole. Numbers are
 * rounded to `precision` places; 16 or more keeps them exactly as they are (what finding pieces
 * sees can change with the last places).
 */
export function exportPatternJSON(precision?: number): string {
  const project = paperScope!.project;
  let json = "";
  // Without the background and helpers, which go back where they were: nothing to draw again,
  // and nothing changed in the pattern.
  unnoted(project, () => {
    const bgLayers = project.layers.filter(l => l.name === 'Background');
    bgLayers.forEach(l => l.remove());
    const reattachHelpers = detachHelpers();
    json = project.exportJSON({ asString: true, precision }) as string;
    reattachHelpers();
    bgLayers.forEach(l => {
      project.insertLayer(0, l);
    });
  });
  return json;
}
