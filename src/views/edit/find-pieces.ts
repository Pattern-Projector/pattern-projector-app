/**
 * Interactive "Find pieces" wizard, canvas preview overlay, and non-intrusive discovery card for
 * splitting a vector pattern into pieces in the edit view.
 */
import paper from "paper";
import { el } from "@/lib/dom";
import { t } from "@/lib/i18n";
import { state } from "@/state";
import { polygonCentroid } from "@/lib/pattern-geometry/polygon";
import * as Engine from "./engine";
import type { DrawerActions } from "./drawer";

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

export interface FindPiecesState {
  active: boolean;
  plan: Engine.PieceDetectionPlan | null;
  pickMode: "none" | "cut" | "name";
  highlightedPieceId: string | null;
}

export const findPiecesState: FindPiecesState = {
  active: false,
  plan: null,
  pickMode: "none",
  highlightedPieceId: null,
};

/** Cached background piece count per pattern file name (`0` when checked and < 2 pieces). */
const discoveryCountCache = new Map<string, number>();
const discoveryInFlight = new Set<string>();

function getPatternKey(patternId?: string): string {
  return patternId || state.currentFileName || (state.fileData as File | null)?.name || "default";
}

export function getFindPiecesDismissStorageKey(patternId?: string): string {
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

export function getCachedDiscoveryPieceCount(patternId?: string): number | undefined {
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
export function scheduleFindPiecesDiscovery(onDetected: () => void, patternId?: string): void {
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
    const plan = Engine.runPieceDetection();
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

export function clearFindPiecesOverlay(): void {
  if (!Engine.paperScope?.project) return;
  const helpers = Engine.paperScope.project.getItems({
    match: (i: paper.Item) => !!i.data?.isFindPiecesHelper,
  });
  helpers.forEach((h) => h.remove());
}

export function renderFindPiecesOverlay(): void {
  clearFindPiecesOverlay();
  const scope = Engine.paperScope;
  const plan = findPiecesState.plan;
  if (!findPiecesState.active || !plan || !scope?.project) return;

  const hostLayer = Engine.getActiveLayer() || scope.project.activeLayer;
  if (!hostLayer) return;

  const group = new scope.Group();
  group.data = { isHelper: true, isFindPiecesHelper: true };
  const zoom = Math.max(0.05, Engine.settings.zoom || 1);

  plan.pieces.forEach((piece, idx) => {
    if (!piece.enabled) return;
    const colorHex = PIECE_PALETTE[idx % PIECE_PALETTE.length];
    const isHighlighted = findPiecesState.highlightedPieceId === piece.id;

    // Outer boundary fill + stroke
    const boundaryPath = new scope.Path({
      segments: piece.boundary.points.map((p) => [p.x, p.y]),
      closed: true,
    });
    const fill = new scope.Color(colorHex);
    fill.alpha = isHighlighted ? 0.22 : 0.1;
    boundaryPath.fillColor = fill;
    boundaryPath.strokeColor = new scope.Color(colorHex);
    boundaryPath.strokeWidth = isHighlighted ? 3 : 2;
    boundaryPath.strokeScaling = false;
    group.addChild(boundaryPath);

    // Additional size outlines in dashed style
    for (let k = 1; k < piece.outlines.length; k++) {
      const inner = new scope.Path({
        segments: piece.outlines[k].points.map((p) => [p.x, p.y]),
        closed: true,
      });
      inner.strokeColor = new scope.Color(colorHex);
      inner.strokeWidth = 1.25;
      inner.dashArray = [5, 4];
      inner.strokeScaling = false;
      group.addChild(inner);
    }

    // Highlight bridged gaps in red
    for (const loop of piece.outlines) {
      for (const gap of loop.bridgedGaps) {
        const gapLine = new scope.Path.Line(
          new scope.Point(gap.a.x, gap.a.y),
          new scope.Point(gap.b.x, gap.b.y),
        );
        gapLine.strokeColor = new scope.Color("#ef4444");
        gapLine.strokeWidth = 3;
        gapLine.strokeScaling = false;
        group.addChild(gapLine);

        for (const endPt of [gap.a, gap.b]) {
          const dot = new scope.Path.Circle(new scope.Point(endPt.x, endPt.y), 4 / zoom);
          dot.fillColor = new scope.Color("#ef4444");
          group.addChild(dot);
        }
      }
    }

    // Detected grainline overlay
    if (piece.grainline) {
      const gl = piece.grainline;
      const sPt = new scope.Point(gl.start.x, gl.start.y);
      const ePt = new scope.Point(gl.end.x, gl.end.y);
      const glLine = new scope.Path.Line(sPt, ePt);
      glLine.strokeColor = new scope.Color(Engine.EDIT_ANNOTATION_COLOR);
      glLine.strokeWidth = 2;
      glLine.strokeScaling = false;
      group.addChild(glLine);

      const dir = ePt.subtract(sPt).normalize();
      const arrowLen = 12 / zoom;
      const drawArrow = (pos: paper.Point, vec: paper.Point) => {
        const left = vec.rotate(155).multiply(arrowLen);
        const right = vec.rotate(205).multiply(arrowLen);
        const head = new scope.Path([pos.add(left), pos, pos.add(right)]);
        head.strokeColor = new scope.Color(Engine.EDIT_ANNOTATION_COLOR);
        head.strokeWidth = 2;
        head.strokeScaling = false;
        group.addChild(head);
      };
      if (gl.arrows === "end" || gl.arrows === "both") drawArrow(ePt, dir);
      if (gl.arrows === "start" || gl.arrows === "both") drawArrow(sPt, dir.multiply(-1));
    }

    // Piece name badge at centroid
    const c = polygonCentroid(piece.boundary.points);
    const label = new scope.PointText({
      point: new scope.Point(c.x, c.y),
      content: piece.name,
      fillColor: new scope.Color(colorHex),
      fontSize: Math.max(11, Math.min(28, 14 / zoom)),
      fontFamily: "sans-serif",
      fontWeight: "bold",
      justification: "center",
    });
    group.addChild(label);
  });

  hostLayer.addChild(group);
}

export function openFindPiecesWizard(actions?: Pick<DrawerActions, "refresh" | "refreshCanvas">): void {
  findPiecesState.active = true;
  findPiecesState.pickMode = "none";
  findPiecesState.highlightedPieceId = null;
  findPiecesState.plan = Engine.runPieceDetection();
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
    discoveryCountCache.set(getPatternKey(), 0);
    Engine.saveSettings();
  }
  actions?.refresh();
  actions?.refreshCanvas();
}

export function isFindPiecesPickModeActive(): boolean {
  return findPiecesState.active && findPiecesState.pickMode !== "none";
}

/**
 * Handles a canvas tap when the user is picking a cut line style or piece name text style on the
 * pattern. Returns true if an item was picked and handled.
 */
export function handleFindPiecesCanvasPick(pt: paper.Point, zoom: number): boolean {
  const scope = Engine.paperScope;
  const plan = findPiecesState.plan;
  if (!findPiecesState.active || !plan || !scope?.project || findPiecesState.pickMode === "none") {
    return false;
  }

  if (findPiecesState.pickMode === "cut") {
    const hit = scope.project.hitTest(pt, {
      stroke: true,
      segments: true,
      tolerance: 18 / Math.max(0.05, zoom),
      match: (h: paper.HitResult) =>
        !h.item?.data?.isHelper &&
        h.item?.name !== "fabricBoundary" &&
        (h.item?.className === "Path" ||
          h.item?.className === "CompoundPath" ||
          h.item?.className === "Shape"),
    });
    if (!hit?.item) return false;

    const st = Engine.getStrokeStyleKeyAndSummary(hit.item);
    const current = new Set(plan.selectedCutStyleKeys);
    if (current.has(st.key) && current.size > 1) {
      current.delete(st.key);
    } else {
      current.add(st.key);
    }
    findPiecesState.plan = Engine.runPieceDetection({
      cutStyleKeys: [...current],
      nameStyleKey: plan.selectedNameStyleKey,
    });
    findPiecesState.pickMode = "none";
    renderFindPiecesOverlay();
    return true;
  }

  if (findPiecesState.pickMode === "name") {
    const hit = scope.project.hitTest(pt, {
      fill: true,
      stroke: true,
      bounds: true,
      tolerance: 20 / Math.max(0.05, zoom),
      match: (h: paper.HitResult) =>
        !h.item?.data?.isHelper && h.item?.className === "PointText",
    });
    if (!hit?.item) return false;

    const st = Engine.getTextStyleKeyAndSummary(hit.item as paper.PointText);
    findPiecesState.plan = Engine.runPieceDetection({
      cutStyleKeys: plan.selectedCutStyleKeys,
      nameStyleKey: st.key,
    });
    findPiecesState.pickMode = "none";
    renderFindPiecesOverlay();
    return true;
  }

  return false;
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
                class: "btn-secondary edit-find-pieces-card-btn",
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

  const promptText = (t("Edit.findPiecesPrompt") || "Looks like this pattern has {n} pieces. Split them up?").replace(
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
        [t("Edit.previewPieces") || "Preview"],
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
        [t("Edit.notNow") || "Not now"],
      ),
    ]),
  ]);
}

/**
 * Renders the interactive Find Pieces wizard panel inside the Pieces drawer section.
 */
export function renderFindPiecesWizard(actions: DrawerActions): HTMLElement {
  const plan = findPiecesState.plan ?? Engine.runPieceDetection();
  findPiecesState.plan = plan;

  const enabledCount = plan.pieces.filter((p) => p.enabled).length;

  // 1. Cut line styles chips + canvas picker
  const styleChips = plan.strokeStyles.map((st) => {
    const isSelected = plan.selectedCutStyleKeys.includes(st.key);
    const swatch = el("span", {
      class: "edit-style-chip-line",
      style: `border-bottom: ${Math.min(4, Math.max(1.5, st.strokeWidth))}px ${st.dashed ? "dashed" : "solid"} ${st.color};`,
    });
    return el(
      "button",
      {
        type: "button",
        class: `edit-style-chip ${isSelected ? "active" : ""}`.trim(),
        "aria-pressed": String(isSelected),
        onclick: () => {
          const next = new Set(plan.selectedCutStyleKeys);
          if (next.has(st.key)) next.delete(st.key);
          else next.add(st.key);
          findPiecesState.plan = Engine.runPieceDetection({
            cutStyleKeys: [...next],
            nameStyleKey: plan.selectedNameStyleKey,
          });
          renderFindPiecesOverlay();
          actions.refresh();
          actions.refreshCanvas();
        },
      },
      [swatch, el("span", { class: "edit-style-chip-count" }, [String(st.count)])],
    );
  });

  const pickCutBtn = el(
    "button",
    {
      type: "button",
      class: `btn-secondary edit-pick-canvas-btn ${findPiecesState.pickMode === "cut" ? "active" : ""}`.trim(),
      "aria-pressed": String(findPiecesState.pickMode === "cut"),
      onclick: () => {
        findPiecesState.pickMode = findPiecesState.pickMode === "cut" ? "none" : "cut";
        actions.refresh();
      },
    },
    [
      el("span", { class: "material-symbols-rounded" }, ["colorize"]),
      el("span", {}, [
        findPiecesState.pickMode === "cut"
          ? t("Edit.pickCutLineActive")
          : t("Edit.pickCutLineOnCanvas"),
      ]),
    ],
  );

  // 2. Name text style selector + canvas picker
  const textChips = [
    el(
      "button",
      {
        type: "button",
        class: `edit-style-chip ${plan.selectedNameStyleKey === null ? "active" : ""}`.trim(),
        "aria-pressed": String(plan.selectedNameStyleKey === null),
        onclick: () => {
          findPiecesState.plan = Engine.runPieceDetection({
            cutStyleKeys: plan.selectedCutStyleKeys,
            nameStyleKey: null,
          });
          renderFindPiecesOverlay();
          actions.refresh();
          actions.refreshCanvas();
        },
      },
      [el("span", {}, [t("Edit.autoNameStyle")])],
    ),
    ...plan.textStyles.map((ts) => {
      const isSelected = plan.selectedNameStyleKey === ts.key;
      return el(
        "button",
        {
          type: "button",
          class: `edit-style-chip ${isSelected ? "active" : ""}`.trim(),
          "aria-pressed": String(isSelected),
          title: `${ts.fontFamily} ${ts.fontSize}px`,
          onclick: () => {
            findPiecesState.plan = Engine.runPieceDetection({
              cutStyleKeys: plan.selectedCutStyleKeys,
              nameStyleKey: ts.key,
            });
            renderFindPiecesOverlay();
            actions.refresh();
            actions.refreshCanvas();
          },
        },
        [
          el("span", { class: "edit-style-chip-sample" }, [ts.sampleText]),
          el("span", { class: "edit-style-chip-count" }, [String(ts.count)]),
        ],
      );
    }),
  ];

  const pickNameBtn = el(
    "button",
    {
      type: "button",
      class: `btn-secondary edit-pick-canvas-btn ${findPiecesState.pickMode === "name" ? "active" : ""}`.trim(),
      "aria-pressed": String(findPiecesState.pickMode === "name"),
      onclick: () => {
        findPiecesState.pickMode = findPiecesState.pickMode === "name" ? "none" : "name";
        actions.refresh();
      },
    },
    [
      el("span", { class: "material-symbols-rounded" }, ["colorize"]),
      el("span", {}, [
        findPiecesState.pickMode === "name"
          ? t("Edit.pickNameTextActive")
          : t("Edit.pickNameTextOnCanvas"),
      ]),
    ],
  );

  // 3. Detected pieces list
  const pieceRows = plan.pieces.map((piece, idx) => {
    const colorHex = PIECE_PALETTE[idx % PIECE_PALETTE.length];
    const checkbox = el("input", {
      type: "checkbox",
      class: "edit-find-piece-check",
      ...(piece.enabled ? { checked: "checked" } : {}),
    }) as HTMLInputElement;
    checkbox.checked = piece.enabled;
    checkbox.onchange = () => {
      piece.enabled = checkbox.checked;
      renderFindPiecesOverlay();
      actions.refresh();
      actions.refreshCanvas();
    };

    const nameInput = el("input", {
      type: "text",
      class: "edit-piece-rename edit-find-piece-name-input",
      value: piece.name,
      "aria-label": t("Edit.rename"),
    }) as HTMLInputElement;
    nameInput.onchange = () => {
      const next = Engine.paperSafeName(nameInput.value.trim());
      if (next) {
        piece.name = next;
        renderFindPiecesOverlay();
        actions.refreshCanvas();
      }
    };
    nameInput.onkeydown = (e) => e.stopPropagation();

    const badges: HTMLElement[] = [];
    if (piece.outlines.length > 1) {
      badges.push(
        el("span", { class: "edit-find-piece-badge" }, [`${piece.outlines.length} sizes`]),
      );
    }
    if (piece.grainline) {
      badges.push(
        el("span", { class: "edit-find-piece-badge" }, [t("Edit.grainlineDetected")]),
      );
    }
    if (piece.cutInfo) {
      badges.push(
        el("span", { class: "edit-find-piece-badge" }, [piece.cutInfo.raw]),
      );
    }
    if (piece.parentId) {
      badges.push(
        el("span", { class: "edit-find-piece-badge edit-find-piece-badge-warn" }, [
          t("Edit.nestedPieceBadge"),
        ]),
      );
    }
    if (piece.outlines.some((o) => o.bridgedGaps.length > 0)) {
      badges.push(
        el("span", { class: "edit-find-piece-badge edit-find-piece-badge-warn" }, [
          t("Edit.bridgedGapBadge"),
        ]),
      );
    }

    const rowActions: HTMLElement[] = [];
    if (piece.outlines.length > 1) {
      rowActions.push(
        el(
          "button",
          {
            type: "button",
            class: "btn-ghost icon-only edit-row-btn",
            title: t("Edit.splitPiece"),
            onclick: () => {
              findPiecesState.plan = Engine.splitPieceInPlan(plan, piece.id);
              renderFindPiecesOverlay();
              actions.refresh();
              actions.refreshCanvas();
            },
          },
          [el("span", { class: "material-symbols-rounded" }, ["call_split"])],
        ),
      );
    }
    if (plan.pieces.length > 1) {
      const nextPiece = plan.pieces[(idx + 1) % plan.pieces.length];
      rowActions.push(
        el(
          "button",
          {
            type: "button",
            class: "btn-ghost icon-only edit-row-btn",
            title: t("Edit.mergeIntoNext"),
            onclick: () => {
              findPiecesState.plan = Engine.mergePiecesInPlan(plan, piece.id, nextPiece.id);
              renderFindPiecesOverlay();
              actions.refresh();
              actions.refreshCanvas();
            },
          },
          [el("span", { class: "material-symbols-rounded" }, ["merge"])],
        ),
      );
    }

    return el(
      "div",
      {
        class: `edit-find-piece-row ${piece.enabled ? "" : "is-disabled"}`.trim(),
        onmouseenter: () => {
          findPiecesState.highlightedPieceId = piece.id;
          renderFindPiecesOverlay();
          actions.refreshCanvas();
        },
        onmouseleave: () => {
          if (findPiecesState.highlightedPieceId === piece.id) {
            findPiecesState.highlightedPieceId = null;
            renderFindPiecesOverlay();
            actions.refreshCanvas();
          }
        },
      },
      [
        el("div", { class: "edit-find-piece-row-main" }, [
          checkbox,
          el("span", {
            class: "edit-find-piece-swatch",
            style: `background-color: ${colorHex};`,
          }),
          nameInput,
          ...rowActions,
        ]),
        ...(badges.length > 0 ? [el("div", { class: "edit-find-piece-badges" }, badges)] : []),
      ],
    );
  });

  const statusMsg =
    plan.pieces.length === 0
      ? el("p", { class: "edit-drawer-hint edit-find-pieces-warn" }, [t("Edit.noClosedPieces")])
      : plan.confidence < 0.55
        ? el("p", { class: "edit-drawer-hint edit-find-pieces-warn" }, [t("Edit.lowConfidenceHint")])
        : el("p", { class: "edit-drawer-hint" }, [
            (t("Edit.foundPiecesCount") || "{n} pieces found").replace("{n}", String(plan.pieces.length)),
          ]);

  const applyLabel = (t("Edit.splitIntoPieces") || "Split into {n} pieces").replace(
    "{n}",
    String(enabledCount),
  );

  return el("div", { class: "edit-find-pieces-wizard" }, [
    statusMsg,
    el("div", { class: "edit-find-pieces-group" }, [
      el("span", { class: "edit-drawer-label" }, [t("Edit.cutLineStyles")]),
      el("div", { class: "edit-style-chips" }, styleChips),
      pickCutBtn,
    ]),
    ...(plan.textStyles.length > 0
      ? [
          el("div", { class: "edit-find-pieces-group" }, [
            el("span", { class: "edit-drawer-label" }, [t("Edit.nameTextStyle")]),
            el("div", { class: "edit-style-chips" }, textChips),
            pickNameBtn,
          ]),
        ]
      : []),
    el("div", { class: "edit-find-pieces-list" }, pieceRows),
    el("div", { class: "edit-find-pieces-footer" }, [
      el(
        "button",
        {
          type: "button",
          class: "btn-secondary",
          onclick: () => closeFindPiecesWizard(actions),
        },
        [t("Edit.cancel")],
      ),
      el(
        "button",
        {
          type: "button",
          class: "btn-primary",
          disabled: enabledCount === 0,
          onclick: () => applyFindPiecesWizard(actions),
        },
        [applyLabel],
      ),
    ]),
  ]);
}
