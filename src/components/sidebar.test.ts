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
    expect(labels).toEqual(["Patterns", "Calibration", "Projection"]);
  });

  it("opens an additional sidebar to the right on wide screens and collapses it when choosing another main option", () => {
    Object.defineProperty(window, "innerWidth", { writable: true, configurable: true, value: 1024 });
    state.silentSetView("load");
    toggleSidebar();

    expect(document.querySelectorAll(".sidebar-drawer").length).toBe(1);

    const sectionBtn = Array.from(document.querySelectorAll(".sidebar-main .menu-item")).find(
      (el) => !!el.querySelector('[data-icon="settings"]')
    ) as HTMLButtonElement;
    sectionBtn.click();

    const drawers = document.querySelectorAll(".sidebar-drawer");
    expect(drawers.length).toBe(2);
    expect(drawers[0].classList.contains("sidebar-main")).toBe(true);
    expect(drawers[1].classList.contains("sidebar-secondary")).toBe(true);

    const themeBtn = document.querySelector(".sidebar-main .theme-toggle .segmented-option:not(.active)") as HTMLButtonElement;
    themeBtn.click();

    expect(document.querySelectorAll(".sidebar-drawer").length).toBe(1);
    expect(document.querySelector(".sidebar-secondary")).toBeNull();
  });

  it("uses single sidebar with back button on smaller screens where multiple widths do not fit", () => {
    Object.defineProperty(window, "innerWidth", { writable: true, configurable: true, value: 600 });
    state.silentSetView("load");
    toggleSidebar();

    const sectionBtn = Array.from(document.querySelectorAll(".menu-item")).find(
      (el) => !!el.querySelector('[data-icon="settings"]')
    ) as HTMLButtonElement;
    sectionBtn.click();

    const drawers = document.querySelectorAll(".sidebar-drawer");
    expect(drawers.length).toBe(1);
    expect(document.querySelector(".sidebar-secondary")).toBeNull();

    const backBtn = Array.from(document.querySelectorAll(".sidebar-header button")).find(
      (el) => !!el.querySelector('[data-icon="arrow_back"]')
    ) as HTMLButtonElement;
    expect(backBtn).toBeDefined();
    backBtn.click();

    expect(document.querySelectorAll(".sidebar-drawer").length).toBe(1);
    expect(document.querySelector(".sidebar-header button .icon")?.getAttribute("data-icon")).not.toBe("arrow_back");
  });

  it("shows autofullscreen toggle inside settings section when supported", () => {
    Object.defineProperty(document, "fullscreenEnabled", { value: true, configurable: true });
    Object.defineProperty(document.documentElement, "requestFullscreen", {
      value: vi.fn().mockResolvedValue(undefined),
      configurable: true,
    });

    toggleSidebar();
    const settingsBtn = Array.from(document.querySelectorAll(".menu-item")).find(
      (el) => !!el.querySelector('[data-icon="settings"]')
    ) as HTMLButtonElement;
    expect(settingsBtn).toBeDefined();
    settingsBtn.click();

    const autoFsBtn = Array.from(document.querySelectorAll(".menu-item")).find(
      (el) => el.textContent?.includes("Auto full screen")
    ) as HTMLButtonElement;
    expect(autoFsBtn).toBeDefined();

    autoFsBtn.click();
    expect(state.autoFullScreen).toBe(false);
  });

  it("does not offer full screen in the iOS or Android app (it already fills the screen)", () => {
    Object.defineProperty(document, "fullscreenEnabled", { value: true, configurable: true });
    Object.defineProperty(document.documentElement, "requestFullscreen", {
      value: vi.fn().mockResolvedValue(undefined),
      configurable: true,
    });
    (window as any).Capacitor = { isNativePlatform: () => true };
    try {
      toggleSidebar();
      expect(document.querySelector(".btn-fullscreen-toggle")).toBeNull();
      const settingsBtn = Array.from(document.querySelectorAll(".menu-item")).find(
        (el) => !!el.querySelector('[data-icon="settings"]')
      ) as HTMLButtonElement;
      settingsBtn.click();
      const autoFsBtn = Array.from(document.querySelectorAll(".menu-item")).find(
        (el) => el.textContent?.includes("Auto full screen")
      );
      expect(autoFsBtn).toBeUndefined();
    } finally {
      delete (window as any).Capacitor;
    }
  });

  it("does not show autofullscreen toggle when fullscreen is unsupported", () => {
    Object.defineProperty(document, "fullscreenEnabled", { value: false, configurable: true });
    Object.defineProperty(document.documentElement, "requestFullscreen", {
      value: undefined,
      configurable: true,
    });

    toggleSidebar();
    const settingsBtn = Array.from(document.querySelectorAll(".menu-item")).find(
      (el) => !!el.querySelector('[data-icon="settings"]')
    ) as HTMLButtonElement;
    settingsBtn.click();

    const autoFsBtn = Array.from(document.querySelectorAll(".menu-item")).find(
      (el) => el.textContent?.includes("Auto full screen")
    );
    expect(autoFsBtn).toBeUndefined();
  });

  it("shows Delete all data in settings and opens a red delete confirmation when clicked", async () => {
    toggleSidebar();
    const settingsBtn = Array.from(document.querySelectorAll(".menu-item")).find(
      (el) => !!el.querySelector('[data-icon="settings"]')
    ) as HTMLButtonElement;
    settingsBtn.click();

    const clearCacheBtn = document.querySelector(".btn-clear-cache") as HTMLButtonElement;
    expect(clearCacheBtn).not.toBeNull();

    clearCacheBtn.click();

    const modal = document.querySelector(".modal-overlay");
    expect(modal).not.toBeNull();
    expect(modal?.textContent).toContain("deletes everything Pattern Projector has saved");
    expect(modal?.querySelector(".btn-danger")?.textContent).toBe("Delete all data");
  });

  it("renders a description, then the About links under headings", () => {
    toggleSidebar();
    const aboutBtn = Array.from(document.querySelectorAll(".menu-item")).find(
      (el) => !!el.querySelector('[data-icon="info"]')
    ) as HTMLButtonElement;
    expect(aboutBtn).toBeDefined();
    aboutBtn.click();

    const links = Array.from(document.querySelectorAll("a.footer-link")) as HTMLAnchorElement[];
    expect(links.map((l) => l.textContent?.trim())).toEqual([
      "YouTube",
      "Facebook",
      "Instagram",
      "Email",
      "Buy me a coffee",
      "Donate with PayPal",
      "GitHub",
      "Previous version",
      "Privacy policy",
    ]);
    expect(Array.from(document.querySelectorAll(".menu-section-title")).map((h) => h.textContent)).toEqual([
      "Tutorials",
      "Get in touch",
      "Support the project",
      "Open source and privacy",
    ]);
    expect(links.map((l) => l.querySelector(".icon")?.getAttribute("data-icon"))).toEqual([
      "youtube", "facebook", "instagram", "mail", "donate", "paypal", "github", "language", "privacy",
    ]);
    expect(links[0].href).toBe("https://www.youtube.com/@PatternProjector");
    expect(links[7].href).toBe("https://www.patternprojector.com/");
    // A short description comes first.
    const about = document.querySelector(".about-text")!;
    expect(about.querySelectorAll("p")).toHaveLength(4);
    expect(about.textContent).toContain("free, open-source app for sewing");
    expect(about.textContent).toContain("nothing goes to the cloud");
  });

  it("leaves the donation links out of the iOS and Android apps (the stores don't allow it)", () => {
    (window as any).Capacitor = { isNativePlatform: () => true };
    try {
      toggleSidebar();
      (Array.from(document.querySelectorAll(".menu-item")).find((el) => !!el.querySelector('[data-icon="info"]')) as HTMLButtonElement).click();
      const labels = Array.from(document.querySelectorAll("a.footer-link")).map((l) => l.textContent?.trim());
      expect(labels).toContain("YouTube");
      expect(labels).toContain("Privacy policy");
      expect(labels).not.toContain("Buy me a coffee");
      expect(labels).not.toContain("Donate with PayPal");
      expect(document.querySelector('a[href*="buymeacoffee"], a[href*="paypal"]')).toBeNull();
      expect(Array.from(document.querySelectorAll(".menu-section-title")).map((h) => h.textContent)).not.toContain("Support the project");
    } finally {
      delete (window as any).Capacitor;
    }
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

    const pill = themeSwitcher?.querySelector(".segmented");
    expect(pill).not.toBeNull();

    const chips = Array.from(pill?.querySelectorAll(".segmented-option") || []) as HTMLButtonElement[];
    expect(chips.map((c) => c.querySelector(".segmented-label")?.textContent)).toEqual(["Light", "Dark", "Green"]);

    const lightChip = chips[0];
    const darkChip = chips[1];
    const greenChip = chips[2];

    expect(lightChip.classList.contains("active")).toBe(true);
    expect(darkChip.classList.contains("active")).toBe(false);
    expect(greenChip.classList.contains("active")).toBe(false);

    darkChip.click();
    expect(document.documentElement.dataset.theme).toBe("dark");
    expect(localStorage.getItem("theme")).toBe("dark");

    const updatedChips = Array.from(document.querySelectorAll(".theme-toggle .segmented-option"));
    expect(updatedChips[1].classList.contains("active")).toBe(true);
    expect(updatedChips[0].classList.contains("active")).toBe(false);
  });

  it("does not render a standalone unit switcher in sidebar", () => {
    state.unit = "in";
    toggleSidebar();

    const unitSwitcher = document.querySelector(".unit-switcher-item");
    expect(unitSwitcher).toBeNull();
  });

  it("renders close button on the left and title", () => {
    Object.defineProperty(window, "innerWidth", { writable: true, configurable: true, value: 1024 });
    state.silentSetView("load");
    toggleSidebar();

    const mainHeader = document.querySelector(".sidebar-main .sidebar-header");
    expect(mainHeader).not.toBeNull();

    const headerChildren = Array.from(mainHeader!.children);
    expect(headerChildren.length).toBe(2);

    // First child is close button with chevron_left
    const closeBtn = headerChildren[0] as HTMLButtonElement;
    expect(closeBtn.tagName).toBe("BUTTON");
    expect(closeBtn.querySelector(".icon")?.getAttribute("data-icon")).toBe("chevron_left");

    // Second child is the title
    const titleEl = headerChildren[1] as HTMLElement;
    expect(titleEl.tagName).toBe("H2");
    expect(titleEl.textContent).toContain("Pattern Projector");
    expect(mainHeader?.querySelector(".logo")).toBeNull();

    // Open secondary section and verify secondary header layout: [closeBtn, h2]
    const sectionBtn = Array.from(document.querySelectorAll(".sidebar-main .menu-item")).find(
      (el) => !!el.querySelector('[data-icon="settings"]')
    ) as HTMLButtonElement;
    sectionBtn.click();

    const secondaryHeader = document.querySelector(".sidebar-secondary .sidebar-header");
    expect(secondaryHeader).not.toBeNull();
    const secChildren = Array.from(secondaryHeader!.children);
    expect(secChildren.length).toBe(2);
    expect(secChildren[0].tagName).toBe("BUTTON");
    expect(secChildren[0].querySelector(".icon")?.getAttribute("data-icon")).toBe("chevron_left");
    expect(secChildren[1].tagName).toBe("H2");

    // Clicking close button removes the overlay
    closeBtn.click();
    expect(document.querySelector(".sidebar-overlay")).toBeNull();
  });

  it("renders close/back button and title in single drawer mode", () => {
    Object.defineProperty(window, "innerWidth", { writable: true, configurable: true, value: 600 });
    state.silentSetView("load");
    toggleSidebar();

    const header = document.querySelector(".sidebar-header");
    expect(header).not.toBeNull();

    const headerChildren = Array.from(header!.children);
    expect(headerChildren.length).toBe(2);
    // button (close), h2 (Pattern Projector)
    expect(headerChildren[0].tagName).toBe("BUTTON");
    expect(headerChildren[0].querySelector(".icon")?.getAttribute("data-icon")).toBe("chevron_left");
    expect(headerChildren[1].tagName).toBe("H2");
    expect(headerChildren[1].textContent).toContain("Pattern Projector");
    expect(header?.querySelector(".logo")).toBeNull();

    // Navigate to sub-section
    const sectionBtn = Array.from(document.querySelectorAll(".menu-item")).find(
      (el) => !!el.querySelector('[data-icon="settings"]')
    ) as HTMLButtonElement;
    sectionBtn.click();

    const subHeaderChildren = Array.from(document.querySelector(".sidebar-header")!.children);
    // button (back), h2 (Settings)
    expect(subHeaderChildren[0].tagName).toBe("BUTTON");
    expect(subHeaderChildren[0].querySelector(".icon")?.getAttribute("data-icon")).toBe("arrow_back");
    expect(subHeaderChildren[1].tagName).toBe("H2");
  });
});
