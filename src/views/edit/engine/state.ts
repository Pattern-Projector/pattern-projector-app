
export let paperScope: paper.PaperScope | null = null;
export let activeTracePath: paper.Path | null = null;

export function setPaperScope(scope: paper.PaperScope) {
  paperScope = scope;
}

export function setActiveTracePath(path: paper.Path | null) {
  activeTracePath = path;
}

export const EDIT_ANNOTATION_COLOR = '#7e22ce';

export type GrainlineArrowMode = "none" | "start" | "end" | "both";

export type { EditNotch, EditLine } from "@/lib/math/geometry";
import type { EditLine } from "@/lib/math/geometry";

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

export interface EditSettings {
  zoom: number;
  panX: number;
  panY: number;

  paperJSON?: string;
  activeLayerName?: string;
  hiddenLayerNames?: string[];

  activeTool: "select" | "node" | "trace" | "rectangle" | "notch" | "grainline" | "guideline" | "measure" | "text" | "stamp" | "seam_allowance" | "mirror" | "duplicate" | "alter" | "layout";
  duplicateMode?: "duplicate" | "linked_mirror" | "unfold" | "mirror_line";
  selectTool?: "pointer" | "lasso" | "box";
  nodeSelectTool?: "pointer" | "lasso" | "box";
  nodeUnit?: "in" | "cm" | "px" | "pt";
  layoutMultiSelect?: boolean;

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
  isAddingPoint: boolean;
  currentTracePoints: { x: number; y: number }[];
  importedSvgData?: string | null;
  clipboard?: any;
  previewSeamAllowancePathId?: string | null;
  previewSeamAllowanceDistances?: Record<number, number>;
  isSelectingFoldLine?: boolean;
  currentTracePathId?: string;

  traceArrowMode: "none" | "end" | "both";
  traceIsGrainline: boolean;
  guidelines: EditGuideline[];
  selectedGuidelineIndex: number;

  rectangleWidth: string;
  rectangleHeight: string;
  rectangleUnit: "in" | "cm";

  currentStampIcon: string;
  stampSize: number;
  stampRotation: number;
  notchType: number;
  grainlineArrows: GrainlineArrowMode;
  currentText: string;
  textFontSize: number;
  textRotation: number;

  seamAllowanceDistance: string;
  seamAllowanceUnit: "in" | "cm";

  fabricDimensions: {
    width: number;
    length: number;
    unit: "in" | "cm";
    crossGrainAxis?: "width" | "length";
    directional?: boolean;
    gap?: number;
  };

  drawerCollapsedSections?: Record<string, boolean>;
  svgBounds?: { x: number; y: number; width: number; height: number } | null;
  svgBackgroundColor?: string | null;
  hasFittedInitialPattern?: boolean;
}

export const defaultSettings: EditSettings = {
  zoom: 1,
  panX: 0,
  panY: 0,
  hasFittedInitialPattern: false,
  svgBackgroundColor: "#ffffff",
  svgBounds: null,
  hiddenLayerNames: [],
  
  activeTool: "select",
  duplicateMode: "duplicate",
  selectTool: "pointer",
  nodeSelectTool: "pointer",
  nodeUnit: "in",
  layoutMultiSelect: false,

  groups: [],
  activeGroupId: null,
  selectedLineIndex: -1,
  selectedTextIndex: -1,
  selectedStampIndex: -1,
  selectedNotchIndex: -1,
  isAddingPoint: false,
  currentTracePoints: [],

  traceArrowMode: "none",
  traceIsGrainline: false,
  guidelines: [],
  selectedGuidelineIndex: -1,

  rectangleWidth: "4.00",
  rectangleHeight: "4.00",
  rectangleUnit: "in",

  currentStampIcon: "svg-buttonhole",
  stampSize: 20,
  stampRotation: 0,
  notchType: 1,
  grainlineArrows: "none",
  currentText: "Label",
  textFontSize: 24,
  textRotation: 0,

  seamAllowanceDistance: "0.5",
  seamAllowanceUnit: "in",

  fabricDimensions: {
    width: 0,
    length: 0,
    unit: "in",
    crossGrainAxis: "width",
    directional: false,
    gap: 0.25,
  },
  drawerCollapsedSections: {
    pieces: false,
    alterations: true,
    fabric: true,
    history: true,
    download: true,
  },
};

export const settings: EditSettings = JSON.parse(JSON.stringify(defaultSettings));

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

/** Saves the project into settings.paperJSON, leaving out the background layer. */
export function snapshotProject() {
  if (!paperScope || !paperScope.project) return;
  const activeLayer = paperScope.project.activeLayer;
  if (activeLayer && activeLayer.name !== 'Background') {
    settings.activeLayerName = activeLayer.name;
  }
  const bgLayers = paperScope.project.layers.filter(l => l.name === 'Background');
  bgLayers.forEach(l => l.remove());
  settings.paperJSON = paperScope.project.exportJSON({ asString: true });
  bgLayers.forEach(l => {
    paperScope!.project.insertLayer(0, l);
  });
}
