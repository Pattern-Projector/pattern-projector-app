/**
 * The grainline and fold line buttons: a coloured dot, the line's name, and where it is. Shared by
 * a piece's cutting in the drawer and the slash and spread toolbar.
 */
import { el } from "@/lib/dom";
import { renderButton } from "@/components/button";
import { t } from "@/lib/i18n";

/** Which way a grainline runs: horizontal, vertical, or its angle. */
export function grainDirectionText(grain: { a: { x: number; y: number }; b: { x: number; y: number } }): string {
  const deg = (((Math.atan2(grain.b.y - grain.a.y, grain.b.x - grain.a.x) * 180) / Math.PI) % 180 + 180) % 180;
  if (Math.abs(deg - 90) <= 3) return t("Edit.grainVertical");
  if (deg <= 3 || deg >= 177) return t("Edit.grainHorizontal");
  const acute = Math.round(deg <= 90 ? deg : 180 - deg);
  return t("Edit.lineAngle").replace("{deg}", String(acute));
}

export function renderLineChip(opts: {
  kind: "grain" | "fold";
  label: string;
  status: string;
  missing: boolean;
  none?: boolean;
  picking: boolean;
  onToggle: () => void;
  onClear?: () => void;
  onHover: (on: boolean) => void;
  title?: string;
}): HTMLElement {
  return el("div", {
    class: `edit-cutting-line-chip is-${opts.kind} ${opts.picking ? "is-picking" : ""} ${opts.missing ? "is-missing" : ""} ${opts.none ? "is-none" : ""}`.trim(),
    onpointerenter: () => opts.onHover(true),
    onpointerleave: () => opts.onHover(false),
    onfocusin: () => opts.onHover(true),
    onfocusout: () => opts.onHover(false),
  }, [
    el("button", {
      type: "button",
      class: "edit-cutting-line-trigger",
      "aria-pressed": String(opts.picking),
      "aria-label": `${opts.label}: ${opts.status}`,
      ...(opts.title ? { title: opts.title } : {}),
      onclick: opts.onToggle,
    }, [
      el("span", { class: "edit-cutting-line-swatch", "aria-hidden": "true" }),
      el("span", { class: "edit-cutting-line-text" }, [
        el("span", { class: "edit-cutting-line-name" }, [opts.label]),
        el("span", { class: "edit-cutting-line-status" }, [opts.status]),
      ]),
    ]),
    ...(opts.onClear
      ? [renderButton({
          variant: "ghost",
          iconOnly: true,
          className: "edit-cutting-line-clear",
          icon: "close",
          title: t("Common.remove"),
          label: "",
          ariaLabel: t("Common.remove"),
          onclick: opts.onClear,
        })]
      : []),
  ]);
}
