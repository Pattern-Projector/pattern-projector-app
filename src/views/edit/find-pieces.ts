/**
 * Interactive "Find pieces" wizard, canvas preview overlay, and non-intrusive discovery card for
 * splitting a vector pattern into pieces in the edit view.
 */
import { el } from "@/lib/dom";
import { t } from "@/lib/i18n";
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

function getFindPiecesDismissStorageKey(patternId?: string): string {
  return `edit-find-pieces-dismissed:${getPatternKey(patternId)}`;
}

export function isFindPiecesDiscoveryDismissed(patternId?: string): boolean {
  try {
    return localStorage.getItem(getFindPiecesDismissStorageKey(patternId)) === "true";
  } catch {
    return false;
  }
}

export function dismissFindPiecesDiscovery(patternId?: string): void {
  try {
    localStorage.setItem(getFindPiecesDismissStorageKey(patternId), "true");
  } catch {
    // ignore storage errors
  }
}

function getCachedDiscoveryPieceCount(patternId?: string): number | undefined {
  return discoveryCountCache.get(getPatternKey(patternId));
}

export function resetDiscoveryCache(patternId?: string): void {
  if (patternId) {
    discoveryCountCache.delete(getPatternKey(patternId));
  } else {
    discoveryCountCache.clear();
  }
}

/**
 * Computes the likely number of pieces in the background when a single-layer pattern is opened,
 * calling `onDetected` if 2 or more pieces are found so the drawer can show the prompt card.
 */
function scheduleFindPiecesDiscovery(onDetected: () => void, patternId?: string): void {
  const key = getPatternKey(patternId);
  if (findPiecesState.active || isFindPiecesDiscoveryDismissed(key)) return;
  if (Engine.getPatternLayers().length !== 1) return;
  if (discoveryCountCache.has(key) || discoveryInFlight.has(key)) return;

  discoveryInFlight.add(key);
  const run = () => {
    discoveryInFlight.delete(key);
    if (!Engine.paperScope?.project || Engine.getPatternLayers().length !== 1) return;
    if (!Engine.hasVectorLineWork()) {
      discoveryCountCache.set(key, 0);
      return;
    }
    const plan = Engine.runPieceDetection({
      ignoreNestedPieces: findPiecesState.ignoreNestedPieces,
    });
    const count = plan.pieces.length;
    discoveryCountCache.set(key, count);
    if (count >= 2) {
      onDetected();
    }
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

export function openFindPiecesWizard(actions?: Pick<DrawerActions, "refresh" | "refreshCanvas">): void {
  Engine.paperScope?.project?.deselectAll();
  Engine.clearLayoutSelectionBoxes();
  Engine.clearPathHandles();
  findPiecesState.active = true;
  findPiecesState.pickMode = "none";
  findPiecesState.highlightedPieceId = null;
  findPiecesState.plan = Engine.runPieceDetection({
    ignoreNestedPieces: findPiecesState.ignoreNestedPieces,
  });
  renderFindPiecesOverlay();
  actions?.refresh();
  actions?.refreshCanvas();
}

export function closeFindPiecesWizard(actions?: Pick<DrawerActions, "refresh" | "refreshCanvas">): void {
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
  if (!plan) return;
  clearFindPiecesOverlay();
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
    findPiecesState.plan = Engine.runPieceDetection({
      cutStyleKeys: [...current],
      nameStyleKey: plan.selectedNameStyleKey,
      ignoreNestedPieces: plan.ignoreNestedPieces,
      grainlineChoices: plan.grainlineChoices,
    });
    findPiecesState.pickMode = "none";
    renderFindPiecesOverlay();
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
    findPiecesState.plan = Engine.runPieceDetection({
      cutStyleKeys: plan.selectedCutStyleKeys,
      nameStyleKey: nextNameKey,
      ignoreNestedPieces: plan.ignoreNestedPieces,
      grainlineChoices: plan.grainlineChoices,
    });
    findPiecesState.pickMode = "none";
    renderFindPiecesOverlay();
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
  const layers = Engine.getPatternLayers();
  if (layers.length !== 1) return null;

  const hasVectors = Engine.hasVectorLineWork();
  if (!hasVectors) {
    // Check if there is an embedded raster image
    const hasRaster =
      (Engine.paperScope?.project?.getItems({
        match: (i: paper.Item) => i.className === "Raster",
      }).length ?? 0) > 0;
    if (!hasRaster) return null;

    return el("div", { class: "edit-find-pieces-card edit-find-pieces-raster-hint" }, [
      el("span", { class: "material-symbols-rounded edit-find-pieces-card-icon" }, ["draw"]),
      el("span", { class: "edit-find-pieces-card-text" }, [t("Edit.rasterOnlyHint")]),
      ...(onSelectPenTool
        ? [
            el(
              "button",
              {
                type: "button",
                class: "btn-ghost edit-find-pieces-card-btn",
                onclick: () => onSelectPenTool(),
              },
              [t("Edit.pen")],
            ),
          ]
        : []),
    ]);
  }

  if (isFindPiecesDiscoveryDismissed()) return null;

  const cachedCount = getCachedDiscoveryPieceCount();
  if (cachedCount === undefined) {
    scheduleFindPiecesDiscovery(() => actions.refresh());
    return null;
  }
  if (cachedCount < 2) return null;

  const promptText = (t("Edit.findPiecesPrompt")).replace(
    "{n}",
    String(cachedCount),
  );

  return el("div", { class: "edit-find-pieces-card" }, [
    el("div", { class: "edit-find-pieces-card-body" }, [
      el("span", { class: "material-symbols-rounded edit-find-pieces-card-icon" }, ["content_cut"]),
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
        [t("Edit.notNow")],
      ),
    ]),
  ]);
}

/**
 * Renders the interactive Find Pieces wizard panel inside the Pieces drawer section.
 */
export function renderFindPiecesWizard(actions: DrawerActions): HTMLElement {
  const plan =
    findPiecesState.plan ??
    Engine.runPieceDetection({
      ignoreNestedPieces: findPiecesState.ignoreNestedPieces,
    });
  findPiecesState.plan = plan;

  const enabledCount = plan.pieces.filter((p) => p.enabled).length;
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
        onclick: () => {
          findPiecesState.plan = Engine.runPieceDetection({
            ignoreNestedPieces: plan.ignoreNestedPieces,
            grainlineChoices: plan.grainlineChoices,
          });
          renderFindPiecesOverlay();
          actions.refresh();
          actions.refreshCanvas();
        },
      },
      [el("span", { class: "material-symbols-rounded" }, ["auto_fix_high"]), t("Edit.autoStyles")],
    ),
    el(
      "button",
      {
        type: "button",
        class: `btn-ghost ${selectedCutCount === 0 ? "disabled" : ""}`.trim(),
        disabled: selectedCutCount === 0,
        onclick: () => {
          findPiecesState.plan = Engine.runPieceDetection({
            cutStyleKeys: [],
            nameStyleKey: plan.selectedNameStyleKey,
            ignoreNestedPieces: plan.ignoreNestedPieces,
            grainlineChoices: plan.grainlineChoices,
          });
          renderFindPiecesOverlay();
          actions.refresh();
          actions.refreshCanvas();
        },
      },
      [t("Edit.clearStyles")],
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
      [el("span", { class: "material-symbols-rounded" }, ["straighten"]), t("Edit.grainlines")],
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
        findPiecesState.plan = Engine.runPieceDetection({
          cutStyleKeys: plan.selectedCutStyleKeys,
          nameStyleKey: plan.selectedNameStyleKey,
          ignoreNestedPieces: next,
          grainlineChoices: plan.grainlineChoices,
        });
        renderFindPiecesOverlay();
        actions.refresh();
        actions.refreshCanvas();
      },
    },
    [
      el("span", { class: "material-symbols-rounded" }, [
        plan.ignoreNestedPieces ? "check" : "crop_square",
      ]),
      t("Edit.removeNestedPieces"),
    ],
  );

  const topNotice =
    plan.pieces.length === 0
      ? el("p", { class: "edit-drawer-note edit-find-pieces-warn" }, [t("Edit.noClosedPieces")])
      : tapHint;

  const applyLabel = (t("Edit.splitIntoPieces")).replace(
    "{n}",
    String(enabledCount),
  );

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
              findPiecesState.plan = Engine.runPieceDetection({
                ignoreNestedPieces: plan.ignoreNestedPieces,
                grainlineChoices: plan.grainlineChoices,
              });
              renderFindPiecesOverlay();
              actions.refresh();
              actions.refreshCanvas();
            },
          },
          [el("span", { class: "material-symbols-rounded" }, ["undo"]), t("Edit.undoSplit")],
        ),
      ])
    : null;

  return el("div", { class: "edit-find-pieces-wizard" }, [
    ...(undoSplit ? [undoSplit] : []),
    topNotice,
    styleSelectionBar,
    removeNestedToggle,
    el("div", { class: "edit-find-pieces-footer" }, [
      el(
        "button",
        {
          type: "button",
          class: "btn-primary edit-find-pieces-apply",
          disabled: enabledCount === 0,
          onclick: () => applyFindPiecesWizard(actions),
        },
        [applyLabel],
      ),
      el(
        "button",
        {
          type: "button",
          class: "btn-ghost icon-only edit-find-pieces-cancel",
          title: t("Edit.cancel"),
          "aria-label": t("Edit.cancel"),
          onclick: () => closeFindPiecesWizard(actions),
        },
        [el("span", { class: "material-symbols-rounded" }, ["close"])],
      ),
    ]),
  ]);
}
