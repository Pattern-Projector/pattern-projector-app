import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { renderUnitDropdown } from "@/components/dropdown/unit";
import { el } from "@/lib/dom";
import {
  makeFloatingDraggable,
  getFloatingPosition,
  resetFloatingPositions,
} from "./floating-drag";

describe("makeFloatingDraggable", () => {
  beforeEach(() => {
    resetFloatingPositions();
    document.body.innerHTML = "";
    Object.defineProperty(window, "innerWidth", { value: 800, configurable: true });
    Object.defineProperty(window, "innerHeight", { value: 600, configurable: true });
  });

  it("stays where it is when a button in it changes what it holds", () => {
    const button = el("button", { class: "ui-btn--ghost" }, ["Duplicate"]);
    const panel = el("div", { class: "test-toolbar" }, [button]);
    document.body.append(panel);
    vi.spyOn(panel, "getBoundingClientRect").mockReturnValue(new DOMRect(150, 20, 300, 40));
    makeFloatingDraggable(panel, { id: "clicked-toolbar", orientation: "horizontal" });
    expect(getFloatingPosition("clicked-toolbar")).toBeUndefined();

    button.click();
    expect(getFloatingPosition("clicked-toolbar")).toEqual({ left: 150, top: 20 });

    // Drawn again: it keeps that place instead of going back to the centre.
    const again = el("div", { class: "test-toolbar" }, [el("button", {}, ["New piece"])]);
    makeFloatingDraggable(again, { id: "clicked-toolbar", orientation: "horizontal" });
    expect(again.style.left).toBe("150px");
    expect(again.style.top).toBe("20px");
  });

  it("prepends a drag handle without adding a button that could intercept .ui-btn--ghost selectors", () => {
    const panel = el("div", { class: "test-toolbar" }, [
      el("button", { class: "ui-btn--ghost" }, ["First tool"]),
    ]);
    const handle = makeFloatingDraggable(panel, {
      id: "test-toolbar",
      orientation: "horizontal",
    });

    expect(panel.firstElementChild).toBe(handle);
    expect(handle.classList.contains("floating-drag-handle")).toBe(true);
    expect(handle.classList.contains("floating-drag-handle-horizontal")).toBe(true);
    expect(handle.querySelector(".floating-drag-pill")).not.toBeNull();
    expect(panel.querySelector(".ui-btn--ghost")?.textContent).toBe("First tool");
  });

  it("adds a second handle at the far end, and doesn't pile handles up on re-render", () => {
    const panel = el("div", { class: "test-toolbar" }, [el("span", {}, ["Content"])]);
    makeFloatingDraggable(panel, { id: "two-ends", orientation: "horizontal" });
    makeFloatingDraggable(panel, { id: "two-ends", orientation: "horizontal" });

    const handles = panel.querySelectorAll(":scope > .floating-drag-handle");
    expect(handles).toHaveLength(2);
    expect(panel.firstElementChild?.classList.contains("floating-drag-handle-start")).toBe(true);
    expect(panel.lastElementChild?.classList.contains("floating-drag-handle-end")).toBe(true);
  });

  it("moves the bar from the end handle too", () => {
    const panel = el("div", { class: "test-toolbar" }, [el("span", {}, ["Content"])]);
    document.body.appendChild(panel);
    makeFloatingDraggable(panel, { id: "end-drag", orientation: "horizontal" });
    const endHandle = panel.lastElementChild as HTMLElement;

    endHandle.dispatchEvent(new PointerEvent("pointerdown", { button: 0, pointerId: 1, clientX: 100, clientY: 20, bubbles: true }));
    endHandle.dispatchEvent(new PointerEvent("pointermove", { pointerId: 1, clientX: 150, clientY: 60, bubbles: true }));
    endHandle.dispatchEvent(new PointerEvent("pointerup", { pointerId: 1, bubbles: true }));

    const pos = getFloatingPosition("end-drag");
    expect(pos?.left).toBe(50);
    expect(pos?.top).toBe(40);
  });

  it("updates left/top and --floating-left/--floating-top when dragged, and persists position across re-renders", () => {
    const container = el("div", {});
    const panel = el("div", { class: "test-toolbar" }, [
      el("span", {}, ["Content"]),
    ]);
    container.appendChild(panel);
    document.body.appendChild(container);

    const handle = makeFloatingDraggable(panel, {
      id: "persisted-toolbar",
      orientation: "horizontal",
    });

    handle.dispatchEvent(
      new PointerEvent("pointerdown", {
        button: 0,
        pointerId: 1,
        clientX: 100,
        clientY: 20,
        bubbles: true,
      }),
    );
    handle.dispatchEvent(
      new PointerEvent("pointermove", {
        pointerId: 1,
        clientX: 180,
        clientY: 65,
        bubbles: true,
      }),
    );
    handle.dispatchEvent(
      new PointerEvent("pointerup", {
        pointerId: 1,
        clientX: 180,
        clientY: 65,
        bubbles: true,
      }),
    );

    const saved = getFloatingPosition("persisted-toolbar");
    expect(saved).toEqual({ left: 80, top: 45 });
    expect(panel.style.left).toBe("80px");
    expect(panel.style.top).toBe("45px");
    expect(panel.style.getPropertyValue("--floating-left")).toBe("80px");
    expect(panel.style.getPropertyValue("--floating-top")).toBe("45px");

    // Re-rendered toolbar with the same id restores the dragged position
    const nextPanel = el("div", { class: "test-toolbar" });
    makeFloatingDraggable(nextPanel, {
      id: "persisted-toolbar",
      orientation: "horizontal",
    });
    expect(nextPanel.style.left).toBe("80px");
    expect(nextPanel.style.top).toBe("45px");
    expect(nextPanel.style.getPropertyValue("--floating-left")).toBe("80px");
    expect(nextPanel.style.getPropertyValue("--floating-top")).toBe("45px");
  });

  it("scrolls a horizontal toolbar in either direction while keeping enough visible on screen to scroll back", () => {
    // Viewport width is 800 (visible bounds: 8..792, keep = 64). Toolbar is 1200px wide starting at left = 76px.
    // Allowed range: minPos = 8 + 64 - 1200 = -1128px, maxPos = 792 - 64 = 728px.
    const panel = el("div", { class: "test-toolbar" });
    panel.style.left = "76px";
    panel.style.top = "8px";
    Object.defineProperty(panel, "offsetWidth", { value: 1200, configurable: true });
    document.body.appendChild(panel);

    makeFloatingDraggable(panel, {
      id: "overflow-horizontal",
      orientation: "horizontal",
    });

    // Scrolling right (deltaX > 0) moves the bar left.
    panel.dispatchEvent(new WheelEvent("wheel", { deltaX: 200, bubbles: true, cancelable: true }));
    expect(panel.style.left).toBe("-124px");

    // Scrolling far to the right stops with 64px remaining visible on the left (left = -1128px).
    panel.dispatchEvent(new WheelEvent("wheel", { deltaX: 2000, bubbles: true, cancelable: true }));
    expect(panel.style.left).toBe("-1128px");

    // Scrolling back to the left stops with 64px remaining visible on the right (left = 728px).
    panel.dispatchEvent(new WheelEvent("wheel", { deltaX: -3000, bubbles: true, cancelable: true }));
    expect(panel.style.left).toBe("728px");
  });

  it("continues scrolling the bar even after it slides out from under the pointer during a wheel/swipe gesture", () => {
    const workspace = el("div", { class: "workspace" });
    const panel = el("div", { class: "test-toolbar" });
    panel.style.left = "76px";
    panel.style.top = "8px";
    Object.defineProperty(panel, "offsetWidth", { value: 400, configurable: true });
    document.body.append(workspace, panel);

    makeFloatingDraggable(panel, {
      id: "continue-outside-pointer",
      orientation: "horizontal",
    });

    // First wheel event starts while pointer is over the toolbar at (400, 20)
    panel.dispatchEvent(
      new WheelEvent("wheel", {
        deltaX: 150,
        clientX: 400,
        clientY: 20,
        bubbles: true,
        cancelable: true,
      }),
    );
    expect(panel.style.left).toBe("-74px");

    // Now the toolbar's right edge (-74 + 400 = 326) has moved left of the stationary pointer at x = 400,
    // so subsequent wheel events in the gesture fire on the underlying workspace instead of `panel`.
    workspace.dispatchEvent(
      new WheelEvent("wheel", {
        deltaX: 300,
        clientX: 400,
        clientY: 20,
        bubbles: true,
        cancelable: true,
      }),
    );
    // Clamped to minPos = 8 + 64 - 400 = -328px
    expect(panel.style.left).toBe("-328px");
  });

  it("shows a button while most of the rail is off screen, and the button puts the rail back", async () => {
    const rail = el("header", { class: "app-rail" });
    rail.style.left = "8px";
    rail.style.top = "8px";
    Object.defineProperty(rail, "offsetHeight", { value: 850, configurable: true });
    vi.spyOn(rail, "getBoundingClientRect").mockImplementation(
      () => new DOMRect(8, parseFloat(rail.style.top) || 0, 68, 850),
    );
    document.body.appendChild(rail);
    makeFloatingDraggable(rail, { id: "app-rail", orientation: "vertical", restoreTab: true });
    const tab = document.querySelector(".floating-restore-tab") as HTMLElement;
    expect(tab.hidden).toBe(true);

    // Scrolled until only its end is left on screen.
    rail.dispatchEvent(new WheelEvent("wheel", { deltaY: 1500, bubbles: true, cancelable: true }));
    await vi.waitFor(() => expect(tab.hidden).toBe(false));

    tab.click();
    expect(rail.style.top).toBe("");
    expect(tab.hidden).toBe(true);
  });

  it("scrolls a vertical app rail while keeping enough visible on screen to scroll back", () => {
    // Viewport height is 600 (visible bounds: 8..592, keep = 64). Rail is 850px tall starting at top = 8px.
    // Allowed range: minPos = 8 + 64 - 850 = -778px, maxPos = 592 - 64 = 528px.
    const rail = el("header", { class: "app-rail" });
    rail.style.left = "8px";
    rail.style.top = "8px";
    Object.defineProperty(rail, "offsetHeight", { value: 850, configurable: true });
    document.body.appendChild(rail);

    makeFloatingDraggable(rail, {
      id: "app-rail",
      orientation: "vertical",
    });

    // Scrolling down moves the rail up until 64px remains visible at the top (top = -778px).
    rail.dispatchEvent(new WheelEvent("wheel", { deltaY: 1500, bubbles: true, cancelable: true }));
    expect(rail.style.top).toBe("-778px");

    // Scrolling up moves the rail down until 64px remains visible at the bottom (top = 528px).
    rail.dispatchEvent(new WheelEvent("wheel", { deltaY: -2000, bubbles: true, cancelable: true }));
    expect(rail.style.top).toBe("528px");
  });

  it("after scrolling a rail, one tap presses a button (the drag's own click is still swallowed)", () => {
    const onclick = vi.fn();
    const button = el("button", { onclick }, ["Tool"]);
    const rail = el("header", { class: "app-rail" }, [button]);
    rail.style.left = "8px";
    rail.style.top = "8px";
    Object.defineProperty(rail, "offsetHeight", { value: 850, configurable: true });
    document.body.appendChild(rail);
    makeFloatingDraggable(rail, { id: "tap-after-scroll", orientation: "vertical" });

    const drag = () => {
      button.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 0, pointerId: 1, clientX: 20, clientY: 200, pointerType: "touch" }));
      button.dispatchEvent(new PointerEvent("pointermove", { bubbles: true, pointerId: 1, clientX: 20, clientY: 100, pointerType: "touch" }));
      button.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, pointerId: 1, clientX: 20, clientY: 100, pointerType: "touch" }));
    };
    const tap = () => {
      button.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 0, pointerId: 2, clientX: 20, clientY: 100, pointerType: "touch" }));
      button.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, pointerId: 2, clientX: 20, clientY: 100, pointerType: "touch" }));
      button.click();
    };

    // A drag on touch often ends with no click at all: the next tap still counts.
    drag();
    tap();
    expect(onclick).toHaveBeenCalledTimes(1);

    // A drag that does end with a click doesn't press the button.
    drag();
    button.click();
    expect(onclick).toHaveBeenCalledTimes(1);
    tap();
    expect(onclick).toHaveBeenCalledTimes(2);
  });

  it("a finger on the unit dropdown drags the bar", () => {
    const dropdown = renderUnitDropdown(["in", "cm"], "in", vi.fn(), { label: "Unit" });
    const bar = el("div", {}, [dropdown]);
    bar.style.left = "8px";
    bar.style.top = "8px";
    Object.defineProperty(bar, "offsetWidth", { value: 1500, configurable: true });
    document.body.appendChild(bar);
    makeFloatingDraggable(bar, { id: "unit-drag", orientation: "horizontal" });

    const trigger = dropdown.querySelector(".dropdown-trigger")!;
    const send = (type: string, clientX: number) =>
      trigger.dispatchEvent(new PointerEvent(type, { bubbles: true, pointerId: 1, clientX, clientY: 20, pointerType: "touch" }));
    send("pointerdown", 200);
    send("pointermove", 150);
    send("pointerup", 150);
    expect(bar.style.left).toBe("-42px");
  });

  it("a double tap on a handle runs onHandleDoubleTap, but a drag or a single tap doesn't", () => {
    const onHandleDoubleTap = vi.fn();
    const panel = el("div", {}, [el("span", {}, ["Content"])]);
    document.body.appendChild(panel);
    const handle = makeFloatingDraggable(panel, { id: "double-tap", orientation: "vertical", onHandleDoubleTap });
    const tap = (x = 10, y = 10, toX = x, toY = y) => {
      handle.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, clientX: x, clientY: y, pointerType: "touch" }));
      handle.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, clientX: toX, clientY: toY, pointerType: "touch" }));
    };

    tap();
    expect(onHandleDoubleTap).not.toHaveBeenCalled();
    tap();
    expect(onHandleDoubleTap).toHaveBeenCalledTimes(1);

    // A drag between taps isn't a double tap.
    tap();
    tap(10, 10, 80, 80);
    tap();
    expect(onHandleDoubleTap).toHaveBeenCalledTimes(1);
    expect(handle.title).toBe("Drag to move. Double-tap to turn.");
  });

  it("gripOnly prevents dragging a panel by its buttons, and snapToEdge settles at the nearest edge", () => {
    const btn = el("button", {}, ["Action"]);
    const panel = el("div", {}, [btn]);
    panel.style.left = "100px";
    panel.style.top = "100px";
    Object.defineProperty(panel, "offsetWidth", { value: 120, configurable: true });
    Object.defineProperty(panel, "offsetHeight", { value: 48, configurable: true });
    document.body.appendChild(panel);

    const handle = makeFloatingDraggable(panel, {
      id: "grip-snap",
      orientation: "horizontal",
      gripOnly: true,
      snapToEdge: true,
    });

    // Dragging on the button inside the panel must not move it (A1)
    btn.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 0, pointerId: 1, clientX: 140, clientY: 120, pointerType: "touch" }));
    btn.dispatchEvent(new PointerEvent("pointermove", { bubbles: true, pointerId: 1, clientX: 240, clientY: 120, pointerType: "touch" }));
    btn.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, pointerId: 1, clientX: 240, clientY: 120, pointerType: "touch" }));
    expect(panel.style.left).toBe("100px");

    // Dragging by the handle into the middle of the screen snaps to the nearest edge on release (A2)
    handle.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 0, pointerId: 2, clientX: 100, clientY: 100, pointerType: "touch" }));
    handle.dispatchEvent(new PointerEvent("pointermove", { bubbles: true, pointerId: 2, clientX: 150, clientY: 50, pointerType: "touch" }));
    handle.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, pointerId: 2, clientX: 150, clientY: 50, pointerType: "touch" }));
    expect(panel.style.top).toBe("8px");
  });

  describe("a moved bar that's out of reach", () => {
    // The rects stand in for layout, which jsdom doesn't have.
    const barAt = (rect: { left: number; top: number; width: number; height: number }) => {
      const bar = el("div", { class: "app-rail" });
      bar.style.left = `${rect.left}px`;
      bar.style.top = `${rect.top}px`;
      bar.style.setProperty("--floating-left", `${rect.left}px`);
      bar.style.setProperty("--floating-top", `${rect.top}px`);
      const read = () => ({
        ...rect,
        right: rect.left + rect.width,
        bottom: rect.top + rect.height,
        x: rect.left,
        y: rect.top,
        toJSON: () => ({}),
      });
      bar.getBoundingClientRect = read as () => DOMRect;
      document.body.appendChild(bar);
      return { bar, move: (to: Partial<typeof rect>) => Object.assign(rect, to) };
    };

    it("goes back to its usual place when the screen gets smaller", () => {
      resetFloatingPositions();
      const { bar, move } = barAt({ left: 8, top: 8, width: 68, height: 300 });
      makeFloatingDraggable(bar, { id: "app-rail", orientation: "vertical" });
      // It was moved (a saved position), then the screen got shorter.
      const handle = bar.firstElementChild as HTMLElement;
      handle.dispatchEvent(new PointerEvent("pointerdown", { button: 0, pointerId: 1, clientX: 10, clientY: 10, bubbles: true }));
      handle.dispatchEvent(new PointerEvent("pointermove", { pointerId: 1, clientX: 10, clientY: 110, bubbles: true }));
      handle.dispatchEvent(new PointerEvent("pointerup", { pointerId: 1, bubbles: true }));
      expect(getFloatingPosition("app-rail")).toBeDefined();

      move({ top: 590 }); // 10px of a 300px bar left on a 600px screen
      window.dispatchEvent(new Event("resize"));

      expect(getFloatingPosition("app-rail")).toBeUndefined();
      expect(bar.style.top).toBe("");
      expect(bar.style.getPropertyValue("--floating-top")).toBe("");
    });

    it("stays where it was put while enough of it shows", () => {
      resetFloatingPositions();
      const { bar, move } = barAt({ left: 8, top: 8, width: 68, height: 300 });
      makeFloatingDraggable(bar, { id: "app-rail", orientation: "vertical" });
      const handle = bar.firstElementChild as HTMLElement;
      handle.dispatchEvent(new PointerEvent("pointerdown", { button: 0, pointerId: 1, clientX: 10, clientY: 10, bubbles: true }));
      handle.dispatchEvent(new PointerEvent("pointermove", { pointerId: 1, clientX: 10, clientY: 110, bubbles: true }));
      handle.dispatchEvent(new PointerEvent("pointerup", { pointerId: 1, bubbles: true }));

      move({ top: 540 }); // 60px showing, enough to grab
      window.dispatchEvent(new Event("resize"));

      expect(getFloatingPosition("app-rail")).toBeDefined();
    });

    it("stays where it was slid to when it's drawn again with both handles off screen", async () => {
      resetFloatingPositions();
      const draw = () => {
        const { bar } = barAt({ left: -500, top: 8, width: 3000, height: 44 });
        const chip = el("button");
        chip.getBoundingClientRect = () => new DOMRect(100, 10, 80, 40);
        bar.append(chip);
        makeFloatingDraggable(bar, { id: "project-toolbar", orientation: "horizontal" });
        const [start, end] = bar.querySelectorAll(".floating-drag-handle");
        start.getBoundingClientRect = () => new DOMRect(-500, 10, 20, 40);
        end.getBoundingClientRect = () => new DOMRect(2480, 10, 20, 40);
        return { bar, chip };
      };
      const { bar, chip } = draw();
      chip.click(); // keeps its place from then on
      bar.remove();
      const again = draw().bar;
      await new Promise((done) => requestAnimationFrame(done));

      expect(getFloatingPosition("project-toolbar")).toEqual({ left: -500, top: 8 });
      expect(again.style.left).toBe("-500px");
    });

    it("stays where it was slid to when nothing on it fits whole on screen", async () => {
      resetFloatingPositions();
      const draw = () => {
        const { bar } = barAt({ left: -500, top: 8, width: 3000, height: 44 });
        // A size with a name wider than the screen.
        const chip = el("button");
        chip.getBoundingClientRect = () => new DOMRect(-20, 10, window.innerWidth + 40, 40);
        bar.append(chip);
        makeFloatingDraggable(bar, { id: "project-toolbar", orientation: "horizontal" });
        const [start, end] = bar.querySelectorAll(".floating-drag-handle");
        start.getBoundingClientRect = () => new DOMRect(-500, 10, 20, 40);
        end.getBoundingClientRect = () => new DOMRect(2480, 10, 20, 40);
        return { bar, chip };
      };
      const { bar, chip } = draw();
      chip.click(); // keeps its place from then on
      bar.remove();
      const again = draw().bar;
      await new Promise((done) => requestAnimationFrame(done));

      expect(getFloatingPosition("project-toolbar")).toEqual({ left: -500, top: 8 });
      expect(again.style.left).toBe("-500px");
    });
  });

  it("keeps a scrolled bar out from under the system's insets", () => {
    const real = window.getComputedStyle;
    const computedStyle = vi.spyOn(window, "getComputedStyle").mockImplementation((node: Element, pseudo?: string | null) =>
      node instanceof HTMLElement && node.style.position === "fixed" && node.style.visibility === "hidden"
        ? ({ paddingTop: "30px", paddingRight: "0px", paddingBottom: "20px", paddingLeft: "0px" } as CSSStyleDeclaration)
        : real(node, pseudo),
    );
    Object.defineProperty(window, "innerHeight", { value: 601, configurable: true }); // a new size, so the insets are read again

    const rail = el("header", { class: "app-rail" });
    rail.style.left = "8px";
    rail.style.top = "40px";
    Object.defineProperty(rail, "offsetHeight", { value: 850, configurable: true });
    document.body.appendChild(rail);
    makeFloatingDraggable(rail, { id: "app-rail", orientation: "vertical" });

    // Visible bounds are 8 + 30 .. 601 - 8 - 20, so the top stops at 38 + 64 - 850, not 8 + 64 - 850.
    rail.dispatchEvent(new WheelEvent("wheel", { deltaY: 1500, bubbles: true, cancelable: true }));
    expect(rail.style.top).toBe("-748px");
    // And the bottom at 573 - 64.
    rail.dispatchEvent(new WheelEvent("wheel", { deltaY: -2000, bubbles: true, cancelable: true }));
    expect(rail.style.top).toBe("509px");
    computedStyle.mockRestore(); // not restoreAllMocks, which would also clear the ResizeObserver mock from the test setup
  });

  describe("when a scrolled bar gets shorter", () => {
    let notifyResize: () => void;

    // A bar that's scrolled up until only its end handle shows, then has its content swapped for
    // something shorter (the rail's calibrate tools, say).
    const scrolledRail = (height: number, staysWhenShorter = false) => {
      const rail = el("header", { class: "app-rail" });
      rail.style.left = "8px";
      rail.style.top = "8px";
      const setHeight = (h: number) => Object.defineProperty(rail, "offsetHeight", { value: h, configurable: true });
      setHeight(height);
      document.body.appendChild(rail);
      makeFloatingDraggable(rail, { id: "app-rail", orientation: "vertical", staysWhenShorter });
      notifyResize(); // the observer's first report, at the full height
      rail.dispatchEvent(new WheelEvent("wheel", { deltaY: 1500, bubbles: true, cancelable: true }));
      return { rail, shrinkTo: (h: number) => { setHeight(h); notifyResize(); } };
    };

    beforeEach(() => {
      vi.stubGlobal("ResizeObserver", class {
        constructor(cb: () => void) { notifyResize = cb; }
        observe() {}
        disconnect() {}
      });
    });

    afterEach(() => vi.unstubAllGlobals());

    it("brings the whole bar back on screen if it fits", () => {
      const { rail, shrinkTo } = scrolledRail(850);
      expect(rail.style.top).toBe("-778px");
      shrinkTo(300);
      expect(rail.style.top).toBe("8px");
      expect(getFloatingPosition("app-rail")?.top).toBe(8);
    });

    it("leaves it where it was slid to with staysWhenShorter", () => {
      const { rail, shrinkTo } = scrolledRail(850, true);
      expect(rail.style.top).toBe("-778px");
      shrinkTo(845);
      expect(rail.style.top).toBe("-773px"); // only as far as keeps its end on screen
    });

    it("keeps as much of a bar that still doesn't fit as the scrolling allows", () => {
      const { rail, shrinkTo } = scrolledRail(850);
      shrinkTo(700);
      expect(rail.style.top).toBe("-628px");
    });

    it("leaves a bar that's been moved but isn't shorter where it is", () => {
      const { rail } = scrolledRail(850);
      notifyResize();
      expect(rail.style.top).toBe("-778px");
    });
  });

  it("a long bar slid to its middle stays there when the keyboard closes", () => {
    const rectOf = (left: number, width: number) =>
      ({ left, top: 8, width, height: 46, right: left + width, bottom: 54, x: left, y: 8, toJSON: () => ({}) }) as DOMRect;
    const button = el("button", {});
    const bar = el("div", {}, [button]);
    bar.style.left = "8px";
    bar.style.top = "8px";
    document.body.appendChild(bar);
    const barLeft = () => parseFloat(bar.style.left);
    bar.getBoundingClientRect = () => rectOf(barLeft(), 3000);
    makeFloatingDraggable(bar, { id: "typed-in-bar", orientation: "horizontal" });
    const [start, end] = bar.querySelectorAll<HTMLElement>(".floating-drag-handle");
    start.getBoundingClientRect = () => rectOf(barLeft(), 16);
    end.getBoundingClientRect = () => rectOf(barLeft() + 2984, 16);
    button.getBoundingClientRect = () => rectOf(barLeft() + 1200, 44);

    bar.dispatchEvent(new WheelEvent("wheel", { deltaX: 1000, bubbles: true, cancelable: true }));
    expect(bar.style.left).toBe("-992px");
    window.dispatchEvent(new Event("resize"));
    expect(bar.style.left).toBe("-992px");
    expect(getFloatingPosition("typed-in-bar")?.left).toBe(-992);
  });

  describe("a bar dropped with its handles out of reach", () => {
    afterEach(() => Reflect.deleteProperty(document, "elementFromPoint"));

    it("goes back to where the drag began when its handles end up under something else", () => {
      // Layout stand-ins: the bar is 300 wide, with a 16 wide handle at each end.
      const bar = el("div", { class: "app-toolbar" });
      document.body.appendChild(bar);
      const barLeft = () => parseFloat(bar.style.left) || 100;
      const barTop = () => parseFloat(bar.style.top) || 100;
      const rectOf = (left: number, top: number, width: number, height: number) =>
        ({ left, top, width, height, right: left + width, bottom: top + height, x: left, y: top, toJSON: () => ({}) }) as DOMRect;
      bar.getBoundingClientRect = () => rectOf(barLeft(), barTop(), 300, 54);
      const handle = makeFloatingDraggable(bar, { id: "covered-bar", orientation: "horizontal" });
      const handles = Array.from(bar.querySelectorAll<HTMLElement>(".floating-drag-handle"));
      handles[0].getBoundingClientRect = () => rectOf(barLeft() + 4, barTop() + 9, 16, 36);
      handles[1].getBoundingClientRect = () => rectOf(barLeft() + 280, barTop() + 9, 16, 36);

      // Something else (the rail, say) covers everything from 300px along.
      const cover = el("div", {});
      document.body.appendChild(cover);
      Object.defineProperty(document, "elementFromPoint", {
        configurable: true,
        value: () => (barLeft() > 300 ? cover : handle),
      });

      handle.dispatchEvent(new PointerEvent("pointerdown", { button: 0, pointerId: 1, clientX: 110, clientY: 110, bubbles: true }));
      handle.dispatchEvent(new PointerEvent("pointermove", { pointerId: 1, clientX: 510, clientY: 110, bubbles: true }));
      handle.dispatchEvent(new PointerEvent("pointerup", { pointerId: 1, clientX: 510, clientY: 110, bubbles: true }));

      expect(getFloatingPosition("covered-bar")).toEqual({ left: 100, top: 100 });
      expect(bar.style.left).toBe("100px");
    });
  });
});
