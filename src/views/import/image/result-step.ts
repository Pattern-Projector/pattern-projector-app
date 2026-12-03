/**
 * The Enhance step's workspace: the straightened photo as it will be saved, with the clean-up
 * applied, drawn in the canvas. The frame round it moves with the zoom.
 */
import { el } from "@/lib/dom";
import { t } from "@/lib/i18n";
import { cropRect } from "@/lib/image-unwarp";
import type { Rect } from "@/lib/photo-gl";
import { ensureResult, inView } from "./session";
import type { StepEnv } from "./step-env";

export function renderResultStep(env: StepEnv) {
  const { s, body, gl, cleanups, setUpZoom, getFitBox, setStatus } = env;
  const frame = el("div", { class: "image-import-result" });
  const zoomWrapper = el("div", {
    class: "image-import-zoom-wrapper",
  }, [frame]);
  if (gl) {
    body.appendChild(gl.canvas);
    // Blank until the result's ready (not the photo from Calibrate).
    gl.drawResult({ x: 0, y: 0, w: 0, h: 0 }, null);
  }
  body.appendChild(zoomWrapper);

  // What's shown: the result's place before zooming, and the part of it (when cropped).
  let shown: { box: Rect; crop: Rect | null } | null = null;
  const wsState = {
    zoomScale: s.zoomScale,
    panX: s.panX,
    panY: s.panY,
    isPanning: false,
  };

  const updateTransform = () => {
    zoomWrapper.style.transform = `translate(${wsState.panX}px, ${wsState.panY}px) scale(${wsState.zoomScale})`;
    s.panX = wsState.panX;
    s.panY = wsState.panY;
    s.zoomScale = wsState.zoomScale;
    if (gl && shown) gl.drawResult(inView(shown.box, wsState), shown.crop);
  };
  setUpZoom(wsState, updateTransform);

  let resultSize: { width: number; height: number } | null = null;
  const layout = () => {
    if (!resultSize || !shown) return;
    const r = body.getBoundingClientRect();
    gl?.resize(r.width, r.height);
    shown.box = getFitBox(resultSize);
    const { x, y, w, h } = shown.box;
    Object.assign(frame.style, { left: `${x}px`, top: `${y}px`, width: `${w}px`, height: `${h}px` });
    updateTransform();
  };

  (async () => {
    try {
      const plan = await ensureResult(s, setStatus);
      setStatus(null);
      const crop = s.enhance.cropToGrid ? cropRect(plan) : null;
      resultSize = crop ? { width: crop.w, height: crop.h } : { width: plan.pixelW, height: plan.pixelH };
      shown = { box: { x: 0, y: 0, w: 0, h: 0 }, crop };
      layout();
    } catch (err) {
      console.error("Couldn't straighten the photo", err);
      setStatus(null);
      frame.remove();
      gl?.canvas.remove();
      body.appendChild(el("p", { class: "image-import-error" }, [t(gl ? "ImageImport.failed" : "ImageImport.noWebgl")]));
    }
  })();
  const ro = new ResizeObserver(() => layout());
  ro.observe(body);
  cleanups.push(() => ro.disconnect());
}
