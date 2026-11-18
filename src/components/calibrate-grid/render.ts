import type { CalibrateSettings } from "@/views/project/engine";
import { getInsetPoint, insetDistance, insetGridPoint } from "./inset-point";
import { getPerspectiveMatrix, transformPoint, transformSimpleLine, getPointInQuad, transformPointSafe, isQuadConvex, type ScreenLine } from "@/lib/canvas-utils";

function clipLineAgainstHorizon(p1: { x: number, y: number }, p2: { x: number, y: number }, m: number[], minW = 0.1): [{ x: number, y: number }, { x: number, y: number }] | null {
  const w1 = m[6] * p1.x + m[7] * p1.y + m[8];
  const w2 = m[6] * p2.x + m[7] * p2.y + m[8];
  if (w1 < minW && w2 < minW) return null;
  let cp1 = { ...p1 };
  let cp2 = { ...p2 };
  if (w1 < minW) {
    const t = (minW - w1) / (w2 - w1);
    cp1.x = p1.x + t * (p2.x - p1.x);
    cp1.y = p1.y + t * (p2.y - p1.y);
  }
  if (w2 < minW) {
    const t = (minW - w2) / (w1 - w2);
    cp2.x = p2.x + t * (p1.x - p2.x);
    cp2.y = p2.y + t * (p1.y - p2.y);
  }
  return [cp1, cp2];
}

function clipLineToRect(x1: number, y1: number, x2: number, y2: number, minX: number, minY: number, maxX: number, maxY: number) {
  let t0 = 0, t1 = 1;
  const dx = x2 - x1, dy = y2 - y1;
  const p = [-dx, dx, -dy, dy];
  const q = [x1 - minX, maxX - x1, y1 - minY, maxY - y1];
  for (let k = 0; k < 4; k++) {
    if (p[k] === 0) {
      if (q[k] < 0) return null;
    } else {
      const t = q[k] / p[k];
      if (p[k] < 0) {
        if (t > t1) return null;
        if (t > t0) t0 = t;
      } else {
        if (t < t0) return null;
        if (t < t1) t1 = t;
      }
    }
  }
  return {
    x1: x1 + t0 * dx,
    y1: y1 + t0 * dy,
    x2: x1 + t1 * dx,
    y2: y1 + t1 * dy
  };
}

function renderPerspectiveLine(
  p1Grid: { x: number, y: number },
  p2Grid: { x: number, y: number },
  calMatrix3x3: number[],
  wMinSafe: number,
  vp: { minX: number, minY: number, maxX: number, maxY: number },
  color: string,
  width: number,
  opacity: number
): ScreenLine | null {
  const clippedGrid = clipLineAgainstHorizon(p1Grid, p2Grid, calMatrix3x3, wMinSafe);
  if (!clippedGrid) return null;
  const [gp1, gp2] = clippedGrid;
  const sp1 = transformPoint(gp1, calMatrix3x3);
  const sp2 = transformPoint(gp2, calMatrix3x3);
  if (!isFinite(sp1.x) || !isFinite(sp1.y) || !isFinite(sp2.x) || !isFinite(sp2.y)) return null;
  const screenClipped = clipLineToRect(sp1.x, sp1.y, sp2.x, sp2.y, vp.minX, vp.minY, vp.maxX, vp.maxY);
  if (!screenClipped) return null;
  if (Math.hypot(screenClipped.x2 - screenClipped.x1, screenClipped.y2 - screenClipped.y1) < 1) return null;
  return { ...screenClipped, color, width, opacity };
}

const lineSvg = (l: ScreenLine) =>
  `<line x1="${l.x1}" y1="${l.y1}" x2="${l.x2}" y2="${l.y2}" stroke="${l.color}" stroke-width="${l.width}" opacity="${l.opacity}" />`;

function renderChevron(pQuad: { u: number, v: number }, angleDeg: number, pts: { x: number, y: number }[], color: string): string {
  const ctr = getPointInQuad(pts, pQuad.u, pQuad.v);
  return `<g transform="translate(${ctr.x}, ${ctr.y}) rotate(${angleDeg})"><path d="M20,-20 L10,0 L20,20" fill="none" stroke="${color}" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" /></g>`;
}

export function updateSvgGrid(
  svgOverlay: SVGSVGElement,
  s: CalibrateSettings,
  theme: string,
  isOverlay: boolean,
  focusIdx: number | number[] = -1,
  dragIdx: number | number[] = -1,
  hoverIdx: number | number[] = -1,
  onGridLines?: (lines: ScreenLine[]) => void,
  showInsetPoint = false,
  cornerColor?: string,
) {
  const pts = s.points;
  // The grid's lines: in the SVG, or drawn by whoever asked for them (the photo import's canvas).
  const gridLines: ScreenLine[] = [];
  if (pts.length < 4) { svgOverlay.innerHTML = ""; onGridLines?.(gridLines); return; }

  const focusList = Array.isArray(focusIdx) ? focusIdx : (focusIdx >= 0 ? [focusIdx] : []);
  const dragList = Array.isArray(dragIdx) ? dragIdx : (dragIdx >= 0 ? [dragIdx] : []);
  const hoverList = Array.isArray(hoverIdx) ? hoverIdx : (hoverIdx >= 0 ? [hoverIdx] : []);

  const gridColor = theme === "green" ? "#00ff00" : (theme === "light" ? "#000000" : "currentColor");
  const perspectiveLineColor = theme === "green" ? "#00ff00" : (theme === "light" ? "#000000" : "var(--text-main)");
  const globalAlpha = isOverlay ? 0.4 : 1.0;
  const sEng: any = s;
  const isConvex = isQuadConvex(pts);
  const calMatrix3x3 = getPerspectiveMatrix(pts, s.width, s.height);

  const wCorners = [
    calMatrix3x3[8],
    calMatrix3x3[6] * s.width + calMatrix3x3[8],
    calMatrix3x3[6] * s.width + calMatrix3x3[7] * s.height + calMatrix3x3[8],
    calMatrix3x3[7] * s.height + calMatrix3x3[8]
  ];
  const minWCorner = Math.min(...wCorners);
  const isConvexProjective = isConvex && minWCorner > 0.05;
  const wMinSafe = Math.max(0.1, minWCorner * 0.25);

  let paths = "";
  const quadD = `M${pts[0].x},${pts[0].y} L${pts[1].x},${pts[1].y} L${pts[2].x},${pts[2].y} L${pts[3].x},${pts[3].y} Z`;

  if (!isConvexProjective) {
    paths += `<path d="${quadD}" fill="#000000" stroke="${gridColor}" stroke-width="2" opacity="1" />`;
  } else {
    if (sEng.isCalibrating || sEng.showBorder || (!isOverlay)) {
      if (sEng.isCalibrating && !isOverlay) {
        for (let i = 0; i < 4; i++) {
          const j = (i + 1) % 4;
          const isHovered = hoverList.includes(i) && hoverList.includes(j);
          const dashAttr = isHovered ? ' stroke-dasharray="4,4"' : "";
          paths += `<line x1="${pts[i].x}" y1="${pts[i].y}" x2="${pts[j].x}" y2="${pts[j].y}" stroke="${gridColor}" stroke-width="2" opacity="${globalAlpha}"${dashAttr} />`;
        }
      } else {
        paths += `<path d="${quadD}" fill="none" stroke="${gridColor}" stroke-width="2" opacity="${globalAlpha}" />`;
      }
    }

    if (sEng.isCalibrating && !isOverlay && pts.length >= 4) {
      for (let i = 0; i < 4; i++) {
        const j = (i + 1) % 4;
        if (focusList.includes(i) && focusList.includes(j)) {
          paths += `<line x1="${pts[i].x}" y1="${pts[i].y}" x2="${pts[j].x}" y2="${pts[j].y}" stroke="#7341a8" stroke-width="6" stroke-linecap="round" />`;
        }
      }

      const hasTop = focusList.includes(0) && focusList.includes(1);
      const hasRight = focusList.includes(1) && focusList.includes(2);
      const hasBottom = focusList.includes(2) && focusList.includes(3);
      const hasLeft = focusList.includes(0) && focusList.includes(3);
      const chevronColor = theme === "green" ? "#00ff00" : "#7341a8";

      if (hasTop) paths += renderChevron({ u: 0.5, v: 0 }, 90, pts, chevronColor);
      if (hasBottom) paths += renderChevron({ u: 0.5, v: 1 }, 270, pts, chevronColor);
      if (hasLeft) paths += renderChevron({ u: 0, v: 0.5 }, 0, pts, chevronColor);
      if (hasRight) paths += renderChevron({ u: 1, v: 0.5 }, 180, pts, chevronColor);

      // The grid lines from the left and bottom edges to the inset point, as thick as the outline,
      // so it's easy to see which mark on the mat it goes on.
      if (showInsetPoint && getInsetPoint(s)) {
        const d = insetDistance(s.unit);
        const inset = transformPoint(insetGridPoint(s), calMatrix3x3);
        for (const from of [{ x: 0, y: s.height - d }, { x: d, y: s.height }]) {
          const e = transformPoint(from, calMatrix3x3);
          paths += `<line class="calibrate-inset-line" x1="${e.x}" y1="${e.y}" x2="${inset.x}" y2="${inset.y}" stroke="${gridColor}" stroke-width="2" opacity="${globalAlpha}" />`;
        }
      }
    }

    if (!sEng.isCalibrating && sEng.showPaper) {
      const [text, paperW, paperH] = s.unit === "cm" ? ["A4", 29.7, 21] : ["11x8.5", 11, 8.5];
      const offsetX = (s.width - paperW) / 2;
      const offsetY = (s.height - paperH) / 2;
      const [pTL, pTR, pBR, pBL] = [
        transformPoint({ x: offsetX, y: offsetY }, calMatrix3x3),
        transformPoint({ x: offsetX + paperW, y: offsetY }, calMatrix3x3),
        transformPoint({ x: offsetX + paperW, y: offsetY + paperH }, calMatrix3x3),
        transformPoint({ x: offsetX, y: offsetY + paperH }, calMatrix3x3)
      ];
      const paperQuad = `M${pTL.x},${pTL.y} L${pTR.x},${pTR.y} L${pBR.x},${pBR.y} L${pBL.x},${pBL.y} Z`;
      paths += `<path d="${paperQuad}" fill="none" stroke="${gridColor}" stroke-width="4" stroke-dasharray="4,2" opacity="${globalAlpha}" />`;
      
      const pC = transformPoint({ x: s.width / 2, y: s.height / 2 }, calMatrix3x3);
      paths += `<text x="${pC.x}" y="${pC.y}" fill="${gridColor}" font-weight="bold" font-size="32" font-family="monospace" text-anchor="middle" dominant-baseline="middle" opacity="${globalAlpha}">${text}</text>`;
    }

    if (!sEng.isCalibrating && sEng.showFlipLines) {
      const pL = transformPoint({ x: 0, y: s.height / 2 }, calMatrix3x3);
      const pR = transformPoint({ x: s.width, y: s.height / 2 }, calMatrix3x3);
      const pT = transformPoint({ x: s.width / 2, y: 0 }, calMatrix3x3);
      const pB = transformPoint({ x: s.width / 2, y: s.height }, calMatrix3x3);
      paths += `<line x1="${pL.x}" y1="${pL.y}" x2="${pR.x}" y2="${pR.y}" stroke="var(--contrast-ink)" stroke-width="2" opacity="1" />`;
      paths += `<line x1="${pT.x}" y1="${pT.y}" x2="${pB.x}" y2="${pB.y}" stroke="var(--contrast-ink)" stroke-width="2" opacity="1" />`;
    }

    const shouldHideGrid = isOverlay ? (!sEng.showGrid) : false;
    if (!shouldHideGrid) {
      const rows = Math.ceil(s.height);
      const cols = Math.ceil(s.width);
      const majorLine = 5;

      let minU = -cols;
      let maxU = cols * 2;
      let minV = -rows;
      let maxV = rows * 2;

      const W = svgOverlay.clientWidth || window.innerWidth || 1920;
      const H = svgOverlay.clientHeight || window.innerHeight || 1080;
      const vp = { minX: -W * 0.25, minY: -H * 0.25, maxX: W * 1.25, maxY: H * 1.25 };

      if (!isOverlay) {
        const revMatrix = getPerspectiveMatrix(pts, s.width, s.height, true);
        const viewCorners = [
          { x: -W * 0.5, y: -H * 0.5 },
          { x: W * 1.5, y: -H * 0.5 },
          { x: W * 1.5, y: H * 1.5 },
          { x: -W * 0.5, y: H * 1.5 }
        ];
        const uVals: number[] = [];
        const vVals: number[] = [];
        for (const c of viewCorners) {
          const p = transformPointSafe(c, revMatrix);
          if (p && isFinite(p.x) && isFinite(p.y)) {
            uVals.push(p.x);
            vVals.push(s.height - p.y);
          }
        }
        if (uVals.length > 0) {
          minU = Math.floor(Math.min(...uVals, -cols));
          maxU = Math.ceil(Math.max(...uVals, cols * 2));
        }
        if (vVals.length > 0) {
          minV = Math.floor(Math.min(...vVals, -rows));
          maxV = Math.ceil(Math.max(...vVals, rows * 2));
        }
        minU = Math.max(-100, Math.min(minU, 0));
        maxU = Math.min(cols + 100, Math.max(maxU, cols));
        minV = Math.max(-100, Math.min(minV, 0));
        maxV = Math.min(rows + 100, Math.max(maxV, rows));
      }

      let lastScreenX: number | null = null;
      for (let i = minU; i <= maxU; i++) {
        const isInside = i > 0 && i < s.width;
        const isMajor = i % majorLine === 0;

        if (!isOverlay) {
          const centerPt = transformPointSafe({ x: i, y: s.height / 2 }, calMatrix3x3);
          if (centerPt && isFinite(centerPt.x)) {
            if (lastScreenX !== null && Math.abs(centerPt.x - lastScreenX) < 3) {
              // Too tightly compressed in perspective
              continue;
            }
            lastScreenX = centerPt.x;
          }
          const line = renderPerspectiveLine(
            { x: i, y: s.height - minV },
            { x: i, y: s.height - maxV },
            calMatrix3x3,
            wMinSafe,
            vp,
            perspectiveLineColor,
            2,
            0.3
          );
          if (line) gridLines.push(line);
        }

        if (isInside) {
          const [p1, p2] = transformSimpleLine([{ x: i, y: 0 }, { x: i, y: s.height }], calMatrix3x3);
          gridLines.push({ x1: p1.x, y1: p1.y, x2: p2.x, y2: p2.y, color: gridColor, width: isMajor ? 2 : 1, opacity: globalAlpha });
        }
      }

      let lastScreenY: number | null = null;
      for (let j = minV; j <= maxV; j++) {
        const gridY = s.height - j;
        const isInside = gridY > 0 && gridY < s.height;
        const isMajor = j % majorLine === 0;

        if (!isOverlay) {
          const centerPt = transformPointSafe({ x: s.width / 2, y: gridY }, calMatrix3x3);
          if (centerPt && isFinite(centerPt.y)) {
            if (lastScreenY !== null && Math.abs(centerPt.y - lastScreenY) < 3) {
              continue;
            }
            lastScreenY = centerPt.y;
          }
          const line = renderPerspectiveLine(
            { x: minU, y: gridY },
            { x: maxU, y: gridY },
            calMatrix3x3,
            wMinSafe,
            vp,
            perspectiveLineColor,
            2,
            0.3
          );
          if (line) gridLines.push(line);
        }

        if (isInside) {
          const [p1, p2] = transformSimpleLine([{ x: 0, y: gridY }, { x: s.width, y: gridY }], calMatrix3x3);
          gridLines.push({ x1: p1.x, y1: p1.y, x2: p2.x, y2: p2.y, color: gridColor, width: isMajor ? 2 : 1, opacity: globalAlpha });
        }
      }
    }
  }

  if (onGridLines) onGridLines(gridLines);
  else paths += gridLines.map(lineSvg).join("");

  const isCal = sEng.isCalibrating ?? true;
  if (isCal && !isOverlay && pts.length > 0) {
    const outlineColor = theme === "green" ? "#00ff00" : (theme === "light" ? "#000000" : "#ffffff");

    const inset = showInsetPoint && isConvexProjective ? getInsetPoint(s) : null;
    [...pts.slice(0, 4), ...(inset ? [inset] : [])].forEach((p, i) => {
      const isFocused = (focusList.includes(i) || dragList.includes(i)) && focusList.length === 1;
      const radius = isFocused ? 24 : 10;
      const stroke = isFocused ? "#7341a8" : (cornerColor ?? outlineColor);
      const strokeWidth = isFocused ? 8 : 3;
      const isHovered = hoverList.length === 1 && hoverList.includes(i);
      const dash = isHovered ? ' stroke-dasharray="4,4"' : "";

      const cls = i === 4 ? ' class="calibrate-inset-point"' : "";
      paths += `<circle${cls} cx="${p.x}" cy="${p.y}" r="${radius}" fill="none" stroke="${stroke}" stroke-width="${strokeWidth}"${dash} />`;
    });
  }

  svgOverlay.innerHTML = paths;
}
