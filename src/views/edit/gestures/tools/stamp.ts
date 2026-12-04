/** The stamp tool: a press on a stamp picks it; elsewhere it puts one down, which can be dragged. */
import * as Engine from "@/views/edit/engine";
import type { Press, ToolContext } from "../drag";
import { findStampAtPoint, handleTolerance, outermostGroupOf } from "../hit-test";
import { itemsDrag, pressItem } from "./transform";

/** Puts a stamp down at a point, and picks it. */
export function placeStampAt(ctx: ToolContext, pt: paper.Point, iconName?: string): paper.Group | null {
  if (!Engine.paperScope || !Engine.paperScope.project) return null;
  const s = Engine.settings;

  const icon = iconName || s.currentStampIcon || "svg-buttonhole";
  Engine.pushHistory();

  const hit = Engine.paperScope.project.hitTest(pt, {
    fill: true,
    stroke: true,
    tolerance: 20,
    match: (h: paper.HitResult) => !h.item?.data?.isHelper && !h.item?.data?.isStamp,
  });
  const targetGroup = outermostGroupOf(hit?.item);

  const stampGroup = new Engine.paperScope.Group();
  // The same size and way round as the last stamp that was resized or turned.
  const size = s.stampSize || Engine.DEFAULT_STAMP_SIZE;
  const rotation = s.stampRotation || 0;
  stampGroup.data = { isStamp: true, icon, size, rotation };

  Engine.drawStampMarks(stampGroup, icon, pt, size);
  if (rotation) stampGroup.rotate(rotation, pt);

  if (targetGroup) {
    targetGroup.addChild(stampGroup);
  }
  Engine.paperScope.project.deselectAll();
  stampGroup.selected = true;
  Engine.setActiveStampItem(stampGroup);
  Engine.saveSettings();
  Engine.updateLayoutSelectionBoxes();
  ctx.redraw();
  return stampGroup;
}

export function pressStamp(ctx: ToolContext, e: PointerEvent, pt: paper.Point): Press {
  if (!Engine.paperScope) return null;
  // First check if clicking an existing stamp to select and drag it
  const stampTolerance = handleTolerance(e);
  const existingStamp = findStampAtPoint(pt, stampTolerance);
  if (existingStamp) {
    const selectStamp = () => {
      Engine.paperScope!.project.deselectAll();
      existingStamp.selected = true;
      Engine.setActiveStampItem(existingStamp);
      Engine.updateLayoutSelectionBoxes();
      ctx.redraw();
    };
    return pressItem(ctx, e, existingStamp.selected, selectStamp);
  }

  // Clicked canvas: place stamp and allow immediate dragging
  return placeStampAt(ctx, pt) ? itemsDrag(ctx, e) : null;
}
