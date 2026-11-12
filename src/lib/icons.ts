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
