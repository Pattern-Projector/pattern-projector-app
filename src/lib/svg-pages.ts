/**
 * Pages in a pattern SVG: the pattern itself, then each fabric laid out beside it. The pattern is
 * the SVG's viewBox (what any app shows, and Inkscape's first page). Every page is also a <view>
 * with a <title> (so a link or another app can show it), and an <inkscape:page> in Inkscape's
 * named view (so Inkscape shows them as pages).
 */

const SVG_NS = "http://www.w3.org/2000/svg";
const INKSCAPE_NS = "http://www.inkscape.org/namespaces/inkscape";
const SODIPODI_NS = "http://sodipodi.sourceforge.net/DTD/sodipodi-0.dtd";
const XMLNS_NS = "http://www.w3.org/2000/xmlns/";

/** A page's views and Inkscape pages are ours when their id starts with this. */
const PAGE_ID = "page-";

export interface SvgPage {
  /** Its id, without the prefix: "pattern", or the fabric's id. */
  id: string;
  title: string;
  x: number;
  y: number;
  width: number;
  height: number;
}

/**
 * CSS that shows only one page: a fabric's copies and its outline, or the pattern (null) without its fabrics.
 * `svg` is a selector for the pattern's SVG. The pieces are hidden by what they inherit, not by
 * hiding each one: a copy is a <use> of a piece, and would be hidden with it.
 */
export function onlyPageCss(svg: string, fabric: string | null): string {
  if (fabric === null) return `${svg} g[data-fabric] { visibility: hidden; }`;
  return `${svg} { visibility: hidden; }\n${svg} g[data-fabric="${fabric.replace(/["\\]/g, "")}"] { visibility: visible; }`;
}

const rectText = (p: SvgPage) => [p.x, p.y, p.width, p.height].map((n) => +n.toFixed(3)).join(" ");

/**
 * Writes the pages into an SVG: the first is the viewBox (its width and height keep their scale),
 * and each is a view and an Inkscape page. Pages written before are replaced.
 */
export function writePages(svg: Element, pages: SvgPage[]) {
  removePages(svg);
  if (!pages.length) return;
  const doc = svg.ownerDocument;
  const [first] = pages;
  setViewBox(svg, first);
  // Declared once (an SVG may have them already, written as plain attributes).
  if (!svg.getAttribute("xmlns:inkscape")) svg.setAttributeNS(XMLNS_NS, "xmlns:inkscape", INKSCAPE_NS);
  if (!svg.getAttribute("xmlns:sodipodi")) svg.setAttributeNS(XMLNS_NS, "xmlns:sodipodi", SODIPODI_NS);
  const named = doc.createElementNS(SODIPODI_NS, "sodipodi:namedview");
  named.setAttribute("id", `${PAGE_ID}named-view`);
  for (const page of pages) {
    const view = doc.createElementNS(SVG_NS, "view");
    view.setAttribute("id", PAGE_ID + page.id);
    view.setAttribute("viewBox", rectText(page));
    const title = doc.createElementNS(SVG_NS, "title");
    title.textContent = page.title;
    view.appendChild(title);
    svg.appendChild(view);

    // Inkscape's pages are placed from the first one's corner.
    const ink = doc.createElementNS(INKSCAPE_NS, "inkscape:page");
    ink.setAttribute("id", `${PAGE_ID}inkscape-${page.id}`);
    ink.setAttribute("inkscape:label", page.title);
    ink.setAttribute("x", String(+(page.x - first.x).toFixed(3)));
    ink.setAttribute("y", String(+(page.y - first.y).toFixed(3)));
    ink.setAttribute("width", String(+page.width.toFixed(3)));
    ink.setAttribute("height", String(+page.height.toFixed(3)));
    named.appendChild(ink);
  }
  svg.insertBefore(named, svg.firstChild);
}

/** Takes out the pages this app wrote (views made in other apps stay). */
export function removePages(svg: Element) {
  svg.querySelectorAll(`view[id^="${PAGE_ID}"]`).forEach((v) => v.remove());
  Array.from(svg.children)
    .filter((c) => c.localName === "namedview" && c.getAttribute("id") === `${PAGE_ID}named-view`)
    .forEach((c) => c.remove());
}

/** The pages in an SVG, from its views: the ones this app wrote and any made elsewhere. */
export function readPages(svg: Element): SvgPage[] {
  return Array.from(svg.querySelectorAll("view[viewBox]")).flatMap((view) => {
    const [x, y, width, height] = (view.getAttribute("viewBox") || "").trim().split(/[\s,]+/).map(Number);
    if (![x, y, width, height].every(Number.isFinite) || !(width > 0 && height > 0)) return [];
    const id = view.getAttribute("id") || "";
    return [{
      id: id.startsWith(PAGE_ID) ? id.slice(PAGE_ID.length) : id,
      title: view.querySelector("title")?.textContent?.trim() || id,
      x, y, width, height,
    }];
  });
}

/** The box round every page (the viewBox is one of them), or null for an SVG with no pages. */
export function allPagesBox(svg: Element): { x: number; y: number; width: number; height: number } | null {
  const pages = readPages(svg);
  const vb = viewBoxOf(svg);
  if (!pages.length || !vb) return null;
  let { x, y } = vb;
  let right = vb.x + vb.width;
  let bottom = vb.y + vb.height;
  for (const p of pages) {
    x = Math.min(x, p.x);
    y = Math.min(y, p.y);
    right = Math.max(right, p.x + p.width);
    bottom = Math.max(bottom, p.y + p.height);
  }
  return { x, y, width: right - x, height: bottom - y };
}

/**
 * Shows every page at once: the viewBox grows to take in all of them, and the width and height
 * with it, at the same scale. For the projector, until it can show one page at a time.
 */
export function showAllPages(svg: Element) {
  const box = allPagesBox(svg);
  if (box) setViewBox(svg, { id: "", title: "", ...box });
}

/** Back from every page (see showAllPages) to only the pattern's, as Edit saves it: the viewBox is where the pattern is. */
export function showPatternPage(svg: Element) {
  const pattern = readPages(svg).find((p) => p.id === "pattern");
  if (pattern) setViewBox(svg, pattern);
}

function viewBoxOf(svg: Element): SvgPage | null {
  const [x, y, width, height] = (svg.getAttribute("viewBox") || "").trim().split(/[\s,]+/).map(Number);
  if (![x, y, width, height].every(Number.isFinite) || !(width > 0 && height > 0)) return null;
  return { id: "", title: "", x, y, width, height };
}

/** Sets the viewBox, with the width and height following it at the scale they had ("pt" kept). */
function setViewBox(svg: Element, rect: SvgPage) {
  const before = viewBoxOf(svg);
  for (const [attr, size, was] of [["width", rect.width, before?.width], ["height", rect.height, before?.height]] as const) {
    const m = /^\s*([\d.]+)\s*([a-z%]*)\s*$/i.exec(svg.getAttribute(attr) || "");
    if (m && was && m[2] !== "%") svg.setAttribute(attr, `${+((parseFloat(m[1]) / was) * size).toFixed(4)}${m[2]}`);
  }
  svg.setAttribute("viewBox", rectText(rect));
}
