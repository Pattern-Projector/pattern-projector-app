import { el } from "@/lib/dom";
import { icon, type IconName } from "@/lib/icons";
import "@/components/button/index.css";

export type ButtonVariant = "ghost" | "primary" | "done" | "danger" | "action" | "menu";

export interface ButtonOptions {
  variant?: ButtonVariant;
  icon?: IconName | (() => SVGElement | HTMLElement) | SVGElement | HTMLElement;
  text?: string;
  label?: string;
  iconOnly?: boolean;
  labeled?: boolean;
  title?: string;
  ariaLabel?: string;
  active?: boolean;
  disabled?: boolean;
  id?: string;
  className?: string;
  type?: "button" | "submit" | "reset";
  onclick?: (e: MouseEvent) => void;
}

/**
 * Shared button primitive for rails, toolbars, and headers.
 */
export function renderButton(opts: ButtonOptions): HTMLButtonElement {
  const variant = opts.variant ?? "ghost";
  const classes = [
    "ui-btn",
    `ui-btn--${variant}`,
    opts.iconOnly ? "ui-btn--icon" : "",
    opts.labeled ? "ui-btn--labeled" : "",
    opts.active ? "active" : "",
    opts.className ?? "",
  ]
    .filter(Boolean)
    .join(" ");

  const children: (Node | string)[] = [];
  if (opts.icon) {
    if (typeof opts.icon === "string") {
      children.push(icon(opts.icon));
    } else if (typeof opts.icon === "function") {
      children.push(opts.icon());
    } else {
      children.push(opts.icon);
    }
  }
  if (opts.text) {
    children.push(el("span", { class: opts.labeled ? "ui-btn-label" : "ui-btn-text" }, [opts.text]));
  }

  return el(
    "button",
    {
      type: opts.type ?? "button",
      ...(opts.id ? { id: opts.id } : {}),
      class: classes,
      ...(opts.title ? { title: opts.title } : {}),
      ...(opts.ariaLabel ? { "aria-label": opts.ariaLabel } : {}),
      ...(opts.label !== undefined ? { "data-label": opts.label } : {}),
      ...(opts.active !== undefined ? { "aria-pressed": String(opts.active) } : {}),
      disabled: !!opts.disabled,
      ...(opts.onclick ? { onclick: opts.onclick } : {}),
    },
    children,
  ) as HTMLButtonElement;
}
