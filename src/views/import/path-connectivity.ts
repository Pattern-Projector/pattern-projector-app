import {
  computeStrokeComponents,
  DEFAULT_CONNECTIVITY_OPTIONS,
} from "@/lib/pattern-geometry/connectivity";
import { findLinesLike } from "@/lib/pattern-geometry/similar-lines";
import { multiplyMatrix, parsePathSubpaths, parseSvgTransformAttr } from "@/lib/pattern-geometry/svg-path";
import { IDENTITY_MATRIX, type Matrix2D, type Polyline, type Stroke } from "@/lib/pattern-geometry/types";

// Kept here too: they were first exported from this file.
;

interface ConnectivityGridSettings {
  pageWidth: number;
  pageHeight: number;
  currentHorizontalMargin: number;
  currentVerticalMargin: number;
  currentLineDirection: "row" | "column";
  currentLineCount: number;
  currentVerticalAlignment: "top" | "center" | "bottom";
  lineOffsets?: Record<number, number>;
}

function getElementTransformToSvg(el: Element, svgRoot: Element): Matrix2D {
  const chain: Matrix2D[] = [];
  let curr: Element | null = el;
  while (curr && curr !== svgRoot) {
    const t = curr.getAttribute("transform");
    if (t) {
      chain.push(parseSvgTransformAttr(t));
    }
    curr = curr.parentElement;
  }
  let m = IDENTITY_MATRIX;
  for (let i = chain.length - 1; i >= 0; i--) {
    m = multiplyMatrix(m, chain[i]);
  }
  return m;
}

/**
 * Reads every path on the stitched pages in `pageGrid` into one coordinate space (points), as
 * strokes for the shared geometry code.
 */
function readPageGridStrokes(pageGrid: HTMLElement, settings: ConnectivityGridSettings, onlyStyleGroupId?: string): Stroke[] {
  const strokes: Stroke[] = [];
  const pageItems = Array.from(pageGrid.querySelectorAll(".page-item"));
  const totalPages = pageItems.length;
  if (totalPages === 0) return strokes;

  let defaultPageWidthPt = (settings.pageWidth || 0) * (72 / 96);
  let defaultPageHeightPt = (settings.pageHeight || 0) * (72 / 96);

  if (defaultPageWidthPt <= 0 || defaultPageHeightPt <= 0) {
    const firstSvg = pageItems[0]?.querySelector("svg");
    const vbAttr = firstSvg?.getAttribute("viewBox");
    if (vbAttr) {
      const parts = vbAttr.trim().split(/[\s,]+/).map(Number);
      if (parts.length === 4 && parts[2] > 0 && parts[3] > 0) {
        defaultPageWidthPt = parts[2];
        defaultPageHeightPt = parts[3];
      }
    }
    if (defaultPageWidthPt <= 0) defaultPageWidthPt = 612;
    if (defaultPageHeightPt <= 0) defaultPageHeightPt = 792;
  }

  const marginX = settings.currentHorizontalMargin || 0;
  const marginY = settings.currentVerticalMargin || 0;
  const stepX = defaultPageWidthPt - marginX;
  const stepY = defaultPageHeightPt - marginY;
  const lineCount = Math.max(1, settings.currentLineCount || 1);
  const isCol = settings.currentLineDirection !== "row";
  const totalRows = isCol ? Math.ceil(totalPages / lineCount) : lineCount;

  pageItems.forEach((pageItem, pageIdx) => {
    const svgEl = pageItem.querySelector("svg");
    if (!svgEl) return;

    const col = isCol ? pageIdx % lineCount : Math.floor(pageIdx / lineCount);
    const row = isCol ? Math.floor(pageIdx / lineCount) : pageIdx % lineCount;
    const visualRow = settings.currentVerticalAlignment === "bottom" ? totalRows - 1 - row : row;
    const lineIndex = isCol ? row : col;
    const offset = settings.lineOffsets?.[lineIndex] || 0;

    const pageOffsetX = col * stepX + (isCol ? offset : 0);
    const pageOffsetY = visualRow * stepY + (!isCol ? offset : 0);

    let vbMinX = 0;
    let vbMinY = 0;
    let scaleX = 1;
    let scaleY = 1;
    const vbAttr = svgEl.getAttribute("viewBox");
    if (vbAttr) {
      const parts = vbAttr.trim().split(/[\s,]+/).map(Number);
      if (parts.length === 4 && parts[2] > 0 && parts[3] > 0) {
        vbMinX = parts[0];
        vbMinY = parts[1];
        scaleX = defaultPageWidthPt / parts[2];
        scaleY = defaultPageHeightPt / parts[3];
      }
    }

    const pageMatrix: Matrix2D = [
      scaleX,
      0,
      0,
      scaleY,
      pageOffsetX - vbMinX * scaleX,
      pageOffsetY - vbMinY * scaleY,
    ];

    const pageRect = {
      left: pageOffsetX,
      top: pageOffsetY,
      right: pageOffsetX + defaultPageWidthPt,
      bottom: pageOffsetY + defaultPageHeightPt,
    };

    const paths = svgEl.querySelectorAll("path[data-element-id]");
    paths.forEach((pathEl) => {
      if (pathEl.closest(".hit-targets-group")) return;
      const elementId = pathEl.getAttribute("data-element-id");
      const styleGroupId = pathEl.getAttribute("data-style-group-id") || "";
      if (onlyStyleGroupId !== undefined && styleGroupId !== onlyStyleGroupId) return;
      const d = pathEl.getAttribute("d");
      if (!elementId || !d) return;

      const localTransform = getElementTransformToSvg(pathEl, svgEl);
      const fullTransform = multiplyMatrix(pageMatrix, localTransform);
      const polylines: Polyline[] = parsePathSubpaths(d, fullTransform).filter((sp) => {
        if (sp.points.length < 2) return false;
        if (!sp.closed) return true;
        // Skip closed full-page border frames so they don't bridge unrelated paths
        let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
        for (const p of sp.points) {
          if (p.x < minX) minX = p.x;
          if (p.y < minY) minY = p.y;
          if (p.x > maxX) maxX = p.x;
          if (p.y > maxY) maxY = p.y;
        }
        return !(maxX - minX >= defaultPageWidthPt * 0.9 && maxY - minY >= defaultPageHeightPt * 0.9);
      });
      if (polylines.length === 0) return;

      strokes.push({ id: elementId, styleKey: styleGroupId, polylines, pageIndex: pageIdx, pageRect });
    });
  });

  return strokes;
}

/**
 * Computes connected path components across all stitched pages in `pageGrid`.
 * Returns a Map from each `data-element-id` to all `data-element-id`s in its connected component.
 */
export function computeConnectedPathGroups(
  pageGrid: HTMLElement,
  settings: ConnectivityGridSettings
): Map<string, string[]> {
  return computeStrokeComponents(readPageGridStrokes(pageGrid, settings), DEFAULT_CONNECTIVITY_OPTIONS);
}

/**
 * The line at `elementId` and the others like it, by `data-element-id`: when it's a grainline
 * (straight, touching nothing), the other lines drawn the same way, so picking one picks them all.
 * Nothing when it isn't one.
 */
export function computeLinesLike(pageGrid: HTMLElement, settings: ConnectivityGridSettings, elementId: string): string[] {
  const picked = Array.from(pageGrid.querySelectorAll("path[data-element-id][data-style-group-id]")).find(
    (el) => el.getAttribute("data-element-id") === elementId,
  );
  const styleGroupId = picked?.getAttribute("data-style-group-id");
  if (!styleGroupId) return [];
  return findLinesLike(readPageGridStrokes(pageGrid, settings, styleGroupId), elementId);
}
