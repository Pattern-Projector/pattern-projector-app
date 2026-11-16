import { describe, it, expect, vi } from "vitest";
import { state } from "@/state";
import * as Engine from "@/views/project/engine";
import { openPatternMode, closePattern, setBeforeLeavingEdit } from "@/lib/navigation";
import { setSessionCalibration } from "@/lib/calibration-session";

describe("navigation", () => {
  it("switches Edit and Project in place, so Back and Close go to the library", async () => {
    localStorage.setItem("extend-prompt-off", "true");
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
    localStorage.removeItem("extend-prompt-off");
  });

  it("calibrates once a session: after that, Project goes straight to projecting, with no questions", async () => {
    localStorage.removeItem("extend-prompt-off");
    setSessionCalibration({ width: 1280, height: 720, fullScreen: false } as any);
    state.currentFileName = "dress.svg";
    state.silentSetView("edit");
    Engine.settings.isCalibrating = true;
    await openPatternMode("project", { replace: true });
    expect(state.view).toBe("project");
    expect(Engine.settings.isCalibrating).toBe(false);
    expect(document.querySelector(".extend-prompt")).toBeNull();
    setSessionCalibration(null);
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
});
