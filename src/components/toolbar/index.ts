import { el } from "@/lib/dom";
import { state } from "@/state";
import "@/components/toolbar/index.css";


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

