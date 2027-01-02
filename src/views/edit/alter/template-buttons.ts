/**
 * A template's Move, Turn and two Flip buttons, in a row above it while it's being put on the
 * piece (the bust adjustment's, the bicep adjustment's). Their presses are in
 * views/edit/alterations/template.ts.
 */
import * as Engine from "@/views/edit/engine";
import { clearViewArea } from "./utils";

/**
 * Draws the buttons above `box` (the template), or just under the toolbar when its top is under it or off screen. `raised` leaves
 * room for a mark's name above the box, in screen pixels. With two templates, `other` is the other one's box, and `second` says
 * it's the second one's buttons: they go below their template where above would cover the other, or its buttons.
 */
export function drawTemplateButtons(group: paper.Group, box: paper.Rectangle, raised = 0, { other, second = false }: { other?: paper.Rectangle; second?: boolean } = {}) {
  const scope = Engine.paperScope!;
  const zoom = Engine.settings?.zoom || 1;
  const { r, y: above, spacing } = Engine.topButtonRow(box, zoom);
  const clear = clearViewArea() ?? box;
  const step = spacing * 2;
  const top = Math.max(above - raised / zoom, clear.top + r + 4 / zoom);
  const x = Math.min(Math.max(box.center.x, clear.left + step * 1.5 + r), clear.right - step * 1.5 - r);
  const half = new scope.Size(step * 1.5 + r, r);
  const row = (y: number) => new scope.Rectangle(x - half.width, y - half.height, half.width * 2, half.height * 2);
  const drawn = group.children.filter((c) => c.data?.isTemplateMove || c.data?.isTemplateTurn || c.data?.isTemplateFlip).map((c) => c.bounds);
  const covers = (y: number, taken: paper.Rectangle[]) => taken.some((t) => t.intersects(row(y)));
  const below = box.bottom + (box.top - above) + raised / zoom;
  let y = top;
  if (covers(top, other ? [...drawn, other] : drawn)) {
    if (!covers(below, other ? [...drawn, other] : drawn) && below + r < clear.bottom) y = below;
    // No room there: at least clear of the other's buttons, just under them.
    else if (covers(top, drawn)) y = Math.max(...drawn.map((b) => b.bottom)) + r + 4 / zoom;
  }
  const data = { isHelper: true, isSecondTemplate: second };
  Engine.drawMoveButton(group, new scope.Point(x - step * 1.5, y), zoom, { ...data, isTemplateMove: true });
  Engine.drawTurnButton(group, new scope.Point(x - step * 0.5, y), zoom, { ...data, isTemplateTurn: true });
  Engine.drawFlipButton(group, new scope.Point(x + step * 0.5, y), zoom, { ...data, isTemplateFlip: true });
  Engine.drawFlipButton(group, new scope.Point(x + step * 1.5, y), zoom, { ...data, isTemplateFlip: true, flipUpAndDown: true }, true);
}
