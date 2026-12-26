/** A short sample of how a size's lines are drawn, for telling apart sizes that have no names. */
import type { LineLook } from "@/views/edit/engine/size-outlines";

/** The sample, in the text's colour unless given the line's own. */
export function lineSample(look: LineLook, color = "currentColor"): SVGElement {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("class", "edit-line-sample");
  svg.setAttribute("viewBox", "0 0 40 8");
  svg.setAttribute("aria-hidden", "true");
  const line = document.createElementNS("http://www.w3.org/2000/svg", "line");
  for (const [k, v] of Object.entries({ x1: "0", y1: "4", x2: "40", y2: "4", stroke: color, "stroke-width": String(Math.min(Math.max(look.width, 1.5), 3)) })) line.setAttribute(k, v);
  if (look.dashes.length > 0) line.setAttribute("stroke-dasharray", look.dashes.map((d) => Math.max(1, d).toFixed(1)).join(" "));
  svg.appendChild(line);
  return svg;
}
