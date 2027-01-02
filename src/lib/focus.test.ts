import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { focusPopup, holdFocus, installFocusKeeper, popupKeys, pressesControl } from "./focus";

/** Presses a key on what has the focus. Returns whether the browser would go on and do its own thing with it. */
function press(key: string, init: KeyboardEventInit = {}): boolean {
  return (document.activeElement ?? document.body).dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...init }));
}

const el = (selector: string) => document.querySelector<HTMLElement>(selector)!;
const focused = () => document.activeElement?.id ?? "";
/** Lets the focus keeper see what changed on the page. */
const settle = () => new Promise((r) => setTimeout(r, 0));

let uninstall: () => void;
beforeEach(() => {
  uninstall = installFocusKeeper();
});
afterEach(() => {
  uninstall();
  document.body.innerHTML = "";
});

describe("holdFocus", () => {
  it("keeps Tab in it, closes on Escape, and gives the focus back", () => {
    document.body.innerHTML = `<button id="open"></button><div id="dialog"><button id="a"></button><button id="b"></button></div>`;
    el("#open").focus();
    const behind = vi.fn();
    window.addEventListener("keydown", behind);
    const onEscape = vi.fn(() => {
      el("#dialog").remove();
      release();
    });
    const release = holdFocus(() => el("#dialog"), { onEscape });
    expect(focused()).toBe("a");
    press("Tab", { shiftKey: true });
    expect(focused()).toBe("b");
    press("Tab");
    expect(focused()).toBe("a");
    press("Escape");
    expect(onEscape).toHaveBeenCalledOnce();
    expect(focused()).toBe("open");
    expect(behind).not.toHaveBeenCalled();
    window.removeEventListener("keydown", behind);
  });

  it("lets go when it's taken off the page without being closed", () => {
    document.body.innerHTML = `<div id="dialog"><button id="a"></button></div>`;
    const onEscape = vi.fn();
    holdFocus(() => document.querySelector("#dialog"), { onEscape });
    el("#dialog").remove();
    const behind = vi.fn();
    window.addEventListener("keydown", behind);
    press("Escape");
    expect(onEscape).not.toHaveBeenCalled();
    expect(behind).toHaveBeenCalledOnce();
    window.removeEventListener("keydown", behind);
  });
});

describe("popupKeys", () => {
  function openMenu() {
    document.body.innerHTML = `<button id="open"></button><div id="menu" role="menu"><button id="cut">Cut</button><button id="off" disabled>Dart</button><button id="delete">Delete</button></div>`;
    el("#open").focus();
    popupKeys(el("#menu"), { close: () => el("#menu").remove(), opener: () => el("#open") });
    focusPopup(el("#menu"));
  }

  it("goes round a menu with the arrows, Home, End and a letter", () => {
    openMenu();
    expect(focused()).toBe("cut");
    press("ArrowDown");
    expect(focused()).toBe("delete");
    press("ArrowDown");
    expect(focused()).toBe("cut");
    press("End");
    expect(focused()).toBe("delete");
    press("Home");
    press("d");
    expect(focused()).toBe("delete");
  });

  it("closes on Escape and on Tab, which goes on from what opened it", () => {
    openMenu();
    press("Escape");
    expect(document.querySelector("#menu")).toBeNull();
    expect(focused()).toBe("open");
    openMenu();
    expect(press("Tab")).toBe(true);
    expect(document.querySelector("#menu")).toBeNull();
    expect(focused()).toBe("open");
  });
});

describe("installFocusKeeper", () => {
  const toolbar = (name = "Measure") => `<div class="bar"><button class="btn" aria-label="Pen"></button><button class="btn" id="m" aria-label="${name}"></button></div>`;

  it("keeps the focus on a button that's drawn again", async () => {
    document.body.innerHTML = toolbar();
    press("Tab");
    el("#m").focus();
    const was = el("#m");
    el(".bar").outerHTML = toolbar();
    await settle();
    expect(document.activeElement).toBe(el("#m"));
    expect(document.activeElement).not.toBe(was);
  });

  it("leaves it alone when the pointer's in use", async () => {
    document.body.innerHTML = toolbar();
    window.dispatchEvent(new Event("pointerdown"));
    el("#m").focus();
    el(".bar").outerHTML = toolbar();
    await settle();
    expect(document.activeElement).toBe(document.body);
  });

  it("doesn't give it back to a row that was left by pressing on the pattern", async () => {
    document.body.innerHTML = toolbar();
    press("Tab");
    el("#m").focus();
    window.dispatchEvent(new Event("pointerdown"));
    el("#m").blur();
    press("ArrowDown");
    el(".bar").outerHTML = toolbar();
    await settle();
    expect(document.activeElement).toBe(document.body);
  });

  it("goes back to what had it before when it's gone for good", async () => {
    document.body.innerHTML = `<button id="before" class="x"></button><div class="panel"><input id="gone"></div>`;
    press("Tab");
    el("#before").focus();
    el("#gone").focus();
    el(".panel").remove();
    await vi.waitFor(() => expect(focused()).toBe("before"));
  });
});

describe("pressesControl", () => {
  it("is Enter or Space on a button reached by the keyboard, not one that was clicked", () => {
    document.body.innerHTML = `<button id="a"></button><button id="b"></button>`;
    const heard: boolean[] = [];
    document.body.addEventListener("keydown", (e) => heard.push(pressesControl(e)), { once: false });
    press("Tab");
    el("#a").focus();
    press(" ");
    press("x");
    window.dispatchEvent(new Event("pointerdown"));
    el("#b").focus();
    press("Enter");
    expect(heard.slice(-3)).toEqual([true, false, false]);
  });
});
