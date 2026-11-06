import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { toggleSidebar } from "./sidebar";
import { state } from "@/state";
import * as Engine from "@/views/project/engine";

describe("Sidebar Component", () => {
  beforeEach(() => {
    document.body.innerHTML = "";
    state.currentFileName = "test-pattern.svg";
    state.fileData = new Blob(["<svg></svg>"], { type: "image/svg+xml" });
  });

  afterEach(() => {
    const overlay = document.querySelector(".sidebar-overlay");
    if (overlay) overlay.remove();
  });

  it("does not show calibration option when view is load", () => {
    state.silentSetView("load");
    toggleSidebar();

    const calibrateBtn = Array.from(document.querySelectorAll(".menu-item")).find(
      (el) => el.textContent?.includes("Calibration")
    );
    expect(calibrateBtn).toBeUndefined();
  });

  it("shows calibrate option in project view and handles switching to calibrating", () => {
    state.silentSetView("project");
    Engine.settings.isCalibrating = false;
    const notifySpy = vi.spyOn(state, "triggerNotify");

    toggleSidebar();

    const projectBtn = Array.from(document.querySelectorAll(".menu-item")).find(
      (el) => el.textContent?.includes("Projection")
    );
    const calibrateBtn = Array.from(document.querySelectorAll(".menu-item")).find(
      (el) => el.textContent?.includes("Calibration")
    );

    expect(projectBtn).toBeDefined();
    expect(projectBtn?.classList.contains("active")).toBe(true);
    expect(calibrateBtn).toBeDefined();
    expect(calibrateBtn?.classList.contains("active")).toBe(false);

    (calibrateBtn as HTMLButtonElement).click();

    expect(Engine.settings.isCalibrating).toBe(true);
    expect(notifySpy).toHaveBeenCalled();
  });

  it("shows calibrate as active when isCalibrating is true and switches to projecting on project click", () => {
    state.silentSetView("project");
    Engine.settings.isCalibrating = true;
    const notifySpy = vi.spyOn(state, "triggerNotify");

    toggleSidebar();

    const projectBtn = Array.from(document.querySelectorAll(".menu-item")).find(
      (el) => el.textContent?.includes("Projection")
    );
    const calibrateBtn = Array.from(document.querySelectorAll(".menu-item")).find(
      (el) => el.textContent?.includes("Calibration")
    );

    expect(calibrateBtn?.classList.contains("active")).toBe(true);
    expect(projectBtn?.classList.contains("active")).toBe(false);

    (projectBtn as HTMLButtonElement).click();

    expect(Engine.settings.isCalibrating).toBe(false);
    expect(notifySpy).toHaveBeenCalled();
  });

  it("lists Patterns, then Calibration, then Projection", () => {
    state.silentSetView("project");
    toggleSidebar();
    const labels = Array.from(document.querySelectorAll(".sidebar-overlay .menu-item"))
      .map((el) => el.textContent?.trim() || "")
      .filter((text) => /Patterns|Calibration|Projection/.test(text));
    expect(labels).toEqual(["apparelPatterns", "square_footCalibration", "videocamProjection"]);
  });

  it("opens an additional sidebar to the right on wide screens and collapses it when choosing another main option", () => {
    Object.defineProperty(window, "innerWidth", { writable: true, configurable: true, value: 1024 });
    state.silentSetView("load");
    toggleSidebar();

    expect(document.querySelectorAll(".sidebar-drawer").length).toBe(1);

    const langBtn = Array.from(document.querySelectorAll(".sidebar-main .menu-item")).find(
      (el) => el.textContent?.includes("language")
    ) as HTMLButtonElement;
    langBtn.click();

    const drawers = document.querySelectorAll(".sidebar-drawer");
    expect(drawers.length).toBe(2);
    expect(drawers[0].classList.contains("sidebar-main")).toBe(true);
    expect(drawers[1].classList.contains("sidebar-secondary")).toBe(true);

    const themeBtn = document.querySelector(".sidebar-main .btn-theme-toggle") as HTMLButtonElement;
    themeBtn.click();

    expect(document.querySelectorAll(".sidebar-drawer").length).toBe(1);
    expect(document.querySelector(".sidebar-secondary")).toBeNull();
  });

  it("uses single sidebar with back button on smaller screens where multiple widths do not fit", () => {
    Object.defineProperty(window, "innerWidth", { writable: true, configurable: true, value: 600 });
    state.silentSetView("load");
    toggleSidebar();

    const langBtn = Array.from(document.querySelectorAll(".menu-item")).find(
      (el) => el.textContent?.includes("language")
    ) as HTMLButtonElement;
    langBtn.click();

    const drawers = document.querySelectorAll(".sidebar-drawer");
    expect(drawers.length).toBe(1);
    expect(document.querySelector(".sidebar-secondary")).toBeNull();

    const backBtn = Array.from(document.querySelectorAll(".sidebar-header button")).find(
      (el) => el.textContent?.includes("arrow_back")
    ) as HTMLButtonElement;
    expect(backBtn).toBeDefined();
    backBtn.click();

    expect(document.querySelectorAll(".sidebar-drawer").length).toBe(1);
    expect(document.querySelector(".sidebar-header button .material-symbols-rounded")?.textContent).not.toBe("arrow_back");
  });

  it("shows autofullscreen toggle inside settings section when supported", () => {
    Object.defineProperty(document, "fullscreenEnabled", { value: true, configurable: true });
    Object.defineProperty(document.documentElement, "requestFullscreen", {
      value: vi.fn().mockResolvedValue(undefined),
      configurable: true,
    });

    toggleSidebar();
    const settingsBtn = Array.from(document.querySelectorAll(".menu-item")).find(
      (el) => el.textContent?.includes("settings")
    ) as HTMLButtonElement;
    expect(settingsBtn).toBeDefined();
    settingsBtn.click();

    const autoFsBtn = Array.from(document.querySelectorAll(".menu-item")).find(
      (el) => el.textContent?.includes("Auto Full Screen")
    ) as HTMLButtonElement;
    expect(autoFsBtn).toBeDefined();

    autoFsBtn.click();
    expect(state.autoFullScreen).toBe(false);
  });

  it("does not show autofullscreen toggle when fullscreen is unsupported", () => {
    Object.defineProperty(document, "fullscreenEnabled", { value: false, configurable: true });
    Object.defineProperty(document.documentElement, "requestFullscreen", {
      value: undefined,
      configurable: true,
    });

    toggleSidebar();
    const settingsBtn = Array.from(document.querySelectorAll(".menu-item")).find(
      (el) => el.textContent?.includes("settings")
    ) as HTMLButtonElement;
    settingsBtn.click();

    const autoFsBtn = Array.from(document.querySelectorAll(".menu-item")).find(
      (el) => el.textContent?.includes("Auto Full Screen")
    );
    expect(autoFsBtn).toBeUndefined();
  });

  it("shows Delete all data in settings and opens a red delete confirmation when clicked", async () => {
    toggleSidebar();
    const settingsBtn = Array.from(document.querySelectorAll(".menu-item")).find(
      (el) => el.textContent?.includes("settings")
    ) as HTMLButtonElement;
    settingsBtn.click();

    const clearCacheBtn = document.querySelector(".btn-clear-cache") as HTMLButtonElement;
    expect(clearCacheBtn).not.toBeNull();

    clearCacheBtn.click();

    const modal = document.querySelector(".modal-overlay");
    expect(modal).not.toBeNull();
    expect(modal?.textContent).toContain("permanently deletes everything Pattern Projector has saved");
    expect(modal?.querySelector(".btn-danger")?.textContent).toBe("Delete all data");
  });

  it("renders social and source links inside the About section", () => {
    toggleSidebar();
    const aboutBtn = Array.from(document.querySelectorAll(".menu-item")).find(
      (el) => el.textContent?.includes("info")
    ) as HTMLButtonElement;
    expect(aboutBtn).toBeDefined();
    aboutBtn.click();

    const links = Array.from(document.querySelectorAll("a.footer-link")) as HTMLAnchorElement[];
    expect(links.length).toBe(4);
    expect(links.map((l) => l.textContent?.trim())).toEqual([
      "GitHub",
      "Facebook",
      "Instagram",
      "Email",
    ]);
  });

  it("does not include documentation or support/donations in the sidebar menu", () => {
    toggleSidebar();
    const items = Array.from(document.querySelectorAll(".menu-item")).map((el) => el.textContent);
    expect(items.some((t) => t?.includes("Documentation"))).toBe(false);
    expect(items.some((t) => t?.includes("Support"))).toBe(false);
  });

  it("renders the theme switcher as a segmented control [light|dark|green], above full screen and with no label", () => {
    document.documentElement.dataset.theme = "light";
    toggleSidebar();

    const themeSwitcher = document.querySelector(".theme-switcher-item");
    expect(themeSwitcher).not.toBeNull();
    expect(themeSwitcher?.querySelector(".theme-label")).toBeNull();
    const fullscreen = document.querySelector(".btn-fullscreen-toggle");
    if (fullscreen) {
      expect(themeSwitcher!.compareDocumentPosition(fullscreen) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    }

    const pill = themeSwitcher?.querySelector(".mode-toggle-pill");
    expect(pill).not.toBeNull();

    const chips = Array.from(pill?.querySelectorAll(".layer-chip") || []) as HTMLButtonElement[];
    expect(chips.map((c) => c.querySelector(".appearance-tab-label")?.textContent)).toEqual(["light", "dark", "green"]);

    const lightChip = chips[0];
    const darkChip = chips[1];
    const greenChip = chips[2];

    expect(lightChip.classList.contains("active")).toBe(true);
    expect(darkChip.classList.contains("active")).toBe(false);
    expect(greenChip.classList.contains("active")).toBe(false);

    darkChip.click();
    expect(document.documentElement.dataset.theme).toBe("dark");
    expect(localStorage.getItem("theme")).toBe("dark");

    const updatedChips = Array.from(document.querySelectorAll(".theme-toggle-pill .layer-chip"));
    expect(updatedChips[1].classList.contains("active")).toBe(true);
    expect(updatedChips[0].classList.contains("active")).toBe(false);
  });
});
