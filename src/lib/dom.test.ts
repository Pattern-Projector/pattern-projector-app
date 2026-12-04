import { describe, it, expect, afterEach, vi } from "vitest";
import { el, canUseFullscreen, showToast, makeDraggable } from "./dom";
import { icon } from "@/lib/icons";

describe("DOM Helper (el)", () => {
  it("should create a basic element with attributes", () => {
    const button = el("button", { id: "test-btn", class: "primary" }, [
      "Click Me",
    ]);
    expect(button.tagName).toBe("BUTTON");
    expect(button.id).toBe("test-btn");
    expect(button.className).toBe("primary");
    expect(button.textContent).toBe("Click Me");
  });

  it("should attach event listeners correctly", () => {
    let clicked = false;
    const button = el("button", { onclick: () => (clicked = true) });
    button.click();
    expect(clicked).toBe(true);
  });

  it("should handle SVG namespaces automatically", () => {
    const svg = el("svg", { width: "100" });
    const path = el("path", { d: "M0 0L10 10" });

    expect(svg.namespaceURI).toBe("http://www.w3.org/2000/svg");
    expect(path.namespaceURI).toBe("http://www.w3.org/2000/svg");
  });

  it("should handle nested children", () => {
    const list = el("ul", {}, [
      el("li", {}, ["Item 1"]),
      el("li", {}, ["Item 2"]),
    ]);
    expect(list.children.length).toBe(2);
    expect(list.children[0].textContent).toBe("Item 1");
  });

  it("should set arbitrary attributes", () => {
    const div = el("div", { "data-test": "value", role: "button" });
    expect(div.getAttribute("data-test")).toBe("value");
    expect(div.getAttribute("role")).toBe("button");
  });

  it("should mirror title to data-tooltip and detect icon-only buttons", () => {
    const iconBtn = el("button", { class: "ui-btn--ghost", title: "Rotate 90 (R)" }, [
      icon("rotate_right")
    ]);
    expect(iconBtn.getAttribute("title")).toBe("Rotate 90 (R)");
    expect(iconBtn.getAttribute("data-tooltip")).toBe("Rotate 90 (R)");
    expect(iconBtn.getAttribute("data-icon-only")).toBe("true");

    const textBtn = el("button", { class: "ui-btn--primary", title: "Confirm Action" }, [
      "Confirm Action"
    ]);
    expect(textBtn.getAttribute("data-tooltip")).toBe("Confirm Action");
    expect(textBtn.getAttribute("data-icon-only")).toBeNull();
  });

  describe("button labels for Show button labels", () => {
    it("treats a button as icon-only only when it has no visible text", async () => {
      const { el } = await import("./dom");
      const iconOnly = el("button", { title: "Rotate 90 (R)" }, [
        icon("rotate_right"),
      ]);
      expect(iconOnly.getAttribute("data-icon-only")).toBe("true");

      const withSpanLabel = el("button", { title: "Exit" }, [
        icon("arrow_back"),
        el("span", {}, ["Exit"]),
      ]);
      expect(withSpanLabel.hasAttribute("data-icon-only")).toBe(false);

      const withText = el("button", { title: "Hide" }, ["Hide"]);
      expect(withText.hasAttribute("data-icon-only")).toBe(false);
    });

    it("uses a short label: the tooltip without its shortcut, unless one is given", async () => {
      const { el, shortLabel } = await import("./dom");
      expect(shortLabel("Rotate 90 (R)")).toBe("Rotate 90");
      expect(shortLabel("Undo (⌘Z / Ctrl+Z)")).toBe("Undo");
      expect(shortLabel("Show all")).toBe("Show all");
      const flipIcon = () => icon("flip");
      expect(el("button", { title: "Flip Horizontal (H)" }, [flipIcon()]).getAttribute("data-label")).toBe("Flip Horizontal");
      expect(el("button", { title: "Flip Pattern Along Line (F)", "data-label": "Flip" }, [flipIcon()]).getAttribute("data-label")).toBe("Flip");
    });
  });
});

describe("showToast", () => {
  afterEach(() => {
    document.body.innerHTML = "";
  });

  it("renders an action button and runs its callback at most once", () => {
    const onUndo = vi.fn();
    showToast("Deleted “Front”", { action: { label: "Undo", onClick: onUndo } });
    const toast = document.querySelector(".toast") as HTMLElement;
    expect(toast).not.toBeNull();
    expect(toast.textContent).toContain("Deleted “Front”");
    const btn = toast.querySelector(".toast-action") as HTMLButtonElement;
    expect(btn).not.toBeNull();
    expect(btn.textContent).toBe("Undo");
    btn.click();
    btn.click();
    expect(onUndo).toHaveBeenCalledTimes(1);
  });
});

describe("canUseFullscreen: offered only where it makes a difference", () => {
  const setUA = (ua: string, platform = "", touch = 0) => {
    vi.spyOn(navigator, "userAgent", "get").mockReturnValue(ua);
    vi.spyOn(navigator, "platform", "get").mockReturnValue(platform);
    Object.defineProperty(navigator, "maxTouchPoints", { value: touch, configurable: true });
  };
  const setDisplayMode = (mode: "browser" | "standalone" | "fullscreen") => {
    window.matchMedia = ((q: string) => ({ matches: q === `(display-mode: ${mode})`, media: q })) as any;
  };
  const supportFullscreen = () => {
    Object.defineProperty(document, "fullscreenEnabled", { value: true, configurable: true });
  };

  afterEach(() => {
    vi.restoreAllMocks();
    delete (window as any).Capacitor;
    delete (navigator as any).standalone;
  });

  it("in a desktop browser, and an app installed on a desktop", () => {
    supportFullscreen();
    setUA("Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0) Chrome/130", "MacIntel", 0);
    setDisplayMode("browser");
    expect(canUseFullscreen()).toBe(true);
    setDisplayMode("standalone");
    expect(canUseFullscreen()).toBe(true);
  });

  it("in a browser on Android", () => {
    supportFullscreen();
    setUA("Mozilla/5.0 (Linux; Android 14) Chrome/130 Mobile", "Linux armv8l", 5);
    setDisplayMode("browser");
    expect(canUseFullscreen()).toBe(true);
  });

  it("not in the iOS or Android app", () => {
    supportFullscreen();
    setUA("Mozilla/5.0 (Linux; Android 14) Chrome/130 Mobile", "Linux armv8l", 5);
    setDisplayMode("browser");
    (window as any).Capacitor = { isNativePlatform: () => true };
    expect(canUseFullscreen()).toBe(false);
  });

  it("in a phone's browser in full screen, so there's a way out", () => {
    supportFullscreen();
    setUA("Mozilla/5.0 (Linux; Android 15; Pixel 8a) Chrome/131 Mobile", "Linux armv8l", 5);
    // A phone's browser says display-mode fullscreen once it's full screen.
    setDisplayMode("fullscreen");
    Object.defineProperty(document, "fullscreenElement", { value: document.documentElement, configurable: true });
    expect(canUseFullscreen()).toBe(true);
    Object.defineProperty(document, "fullscreenElement", { value: null, configurable: true });
  });

  it("not in an app installed on a phone or tablet (Android, iPad)", () => {
    supportFullscreen();
    setUA("Mozilla/5.0 (Linux; Android 14) Chrome/130 Mobile", "Linux armv8l", 5);
    setDisplayMode("standalone");
    expect(canUseFullscreen()).toBe(false);
    // iPadOS says it's a Mac, but has touch.
    setUA("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Safari/605", "MacIntel", 5);
    expect(canUseFullscreen()).toBe(false);
  });

  it("in a Mac's Chrome window that's full screen (it says display-mode fullscreen, toolbar and all)", () => {
    supportFullscreen();
    setUA("Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0) Chrome/130", "MacIntel", 0);
    setDisplayMode("fullscreen");
    expect(canUseFullscreen()).toBe(true);
  });

  it("not where the browser can't do it (an iPhone's Safari)", () => {
    Object.defineProperty(document, "fullscreenEnabled", { value: false, configurable: true });
    setUA("Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) Safari/605", "iPhone", 5);
    setDisplayMode("browser");
    expect(canUseFullscreen()).toBe(false);
  });
});

describe("makeDraggable", () => {
  /** A menu 200 wide and 100 high, placed by its style (jsdom has no layout), with a grip at its top left. */
  function menu() {
    const panel = el("div", {});
    panel.getBoundingClientRect = () => {
      const left = parseFloat(panel.style.left) || 100;
      const top = parseFloat(panel.style.top) || 100;
      return { left, top, width: 200, height: 100, right: left + 200, bottom: top + 100, x: left, y: top, toJSON: () => ({}) } as DOMRect;
    };
    Object.defineProperty(panel, "offsetWidth", { value: 200, configurable: true });
    Object.defineProperty(panel, "offsetHeight", { value: 100, configurable: true });
    document.body.appendChild(panel);
    return panel;
  }
  const press = (target: Element, type: string, x: number, y: number) =>
    target.dispatchEvent(new PointerEvent(type, { clientX: x, clientY: y, bubbles: true, pointerId: 1 }));

  it("lets a menu go off any edge, but keeps its grip fully on screen", () => {
    Object.defineProperty(window, "innerWidth", { value: 800, configurable: true });
    Object.defineProperty(window, "innerHeight", { value: 600, configurable: true });
    const panel = menu();
    makeDraggable(panel, panel, { grips: () => [{ left: 0, top: 0, width: 40, height: 20 }] });

    press(panel, "pointerdown", 110, 110);
    press(panel, "pointermove", 9000, 9000);
    press(panel, "pointerup", 9000, 9000);
    // 4px in from the right and bottom edges.
    expect(panel.style.left).toBe("756px");
    expect(panel.style.top).toBe("576px");

    press(panel, "pointerdown", 760, 580);
    press(panel, "pointermove", -9000, -9000);
    press(panel, "pointerup", -9000, -9000);
    expect(panel.style.left).toBe("4px");
    expect(panel.style.top).toBe("4px");
    panel.remove();
  });

  it("keeps the whole menu on screen when it has no grips", () => {
    Object.defineProperty(window, "innerWidth", { value: 800, configurable: true });
    Object.defineProperty(window, "innerHeight", { value: 600, configurable: true });
    const panel = menu();
    makeDraggable(panel, panel);
    press(panel, "pointerdown", 110, 110);
    press(panel, "pointermove", 9000, 9000);
    press(panel, "pointerup", 9000, 9000);
    expect(panel.style.left).toBe("596px");
    expect(panel.style.top).toBe("496px");
    panel.remove();
  });
});
