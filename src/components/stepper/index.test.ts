import { describe, it, expect, vi, afterEach } from "vitest";
import { renderStepper, evaluateMath } from "./index";

describe("evaluateMath", () => {
  it("evaluates simple numbers", () => {
    expect(evaluateMath("8")).toBe(8);
    expect(evaluateMath("1.5")).toBe(1.5);
    expect(evaluateMath(".5")).toBe(0.5);
    expect(evaluateMath("-5")).toBe(-5);
    expect(evaluateMath("0")).toBe(0);
  });

  it("evaluates Inkscape-style math expressions", () => {
    expect(evaluateMath("(10-2)")).toBe(8);
    expect(evaluateMath("1 + (1/2)")).toBe(1.5);
    expect(evaluateMath("1 + 1/2")).toBe(1.5);
    expect(evaluateMath("1 1/8")).toBe(1.125);
    expect(evaluateMath("5/8")).toBe(0.625);
    expect(evaluateMath("(1 + 1) / 2")).toBe(1);
    expect(evaluateMath("10 - 2 * 3")).toBe(4);
    expect(evaluateMath("10 - 2 - 3")).toBe(5);
    expect(evaluateMath("12 / 3 / 2")).toBe(2);
    expect(evaluateMath("-(10 - 2)")).toBe(-8);
    expect(evaluateMath("2(3 + 1)")).toBe(8);
    expect(evaluateMath("(2)(3)")).toBe(6);
    expect(evaluateMath("(10-2)2")).toBe(16);
  });

  it("evaluates unicode fractions and mixed numbers", () => {
    expect(evaluateMath("½")).toBe(0.5);
    expect(evaluateMath("1 ½")).toBe(1.5);
    expect(evaluateMath("5/8")).toBe(0.625);
    expect(evaluateMath("⅝")).toBe(0.625);
    expect(evaluateMath("2 ⅝")).toBe(2.625);
    expect(evaluateMath("¾")).toBe(0.75);
    expect(evaluateMath("1 ¼")).toBe(1.25);
    expect(evaluateMath("⅞")).toBe(0.875);
  });

  it("returns null for incomplete or invalid expressions", () => {
    expect(evaluateMath("")).toBeNull();
    expect(evaluateMath("   ")).toBeNull();
    expect(evaluateMath("-")).toBeNull();
    expect(evaluateMath(".")).toBeNull();
    expect(evaluateMath("(")).toBeNull();
    expect(evaluateMath("(10")).toBeNull();
    expect(evaluateMath("(10-")).toBeNull();
    expect(evaluateMath("(10-2")).toBeNull();
    expect(evaluateMath("1 +")).toBeNull();
    expect(evaluateMath("1 + (")).toBeNull();
    expect(evaluateMath("1 + (1/")).toBeNull();
    expect(evaluateMath("1 + (1/2")).toBeNull();
    expect(evaluateMath("1 / 0")).toBeNull();
    expect(evaluateMath("10abc")).toBeNull();
    expect(evaluateMath("1.", false)).toBeNull();
    expect(evaluateMath("1.", true)).toBe(1);
  });
});

describe("renderStepper", () => {
  it("evaluates (10-2) to 8 on input and formats on Enter/blur", () => {
    const oninput = vi.fn();
    const stepper = renderStepper(10, 1, 100, oninput);
    const input = stepper.querySelector("input") as HTMLInputElement;

    // Simulate typing "(10-2)" character by character
    for (const partial of ["(", "(1", "(10", "(10-", "(10-2"]) {
      input.value = partial;
      input.dispatchEvent(new Event("input", { bubbles: true }));
      expect(oninput).not.toHaveBeenCalled();
    }

    input.value = "(10-2)";
    input.dispatchEvent(new Event("input", { bubbles: true }));
    expect(oninput).toHaveBeenLastCalledWith(8, true);
    expect(input.value).toBe("(10-2)");

    input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    expect(input.value).toBe("8");
    expect(oninput).toHaveBeenLastCalledWith(8, false);
  });

  it("evaluates 1 + (1/2) to 1.5", () => {
    const oninput = vi.fn();
    const stepper = renderStepper(10, 1, 100, oninput);
    const input = stepper.querySelector("input") as HTMLInputElement;

    input.value = "1 + (1/2)";
    input.dispatchEvent(new Event("input", { bubbles: true }));
    expect(oninput).toHaveBeenLastCalledWith(1.5, true);

    input.dispatchEvent(new Event("blur"));
    expect(input.value).toBe("1.5");
    expect(oninput).toHaveBeenLastCalledWith(1.5, false);
  });

  it("reverts to last valid value on blur when input is invalid", () => {
    const oninput = vi.fn();
    const stepper = renderStepper(10, 1, 100, oninput);
    const input = stepper.querySelector("input") as HTMLInputElement;

    input.value = "(10-";
    input.dispatchEvent(new Event("input", { bubbles: true }));
    input.dispatchEvent(new Event("blur"));

    expect(input.value).toBe("10");
    expect(oninput).toHaveBeenLastCalledWith(10, false);
  });

  it("steps from evaluated expression when clicking +/- buttons", () => {
    const oninput = vi.fn();
    const stepper = renderStepper(10, 1, 100, oninput, 0.5);
    document.body.appendChild(stepper);
    const input = stepper.querySelector("input") as HTMLInputElement;
    const buttons = stepper.querySelectorAll("button");
    const addBtn = buttons[1];

    input.value = "1 + (1/2)";
    addBtn.dispatchEvent(new PointerEvent("pointerdown", { button: 0, pointerId: 1, bubbles: true }));
    document.dispatchEvent(new PointerEvent("pointerup", { pointerId: 1 }));

    expect(input.value).toBe("2");
    expect(oninput).toHaveBeenLastCalledWith(2, false);
    stepper.remove();
  });

  it("applies formatValue for display when provided", () => {
    const oninput = vi.fn();
    const formatValue = (v: number) => `${Math.round(v * 100)}%`;
    const stepper = renderStepper(0.5, 0, 1, oninput, 0.1, false, formatValue);
    document.body.appendChild(stepper);
    const input = stepper.querySelector("input") as HTMLInputElement;

    expect(input.value).toBe("50%");
    const buttons = stepper.querySelectorAll("button");
    buttons[1].dispatchEvent(new PointerEvent("pointerdown", { button: 0, pointerId: 1, bubbles: true }));
    document.dispatchEvent(new PointerEvent("pointerup", { pointerId: 1 }));

    expect(input.value).toBe("60%");
    expect(oninput).toHaveBeenCalledWith(0.6, false);
    stepper.remove();
  });

  it("stops stepping on release even when something above the stepper stops the pointerup", () => {
    vi.useFakeTimers();
    const oninput = vi.fn();
    const layer = document.createElement("div");
    // Like the measurement layer over the pattern: it keeps pointer events from the workspace.
    layer.addEventListener("pointerup", (e) => e.stopPropagation());
    const stepper = renderStepper(5, 0, null, oninput, 0.25);
    layer.appendChild(stepper);
    document.body.appendChild(layer);
    const addBtn = stepper.querySelectorAll("button")[1];

    addBtn.dispatchEvent(new PointerEvent("pointerdown", { button: 0, pointerId: 7, bubbles: true }));
    addBtn.dispatchEvent(new PointerEvent("pointerup", { pointerId: 7, bubbles: true }));
    vi.advanceTimersByTime(2000);

    expect(oninput).toHaveBeenCalledTimes(1);
    expect(oninput).toHaveBeenLastCalledWith(5.25, false);
    layer.remove();
    vi.useRealTimers();
  });

  describe("with a finger", () => {
    const setUp = () => {
      vi.useFakeTimers();
      const oninput = vi.fn();
      const bar = document.createElement("div");
      const stepper = renderStepper(5, 0, null, oninput, 1);
      bar.appendChild(stepper);
      document.body.appendChild(bar);
      const addBtn = stepper.querySelectorAll("button")[1];
      const send = (type: string, x = 10) =>
        addBtn.dispatchEvent(new PointerEvent(type, { pointerType: "touch", pointerId: 3, clientX: x, clientY: 10, bubbles: true }));
      return { oninput, bar, send };
    };
    afterEach(() => {
      document.body.replaceChildren();
      vi.useRealTimers();
    });

    it("steps once when a tap is let go", () => {
      const { oninput, send } = setUp();
      send("pointerdown");
      expect(oninput).not.toHaveBeenCalled();
      send("pointerup", 13);
      vi.advanceTimersByTime(2000);
      expect(oninput).toHaveBeenCalledTimes(1);
    });

    it("doesn't step when the finger drags, or the browser takes the press to scroll", () => {
      const { oninput, send } = setUp();
      send("pointerdown");
      send("pointermove", 40);
      send("pointermove", 10);
      vi.advanceTimersByTime(2000);
      send("pointerup");
      send("pointerdown");
      send("pointercancel");
      vi.advanceTimersByTime(2000);
      expect(oninput).not.toHaveBeenCalled();
    });

    it("keeps stepping while held, without the drift of the finger reaching the toolbar", () => {
      const { oninput, bar, send } = setUp();
      const moved = vi.fn();
      bar.addEventListener("pointermove", moved);
      send("pointerdown");
      vi.advanceTimersByTime(600);
      const steps = oninput.mock.calls.length;
      expect(steps).toBeGreaterThan(2);
      send("pointermove", 40);
      expect(moved).not.toHaveBeenCalled();
      vi.advanceTimersByTime(120);
      expect(oninput.mock.calls.length).toBeGreaterThan(steps);
      send("pointerup", 40);
      const last = oninput.mock.calls.length;
      vi.advanceTimersByTime(2000);
      expect(oninput).toHaveBeenCalledTimes(last);
    });
  });

  it("switches units from a dropdown, not a tap", () => {
    const oninput = vi.fn();
    const onToggleUnit = vi.fn();
    const stepper = renderStepper(24, 1, 1000, oninput, 1, false, undefined, {
      unit: "in",
      onToggleUnit,
    });
    document.body.appendChild(stepper);

    expect(stepper.classList.contains("has-unit")).toBe(true);
    const unit = () => stepper.querySelector(".stepper-unit .dropdown-trigger") as HTMLElement;
    const pick = (value: string) => {
      unit().click();
      const items = [...document.querySelectorAll<HTMLElement>(".unit-menu .dropdown-item")];
      items.find((item) => item.textContent === value)!.click();
    };
    expect(unit().textContent).toBe("in");

    // Opening it, or picking the unit it's in, changes nothing.
    pick("in");
    expect(onToggleUnit).not.toHaveBeenCalled();

    pick("cm");
    expect(onToggleUnit).toHaveBeenCalledTimes(1);
    expect(unit().textContent).toBe("cm");

    (stepper as any).setUnit?.("in");
    expect(unit().textContent).toBe("in");

    (stepper as any).setValue?.(30);
    const input = stepper.querySelector("input") as HTMLInputElement;
    expect(input.value).toBe("30");

    stepper.remove();
  });

  it("renders static unit span when onToggleUnit is not provided", () => {
    const oninput = vi.fn();
    const stepper = renderStepper(45, null, null, oninput, 1, false, undefined, {
      unit: "°",
    });
    document.body.appendChild(stepper);

    expect(stepper.classList.contains("has-inside-unit")).toBe(true);
    expect(stepper.classList.contains("has-unit")).toBe(false);
    const unitSpan = stepper.querySelector(".stepper-unit") as HTMLElement;
    expect(unitSpan).not.toBeNull();
    expect(unitSpan.tagName.toLowerCase()).toBe("span");
    expect(unitSpan.classList.contains("stepper-unit-inside")).toBe(true);
    expect(unitSpan.textContent).toBe("°");

    // Inside unit should be placed before the add button (inside the stepper)
    const addBtn = stepper.querySelectorAll("button")[1];
    expect(unitSpan.nextElementSibling).toBe(addBtn);

    stepper.remove();
  });

  it("renders prefix element when prefix option is provided", () => {
    const oninput = vi.fn();
    const stepper = renderStepper(10, 0, 100, oninput, 1, false, undefined, {
      prefix: "W",
      unit: "in",
    });
    document.body.appendChild(stepper);

    expect(stepper.classList.contains("has-prefix")).toBe(true);
    expect(stepper.classList.contains("has-inside-unit")).toBe(true);
    const prefixEl = stepper.querySelector(".stepper-prefix");
    expect(prefixEl).not.toBeNull();
    expect(prefixEl?.textContent).toBe("W");
    expect(prefixEl?.getAttribute("aria-hidden")).toBe("true");

    // Prefix should be before the input
    const input = stepper.querySelector("input");
    expect(prefixEl?.nextElementSibling).toBe(input);

    stepper.remove();
  });

  it("adds is-vertical class when vertical is true", () => {
    const oninput = vi.fn();
    const stepper = renderStepper(10, 0, 100, oninput, 1, true, undefined, {
      unit: "in",
      onToggleUnit: vi.fn(),
    });
    expect(stepper.classList.contains("is-vertical")).toBe(true);
  });
});

describe("renderStepper: typing", () => {
  it("says whether a value is still being typed or is final", () => {
    const calls: [number, boolean][] = [];
    const stepper = renderStepper(0, 0, null, (val, typing) => calls.push([val, typing]));
    const input = stepper.querySelector("input") as HTMLInputElement;
    input.value = "4";
    input.dispatchEvent(new Event("input"));
    input.value = "45";
    input.dispatchEvent(new Event("input"));
    input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter" }));
    expect(calls[0]).toEqual([4, true]);
    expect(calls[1]).toEqual([45, true]);
    expect(calls.at(-1)).toEqual([45, false]);
  });
});

describe("renderStepper commits", () => {
  it("commits a typed value once when Enter is followed by the blur", () => {
    const onChange = vi.fn();
    const stepper = renderStepper(0, 0, null, onChange);
    document.body.append(stepper);
    const input = stepper.querySelector("input")!;
    input.focus();
    input.value = "45";
    input.dispatchEvent(new Event("input"));
    input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter" }));
    input.dispatchEvent(new Event("change"));
    input.dispatchEvent(new Event("blur"));
    const commits = onChange.mock.calls.filter(([, typing]) => !typing);
    expect(commits).toEqual([[45, false]]);
    stepper.remove();
  });
});

describe("renderStepper relative entry", () => {
  const typeAndLeave = (input: HTMLInputElement, text: string) => {
    input.value = text;
    input.dispatchEvent(new Event("input", { bubbles: true }));
    input.dispatchEvent(new Event("blur"));
  };

  it("adds a number typed with a + to the value, and takes away one typed with a −", () => {
    const oninput = vi.fn();
    const stepper = renderStepper(10, null, null, oninput, 1, false, undefined, { relativeEntry: true });
    const input = stepper.querySelector("input") as HTMLInputElement;

    typeAndLeave(input, "+11");
    expect(oninput).toHaveBeenLastCalledWith(21, false);
    expect(input.value).toBe("21");

    typeAndLeave(input, "-1");
    expect(oninput).toHaveBeenLastCalledWith(20, false);
  });

  it("adds to the value as it was, not to what the last keystroke made of it", () => {
    const oninput = vi.fn();
    const stepper = renderStepper(10, null, null, oninput, 1, false, undefined, { relativeEntry: true });
    const input = stepper.querySelector("input") as HTMLInputElement;

    for (const partial of ["+1", "+11"]) {
      input.value = partial;
      input.dispatchEvent(new Event("input", { bubbles: true }));
    }
    input.dispatchEvent(new Event("blur"));
    expect(oninput).toHaveBeenLastCalledWith(21, false);
  });

  it("takes a number with no sign as the new value", () => {
    const oninput = vi.fn();
    const stepper = renderStepper(10, null, null, oninput, 1, false, undefined, { relativeEntry: true });
    typeAndLeave(stepper.querySelector("input") as HTMLInputElement, "3");
    expect(oninput).toHaveBeenLastCalledWith(3, false);
  });
});
