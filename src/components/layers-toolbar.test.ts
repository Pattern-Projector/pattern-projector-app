import { describe, it, expect, vi } from "vitest";
import { renderLayersToolbar } from "./layers-toolbar";
import { settings } from "@/views/project/engine";

describe("renderLayersToolbar", () => {
  it("returns hidden element when showLayers is false", () => {
    const el = renderLayersToolbar(
      { ...settings, showLayers: false, isCalibrating: false },
      {
        getLayers: () => [],
        onLayerChange: vi.fn(),
      }
    );
    expect(el.style.display).toBe("none");
  });

  it("renders layers toolbar with chips when showLayers is true and layers exist", () => {
    const onLayerChange = vi.fn();
    const layers = [
      { id: 1, name: "Size S", visible: true },
      { id: 2, name: "Size M", visible: false },
    ];

    const el = renderLayersToolbar(
      { ...settings, showLayers: true, isCalibrating: false },
      {
        getLayers: () => layers,
        onLayerChange,
      }
    );

    expect(el.classList.contains("layers-toolbar")).toBe(true);
    const chips = el.querySelectorAll(".layer-chip");
    expect(chips.length).toBe(2);
    expect(chips[0].textContent).toContain("Size S");
    expect(chips[0].classList.contains("active")).toBe(true);
    expect(chips[1].textContent).toContain("Size M");
    expect(chips[1].classList.contains("active")).toBe(false);

    // Toggle chip 1
    (chips[0] as HTMLButtonElement).click();
    expect(layers[0].visible).toBe(false);
    expect(onLayerChange).toHaveBeenCalled();
  });

  it("deduplicates layers with duplicate names and syncs visibility across instances", () => {
    const onLayerChange = vi.fn();
    const layers = [
      { id: 1, name: "Size S", visible: true },
      { id: 2, name: "Size S", visible: true },
      { id: 3, name: "Size M", visible: true },
      { id: 4, name: "Size S", visible: true },
    ];

    const el = renderLayersToolbar(
      { ...settings, showLayers: true, isCalibrating: false },
      {
        getLayers: () => layers,
        onLayerChange,
      }
    );

    const chips = el.querySelectorAll(".layer-chip");
    expect(chips.length).toBe(2);
    expect(chips[0].textContent).toContain("Size S");
    expect(chips[1].textContent).toContain("Size M");

    // Toggle "Size S" chip off
    (chips[0] as HTMLButtonElement).click();
    expect(layers[0].visible).toBe(false);
    expect(layers[1].visible).toBe(false);
    expect(layers[3].visible).toBe(false);
    expect(layers[2].visible).toBe(true);
  });
});
