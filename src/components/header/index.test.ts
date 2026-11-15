import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { renderHeader, renderLibraryActions } from "./index";
import { state } from "@/state";
import { el } from "@/lib/dom";

describe("Header Component", () => {
  beforeEach(() => {
    document.body.innerHTML = "";
    state.headerToolbar = null;
    state.headerActions = [];
  });

  afterEach(() => {
    document.body.innerHTML = "";
  });

  it("renders rail with app logo menu button on top, toolbar area, and actions", () => {
    state.view = "project";
    const header = renderHeader();
    document.body.appendChild(header);

    expect(header.classList.contains("app-rail")).toBe(true);
    expect(header.querySelector(".rail-top")).not.toBeNull();
    expect(header.querySelector(".rail-top button .logo svg")).not.toBeNull();
    expect(header.querySelector(".rail-actions")).not.toBeNull();
    expect(header.querySelector(".rail-tools")).not.toBeNull();
  });

  it("places the promoted toolbar inside the scrollable container", () => {
    state.view = "project";
    state.headerToolbar = el("div", { class: "rail-toolbar" }, [el("button", {}, ["A"])]);
    const header = renderHeader();
    document.body.appendChild(header);

    expect(header.querySelector(".rail-tools .rail-toolbar")).not.toBeNull();
  });

  it("starts an open pattern's rail with the menu: no Close or Edit | Project on it", () => {
    state.currentFileName = "pattern.svg";
    state.fileData = null;
    state.view = "edit";
    const top = renderHeader().querySelector(".rail-top") as HTMLElement;
    expect(top.children).toHaveLength(1);
    expect(top.querySelector(".logo")).not.toBeNull();
  });

  it("has no rail on the load view: Install and Settings are in the library's header", () => {
    state.view = "load";
    const headerLoad = renderHeader();
    expect(headerLoad.classList.contains("app-rail")).toBe(false);
    expect(headerLoad.querySelector("#header-file-input")).not.toBeNull();
    const actions = el("div", {}, renderLibraryActions());
    expect(actions.querySelector("#btn-install")).not.toBeNull();
  });

  it("turns sideways on a double tap of its handle, and back upright on the next", () => {
    localStorage.removeItem("rail-orientation");
    state.view = "project";
    document.body.appendChild(renderHeader());
    const doubleTap = () => {
      const handle = document.querySelector(".app-rail .floating-drag-handle") as HTMLElement;
      for (let i = 0; i < 2; i++) {
        handle.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, clientX: 5, clientY: 5 }));
        handle.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, clientX: 5, clientY: 5 }));
      }
    };

    expect(document.querySelector(".app-rail")?.classList.contains("rail-horizontal")).toBe(false);
    doubleTap();
    const rail = document.querySelector(".app-rail") as HTMLElement;
    expect(rail.classList.contains("rail-horizontal")).toBe(true);
    expect(rail.classList.contains("floating-bar-horizontal")).toBe(true);
    expect(localStorage.getItem("rail-orientation")).toBe("horizontal");
    expect(document.querySelectorAll(".app-rail")).toHaveLength(1);

    doubleTap();
    expect(document.querySelector(".app-rail")?.classList.contains("rail-horizontal")).toBe(false);
    localStorage.removeItem("rail-orientation");
  });

});
