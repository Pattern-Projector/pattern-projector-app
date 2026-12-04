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

  it("doesn't choose again when the menu is drawn again under a touch", () => {
    let chosen = 0;
    const menu = document.createElement("div");
    menu.className = "dropdown-menu";
    const makeItem = () => {
      const item = document.createElement("button");
      item.className = "dropdown-item";
      item.onclick = () => {
        chosen++;
        menu.replaceChildren(makeItem());
      };
      return item;
    };
    const first = makeItem();
    menu.append(first);
    document.body.append(menu);
    pointer("pointerdown", first, { pointerType: "touch" });
    pointer("pointerup", first, { pointerType: "touch" });
    expect(chosen).toBe(1);
    // On touch, the click lands on the new item now under the finger.
    menu.firstElementChild!.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, detail: 1 }));
    expect(chosen).toBe(1);
  });
});
