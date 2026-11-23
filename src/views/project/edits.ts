import { extractElementStyles, injectStyleIds } from "@/worker/svg-processor";
import * as PrepEngine from "@/views/import/engine";
import { parseSvgLengthToPixels } from "@/lib/unit-utils";
import {
  DRAFTING_TEXT_FONT,
  DRAFTING_TEXT_LINE_HEIGHT,
  draftingLineExtent,
  draftingLinePathD,
  draftingTextBox,
  draftingTextToPattern,
  type DraftingLine,
  type DraftingText,
} from "./engine";

const EDITS_STYLE_ID = "pp-project-edits";
const SVG_NS = "http://www.w3.org/2000/svg";

interface SavedStyleEdit {
  hidden?: boolean;
  fontSize?: number;
}

const baseStyleId = (id: string) => id.split(":::")[0].replace("#", "");

// Paths hidden at import, kept in the SVG (see embedImportEdits).
let hiddenElementIds = new Set<string>();

/** Ensures every styled element carries data-style-group-id / data-element-id (idempotent). */
export function tagSvgForEditing(svg: string): string {
  if (svg.includes("data-style-group-id=")) return svg;
  return injectStyleIds(svg, 0);
}

function readEditsTag(svg: string): string | undefined {
  return svg.match(new RegExp(`<style[^>]*${EDITS_STYLE_ID}[^>]*>`))?.[0];
}

/** Reads style edits persisted into a previously saved SVG by {@link applyStyleEdits}. */
function readSavedEdits(svg: string): Record<string, SavedStyleEdit> {
  const raw = readEditsTag(svg)?.match(/data-edits="([^"]*)"/)?.[1];
  if (!raw) return {};
  try {
    return JSON.parse(decodeURIComponent(raw));
  } catch {
    return {};
  }
}

function readSavedHiddenElements(svg: string): string[] {
  const raw = readEditsTag(svg)?.match(/data-hidden-elements="([^"]*)"/)?.[1];
  if (!raw) return [];
  try {
    const ids = JSON.parse(decodeURIComponent(raw));
    return Array.isArray(ids) ? ids.map(String) : [];
  } catch {
    return [];
  }
}

/**
 * Populates PrepEngine.cachedPrepData.lineStyles from the pattern SVG and restores the
 * style and path edits saved in it.
 */
export function loadStylesFromSvg(svg: string) {
  hiddenElementIds = new Set(readSavedHiddenElements(svg));
  const data = PrepEngine.cachedPrepData;
  if (!data) return;
  const saved = readSavedEdits(svg);
  data.lineStyles = extractElementStyles(svg).map((s: any) => {
    const gid = baseStyleId(s.id);
    const variants = [...new Set<string>(Array.isArray(s.variants) ? s.variants : Array.from(s.variants || []))].sort();
    const edit = saved[gid] || {};
    return {
      ...s,
      id: `${gid}:::${variants.join(";")}`,
      variants,
      visible: !edit.hidden,
      fontSizeOverride: edit.fontSize,
    };
  });
}

function collectEdits(lineStyles: any[], include: { fontSize: boolean }): Record<string, SavedStyleEdit> {
  const edits: Record<string, SavedStyleEdit> = {};
  lineStyles.forEach((s: any) => {
    const e: SavedStyleEdit = {};
    if (s.visible === false) e.hidden = true;
    if (include.fontSize && s.fontSizeOverride !== undefined) e.fontSize = s.fontSizeOverride;
    if (Object.keys(e).length) edits[baseStyleId(s.id)] = e;
  });
  return edits;
}

function buildCss(edits: Record<string, SavedStyleEdit>, hiddenElements: Iterable<string>): string {
  let css = Object.entries(edits)
    .map(([gid, e]) => {
      const sel = `[data-style-group-id="${gid}"]`;
      let rules = "";
      if (e.hidden) rules += `${sel} { display: none !important; }\n`;
      if (e.fontSize !== undefined) rules += `text${sel}, tspan${sel} { font-size: ${e.fontSize}px !important; }\n`;
      return rules;
    })
    .join("");
  const elementSelectors = Array.from(hiddenElements).map((id) => `[data-element-id="${id}"]`);
  if (elementSelectors.length) css += `${elementSelectors.join(",\n")} { display: none !important; }\n`;
  return css;
}

function buildEditsStyleTag(edits: Record<string, SavedStyleEdit>, hiddenElements: string[]): string {
  const editsAttr = encodeURIComponent(JSON.stringify(edits));
  const hiddenAttr = encodeURIComponent(JSON.stringify(hiddenElements));
  return `<style id="${EDITS_STYLE_ID}" data-edits="${editsAttr}" data-hidden-elements="${hiddenAttr}">${buildCss(edits, hiddenElements)}</style>`;
}

/**
 * Embeds the styles and paths hidden in the import view into an exported SVG as project
 * edits, so the project view can show them again instead of them being baked out of the file.
 * Font size overrides are already baked into the export, so only visibility is carried.
 */
export function embedImportEdits(svg: string, lineStyles: any[], hiddenElements: string[] = []): string {
  const edits = collectEdits(lineStyles || [], { fontSize: false });
  const elements = Array.from(new Set(hiddenElements.filter(Boolean)));
  if ((!Object.keys(edits).length && !elements.length) || svg.includes(EDITS_STYLE_ID)) return svg;
  return svg.replace(/<svg\b[^>]*>/, (open) => `${open}${buildEditsStyleTag(edits, elements)}`);
}

/**
 * Writes the current style and path edits into the pattern SVG as a <style> element so they
 * render immediately and are serialized with the saved file.
 */
export function applyStyleEdits(patternLayer: HTMLElement, resetCopies: HTMLElement[]) {
  const edits = collectEdits(PrepEngine.cachedPrepData?.lineStyles || [], { fontSize: true });
  const hidden = Array.from(hiddenElementIds);
  const css = buildCss(edits, hidden);
  const editsAttr = encodeURIComponent(JSON.stringify(edits));
  const hiddenAttr = encodeURIComponent(JSON.stringify(hidden));

  patternLayer.querySelectorAll("svg").forEach((svg) => {
    let style = svg.querySelector(`style#${EDITS_STYLE_ID}`);
    if (!css) {
      style?.remove();
      return;
    }
    if (!style) {
      style = document.createElementNS(SVG_NS, "style");
      style.setAttribute("id", EDITS_STYLE_ID);
      svg.insertBefore(style, svg.firstChild);
    }
    style.setAttribute("data-edits", editsAttr);
    style.setAttribute("data-hidden-elements", hiddenAttr);
    style.textContent = css;
  });

  // Magnifier / mirrored copies are rebuilt lazily from the pattern layer's markup.
  resetCopies.forEach((c) => (c.innerHTML = ""));
}

interface ProjectRectAnnotation {
  x: number;
  y: number;
  w: number;
  h: number;
  unit: "in" | "cm";
}

export interface MarkingsData {
  rectangles: ProjectRectAnnotation[];
  draftingLines: DraftingLine[];
  draftingTexts: DraftingText[];
}

function svgDimensions(svgEl: SVGSVGElement, totalW?: number, totalH?: number) {
  let vbMinX = 0;
  let vbMinY = 0;
  let vbW = totalW || 1000;
  let vbH = totalH || 800;
  const vbAttr = svgEl.getAttribute("viewBox");
  if (vbAttr) {
    const parts = vbAttr.split(/[\s,]+/).map(Number);
    if (parts.length === 4 && parts.every((n) => !isNaN(n))) {
      [vbMinX, vbMinY, vbW, vbH] = parts;
    }
  }
  const pxW = totalW && totalW > 0 ? totalW : parseSvgLengthToPixels(svgEl.getAttribute("width"), vbW);
  const pxH = totalH && totalH > 0 ? totalH : parseSvgLengthToPixels(svgEl.getAttribute("height"), vbH);
  const scaleX = pxW > 0 ? vbW / pxW : 1;
  const scaleY = pxH > 0 ? vbH / pxH : 1;
  return { vbMinX, vbMinY, vbW, vbH, scaleX, scaleY };
}

/**
 * Writes Project's drawings into `<g id="Markings" data-piece="Markings">` on `svgEl` (replacing
 * any earlier Markings or legacy `.drafting-annotations` group) and returns the expanded bounds.
 */
export function writeMarkingsToSvgEl(
  doc: Document,
  svgEl: SVGSVGElement,
  data: MarkingsData,
  dims: { totalW?: number; totalH?: number } = {},
): { minX: number; minY: number; maxX: number; maxY: number } {
  svgEl.querySelectorAll('g[data-piece="Markings"], g#Markings, .drafting-annotations').forEach((el) => el.remove());

  const { vbMinX, vbMinY, vbW, vbH, scaleX, scaleY } = svgDimensions(svgEl, dims.totalW, dims.totalH);
  let minX = vbMinX;
  let minY = vbMinY;
  let maxX = vbMinX + vbW;
  let maxY = vbMinY + vbH;

  if (data.rectangles.length === 0 && data.draftingLines.length === 0 && data.draftingTexts.length === 0) {
    return { minX, minY, maxX, maxY };
  }

  const toSvgX = (px: number) => vbMinX + px * scaleX;
  const toSvgY = (py: number) => vbMinY + py * scaleY;
  const toSvgW = (pw: number) => pw * scaleX;
  const toSvgH = (ph: number) => ph * scaleY;
  const expandBounds = (x: number, y: number, pad = 0) => {
    if (x - pad < minX) minX = x - pad;
    if (y - pad < minY) minY = y - pad;
    if (x + pad > maxX) maxX = x + pad;
    if (y + pad > maxY) maxY = y + pad;
  };

  const group = doc.createElementNS(SVG_NS, "g");
  group.setAttribute("id", "Markings");
  group.setAttribute("data-piece", "Markings");
  group.setAttribute("data-paper-data", JSON.stringify({ isMarkings: true }));

  data.rectangles.forEach((rect) => {
    const rx = toSvgX(rect.x);
    const ry = toSvgY(rect.y);
    const rw = toSvgW(rect.w);
    const rh = toSvgH(rect.h);
    const pad = 4 * Math.max(scaleX, scaleY);
    expandBounds(rx, ry, pad);
    expandBounds(rx + rw, ry + rh, pad);

    const rectEl = doc.createElementNS(SVG_NS, "rect");
    rectEl.setAttribute("x", rx.toString());
    rectEl.setAttribute("y", ry.toString());
    rectEl.setAttribute("width", rw.toString());
    rectEl.setAttribute("height", rh.toString());
    rectEl.setAttribute("fill", "none");
    rectEl.setAttribute("stroke", "#000");
    rectEl.setAttribute("stroke-width", "4");
    rectEl.setAttribute("vector-effect", "non-scaling-stroke");
    rectEl.setAttribute("data-paper-data", JSON.stringify({ isRectangle: true }));
    group.appendChild(rectEl);
  });

  data.draftingLines.forEach((line) => {
    const toSvg = (p: { x: number; y: number }) => ({ x: toSvgX(p.x), y: toSvgY(p.y) });
    const d = draftingLinePathD(line, toSvg);
    if (!d) return;
    const pad = (line.lineWeight || 2) * Math.max(scaleX, scaleY);
    draftingLineExtent(line).forEach((p) => {
      const q = toSvg(p);
      expandBounds(q.x, q.y, pad);
    });

    const pathEl = doc.createElementNS(SVG_NS, "path");
    pathEl.setAttribute("d", d);
    pathEl.setAttribute("fill", "none");
    pathEl.setAttribute("stroke", "#000");
    pathEl.setAttribute("stroke-width", (line.lineWeight || 2).toString());
    pathEl.setAttribute("stroke-linejoin", "round");
    pathEl.setAttribute("vector-effect", "non-scaling-stroke");
    group.appendChild(pathEl);
  });

  data.draftingTexts.forEach((textObj) => {
    const tx = toSvgX(textObj.x);
    const ty = toSvgY(textObj.y);
    const fs = toSvgH(textObj.fontSize);
    const box = draftingTextBox(textObj);
    for (const [bx, by] of [[box.x0, box.y0], [box.x1, box.y0], [box.x1, box.y1], [box.x0, box.y1]]) {
      const p = draftingTextToPattern(textObj, { x: bx, y: by });
      expandBounds(toSvgX(p.x), toSvgY(p.y), 0);
    }

    const textEl = doc.createElementNS(SVG_NS, "text");
    textEl.setAttribute("x", tx.toString());
    textEl.setAttribute("y", ty.toString());
    textEl.setAttribute("font-size", fs.toString());
    textEl.setAttribute("font-family", DRAFTING_TEXT_FONT);
    if (textObj.rotation) textEl.setAttribute("transform", `rotate(${textObj.rotation} ${tx} ${ty})`);
    textEl.setAttribute("fill", "#000");
    textEl.setAttribute("text-anchor", "middle");
    textEl.setAttribute("dominant-baseline", "middle");
    box.lines.forEach((l, i) => {
      const tspan = doc.createElementNS(SVG_NS, "tspan");
      tspan.setAttribute("x", tx.toString());
      if (i > 0) tspan.setAttribute("dy", `${DRAFTING_TEXT_LINE_HEIGHT}em`);
      tspan.textContent = l;
      textEl.appendChild(tspan);
    });
    group.appendChild(textEl);
  });

  svgEl.appendChild(group);
  return { minX, minY, maxX, maxY };
}

/** Updates the `<g id="Markings" data-piece="Markings">` piece inside an SVG string. */
/**
 * Whether a pattern's SVG can hold markings (rectangles, drafting) at all: a quick look at the
 * text, so a big pattern without any isn't read in full to find none.
 */
export function mayHaveMarkings(svgText: string): boolean {
  return svgText.includes("Markings") || svgText.includes("drafting-annotations");
}

export function syncMarkingsInSvg(svgText: string, data: MarkingsData): string {
  if (!svgText || typeof DOMParser === "undefined") return svgText;
  const nothingToWrite = data.rectangles.length === 0 && data.draftingLines.length === 0 && data.draftingTexts.length === 0;
  if (nothingToWrite && !mayHaveMarkings(svgText)) return svgText;
  try {
    const doc = new DOMParser().parseFromString(svgText, "image/svg+xml");
    const svgEl = doc.documentElement as unknown as SVGSVGElement | null;
    if (!svgEl || svgEl.tagName.toLowerCase() !== "svg") return svgText;
    writeMarkingsToSvgEl(doc, svgEl, data);
    return new XMLSerializer().serializeToString(doc);
  } catch {
    return svgText;
  }
}

function parseMarkingsPath(d: string, fromSvg: (x: number, y: number) => { x: number; y: number }, unit: "in" | "cm", lineWeight: number): DraftingLine | null {
  const tokens = d.match(/[MLCZmlcz]|-?\d*\.?\d+(?:[eE][+-]?\d+)?/g);
  if (!tokens || tokens.length === 0) return null;
  const nodes: DraftingLine["nodes"] = [];
  let closed = false;
  let i = 0;
  let cmd = "";
  const num = () => Number(tokens[i++]);
  while (i < tokens.length) {
    if (/^[MLCZmlcz]$/.test(tokens[i])) {
      cmd = tokens[i++];
      if (cmd === "Z" || cmd === "z") {
        closed = true;
        continue;
      }
    }
    if (cmd === "M" && i + 1 < tokens.length) {
      const p = fromSvg(num(), num());
      nodes.push({ x: p.x, y: p.y });
      cmd = "L";
    } else if (cmd === "L" && i + 1 < tokens.length) {
      const p = fromSvg(num(), num());
      nodes.push({ x: p.x, y: p.y });
    } else if (cmd === "C" && i + 5 < tokens.length) {
      const c1 = fromSvg(num(), num());
      const c2 = fromSvg(num(), num());
      const p = fromSvg(num(), num());
      const prev = nodes[nodes.length - 1];
      if (prev) prev.out = c1;
      nodes.push({ x: p.x, y: p.y, in: c2, smooth: true });
    } else {
      i++;
    }
  }
  if (closed && nodes.length >= 2) {
    const first = nodes[0];
    const last = nodes[nodes.length - 1];
    if (Math.hypot(first.x - last.x, first.y - last.y) < 1e-3) {
      if (last.in) first.in = last.in;
      nodes.pop();
    }
  }
  return nodes.length >= 2 ? { nodes, ...(closed ? { closed: true } : {}), unit, lineWeight } : null;
}

/** Reads `<g data-piece="Markings">` (or legacy `.drafting-annotations`) from an SVG element. */
export function readMarkingsFromSvgEl(
  svgEl: SVGSVGElement,
  unit: "in" | "cm" = "in",
  dims: { totalW?: number; totalH?: number } = {},
): MarkingsData | null {
  const markingsGroup = svgEl.querySelector('g[data-piece="Markings"], g#Markings');
  if (markingsGroup) {
    const { vbMinX, vbMinY, scaleX, scaleY } = svgDimensions(svgEl, dims.totalW, dims.totalH);
    const fromSvg = (sx: number, sy: number) => ({
      x: (sx - vbMinX) / (scaleX || 1),
      y: (sy - vbMinY) / (scaleY || 1),
    });
    const rectangles: ProjectRectAnnotation[] = [];
    const draftingLines: DraftingLine[] = [];
    const draftingTexts: DraftingText[] = [];

    markingsGroup.querySelectorAll("rect").forEach((r) => {
      const p = fromSvg(Number(r.getAttribute("x")) || 0, Number(r.getAttribute("y")) || 0);
      const w = (Number(r.getAttribute("width")) || 0) / (scaleX || 1);
      const h = (Number(r.getAttribute("height")) || 0) / (scaleY || 1);
      if (w > 0 && h > 0) rectangles.push({ x: p.x, y: p.y, w, h, unit });
    });

    markingsGroup.querySelectorAll("path").forEach((pEl) => {
      const d = pEl.getAttribute("d") || "";
      const lw = Number(pEl.getAttribute("stroke-width")) || 2;
      const line = parseMarkingsPath(d, fromSvg, unit, lw);
      if (line) draftingLines.push(line);
    });

    markingsGroup.querySelectorAll("text").forEach((tEl, idx) => {
      const p = fromSvg(Number(tEl.getAttribute("x")) || 0, Number(tEl.getAttribute("y")) || 0);
      const fs = (Number(tEl.getAttribute("font-size")) || 24) / (scaleY || 1);
      const tspans = Array.from(tEl.querySelectorAll("tspan")).map((ts) => ts.textContent || "");
      const text = tspans.length > 0 ? tspans.join("\n") : (tEl.textContent || "");
      const rotMatch = (tEl.getAttribute("transform") || "").match(/rotate\((-?\d*\.?\d+)/);
      const rotation = rotMatch ? Number(rotMatch[1]) : 0;
      if (text.trim()) {
        draftingTexts.push({ id: `m-${idx}`, x: p.x, y: p.y, text, fontSize: fs, rotation, unit });
      }
    });

    return { rectangles, draftingLines, draftingTexts };
  }

  const legacyGroup = svgEl.querySelector(".drafting-annotations");
  const draftingJson = legacyGroup?.getAttribute("data-drafting-json");
  if (draftingJson) {
    try {
      const parsed = JSON.parse(draftingJson);
      return {
        rectangles: Array.isArray(parsed.rectangles) ? parsed.rectangles : [],
        draftingLines: Array.isArray(parsed.draftingLines) ? parsed.draftingLines : [],
        draftingTexts: Array.isArray(parsed.draftingTexts) ? parsed.draftingTexts : [],
      };
    } catch {
      return null;
    }
  }
  return null;
}
