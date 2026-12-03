/**
 * Page matter: lines and text that sit in the same spot on every page (a border, crop marks, a
 * test square, a page footer). It's shown as a layer of its own in the Show list, so it can be
 * hidden at once. Pictures aren't page matter.
 */
import { t } from "@/lib/i18n";
import type { Layer } from "@/components/layer-list";

/** How far apart (in the page's units) two marks can sit and still be in the same spot. */
const TOLERANCE = 1.5;

const SHAPES = "path, line, polyline, polygon, rect, circle, ellipse, text";

interface Mark {
  id: string;
  /** What must be the same on every page: the kind of mark, its text, its size in numbers. */
  key: string;
  /** Where it sits: left, top, right, bottom. */
  box: [number, number, number, number];
}

const numbersIn = (text: string | null | undefined) => (text?.match(/-?\d*\.?\d+(?:e-?\d+)?/gi) ?? []).map(Number);

/** The matrix a transform attribute makes: a b c d e f. Anything but matrix and translate counts as none. */
function matrixOf(transform: string | null): number[] {
  if (!transform) return [1, 0, 0, 1, 0, 0];
  const n = numbersIn(transform);
  if (/^\s*matrix/i.test(transform) && n.length === 6) return n;
  if (/^\s*translate/i.test(transform)) return [1, 0, 0, 1, n[0] ?? 0, n[1] ?? 0];
  return [1, 0, 0, 1, 0, 0];
}

function markOf(el: Element): Mark | null {
  const id = el.getAttribute("data-element-id");
  if (!id) return null;
  const tag = el.localName;
  let xs: number[] = [];
  let ys: number[] = [];
  const pairs = (nums: number[]) => {
    for (let i = 0; i + 1 < nums.length; i += 2) {
      xs.push(nums[i]);
      ys.push(nums[i + 1]);
    }
  };
  let size = 0;
  if (tag === "path" || tag === "polyline" || tag === "polygon") {
    const nums = numbersIn(el.getAttribute(tag === "path" ? "d" : "points"));
    pairs(nums);
    size = nums.length;
  } else if (tag === "line") {
    const [x1, y1, x2, y2] = ["x1", "y1", "x2", "y2"].map((a) => Number(el.getAttribute(a)) || 0);
    xs = [x1, x2];
    ys = [y1, y2];
  } else if (tag === "rect") {
    const [x, y, w, h] = ["x", "y", "width", "height"].map((a) => Number(el.getAttribute(a)) || 0);
    xs = [x, x + w];
    ys = [y, y + h];
  } else if (tag === "circle" || tag === "ellipse") {
    const [cx, cy, r, rx, ry] = ["cx", "cy", "r", "rx", "ry"].map((a) => Number(el.getAttribute(a)) || 0);
    xs = [cx - (rx || r), cx + (rx || r)];
    ys = [cy - (ry || r), cy + (ry || r)];
  } else {
    // Text: where it starts.
    const [x, y] = [numbersIn(el.getAttribute("x"))[0] ?? 0, numbersIn(el.getAttribute("y"))[0] ?? 0];
    xs = [x];
    ys = [y];
  }
  if (xs.length === 0) return null;
  const text = tag === "text" ? (el.textContent ?? "").replace(/\s+/g, " ").trim() : "";
  if (tag === "text" && !text) return null;

  // Its own transform moves it; a turn or a scale must match, and so must every group round it.
  const [a, b, c, d, e, f] = matrixOf(el.getAttribute("transform"));
  let around = "";
  for (let p = el.parentElement; p; p = p.parentElement) around += p.getAttribute("transform") ?? "";
  const box: Mark["box"] = [Math.min(...xs) + e, Math.min(...ys) + f, Math.max(...xs) + e, Math.max(...ys) + f];
  return { id, key: [tag, text, size, a, b, c, d, around].join("|"), box };
}

function marksOf(svg: string): Mark[] {
  const doc = new DOMParser().parseFromString(svg, "image/svg+xml");
  const marks: Mark[] = [];
  doc.querySelectorAll(SHAPES).forEach((el) => {
    if (el.closest("defs, clipPath, mask, pattern, marker, symbol")) return;
    const mark = markOf(el);
    if (mark) marks.push(mark);
  });
  return marks;
}

const sameSpot = (a: Mark["box"], b: Mark["box"]) => a.every((v, i) => Math.abs(v - b[i]) <= TOLERANCE);

/** The ids of the marks that sit in the same spot on every one of the pages: none for a single page. */
export function findPageMatter(pages: string[]): string[] {
  if (pages.length < 2) return [];
  const perPage = pages.map((svg) => {
    const byKey = new Map<string, Mark[]>();
    for (const mark of marksOf(svg)) {
      const list = byKey.get(mark.key);
      if (list) list.push(mark);
      else byKey.set(mark.key, [mark]);
    }
    return byKey;
  });
  // Marks on the first page that every other page has too.
  const found = new Set<string>();
  for (const [key, marks] of perPage[0]) {
    for (const mark of marks) {
      const matches: Mark[] = [];
      let onEveryPage = true;
      for (let i = 1; i < perPage.length && onEveryPage; i++) {
        const same = (perPage[i].get(key) ?? []).filter((other) => sameSpot(mark.box, other.box));
        if (same.length === 0) onEveryPage = false;
        else matches.push(...same);
      }
      if (!onEveryPage) continue;
      found.add(mark.id);
      matches.forEach((m) => found.add(m.id));
    }
  }
  return [...found];
}

/**
 * The layer for page matter, shown with the file's own layers. It's showing unless all of its
 * marks are hidden, and hiding it hides them as hidden paths (showing it shows them again).
 */
export function createPageMatterLayer(ids: string[], hidden: () => string[], setHidden: (ids: string[]) => void): Layer {
  return {
    id: "page-matter",
    get name() {
      return t("Import.pageMatter");
    },
    get visible() {
      const now = new Set(hidden());
      return !ids.every((id) => now.has(id));
    },
    set visible(show: boolean) {
      const now = new Set(hidden());
      for (const id of ids) {
        if (show) now.delete(id);
        else now.add(id);
      }
      setHidden([...now]);
    },
  };
}
