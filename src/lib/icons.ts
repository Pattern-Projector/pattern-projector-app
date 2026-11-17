import { el } from "@/lib/dom";
import { ICONS } from "@/lib/icon-data";

export type IconName = keyof typeof ICONS;

/** An icon that sizes and colours like text: 1em square, in the current colour. */
export function icon(name: IconName, attrs: Record<string, any> = {}): HTMLSpanElement {
  const span = el("span", {
    "aria-hidden": "true",
    ...attrs,
    class: attrs.class ? `icon ${attrs.class}` : "icon",
  });
  setIcon(span, name);
  return span;
}

// Each icon's SVG is parsed once, then copied.
const parsed = new Map<IconName, SVGSVGElement>();

/** Changes the icon an icon() span shows, such as copy to a tick once copied. */
export function setIcon(span: Element, name: IconName): void {
  let svg = parsed.get(name);
  if (!svg) {
    const [viewBox, body] = ICONS[name];
    const template = document.createElement("template");
    template.innerHTML = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${viewBox}" fill="currentColor">${body}</svg>`;
    svg = template.content.firstChild as SVGSVGElement;
    parsed.set(name, svg);
  }
  span.setAttribute("data-icon", name);
  span.replaceChildren(svg.cloneNode(true));
}

// Twelve stitches round a circle, fading behind the newest one at the top.
const STITCHES = Array.from({ length: 12 }, (_, i) =>
  `<rect x="20.5" y="5" width="7" height="3.2" rx="1.6" opacity="${(1 - i * 0.075).toFixed(3)}" transform="rotate(${-i * 30} 24 24)"/>`,
).join("");
const STITCH_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 48 48" fill="currentColor">${STITCHES}</svg>`;

/** The loading spinner: a circle of stitches turning a stitch at a time. Sizes like an icon. */
export function spinner(attrs: Record<string, any> = {}): HTMLSpanElement {
  const span = el("span", {
    "aria-hidden": "true",
    ...attrs,
    class: attrs.class ? `icon stitch-spinner ${attrs.class}` : "icon stitch-spinner",
  });
  setSpinner(span);
  return span;
}

/** Turns an icon() span into the spinner, such as a button's icon while it's busy. */
export function setSpinner(span: Element): void {
  span.removeAttribute("data-icon");
  span.classList.add("stitch-spinner");
  span.innerHTML = STITCH_SVG;
}

/** Pattern piece with corner nodes: shared icon for Edit mode across the rail and library. */
export function patternEditIcon(): HTMLSpanElement {
  const span = el("span", { class: "icon", "aria-hidden": "true" });
  span.innerHTML = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 6h10l6 6v8H4V6z"/><circle cx="4" cy="6" r="2" fill="currentColor"/><circle cx="14" cy="6" r="2" fill="currentColor"/><circle cx="20" cy="12" r="2" fill="currentColor"/></svg>`;
  return span;
}
