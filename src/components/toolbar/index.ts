import { el } from "@/lib/dom";
import { state } from "@/state";
import "@/components/toolbar/index.css";


/**
 * Renders a standard toolbar group inside a rail or toolbar strip.
 */
export function renderToolbarGroup(children: (Node | string)[], className?: string): HTMLElement {
  return el("div", { class: ["toolbar-group", className ?? ""].filter(Boolean).join(" ") }, children);
}

/**
 * Renders a shared floating toolbar strip (used for tool options along the top).
 */
export function renderToolbarStrip(
  children: (Node | string)[],
  opts: { className?: string; id?: string } = {},
): HTMLElement {
  return el(
    "div",
    {
      ...(opts.id ? { id: opts.id } : {}),
      class: ["ui-toolbar-strip", opts.className ?? ""].filter(Boolean).join(" "),
    },
    children,
  );
}

/**
 * Renders a standard toolbar with a content area and optional global actions on the right.
 */
export function renderToolbar(content: HTMLElement | HTMLElement[], globalActions?: HTMLElement | HTMLElement[]) {
  const contentArray = Array.isArray(content) ? content : [content];
  const actionsArray = globalActions ? (Array.isArray(globalActions) ? globalActions : [globalActions]) : [];

  // Split promotion: content stays centered, actions move right
  state.headerToolbar = el("div", { class: "rail-toolbar" }, contentArray);
  state.headerActions = actionsArray;

  return el("div", { class: "app-toolbar" });
}

