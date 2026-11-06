import { el } from "@/lib/dom";

import "./index.css";

/** Plain text, or a link that does something (enter full screen, recalibrate, reset the scale). */
export type WarningPart = string | { text: string; onClick: () => void };

/** The message as text, e.g. to tell whether it changed. */
export function warningText(message: string | WarningPart[]): string {
  return typeof message === "string" ? message : message.map((p) => (typeof p === "string" ? p : p.text)).join("");
}

/**
 * The warning frame round the edges of the view: the message repeated along each side. Its links
 * take taps; the rest lets them through to the pattern underneath.
 */
export function renderWarningBanner(message: string | WarningPart[], show = true) {
  const parts = typeof message === "string" ? [message] : message;

  /** One copy of the message. Only the first copy is read out and reachable with Tab. */
  const renderMessage = (primary: boolean) =>
    el("span", { class: "warning-message", ...(primary ? {} : { "aria-hidden": "true" }) }, parts.map((p) =>
      typeof p === "string"
        ? p
        : el("button", {
            type: "button",
            class: "warning-link",
            ...(primary ? {} : { tabindex: "-1" }),
            onpointerdown: (e: PointerEvent) => e.stopPropagation(),
            onclick: (e: MouseEvent) => {
              e.preventDefault();
              e.stopPropagation();
              p.onClick();
            },
          }, [p.text])
    ));

  // Enough copies to run the length of any side.
  const side = (cls: string) => {
    const children: (HTMLElement | string)[] = [];
    for (let i = 0; i < 20; i++) {
      if (i > 0) children.push(el("span", { class: "warning-sep", "aria-hidden": "true" }, ["•"]));
      children.push(renderMessage(cls === "warning-top" && i === 0));
    }
    return el("div", { class: `warning-text ${cls}`, ...(cls === "warning-top" ? { role: "status" } : {}) }, children);
  };

  const banner = el("div", { class: "warning-banner-container", style: `display: ${show ? "block" : "none"};` }, [
    side("warning-top"),
    side("warning-bottom"),
    side("warning-left"),
    side("warning-right"),
  ]);
  banner.dataset.message = warningText(message);
  return banner;
}
