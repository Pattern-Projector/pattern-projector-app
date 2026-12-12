/** The loupe that shows what's under the finger or pointer, magnified. */
import { drawMagnified, getMagnifierPosition, loupeSize } from "@/lib/magnifier";
import * as Engine from "@/views/edit/engine";
import type { EditGestureDeps } from "./context";

export function createGestureMagnifier(deps: EditGestureDeps) {
  /** Where the loupe last looked, to draw it again when the view pans under a still pointer. */
  let loupeAt: Pick<PointerEvent, "clientX" | "clientY" | "pointerType"> | null = null;

  const updateMagnifier = (e: Pick<PointerEvent, "clientX" | "clientY" | "pointerType">) => {
    if (!deps.magnifier || !deps.magCanvas || !deps.canvas) return;
    loupeAt = { clientX: e.clientX, clientY: e.clientY, pointerType: e.pointerType };
    const { magnifier, magCanvas, canvas } = deps;
    const magSize = loupeSize(e.pointerType, Engine.settings.activeTool === "trace");
    magnifier.style.display = "block";
    magnifier.style.width = `${magSize}px`;
    magnifier.style.height = `${magSize}px`;

    const magPos = deps.callout
      ? deps.callout.place(e.clientX, e.clientY, magSize, { pointerType: e.pointerType, element: magnifier })
      : getMagnifierPosition({ cursorX: e.clientX, cursorY: e.clientY, magWidth: magSize, magHeight: magSize });
    magnifier.style.left = `${magPos.left}px`;
    magnifier.style.top = `${magPos.top}px`;

    Engine.drawWithoutPointMarkers(() => drawMagnified(canvas, magCanvas, magSize, e.clientX, e.clientY, 2.5));

    if (deps.callout) {
      deps.callout.update(e.clientX, e.clientY, magPos.left, magPos.top, magSize, 2.5);
    }
  };

  /** The view panned or zoomed: what the loupe shows moved with it. */
  const refreshMagnifier = () => {
    if (!loupeAt || deps.magnifier?.style.display !== "block") return;
    Engine.paperScope?.view.update();
    updateMagnifier(loupeAt);
  };

  const hideMagnifier = () => {
    loupeAt = null;
    if (deps.magnifier) {
      deps.magnifier.style.display = "none";
    }
    if (deps.callout) {
      deps.callout.hide();
    }
  };

  return { updateMagnifier, refreshMagnifier, hideMagnifier };
}
