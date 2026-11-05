import { describe, it, expect, vi } from "vitest";
import { setupGestures } from "./gestures";

const pe = (type: string, init: Record<string, unknown>) => {
  const e = new (globalThis.PointerEvent ?? MouseEvent)(type, { bubbles: true, ...init } as any);
  for (const [k, v] of Object.entries(init)) if (!(k in e) || (e as any)[k] !== v) Object.defineProperty(e, k, { value: v });
  return e;
};

function setup() {
  const el = document.createElement("div");
  document.body.appendChild(el);
  el.setPointerCapture = vi.fn();
  el.releasePointerCapture = vi.fn();
  el.hasPointerCapture = vi.fn(() => true);
  const onPan = vi.fn();
  const onPointerUp = vi.fn();
  setupGestures({ element: el, onPan, onPointerUp });
  el.dispatchEvent(pe("pointerdown", { pointerId: 1, pointerType: "mouse", button: 0, buttons: 1, clientX: 10, clientY: 10 }));
  return { el, onPan, onPointerUp };
}

describe("setupGestures drag ending", () => {
  it("pans while the button is held", () => {
    const { el, onPan } = setup();
    el.dispatchEvent(pe("pointermove", { pointerId: 1, pointerType: "mouse", buttons: 1, clientX: 15, clientY: 12 }));
    expect(onPan).toHaveBeenCalledWith(5, 2);
  });

  it("stops when the button was let go somewhere it wasn't seen (e.g. over a menu)", () => {
    const { el, onPan, onPointerUp } = setup();
    el.dispatchEvent(pe("pointermove", { pointerId: 1, pointerType: "mouse", buttons: 0, clientX: 15, clientY: 12 }));
    expect(onPointerUp).toHaveBeenCalledWith(expect.anything(), Infinity);
    el.dispatchEvent(pe("pointermove", { pointerId: 1, pointerType: "mouse", buttons: 1, clientX: 30, clientY: 30 }));
    expect(onPan).not.toHaveBeenCalled();
  });

  it("stops when the pointer capture is lost", () => {
    const { el, onPan, onPointerUp } = setup();
    el.dispatchEvent(pe("lostpointercapture", { pointerId: 1, pointerType: "mouse" }));
    expect(onPointerUp).toHaveBeenCalledTimes(1);
    el.dispatchEvent(pe("pointermove", { pointerId: 1, pointerType: "mouse", buttons: 1, clientX: 30, clientY: 30 }));
    expect(onPan).not.toHaveBeenCalled();
  });
});
