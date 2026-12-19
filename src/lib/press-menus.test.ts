import { describe, it, expect, beforeAll, beforeEach } from "vitest";
import { installPressMenus } from "./press-menus";

function pointer(type: string, target: Element, init: PointerEventInit = {}) {
  target.dispatchEvent(
    new PointerEvent(type, { bubbles: true, cancelable: true, isPrimary: true, button: 0, pointerType: "mouse", ...init }),
  );
}

describe("press menus", () => {
  beforeAll(() => installPressMenus());
  beforeEach(() => (document.body.innerHTML = ""));

  it("opens on pointer down and ignores the click after it", () => {
    let opened = 0;
    const btn = document.createElement("button");
    btn.setAttribute("aria-haspopup", "menu");
    btn.onclick = () => opened++;
    document.body.append(btn);
    pointer("pointerdown", btn);
    expect(opened).toBe(1);
    pointer("pointerup", btn);
    btn.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, detail: 1 }));
    expect(opened).toBe(1);
  });

  it("still opens from the keyboard", () => {
    let opened = 0;
    const btn = document.createElement("button");
    btn.setAttribute("aria-haspopup", "menu");
    btn.onclick = () => opened++;
    document.body.append(btn);
    btn.click();
    expect(opened).toBe(1);
  });

  it("chooses an item on pointer up, even when the press began elsewhere", () => {
    let chosen = 0;
    const menu = document.createElement("div");
    menu.className = "dropdown-menu";
    const item = document.createElement("div");
    item.className = "dropdown-item";
    item.onclick = () => chosen++;
    menu.append(item);
    document.body.append(menu);
    pointer("pointerup", item);
    expect(chosen).toBe(1);
    item.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, detail: 1 }));
    expect(chosen).toBe(1);
  });

  it("doesn't choose a disabled item", () => {
    let chosen = 0;
    const menu = document.createElement("div");
    menu.className = "dropdown-menu";
    const item = document.createElement("div");
    item.className = "dropdown-item disabled";
    item.onclick = () => chosen++;
    menu.append(item);
    document.body.append(menu);
    pointer("pointerup", item);
    expect(chosen).toBe(0);
  });

  it("leaves a tap on an item to its own click", () => {
    let chosen = 0;
    const menu = document.createElement("div");
    menu.className = "dropdown-menu";
    const item = document.createElement("div");
    item.className = "dropdown-item";
    item.onclick = () => chosen++;
    menu.append(item);
    document.body.append(menu);
    pointer("pointerdown", item, { pointerType: "touch" });
    pointer("pointerup", item, { pointerType: "touch" });
    // Nothing yet: what the item opens mustn't be under the finger when the click comes.
    expect(chosen).toBe(0);
    item.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, detail: 1 }));
    expect(chosen).toBe(1);
  });

  it("doesn't pass the click on to what a dragged-to choice opens", () => {
    let closed = 0;
    const menu = document.createElement("div");
    menu.className = "dropdown-menu";
    const item = document.createElement("div");
    item.className = "dropdown-item";
    const backdrop = document.createElement("div");
    backdrop.onclick = () => closed++;
    item.onclick = () => {
      menu.remove();
      document.body.append(backdrop);
    };
    menu.append(item);
    document.body.append(menu);
    pointer("pointerup", item, { pointerType: "touch" });
    backdrop.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, detail: 1 }));
    expect(closed).toBe(0);
  });
});
