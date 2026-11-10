import { el } from "@/lib/dom";

/**
 * Standard vector editor fountain pen nib icon (as in Figma, Illustrator, Inkscape).
 */
export function penNibIcon(className: string = ""): SVGElement {
  return el("svg", {
    viewBox: "0 0 24 24",
    width: "24",
    height: "24",
    class: `segmented-icon pen-nib-icon ${className}`.trim(),
    fill: "none",
    stroke: "currentColor",
    "stroke-width": "2",
    "stroke-linecap": "round",
    "stroke-linejoin": "round",
    "aria-hidden": "true",
  }, [
    el("path", { d: "m12 19 7-7 3 3-7 7-3-3z" }),
    el("path", { d: "m18 13-1.375-6.874a1 1 0 0 0-.746-.776L3.235 2.028a1 1 0 0 0-1.207 1.207L5.35 15.879a1 1 0 0 0 .776.746L13 18" }),
    el("path", { d: "m2.3 2.3 7.286 7.286" }),
    el("circle", { cx: "11", cy: "11", r: "2" }),
  ]);
}

/**
 * Vertical three-dots ("More") icon in currentColor.
 */
export function moreVertIcon(className: string = ""): SVGElement {
  return el("svg", {
    viewBox: "0 0 24 24",
    width: "20",
    height: "20",
    class: `more-vert-icon ${className}`.trim(),
    fill: "currentColor",
    "aria-hidden": "true",
  }, [
    el("circle", { cx: "12", cy: "5", r: "2" }),
    el("circle", { cx: "12", cy: "12", r: "2" }),
    el("circle", { cx: "12", cy: "19", r: "2" }),
  ]);
}

/**
 * The logo: a wireframe cube with "PP" (Atkinson Hyperlegible Next, weight 800, outlined) on its
 * front-right face, drawn in the plane of that face and clear of the cube's lines. Drawn in
 * currentColor. Every app icon, splash screen and favicon is made from this
 * (scripts/generate-icons.mjs: npm run icons).
 */
export const LOGO_SVG = `<svg aria-label="Pattern Projector Logo" width="32" height="32" version="1.1" viewBox="0 0 48 48" xmlns="http://www.w3.org/2000/svg"><g transform="matrix(0.25586 0 0 0.25586 23.99061 24.00146)" fill="none" stroke="currentColor" stroke-width="8" stroke-linejoin="round"><path d="m-17.872 83.485-54.407-61.637 83.652-34.592 54.407 61.637z"/><path d="m-72.28 21.848 6.5004-70.741 83.652-34.592-6.5004 70.741z"/><path d="m72.28-21.848-6.5004 70.741-54.407-61.637 6.5004-70.741z"/><path d="m72.28-21.848-83.652 34.592-6.5004 70.741 83.652-34.592z"/><path d="m72.28-21.848-54.407-61.637-83.652 34.592 54.407 61.637z"/><path d="m-11.372 12.744-54.407-61.637-6.5004 70.741 54.407 61.637z"/></g><path transform="matrix(0.00844 -0.00349 0.00113 -0.01228 21.51228 41.92101)" d="M54 0V668H361Q433 668 494 645Q555 622 592 573Q629 524 629 446Q629 368 592 318.5Q555 269 494 246Q433 223 361 223H224V0ZM224 367H358Q396 367 423 385.5Q450 404 450 446Q450 487 423 505.5Q396 524 358 524H224ZM701 0V668H1008Q1080 668 1141 645Q1202 622 1239 573Q1276 524 1276 446Q1276 368 1239 318.5Q1202 269 1141 246Q1080 223 1008 223H871V0ZM871 367H1005Q1043 367 1070 385.5Q1097 404 1097 446Q1097 487 1070 505.5Q1043 524 1005 524H871Z" fill="currentColor"/></svg>`;

/** Warning triangle, in currentColor (the icon font doesn't have one). */
export function warningIcon(className: string = ""): SVGElement {
  return el("svg", {
    viewBox: "0 0 24 24",
    width: "18",
    height: "18",
    class: `warning-icon ${className}`.trim(),
    fill: "none",
    stroke: "currentColor",
    "stroke-width": "2",
    "stroke-linecap": "round",
    "stroke-linejoin": "round",
    "aria-hidden": "true",
  }, [
    el("path", { d: "M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z" }),
    el("path", { d: "M12 9v4" }),
    el("path", { d: "M12 17h.01" }),
  ]);
}
