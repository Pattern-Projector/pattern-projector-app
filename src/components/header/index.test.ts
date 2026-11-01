import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { renderHeader } from "./index";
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

  it("renders rail with hamburger on top, toolbar area, and actions", () => {
    const header = renderHeader();
    document.body.appendChild(header);

    expect(header.classList.contains("app-rail")).toBe(true);
    expect(header.querySelector(".rail-top")).not.toBeNull();
    expect(header.querySelector(".rail-top button .material-symbols-rounded")?.textContent).toBe("menu");
    expect(header.querySelector(".rail-actions")).not.toBeNull();
    expect(header.querySelector(".rail-tools")).not.toBeNull();
  });

  it("places the promoted toolbar inside the scrollable container", () => {
    state.headerToolbar = el("div", { class: "rail-toolbar" }, [el("button", {}, ["A"])]);
    const header = renderHeader();
    document.body.appendChild(header);

    expect(header.querySelector(".rail-tools .rail-toolbar")).not.toBeNull();
  });

  it("renders logo, Pattern Projector text, and Open button on the load view only", () => {
    state.view = "load";
    const headerLoad = renderHeader();
    expect(headerLoad.querySelector(".load-brand")).not.toBeNull();
    expect(headerLoad.querySelector(".load-brand .app-title")?.textContent).toBe("Pattern Projector");
    expect(headerLoad.querySelector("#btn-open")).not.toBeNull();
    expect(headerLoad.querySelector("#btn-open .rail-btn-label")?.textContent).toBe("Open");
    expect(headerLoad.querySelector("#btn-install")).not.toBeNull();

    state.view = "project";
    const headerProject = renderHeader();
    expect(headerProject.querySelector(".load-brand")).toBeNull();
    expect(headerProject.querySelector("#btn-open")).toBeNull();
  });
});
