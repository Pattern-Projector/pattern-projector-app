import { state } from "@/state";
import * as Engine from "@/views/import/engine";

/** What the import view keeps while it's on screen: the selection, the zoom and what's being saved. */
export interface ImportViewState {
  highlightedStyleGroupId: string | null;
  selectedStyleGroupId: string | null;
  highlightedElementId: string | null;
  selectedElementId: string | null;
  selectedElementIds: Set<string>;
  deletedElementHistory: string[][];
  elementsMode: "style" | "path";
  mergeConnectedPaths: boolean;
  connectedPathGroups: Map<string, string[]>;
  loadPendingExport: boolean;
  /** Where to open the saved pattern once the pending export finishes. */
  afterSaveTarget: "project" | "edit" | "load" | null;
  mime: string;
  zoomScale: number;
  panX: number;
  panY: number;
  isPanning: boolean;
  overlapDragStart: { x: number; y: number; h: number; v: number; o: number };
  activeTab: "stitch" | "styles" | "paths"; // what the page grid is set up for
}

/** A fresh view state, with the zoom and selection the same file had last time. */
export function createViewState(): ImportViewState {
  const isSameCachedFile = Boolean(Engine.cachedPrepData && Engine.cachedPrepData.fileName === state.currentFileName);
  const transform = (isSameCachedFile && Engine.cachedPrepData?.viewTransform) || { zoom: 1, x: 0, y: 0 };
  const vs: ImportViewState = {
    highlightedStyleGroupId: null,
    selectedStyleGroupId: null,
    highlightedElementId: null,
    selectedElementId: (isSameCachedFile && Engine.cachedPrepData?.selectedElementIds?.[0]) || null,
    selectedElementIds: new Set((isSameCachedFile && Engine.cachedPrepData?.selectedElementIds) || []),
    deletedElementHistory: (isSameCachedFile && Engine.cachedPrepData?.deletedElementHistory) || [],
    elementsMode: "style",
    mergeConnectedPaths: true,
    connectedPathGroups: new Map(),
    loadPendingExport: false,
    afterSaveTarget: null,
    mime: (state.fileData && (state.fileData as any).type) ? (state.fileData as any).type : "",
    zoomScale: transform.zoom || 1,
    panX: transform.x || 0,
    panY: transform.y || 0,
    isPanning: false,
    overlapDragStart: { x: 0, y: 0, h: 0, v: 0, o: 0 },
    activeTab: "stitch",
  };

  if (!vs.mime) {
    const name = state.currentFileName.toLowerCase();
    if (name.endsWith(".svg")) vs.mime = "image/svg+xml";
    else if (name.endsWith(".png")) vs.mime = "image/png";
    else if (name.endsWith(".jpg") || name.endsWith(".jpeg") || name.endsWith(".webp") || name.endsWith(".gif")) vs.mime = "image/jpeg";
    else vs.mime = "application/pdf";
  }

  return vs;
}
