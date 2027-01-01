import * as Engine from "@/views/project/engine";
import * as PrepEngine from "@/views/import/engine";
import { getStitchedDimensions } from "./rendering";
import { writeMarkingsToSvgEl } from "./edits";
import type { ProjectDOM } from "./types";
import { readPages, showPatternPage } from "@/lib/svg-pages";

/** What these need of the view: the pattern, its copy in the magnifier, and the WebGL drawing of it. */
type PatternDOM = Pick<ProjectDOM, "patternLayer" | "magContent" | "webglRenderer">;

/** The svg's `viewBox` as [minX, minY, width, height], if it has one. */
function readViewBox(svgEl: SVGSVGElement): [number, number, number, number] | null {
  const vbAttr = svgEl.getAttribute("viewBox");
  if (!vbAttr) return null;
  const parts = vbAttr.split(/[\s,]+/).map(Number);
  return parts.length === 4 && parts.every((n) => !isNaN(n)) ? [parts[0], parts[1], parts[2], parts[3]] : null;
}

/**
 * The pattern as an svg with what's drafted on it written in, for saving and exporting. Its viewBox
 * is the pattern's page, or with `everyPage`, the fabrics laid out beside it too (for a PDF).
 */
export function getProjectSvgWithAnnotations(dom: PatternDOM, { everyPage = false } = {}): string {
  const originalSvg = dom.patternLayer.querySelector("svg");
  if (!originalSvg) return "";

  const svgEl = originalSvg.cloneNode(true) as SVGSVGElement;
  svgEl.querySelectorAll(".drafting-annotations").forEach((el) => el.remove());

  const { totalW, totalH } = getStitchedDimensions();
  let vbMinX = 0;
  let vbMinY = 0;
  let vbW = totalW || 1000;
  let vbH = totalH || 800;

  const viewBox = readViewBox(svgEl);
  if (viewBox) [vbMinX, vbMinY, vbW, vbH] = viewBox;

  const scaleX = totalW > 0 ? vbW / totalW : 1;
  const scaleY = totalH > 0 ? vbH / totalH : 1;

  const { minX, minY, maxX, maxY } = writeMarkingsToSvgEl(document, svgEl, {
    rectangles: Engine.settings.rectangles,
    draftingLines: Engine.settings.draftingLines,
    draftingTexts: Engine.settings.draftingTexts,
  }, { totalW, totalH });

  const fmtIn = (n: number) => `${+n.toFixed(6)}in`;
  const newVbW = maxX - minX;
  const newVbH = maxY - minY;
  if (minX < vbMinX || minY < vbMinY || maxX > vbMinX + vbW || maxY > vbMinY + vbH) {
    svgEl.setAttribute("viewBox", `${minX} ${minY} ${newVbW} ${newVbH}`);
    svgEl.setAttribute("width", fmtIn((newVbW / scaleX) / 96));
    svgEl.setAttribute("height", fmtIn((newVbH / scaleY) / 96));
  } else {
    const realUnit = /^[\d.]+\s*(in|mm|cm|pt|pc)$/i;
    if (!realUnit.test(svgEl.getAttribute("width") ?? "") || !realUnit.test(svgEl.getAttribute("height") ?? "")) {
      svgEl.setAttribute("width", fmtIn((vbW / scaleX) / 96));
      svgEl.setAttribute("height", fmtIn((vbH / scaleY) / 96));
    }
  }

  if (!everyPage) showPatternPage(svgEl);

  let svgContent = "";
  try {
    const serializer = new XMLSerializer();
    svgContent = serializer.serializeToString(svgEl);
  } catch (e) {
    console.error("XMLSerializer failed, falling back to innerHTML", e);
  }

  if (!svgContent || svgContent === "undefined") {
    svgContent = dom.patternLayer.innerHTML;
  }

  if (svgContent && !svgContent.includes('xmlns="http://www.w3.org/2000/svg"')) {
    svgContent = svgContent.replace('<svg', '<svg xmlns="http://www.w3.org/2000/svg"');
  }

  return svgContent;
}

/**
 * Grows the pattern's page to take in what's drafted off its edge (and moves everything over
 * if it went off the top or left), so nothing's cut off when it's saved.
 */
export function applyDraftedBoundsToPatternLayer(dom: PatternDOM) {
  const svgEl = dom.patternLayer.querySelector("svg") as SVGSVGElement | null;
  // With fabrics laid out beside it, what's drawn is measured from the pages, which stay as they are.
  if (!svgEl || readPages(svgEl).length) return;

  const { totalW: currentW, totalH: currentH } = getStitchedDimensions();
  let baseMinX = Number(svgEl.getAttribute("data-base-min-x"));
  let baseMinY = Number(svgEl.getAttribute("data-base-min-y"));
  let baseVbW = Number(svgEl.getAttribute("data-base-vb-w"));
  let baseVbH = Number(svgEl.getAttribute("data-base-vb-h"));
  let baseW = Number(svgEl.getAttribute("data-base-w-px"));
  let baseH = Number(svgEl.getAttribute("data-base-h-px"));
  let offsetPxX = Number(svgEl.getAttribute("data-offset-px-x"));
  let offsetPxY = Number(svgEl.getAttribute("data-offset-px-y"));

  if (isNaN(baseVbW) || baseVbW <= 0) {
    baseMinX = 0;
    baseMinY = 0;
    baseVbW = currentW || 1000;
    baseVbH = currentH || 800;
    const viewBox = readViewBox(svgEl);
    if (viewBox) [baseMinX, baseMinY, baseVbW, baseVbH] = viewBox;
    baseW = currentW || 1000;
    baseH = currentH || 800;
    offsetPxX = 0;
    offsetPxY = 0;
    svgEl.setAttribute("data-base-min-x", String(baseMinX));
    svgEl.setAttribute("data-base-min-y", String(baseMinY));
    svgEl.setAttribute("data-base-vb-w", String(baseVbW));
    svgEl.setAttribute("data-base-vb-h", String(baseVbH));
    svgEl.setAttribute("data-base-w-px", String(baseW));
    svgEl.setAttribute("data-base-h-px", String(baseH));
    svgEl.setAttribute("data-offset-px-x", "0");
    svgEl.setAttribute("data-offset-px-y", "0");
  }

  const scaleX = baseW > 0 ? baseVbW / baseW : 1;
  const scaleY = baseH > 0 ? baseVbH / baseH : 1;

  let minPxX = offsetPxX;
  let minPxY = offsetPxY;
  let maxPxX = offsetPxX + baseW;
  let maxPxY = offsetPxY + baseH;

  const expandPx = (x: number, y: number, pad = 0) => {
    if (x - pad < minPxX) minPxX = x - pad;
    if (y - pad < minPxY) minPxY = y - pad;
    if (x + pad > maxPxX) maxPxX = x + pad;
    if (y + pad > maxPxY) maxPxY = y + pad;
  };

  Engine.settings.rectangles.forEach((r) => {
    expandPx(r.x, r.y, 4);
    expandPx(r.x + r.w, r.y + r.h, 4);
  });
  Engine.settings.draftingLines.forEach((l) => {
    const pad = l.lineWeight || 2;
    Engine.draftingLineExtent(l).forEach((p) => expandPx(p.x, p.y, pad));
  });
  Engine.settings.draftingTexts.forEach((tObj) => {
    const box = Engine.draftingTextBox(tObj);
    for (const [bx, by] of [[box.x0, box.y0], [box.x1, box.y0], [box.x1, box.y1], [box.x0, box.y1]]) {
      const p = Engine.draftingTextToPattern(tObj, { x: bx, y: by });
      expandPx(p.x, p.y, 0);
    }
  });

  const shiftPxX = -minPxX;
  const shiftPxY = -minPxY;
  const newW = maxPxX - minPxX;
  const newH = maxPxY - minPxY;

  if (Math.abs(shiftPxX) > 1e-3 || Math.abs(shiftPxY) > 1e-3 || Math.abs(newW - currentW) > 1e-3 || Math.abs(newH - currentH) > 1e-3) {
    const newOffsetPxX = offsetPxX + shiftPxX;
    const newOffsetPxY = offsetPxY + shiftPxY;
    const newMinX = baseMinX - newOffsetPxX * scaleX;
    const newMinY = baseMinY - newOffsetPxY * scaleY;
    const newVbW = newW * scaleX;
    const newVbH = newH * scaleY;

    svgEl.setAttribute("viewBox", `${newMinX} ${newMinY} ${newVbW} ${newVbH}`);
    svgEl.setAttribute("width", `${+(newW / 96).toFixed(6)}in`);
    svgEl.setAttribute("height", `${+(newH / 96).toFixed(6)}in`);
    svgEl.setAttribute("data-offset-px-x", String(newOffsetPxX));
    svgEl.setAttribute("data-offset-px-y", String(newOffsetPxY));

    if (Math.abs(shiftPxX) > 1e-3 || Math.abs(shiftPxY) > 1e-3) {
      Engine.settings.rectangles.forEach((r) => { r.x += shiftPxX; r.y += shiftPxY; });
      Engine.settings.draftingLines.forEach((l) => Engine.translateDraftingLine(l, shiftPxX, shiftPxY));
      Engine.settings.draftingTexts.forEach((tObj) => { tObj.x += shiftPxX; tObj.y += shiftPxY; });
      Engine.settings.lines.forEach((gLine) => {
        gLine.points[0].x += shiftPxX; gLine.points[0].y += shiftPxY;
        gLine.points[1].x += shiftPxX; gLine.points[1].y += shiftPxY;
      });
    }

    if (PrepEngine.cachedPrepData) {
      PrepEngine.cachedPrepData.dimensions = { width: newW, height: newH };
    }

    const deltaCenterX = (minPxX + maxPxX - currentW) / 2;
    const deltaCenterY = (minPxY + maxPxY - currentH) / 2;
    if (Math.abs(deltaCenterX) > 1e-3 || Math.abs(deltaCenterY) > 1e-3) {
      const s = Engine.settings;
      const unitFactor = s.unit === "in" ? 1 : 2.54;
      const pxToUnits = unitFactor / 96;
      const scale = (s.patternScale || 100) / 100;
      let dx = deltaCenterX * pxToUnits * scale;
      let dy = deltaCenterY * pxToUnits * scale;
      if (s.flipH) dx = -dx;
      if (s.flipV) dy = -dy;
      const rad = (s.rotation * Math.PI) / 180;
      const rx = dx * Math.cos(rad) - dy * Math.sin(rad);
      const ry = dx * Math.sin(rad) + dy * Math.cos(rad);
      s.panX += rx * s.zoom;
      s.panY += ry * s.zoom;
    }

    if (dom.magContent.firstElementChild) {
      dom.magContent.firstElementChild.setAttribute("viewBox", `${newMinX} ${newMinY} ${newVbW} ${newVbH}`);
      dom.magContent.firstElementChild.setAttribute("width", `${newW / 96}in`);
      dom.magContent.firstElementChild.setAttribute("height", `${newH / 96}in`);
    }
    dom.webglRenderer?.invalidateTexture();
  }
}
