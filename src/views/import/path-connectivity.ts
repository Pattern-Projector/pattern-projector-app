export interface ConnectivityGridSettings {
  pageWidth: number;
  pageHeight: number;
  currentHorizontalMargin: number;
  currentVerticalMargin: number;
  currentLineDirection: "row" | "column";
  currentLineCount: number;
  currentVerticalAlignment: "top" | "center" | "bottom";
  lineOffsets?: Record<number, number>;
}

interface Point2D {
  x: number;
  y: number;
}

interface Endpoint2D {
  pt: Point2D;
  dir: Point2D; // Outward unit tangent vector
}

interface Segment2D {
  a: Point2D;
  b: Point2D;
  dir: Point2D; // Unit direction vector from a to b
  len: number;
}

interface ParsedPathGeometry {
  elementId: string;
  styleGroupId: string;
  pageIndex: number;
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
  endpoints: Endpoint2D[];
  segments: Segment2D[];
}

type Matrix2D = [number, number, number, number, number, number];

const IDENTITY_MATRIX: Matrix2D = [1, 0, 0, 1, 0, 0];
const ENDPOINT_TOLERANCE_PT = 10;
const INTRA_PAGE_GAP_TOLERANCE_PT = 18;
const CROSS_PAGE_GAP_TOLERANCE_PT = 45;
const OVERLAP_TOLERANCE_PT = 8;

function multiplyMatrix(m1: Matrix2D, m2: Matrix2D): Matrix2D {
  return [
    m1[0] * m2[0] + m1[2] * m2[1],
    m1[1] * m2[0] + m1[3] * m2[1],
    m1[0] * m2[2] + m1[2] * m2[3],
    m1[1] * m2[2] + m1[3] * m2[3],
    m1[0] * m2[4] + m1[2] * m2[5] + m1[4],
    m1[1] * m2[4] + m1[3] * m2[5] + m1[5],
  ];
}

function applyMatrix(m: Matrix2D, x: number, y: number): Point2D {
  return {
    x: m[0] * x + m[2] * y + m[4],
    y: m[1] * x + m[3] * y + m[5],
  };
}

export function parseSvgTransformAttr(transformStr: string | null): Matrix2D {
  if (!transformStr) return IDENTITY_MATRIX;
  let result: Matrix2D = IDENTITY_MATRIX;
  const regex = /(matrix|translate|scale|rotate)\s*\(([^)]+)\)/gi;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(transformStr)) !== null) {
    const fn = match[1].toLowerCase();
    const args = match[2]
      .trim()
      .split(/[\s,]+/)
      .map(Number)
      .filter((n) => !isNaN(n));
    let m: Matrix2D = IDENTITY_MATRIX;
    if (fn === "matrix" && args.length >= 6) {
      m = [args[0], args[1], args[2], args[3], args[4], args[5]];
    } else if (fn === "translate" && args.length >= 1) {
      m = [1, 0, 0, 1, args[0], args[1] || 0];
    } else if (fn === "scale" && args.length >= 1) {
      const sx = args[0];
      const sy = args.length >= 2 ? args[1] : sx;
      m = [sx, 0, 0, sy, 0, 0];
    } else if (fn === "rotate" && args.length >= 1) {
      const rad = (args[0] * Math.PI) / 180;
      const cos = Math.cos(rad);
      const sin = Math.sin(rad);
      if (args.length >= 3) {
        const cx = args[1];
        const cy = args[2];
        m = multiplyMatrix(
          [1, 0, 0, 1, cx, cy],
          multiplyMatrix([cos, sin, -sin, cos, 0, 0], [1, 0, 0, 1, -cx, -cy])
        );
      } else {
        m = [cos, sin, -sin, cos, 0, 0];
      }
    }
    result = multiplyMatrix(result, m);
  }
  return result;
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
 * Parses an SVG path `d` attribute into an array of subpaths (each an array of 2D points).
 */
export function parsePathSubpaths(d: string, transform: Matrix2D): { points: Point2D[]; closed: boolean }[] {
  const subpaths: { points: Point2D[]; closed: boolean }[] = [];
  if (!d) return subpaths;

  const tokenRegex = /([a-df-zA-DF-Z])|([-+]?(?:\d*\.\d+|\d+)(?:[eE][-+]?\d+)?)/g;
  const tokens: (string | number)[] = [];
  let match: RegExpExecArray | null;
  while ((match = tokenRegex.exec(d)) !== null) {
    if (match[1]) tokens.push(match[1]);
    else tokens.push(parseFloat(match[2]));
  }

  let idx = 0;
  let curX = 0;
  let curY = 0;
  let startX = 0;
  let startY = 0;
  let lastCtrlX = 0;
  let lastCtrlY = 0;
  let lastCmd = "";
  let currentPoints: Point2D[] = [];

  const pushPoint = (x: number, y: number) => {
    const pt = applyMatrix(transform, x, y);
    if (currentPoints.length > 0) {
      const prev = currentPoints[currentPoints.length - 1];
      if (Math.hypot(pt.x - prev.x, pt.y - prev.y) < 1e-3) return;
    }
    currentPoints.push(pt);
  };

  const sampleCubic = (x0: number, y0: number, x1: number, y1: number, x2: number, y2: number, x3: number, y3: number) => {
    const steps = 4;
    for (let s = 1; s <= steps; s++) {
      const t = s / steps;
      const mt = 1 - t;
      const x = mt * mt * mt * x0 + 3 * mt * mt * t * x1 + 3 * mt * t * t * x2 + t * t * t * x3;
      const y = mt * mt * mt * y0 + 3 * mt * mt * t * y1 + 3 * mt * t * t * y2 + t * t * t * y3;
      pushPoint(x, y);
    }
  };

  const sampleQuad = (x0: number, y0: number, x1: number, y1: number, x2: number, y2: number) => {
    const steps = 4;
    for (let s = 1; s <= steps; s++) {
      const t = s / steps;
      const mt = 1 - t;
      const x = mt * mt * x0 + 2 * mt * t * x1 + t * t * x2;
      const y = mt * mt * y0 + 2 * mt * t * y1 + t * t * y2;
      pushPoint(x, y);
    }
  };

  let cmd = "";
  while (idx < tokens.length) {
    const tok = tokens[idx];
    if (typeof tok === "string") {
      cmd = tok;
      idx++;
    } else if (!cmd) {
      break;
    }

    const isRel = cmd === cmd.toLowerCase();
    const upper = cmd.toUpperCase();

    if (upper === "M") {
      if (idx + 1 >= tokens.length) break;
      const nx = (tokens[idx++] as number) + (isRel ? curX : 0);
      const ny = (tokens[idx++] as number) + (isRel ? curY : 0);
      if (currentPoints.length >= 2) {
        const first = currentPoints[0];
        const last = currentPoints[currentPoints.length - 1];
        const closed = currentPoints.length > 2 && Math.hypot(last.x - first.x, last.y - first.y) < 1.0;
        subpaths.push({ points: currentPoints, closed });
      }
      currentPoints = [];
      curX = startX = nx;
      curY = startY = ny;
      pushPoint(curX, curY);
      lastCmd = cmd;
      cmd = isRel ? "l" : "L";
    } else if (upper === "L") {
      if (idx + 1 >= tokens.length) break;
      curX = (tokens[idx++] as number) + (isRel ? curX : 0);
      curY = (tokens[idx++] as number) + (isRel ? curY : 0);
      pushPoint(curX, curY);
      lastCmd = cmd;
    } else if (upper === "H") {
      if (idx >= tokens.length) break;
      curX = (tokens[idx++] as number) + (isRel ? curX : 0);
      pushPoint(curX, curY);
      lastCmd = cmd;
    } else if (upper === "V") {
      if (idx >= tokens.length) break;
      curY = (tokens[idx++] as number) + (isRel ? curY : 0);
      pushPoint(curX, curY);
      lastCmd = cmd;
    } else if (upper === "C") {
      if (idx + 5 >= tokens.length) break;
      const x1 = (tokens[idx++] as number) + (isRel ? curX : 0);
      const y1 = (tokens[idx++] as number) + (isRel ? curY : 0);
      const x2 = (tokens[idx++] as number) + (isRel ? curX : 0);
      const y2 = (tokens[idx++] as number) + (isRel ? curY : 0);
      const x3 = (tokens[idx++] as number) + (isRel ? curX : 0);
      const y3 = (tokens[idx++] as number) + (isRel ? curY : 0);
      sampleCubic(curX, curY, x1, y1, x2, y2, x3, y3);
      lastCtrlX = x2;
      lastCtrlY = y2;
      curX = x3;
      curY = y3;
      lastCmd = cmd;
    } else if (upper === "S") {
      if (idx + 3 >= tokens.length) break;
      const prevUpper = lastCmd.toUpperCase();
      const x1 = prevUpper === "C" || prevUpper === "S" ? 2 * curX - lastCtrlX : curX;
      const y1 = prevUpper === "C" || prevUpper === "S" ? 2 * curY - lastCtrlY : curY;
      const x2 = (tokens[idx++] as number) + (isRel ? curX : 0);
      const y2 = (tokens[idx++] as number) + (isRel ? curY : 0);
      const x3 = (tokens[idx++] as number) + (isRel ? curX : 0);
      const y3 = (tokens[idx++] as number) + (isRel ? curY : 0);
      sampleCubic(curX, curY, x1, y1, x2, y2, x3, y3);
      lastCtrlX = x2;
      lastCtrlY = y2;
      curX = x3;
      curY = y3;
      lastCmd = cmd;
    } else if (upper === "Q") {
      if (idx + 3 >= tokens.length) break;
      const x1 = (tokens[idx++] as number) + (isRel ? curX : 0);
      const y1 = (tokens[idx++] as number) + (isRel ? curY : 0);
      const x2 = (tokens[idx++] as number) + (isRel ? curX : 0);
      const y2 = (tokens[idx++] as number) + (isRel ? curY : 0);
      sampleQuad(curX, curY, x1, y1, x2, y2);
      lastCtrlX = x1;
      lastCtrlY = y1;
      curX = x2;
      curY = y2;
      lastCmd = cmd;
    } else if (upper === "T") {
      if (idx + 1 >= tokens.length) break;
      const prevUpper = lastCmd.toUpperCase();
      const x1 = prevUpper === "Q" || prevUpper === "T" ? 2 * curX - lastCtrlX : curX;
      const y1 = prevUpper === "Q" || prevUpper === "T" ? 2 * curY - lastCtrlY : curY;
      const x2 = (tokens[idx++] as number) + (isRel ? curX : 0);
      const y2 = (tokens[idx++] as number) + (isRel ? curY : 0);
      sampleQuad(curX, curY, x1, y1, x2, y2);
      lastCtrlX = x1;
      lastCtrlY = y1;
      curX = x2;
      curY = y2;
      lastCmd = cmd;
    } else if (upper === "A") {
      if (idx + 6 >= tokens.length) break;
      idx += 5; // skip rx, ry, rot, largeArc, sweep
      curX = (tokens[idx++] as number) + (isRel ? curX : 0);
      curY = (tokens[idx++] as number) + (isRel ? curY : 0);
      pushPoint(curX, curY);
      lastCmd = cmd;
    } else if (upper === "Z") {
      pushPoint(startX, startY);
      curX = startX;
      curY = startY;
      if (currentPoints.length >= 2) {
        subpaths.push({ points: currentPoints, closed: true });
      }
      currentPoints = [];
      lastCmd = cmd;
      cmd = "";
    } else {
      break;
    }
  }

  if (currentPoints.length >= 2) {
    const first = currentPoints[0];
    const last = currentPoints[currentPoints.length - 1];
    const closed = currentPoints.length > 2 && Math.hypot(last.x - first.x, last.y - first.y) < 1.0;
    subpaths.push({ points: currentPoints, closed });
  }

  return subpaths;
}

function pointToSegmentDistSq(p: Point2D, seg: Segment2D): number {
  const vx = seg.b.x - seg.a.x;
  const vy = seg.b.y - seg.a.y;
  const wx = p.x - seg.a.x;
  const wy = p.y - seg.a.y;
  const c1 = wx * vx + wy * vy;
  if (c1 <= 0) return wx * wx + wy * wy;
  const c2 = vx * vx + vy * vy;
  if (c2 <= c1) {
    const dx = p.x - seg.b.x;
    const dy = p.y - seg.b.y;
    return dx * dx + dy * dy;
  }
  const t = c1 / c2;
  const projX = seg.a.x + t * vx;
  const projY = seg.a.y + t * vy;
  const dx = p.x - projX;
  const dy = p.y - projY;
  return dx * dx + dy * dy;
}

function arePathsConnected(a: ParsedPathGeometry, b: ParsedPathGeometry): boolean {
  const diffPage = a.pageIndex !== b.pageIndex;
  const maxTol = diffPage ? CROSS_PAGE_GAP_TOLERANCE_PT : INTRA_PAGE_GAP_TOLERANCE_PT;
  if (
    a.maxX + maxTol < b.minX ||
    b.maxX + maxTol < a.minX ||
    a.maxY + maxTol < b.minY ||
    b.maxY + maxTol < a.minY
  ) {
    return false;
  }

  const endTolSq = ENDPOINT_TOLERANCE_PT * ENDPOINT_TOLERANCE_PT;
  const gapTolSq = maxTol * maxTol;

  // 1. Check endpoint-to-endpoint proximity and collinear gap bridging
  for (let i = 0; i < a.endpoints.length; i++) {
    const ea = a.endpoints[i];
    for (let j = 0; j < b.endpoints.length; j++) {
      const eb = b.endpoints[j];
      const dx = eb.pt.x - ea.pt.x;
      const dy = eb.pt.y - ea.pt.y;
      const distSq = dx * dx + dy * dy;
      if (distSq <= endTolSq) {
        return true;
      }
      if (distSq <= gapTolSq && distSq > 1e-4) {
        const dist = Math.sqrt(distSq);
        const ux = dx / dist;
        const uy = dy / dist;
        // Outward tangents should point toward each other
        const dotA = ea.dir.x * ux + ea.dir.y * uy;
        const dotB = eb.dir.x * -ux + eb.dir.y * -uy;
        const perpA = Math.abs(dx * -ea.dir.y + dy * ea.dir.x);
        const maxPerp = diffPage ? 6 : 3;
        if (dotA >= 0.85 && dotB >= 0.85 && perpA <= maxPerp) {
          return true;
        }
      }
    }
  }

  // 2. Check cross-page overlap continuation (endpoint or segment midpoint of one lies along segment of the other)
  if (diffPage) {
    const overlapTolSq = OVERLAP_TOLERANCE_PT * OVERLAP_TOLERANCE_PT;
    for (let i = 0; i < a.endpoints.length; i++) {
      const ea = a.endpoints[i];
      for (let j = 0; j < b.segments.length; j++) {
        const seg = b.segments[j];
        if (pointToSegmentDistSq(ea.pt, seg) <= overlapTolSq) {
          const absDot = Math.abs(ea.dir.x * seg.dir.x + ea.dir.y * seg.dir.y);
          if (absDot >= 0.7) return true;
        }
      }
    }
    for (let i = 0; i < b.endpoints.length; i++) {
      const eb = b.endpoints[i];
      for (let j = 0; j < a.segments.length; j++) {
        const seg = a.segments[j];
        if (pointToSegmentDistSq(eb.pt, seg) <= overlapTolSq) {
          const absDot = Math.abs(eb.dir.x * seg.dir.x + eb.dir.y * seg.dir.y);
          if (absDot >= 0.7) return true;
        }
      }
    }
    // Also check segment-to-segment coincidence (e.g. closed or unclipped paths spanning multiple pages)
    for (let i = 0; i < a.segments.length; i++) {
      const sa = a.segments[i];
      const midA = { x: (sa.a.x + sa.b.x) * 0.5, y: (sa.a.y + sa.b.y) * 0.5 };
      for (let j = 0; j < b.segments.length; j++) {
        const sb = b.segments[j];
        const absDot = Math.abs(sa.dir.x * sb.dir.x + sa.dir.y * sb.dir.y);
        if (absDot >= 0.8) {
          if (
            pointToSegmentDistSq(sa.a, sb) <= overlapTolSq ||
            pointToSegmentDistSq(sa.b, sb) <= overlapTolSq ||
            pointToSegmentDistSq(midA, sb) <= overlapTolSq
          ) {
            return true;
          }
        }
      }
    }
  }

  return false;
}

/**
 * Computes connected path components across all stitched pages in `pageGrid`.
 * Returns a Map from each `data-element-id` to all `data-element-id`s in its connected component.
 */
export function computeConnectedPathGroups(
  pageGrid: HTMLElement,
  settings: ConnectivityGridSettings
): Map<string, string[]> {
  const groupsByStyle = new Map<string, ParsedPathGeometry[]>();
  const pageItems = Array.from(pageGrid.querySelectorAll(".page-item"));
  const totalPages = pageItems.length;
  if (totalPages === 0) return new Map();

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

    const pageLeft = pageOffsetX;
    const pageTop = pageOffsetY;
    const pageRight = pageOffsetX + defaultPageWidthPt;
    const pageBottom = pageOffsetY + defaultPageHeightPt;
    const borderBand = 48; // Points within 48pt of page edge are candidate cross-page seam vertices

    const paths = svgEl.querySelectorAll("path[data-element-id]");
    paths.forEach((pathEl) => {
      if (pathEl.closest(".hit-targets-group")) return;
      const elementId = pathEl.getAttribute("data-element-id");
      const styleGroupId = pathEl.getAttribute("data-style-group-id") || "";
      const d = pathEl.getAttribute("d");
      if (!elementId || !d) return;

      const localTransform = getElementTransformToSvg(pathEl, svgEl);
      const fullTransform = multiplyMatrix(pageMatrix, localTransform);
      const subpaths = parsePathSubpaths(d, fullTransform);
      if (subpaths.length === 0) return;

      const endpoints: Endpoint2D[] = [];
      const segments: Segment2D[] = [];
      let minX = Infinity;
      let minY = Infinity;
      let maxX = -Infinity;
      let maxY = -Infinity;

      for (const sp of subpaths) {
        const pts = sp.points;
        if (pts.length < 2) continue;

        let spMinX = Infinity, spMinY = Infinity, spMaxX = -Infinity, spMaxY = -Infinity;
        for (const p of pts) {
          if (p.x < spMinX) spMinX = p.x;
          if (p.y < spMinY) spMinY = p.y;
          if (p.x > spMaxX) spMaxX = p.x;
          if (p.y > spMaxY) spMaxY = p.y;
        }

        // Skip closed full-page border frames so they don't bridge unrelated paths
        if (
          sp.closed &&
          spMaxX - spMinX >= defaultPageWidthPt * 0.9 &&
          spMaxY - spMinY >= defaultPageHeightPt * 0.9
        ) {
          continue;
        }

        if (spMinX < minX) minX = spMinX;
        if (spMinY < minY) minY = spMinY;
        if (spMaxX > maxX) maxX = spMaxX;
        if (spMaxY > maxY) maxY = spMaxY;

        for (let i = 0; i < pts.length - 1; i++) {
          const a = pts[i];
          const b = pts[i + 1];
          const dx = b.x - a.x;
          const dy = b.y - a.y;
          const len = Math.hypot(dx, dy);
          if (len > 1e-3) {
            const dir = { x: dx / len, y: dy / len };
            segments.push({ a, b, dir, len });

            // If a closed subpath has vertices near the page boundary (e.g. sliced closed shape), register them as seam endpoints
            if (sp.closed) {
              const aNearEdge =
                Math.abs(a.x - pageLeft) <= borderBand ||
                Math.abs(pageRight - a.x) <= borderBand ||
                Math.abs(a.y - pageTop) <= borderBand ||
                Math.abs(pageBottom - a.y) <= borderBand;
              if (aNearEdge) {
                endpoints.push({ pt: a, dir: { x: -dir.x, y: -dir.y } });
              }
              const bNearEdge =
                Math.abs(b.x - pageLeft) <= borderBand ||
                Math.abs(pageRight - b.x) <= borderBand ||
                Math.abs(b.y - pageTop) <= borderBand ||
                Math.abs(pageBottom - b.y) <= borderBand;
              if (bNearEdge) {
                endpoints.push({ pt: b, dir });
              }
            }
          }
        }

        if (!sp.closed) {
          const p0 = pts[0];
          const p1 = pts[1];
          const len0 = Math.hypot(p0.x - p1.x, p0.y - p1.y) || 1;
          endpoints.push({
            pt: p0,
            dir: { x: (p0.x - p1.x) / len0, y: (p0.y - p1.y) / len0 },
          });

          const pN = pts[pts.length - 1];
          const pPrev = pts[pts.length - 2];
          const lenN = Math.hypot(pN.x - pPrev.x, pN.y - pPrev.y) || 1;
          endpoints.push({
            pt: pN,
            dir: { x: (pN.x - pPrev.x) / lenN, y: (pN.y - pPrev.y) / lenN },
          });
        }
      }

      if (endpoints.length === 0 && segments.length === 0) return;

      const geom: ParsedPathGeometry = {
        elementId,
        styleGroupId,
        pageIndex: pageIdx,
        minX,
        minY,
        maxX,
        maxY,
        endpoints,
        segments,
      };

      const list = groupsByStyle.get(styleGroupId);
      if (list) list.push(geom);
      else groupsByStyle.set(styleGroupId, [geom]);
    });
  });

  const result = new Map<string, string[]>();

  for (const paths of groupsByStyle.values()) {
    const n = paths.length;
    if (n === 1) {
      result.set(paths[0].elementId, [paths[0].elementId]);
      continue;
    }

    const parent = Array.from({ length: n }, (_, i) => i);
    const find = (x: number): number => {
      while (parent[x] !== x) {
        parent[x] = parent[parent[x]];
        x = parent[x];
      }
      return x;
    };
    const union = (a: number, b: number) => {
      const ra = find(a);
      const rb = find(b);
      if (ra !== rb) parent[rb] = ra;
    };

    // Sort paths by minX to prune distant pairs via sweep-line
    paths.sort((a, b) => a.minX - b.minX);

    for (let i = 0; i < n; i++) {
      const a = paths[i];
      const limitX = a.maxX + CROSS_PAGE_GAP_TOLERANCE_PT;

      for (let j = i + 1; j < n; j++) {
        const b = paths[j];
        if (b.minX > limitX) {
          break; // Since sorted by minX, no subsequent path can be within tolerance
        }

        const maxTol = a.pageIndex !== b.pageIndex ? CROSS_PAGE_GAP_TOLERANCE_PT : INTRA_PAGE_GAP_TOLERANCE_PT;
        if (
          b.minX > a.maxX + maxTol ||
          a.minY - maxTol > b.maxY ||
          b.minY - maxTol > a.maxY
        ) {
          continue;
        }

        if (find(i) !== find(j) && arePathsConnected(a, b)) {
          union(i, j);
        }
      }
    }

    const components = new Map<number, string[]>();
    for (let i = 0; i < n; i++) {
      const root = find(i);
      const comp = components.get(root);
      if (comp) comp.push(paths[i].elementId);
      else components.set(root, [paths[i].elementId]);
    }

    for (const comp of components.values()) {
      for (const id of comp) {
        result.set(id, comp);
      }
    }
  }

  return result;
}
