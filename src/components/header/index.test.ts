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

  it("has no Open button, logo or app name on the load view (the Add pattern card opens files)", () => {
    state.view = "load";
    const headerLoad = renderHeader();
    expect(headerLoad.querySelector(".load-brand")).toBeNull();
    expect(headerLoad.textContent).not.toContain("Pattern Projector");
    expect(headerLoad.querySelector("#btn-open")).toBeNull();
    expect(headerLoad.querySelector("#btn-install")).not.toBeNull();
  });
});
