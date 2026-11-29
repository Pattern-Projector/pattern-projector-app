import * as Engine from "@/views/edit/engine";
import type { ToolContext } from "../drag";

/** Lets go of the piece, lines or items picked, on the canvas and in the toolbar. */
export function letGoOfPicked(ctx: ToolContext) {
  Engine.setPiecePicked(false);
  Engine.paperScope?.project.deselectAll();
  Engine.clearPathHandles();
  Engine.clearLayoutSelectionBoxes();
  Engine.setActiveGrainlineItem(null);
  Engine.setActiveStampItem(null);
  Engine.setActiveSeamAllowancePath(null, -1);
  ctx.redraw();
}
