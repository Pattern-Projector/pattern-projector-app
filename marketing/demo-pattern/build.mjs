/**
 * Builds the demo pattern used in store screenshots and videos: Courtney's own bodice block,
 * graded to three sizes drawn in three line styles, tiled onto A4 pages with overlap.
 * The grading is a simple scale from a fixed point on each piece. Nobody sews from it.
 *
 * Run with `npm run demo-pattern`. Writes marketing/demo-pattern/demo-pattern-a4.pdf.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import * as pdfjs from "pdfjs-dist/legacy/build/pdf.mjs";
import { jsPDF } from "jspdf";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const OUT = path.join(HERE, "demo-pattern-a4.pdf");

const MM = 72 / 25.4;
const IN = 72;

/** A4 in points, the margin the printer leaves, and how much each page repeats of the next. */
const PAGE = { width: 210 * MM, height: 297 * MM };
const MARGIN = 10 * MM;
const OVERLAP = 10 * MM;
/** Space round the pieces and between them on the whole pattern. */
const PAD = 0.5 * IN;
const GAP = 0.75 * IN;

/** Each size: how far it is from the drafted size (M), and its line style. Lines differ by style only. */
export const SIZES = [
  { name: "S", step: -1, dash: [5, 2.5] },
  { name: "M", step: 0, dash: [] },
  { name: "L", step: 1, dash: [9, 2.5, 1.5, 2.5] },
];
export const LINE_WIDTH = 0.75;
/** Grade per size, as a share of the piece: across and down. */
const GRADE = { across: 0.04, down: 0.02 };
/** Page furniture (frame, overlap lines) is grey so it reads apart from the pattern. */
const FURNITURE = 150;

/**
 * The pieces. `pick` finds the piece in its source by where it sits (source points, y up).
 * `grow` is the point each size grows from, as a share of the piece's box from its top left:
 * centre front or back at the waist.
 * `mirror` flips the piece left to right: the front is drafted with its centre front on the right,
 * and the app's bust template has it on the left.
 * `label` is where the label goes, the same way; `align` is the label's side.
 */
const PIECES = [
  {
    id: "A", name: "Front bodice", lines: ["Cut 1 on fold"], source: "Bodice Block.pdf",
    pick: (box) => box.x1 < 800, mirror: true, grow: [0, 1], label: [0.47, 0.5], align: "left",
  },
  {
    id: "B", name: "Back bodice", lines: ["Cut 2"], source: "Bodice Block.pdf",
    pick: (box) => box.x0 > 800, grow: [0, 1], label: [0.85, 0.5], align: "right",
  },
];

// ---------------------------------------------------------------------------------------------
// Reading the sources

/** A path as a list of [op, ...points]: "M", "L", "C" or "Z", points as [x, y]. */
const boxOf = (segs) => {
  const pts = segs.flatMap((s) => s.slice(1));
  const xs = pts.map((p) => p[0]);
  const ys = pts.map((p) => p[1]);
  return { x0: Math.min(...xs), y0: Math.min(...ys), x1: Math.max(...xs), y1: Math.max(...ys) };
};
const area = (b) => (b.x1 - b.x0) * (b.y1 - b.y0);

/** The stroked outlines and filled shapes on a source PDF's page, in points with y up. */
async function readSource(file) {
  const data = new Uint8Array(fs.readFileSync(path.join(HERE, "source", file)));
  const doc = await pdfjs.getDocument({ data, verbosity: 0 }).promise;
  const page = await doc.getPage(1);
  const ops = await page.getOperatorList();
  const NAME = Object.fromEntries(Object.entries(pdfjs.OPS).map(([k, v]) => [v, k]));
  const mul = (a, b) => [
    a[0] * b[0] + a[2] * b[1], a[1] * b[0] + a[3] * b[1],
    a[0] * b[2] + a[2] * b[3], a[1] * b[2] + a[3] * b[3],
    a[0] * b[4] + a[2] * b[5] + a[4], a[1] * b[4] + a[3] * b[5] + a[5],
  ];
  let ctm = [1, 0, 0, 1, 0, 0];
  let width = 1;
  const stack = [];
  const shapes = [];
  ops.fnArray.forEach((fn, i) => {
    const args = ops.argsArray[i];
    const name = NAME[fn];
    if (name === "save") stack.push({ ctm, width });
    else if (name === "restore") ({ ctm, width } = stack.pop());
    else if (name === "transform") ctm = mul(ctm, args);
    else if (name === "setLineWidth") width = args[0];
    else if (name === "constructPath") {
      const at = (x, y) => [ctm[0] * x + ctm[2] * y + ctm[4], ctm[1] * x + ctm[3] * y + ctm[5]];
      const d = Array.from(Object.values(args[1][0] ?? {}));
      const segs = [];
      let k = 0;
      let last = [0, 0];
      while (k < d.length) {
        const op = d[k++];
        if (op === 0 || op === 1) {
          last = at(d[k], d[k + 1]);
          segs.push([op === 0 ? "M" : "L", last]);
          k += 2;
        } else if (op === 2) {
          segs.push(["C", at(d[k], d[k + 1]), at(d[k + 2], d[k + 3]), (last = at(d[k + 4], d[k + 5]))]);
          k += 6;
        } else if (op === 3) {
          // A quadratic curve, as a cubic.
          const c = at(d[k], d[k + 1]);
          const e = at(d[k + 2], d[k + 3]);
          const mix = (p, q) => [p[0] + (2 / 3) * (q[0] - p[0]), p[1] + (2 / 3) * (q[1] - p[1])];
          segs.push(["C", mix(last, c), mix(e, c), e]);
          last = e;
          k += 4;
        } else if (op === 4) segs.push(["Z"]);
      }
      if (segs.length) shapes.push({ paint: NAME[args[0]], width: width * Math.hypot(ctm[0], ctm[1]), segs });
    }
  });
  return shapes;
}

/** A piece's outline (its largest heavy line) and grainline, flipped to y down. */
async function readPiece(piece, cache) {
  cache[piece.source] ??= await readSource(piece.source);
  const shapes = cache[piece.source].filter((s) => piece.pick(boxOf(s.segs)));
  const outline = shapes
    .filter((s) => s.paint === "stroke" && s.width > 2)
    .sort((a, b) => area(boxOf(b.segs)) - area(boxOf(a.segs)))[0];
  // The grainline arrow is a tall, thin filled shape.
  const arrow = shapes.find((s) => s.paint.includes("Fill") && s.paint.startsWith("eo"));
  const sx = piece.mirror ? -1 : 1;
  const flip = (segs) => segs.map(([op, ...pts]) => [op, ...pts.map(([x, y]) => [sx * x, -y])]);
  const segs = flip(outline.segs);
  const grain = arrow ? boxOf(flip(arrow.segs)) : null;
  return { ...piece, segs, grain };
}

// ---------------------------------------------------------------------------------------------
// Grading and layout

/** Points along a path, curves cut into short lines. */
function polyline(segs) {
  const pts = [];
  for (const [op, ...p] of segs) {
    if (op === "M" || op === "L") pts.push(p[0]);
    else if (op === "C") {
      const a = pts[pts.length - 1];
      for (let i = 1; i <= 8; i++) {
        const t = i / 8;
        const u = 1 - t;
        const k = [u * u * u, 3 * u * u * t, 3 * u * t * t, t * t * t];
        pts.push([0, 1].map((j) => k[0] * a[j] + k[1] * p[0][j] + k[2] * p[1][j] + k[3] * p[2][j]));
      }
    }
  }
  return pts;
}

function inside([x, y], poly) {
  let hit = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i];
    const [xj, yj] = poly[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) hit = !hit;
  }
  return hit;
}

/** Whether any of a piece is on a page's box: a line crosses it, or the box is inside the piece. */
function onPage(piece, r) {
  const b = piece.box;
  if (b.x0 > r.x1 || b.x1 < r.x0 || b.y0 > r.y1 || b.y1 < r.y0) return false;
  const within = ([x, y]) => x >= r.x0 && x <= r.x1 && y >= r.y0 && y <= r.y1;
  return piece.sizes.some((s) => {
    const poly = polyline(s.segs);
    return poly.some(within) || inside([(r.x0 + r.x1) / 2, (r.y0 + r.y1) / 2], poly);
  });
}

const mapSegs = (segs, f) => segs.map(([op, ...pts]) => [op, ...pts.map(f)]);

/** Each size's outline, scaled from the piece's grow point. */
function grade(piece) {
  const b = boxOf(piece.segs);
  const gx = b.x0 + piece.grow[0] * (b.x1 - b.x0);
  const gy = b.y0 + piece.grow[1] * (b.y1 - b.y0);
  return SIZES.map((size) => {
    const sx = 1 + GRADE.across * size.step;
    const sy = 1 + GRADE.down * size.step;
    return { size, segs: mapSegs(piece.segs, ([x, y]) => [gx + (x - gx) * sx, gy + (y - gy) * sy]) };
  });
}

/** Moves a piece (all its sizes, grainline and label point) so its biggest size starts at x, y. */
function place(piece, x, y) {
  const big = boxOf(piece.sizes[piece.sizes.length - 1].segs);
  const dx = x - big.x0;
  const dy = y - big.y0;
  const move = ([px, py]) => [px + dx, py + dy];
  const mid = boxOf(piece.segs);
  piece.sizes.forEach((s) => (s.segs = mapSegs(s.segs, move)));
  piece.segs = mapSegs(piece.segs, move);
  if (piece.grain) {
    piece.grain = { x0: piece.grain.x0 + dx, y0: piece.grain.y0 + dy, x1: piece.grain.x1 + dx, y1: piece.grain.y1 + dy };
  }
  piece.labelAt = [
    mid.x0 + dx + piece.label[0] * (mid.x1 - mid.x0),
    mid.y0 + dy + piece.label[1] * (mid.y1 - mid.y0),
  ];
  piece.box = boxOf(piece.sizes.flatMap((s) => s.segs));
}

// ---------------------------------------------------------------------------------------------
// Drawing

function tracePath(doc, segs, f) {
  for (const [op, ...pts] of segs) {
    const p = pts.map(f);
    if (op === "M") doc.moveTo(...p[0]);
    else if (op === "L") doc.lineTo(...p[0]);
    else if (op === "C") doc.curveTo(...p[0], ...p[1], ...p[2]);
    else if (op === "Z") doc.close();
  }
}

function strokeStyle(doc, dash, grey = 0, width = LINE_WIDTH) {
  doc.setDrawColor(grey);
  doc.setLineWidth(width);
  doc.setLineDashPattern(dash, 0);
}

function drawLine(doc, x0, y0, x1, y1) {
  doc.moveTo(x0, y0);
  doc.lineTo(x1, y1);
  doc.stroke();
}

/** A grainline with an arrowhead at each end. */
function drawGrain(doc, g, f) {
  const [x, top] = f([(g.x0 + g.x1) / 2, g.y0]);
  const [, bottom] = f([(g.x0 + g.x1) / 2, g.y1]);
  const head = 6;
  strokeStyle(doc, []);
  drawLine(doc, x, top, x, bottom);
  drawLine(doc, x - head / 2, top + head, x, top);
  drawLine(doc, x, top, x + head / 2, top + head);
  drawLine(doc, x - head / 2, bottom - head, x, bottom);
  drawLine(doc, x, bottom, x + head / 2, bottom - head);
}

/** Every piece, every size, through `f` (pattern points to page points), at `scale` for text. */
function drawPieces(doc, pieces, f, { scale = 1, labels = true } = {}) {
  for (const piece of pieces) {
    for (const { size, segs } of piece.sizes) {
      strokeStyle(doc, size.dash.map((v) => v * scale), 0, LINE_WIDTH * Math.max(scale, 0.5));
      tracePath(doc, segs, f);
      doc.stroke();
    }
    if (!labels) continue;
    if (piece.grain) drawGrain(doc, piece.grain, f);
    const [x, y] = f(piece.labelAt);
    doc.setTextColor(0);
    doc.setFont("helvetica", "bold");
    doc.setFontSize(28);
    doc.text(piece.id, x, y, { align: piece.align });
    doc.setFontSize(14);
    doc.text(piece.name, x, y + 20, { align: piece.align });
    doc.setFont("helvetica", "normal");
    doc.setFontSize(11);
    [...piece.lines, "Sizes S M L"].forEach((line, i) => doc.text(line, x, y + 38 + i * 15, { align: piece.align }));
  }
}

const rowName = (r) => String.fromCharCode(65 + r);

function drawCover(doc, pieces, grid) {
  const left = MARGIN + 8;
  doc.setTextColor(0);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(22);
  doc.text("Bodice block", left, MARGIN + 30);
  doc.setFont("helvetica", "normal");
  doc.setFontSize(11);
  doc.text("Demo pattern for Pattern Projector. Not for sewing.", left, MARGIN + 50);
  doc.text(`Print at 100% on A4. ${grid.pages} pattern pages. Pages overlap by 1 cm.`, left, MARGIN + 66);

  // Sizes, by line style.
  doc.setFont("helvetica", "bold");
  doc.text("Sizes", left, MARGIN + 96);
  doc.setFont("helvetica", "normal");
  SIZES.forEach((size, i) => {
    const y = MARGIN + 116 + i * 18;
    doc.text(size.name, left, y);
    strokeStyle(doc, size.dash);
    drawLine(doc, left + 24, y - 4, left + 124, y - 4);
  });

  // Test squares.
  const sqTop = MARGIN + 96;
  const sqLeft = PAGE.width - MARGIN - 8 - 4 * IN;
  strokeStyle(doc, [], 0, 1);
  doc.rect(sqLeft, sqTop, 4 * IN, 4 * IN);
  doc.rect(sqLeft + 4 * IN - 100 * MM, sqTop + 4 * IN - 100 * MM, 100 * MM, 100 * MM);
  doc.setFontSize(10);
  doc.text("4 in", sqLeft + 6, sqTop + 14);
  doc.text("10 cm", sqLeft + 4 * IN - 6, sqTop + 4 * IN - 6, { align: "right" });

  // How the pages go together.
  const mapTop = sqTop + 4 * IN + 40;
  doc.setFont("helvetica", "bold");
  doc.setFontSize(11);
  doc.text("Assembly", left, mapTop - 10);
  doc.setFont("helvetica", "normal");
  const room = { w: PAGE.width - 2 * (MARGIN + 8), h: PAGE.height - MARGIN - 8 - mapTop };
  const scale = Math.min(room.w / grid.width, room.h / grid.height);
  const mapLeft = left + (room.w - grid.width * scale) / 2;
  const m = ([x, y]) => [mapLeft + x * scale, mapTop + y * scale];
  doc.setFontSize(8);
  for (const tile of grid.tiles) {
    const [x, y] = m([tile.x, tile.y]);
    strokeStyle(doc, [], FURNITURE, 0.5);
    if (tile.page) {
      doc.rect(x, y, grid.box.w * scale, grid.box.h * scale);
      doc.setTextColor(FURNITURE);
      doc.text(`${tile.name}  p${tile.page}`, x + 3, y + 9);
    }
  }
  doc.setTextColor(0);
  drawPieces(doc, pieces, m, { scale, labels: false });
}

// ---------------------------------------------------------------------------------------------

/** The pieces, graded and placed side by side. Sizes are in pattern points with y down. */
export async function layout() {
  const cache = {};
  const pieces = [];
  for (const piece of PIECES) {
    const read = await readPiece(piece, cache);
    read.sizes = grade(read);
    pieces.push(read);
  }
  const [front, back] = pieces;
  place(front, PAD, PAD);
  place(back, front.box.x1 + GAP, PAD);

  const width = Math.max(...pieces.map((p) => p.box.x1)) + PAD;
  const height = Math.max(...pieces.map((p) => p.box.y1)) + PAD;
  return { pieces, width, height };
}

async function main() {
  const { pieces, width, height } = await layout();
  const box = { w: PAGE.width - 2 * MARGIN, h: PAGE.height - 2 * MARGIN };
  const step = { x: box.w - OVERLAP, y: box.h - OVERLAP };
  const cols = Math.ceil((width - OVERLAP) / step.x);
  const rows = Math.ceil((height - OVERLAP) / step.y);

  // Pages with no piece on them aren't printed, as in most print-at-home patterns.
  const tiles = [];
  let page = 1;
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const x = c * step.x;
      const y = r * step.y;
      const on = pieces.filter((p) => onPage(p, { x0: x, y0: y, x1: x + box.w, y1: y + box.h }));
      tiles.push({ r, c, x, y, name: `${rowName(r)}${c + 1}`, pieces: on, page: on.length ? ++page : 0 });
    }
  }
  const grid = { width: cols * step.x + OVERLAP, height: rows * step.y + OVERLAP, box, tiles, pages: page - 1 };

  const doc = new jsPDF({ unit: "pt", format: [PAGE.width, PAGE.height], compress: true });
  doc.setProperties({ title: "Bodice block (demo pattern)", author: "Pattern Projector" });
  drawCover(doc, pieces, grid);
  doc.setFontSize(9);
  doc.text("1", PAGE.width - MARGIN, PAGE.height - MARGIN / 2 + 3, { align: "right" });

  for (const tile of tiles.filter((t) => t.page)) {
    doc.addPage([PAGE.width, PAGE.height]);
    const f = ([x, y]) => [MARGIN + x - tile.x, MARGIN + y - tile.y];

    // The pattern, clipped to the page's box.
    doc.saveGraphicsState();
    doc.rect(MARGIN, MARGIN, box.w, box.h, null);
    doc.clip();
    doc.discardPath();
    drawPieces(doc, tile.pieces, f);
    doc.restoreGraphicsState();

    // Frame, and where this page overlaps the pages before it: on the left and top, so the line is
    // on top once the pages are stitched (each page covers the strip of the one before).
    strokeStyle(doc, [], FURNITURE, 0.5);
    doc.rect(MARGIN, MARGIN, box.w, box.h);
    strokeStyle(doc, [6, 3], FURNITURE, 0.5);
    if (tile.c > 0) drawLine(doc, MARGIN + OVERLAP, MARGIN, MARGIN + OVERLAP, MARGIN + box.h);
    if (tile.r > 0) drawLine(doc, MARGIN, MARGIN + OVERLAP, MARGIN + box.w, MARGIN + OVERLAP);

    doc.setTextColor(FURNITURE);
    doc.setFont("helvetica", "normal");
    doc.setFontSize(9);
    doc.text(tile.name, MARGIN, MARGIN / 2 + 3);
    doc.text(String(tile.page), PAGE.width - MARGIN, PAGE.height - MARGIN / 2 + 3, { align: "right" });
  }

  fs.writeFileSync(OUT, Buffer.from(doc.output("arraybuffer")));
  // The import view's page range for these pages, 0 for a page left out (blank pages at the end dropped).
  const order = tiles.map((t) => t.page);
  while (order[order.length - 1] === 0) order.pop();
  const range = order.reduce((runs, n) => {
    const last = runs[runs.length - 1];
    if (n && last && last[1] && n === last[1] + 1) last[1] = n;
    else runs.push([n, n]);
    return runs;
  }, []).map(([a, z]) => (a === z ? `${a}` : `${a}-${z}`)).join(",");
  console.log(`${path.relative(process.cwd(), OUT)}: ${grid.pages} pattern pages and a cover.`);
  console.log(`Stitch: pages ${range}, ${cols} across, overlap ${(2 * MARGIN + OVERLAP).toFixed(1)} pt.`);
}

// Other scripts (the feature graphic) import `layout`; only run the build when started directly.
if (process.argv[1] === fileURLToPath(import.meta.url)) await main();
