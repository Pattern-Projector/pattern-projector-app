/**
 * Choosing pieces on the fabric layout: each piece coloured on the canvas with how it's cut, a
 * tap on a piece to choose (leave it out, cut 1, a mirrored pair, on the fold, two on the fold),
 * and a tap on a straight side of a piece cut on the fold to make it the fold. A drag still moves
 * the piece.
 */
import { el, showToast } from "@/lib/dom";
import { t } from "@/lib/i18n";
import { anchoredPopover } from "@/components/anchored-popover";
import * as Engine from "./engine";
import { PIECE_PALETTE } from "./find-pieces";

const CUT_CHOICES: { value: Engine.CutChoice; key: string }[] = [
  { value: "skip", key: "Edit.cutSkip" },
  { value: "one", key: "Edit.cutOne" },
  { value: "pair", key: "Edit.cutPair" },
  { value: "fold", key: "Edit.cutFold" },
  { value: "pairFold", key: "Edit.cutPairFold" },
];

const cutLabel = (cut: Engine.CutChoice) => t(CUT_CHOICES.find((c) => c.value === cut)!.key);

const menu = anchoredPopover();

/** The piece just set to cut on the fold, whose fold line the next tap picks. */
let pickingFoldOf: string | null = null;

export function isChoosingPieces(): boolean {
  return Engine.settings.activeTool === "layout";
}

/** The piece a layer shows: itself, or the piece a copy was made from. */
function pieceOf(layer: paper.Layer): paper.Layer | null {
  if (!Engine.isLayoutCopy(layer)) return layer;
  return Engine.getLayoutPieces().find((l) => l.name === layer.data.layoutCopyOf) ?? null;
}

/** Draws each piece's colour, name and cut choice, and the fold of pieces cut on the fold. */
export function renderLayoutChoices(host: paper.Group | paper.Layer) {
  host.getItems({ match: (i: paper.Item) => !!i.data?.isLayoutChoice }).forEach((i) => i.remove());
  const scope = Engine.paperScope;
  if (!scope || !isChoosingPieces()) return;
  const zoom = Math.max(0.05, Engine.settings.zoom || 1);
  const mark = <T extends paper.Item>(item: T): T => {
    item.data = { isHelper: true, isLayoutChoice: true };
    host.addChild(item);
    return item;
  };
  const pieces = Engine.getLayoutPieces().filter((l) => l.visible !== false);
  const copies = scope.project.layers.filter((l) => Engine.isLayoutCopy(l));

  pieces.forEach((piece, idx) => {
    // Picking the fold: the lines that can be it.
    if (piece.name === pickingFoldOf) {
      for (const { a, b } of Engine.getFoldChoices(piece)) {
        const line = mark(new scope.Path.Line(a, b));
        line.strokeColor = new scope.Color(Engine.EDIT_ANNOTATION_COLOR);
        line.strokeColor.alpha = 0.5;
        line.strokeWidth = 7;
        line.strokeScaling = false;
      }
    }
    const cut = Engine.getCutChoice(piece);
    const left = cut === "skip";
    const color = left ? "#6b7280" : PIECE_PALETTE[idx % PIECE_PALETTE.length];
    const shapes = [piece, ...copies.filter((c) => c.data.layoutCopyOf === piece.name)];
    const halves = piece.getItems({ match: (i: paper.Item) => !!i.data?.isLayoutHalf });
    for (const outline of [...shapes, ...halves].map((root) => Engine.getPieceOutline(root))) {
      if (!outline) continue;
      const shape = mark(outline.clone({ insert: false, deep: false }) as paper.Path);
      shape.fillColor = new scope.Color(color);
      shape.fillColor.alpha = left ? 0.04 : 0.16;
      shape.strokeColor = new scope.Color(color);
      shape.strokeWidth = 2;
      shape.strokeScaling = false;
      shape.dashArray = left ? [6, 5] : [];
    }

    if (Engine.isCutOnFold(cut)) {
      const fold = Engine.getFoldEdge(piece);
      if (fold) {
        const line = mark(new scope.Path.Line(fold.a, fold.b));
        line.strokeColor = new scope.Color(Engine.EDIT_ANNOTATION_COLOR);
        line.strokeWidth = 5;
        line.strokeScaling = false;
        line.dashArray = [10, 6];
      }
    }

    const bounds = Engine.getLayerContentBounds(piece);
    if (!bounds) return;
    const size = Math.max(11, Math.min(28, 14 / zoom));
    mark(new scope.PointText({
      point: bounds.center,
      content: `${piece.name}\n${cutLabel(cut)}`,
      fillColor: new scope.Color(color),
      fontSize: size,
      fontFamily: "sans-serif",
      fontWeight: "bold",
      justification: "center",
    }));
  });
}

/**
 * The piece or copy pressed at a point while laying out: the one whose outline it's inside (the
 * one on top, where they overlap); otherwise the one with a line nearest, within `tolerance`.
 * Pieces can touch, so being inside one counts before being near another's edge.
 */
export function layoutLayerAt(pt: paper.Point, tolerance: number): paper.Layer | null {
  const layers = Engine.paperScope?.project.layers.filter((l) => l.name !== "Background" && Engine.isLayerVisible(l)) ?? [];
  for (let i = layers.length - 1; i >= 0; i--) {
    const layer = layers[i];
    const outlines = [layer, ...layer.getItems({ match: (it: paper.Item) => !!it.data?.isLayoutHalf })]
      .map((root) => Engine.getPieceOutline(root));
    if (outlines.some((o) => o?.contains(pt))) return layer;
    // No outline (nothing closed in it): its box.
    if (!outlines[0] && Engine.getLayerContentBounds(layer)?.contains(pt)) return layer;
  }
  let nearest: paper.Layer | null = null;
  let nearestDist = tolerance;
  for (const layer of layers) {
    for (const { path } of Engine.getPieceShapes(layer)) {
      const d = path.getNearestPoint(pt)?.getDistance(pt) ?? Infinity;
      if (d <= nearestDist) {
        nearest = layer;
        nearestDist = d;
      }
    }
  }
  return nearest;
}

/** The piece (or its copy, or its other half) at a point, as its piece. */
function pieceAt(pt: paper.Point): paper.Layer | null {
  const layer = layoutLayerAt(pt, 0);
  return layer ? pieceOf(layer) : null;
}

/**
 * A tap while choosing pieces. On a straight side of a piece cut on the fold, that side becomes
 * the fold; elsewhere on a piece, a menu of how to cut it opens at the tap. `onChange` runs after
 * a change (to redraw).
 */
export function handleLayoutChoiceTap(pt: paper.Point, zoom: number, at: { x: number; y: number }, onChange: () => void): boolean {
  if (!isChoosingPieces()) return false;
  menu.close();
  const picking = Engine.getLayoutPieces().find((l) => l.name === pickingFoldOf);
  if (pickingFoldOf) {
    pickingFoldOf = null;
    onChange();
  }
  // The fold just asked for: a line of that piece, wherever it's tapped (a little farther off is fine).
  if (picking && pickFold(picking, pt, 20 / Math.max(0.05, zoom), onChange)) return true;
  const piece = pieceAt(pt);
  if (!piece) return false;
  if (Engine.isCutOnFold(Engine.getCutChoice(piece)) && pickFold(piece, pt, 12 / Math.max(0.05, zoom), onChange)) return true;

  const current = Engine.getCutChoice(piece);
  const choose = (cut: Engine.CutChoice) => {
    menu.close();
    if (cut === current) return;
    Engine.pushHistory(t("Edit.historyCutChoice"));
    Engine.setCutChoice(piece, cut);
    Engine.syncLayoutCopies();
    // Left out: off the fabric straight away.
    if (cut === "skip") Engine.moveOffFabric(piece);
    Engine.saveSettings();
    // On the fold: the next tap picks which line the fold is.
    if (Engine.isCutOnFold(cut)) {
      pickingFoldOf = piece.name;
      showToast(t("Edit.pickFold").replace("{name}", piece.name), 5000);
    }
    onChange();
  };
  const items = CUT_CHOICES.map(({ value, key }) =>
    el("div", {
      class: `dropdown-item ${value === current ? "active" : ""}`.trim(),
      role: "menuitemradio",
      "aria-checked": String(value === current),
      tabindex: "0",
      "data-cut": value,
      onclick: () => choose(value),
      onkeydown: (e: KeyboardEvent) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          choose(value);
        }
      },
    }, [t(key)]),
  );
  const popover = el("div", { class: "dropdown-menu layout-cut-menu", role: "menu", "aria-label": piece.name }, [
    el("div", { class: "layout-cut-menu-title" }, [piece.name]),
    ...items,
  ]);
  menu.show(popover, at, () => {});
  (items.find((i) => i.classList.contains("active")) ?? items[0]).focus();
  return true;
}

/** Makes the line of `piece` at `pt` its fold (a change in the history). False with no straight line there. */
function pickFold(piece: paper.Layer, pt: paper.Point, tolerance: number, onChange: () => void): boolean {
  Engine.pushHistory(t("Edit.historyFoldSide"));
  if (!Engine.setFoldEdgeAt(piece, pt, tolerance)) return false;
  Engine.syncLayoutCopies();
  Engine.saveSettings();
  onChange();
  return true;
}

export function closeLayoutChoiceMenu() {
  menu.close();
  pickingFoldOf = null;
}
