/**
 * Interactive "Find pieces" wizard, canvas preview overlay, and non-intrusive discovery card for
 * splitting a vector pattern into pieces in the edit view.
 */
import { waitForCleanUp } from "@/views/edit/clean-up-wait";
import { el } from "@/lib/dom";
import { t, tCount } from "@/lib/i18n";
import { state } from "@/state";
import { bboxContainsPoint, pointInPolygon, polygonCentroid, type BBox } from "@/lib/pattern-geometry/polygon";
import * as Engine from "./engine";
import { anchoredPopover } from "@/components/anchored-popover";
import { renderButton } from "@/components/button";
import type { DrawerActions } from "./drawer";
import { hintCutLines } from "./alterations/cut-lines";
import { icon, type IconName } from "@/lib/icons";
import { withShortcut } from "@/lib/shortcuts";
import { renderJoinToolbar, renderPickingToolbar } from "./join-toolbar";

/** Colours for pieces on the canvas. */
const PIECE_PALETTE = [
  "#2563eb",
  "#059669",
  "#d97706",
  "#7c3aed",
  "#db2777",
  "#0891b2",
  "#ea580c",
  "#4f46e5",
];

type PlanPiece = Engine.PieceDetectionPlan["pieces"][number];

interface FindPiecesState {
  active: boolean;
  plan: Engine.PieceDetectionPlan | null;
  /** The next tap on text names the pieces from its style. */
  pickingName: boolean;
  /** The text style chosen to name the pieces from (null to number them). Undefined for the app's guess. */
  chosenNameStyle: string | null | undefined;
  /** Pieces given a name of their own, by where they are, as pieces are numbered again in each search. */
  fixedNames: { box: BBox; name: string }[];
  highlightedPieceId: string | null;
  ignoreNestedPieces: boolean;
  /** A stitching line drawn inside a cut line is the piece's seam allowance, not another piece. */
  seamAllowanceLines: boolean;
  /** While joining pieces: the ones tapped so far, in order. Null otherwise. */
  joining: string[] | null;
}

/**
 * More pieces than this and the card doesn't offer to split the pattern: lines that cross
 * everything (a grid, say) make a great many small shapes that aren't pieces.
 */
const MAX_OFFERED_PIECES = 60;
/** More than this and the wizard doesn't show them all: too many to look through, or to draw. */
const MAX_WIZARD_PIECES = 400;

/** The wizard's drawer and canvas, to show what a search finds when it's done. */
let wizardActions: Pick<DrawerActions, "refresh" | "refreshCanvas"> | undefined;
/** The wizard is waiting for a search; and what the last one found, when it was too many. */
let searching = false;
let tooManyPieces = 0;

export const findPiecesState: FindPiecesState = {
  active: false,
  plan: null,
  pickingName: false,
  chosenNameStyle: undefined,
  fixedNames: [],
  highlightedPieceId: null,
  ignoreNestedPieces: true,
  seamAllowanceLines: true,
  joining: null,
};

/** Cached background piece count per pattern file name (`0` when checked and < 2 pieces). */
const discoveryCountCache = new Map<string, number>();
const discoveryInFlight = new Set<string>();

function getPatternKey(patternId?: string): string {
  return patternId || state.currentFileName || (state.fileData as File | null)?.name || "default";
}

/** The cards closed for a pattern: offering to split it, and the hint to trace an image. */
type PatternCard = "find-pieces" | "raster-hint";

const dismissedByPattern = new Map<string, Set<PatternCard>>();

export function hydrateDismissedCards(patternId: string, dismissed?: string[]): void {
  if (!Array.isArray(dismissed)) return;
  dismissedByPattern.set(patternId, new Set(dismissed as PatternCard[]));
}

function isCardDismissed(card: PatternCard, patternId?: string): boolean {
  const key = getPatternKey(patternId);
  return dismissedByPattern.get(key)?.has(card) ?? false;
}

function dismissCard(card: PatternCard, patternId?: string): void {
  const key = getPatternKey(patternId);
  let set = dismissedByPattern.get(key);
  if (!set) {
    set = new Set<PatternCard>();
    dismissedByPattern.set(key, set);
  }
  set.add(card);
  if (state.currentProjectId) {
    const dismissed = Array.from(set);
    void import("@/lib/storage").then(({ updateProjectView }) =>
      updateProjectView(state.currentProjectId!, { dismissed }),
    );
  }
}

export function isFindPiecesDiscoveryDismissed(patternId?: string): boolean {
  return isCardDismissed("find-pieces", patternId);
}

export function dismissFindPiecesDiscovery(patternId?: string): void {
  dismissCard("find-pieces", patternId);
}

function getCachedDiscoveryPieceCount(patternId?: string): number | undefined {
  return discoveryCountCache.get(getPatternKey(patternId));
}

export function resetDiscoveryCache(patternId?: string): void {
  if (patternId) {
    discoveryCountCache.delete(getPatternKey(patternId));
  } else {
    discoveryCountCache.clear();
    dismissedByPattern.clear();
  }
}

/**
 * Computes the likely number of pieces in the background when a single-layer pattern is opened,
 * calling `onDetected` if 2 or more pieces are found so the drawer can show the prompt card.
 */
function patternPieceLayers(): paper.Layer[] {
  return Engine.getPatternLayers().filter((l) => !l.data?.isMarkings && l.name !== "Markings");
}

/** Every piece is hidden: Split only looks at pieces that are shown, so it has nothing to split. */
function allPiecesHidden(): boolean {
  const layers = patternPieceLayers();
  return layers.length > 0 && layers.every((l) => l.visible === false || !!Engine.settings.hiddenPieceNames?.includes(l.name));
}

function scheduleFindPiecesDiscovery(onDetected: () => void, patternId?: string): void {
  const key = getPatternKey(patternId);
  if (findPiecesState.active || isFindPiecesDiscoveryDismissed(key)) return;
  if (patternPieceLayers().length !== 1) return;
  if (discoveryCountCache.has(key) || discoveryInFlight.has(key)) return;

  discoveryInFlight.add(key);
  const run = () => {
    if (!Engine.paperScope?.project || patternPieceLayers().length !== 1) {
      discoveryInFlight.delete(key);
      return;
    }
    if (!Engine.hasVectorLineWork()) {
      discoveryInFlight.delete(key);
      discoveryCountCache.set(key, 0);
      return;
    }
    // Found in a worker; only the count is needed, and not even that past the most offered.
    Engine.findPiecesInBackground(
      { ignoreNestedPieces: findPiecesState.ignoreNestedPieces, seamAllowanceLines: findPiecesState.seamAllowanceLines },
      (result) => {
        discoveryInFlight.delete(key);
        const count = result?.count ?? 0;
        discoveryCountCache.set(key, count);
        if (count >= 2 && count <= MAX_OFFERED_PIECES) onDetected();
      },
      MAX_OFFERED_PIECES,
    );
  };

  if (typeof window !== "undefined" && "requestIdleCallback" in window) {
    (window as any).requestIdleCallback(run, { timeout: 600 });
  } else {
    setTimeout(run, 60);
  }
}

function clearFindPiecesOverlay(): void {
  if (!Engine.paperScope?.project) return;
  const helpers = Engine.paperScope.project.getItems({
    match: (i: paper.Item) => !!i.data?.isFindPiecesHelper,
  });
  helpers.forEach((h) => h.remove());
}

function renderFindPiecesOverlay(): void {
  clearFindPiecesOverlay();
  const scope = Engine.paperScope;
  const plan = findPiecesState.plan;
  if (!findPiecesState.active || !plan || !scope?.project) return;

  const hostLayer = Engine.getActiveLayer() || scope.project.activeLayer;
  if (!hostLayer) return;

  const group = new scope.Group();
  const markHelper = <T extends paper.Item>(item: T): T => {
    item.data = { ...item.data, isHelper: true, isFindPiecesHelper: true };
    return item;
  };
  markHelper(group);
  const zoom = Math.max(0.05, Engine.settings.zoom || 1);
  const isPicking = findPiecesState.pickingName;

  plan.pieces.forEach((piece, idx) => {
    const colorHex = PIECE_PALETTE[idx % PIECE_PALETTE.length];
    const isHighlighted = findPiecesState.highlightedPieceId === piece.id;

    // Outer boundary fill + stroke (dimmed and dashed when disabled so it can be tapped back on)
    const boundaryPath = markHelper(
      new scope.Path({
        segments: piece.boundary.points.map((p) => [p.x, p.y]),
        closed: true,
      }),
    );
    if (!isPicking) {
      const fill = new scope.Color(piece.enabled ? colorHex : "#6b7280");
      fill.alpha = !piece.enabled ? 0.03 : isHighlighted ? 0.22 : 0.1;
      boundaryPath.fillColor = fill;
    }
    const strokeCol = new scope.Color(piece.enabled ? colorHex : "#6b7280");
    if (!piece.enabled) {
      strokeCol.alpha = 0.4;
      boundaryPath.dashArray = [6, 5];
    } else if (isPicking) {
      strokeCol.alpha = 0.55;
    }
    boundaryPath.strokeColor = strokeCol;
    boundaryPath.strokeWidth = !piece.enabled ? 1.5 : isHighlighted ? 3 : 2;
    // Picked to be joined: all in one colour, so they read as one piece.
    if (findPiecesState.joining?.includes(piece.id)) {
      boundaryPath.strokeColor = new scope.Color(Engine.EDIT_ANNOTATION_COLOR);
      boundaryPath.strokeWidth = 4;
      boundaryPath.dashArray = [];
      const fill = new scope.Color(Engine.EDIT_ANNOTATION_COLOR);
      fill.alpha = 0.18;
      boundaryPath.fillColor = fill;
    }
    boundaryPath.strokeScaling = false;
    group.addChild(boundaryPath);

    if (!piece.enabled) {
      if (!isPicking) {
        const c = polygonCentroid(piece.boundary.points);
        const labelCol = new scope.Color("#6b7280");
        labelCol.alpha = 0.55;
        const label = markHelper(
          new scope.PointText({
            point: new scope.Point(c.x, c.y),
            content: piece.name,
            fillColor: labelCol,
            fontSize: Math.max(11, Math.min(28, 14 / zoom)),
            fontFamily: "sans-serif",
            fontWeight: "bold",
            justification: "center",
          }),
        );
        group.addChild(label);
      }
      return;
    }

    // Additional size outlines in dashed style
    for (let k = 1; k < piece.outlines.length; k++) {
      const inner = markHelper(
        new scope.Path({
          segments: piece.outlines[k].points.map((p) => [p.x, p.y]),
          closed: true,
        }),
      );
      inner.strokeColor = strokeCol;
      inner.strokeWidth = 1.25;
      inner.dashArray = [5, 4];
      inner.strokeScaling = false;
      group.addChild(inner);
    }

    // Highlight bridged gaps in red
    for (const loop of piece.outlines) {
      for (const gap of loop.bridgedGaps) {
        const gapLine = markHelper(
          new scope.Path.Line(
            new scope.Point(gap.a.x, gap.a.y),
            new scope.Point(gap.b.x, gap.b.y),
          ),
        );
        gapLine.strokeColor = new scope.Color("#ef4444");
        gapLine.strokeWidth = 3;
        gapLine.strokeScaling = false;
        group.addChild(gapLine);

        for (const endPt of [gap.a, gap.b]) {
          const dot = markHelper(
            new scope.Path.Circle(new scope.Point(endPt.x, endPt.y), 4 / zoom),
          );
          dot.fillColor = new scope.Color("#ef4444");
          group.addChild(dot);
        }
      }
    }

    // Detected grainline overlay
    if (piece.grainline && !isPicking) {
      const gl = piece.grainline;
      const sPt = new scope.Point(gl.start.x, gl.start.y);
      const ePt = new scope.Point(gl.end.x, gl.end.y);
      const glLine = markHelper(new scope.Path.Line(sPt, ePt));
      glLine.strokeColor = new scope.Color(Engine.EDIT_ANNOTATION_COLOR);
      glLine.strokeWidth = 2;
      glLine.strokeScaling = false;
      group.addChild(glLine);

      const dir = ePt.subtract(sPt).normalize();
      const arrowLen = 12 / zoom;
      const drawArrow = (pos: paper.Point, vec: paper.Point) => {
        const left = vec.rotate(155).multiply(arrowLen);
        const right = vec.rotate(205).multiply(arrowLen);
        const head = markHelper(new scope.Path([pos.add(left), pos, pos.add(right)]));
        head.strokeColor = new scope.Color(Engine.EDIT_ANNOTATION_COLOR);
        head.strokeWidth = 2;
        head.strokeScaling = false;
        group.addChild(head);
      };
      if (gl.arrows === "end" || gl.arrows === "both") drawArrow(ePt, dir);
      if (gl.arrows === "start" || gl.arrows === "both") drawArrow(sPt, dir.multiply(-1));
    }

    // Piece name badge at centroid (hidden while picking on canvas so pattern text underneath is clear)
    if (!isPicking) {
      const c = polygonCentroid(piece.boundary.points);
      const label = markHelper(
        new scope.PointText({
          point: new scope.Point(c.x, c.y),
          content: piece.name,
          fillColor: new scope.Color(colorHex),
          fontSize: Math.max(11, Math.min(28, 14 / zoom)),
          fontFamily: "sans-serif",
          fontWeight: "bold",
          justification: "center",
        }),
      );
      // It looks like a button, as a tap on it changes the name.
      const chip = markHelper(new scope.Path.Rectangle(label.bounds.expand(new scope.Size(14 / zoom, 8 / zoom)), new scope.Size(6 / zoom, 6 / zoom)));
      chip.fillColor = new scope.Color("#ffffff");
      chip.strokeColor = new scope.Color(colorHex);
      chip.strokeWidth = 1.5;
      chip.strokeScaling = false;
      chip.data.labelOf = piece.id;
      group.addChildren([chip, label]);
    }
  });

  hostLayer.addChild(group);
}

/**
 * Works out the pieces again with `options`, in a worker so the page doesn't freeze, then shows
 * them. The plan showing stays until the new one's found.
 */
function searchForPieces(options: Engine.PieceDetectionOptions): void {
  searching = true;
  Engine.findPiecesInBackground(
    { seamAllowanceLines: findPiecesState.seamAllowanceLines, nameStyleKey: findPiecesState.chosenNameStyle, ...options },
    (result) => {
      searching = false;
      if (!findPiecesState.active) return;
      tooManyPieces = result && !result.plan ? result.count : 0;
      findPiecesState.plan = result?.plan ?? (tooManyPieces ? null : findPiecesState.plan);
      if (findPiecesState.plan) nameAgain(findPiecesState.plan);
      renderFindPiecesOverlay();
      wizardActions?.refresh();
      wizardActions?.refreshCanvas();
      refillCutLines?.();
      refillNames?.();
    },
    MAX_WIZARD_PIECES,
  );
  wizardActions?.refresh();
}

/** Whether two boxes are round the same piece, give or take a little (another of its sizes, say). */
function isSameBox(a: BBox, b: BBox): boolean {
  const near = Math.hypot(a.maxX - a.minX, a.maxY - a.minY) * 0.05;
  return (["minX", "minY", "maxX", "maxY"] as const).every((side) => Math.abs(a[side] - b[side]) <= near);
}

const fixedNameOf = (piece: PlanPiece) => findPiecesState.fixedNames.find((f) => isSameBox(f.box, piece.boundary.bbox))?.name;

/** Names the pieces the way that's chosen, keeping the names given to single pieces. */
function nameAgain(plan: Engine.PieceDetectionPlan): void {
  Engine.namePieces(plan, plan.selectedNameStyleKey, fixedNameOf);
}

/** Gives one piece a name of its own, or with null the one it would have had. */
function fixName(plan: Engine.PieceDetectionPlan, piece: PlanPiece, name: string | null): void {
  const box = piece.boundary.bbox;
  findPiecesState.fixedNames = findPiecesState.fixedNames.filter((f) => !isSameBox(f.box, box));
  if (name) findPiecesState.fixedNames.push({ box, name });
  nameAgain(plan);
  renderFindPiecesOverlay();
  wizardActions?.refreshCanvas();
}

/** The current choices, to work the pieces out again with some of them changed. */
function choicesOf(plan: Engine.PieceDetectionPlan): Engine.PieceDetectionOptions {
  return {
    cutStyleKeys: plan.selectedCutStyleKeys,
    ignoreNestedPieces: plan.ignoreNestedPieces,
    seamAllowanceLines: plan.seamAllowanceLines,
    grainlineChoices: plan.grainlineChoices,
  };
}

export function openFindPiecesWizard(actions?: Pick<DrawerActions, "refresh" | "refreshCanvas">): void {
  if (waitForCleanUp()) return;
  Engine.paperScope?.project?.deselectAll();
  Engine.clearLayoutSelectionBoxes();
  Engine.clearPathHandles();
  wizardActions = actions;
  findPiecesState.active = true;
  findPiecesState.pickingName = false;
  findPiecesState.chosenNameStyle = undefined;
  findPiecesState.fixedNames = [];
  findPiecesState.highlightedPieceId = null;
  findPiecesState.joining = null;
  findPiecesState.plan = null;
  tooManyPieces = 0;
  searchForPieces({ ignoreNestedPieces: findPiecesState.ignoreNestedPieces });
  actions?.refreshCanvas();
}

export function closeFindPiecesWizard(actions?: Pick<DrawerActions, "refresh" | "refreshCanvas">): void {
  closeMenus();
  Engine.cancelPieceSearch();
  searching = false;
  tooManyPieces = 0;
  wizardActions = undefined;
  findPiecesState.active = false;
  findPiecesState.plan = null;
  findPiecesState.pickingName = false;
  findPiecesState.highlightedPieceId = null;
  findPiecesState.joining = null;
  clearFindPiecesOverlay();
  actions?.refresh();
  actions?.refreshCanvas();
}

export function applyFindPiecesWizard(actions?: Pick<DrawerActions, "refresh" | "refreshCanvas">): void {
  const plan = findPiecesState.plan;
  if (!plan || searching) return;
  closeMenus();
  clearFindPiecesOverlay();
  wizardActions = undefined;
  const created = Engine.applyPieceDetectionPlan(plan);
  findPiecesState.active = false;
  findPiecesState.plan = null;
  findPiecesState.pickingName = false;
  findPiecesState.highlightedPieceId = null;
  if (created.length > 0) {
    // Counted again if the split is undone, so the card can offer it again.
    discoveryCountCache.delete(getPatternKey());
    Engine.saveSettings();
  }
  actions?.refresh();
  actions?.refreshCanvas();
  if (actions) void hintCutLines(created, actions);
}

export function isFindPiecesWizardActive(): boolean {
  return findPiecesState.active;
}

/** Starts picking pieces to join, or stops without joining them. */
function setJoining(on: boolean): void {
  findPiecesState.joining = on ? [] : null;
  renderFindPiecesOverlay();
  wizardActions?.refresh();
  wizardActions?.refreshCanvas();
}

/** Starts waiting for a tap on a piece's name, or stops without changing the names. */
function setPickingName(on: boolean): void {
  findPiecesState.pickingName = on;
  renderFindPiecesOverlay();
  wizardActions?.refresh();
  wizardActions?.refreshCanvas();
}

/** Names the pieces from a text style, or numbers them when it's null. */
function chooseNames(plan: Engine.PieceDetectionPlan, styleKey: string | null): void {
  findPiecesState.chosenNameStyle = styleKey;
  Engine.namePieces(plan, styleKey, fixedNameOf);
  renderFindPiecesOverlay();
  wizardActions?.refreshCanvas();
  refillNames?.();
}

/** Stops picking pieces to join, or a piece's name (Escape), if that's what's happening. */
export function stopPicking(): boolean {
  if (findPiecesState.pickingName) {
    setPickingName(false);
    return true;
  }
  if (!findPiecesState.joining) return false;
  setJoining(false);
  return true;
}

/** Makes the pieces picked one piece. */
function joinPickedPieces(): void {
  const plan = findPiecesState.plan;
  const ids = findPiecesState.joining;
  if (plan && ids && ids.length >= 2) {
    const first = plan.pieces.find((p) => p.id === ids[0]);
    const name = first && fixedNameOf(first);
    const joined = Engine.joinPiecesInPlan(plan, ids);
    findPiecesState.plan = joined;
    // Joined, the piece keeps the name the first one was given.
    const piece = first && joined.pieces.find((p) => p.outlines.includes(first.boundary));
    if (piece && name) findPiecesState.fixedNames.push({ box: piece.boundary.bbox, name });
    nameAgain(joined);
  }
  setJoining(false);
}

/** The smallest piece with an outline around the point. */
function pieceAt(plan: Engine.PieceDetectionPlan, pt: { x: number; y: number }): PlanPiece | undefined {
  return [...plan.pieces]
    .sort((a, b) => a.boundary.area - b.boundary.area)
    .find((p) => p.outlines.some((o) => bboxContainsPoint(o.bbox, pt, 1) && pointInPolygon(pt, o.points)));
}

/** Leaves a piece out of the split, or puts it back. */
function toggleIncluded(piece: PlanPiece): void {
  piece.enabled = !piece.enabled;
  renderFindPiecesOverlay();
  wizardActions?.refresh();
  wizardActions?.refreshCanvas();
}

/** The piece whose name label is at the point, and the label. */
function labelAt(plan: Engine.PieceDetectionPlan, pt: paper.Point, zoom: number): { piece: PlanPiece; label: paper.Item } | null {
  const slack = 6 / Math.max(0.05, zoom);
  const labels = Engine.paperScope!.project.getItems({ match: (i: paper.Item) => !!i.data?.labelOf && i.bounds.expand(slack * 2).contains(pt) });
  // Where labels overlap, the last one drawn is on top.
  const label = labels[labels.length - 1];
  const piece = label && plan.pieces.find((p) => p.id === label.data.labelOf);
  return piece ? { piece, label } : null;
}

function canApplyFindPiecesWizard(): boolean {
  return Boolean(!searching && findPiecesState.plan && findPiecesState.plan.pieces.some((p) => p.enabled));
}

/** Opens the Split wizard directly if the pattern meets the split card's conditions. */
export function autoOpenFindPiecesWizardIfEligible(
  actions: Pick<DrawerActions, "refresh" | "refreshCanvas">,
  isStillActive: () => boolean,
): void {
  if (findPiecesState.active || isFindPiecesDiscoveryDismissed() || Engine.settings.cleanUp) return;
  if (patternPieceLayers().length !== 1 || !Engine.hasVectorLineWork()) return;
  const cached = getCachedDiscoveryPieceCount();
  if (cached !== undefined) {
    if (cached >= 2 && cached <= MAX_OFFERED_PIECES) {
      openFindPiecesWizard(actions);
      actions.refresh();
    }
    return;
  }
  scheduleFindPiecesDiscovery(() => {
    if (!isStillActive() || findPiecesState.active || isFindPiecesDiscoveryDismissed() || Engine.settings.cleanUp) return;
    openFindPiecesWizard(actions);
    actions.refresh();
  });
}


/**
 * Handles a canvas tap when the Find Pieces wizard is open: tapping a line toggles its stroke style
 * in `selectedCutStyleKeys` (like Styles in Import), and tapping a text item toggles its style as
 * `selectedNameStyleKey`. While picking a name, only text can be tapped. Returns true if an item was picked and handled.
 */
export function handleFindPiecesCanvasPick(pt: paper.Point, zoom: number): boolean {
  const scope = Engine.paperScope;
  const plan = findPiecesState.plan;
  if (!findPiecesState.active || !plan || !scope?.project) {
    return false;
  }
  // A tap while the pieces are being worked out would be on what's about to change.
  if (searching) return true;

  // Picking pieces to join: a tap inside one picks it, or lets it go.
  const joining = findPiecesState.joining;
  if (joining) {
    const piece = pieceAt(plan, { x: pt.x, y: pt.y });
    if (piece) {
      findPiecesState.joining = joining.includes(piece.id) ? joining.filter((id) => id !== piece.id) : [...joining, piece.id];
      renderFindPiecesOverlay();
      wizardActions?.refresh();
    }
    return true;
  }

  const tol = 22 / Math.max(0.05, zoom);

  // Picking a name: lines can't be tapped, and a tap that misses the text waits for another.
  if (findPiecesState.pickingName) {
    const text = Engine.findPatternTextAtPoint(pt, tol);
    if (!text) return true;
    chooseNames(plan, Engine.getTextStyleKeyAndSummary(text).key);
    setPickingName(false);
    return true;
  }

  const tapped = labelAt(plan, pt, zoom);
  if (tapped) {
    openPieceName(plan, tapped.piece, tapped.label);
    return true;
  }

  const applyCutStrokeToggle = (hitItem: paper.Item): boolean => {
    const st = Engine.getStrokeStyleKeyAndSummary(hitItem);
    const current = new Set(plan.selectedCutStyleKeys);
    if (current.has(st.key)) {
      current.delete(st.key);
    } else {
      current.add(st.key);
    }
    searchForPieces({ ...choicesOf(plan), cutStyleKeys: [...current] });
    return true;
  };

  // Default direct-click mode while wizard is open: tap any line to select/deselect its cut style,
  // or tap pattern text to select/deselect the piece name text style.
  const hitStroke = Engine.findPatternStrokeAtPoint(pt, tol);
  if (hitStroke) {
    return applyCutStrokeToggle(hitStroke);
  }

  const hitText = Engine.findPatternTextAtPoint(pt, tol);
  if (hitText) {
    const { key } = Engine.getTextStyleKeyAndSummary(hitText);
    chooseNames(plan, plan.selectedNameStyleKey === key ? null : key);
    return true;
  }

  // Otherwise, tapping inside a detected piece toggles whether that piece is included.
  const piece = pieceAt(plan, { x: pt.x, y: pt.y });
  if (!piece) return false;
  toggleIncluded(piece);
  return true;
}

/**
 * Renders the dismissible discovery card (or raster-only pen hint) at the top of the Pieces
 * drawer section when the pattern hasn't been split yet.
 */
export function renderFindPiecesDiscoveryBanner(
  actions: DrawerActions,
  onSelectPenTool?: () => void,
): HTMLElement | null {
  if (findPiecesState.active) return null;
  const layers = patternPieceLayers();
  if (layers.length !== 1) return null;

  const hasVectors = Engine.hasVectorLineWork();
  if (!hasVectors) {
    // Check if there is an embedded raster image
    const hasRaster =
      (Engine.paperScope?.project?.getItems({
        match: (i: paper.Item) => i.className === "Raster",
      }).length ?? 0) > 0;
    if (!hasRaster || isCardDismissed("raster-hint")) return null;

    return el("div", { class: "edit-find-pieces-card edit-find-pieces-raster-hint" }, [
      el("span", { class: "edit-find-pieces-card-text" }, [t("Edit.rasterOnlyHint")]),
      el("div", { class: "edit-find-pieces-card-side" }, [
        renderButton({
          variant: "ghost",
          iconOnly: true,
          className: "edit-find-pieces-card-close",
          icon: "close",
          title: t("Common.close"),
          ariaLabel: t("Common.close"),
          onclick: () => {
            dismissCard("raster-hint");
            actions.refresh();
          },
        }),
        ...(onSelectPenTool
          ? [
              renderButton({
                variant: "ghost",
                iconOnly: true,
                icon: "pen",
                title: withShortcut(t("Edit.pen"), "line"),
                ariaLabel: t("Edit.pen"),
                onclick: () => onSelectPenTool(),
              }),
            ]
          : []),
      ]),
    ]);
  }

  if (isFindPiecesDiscoveryDismissed()) return null;

  const cachedCount = getCachedDiscoveryPieceCount();
  if (cachedCount === undefined) {
    scheduleFindPiecesDiscovery(() => actions.refresh());
    return null;
  }
  if (cachedCount < 2 || cachedCount > MAX_OFFERED_PIECES) return null;

  const promptText = (t("Edit.findPiecesPrompt")).replace(
    "{n}",
    String(cachedCount),
  );

  return el("div", { class: "edit-find-pieces-card" }, [
    el("div", { class: "edit-find-pieces-card-body" }, [
      icon("auto_fix_high", { class: "edit-find-pieces-card-icon" }),
      el("span", { class: "edit-find-pieces-card-text" }, [promptText]),
    ]),
    el("div", { class: "edit-find-pieces-card-actions" }, [
      renderButton({
        variant: "primary",
        className: "edit-find-pieces-card-btn",
        text: t("Edit.previewPieces"),
        onclick: () => openFindPiecesWizard(actions),
      }),
      renderButton({
        variant: "ghost",
        className: "edit-find-pieces-card-btn",
        text: t("Common.notNow"),
        onclick: () => {
          dismissFindPiecesDiscovery();
          actions.refresh();
        },
      }),
    ]),
  ]);
}

/** The Cut lines menu: open while its content is filled in again after each search. */
const cutLinesMenu = anchoredPopover();
let refillCutLines: (() => void) | null = null;
/** The Names menu, filled in again the same way. */
const namesMenu = anchoredPopover();
let refillNames: (() => void) | null = null;
/** One piece's name, opened from its label. */
const pieceNameMenu = anchoredPopover();

function closeMenus(): void {
  cutLinesMenu.close();
  namesMenu.close();
  pieceNameMenu.close();
}

/** A short line drawn like a line style: its colour, width and dashes. */
function lineSwatch(style: Engine.PieceDetectionPlan["strokeStyles"][number]): HTMLElement {
  const width = Math.max(1, Math.min(4, style.strokeWidth));
  return el("span", {
    class: "edit-cut-line-swatch",
    "aria-hidden": "true",
    style: `border-top: ${width}px ${style.dashed ? "dashed" : "solid"} ${style.color}`,
  });
}

/** One row of the split's menus: a checkbox look (or a round one, for one choice of several), then what it's for. */
function menuCheck(className: string, checked: boolean, content: (Node | string)[], onclick: () => void, radio = false): HTMLElement {
  return el("button", {
    type: "button",
    role: radio ? "menuitemradio" : "menuitemcheckbox",
    "aria-checked": String(checked),
    class: `dropdown-item edit-cut-lines-item ${className} ${checked ? "active" : ""}`.trim(),
    onclick: (e: Event) => {
      e.stopPropagation();
      onclick();
    },
  }, [icon(checked ? "check" : radio ? "radio_button_unchecked" : "crop_square"), ...content]);
}

/**
 * What the Cut lines menu holds: Auto, each line style found (ticked when its lines are cut lines),
 * leaving out pieces inside others, and undoing an earlier split.
 */
function fillCutLinesMenu(menu: HTMLElement, actions: Pick<DrawerActions, "refresh" | "refreshCanvas">) {
  const plan = findPiecesState.plan;
  if (!plan) {
    cutLinesMenu.close();
    return;
  }
  const chosen = new Set(plan.selectedCutStyleKeys);
  const toggle = (key: string) => {
    const next = new Set(chosen);
    if (next.has(key)) next.delete(key);
    else next.add(key);
    searchForPieces({ ...choicesOf(plan), cutStyleKeys: [...next] });
  };
  const rows: HTMLElement[] = [
    el("button", {
      type: "button",
      role: "menuitem",
      class: "dropdown-item edit-cut-lines-auto",
      onclick: (e: Event) => {
        e.stopPropagation();
        searchForPieces({ ignoreNestedPieces: plan.ignoreNestedPieces, grainlineChoices: plan.grainlineChoices });
      },
    }, [icon("auto_fix_high"), t("Edit.autoStyles")]),
    el("div", { class: "dropdown-divider", role: "separator" }),
    ...plan.strokeStyles.map((style) =>
      menuCheck("edit-cut-lines-style", chosen.has(style.key), [lineSwatch(style), el("span", { class: "edit-cut-lines-count" }, [String(style.count)])], () => toggle(style.key)),
    ),
    el("div", { class: "dropdown-divider", role: "separator" }),
    menuCheck("edit-remove-nested-check", plan.ignoreNestedPieces, [t("Edit.removeNestedPieces")], () => {
      const next = !plan.ignoreNestedPieces;
      findPiecesState.ignoreNestedPieces = next;
      searchForPieces({ ...choicesOf(plan), ignoreNestedPieces: next });
    }),
    menuCheck("edit-seam-allowance-lines-check", plan.seamAllowanceLines, [t("Edit.seamAllowanceLines")], () => {
      const next = !plan.seamAllowanceLines;
      findPiecesState.seamAllowanceLines = next;
      searchForPieces({ ...choicesOf(plan), seamAllowanceLines: next });
    }),
  ];
  // Pieces split before (in this visit or an earlier one) can be put back together, keeping
  // any changes made since, to find them again with other choices.
  if (Engine.getSplitPieceLayers().length > 0) {
    rows.push(el("button", {
      type: "button",
      role: "menuitem",
      class: "dropdown-item edit-find-pieces-undo-split-btn",
      onclick: (e: Event) => {
        e.stopPropagation();
        if (!Engine.unsplitPieces()) return;
        Engine.saveSettings();
        searchForPieces({ ignoreNestedPieces: plan.ignoreNestedPieces, grainlineChoices: plan.grainlineChoices });
        actions.refreshCanvas();
      },
    }, [icon("undo"), t("Edit.undoSplit")]));
  }
  menu.replaceChildren(...rows);
}

/**
 * What the Names menu holds: each set of names found (the app's guess first), numbering the pieces
 * instead, and selecting a name on the pattern to use the text that looks like it.
 */
function fillNamesMenu(menu: HTMLElement) {
  const plan = findPiecesState.plan;
  if (!plan) {
    namesMenu.close();
    return;
  }
  const row = (className: string, styleKey: string | null, content: (Node | string)[]) =>
    menuCheck(className, plan.selectedNameStyleKey === styleKey, content, () => chooseNames(plan, styleKey), true);
  menu.replaceChildren(
    ...plan.nameSets.map((set) => {
      const names = set.names.join(", ");
      return row("edit-names-set", set.styleKey, [
        el("span", { class: "edit-names-sample", title: names }, [names]),
        el("span", { class: "edit-cut-lines-count" }, [
          t("Edit.namesCount").replace("{n}", String(set.count)).replace("{total}", String(plan.pieces.length)),
        ]),
      ]);
    }),
    row("edit-names-number", null, [t("Edit.numberPieces")]),
    el("div", { class: "dropdown-divider", role: "separator" }),
    el("button", {
      type: "button",
      role: "menuitem",
      class: "dropdown-item edit-cut-lines-item edit-names-pick",
      onclick: (e: Event) => {
        e.stopPropagation();
        namesMenu.close();
        setPickingName(true);
      },
    }, [icon("pan_tool_alt"), t("Edit.selectNameOnPattern")]),
  );
}

/**
 * Opens a piece's name beside its label: a box to type one in, the texts on the piece to choose
 * from, and, once it has a name of its own, going back to the one from the Names menu. What's typed
 * is kept on Enter or a tap elsewhere, and Escape leaves the name as it was.
 */
function openPieceName(plan: Engine.PieceDetectionPlan, piece: PlanPiece, label: paper.Item): void {
  closeMenus();
  const view = Engine.paperScope!.view;
  const canvas = view.element?.getBoundingClientRect?.() ?? { left: 0, top: 0 };
  const at = view.projectToView(label.bounds.rightCenter);

  const input = el("input", { type: "text", class: "edit-piece-name-input", value: piece.name, "aria-label": t("Edit.rename") }) as HTMLInputElement;
  let done = false;
  const finish = (name: string | null | undefined) => {
    if (done) return;
    done = true;
    pieceNameMenu.close();
    if (name !== undefined) fixName(plan, piece, name);
  };
  const typed = () => {
    const name = input.value.trim();
    return name && name !== piece.name ? name : undefined;
  };
  input.onkeydown = (e) => {
    e.stopPropagation();
    if (e.key === "Enter") finish(typed());
    else if (e.key === "Escape") finish(undefined);
  };

  const menu = el("div", { class: "dropdown-menu edit-cut-lines-menu edit-names-menu edit-one-name-menu", role: "dialog", "aria-label": t("Edit.rename") }, [
    input,
    ...Engine.possiblePieceNames(plan, piece).map((name) =>
      menuCheck("edit-piece-name-choice", piece.name === name, [el("span", { class: "edit-names-sample", title: name }, [name])], () => finish(name), true),
    ),
    ...(fixedNameOf(piece)
      ? [el("button", {
          type: "button",
          class: "dropdown-item edit-cut-lines-item edit-piece-name-reset",
          onclick: () => finish(null),
        }, [icon("reset"), t("Common.reset")])]
      : []),
    // On a small piece the label can cover all there is to tap.
    el("button", {
      type: "button",
      class: "dropdown-item edit-cut-lines-item edit-piece-leave-out",
      onclick: () => {
        finish(typed());
        toggleIncluded(piece);
      },
    }, [icon("visibility_off"), t("Edit.leaveOut")]),
  ]);
  pieceNameMenu.show(menu, { x: canvas.left + at.x, y: canvas.top + at.y }, () => finish(typed()));
  // On a touch screen the keyboard would cover the choices: it opens when the box is tapped.
  if (window.matchMedia?.("(pointer: fine)").matches) {
    input.focus();
    input.select();
  }
}

/** A toolbar button that opens one of the split's menus, or closes it. `onOpen` fills it in, and `onClose` runs after. */
function menuButton(opts: {
  menu: ReturnType<typeof anchoredPopover>;
  className: string;
  menuClass: string;
  icon: IconName;
  label: string;
  onOpen: (menu: HTMLElement) => void;
  onClose: () => void;
}): HTMLElement {
  const button = renderButton({
    variant: "ghost",
    className: opts.className,
    icon: opts.icon,
    onclick: () => {
      if (opts.menu.isOpen()) {
        opts.menu.close();
        return;
      }
      const menu = el("div", { class: `dropdown-menu ${opts.menuClass}`, role: "menu", "aria-label": opts.label });
      opts.onOpen(menu);
      opts.menu.show(menu, button, opts.onClose);
    },
  });
  button.setAttribute("aria-haspopup", "menu");
  button.appendChild(el("span", { class: "edit-cut-lines-label" }, [opts.label, icon("expand_more")]));
  return button;
}

/**
 * The split's controls, along the top: Cancel, the Cut lines and Names menus, Join, and Split with how many pieces
 * it makes. What's found is shown on the canvas, where a tap on a line chooses its style, on text
 * names the pieces, on a piece's label changes its name, and inside a piece leaves it out or puts it back.
 */
export function renderFindPiecesWizard(actions: Pick<DrawerActions, "refresh" | "refreshCanvas">): HTMLElement {
  wizardActions = actions;
  const plan = findPiecesState.plan;
  const cancel = renderButton({
    variant: "ghost",
    className: "edit-find-pieces-cancel",
    icon: "close",
    text: t("Common.cancel"),
    title: withShortcut(t("Common.cancel"), "cancel"),
    onclick: () => {
      closeFindPiecesWizard(actions);
    },
  });

  // Looking, or nothing to split: a short note in place of the menu.
  const note = searching
    ? t("Edit.findingPieces")
    : !plan
      ? tooManyPieces ? tCount("Edit.tooManyPieces", tooManyPieces) : t("Edit.findPiecesFailed")
      : plan.pieces.length === 0 ? (allPiecesHidden() ? t("Edit.splitAllHidden") : t("Edit.noClosedPieces")) : null;
  if (!plan) {
    return el("div", { class: "edit-find-pieces-wizard" }, [
      cancel,
      el("p", { class: `edit-drawer-note${searching ? " edit-find-pieces-searching" : " edit-find-pieces-warn"}` }, [note ?? ""]),
    ]);
  }

  const cutLinesButton = menuButton({
    menu: cutLinesMenu,
    className: "edit-cut-lines-btn",
    menuClass: "edit-cut-lines-menu",
    icon: "select_styles",
    label: t("Edit.cutLines"),
    onOpen: (menu) => {
      refillCutLines = () => fillCutLinesMenu(menu, actions);
      refillCutLines();
    },
    onClose: () => (refillCutLines = null),
  });
  const namesButton = menuButton({
    menu: namesMenu,
    className: "edit-names-btn",
    menuClass: "edit-cut-lines-menu edit-names-menu",
    icon: "label",
    label: t("Edit.names"),
    onOpen: (menu) => {
      refillNames = () => fillNamesMenu(menu);
      refillNames();
    },
    onClose: () => (refillNames = null),
  });

  // Picking a name, or pieces to join: the rest of the toolbar waits.
  if (findPiecesState.pickingName) {
    return renderPickingToolbar({ name: "edit-pick-name", hint: t("Edit.selectNameHint"), onCancel: () => setPickingName(false) });
  }
  const joining = findPiecesState.joining;
  if (joining) return renderJoinToolbar(joining.length, () => setJoining(false), joinPickedPieces);

  const joinButton = renderButton({
    variant: "ghost",
    className: "edit-join-pieces-btn",
    icon: "unite",
    text: t("Edit.joinPieces"),
    disabled: plan.pieces.length < 2,
    onclick: () => {
      closeMenus();
      setJoining(true);
    },
  });

  const count = plan.pieces.filter((p) => p.enabled).length;
  return el("div", { class: "edit-find-pieces-wizard" }, [
    cancel,
    cutLinesButton,
    ...(plan.textStyles.length > 0 ? [namesButton] : []),
    joinButton,
    ...(note ? [el("p", { class: `edit-drawer-note${searching ? " edit-find-pieces-searching" : " edit-find-pieces-warn"}` }, [note])] : []),
    el("span", { class: "edit-find-pieces-spacer" }),
    renderButton({
      variant: "done",
      className: "edit-find-pieces-apply",
      icon: "check",
      text: tCount("Edit.splitPieces", count),
      disabled: !canApplyFindPiecesWizard(),
      onclick: () => {
        applyFindPiecesWizard(actions);
      },
    }),
  ]);
}
