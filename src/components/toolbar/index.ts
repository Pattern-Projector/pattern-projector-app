import { el } from "@/lib/dom";
import { state } from "@/state";
import { createScrollFade } from "@/components/toolbar/scroll-fade";
import { attachScrollPersistence } from "@/lib/scroll-persistence";
import "@/components/toolbar/index.css";

export interface ToolbarTab {
  id: string;
  label: string;
  icon?: string;
  active: boolean;
  onclick: () => void;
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

/**
 * Renders a toolbar with a tab selector at the top, followed by the content and global actions.
 */
export function renderTabbedToolbar(tabs: ToolbarTab[], content: HTMLElement | HTMLElement[], globalActions?: HTMLElement | HTMLElement[]) {
  const tabsEl = el("div", { class: "toolbar-tabs" }, tabs.map(tab => 
    el("button", { 
      class: `tab-btn ${tab.active ? "active" : ""}`,
      onclick: tab.onclick
    }, [
      tab.icon ? el("span", { class: "material-symbols-rounded" }, [tab.icon]) : "",
      el("span", { class: "tab-label" }, [tab.label])
    ])
  ));
  
  const actionsArray = globalActions ? (Array.isArray(globalActions) ? globalActions : [globalActions]) : [];

  // Split promotion: tabs stay centered, actions move right
  state.headerToolbar = el("div", { class: "rail-toolbar" }, [tabsEl]);
  state.headerActions = actionsArray;

  const scrollContainer = el("div", { class: "toolbar-menu-content" }, Array.isArray(content) ? content : [content]);

  createScrollFade(scrollContainer, "x");
  attachScrollPersistence(scrollContainer, "tabbed-toolbar", "x");

  return el("div", { class: "app-toolbar" }, [
    el("div", { class: "toolbar-section" }, [
      scrollContainer
    ])
  ]);
}
