/**
 * Where a saved file keeps the piece a slash and spread alteration started from. It's inside the
 * altered piece's own groups, hidden, so the file has one piece for it: another app (or the
 * projector) shows only the altered piece, and if the hidden part is lost the piece is still the
 * altered one, just no longer able to be changed or taken back here.
 *
 * A piece is saved as a group for each pattern layer it's on, so each part of the original goes
 * into the altered piece's part beside it (in the same layer), and comes back out to there.
 */

const ATTR = "data-pp-original";

function isPart(el: Element, piece: string): boolean {
  return el.tagName.toLowerCase() === "g" && el.getAttribute("data-piece") === piece && !(el.getAttribute("data-paper-data") ?? "").includes("isLayoutCopy");
}

/** Moves each part of an original into the part of the piece altered from it that's in the same place, hidden. */
export function embedAlterationOriginals(root: Element, pairs: { piece: string; original: string }[]) {
  for (const { piece, original } of pairs) {
    if (piece === original) continue;
    for (const part of Array.from(root.querySelectorAll("g[data-piece]")).filter((g) => isPart(g, original))) {
      const beside = part.parentElement ? Array.from(part.parentElement.children).find((c) => isPart(c, piece)) : null;
      if (!beside || part.contains(beside)) continue;
      const wrapper = root.ownerDocument.createElementNS(root.namespaceURI, "g");
      wrapper.setAttribute(ATTR, original);
      wrapper.setAttribute("display", "none");
      wrapper.setAttribute("style", "display:none");
      // Not a piece of its own here: it's named again when the file is opened.
      part.removeAttribute("data-piece");
      wrapper.appendChild(part);
      beside.appendChild(wrapper);
    }
  }
}

/** Takes the hidden originals back out of the pieces they're in, each next to its altered part. Returns their names. */
export function liftAlterationOriginals(root: Element): string[] {
  const names = new Set<string>();
  for (const wrapper of Array.from(root.querySelectorAll(`g[${ATTR}]`))) {
    const name = wrapper.getAttribute(ATTR)!;
    const inner = Array.from(wrapper.children).find((c) => c.tagName.toLowerCase() === "g");
    const beside = wrapper.parentElement;
    if (inner && beside?.parentNode) {
      inner.setAttribute("data-piece", name);
      beside.parentNode.insertBefore(inner, beside);
      names.add(name);
    }
    wrapper.remove();
  }
  return [...names];
}
