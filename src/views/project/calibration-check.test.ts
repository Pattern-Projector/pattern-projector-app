import { describe, it, expect } from "vitest";
import type { CalibrationContext } from "@/lib/calibration-context";
import { createCornerTracker, shouldCheckCalibration } from "./calibration-check";

const screen = (over: Partial<CalibrationContext> = {}): CalibrationContext => ({
  windowInnerWidth: 1920,
  windowInnerHeight: 1080,
  windowScreenTop: 0,
  windowScreenLeft: 0,
  devicePixelRatio: 1,
  clientScreenTop: null,
  clientScreenLeft: null,
  fullScreen: true,
  ...over,
});

const corners = () => [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 100 }, { x: 0, y: 100 }];

describe("shouldCheckCalibration", () => {
  it("asks when the screen changed and no corner moved", () => {
    expect(shouldCheckCalibration(screen(), screen({ fullScreen: false }), false)).toBe(true);
    expect(shouldCheckCalibration(screen(), screen({ windowInnerWidth: 1080, windowInnerHeight: 1920 }), false)).toBe(true);
    expect(shouldCheckCalibration(screen(), screen({ devicePixelRatio: 1.25 }), false)).toBe(true);
  });

  it("doesn't ask on the same screen", () => {
    expect(shouldCheckCalibration(screen(), screen(), false)).toBe(false);
  });

  it("doesn't ask once a corner has moved", () => {
    expect(shouldCheckCalibration(screen(), screen({ fullScreen: false }), true)).toBe(false);
  });

  it("doesn't ask the first time, with nothing saved", () => {
    expect(shouldCheckCalibration(null, screen(), false)).toBe(false);
    expect(shouldCheckCalibration(undefined, screen(), false)).toBe(false);
  });

  it("asks once for corners saved before the screen was kept, which may have been stretched", () => {
    expect(shouldCheckCalibration(undefined, screen(), false, true)).toBe(true);
    expect(shouldCheckCalibration(null, screen(), false, true)).toBe(true);
  });

  it("doesn't ask about older corners once one has moved", () => {
    expect(shouldCheckCalibration(undefined, screen(), true, true)).toBe(false);
  });

  it("goes by the saved screen once there is one", () => {
    expect(shouldCheckCalibration(screen(), screen(), false, true)).toBe(false);
  });
});

describe("createCornerTracker", () => {
  it("tells a moved corner from the corners calibration opened with", () => {
    const tracker = createCornerTracker();
    const points = corners();
    tracker.update(true, points);
    expect(tracker.moved(points)).toBe(false);
    points[2] = { x: 110, y: 100 };
    expect(tracker.moved(points)).toBe(true);
  });

  it("keeps the first snapshot while calibrating", () => {
    const tracker = createCornerTracker();
    const points = corners();
    tracker.update(true, points);
    points[0] = { x: 5, y: 5 };
    tracker.update(true, points);
    expect(tracker.moved(points)).toBe(true);
  });

  it("starts again after calibrating ends", () => {
    const tracker = createCornerTracker();
    tracker.update(true, corners());
    tracker.update(false, corners());
    const moved = corners();
    moved[1] = { x: 120, y: 0 };
    tracker.update(true, moved);
    expect(tracker.moved(moved)).toBe(false);
  });

  it("waits for four corners, and Reset's new corners are the new start", () => {
    const tracker = createCornerTracker();
    tracker.update(true, []);
    expect(tracker.moved(corners())).toBe(false);
    tracker.update(true, corners());
    tracker.forget();
    const reset = corners().map((p) => ({ x: p.x + 50, y: p.y }));
    tracker.update(true, reset);
    expect(tracker.moved(reset)).toBe(false);
  });
});
