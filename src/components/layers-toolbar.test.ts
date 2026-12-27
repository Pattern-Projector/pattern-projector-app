import { describe, it, expect, vi } from "vitest";
import { renderLayersToolbar } from "./layers-toolbar";
import { settings } from "@/views/project/engine";
import type { Layer } from "./layer-list";

const list = (items: Layer[], onChange = vi.fn()) => ({ getItems: () => items, onChange, onToggleAll: vi.fn() });
const shown = { ...settings, showLayers: true, isCalibrating: false };

describe("renderLayersToolbar", () => {
  it("returns hidden element when showLayers is false", () => {
    const el = renderLayersToolbar(
      { ...settings, showLayers: false, isCalibrating: false },
      { layers: list([]), pieces: list([]), refresh: vi.fn() }
    );
    expect(el.style.display).toBe("none");
  });

  it("returns hidden element when there are no layers, no pieces and one page", () => {
    const el = renderLayersToolbar(shown, { layers: list([]), pieces: list([]), refresh: vi.fn() });
    expect(el.style.display).toBe("none");
  });

  it("renders layers toolbar with chips when showLayers is true and layers exist", () => {
    const onLayerChange = vi.fn();
    const layers = [
      { id: 1, name: "Size S", visible: true },
      { id: 2, name: "Size M", visible: false },
    ];

    const el = renderLayersToolbar(shown, { layers: list(layers, onLayerChange), pieces: list([]), refresh: vi.fn() });

    expect(el.classList.contains("layers-toolbar")).toBe(true);
    // Only layers: no choice to make.
    expect(el.querySelector(".segmented-option")).toBeNull();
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
    const layers = [
      { id: 1, name: "Size S", visible: true },
      { id: 2, name: "Size S", visible: true },
      { id: 3, name: "Size M", visible: true },
      { id: 4, name: "Size S", visible: true },
    ];

    const el = renderLayersToolbar(shown, { layers: list(layers), pieces: list([]), refresh: vi.fn() });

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

  it("shows the pieces when there are no layers, and a choice when there are both", () => {
    const pieces = [{ id: "Front", name: "Front", visible: true }];
    const onlyPieces = renderLayersToolbar(shown, { layers: list([]), pieces: list(pieces), refresh: vi.fn() });
    expect(onlyPieces.querySelector(".segmented-option")).toBeNull();
    expect(onlyPieces.querySelector(".layer-chip")!.textContent).toContain("Front");

    const refresh = vi.fn();
    const layers = [{ id: "l0", name: "Size S", visible: true }];
    const both = renderLayersToolbar(shown, { layers: list(layers), pieces: list(pieces), refresh });
    expect(both.querySelector(".layer-chip")!.textContent).toContain("Size S");
    (both.querySelector(".segmented-option[data-value='pieces']") as HTMLButtonElement).click();
    expect(refresh).toHaveBeenCalled();
    const after = renderLayersToolbar(shown, { layers: list(layers), pieces: list(pieces), refresh });
    expect(after.querySelector(".layer-chip")!.textContent).toContain("Front");
  });

  describe("the menu of pieces", () => {
    const pieces = (own: string | null, current: string | null = null) => ({
      getPieces: () => [{ name: "Sleeve", own }, { name: "Skirt", own: null }],
      current: () => current,
      pick: vi.fn(),
      match: vi.fn(),
    });
    const withMenu = (onPiece: ReturnType<typeof pieces>) =>
      renderLayersToolbar(shown, { layers: { ...list([{ id: 1, name: "4", visible: true }]), onPiece }, pieces: list([]), refresh: vi.fn() });
    /** Opens the menu, which goes on the page's body. */
    const open = (toolbar: HTMLElement) => {
      document.body.replaceChildren(toolbar);
      toolbar.querySelector<HTMLElement>(".dropdown-trigger")!.click();
      return Array.from(document.querySelectorAll<HTMLElement>(".layers-piece-menu .dropdown-item"));
    };

    it("lists every piece, and what one shows for itself", () => {
      const items = open(withMenu(pieces("5")));
      expect(items.map((i) => Array.from(i.querySelectorAll("span"), (s) => s.children.length ? "" : s.textContent).filter(Boolean))).toEqual([
        ["All pieces"], ["Sleeve", "5"], ["Skirt"], ["Make every piece match"],
      ]);
    });

    it("picks a piece, or all of them", () => {
      const actions = pieces(null, "Sleeve");
      open(withMenu(actions))[2].click();
      expect(actions.pick).toHaveBeenCalledWith("Skirt");
      open(withMenu(actions))[0].click();
      expect(actions.pick).toHaveBeenLastCalledWith(null);
    });

    it("offers to match only when the piece picked differs", () => {
      expect(open(withMenu(pieces(null)))).toHaveLength(3);
      expect(open(withMenu(pieces("5", "Skirt")))).toHaveLength(3);
      const actions = pieces("5", "Sleeve");
      open(withMenu(actions)).at(-1)!.click();
      expect(actions.match).toHaveBeenCalled();
    });

    it("has a dot while a piece differs and all of them are picked", () => {
      const hasDot = (own: string | null, current: string | null) => !!withMenu(pieces(own, current)).querySelector(".layers-piece-dot");
      expect([hasDot("5", null), hasDot(null, null), hasDot("5", "Sleeve")]).toEqual([true, false, false]);
    });

    it("isn't there with no pieces on the layers", () => {
      expect(withMenu({ ...pieces(null), getPieces: () => [] }).querySelector(".layers-piece-picker")).toBeNull();
    });
  });
});
