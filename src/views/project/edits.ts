import { extractElementStyles, injectStyleIds } from "@/worker/svg-processor";
import * as PrepEngine from "@/views/import/engine";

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
