/** A name for the new piece made from what's picked. */

/** Largest non-empty text in `picked`, to pre-fill a new piece's name. */
export function largestTextInSelection(picked: paper.Item[]): string | null {
  type Candidate = { text: string; size: number; area: number };
  let best: Candidate | null = null;
  const consider = (c: Candidate) => {
    if (!best || c.size > best.size || (c.size === best.size && c.area > best.area)) {
      best = c;
    }
  };
  const visit = (item: paper.Item) => {
    if (item.className === "PointText") {
      const pt = item as paper.PointText;
      const text = (pt.content || "").trim().replace(/\s+/g, " ");
      if (!text) return;
      const fontSize = typeof pt.fontSize === "number" ? pt.fontSize : parseFloat(String(pt.fontSize)) || 0;
      const size = fontSize * Math.abs(pt.scaling?.y ?? 1);
      const area = pt.bounds?.area || 0;
      consider({ text, size, area });
      return;
    }
    if (item.children) {
      for (const child of item.children) visit(child);
    }
  };
  for (const item of picked) visit(item);
  return (best as Candidate | null)?.text ?? null;
}
