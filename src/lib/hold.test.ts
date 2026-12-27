import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { bindHold } from "./hold";

describe("bindHold", () => {
  const onHold = vi.fn(), onEnd = vi.fn(), onClick = vi.fn();
  let btn: HTMLButtonElement;
  const send = (type: string, x = 0) => btn.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, clientX: x }));

  beforeEach(() => {
    vi.useFakeTimers();
    vi.clearAllMocks();
    btn = document.createElement("button");
    btn.addEventListener("click", onClick);
    document.body.replaceChildren(btn);
    bindHold(btn, { onHold, onEnd });
  });
  afterEach(() => {
    vi.runAllTimers();
    vi.useRealTimers();
  });

  it("leaves a tap as a click", () => {
    send("pointerdown");
    vi.advanceTimersByTime(200);
    send("pointerup");
    send("click");
    vi.advanceTimersByTime(1000);
    expect(onHold).not.toHaveBeenCalled();
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it("does its action once held, and not the click that ends it", () => {
    send("pointerdown");
    vi.advanceTimersByTime(600);
    expect(onHold).toHaveBeenCalledTimes(1);
    expect(onEnd).not.toHaveBeenCalled();
    send("pointerup");
    send("pointerleave");
    send("click");
    expect(onEnd).toHaveBeenCalledTimes(1);
    expect(onClick).not.toHaveBeenCalled();
    send("pointerdown");
    send("pointerup");
    send("click");
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it("isn't a hold once the finger drags away", () => {
    send("pointerdown");
    send("pointermove", 30);
    vi.advanceTimersByTime(600);
    expect(onHold).not.toHaveBeenCalled();
  });
});
