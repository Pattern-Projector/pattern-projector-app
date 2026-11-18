/**
 * Interactive "Find pieces" wizard, canvas preview overlay, and non-intrusive discovery card for
 * splitting a vector pattern into pieces in the edit view.
 */
import { el } from "@/lib/dom";
import { t, tCount } from "@/lib/i18n";
import { state } from "@/state";
import { bboxContainsPoint, pointInPolygon, pointToSegment, polygonCentroid } from "@/lib/pattern-geometry/polygon";
import {
  grainlineStrokeIds,
  isPartOfGrainline,
  pickGrainline,
  type DetectedGrainline,
} from "@/lib/pattern-geometry/annotations";
import * as Engine from "./engine";
import type { DrawerActions } from "./drawer";
import { icon } from "@/lib/icons";
import { withShortcut } from "@/lib/shortcuts";

/** Colours for pieces on the canvas, shared with Lay out's "Choose pieces". */
export const PIECE_PALETTE = [
  "#2563eb",
  "#059669",
  "#d97706",
  "#7c3aed",
  "#db2777",
  "#0891b2",
  "#ea580c",
  "#4f46e5",
];

interface FindPiecesState {
  active: boolean;
  plan: Engine.PieceDetectionPlan | null;
  /** "grain": taps choose or remove grainlines instead of cut lines and pieces. */
  pickMode: "none" | "cut" | "name" | "grain";
  highlightedPieceId: string | null;
  ignoreNestedPieces: boolean;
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
  pickMode: "none",
  highlightedPieceId: null,
  ignoreNestedPieces: true,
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
      { ignoreNestedPieces: findPiecesState.ignoreNestedPieces },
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
  const isPicking = findPiecesState.pickMode !== "none";
  const isPickingGrain = findPiecesState.pickMode === "grain";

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

    // Lines that could be the grainline instead, dashed, while choosing grainlines
    if (isPickingGrain) {
      for (const c of piece.grainlineCandidates) {
        if (isPartOfGrainline(c, piece.grainline)) continue;
        const candidate = markHelper(
          new scope.Path.Line(new scope.Point(c.start.x, c.start.y), new scope.Point(c.end.x, c.end.y)),
        );
        const col = new scope.Color(Engine.EDIT_ANNOTATION_COLOR);
        col.alpha = 0.6;
        candidate.strokeColor = col;
        candidate.strokeWidth = 3;
        candidate.dashArray = [6, 5];
        candidate.strokeScaling = false;
        group.addChild(candidate);
      }
    }

    // Detected grainline overlay
    if (piece.grainline && (!isPicking || isPickingGrain)) {
      const gl = piece.grainline;
      const sPt = new scope.Point(gl.start.x, gl.start.y);
      const ePt = new scope.Point(gl.end.x, gl.end.y);
      const glLine = markHelper(new scope.Path.Line(sPt, ePt));
      glLine.strokeColor = new scope.Color(Engine.EDIT_ANNOTATION_COLOR);
      glLine.strokeWidth = isPickingGrain ? 4 : 2;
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
      group.addChild(label);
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
    options,
    (result) => {
      searching = false;
      if (!findPiecesState.active) return;
      tooManyPieces = result && !result.plan ? result.count : 0;
      findPiecesState.plan = result?.plan ?? (tooManyPieces ? null : findPiecesState.plan);
      renderFindPiecesOverlay();
      wizardActions?.refresh();
      wizardActions?.refreshCanvas();
    },
    MAX_WIZARD_PIECES,
  );
  wizardActions?.refresh();
}

/** The current choices, to work the pieces out again with some of them changed. */
function choicesOf(plan: Engine.PieceDetectionPlan): Engine.PieceDetectionOptions {
  return {
    cutStyleKeys: plan.selectedCutStyleKeys,
    nameStyleKey: plan.selectedNameStyleKey,
    ignoreNestedPieces: plan.ignoreNestedPieces,
    grainlineChoices: plan.grainlineChoices,
  };
}

export function openFindPiecesWizard(actions?: Pick<DrawerActions, "refresh" | "refreshCanvas">): void {
  Engine.paperScope?.project?.deselectAll();
  Engine.clearLayoutSelectionBoxes();
  Engine.clearPathHandles();
  wizardActions = actions;
  findPiecesState.active = true;
  findPiecesState.pickMode = "none";
  findPiecesState.highlightedPieceId = null;
  findPiecesState.plan = null;
  tooManyPieces = 0;
  searchForPieces({ ignoreNestedPieces: findPiecesState.ignoreNestedPieces });
  actions?.refreshCanvas();
}

export function closeFindPiecesWizard(actions?: Pick<DrawerActions, "refresh" | "refreshCanvas">): void {
  Engine.cancelPieceSearch();
  searching = false;
  tooManyPieces = 0;
  wizardActions = undefined;
  findPiecesState.active = false;
  findPiecesState.plan = null;
  findPiecesState.pickMode = "none";
  findPiecesState.highlightedPieceId = null;
  clearFindPiecesOverlay();
  actions?.refresh();
  actions?.refreshCanvas();
}

export function applyFindPiecesWizard(actions?: Pick<DrawerActions, "refresh" | "refreshCanvas">): void {
  const plan = findPiecesState.plan;
  if (!plan || searching) return;
  clearFindPiecesOverlay();
  wizardActions = undefined;
  const created = Engine.applyPieceDetectionPlan(plan);
  findPiecesState.active = false;
  findPiecesState.plan = null;
  findPiecesState.pickMode = "none";
  findPiecesState.highlightedPieceId = null;
  if (created.length > 0) {
    // Counted again if the split is undone, so the card can offer it again.
    discoveryCountCache.delete(getPatternKey());
    Engine.saveSettings();
  }
  actions?.refresh();
  actions?.refreshCanvas();
}

export function isFindPiecesWizardActive(): boolean {
  return findPiecesState.active;
}

export function canApplyFindPiecesWizard(): boolean {
  return Boolean(!searching && findPiecesState.plan && findPiecesState.plan.pieces.some((p) => p.enabled));
}

/** Opens the Split wizard directly if the pattern meets the split card's conditions. */
export function autoOpenFindPiecesWizardIfEligible(
  actions: Pick<DrawerActions, "refresh" | "refreshCanvas">,
  isStillActive: () => boolean,
): void {
  if (findPiecesState.active || isFindPiecesDiscoveryDismissed()) return;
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
    if (!isStillActive() || findPiecesState.active || isFindPiecesDiscoveryDismissed()) return;
    openFindPiecesWizard(actions);
    actions.refresh();
  });
}


/**
 * Handles a canvas tap when the Find Pieces wizard is open: tapping a line toggles its stroke style
 * in `selectedCutStyleKeys` (like Styles in Import), and tapping a text item toggles its style as
 * `selectedNameStyleKey`. Returns true if an item was picked and handled.
 */
export function handleFindPiecesCanvasPick(pt: paper.Point, zoom: number): boolean {
  const scope = Engine.paperScope;
  const plan = findPiecesState.plan;
  if (!findPiecesState.active || !plan || !scope?.project) {
    return false;
  }
  // A tap while the pieces are being worked out would be on what's about to change.
  if (searching) return true;

  const tol = 22 / Math.max(0.05, zoom);

  if (findPiecesState.pickMode === "grain") {
    return toggleGrainlineAt(plan, pt, tol);
  }

  const applyCutStrokeToggle = (hitItem: paper.Item): boolean => {
    const st = Engine.getStrokeStyleKeyAndSummary(hitItem);
    const current = new Set(plan.selectedCutStyleKeys);
    if (current.has(st.key)) {
      current.delete(st.key);
    } else {
      current.add(st.key);
    }
    findPiecesState.pickMode = "none";
    searchForPieces({ ...choicesOf(plan), cutStyleKeys: [...current] });
    return true;
  };

  const applyNameTextToggle = (hitText: paper.PointText): boolean => {
    const st = Engine.getTextStyleKeyAndSummary(hitText);
    const nextNameKey =
      findPiecesState.pickMode === "name"
        ? st.key
        : plan.selectedNameStyleKey === st.key
          ? null
          : st.key;
    findPiecesState.pickMode = "none";
    searchForPieces({ ...choicesOf(plan), nameStyleKey: nextNameKey });
    return true;
  };

  if (findPiecesState.pickMode === "cut") {
    const hitItem = Engine.findPatternStrokeAtPoint(pt, tol);
    return hitItem ? applyCutStrokeToggle(hitItem) : false;
  }

  if (findPiecesState.pickMode === "name") {
    const hitText = Engine.findPatternTextAtPoint(pt, tol);
    return hitText ? applyNameTextToggle(hitText) : false;
  }

  // Default direct-click mode while wizard is open: tap any line to select/deselect its cut style,
  // or tap pattern text to select/deselect the piece name text style.
  const hitStroke = Engine.findPatternStrokeAtPoint(pt, tol);
  if (hitStroke) {
    return applyCutStrokeToggle(hitStroke);
  }

  const hitText = Engine.findPatternTextAtPoint(pt, tol);
  if (hitText) {
    return applyNameTextToggle(hitText);
  }

  // Otherwise, tapping inside a detected piece toggles whether that piece is included.
  const pt2d = { x: pt.x, y: pt.y };
  const bySmallest = [...plan.pieces].sort((a, b) => a.boundary.area - b.boundary.area);
  for (const piece of bySmallest) {
    if (bboxContainsPoint(piece.boundary.bbox, pt2d, 1) && pointInPolygon(pt2d, piece.boundary.points)) {
      piece.enabled = !piece.enabled;
      renderFindPiecesOverlay();
      return true;
    }
  }

  return false;
}

/** The grainline candidate nearest `pt` (within `tol`) in an included piece. */
function findGrainlineCandidateAt(
  plan: Engine.PieceDetectionPlan,
  pt: paper.Point,
  tol: number,
): { piece: Engine.DetectedPiecePlan; candidate: DetectedGrainline } | null {
  let best: { piece: Engine.DetectedPiecePlan; candidate: DetectedGrainline; distSq: number } | null = null;
  for (const piece of plan.pieces) {
    if (!piece.enabled) continue;
    for (const candidate of piece.grainlineCandidates) {
      const { distSq } = pointToSegment({ x: pt.x, y: pt.y }, candidate.start, candidate.end);
      if (distSq <= tol * tol && (!best || distSq < best.distSq)) best = { piece, candidate, distSq };
    }
  }
  return best;
}

/**
 * Tapping a piece's grainline removes it, leaving the piece without one; tapping another of its
 * straight lines makes that the grainline. Choices are kept by line, so they survive working out
 * the pieces again.
 */
function toggleGrainlineAt(plan: Engine.PieceDetectionPlan, pt: paper.Point, tol: number): boolean {
  const hit = findGrainlineCandidateAt(plan, pt, tol);
  if (!hit) return false;
  const { piece, candidate } = hit;
  const ids = grainlineStrokeIds(candidate);
  const chosen = new Set(plan.grainlineChoices.chosen);
  const removed = new Set(plan.grainlineChoices.removed);
  if (isPartOfGrainline(candidate, piece.grainline)) {
    // Removed means no grainline, not the next best line: none of the piece's lines are picked
    // on their own any more, but any can still be chosen.
    piece.grainlineCandidates.flatMap(grainlineStrokeIds).forEach((id) => {
      chosen.delete(id);
      removed.add(id);
    });
  } else {
    // One grainline per piece: this replaces any other line chosen for it.
    piece.grainlineCandidates.flatMap(grainlineStrokeIds).forEach((id) => chosen.delete(id));
    ids.forEach((id) => {
      chosen.add(id);
      removed.delete(id);
    });
  }
  plan.grainlineChoices = { chosen: [...chosen], removed: [...removed] };
  for (const p of plan.pieces) {
    p.grainline = pickGrainline(p.grainlineCandidates, plan.grainlineChoices);
  }
  renderFindPiecesOverlay();
  return true;
}

/** Turns grainline choosing on or off in the wizard. */
function toggleGrainlinePicking(actions: Pick<DrawerActions, "refresh" | "refreshCanvas">): void {
  findPiecesState.pickMode = findPiecesState.pickMode === "grain" ? "none" : "grain";
  renderFindPiecesOverlay();
  actions.refresh();
  actions.refreshCanvas();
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
        el(
          "button",
          {
            type: "button",
            class: "btn-ghost icon-only edit-find-pieces-card-close",
            title: t("Common.close"),
            "aria-label": t("Common.close"),
            onclick: () => {
              dismissCard("raster-hint");
              actions.refresh();
            },
          },
          [icon("close")],
        ),
        ...(onSelectPenTool
          ? [
              el(
                "button",
                {
                  type: "button",
                  class: "btn-ghost icon-only",
                  title: withShortcut(t("Edit.pen"), "line"),
                  "aria-label": t("Edit.pen"),
                  onclick: () => onSelectPenTool(),
                },
                [icon("pen")],
              ),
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
      el(
        "button",
        {
          type: "button",
          class: "btn-primary edit-find-pieces-card-btn",
          onclick: () => openFindPiecesWizard(actions),
        },
        [t("Edit.previewPieces")],
      ),
      el(
        "button",
        {
          type: "button",
          class: "btn-ghost edit-find-pieces-card-btn",
          onclick: () => {
            dismissFindPiecesDiscovery();
            actions.refresh();
          },
        },
        [t("Common.notNow")],
      ),
    ]),
  ]);
}

/**
 * Renders the interactive Find Pieces wizard panel inside the Pieces drawer section.
 */
export function renderFindPiecesWizard(actions: DrawerActions): HTMLElement {
  wizardActions = actions;
  const plan = findPiecesState.plan;
  // Nothing to show yet: still looking, or found too many (or it failed).
  if (!plan) {
    const note = searching
      ? t("Edit.findingPieces")
      : tooManyPieces
        ? tCount("Edit.tooManyPieces", tooManyPieces)
        : t("Edit.findPiecesFailed");
    return el("div", { class: "edit-find-pieces-wizard" }, [
      el("p", { class: `edit-drawer-note${searching ? " edit-find-pieces-searching" : " edit-find-pieces-warn"}` }, [note]),
    ]);
  }

  const selectedCutCount = plan.selectedCutStyleKeys.length;

  const isPickingGrain = findPiecesState.pickMode === "grain";
  const tapHint = el("p", { class: "edit-drawer-note" }, [
    isPickingGrain
      ? t("Edit.grainlinePickHint")
      : plan.textStyles.length > 0
        ? t("Edit.tapLinesOrTextHint")
        : t("Edit.tapLinesToSelectHint"),
  ]);

  const styleSelectionBar = el("div", { class: "edit-find-pieces-style-bar" }, [
    el(
      "button",
      {
        type: "button",
        class: "btn-ghost",
        onclick: () => searchForPieces({ ignoreNestedPieces: plan.ignoreNestedPieces, grainlineChoices: plan.grainlineChoices }),
      },
      [icon("auto_fix_high"), t("Edit.autoStyles")],
    ),
    el(
      "button",
      {
        type: "button",
        class: `btn-ghost ${selectedCutCount === 0 ? "disabled" : ""}`.trim(),
        disabled: selectedCutCount === 0,
        onclick: () => searchForPieces({ ...choicesOf(plan), cutStyleKeys: [] }),
      },
      [t("Common.clear")],
    ),
    el(
      "button",
      {
        type: "button",
        class: `btn-ghost edit-find-pieces-grain-btn ${isPickingGrain ? "active" : ""}`.trim(),
        "aria-pressed": String(isPickingGrain),
        title: t("Edit.chooseGrainlines"),
        onclick: () => toggleGrainlinePicking(actions),
      },
      [icon("straighten"), t("Edit.grainlines")],
    ),
  ]);

  const removeNestedToggle = el(
    "button",
    {
      type: "button",
      class: `menu-item edit-remove-nested-check ${plan.ignoreNestedPieces ? "active" : ""}`.trim(),
      "aria-pressed": String(plan.ignoreNestedPieces),
      onclick: () => {
        const next = !plan.ignoreNestedPieces;
        findPiecesState.ignoreNestedPieces = next;
        searchForPieces({ ...choicesOf(plan), ignoreNestedPieces: next });
      },
    },
    [
      icon(plan.ignoreNestedPieces ? "check" : "crop_square"),
      t("Edit.removeNestedPieces"),
    ],
  );

  const topNotice = searching
    ? el("p", { class: "edit-drawer-note edit-find-pieces-searching" }, [t("Edit.findingPieces")])
    : plan.pieces.length === 0
      ? el("p", { class: "edit-drawer-note edit-find-pieces-warn" }, [t("Edit.noClosedPieces")])
      : tapHint;

  // Pieces split before (in this visit or an earlier one) can be put back together, keeping
  // any changes made since, to find them again with other choices.
  const undoSplit = Engine.getSplitPieceLayers().length > 0
    ? el("div", { class: "edit-find-pieces-undo-split" }, [
        el("p", { class: "edit-drawer-note" }, [t("Edit.splitBefore")]),
        el(
          "button",
          {
            type: "button",
            class: "btn-ghost edit-find-pieces-undo-split-btn",
            onclick: () => {
              if (!Engine.unsplitPieces()) return;
              Engine.saveSettings();
              searchForPieces({ ignoreNestedPieces: plan.ignoreNestedPieces, grainlineChoices: plan.grainlineChoices });
              actions.refreshCanvas();
            },
          },
          [icon("undo"), t("Edit.undoSplit")],
        ),
      ])
    : null;

  return el("div", { class: "edit-find-pieces-wizard" }, [
    ...(undoSplit ? [undoSplit] : []),
    topNotice,
    styleSelectionBar,
    removeNestedToggle,
  ]);
}
