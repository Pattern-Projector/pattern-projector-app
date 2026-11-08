import paper from "paper";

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

export interface EditNotch {
  t: number;
  type: 1 | 2 | 3;
}

export interface EditLine {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  cx1?: number;
  cy1?: number;
  cx2?: number;
  cy2?: number;
  notches?: EditNotch[];
  isGrainline?: boolean;
  grainlineArrows?: "start" | "end" | "both";
  grainlineLabel?: string;
  pathId?: string;
  isSeamAllowance?: boolean;
  points?: { x: number; y: number }[];
}

export interface EditText {
  x: number;
  y: number;
  text: string;
  fontSize: number;
  rotation: number;
}

export interface EditStamp {
  x: number;
  y: number;
  icon: string;
  size: number;
  rotation: number;
  svgData?: string;
}

export interface EditFoldLine {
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
