import { describe, it, expect, afterEach, vi } from "vitest";
import { isOnScreenKeyboardLikelyOpen } from "./calibration-context";

describe("isOnScreenKeyboardLikelyOpen", () => {
  afterEach(() => {
    document.body.innerHTML = "";
    vi.unstubAllGlobals();
  });

  const focus = (html: string) => {
    document.body.innerHTML = html;
    (document.body.firstElementChild as HTMLElement).focus();
  };
  const touch = (on: boolean) =>
    vi.stubGlobal("matchMedia", (q: string) => ({ matches: on && q.includes("coarse") }));

  it("is open when a text field has focus on a touch screen", () => {
    touch(true);
    focus('<input type="text">');
    expect(isOnScreenKeyboardLikelyOpen()).toBe(true);
    focus('<input type="number">');
    expect(isOnScreenKeyboardLikelyOpen()).toBe(true);
  });

  it("isn't for buttons, checkboxes or nothing focused", () => {
    touch(true);
    focus("<button>x</button>");
    expect(isOnScreenKeyboardLikelyOpen()).toBe(false);
    focus('<input type="checkbox">');
    expect(isOnScreenKeyboardLikelyOpen()).toBe(false);
    document.body.innerHTML = "";
    expect(isOnScreenKeyboardLikelyOpen()).toBe(false);
  });

  it("isn't without a touch screen", () => {
    touch(false);
    focus('<input type="text">');
    expect(isOnScreenKeyboardLikelyOpen()).toBe(false);
  });
});
