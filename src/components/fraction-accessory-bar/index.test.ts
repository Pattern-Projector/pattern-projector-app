import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import {
  showFractionAccessory,
  hideFractionAccessory,
  insertAtCursor,
  insertFraction,
  attachFractionAccessory,
  FRACTION_ITEMS,
} from "./index";

describe("FractionAccessoryBar", () => {
  let input: HTMLInputElement;

  beforeEach(() => {
    hideFractionAccessory();
    input = document.createElement("input");
    input.type = "text";
    input.value = "";
    document.body.appendChild(input);
  });

  afterEach(() => {
    hideFractionAccessory();
    input.remove();
  });

  it("inserts / at cursor position", () => {
    input.value = "5";
    input.setSelectionRange(1, 1);
    insertAtCursor(input, "/");
    expect(input.value).toBe("5/");
  });

  it("inserts fraction cleanly after whole numbers", () => {
    input.value = "2";
    input.setSelectionRange(1, 1);
    insertFraction(input, "5/8");
    expect(input.value).toBe("2 5/8");
  });

  it("replaces 0 or empty input with fraction directly", () => {
    input.value = "";
    insertFraction(input, "1/2");
    expect(input.value).toBe("1/2");

    input.value = "0";
    input.setSelectionRange(1, 1);
    insertFraction(input, "3/4");
    expect(input.value).toBe("3/4");
  });

  it("replaces selected text with fraction", () => {
    input.value = "10.5";
    input.setSelectionRange(2, 4); // selects ".5"
    insertFraction(input, "1/2");
    expect(input.value).toBe("10 1/2");
  });

  it("renders fraction bar with all items and Done button", () => {
    const bar = showFractionAccessory(input);
    expect(bar).not.toBeNull();
    expect(document.querySelector(".fraction-accessory-bar")).toBe(bar);

    const buttons = bar.querySelectorAll(".fraction-accessory-btn");
    expect(buttons.length).toBe(FRACTION_ITEMS.length);

    const slashBtn = bar.querySelector(".fraction-accessory-btn[data-value='/']") as HTMLButtonElement;
    expect(slashBtn).not.toBeNull();
    expect(slashBtn.textContent).toBe("/");

    const halfBtn = bar.querySelector(".fraction-accessory-btn[data-value='1/2']") as HTMLButtonElement;
    expect(halfBtn).not.toBeNull();
    expect(halfBtn.textContent).toBe("½");

    const fiveEighthsBtn = bar.querySelector(".fraction-accessory-btn[data-value='5/8']") as HTMLButtonElement;
    expect(fiveEighthsBtn).not.toBeNull();
    expect(fiveEighthsBtn.textContent).toBe("⅝");

    const doneBtn = bar.querySelector(".fraction-accessory-done") as HTMLButtonElement;
    expect(doneBtn).not.toBeNull();
  });

  it("clicking fraction buttons updates input value", () => {
    const bar = showFractionAccessory(input);
    const slashBtn = bar.querySelector(".fraction-accessory-btn[data-value='/']") as HTMLButtonElement;
    const halfBtn = bar.querySelector(".fraction-accessory-btn[data-value='1/2']") as HTMLButtonElement;

    input.value = "3";
    input.setSelectionRange(1, 1);
    halfBtn.click();
    expect(input.value).toBe("3 1/2");

    slashBtn.click();
    expect(input.value).toBe("3 1/2/");
  });

  it("clicking Done commits input and hides the accessory bar", () => {
    const bar = showFractionAccessory(input);
    const doneBtn = bar.querySelector(".fraction-accessory-done") as HTMLButtonElement;

    const changeSpy = vi.fn();
    input.addEventListener("change", changeSpy);

    doneBtn.click();
    expect(changeSpy).toHaveBeenCalled();
    expect(document.querySelector(".fraction-accessory-bar")).toBeNull();
  });

  it("attachFractionAccessory shows bar on focus when touch is forced", () => {
    attachFractionAccessory(input, { forceTouch: true });
    expect(document.querySelector(".fraction-accessory-bar")).toBeNull();

    input.dispatchEvent(new Event("focus"));
    expect(document.querySelector(".fraction-accessory-bar")).not.toBeNull();
  });
});
