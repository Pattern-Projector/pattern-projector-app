import { describe, it, expect, vi } from "vitest";
import { state } from "@/state";
import * as Engine from "@/views/project/engine";
import { openPatternMode, closePattern, setBeforeLeavingEdit } from "@/lib/navigation";
import { getSessionCalibration, setSessionCalibration } from "@/lib/calibration-session";

describe("navigation", () => {
  it("switches Edit and Project in place, so Back and Close go to the library", async () => {
    state.currentFileName = "dress.svg";
    state.silentSetView("load");
    history.replaceState({ view: "load" }, "", "");
    const before = history.length;

    await openPatternMode("edit");
    expect(state.view).toBe("edit");
    expect(history.length).toBe(before + 1);
    expect(history.state).toMatchObject({ view: "edit", fromLoad: true });

    // Leaving Edit saves first.
    const save = vi.fn().mockResolvedValue(true);
    setBeforeLeavingEdit(save);
    Engine.settings.isCalibrating = false;
    await openPatternMode("project", { replace: true });
    expect(save).toHaveBeenCalled();
    expect(state.view).toBe("project");
    expect(Engine.settings.isCalibrating).toBe(true);
    expect(history.length).toBe(before + 1);
    expect(history.state).toMatchObject({ view: "project", fromLoad: true });
    setBeforeLeavingEdit(null);

    const back = vi.spyOn(history, "back").mockImplementation(() => {});
    closePattern();
    expect(back).toHaveBeenCalled();
    back.mockRestore();
  });

  const calibrated = { width: 1280, height: 720, fullScreen: false } as any;

  it("switching from Edit goes straight to projecting once the pattern's been calibrated, with no questions", async () => {
    state.currentFileName = "dress.svg";
    state.silentSetView("edit");
    setSessionCalibration(calibrated);
    Engine.settings.isCalibrating = true;
    await openPatternMode("project", { replace: true });
    expect(state.view).toBe("project");
    expect(Engine.settings.isCalibrating).toBe(false);
    expect(document.querySelector(".extend-prompt")).toBeNull();
    setSessionCalibration(null);
  });

  it("checks the calibration again each time a pattern is opened from the library", async () => {
    state.silentSetView("project");
    setSessionCalibration(calibrated);
    state.silentSetView("load");
    // A save that finished after the pattern was closed doesn't count either.
    setSessionCalibration(calibrated);
    Engine.settings.isCalibrating = false;
    await openPatternMode("project");
    expect(Engine.settings.isCalibrating).toBe(true);
    expect(getSessionCalibration()).toBeNull();
  });

  it("checks it again for a pattern opened in Edit, and when Forward reopens one", async () => {
    state.silentSetView("project");
    setSessionCalibration(calibrated);
    state.silentSetView("load");
    await openPatternMode("edit");
    await openPatternMode("project", { replace: true });
    expect(Engine.settings.isCalibrating).toBe(true);

    setSessionCalibration(calibrated);
    state.silentSetView("load");
    state.silentSetView("project");
    expect(getSessionCalibration()).toBeNull();
  });

  it("stays in Edit when saving fails", async () => {
    state.currentFileName = "dress.svg";
    state.silentSetView("edit");
    setBeforeLeavingEdit(vi.fn().mockResolvedValue(false));
    await openPatternMode("project", { replace: true });
    expect(state.view).toBe("edit");
    setBeforeLeavingEdit(null);
  });

  it("closes to the library in place when the pattern wasn't opened from it", () => {
    state.silentSetView("project");
    history.replaceState({ view: "project" }, "", "");
    closePattern();
    expect(state.view).toBe("load");
    expect(history.state?.view).toBe("load");
  });

  it("falls back to replacing view with load if history.back() does not leave the open view", () => {
    vi.useFakeTimers();
    state.silentSetView("project");
    history.replaceState({ view: "project", fromLoad: true }, "", "");
    const back = vi.spyOn(history, "back").mockImplementation(() => {});
    closePattern();
    vi.advanceTimersByTime(150);
    expect(state.view).toBe("load");
    expect(history.state?.view).toBe("load");
    back.mockRestore();
    vi.useRealTimers();
  });
  it("doesn't pull a pattern opened right after going back to the library", () => {
    vi.useFakeTimers();
    state.silentSetView("project");
    history.replaceState({ view: "project", fromLoad: true }, "", "");
    const back = vi.spyOn(history, "back").mockImplementation(() => {
      state.silentSetView("load");
      window.dispatchEvent(new PopStateEvent("popstate", { state: { view: "load" } }));
    });
    closePattern();
    state.view = "edit";
    vi.advanceTimersByTime(150);
    expect(state.view).toBe("edit");
    back.mockRestore();
    vi.useRealTimers();
  });
  it("still goes to the library when Back lands on an entry left from before a reload", () => {
    state.silentSetView("project");
    history.replaceState({ view: "project", fromLoad: true }, "", "");
    const back = vi.spyOn(history, "back").mockImplementation(() => {
      state.silentSetView("project");
      window.dispatchEvent(new PopStateEvent("popstate", { state: { view: "project", fromLoad: true } }));
    });
    closePattern();
    expect(state.view).toBe("load");
    expect(history.state?.view).toBe("load");
    back.mockRestore();
  });
  it("asks a leaving view once, however the pattern was opened", () => {
    state.silentSetView("project");
    history.replaceState({ view: "project", fromLoad: true }, "", "");
    const ask = vi.fn();
    state.onNavigateRequest = ask;
    closePattern();
    // One question, and the view stays until it's answered.
    expect(ask).toHaveBeenCalledTimes(1);
    expect(state.view).toBe("project");
    const proceed = ask.mock.calls[0][1] as () => void;
    const back = vi.spyOn(history, "back").mockImplementation(() => {});
    proceed();
    expect(state.onNavigateRequest).toBeNull();
    expect(ask).toHaveBeenCalledTimes(1);
    back.mockRestore();
  });
});
