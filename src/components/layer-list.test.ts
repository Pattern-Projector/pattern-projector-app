import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createLayerList, type Layer } from "./layer-list";

const TIP = "hold a size";

describe("the tip that a size can be held", () => {
  const touchScreen = (touch: boolean) => vi.stubGlobal("matchMedia", (query: string) => ({ matches: touch && query.includes("coarse") }));
  const sizes = (): Layer[] => [{ id: 1, name: "8", visible: true }, { id: 2, name: "Notches", visible: true }];
  const chips = (show = vi.fn()) => {
    const layers = sizes();
    const { container } = createLayerList(() => layers, vi.fn(), vi.fn(), { showOnly: { can: (l) => l.name === "8", show, done: vi.fn() } });
    return (name: string) => Array.from(container.querySelectorAll<HTMLElement>(".layer-chip")).find((c) => c.textContent === name)!;
  };

  beforeEach(() => {
    localStorage.clear();
    document.body.innerHTML = "";
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("shows once, when a size is tapped on a touch screen", () => {
    touchScreen(true);
    const chip = chips();
    chip("Notches").click();
    expect(document.body.textContent).not.toContain(TIP);
    chip("8").click();
    expect(document.body.textContent).toContain(TIP);
    document.body.innerHTML = "";
    chip("8").click();
    expect(document.body.textContent).not.toContain(TIP);
  });

  it("doesn't show with a mouse, where the tooltip says so, or once a size has been held", () => {
    touchScreen(false);
    chips()("8").click();
    expect(document.body.textContent).not.toContain(TIP);

    touchScreen(true);
    vi.useFakeTimers();
    const show = vi.fn();
    const chip = chips(show);
    chip("8").dispatchEvent(new MouseEvent("pointerdown", { button: 0 }));
    vi.advanceTimersByTime(600);
    expect(show).toHaveBeenCalled();
    chip("8").dispatchEvent(new MouseEvent("pointerup"));
    vi.advanceTimersByTime(600);
    chip("8").click();
    expect(document.body.textContent).not.toContain(TIP);
  });
});
