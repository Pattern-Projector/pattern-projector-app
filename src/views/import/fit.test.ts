import { describe, it, expect, vi, afterEach } from "vitest";
import { fitToScreen, getFloatingInsets } from "./actions";

const rect = (left: number, top: number, width: number, height: number) =>
  ({ left, top, width, height, right: left + width, bottom: top + height, x: left, y: top, toJSON: () => ({}) }) as DOMRect;

function layout() {
  const view = document.createElement("div");
  view.className = "view-import";
  const strip = document.createElement("div");
  strip.className = "import-panel-strip";
  strip.getBoundingClientRect = () => rect(0, 0, 1000, 70);
  const preview = document.createElement("div");
  preview.getBoundingClientRect = () => rect(0, 0, 1000, 800);
  view.append(strip, preview);
  const rail = document.createElement("header");
  rail.className = "app-rail";
  rail.getBoundingClientRect = () => rect(0, 0, 60, 800);
  document.body.append(rail, view);
  const pageGrid = document.createElement("div");
  Object.defineProperty(pageGrid, "scrollWidth", { value: 500 });
  Object.defineProperty(pageGrid, "scrollHeight", { value: 400 });
  return { preview, pageGrid };
}

describe("fitting a pattern in the import view", () => {
  afterEach(() => (document.body.innerHTML = ""));

  it("measures how far the floating rail and toolbar cover the preview", () => {
    const { preview } = layout();
    expect(getFloatingInsets(preview)).toEqual({ left: 60, top: 70 });
  });

  it("places the pattern just below the toolbar and right of the rail, fitting the space left", () => {
    const { preview, pageGrid } = layout();
    const vs: any = { zoomScale: 1, panX: 0, panY: 0 };
    const updateTransform = vi.fn();
    fitToScreen({ preview, pageGrid, vs, updateTransform } as any);

    expect(vs.panX).toBe(60 + 16);
    expect(vs.panY).toBe(70 + 16);
    // Height is the limit: (800 - 70 - 32) / 400.
    expect(vs.zoomScale).toBeCloseTo((800 - 70 - 32) / 400);
    // The fitted pattern stays inside the free area.
    expect(vs.panX + 500 * vs.zoomScale).toBeLessThanOrEqual(1000);
    expect(vs.panY + 400 * vs.zoomScale).toBeLessThanOrEqual(800);
    expect(updateTransform).toHaveBeenCalled();
  });
});
