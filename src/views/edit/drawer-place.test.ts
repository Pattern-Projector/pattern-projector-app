import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { el } from "@/lib/dom";
import { placeEditDrawer, type DrawerPlace } from "./drawer-place";

describe("the edit drawer's grip", () => {
  let slot: HTMLElement;
  let drawer: DrawerPlace;
  /** As the view keeps it. */
  let open: boolean;
  const press = (grip: string, type: string, y = 10) =>
    slot.querySelector(grip)!.dispatchEvent(new MouseEvent(type, { bubbles: true, clientX: 10, clientY: y }));
  const tap = (grip: string) => {
    press(grip, "pointerdown");
    press(grip, "pointerup");
  };
  const collapsed = () => slot.classList.contains("is-collapsed");

  beforeEach(() => {
    slot = el("div", { class: "edit-drawer-slot" }, [
      el("aside", { class: "edit-drawer" }, [
        el("span", { class: "edit-drawer-grip edit-drawer-grip-top" }),
        el("span", { class: "edit-drawer-grip edit-drawer-grip-bottom" }),
      ]),
    ]);
    document.body.append(slot);
    open = true;
    drawer = placeEditDrawer(slot, { open, onToggle: () => drawer.setOpen((open = !open)) });
  });

  afterEach(() => {
    drawer.destroy();
    slot.remove();
  });

  it("collapses the drawer where it is, and expands it with another tap", () => {
    tap(".edit-drawer-grip-top");
    expect(collapsed()).toBe(true);
    expect(slot.style.getPropertyValue("--drawer-top")).toBe("");
    tap(".edit-drawer-grip-top");
    expect(collapsed()).toBe(false);
  });

  it("only collapses on a tap of the top grip, not a drag or the bottom grip", () => {
    tap(".edit-drawer-grip-bottom");
    expect(collapsed()).toBe(false);
    press(".edit-drawer-grip-top", "pointerdown");
    press(".edit-drawer-grip-top", "pointermove", 60);
    press(".edit-drawer-grip-top", "pointerup", 60);
    expect(collapsed()).toBe(false);
  });

  it("stays where it's dropped, even near an edge", () => {
    // The rect stands in for layout, which jsdom doesn't have: it follows the drag.
    slot.getBoundingClientRect = () => new DOMRect(parseFloat(slot.style.left) || 300, parseFloat(slot.style.top) || 100, 280, 200);
    press(".edit-drawer-grip-top", "pointerdown");
    press(".edit-drawer-grip-top", "pointermove", 40);
    press(".edit-drawer-grip-top", "pointerup", 40);
    expect(slot.style.getPropertyValue("--drawer-right")).toBe(`${window.innerWidth - 580}px`);
    expect(slot.style.getPropertyValue("--drawer-top")).toBe("130px");
  });

  it("draws what's in it once it's open, so a list can be scrolled, and says when that's hidden", () => {
    drawer.setOpen(false);
    expect(collapsed()).toBe(true);
    expect(drawer.showsContent()).toBe(false);
    let hiddenWhenDrawn: boolean | null = null;
    drawer.setOpen(true, () => (hiddenWhenDrawn = collapsed()));
    expect(hiddenWhenDrawn).toBe(false);
    expect(drawer.showsContent()).toBe(true);
  });

  it("starts closed when the view says so", () => {
    drawer.destroy();
    drawer = placeEditDrawer(slot, { open: false, onToggle: () => {} });
    expect(collapsed()).toBe(true);
  });
});
