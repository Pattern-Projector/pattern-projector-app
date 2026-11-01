import { extractElementStyles, injectStyleIds } from "@/worker/svg-processor";
import * as PrepEngine from "@/views/import/engine";

const EDITS_STYLE_ID = "pp-project-edits";
const HIGHLIGHT_STYLE_ID = "pp-project-highlight";
const HIT_TESTING_CLASS = "pp-hit-testing";
const HIT_TESTING_FILL_CLASS = "pp-hit-testing-fill";
// Same purple the import view uses for selected lines.
const HIGHLIGHT_LIGHT_HEX = "#7e22ce";
/**
 * In the dark and green themes the projector reduces every colour to one hue, so selected
 * lines are drawn in this marker colour instead and the WebGL shader swaps it for the
 * dark-theme purple (see webgl-renderer.ts).
 */
export const SELECTION_MARKER_HEX = "#ff00ff";
const SVG_NS = "http://www.w3.org/2000/svg";

interface SavedStyleEdit {
  hidden?: boolean;
  fontSize?: number;
}

export const baseStyleId = (id: string) => id.split(":::")[0].replace("#", "");

// Paths (individual elements) hidden in the project view, persisted with the SVG.
let hiddenElementIds = new Set<string>();
// Each entry is one "Hide" action, so it can be undone.
let hideHistory: string[][] = [];

export const getHiddenElementCount = () => hiddenElementIds.size;
export const canUndoHide = () => hideHistory.length > 0;

/*
 * Undo / redo for the show/hide tool (style visibility and hidden paths), matching the import
 * view: each Hide, Keep or Show all is one step.
 */
interface EditSnapshot {
  styles: { id: string; visible?: boolean }[];
  hidden: string[];
}
let undoStack: EditSnapshot[] = [];
let redoStack: EditSnapshot[] = [];
let historyListener: (() => void) | null = null;

const takeSnapshot = (): EditSnapshot => ({
  styles: (PrepEngine.cachedPrepData?.lineStyles || []).map((s: any) => ({ id: s.id, visible: s.visible })),
  hidden: Array.from(hiddenElementIds),
});

function restoreSnapshot(snap: EditSnapshot) {
  const byId = new Map(snap.styles.map((s) => [s.id, s]));
  (PrepEngine.cachedPrepData?.lineStyles || []).forEach((s: any) => {
    const saved = byId.get(s.id);
    if (saved) s.visible = saved.visible;
  });
  hiddenElementIds = new Set(snap.hidden);
  hideHistory = [];
}

/** Runs a show/hide change as one undoable step. */
export function recordEdit(change: () => void) {
  const before = takeSnapshot();
  change();
  undoStack.push(before);
  redoStack = [];
}

export const canUndoEdit = () => undoStack.length > 0;
export const canRedoEdit = () => redoStack.length > 0;

export function undoEdit(): boolean {
  const prev = undoStack.pop();
  if (!prev) return false;
  redoStack.push(takeSnapshot());
  restoreSnapshot(prev);
  historyListener?.();
  return true;
}

export function redoEdit(): boolean {
  const next = redoStack.pop();
  if (!next) return false;
  undoStack.push(takeSnapshot());
  restoreSnapshot(next);
  historyListener?.();
  return true;
}

/** Called after undo / redo so the view can re-apply edits and refresh its toolbar. */
export function setEditHistoryListener(listener: (() => void) | null) {
  historyListener = listener;
}

export function resetEditHistory() {
  undoStack = [];
  redoStack = [];
}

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
  hideHistory = [];
  resetEditHistory();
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
export function applyStyleEdits(patternLayer: HTMLElement, resetCopies: HTMLElement[], onChanged?: () => void) {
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
  onChanged?.();
}

/** Hides the given paths (one undoable step). */
export function hideElements(ids: Iterable<string>) {
  const added = Array.from(ids).filter((id) => !hiddenElementIds.has(id));
  if (!added.length) return;
  added.forEach((id) => hiddenElementIds.add(id));
  hideHistory.push(added);
}

/** Shows the paths hidden by the most recent hide. */
export function undoHide() {
  const last = hideHistory.pop();
  last?.forEach((id) => hiddenElementIds.delete(id));
}

/** Shows every hidden path. */
export function showAllElements() {
  hiddenElementIds = new Set();
  hideHistory = [];
}

const isDarkTheme = () => {
  const theme = typeof document !== "undefined" ? document.documentElement.dataset.theme || "light" : "light";
  return theme === "dark" || theme === "green";
};

/**
 * Colours the selected style groups / paths so the selection shows on the projected pattern.
 * Returns true when the markup changed (callers then refresh copies / the WebGL texture).
 */
export function applyStyleHighlight(patternLayer: HTMLElement, groupIds: string[], elementIds: string[] = []): boolean {
  const svg = patternLayer.querySelector("svg");
  if (!svg) return false;
  const existing = svg.querySelector(`style#${HIGHLIGHT_STYLE_ID}`);
  const color = isDarkTheme() ? SELECTION_MARKER_HEX : HIGHLIGHT_LIGHT_HEX;
  const selectors = [
    ...groupIds.map((gid) => `[data-style-group-id="${gid}"]`),
    ...elementIds.map((id) => `[data-element-id="${id}"]`),
  ];
  const css = selectors
    .map((sel) =>
      `${sel}:not([data-seam-role="mask"]):not(#_) { stroke: ${color} !important; }\n` +
      `text${sel}:not(#_), text${sel} tspan:not(#_), path${sel}:not([stroke]):not(#_), path${sel}[stroke="none"]:not(#_) { fill: ${color} !important; }\n`
    )
    .join("");
  if (!css) {
    if (!existing) return false;
    existing.remove();
    return true;
  }
  if (existing?.textContent === css) return false;
  const style = existing || document.createElementNS(SVG_NS, "style");
  style.setAttribute("id", HIGHLIGHT_STYLE_ID);
  style.textContent = css;
  if (!existing) svg.appendChild(style);
  return true;
}

/** Removes selection-only markup from a pattern SVG before it is saved or exported. */
export function stripTransientMarkup(svg: Element) {
  svg.querySelectorAll(`style#${HIGHLIGHT_STYLE_ID}`).forEach((el) => el.remove());
}

// Probe rings of increasing radius around the tap (nearest first) so a finger can pick thin lines.
const HIT_OFFSETS: [number, number][] = [[0, 0]];
for (let r = 2; r <= 14; r += 2) {
  const n = Math.max(8, Math.ceil((2 * Math.PI * r) / 2));
  for (let a = 0; a < n; a++) {
    HIT_OFFSETS.push([r * Math.cos((2 * Math.PI * a) / n), r * Math.sin((2 * Math.PI * a) / n)]);
  }
}

/**
 * Finds the element under a screen point on the projected pattern and returns the value of
 * `attr` on it (data-style-group-id for styles, data-element-id for paths). The pattern SVG is
 * normally hidden behind the WebGL canvas with pointer events off, so it is briefly made
 * hit-testable (synchronously, so nothing is painted in between). Strokes and text are tried
 * first so a filled background shape doesn't swallow taps meant for the lines on top of it.
 */
export function hitTestPattern(
  workspace: HTMLElement,
  patternLayer: HTMLElement,
  clientX: number,
  clientY: number,
  attr: "data-style-group-id" | "data-element-id" = "data-style-group-id"
): string | null {
  if (typeof document.elementsFromPoint !== "function") return null;
  const probe = () => {
    for (const [dx, dy] of HIT_OFFSETS) {
      for (const hit of document.elementsFromPoint(clientX + dx, clientY + dy)) {
        if (!patternLayer.contains(hit)) continue;
        const value = hit.closest(`[${attr}]`)?.getAttribute(attr);
        if (value) return value.replace("#", "");
      }
    }
    return null;
  };
  workspace.classList.add(HIT_TESTING_CLASS);
  try {
    const onStroke = probe();
    if (onStroke) return onStroke;
    workspace.classList.add(HIT_TESTING_FILL_CLASS);
    return probe();
  } finally {
    workspace.classList.remove(HIT_TESTING_CLASS, HIT_TESTING_FILL_CLASS);
  }
}

/**
 * Toggles a style group's selection the same way the import view does (bookmark on/off) and
 * returns the style group that should be shown in the inspector.
 */
export function toggleStyleSelection(groupId: string, currentSelectedId: string | null): string | null {
  const styles = PrepEngine.cachedPrepData?.lineStyles || [];
  const group = styles.filter((s: any) => baseStyleId(s.id) === groupId);
  if (!group.length) return currentSelectedId;
  const willSelect = !group.some((s: any) => s.bookmarked);
  group.forEach((s: any) => (s.bookmarked = willSelect));
  if (willSelect) return groupId;
  if (currentSelectedId !== groupId) return currentSelectedId;
  const next = styles.find((s: any) => s.bookmarked);
  return next ? baseStyleId(next.id) : null;
}

/** Style groups currently selected (bookmarked) in the project Styles panel. */
export function getSelectedStyleGroupIds(selectedId: string | null): string[] {
  const ids = new Set<string>();
  (PrepEngine.cachedPrepData?.lineStyles || []).forEach((s: any) => {
    if (s.bookmarked && s.visible !== false) ids.add(baseStyleId(s.id));
  });
  if (selectedId) ids.add(selectedId);
  return Array.from(ids);
}

/** Clears every style selection (used when the Styles panel closes). */
export function clearStyleSelection() {
  (PrepEngine.cachedPrepData?.lineStyles || []).forEach((s: any) => (s.bookmarked = false));
}
