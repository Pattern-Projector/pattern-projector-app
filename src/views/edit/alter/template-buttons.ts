/**
 * A template's Move, Turn and two Flip buttons, in a row above it while it's being put on the
 * piece (the bust adjustment's, the bicep adjustment's). Their presses are in
 * views/edit/alterations/template.ts.
 */
import * as Engine from "@/views/edit/engine";
import { clearViewArea } from "./utils";

/** Draws the buttons above `box` (the template), or just under the toolbar when its top is under it or off screen. `raised` leaves room for a mark's name above the box, in screen pixels. */
export function drawTemplateButtons(group: paper.Group, box: paper.Rectangle, raised = 0) {
  const scope = Engine.paperScope!;
  const zoom = Engine.settings?.zoom || 1;
  const { r, y: above, spacing } = Engine.topButtonRow(box, zoom);
  const clear = clearViewArea() ?? box;
  const step = spacing * 2;
  const y = Math.max(above - raised / zoom, clear.top + r + 4 / zoom);
  const x = Math.min(Math.max(box.center.x, clear.left + step * 1.5 + r), clear.right - step * 1.5 - r);
  Engine.drawMoveButton(group, new scope.Point(x - step * 1.5, y), zoom, { isHelper: true, isTemplateMove: true });
  Engine.drawTurnButton(group, new scope.Point(x - step * 0.5, y), zoom, { isHelper: true, isTemplateTurn: true });
  Engine.drawFlipButton(group, new scope.Point(x + step * 0.5, y), zoom, { isHelper: true, isTemplateFlip: true });
  Engine.drawFlipButton(group, new scope.Point(x + step * 1.5, y), zoom, { isHelper: true, isTemplateFlip: true, flipUpAndDown: true }, true);
}
