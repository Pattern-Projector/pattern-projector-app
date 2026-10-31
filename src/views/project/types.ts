import type { Matrix3x3 } from "@/views/project/engine";
import type { WebGLPatternRenderer } from "./webgl-renderer";

export interface ProjectViewState {
  renderingFile: string;
  warnedFile: string;
  isPanning: boolean;
  startPan: { x: number, y: number };
  invCal: Matrix3x3;
  resizeObserver: ResizeObserver | null;
  currentUpdateTransform: (() => void) | null;
  lastObservedRect: { w: number, h: number };
  workspaceOffset?: { left: number, top: number };
  resizeDebounceTimer: number | null;
  panRequestRef: number | null;
  drawRequestRef: number | null;
  cachedPages: { el: SVGGElement, x: number, y: number, w: number, h: number }[];
  dragLineIndex: number;
  dragHandleIndex: number;
  dragRectIndex: number;
  dragRectHandleIndex: number;
  dragDraftingLineIndex?: number;
  dragDraftingLineHandleIndex?: number;
  dragDraftingTextIndex?: number;
  isShiftKey: boolean;
  isDrawingNewLine: boolean;
  pendingProjection: boolean;
}

export interface ProjectDOM {
  container: HTMLElement;
  workspace: HTMLElement;
  calWrapper: HTMLElement;
  patternLayer: HTMLElement;
  mirroredLayer: HTMLElement;
  webglRenderer?: WebGLPatternRenderer | null;
  magContent: HTMLElement;
  crosshair: HTMLElement;
  magnifier: HTMLElement;
  viewportRect: HTMLElement;
  guidelinesSvg: SVGElement;
  draftingSvg: SVGElement;
  gridOverlay: HTMLElement;
  movementPad: HTMLElement;
  calibrateGridNode: HTMLElement;
  toolbar: HTMLElement;
  lineSettingsElement: HTMLElement;
  layersToolbarElement?: HTMLElement;
  guidelineToolbarElement: HTMLElement;
  draftingToolbarElement: HTMLElement;
  recolorMatrixEl: SVGFEColorMatrixElement | null;
  erodeMorphologyEl: SVGFEMorphologyElement | null;
  mainArea: HTMLElement;
}

export interface ProjectContext {
  vs: ProjectViewState;
  dom: ProjectDOM;
  refreshView: () => void;
  updateTransform: () => void;
  updateWarningBanner: () => void;
}
