import { describe, it, expect, beforeEach, vi } from "vitest";

// Each "app load" is a fresh module graph with whatever localStorage holds.
async function loadApp() {
  vi.resetModules();
  const toast = vi.fn();
  vi.doMock("@/lib/dom", async (orig) => ({ ...(await orig<typeof import("@/lib/dom")>()), showToast: toast }));
  const { state } = await import("@/state");
  const intro = await import("./label-intro");
  return { state, intro, toast };
}

async function openProject(times = 1) {
  const app = await loadApp();
  for (let i = 0; i < times; i++) app.intro.noteProjectSession();
  return app;
}

describe("new-user button labels", () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it("shows labels for the first three project sessions, then hides them with one toast", async () => {
    for (let session = 1; session <= 3; session++) {
      const { state, toast } = await openProject();
      expect(state.showButtonLabels).toBe(true);
      expect(toast).not.toHaveBeenCalled();
    }
    const fourth = await openProject();
    expect(fourth.state.showButtonLabels).toBe(false);
    expect(fourth.toast).toHaveBeenCalledTimes(1);
    expect(fourth.toast.mock.calls[0][0]).toContain("Show button labels");

    const fifth = await openProject();
    expect(fifth.state.showButtonLabels).toBe(false);
    expect(fifth.toast).not.toHaveBeenCalled();
  });

  it("counts a session once per app load, however often the view opens", async () => {
    await openProject(5);
    expect(localStorage.getItem("label-intro-sessions")).toBe("1");
  });

  it("never overrides an explicit choice", async () => {
    localStorage.setItem("show-button-labels", "false");
    const off = await openProject();
    expect(off.state.showButtonLabels).toBe(false);
    expect(localStorage.getItem("label-intro-sessions")).toBeNull();

    localStorage.setItem("show-button-labels", "true");
    for (let i = 0; i < 5; i++) await openProject();
    const on = await openProject();
    expect(on.state.showButtonLabels).toBe(true);
    expect(on.toast).not.toHaveBeenCalled();
  });

  it("turning labels off during the intro ends it for good", async () => {
    const { state } = await openProject();
    expect(state.showButtonLabels).toBe(true);
    state.showButtonLabels = false;
    expect(localStorage.getItem("label-intro-done")).toBe("true");
    const next = await openProject();
    expect(next.state.showButtonLabels).toBe(false);
    expect(next.toast).not.toHaveBeenCalled();
  });
});
