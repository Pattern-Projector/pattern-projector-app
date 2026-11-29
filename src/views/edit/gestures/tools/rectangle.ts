/** Rectangle: a drag draws one, and a tap makes one the size showing in the toolbar. */
import * as Engine from "@/views/edit/engine";
import type { Drag, ToolContext } from "../drag";

/** Shows a size (in pattern units) in the toolbar's width and height. */
export function showRectangleSize(width: number, height: number) {
  const s = Engine.settings;
  const ppi = (s.rectangleUnit || "in") === "in" ? 96 : 96 / 2.54;
  s.rectangleWidth = (width / ppi).toFixed(2);
  s.rectangleHeight = (height / ppi).toFixed(2);
}

function addRectangle(from: paper.Point, to: paper.Point) {
  const scope = Engine.paperScope!;
  Engine.pushHistory();
  const rect = new scope.Path.Rectangle(
    new scope.Point(Math.min(from.x, to.x), Math.min(from.y, to.y)),
    new scope.Point(Math.max(from.x, to.x), Math.max(from.y, to.y)),
  );
  rect.strokeColor = new scope.Color(Engine.EDIT_ANNOTATION_COLOR);
  rect.strokeScaling = false;
  rect.data = { isRectangle: true, drawn: true };
  rect.strokeWidth = Engine.drawnLineWidth(Engine.settings.zoom);
  rect.name = "Rectangle";

  Engine.getActiveLayer()?.addChild(rect);
  scope.project.deselectAll();
  rect.selected = true;
  Engine.setActiveRectangleItem(rect);
  showRectangleSize(rect.bounds.width, rect.bounds.height);
  Engine.saveSettings();
}

export function drawRectangle(ctx: ToolContext, start: paper.Point): Drag {
  Engine.paperScope!.project.deselectAll();
  Engine.setActiveRectangleItem(null);
  Engine.clearLayoutSelectionBoxes();
  ctx.redraw();

  return {
    cancelsOnKey: true,
    move: (_e, pt) => {
      ctx.magnifier.hideMagnifier();
      Engine.renderLiveRectanglePreview(start, pt);
      showRectangleSize(Math.abs(pt.x - start.x), Math.abs(pt.y - start.y));
      ctx.deps.renderDrawings();
    },
    end: (_e, pt) => {
      Engine.clearLiveRectanglePreview();
      if (pt.getDistance(start) > 6 / Engine.settings.zoom) {
        addRectangle(start, pt);
      } else {
        // A tap: one the size showing in the toolbar, centred there (as in the project view).
        Engine.createRectangle(undefined, undefined, undefined, start);
        Engine.updateLayoutSelectionBoxes();
      }
      ctx.redraw();
    },
    cancel: () => {
      Engine.clearLiveRectanglePreview();
      ctx.deps.renderDrawings();
    },
  };
}
