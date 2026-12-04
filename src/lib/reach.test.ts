import { describe, it, expect, afterEach, vi } from "vitest";
import { clampToReach, gripBoxes, inflate, isReachable, safeArea, type Area } from "./reach";

const area: Area = { left: 0, top: 0, right: 400, bottom: 300 };
const grip = { left: 0, top: 0, width: 40, height: 20 };

/** A node whose layout is given, as jsdom has none. */
function nodeAt(left: number, top: number, width: number, height: number) {
  const node = document.createElement("div");
  node.getBoundingClientRect = () =>
    ({ left, top, width, height, right: left + width, bottom: top + height, x: left, y: top, toJSON: () => ({}) }) as DOMRect;
  document.body.appendChild(node);
  return node;
}

describe("clampToReach", () => {
  it("leaves a menu alone while its grip is within reach", () => {
    expect(clampToReach(100, 120, [grip], area)).toEqual({ left: 100, top: 120 });
  });

  it("lets a menu go off any edge, as far as its grip is still fully on screen", () => {
    expect(clampToReach(-500, 100, [grip], area)).toEqual({ left: 0, top: 100 });
    expect(clampToReach(5000, 5000, [grip], area)).toEqual({ left: 360, top: 280 });
    expect(clampToReach(100, -90, [grip], area)).toEqual({ left: 100, top: 0 });
  });

  it("keeps the grip that's nearest to where the menu is headed", () => {
    // A tall menu with a grip at each end.
    const grips = [grip, { left: 0, top: 180, width: 40, height: 20 }];
    // Pushed off the top: the bottom grip is the one that stays on screen.
    expect(clampToReach(10, -190, grips, area)).toEqual({ left: 10, top: -180 });
    // Pushed off the bottom: the top grip.
    expect(clampToReach(10, 400, grips, area)).toEqual({ left: 10, top: 280 });
  });

  it("keeps a grip that's larger than the area as near its top left as it can", () => {
    const small: Area = { left: 4, top: 4, right: 24, bottom: 14 };
    expect(clampToReach(50, 50, [grip], small)).toEqual({ left: 4, top: 4 });
  });

  it("leaves the place alone with no grips measured", () => {
    expect(clampToReach(-50, 900, [], area)).toEqual({ left: -50, top: 900 });
  });
});

describe("inflate", () => {
  it("grows a box on every side, so a finger has room round it", () => {
    expect(inflate({ left: 10, top: 10, width: 20, height: 20 }, 8)).toEqual({ left: 2, top: 2, width: 36, height: 36 });
  });
});

describe("gripBoxes", () => {
  it("measures grips from the menu's top left, and skips those without a size", () => {
    const menu = nodeAt(100, 50, 200, 300);
    const near = nodeAt(106, 56, 40, 14);
    const hidden = nodeAt(0, 0, 0, 0);
    expect(gripBoxes(menu, [near, hidden])).toEqual([{ left: 6, top: 6, width: 40, height: 14 }]);
  });
});

describe("safeArea", () => {
  afterEach(() => vi.restoreAllMocks());

  it("is the window less a margin, and less the system's insets", () => {
    Object.defineProperty(window, "innerWidth", { value: 701, configurable: true });
    Object.defineProperty(window, "innerHeight", { value: 501, configurable: true });
    const real = window.getComputedStyle;
    vi.spyOn(window, "getComputedStyle").mockImplementation((node: Element, pseudo?: string | null) =>
      node instanceof HTMLElement && node.style.position === "fixed" && node.style.visibility === "hidden"
        ? ({ paddingTop: "30px", paddingRight: "10px", paddingBottom: "20px", paddingLeft: "12px" } as CSSStyleDeclaration)
        : real(node, pseudo),
    );
    expect(safeArea()).toEqual({ left: 16, top: 34, right: 687, bottom: 477 });
    // The keyboard takes more of the bottom.
    expect(safeArea({ margin: 0, bottomExtra: 100 })).toEqual({ left: 12, top: 30, right: 691, bottom: 381 });
  });
});

describe("isReachable", () => {
  afterEach(() => {
    document.body.innerHTML = "";
    Reflect.deleteProperty(document, "elementFromPoint");
  });

  const hitTest = (hit: Element | null) =>
    Object.defineProperty(document, "elementFromPoint", { value: () => hit, configurable: true });

  it("is true for a grip fully inside the area and on top", () => {
    const g = nodeAt(10, 10, 40, 20);
    hitTest(g);
    expect(isReachable([g], area)).toBe(true);
  });

  it("is false when the grip is partly outside the area, such as under a camera cutout", () => {
    const g = nodeAt(-10, 10, 40, 20);
    hitTest(g);
    expect(isReachable([g], area)).toBe(false);
  });

  it("is false when something else is drawn over the grip, such as the rail", () => {
    const g = nodeAt(10, 10, 40, 20);
    hitTest(document.createElement("div"));
    expect(isReachable([g], area)).toBe(false);
  });

  it("is true when any one of the grips is within reach", () => {
    const out = nodeAt(-100, 10, 40, 20);
    const inside = nodeAt(10, 10, 40, 20);
    hitTest(inside);
    expect(isReachable([out, inside], area)).toBe(true);
  });

  it("can't tell for grips that haven't been laid out, so they count", () => {
    hitTest(null);
    expect(isReachable([document.createElement("div")], area)).toBe(true);
  });
});
