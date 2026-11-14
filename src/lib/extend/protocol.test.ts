import { describe, it, expect } from "vitest";
import { fitFrame, toController, toProjector, samePoints, snapshotSettings, pickStoredCalibration, getProjectorLaunch, cursorOnProjector, LOCAL_KEYS, NATIVE_SESSION_ID } from "./protocol";

describe("the projector frame on the controller", () => {
  it("fits the projector window into the area, kept to its shape and centred", () => {
    // A 16:9 projector in a 1000 x 1000 area: full width, centred vertically.
    const f = fitFrame({ width: 1920, height: 1080 }, { left: 0, top: 0, width: 1000, height: 1000 });
    expect(f.scale).toBeCloseTo(1000 / 1920);
    expect(f.offsetX).toBeCloseTo(0);
    expect(f.offsetY).toBeCloseTo((1000 - 1080 * f.scale) / 2);
  });

  it("maps corners there and back exactly", () => {
    const f = fitFrame({ width: 1280, height: 800 }, { left: 76, top: 16, width: 1100, height: 700 });
    const pts = [{ x: 10, y: 20 }, { x: 1270.5, y: 3 }, { x: 1200, y: 790 }, { x: 0, y: 799.25 }];
    const back = toProjector(toController(pts, f), f);
    expect(samePoints(back, pts, 1e-9)).toBe(true);
  });

  it("keeps a nudge of one projector pixel to one pixel", () => {
    const f = fitFrame({ width: 1920, height: 1080 }, { left: 0, top: 0, width: 960, height: 540 });
    const [a] = toController([{ x: 100, y: 100 }], f);
    // The controller nudges by its scale (see setCalibrationNudgeScale)...
    const [b] = toProjector([{ x: a.x + 1 * f.scale, y: a.y }], f);
    // ...which is one pixel on the projector.
    expect(b.x).toBeCloseTo(101);
    expect(b.y).toBeCloseTo(100);
  });
});

describe("what's sent to the projector", () => {
  it("leaves out the controller's own settings and sends the projector's corners", () => {
    const settings: Record<string, unknown> = {
      panX: 3, panY: -2, zoom: 1, rotation: 90, isZoomedOut: true, isMagnifying: true,
      savedCalibrationContext: { fullScreen: true }, showMovement: true,
      points: [{ x: 1, y: 1 }],
    };
    const projectorPoints = [{ x: 100, y: 100 }, { x: 900, y: 100 }, { x: 900, y: 500 }, { x: 100, y: 500 }];
    const out = snapshotSettings(settings, projectorPoints);
    expect(out.panX).toBe(3);
    expect(out.rotation).toBe(90);
    expect(out.points).toEqual(projectorPoints);
    for (const key of LOCAL_KEYS) expect(out).not.toHaveProperty(key);
  });
});

describe("a saved extended calibration", () => {
  const stored = { points: [{ x: 1, y: 2 }, { x: 3, y: 4 }, { x: 5, y: 6 }, { x: 7, y: 8 }], width: 1920, height: 1080 };

  it("is used for a projector window of the same size", () => {
    expect(pickStoredCalibration(stored, { width: 1920, height: 1080 })).toEqual(stored.points);
  });

  it("isn't for a window of another size, or when there's none", () => {
    expect(pickStoredCalibration(stored, { width: 1280, height: 720 })).toBeNull();
    expect(pickStoredCalibration(null, { width: 1920, height: 1080 })).toBeNull();
  });
});

describe("how the projector was opened", () => {
  it("by the website: a window with its session in the address", () => {
    expect(getProjectorLaunch("?projector=abc")).toEqual({ sessionId: "abc", native: false });
  });

  it("by the iOS or Android app: ?display=extended, on the apps' shared session", () => {
    expect(getProjectorLaunch("?display=extended")).toEqual({ sessionId: NATIVE_SESSION_ID, native: true });
  });

  it("isn't a projector otherwise", () => {
    expect(getProjectorLaunch("")).toBeNull();
    expect(getProjectorLaunch("?display=main")).toBeNull();
  });
});

describe("the cursor on the projector", () => {
  const corners = [{ x: 100, y: 50 }, { x: 900, y: 50 }, { x: 900, y: 650 }, { x: 100, y: 650 }];
  const mat = { width: 24, height: 18 };

  it("while calibrating, is where it is in the projector frame", () => {
    const f = fitFrame({ width: 1920, height: 1080 }, { left: 0, top: 0, width: 960, height: 540 });
    expect(cursorOnProjector({ x: 480, y: 270 }, f, null, corners, mat)).toEqual({ x: 960, y: 540 });
  });

  it("while projecting, is the same place on the mat", () => {
    // The flat mat on the controller at 10px to the inch from (20, 30); the middle of the mat.
    const flat = { unitScale: 10, offsetX: 20, offsetY: 30 };
    const at = cursorOnProjector({ x: 20 + 12 * 10, y: 30 + 9 * 10 }, null, flat, corners, mat)!;
    expect(at.x).toBeCloseTo(500);
    expect(at.y).toBeCloseTo(350);
  });

  it("isn't anywhere without a view to place it in", () => {
    expect(cursorOnProjector({ x: 1, y: 1 }, null, null, corners, mat)).toBeNull();
  });
});
