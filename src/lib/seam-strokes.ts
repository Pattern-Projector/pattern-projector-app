// Seam allowance pieces are drawn as a fat stroke with a slightly thinner white stroke over it,
// so only the two edges show. The width has to be known to the CSS that thins both strokes.
export function setSeamBaseWidths(root: ParentNode): void {
  root.querySelectorAll<SVGElement>("[data-seam-role]").forEach((el) => {
    if (el.style.getPropertyValue("--base-stroke-width")) return;
    const width = parseFloat(el.getAttribute("stroke-width") || el.style.strokeWidth || "");
    if (width > 0) el.style.setProperty("--base-stroke-width", `${width}px`);
  });
}
