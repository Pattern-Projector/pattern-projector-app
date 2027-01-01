/** The select tool: what a press picks, and what a drag from there moves. */
import * as Engine from "@/views/edit/engine";
import { layoutLayerAt } from "@/views/edit/layout-pieces";
import type { Drag, Press, ToolContext } from "../drag";
import { distanceTo, findStampAtPoint, isBendable, lineTolerance, nearestItemAt, pathAt, pickTolerance } from "../hit-test";
import { letGoOfPicked } from "./let-go";
import { panDrag } from "./pan";
import { boxDrag, lassoDrag } from "./selection-shape";
import { writeDrag } from "./text";
import { itemsDrag, piecesDrag, pressItem } from "./transform";

/** Select: a whole piece picked, to move or turn (rather than lines of it). */
function pickPiece(ctx: ToolContext, layer: paper.Layer) {
  Engine.paperScope?.project.deselectAll();
  Engine.setActiveGrainlineItem(null);
  Engine.setActiveStampItem(null);
  Engine.setActiveSeamAllowancePath(null, -1);
  Engine.setPickedPath(null);
  layer.activate();
  Engine.settings.activeLayerName = layer.name;
  Engine.setPiecePicked(true);
  Engine.clearPathHandles();
  Engine.updateLayoutSelectionBoxes();
  ctx.deps.onPiecePicked?.(layer);
  ctx.redraw();
}

/** Lets go of everything picked, and stops picking more than one. */
function letGoOfEverything(ctx: ToolContext) {
  if (!Engine.paperScope) return;
  Engine.setSelectMore(false);
  letGoOfPicked(ctx);
}

/**
 * Style: a tap on a line or text picks all the lines or texts drawn like it, in every piece
 * (Select more or Shift adds another style). A drag pans, and a press on what's picked moves it.
 */
function pickStyleAt(ctx: ToolContext, e: PointerEvent, pt: paper.Point): Press {
  if (!Engine.paperScope) return null;
  const layers = Engine.paperScope.project.layers.filter(
    (l) => l.name !== "Background" && Engine.isLayerVisible(l),
  );
  const hit = nearestItemAt(pt, pickTolerance(e), (i) => i.name !== "fabricBoundary" && Engine.styleKeyOf(i) !== null);
  if (!hit) {
    letGoOfEverything(ctx);
    return panDrag(ctx, e);
  }
  const picked = hit;
  const additive = e.shiftKey || Engine.isSelectMore();
  if (picked.selected && !additive) return itemsDrag(ctx, e);
  return panDrag(ctx, e, () => {
    Engine.setPiecePicked(false);
    Engine.setActiveGrainlineItem(null);
    Engine.setActiveStampItem(null);
    Engine.pickStyleOf(layers, picked, additive);
    if (Engine.paperScope!.project.selectedItems.length === 0) Engine.setSelectMore(false);
    Engine.setPickedPath(null);
    Engine.clearPathHandles();
    Engine.updateLayoutSelectionBoxes();
    ctx.redraw();
  });
}

/** Whether an item can be picked on its own: part of the pattern, not of what's drawn over it. */
function isPickable(item: paper.Item): boolean {
  if (item.name === "fabricBoundary" || Engine.isSetAside(item) || Engine.isHeldLine(item)) return false;
  for (let at: paper.Item | null = item; at; at = at.parent) if (at.data?.isHelper) return false;
  return true;
}

/**
 * Rectangle and lasso: Shift-click (or a tap with Select more) lets go of the line, text or mark there, or picks it
 * too if it wasn't picked. A miss leaves what's picked as it is.
 */
function togglePickedAt(ctx: ToolContext, e: PointerEvent, pt: paper.Point) {
  const tolerance = pickTolerance(e);
  const hit = nearestItemAt(pt, tolerance, (i) => {
    if (!isPickable(i)) return false;
    // Inside a filled shape that isn't picked is a miss: it can be the page behind the lines.
    return i.selected || (i.className !== "Path" && i.className !== "CompoundPath") || distanceTo(i as paper.PathItem, pt) <= tolerance;
  });
  if (!hit) return;
  let whole = hit;
  for (let at: paper.Item | null = hit; at; at = at.parent) if (at.data?.isGrainline || at.data?.isStamp) whole = at;
  Engine.setPiecePicked(false);
  Engine.setActiveGrainlineItem(null);
  Engine.setActiveStampItem(null);
  Engine.setPickedPath(null);
  whole.selected = !whole.selected;
  if (Engine.paperScope!.project.selectedItems.length === 0) Engine.setSelectMore(false);
  Engine.clearPathHandles();
  Engine.updateLayoutSelectionBoxes();
  ctx.redraw();
}

export function pressSelect(ctx: ToolContext, e: PointerEvent, pt: paper.Point, isSecondTap: () => boolean): Press {
  const { deps } = ctx;
  const s = Engine.settings;
  if (!Engine.paperScope) return null;

  /** A press on a piece: a picked one is dragged (a tap lets go of it), and a tap picks another. */
  const pressPiece = (layer: paper.Layer): Drag => {
    if (Engine.isPiecePicked() && layer === Engine.paperScope!.project.activeLayer) {
      return piecesDrag(ctx, e, { onStill: () => letGoOfPicked(ctx) });
    }
    return panDrag(ctx, e, () => {
      layer.activate();
      s.activeLayerName = layer.name;
      pickPiece(ctx, layer);
    });
  };

  if (s.selectTool === "lasso") return lassoDrag(ctx, e, pt, (up) => togglePickedAt(ctx, up, pt));
  if (s.selectTool === "rect") return boxDrag(ctx, e, pt, (up) => togglePickedAt(ctx, up, pt));
  if (s.selectTool === "style") return pickStyleAt(ctx, e, pt);

  const shownLayers = Engine.paperScope.project.layers.filter(
    l => l.name !== 'Background' && Engine.isLayerVisible(l)
  );

  let hitItem: paper.Item | null = null;
  let hitLayer: paper.Layer | null = null;
  const selectTolerance = pickTolerance(e);

  const isDoubleTap = isSecondTap();

  // On a fabric: a tap on a copy picks it (with Shift, it's added to those picked, or taken out), a press on a
  // picked one moves all that are, and a tap anywhere else on the fabric's page or its tab picks the fabric. A drag pans.
  const copy = layoutLayerAt(pt, selectTolerance, true);
  const fabricHit = copy ? null : Engine.fabricPageAt(pt, s.zoom);
  if (copy || fabricHit) {
    Engine.paperScope.project.deselectAll();
    Engine.setPiecePicked(false);
    Engine.clearPathHandles();
    const additive = e.shiftKey || Engine.isSelectMore();
    const pick = () => {
      Engine.setPickedPath(null);
      Engine.setActiveStampItem(null);
      Engine.setActiveGrainlineItem(null);
      if (copy && additive) Engine.toggleSelectedCopy(copy);
      else Engine.setSelectedCopy(copy);
      if (Engine.getSelectedCopies().length === 0) Engine.setSelectMore(false);
      Engine.setSelectedFabric(copy ? (copy.data.layoutFabric as string) : fabricHit!.id);
      Engine.updateLayoutSelectionBoxes();
      if (!copy && fabricHit) deps.onFabricPicked?.();
      ctx.redraw();
    };
    const picked = Engine.getSelectedCopies();
    if (copy && !additive && picked.includes(copy)) {
      // A tap on one of several picks only it.
      return piecesDrag(ctx, e, { copies: true, onStill: picked.length > 1 ? pick : undefined });
    }
    // A miss while picking several doesn't let go of them.
    return panDrag(ctx, e, !copy && additive && picked.length > 0 ? undefined : pick);
  }
  // Off the fabrics: what was picked on them is let go.
  if (Engine.getSelectedCopies().length > 0 || Engine.getSelectedFabric()) {
    Engine.setSelectedCopy(null);
    Engine.setSelectedFabric(null);
    Engine.updateLayoutSelectionBoxes();
    deps.refreshUI?.();
  }

  // A line picked on its own: a press on it again moves just it, even where another's nearer.
  const picked = Engine.getPickedPath();
  if (picked && !isDoubleTap && pathAt(pt, lineTolerance(e)) === picked) {
    Engine.paperScope.project.deselectAll();
    picked.selected = true;
    Engine.updateLayoutSelectionBoxes();
    deps.renderDrawings();
    return itemsDrag(ctx, e);
  }

  const clickedStamp = findStampAtPoint(pt, selectTolerance);
  if (clickedStamp) {
    const selectStamp = () => {
      Engine.paperScope!.project.deselectAll();
      clickedStamp.selected = true;
      Engine.setActiveStampItem(clickedStamp);
      Engine.clearPathHandles();
      Engine.updateLayoutSelectionBoxes();
      ctx.redraw();
    };
    return pressItem(ctx, e, clickedStamp.selected, selectStamp);
  }

  for (let i = shownLayers.length - 1; i >= 0; i--) {
    const ly = shownLayers[i];
    const hit = ly.hitTest(pt, {
      fill: true,
      stroke: true,
      segments: true,
      tolerance: selectTolerance,
      match: (h: paper.HitResult) => h.item?.name !== 'fabricBoundary' && !h.item?.data?.isHelper
    });
    if (hit && hit.item) {
      hitItem = hit.item;
      hitLayer = ly;
      break;
    }
  }

  // Fallback: check if tap is inside the content bounds of any visible group
  if (!hitLayer) {
    for (let i = shownLayers.length - 1; i >= 0; i--) {
      const ly = shownLayers[i];
      const bounds = Engine.getLayerContentBounds(ly);
      if (bounds && bounds.contains(pt)) {
        hitLayer = ly;
        break;
      }
    }
  }

  if (hitLayer) {
    // Double-click on a text: write in it, on the pattern. Only right on it: a small
    // label next to a line mustn't get in the way of picking the line.
    if (isDoubleTap && hitItem?.className === 'PointText' && hitItem.bounds.contains(pt)) {
      Engine.paperScope.project.deselectAll();
      hitItem.selected = true;
      Engine.updateLayoutSelectionBoxes();
      deps.renderDrawings();
      return writeDrag(ctx, hitItem as paper.PointText);
    }

    // Double-click (or double-tap) on a piece: all of it, to move or turn.
    if (isDoubleTap) {
      const layer = pathAt(pt, lineTolerance(e))?.layer || hitLayer;
      const alreadyPicked = Engine.isPiecePicked() && layer === Engine.paperScope.project.activeLayer;
      pickPiece(ctx, layer as paper.Layer);
      return alreadyPicked ? piecesDrag(ctx, e) : null;
    }

    // A press on a line: that line on its own, to move or turn (the nearest line, in
    // whichever piece it's in). With Shift, it's added to what's picked, or taken out.
    const line = pathAt(pt, lineTolerance(e));
    if (line && isBendable(line) && distanceTo(line, pt) <= lineTolerance(e)) {
      const additive = e.shiftKey || Engine.isSelectMore();
      const selectLine = () => {
        hitLayer!.activate();
        s.activeLayerName = hitLayer!.name;
        Engine.setPiecePicked(false);
        Engine.setActiveGrainlineItem(null);
        Engine.setActiveStampItem(null);
        if (additive) {
          line.selected = !line.selected;
        } else if (!line.selected) {
          Engine.paperScope!.project.deselectAll();
          line.selected = true;
        }
        const lines = Engine.paperScope!.project.selectedItems.filter((i) => i.className === "Path" && !i.data?.isHelper);
        if (Engine.paperScope!.project.selectedItems.length === 0) Engine.setSelectMore(false);
        Engine.setPickedPath(lines.length === 1 && line.selected ? line : null);
        Engine.clearPathHandles();
        Engine.updateLayoutSelectionBoxes();
        if (!additive) deps.onPiecePicked?.(hitLayer!);
        ctx.redraw();
      };
      return pressItem(ctx, e, line.selected && !additive, selectLine);
    }

    if (hitItem) {
      let target = hitItem;
      let gl: paper.Item | null = hitItem;
      while (gl && !gl.data?.isGrainline && !gl.data?.isStamp && gl.parent && gl.parent.className !== 'Layer') {
        gl = gl.parent;
      }
      let pickSingleItem = false;
      if (gl && gl.data?.isGrainline) {
        target = gl;
        pickSingleItem = true;
      } else if (gl && gl.data?.isStamp) {
        target = gl;
        pickSingleItem = true;
      } else if (target.className === 'PointText') {
        pickSingleItem = true;
      }

      if (pickSingleItem) {
        const additive = e.shiftKey || Engine.isSelectMore();
        const selectTarget = () => {
          hitLayer!.activate();
          s.activeLayerName = hitLayer!.name;
          if (target.data?.isGrainline) {
            Engine.setActiveGrainlineItem(target as paper.Group);
            if (target.data.grainlineArrows) {
              Engine.settings.grainlineArrows = target.data.grainlineArrows;
            }
          } else if (target.data?.isStamp) {
            Engine.setActiveStampItem(target);
          }
          Engine.setPiecePicked(false);
          if (additive) {
            target.selected = !target.selected;
          } else if (!target.selected) {
            Engine.paperScope!.project.deselectAll();
            target.selected = true;
          }
          if (Engine.paperScope!.project.selectedItems.length === 0) Engine.setSelectMore(false);
          Engine.clearPathHandles();
          Engine.updateLayoutSelectionBoxes();
          if (!additive) deps.onPiecePicked?.(hitLayer!);
          ctx.redraw();
        };
        return pressItem(ctx, e, target.selected && !additive, selectTarget);
      } else {
        // Anything else of the piece's (its seam allowance, a notch): the piece.
        return pressPiece(hitLayer);
      }
    } else {
      // Inside a piece, off its lines: the piece.
      return pressPiece(hitLayer);
    }
  } else {
    // Clicked empty canvas: deselect and pan canvas
    letGoOfEverything(ctx);
    return panDrag(ctx, e);
  }
}
