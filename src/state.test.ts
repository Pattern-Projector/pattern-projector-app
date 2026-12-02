import { describe, it, expect, vi } from "vitest";
import { AppState } from "./state";

describe("AppState", () => {
  it("should initialize with default values", () => {
    const state = new AppState();
    expect(state.view).toBe("load");
    expect(state.isLoading).toBe(false);
  });

  it("should notify listeners on view change", () => {
    const state = new AppState();
    const callback = vi.fn();
    state.onViewChange(callback);

    state.view = "import";
    expect(callback).toHaveBeenCalledWith("import");
    expect(state.view).toBe("import");
  });

  it("should trigger notify manually without changing view", () => {
    const state = new AppState();
    const callback = vi.fn();
    state.onViewChange(callback);

    state.triggerNotify();
    expect(callback).toHaveBeenCalledWith("load");
  });

  it("should not notify if view is set to the same value", () => {
    const state = new AppState();
    const callback = vi.fn();
    state.onViewChange(callback);

    state.view = "load"; // Already at load
    expect(callback).not.toHaveBeenCalled();
  });

  it("should update loading state correctly", () => {
    const state = new AppState();
    state.isLoading = true;
    expect(state.isLoading).toBe(true);
  });

  it("should clear headerToolbar and headerActions on silentSetView", () => {
    const state = new AppState();
    state.headerToolbar = document.createElement("div");
    state.headerActions = [document.createElement("button")];

    state.silentSetView("project");
    expect(state.headerToolbar).toBeNull();
    expect(state.headerActions).toBeNull();
  });

  it("should notify unit listeners without triggering full view change notify", () => {
    const state = new AppState();
    const viewCb = vi.fn();
    const unitCb = vi.fn();
    state.onViewChange(viewCb);
    state.onUnitChange(unitCb);

    state.unit = "cm";
    expect(unitCb).toHaveBeenCalledWith("cm");
    expect(viewCb).not.toHaveBeenCalled();
    expect(state.unit).toBe("cm");
  });

  it("keeps button labels on by default and persists explicit changes", () => {
    localStorage.clear();
    const fresh = new AppState();
    expect(fresh.showButtonLabels).toBe(true);

    fresh.showButtonLabels = false;
    expect(fresh.showButtonLabels).toBe(false);
    expect(localStorage.getItem("show-button-labels")).toBe("false");

    const restoredOff = new AppState();
    expect(restoredOff.showButtonLabels).toBe(false);

    restoredOff.showButtonLabels = true;
    expect(localStorage.getItem("show-button-labels")).toBe("true");
    expect(new AppState().showButtonLabels).toBe(true);
    localStorage.clear();
  });
});
