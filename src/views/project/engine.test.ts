import { describe, it, expect } from "vitest";
import { mmul, transformPoint, getPerspectiveTransform, Point, Matrix3x3, getMatToPatternMatrix, getPatternToMatMatrix, settings } from "./engine";

describe("project-engine matrix math", () => {
  it("multiplies 3x3 matrices correctly", () => {
    const a: Matrix3x3 = [
      1, 2, 3,
      4, 5, 6,
      7, 8, 9
    ];
    const b: Matrix3x3 = [
      9, 8, 7,
      6, 5, 4,
      3, 2, 1
    ];
    
    const result = mmul(a, b);
    
    // row 1: 1*9 + 2*6 + 3*3 = 9 + 12 + 9 = 30
    // row 2: 4*9 + 5*6 + 6*3 = 36 + 30 + 18 = 84
    // row 3: 7*9 + 8*6 + 9*3 = 63 + 48 + 27 = 138
    expect(result).toEqual([
      30, 24, 18,
      84, 69, 54,
      138, 114, 90
    ]);
  });

  it("transforms a point correctly with translation", () => {
    // Translation matrix tx=10, ty=20
    const m: Matrix3x3 = [
      1, 0, 10,
      0, 1, 20,
      0, 0, 1
    ];
    const p: Point = { x: 5, y: 5 };
    const result = transformPoint(p, m);
    expect(result).toEqual({ x: 15, y: 25 });
  });

  it("transforms a point correctly with scale", () => {
    // Scale matrix sx=2, sy=3
    const m: Matrix3x3 = [
      2, 0, 0,
      0, 3, 0,
      0, 0, 1
    ];
    const p: Point = { x: 5, y: 5 };
    const result = transformPoint(p, m);
    expect(result).toEqual({ x: 10, y: 15 });
  });

  it("calculates a perspective transform matrix between 4 points", () => {
    const src: Point[] = [
      { x: 0, y: 0 },
      { x: 100, y: 0 },
      { x: 0, y: 100 },
      { x: 100, y: 100 }
    ];
    // Scale by 2 and translate by 10
    const dst: Point[] = [
      { x: 10, y: 10 },
      { x: 210, y: 10 },
      { x: 10, y: 210 },
      { x: 210, y: 210 }
    ];
    
    const transform = getPerspectiveTransform(src, dst);
    
    // Apply transform to original points to verify
    for (let i = 0; i < 4; i++) {
      const p = transformPoint(src[i], transform);
      expect(p.x).toBeCloseTo(dst[i].x, 3);
      expect(p.y).toBeCloseTo(dst[i].y, 3);
    }
  });

  it("does not leak drafting rectangles, lines, or texts into global PROJECT_SETTINGS and clears them on resetPatternState", async () => {
    const { settings, saveSettings, resetPatternState } = await import("./engine");
    const { STORAGE_KEYS } = await import("@/lib/storage-keys");

    settings.rectangles = [{ x: 10, y: 10, w: 50, h: 50, unit: "in" }];
    settings.draftingLines = [{ nodes: [{ x: 0, y: 0 }, { x: 100, y: 100 }], unit: "in" }];
    settings.draftingTexts = [{ id: "t1", x: 5, y: 5, text: "Test", fontSize: 12, unit: "in" }];

    await saveSettings();

    const stored = JSON.parse(localStorage.getItem(STORAGE_KEYS.PROJECT_SETTINGS) || "{}");
    expect(stored.rectangles).toBeUndefined();
    expect(stored.draftingLines).toBeUndefined();
    expect(stored.draftingTexts).toBeUndefined();

    resetPatternState();
    expect(settings.rectangles).toEqual([]);
    expect(settings.draftingLines).toEqual([]);
    expect(settings.draftingTexts).toEqual([]);
  });
});

describe("showing a page", () => {
  it("centres the view on the page shown: with no pan its middle is in the middle of the mat, however it's turned", () => {
    for (const [rotation, flipH, flipV, unit] of [[0, false, false, "in"], [90, false, false, "cm"], [33, true, false, "in"], [180, false, true, "cm"]] as const) {
      const s = { ...settings, width: 24, height: 18, unit, rotation, flipH, flipV, zoom: 1, panX: 0, panY: 0, patternScale: 100, pageRect: { x: 2000, y: 0, w: 800, h: 600 } };
      const at = transformPoint({ x: s.width / 2, y: s.height / 2 }, getMatToPatternMatrix(s, 3000, 1200));
      expect(at.x).toBeCloseTo(2400, 6);
      expect(at.y).toBeCloseTo(300, 6);
      // And back again.
      const back = transformPoint(at, getPatternToMatMatrix(s, 3000, 1200));
      expect(back.x).toBeCloseTo(12, 6);
      expect(back.y).toBeCloseTo(9, 6);
    }
    // No page: the middle of the whole pattern, as always.
    const s = { ...settings, width: 24, height: 18, unit: "in" as const, rotation: 0, flipH: false, flipV: false, zoom: 1, panX: 0, panY: 0, patternScale: 100, pageRect: null };
    const at = transformPoint({ x: 12, y: 9 }, getMatToPatternMatrix(s, 3000, 1200));
    expect(at.x).toBeCloseTo(1500, 6);
    expect(at.y).toBeCloseTo(600, 6);
  });
});

describe("drafted lines (the pen)", () => {
  const line = (pts: number[][], closed = false): import("./engine").DraftingLine => ({
    nodes: pts.map(([x, y]) => ({ x, y })),
    ...(closed ? { closed } : {}),
    unit: "in",
  });

  it("measures straight segments, curves, and the way round a closed shape", async () => {
    const { draftingLineLength } = await import("./engine");
    expect(draftingLineLength(line([[0, 0], [30, 40]]))).toBeCloseTo(50, 6);
    // A closed 30×40 right triangle: 30 + 50 + 40.
    expect(draftingLineLength(line([[0, 0], [30, 0], [0, 40]], true))).toBeCloseTo(120, 6);
    // Handles along the chord are still straight.
    const along = line([[0, 0], [90, 0]]);
    along.nodes[0].out = { x: 30, y: 0 };
    along.nodes[1].in = { x: 60, y: 0 };
    expect(draftingLineLength(along)).toBeCloseTo(90, 4);
  });

  it("moves a node's handles with it", async () => {
    const { pullDraftingHandles, moveDraftingNode } = await import("./engine");
    const l = line([[0, 0], [100, 0], [200, 0]]);
    pullDraftingHandles(l, 1, { x: 130, y: 40 });
    expect(l.nodes[1]).toMatchObject({ out: { x: 130, y: 40 }, in: { x: 70, y: -40 }, smooth: true });
    moveDraftingNode(l, 1, { x: 110, y: 5 });
    expect(l.nodes[1].out).toEqual({ x: 140, y: 45 });
  });

  it("switches a node between a corner and a smooth curve", async () => {
    const { toggleDraftingNodeSmooth } = await import("./engine");
    const l = line([[0, 0], [90, 90], [180, 0]]);
    toggleDraftingNodeSmooth(l, 1);
    // Handles run parallel to the line between its neighbours, a third of the way to each.
    expect(l.nodes[1].in!.y).toBeCloseTo(90, 9);
    expect(l.nodes[1].out!.x).toBeCloseTo(90 + Math.hypot(90, 90) / 3, 9);
    expect(l.nodes[1].smooth).toBe(true);
    toggleDraftingNodeSmooth(l, 1);
    expect(l.nodes[1]).toEqual({ x: 90, y: 90 });
  });

  it("bends a segment through waymarks, keeps them with its ends, and takes them away", async () => {
    const { addDraftingWaymark, moveDraftingWaymark, removeDraftingWaymark, draftingWaymarks, nearestOnDraftingLine, moveDraftingNode, draftingSegment, straightenDraftingSegment, normalizeDraftingLines } = await import("./engine");
    const l = line([[0, 0], [90, 0], [90, 90]]);
    expect(addDraftingWaymark(l, 0, { x: 45, y: 30 })).toBe(0);
    // The segment goes through it; the other segment's straight and has none.
    expect(nearestOnDraftingLine(l, { x: 45, y: 30 })!.distance).toBeLessThan(0.5);
    expect(draftingSegment(l, 1).straight).toBe(true);
    expect(draftingWaymarks(l, 1)).toEqual([]);

    // A second one, grabbed nearer the start, goes first.
    expect(addDraftingWaymark(l, 0, { x: 20, y: 20 }, { x: 20, y: 15 })).toBe(0);
    expect(draftingWaymarks(l, 0).map((p) => Math.round(p.x))).toEqual([20, 45]);

    moveDraftingWaymark(l, 0, 1, { x: 60, y: 25 });
    expect(nearestOnDraftingLine(l, { x: 60, y: 25 })!.distance).toBeLessThan(1);

    // Moving the end node takes the waymarks with it, and the segment still goes through them.
    moveDraftingNode(l, 1, { x: 180, y: 0 });
    const [w0, w1] = draftingWaymarks(l, 0);
    expect(w1.x).toBeCloseTo(120, 6);
    expect(nearestOnDraftingLine(l, w0)!.distance).toBeLessThan(1);

    // Kept when saved and loaded.
    expect(normalizeDraftingLines(JSON.parse(JSON.stringify([l])))[0].waymarks).toEqual(l.waymarks);

    removeDraftingWaymark(l, 0, 0);
    expect(draftingWaymarks(l, 0)).toHaveLength(1);
    straightenDraftingSegment(l, 0);
    expect(draftingSegment(l, 0).straight).toBe(true);
    expect(l.waymarks).toBeUndefined();
  });

  it("sets the length by scaling about the first node, keeping the shape", async () => {
    const { draftingLineLength, setDraftingLineLength, pullDraftingHandles } = await import("./engine");
    const l = line([[10, 20], [110, 20]]);
    pullDraftingHandles(l, 1, { x: 140, y: 50 });
    setDraftingLineLength(l, 300);
    expect(draftingLineLength(l)).toBeCloseTo(300, 4);
    expect(l.nodes[0]).toEqual({ x: 10, y: 20 });
  });

  it("reads lines saved by the old line tool and the earlier pen as the same curves", async () => {
    const { normalizeDraftingLines, draftingLinePathD, draftingLineLength } = await import("./engine");
    const [old, curved, earlierPen, bad] = normalizeDraftingLines([
      { x1: 0, y1: 0, x2: 100, y2: 0, unit: "cm", lineWeight: 3 },
      { x1: 0, y1: 0, x2: 100, y2: 0, cx: 50, cy: 50, unit: "in" },
      { points: [{ x: 0, y: 0 }, { x: 30, y: 0 }, { x: 0, y: 40 }], bends: [null, null, null], closed: true, unit: "in" },
      { x1: "nope" },
    ]);
    expect(old).toEqual({ nodes: [{ x: 0, y: 0 }, { x: 100, y: 0 }], unit: "cm", lineWeight: 3 });
    // The quadratic through (50,50) from (0,0) to (100,0) is ≈ 114.779 long.
    expect(draftingLineLength(curved)).toBeCloseTo(114.779, 2);
    expect(earlierPen.closed).toBe(true);
    expect(draftingLinePathD(earlierPen)).toBe("M 0 0 L 30 0 L 0 40 L 0 0 Z");
    expect(bad).toBeUndefined();
  });
});

describe("drafted text box", () => {
  it("turns and resizes around the middle of its box", async () => {
    const { draftingTextCenter, transformDraftingTextAboutCenter, draftingTextBox } = await import("./engine");
    const t: import("./engine").DraftingText = { id: "a", x: 100, y: 200, text: "Front\nCut 2", fontSize: 40, unit: "in" };
    const c0 = draftingTextCenter(t);
    transformDraftingTextAboutCenter(t, { rotation: 90 });
    expect(draftingTextCenter(t).x).toBeCloseTo(c0.x, 6);
    expect(draftingTextCenter(t).y).toBeCloseTo(c0.y, 6);
    transformDraftingTextAboutCenter(t, { fontSize: 80 });
    expect(draftingTextCenter(t).x).toBeCloseTo(c0.x, 6);
    expect(draftingTextCenter(t).y).toBeCloseTo(c0.y, 6);
    expect(t.rotation).toBe(90);
    // Two lines: the box reaches one line height below the first.
    const b = draftingTextBox(t);
    expect(b.lines).toEqual(["Front", "Cut 2"]);
    expect(b.y1 - b.y0).toBeCloseTo(2 * 1.2 * 80 + 2 * 0.15 * 80, 6);
    transformDraftingTextAboutCenter(t, { rotation: -30 });
    expect(t.rotation).toBe(330);
  });
});

describe("loadPatternSettings & view state separation", () => {
  it("keeps edit camera separate from project mat pan/zoom and resets legacy edit zoom/pan", async () => {
    const { state } = await import("@/state");
    const { generateProjectId, saveProject, updateProjectView } = await import("@/lib/storage");
    const EditEngine = await import("@/views/edit/engine");
    const ProjectEngine = await import("./engine");

    const id = generateProjectId();
    const svg = "<svg viewBox='0 0 100 100'></svg>";
    const buf = new TextEncoder().encode(svg).buffer;
    await saveProject(
      { id, name: "sep-test.svg", lastOpenedAt: Date.now(), revision: 1, bytes: buf.byteLength, thumbnail: "" },
      buf,
    );

    state.currentProjectId = id;
    state.currentFileName = "sep-test.svg";
    state.currentSvg = svg;

    // 1. Edit view saves canvas fit zoom/pan -> Project view stays at zoom=1, pan=(0,0).
    EditEngine.settings.zoom = 0.08;
    EditEngine.settings.panX = -1500;
    EditEngine.settings.panY = -1200;
    await EditEngine.saveSettings();

    await ProjectEngine.loadPatternSettings("sep-test.svg");
    expect(ProjectEngine.settings.zoom).toBe(1);
    expect(ProjectEngine.settings.panX).toBe(0);
    expect(ProjectEngine.settings.panY).toBe(0);

    // 2. Project view saves mat pan/rotation -> Edit view retains its own zoom/pan.
    ProjectEngine.settings.panX = 4;
    ProjectEngine.settings.panY = -3;
    ProjectEngine.settings.rotation = 90;
    await ProjectEngine.saveSettings();

    await EditEngine.loadSettings("sep-test.svg");
    expect(EditEngine.settings.zoom).toBe(0.08);
    expect(EditEngine.settings.panX).toBe(-1500);
    expect(EditEngine.settings.panY).toBe(-1200);

    await ProjectEngine.loadPatternSettings("sep-test.svg");
    expect(ProjectEngine.settings.zoom).toBe(1);
    expect(ProjectEngine.settings.panX).toBe(4);
    expect(ProjectEngine.settings.panY).toBe(-3);
    expect(ProjectEngine.settings.rotation).toBe(90);

    // 3. Existing records with legacy Edit zoom/pan in view.{zoom, panX, panY} reset to 1:1 centered.
    await updateProjectView(id, { zoom: 0.12, panX: -800, panY: -600 });
    await ProjectEngine.loadPatternSettings("sep-test.svg");
    expect(ProjectEngine.settings.zoom).toBe(1);
    expect(ProjectEngine.settings.panX).toBe(0);
    expect(ProjectEngine.settings.panY).toBe(0);

    ProjectEngine.resetPatternState();
    state.currentProjectId = null;
    state.currentFileName = "";
    state.currentSvg = null;
  });

  it("recalibrate returns from projection mode to calibration view even when session calibration is set", async () => {
    const { state } = await import("@/state");
    const { setSessionCalibration } = await import("@/lib/calibration-session");
    const { getCalibrationContext } = await import("@/lib/calibration-context");
    const { renderProjectView } = await import("./index");
    const ProjectEngine = await import("./engine");

    const rail = document.createElement("aside");
    rail.className = "app-rail";
    const railTools = document.createElement("div");
    railTools.className = "rail-tools";
    const railActions = document.createElement("div");
    railActions.className = "rail-actions";
    rail.append(railTools, railActions);
    document.body.appendChild(rail);

    setSessionCalibration(getCalibrationContext(false));
    state.currentFileName = "pattern.svg";
    state.currentSvg = "<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 100 100'></svg>";

    const view = renderProjectView();
    document.body.appendChild(view.element);

    try {
      await new Promise((r) => setTimeout(r, 20));
      if (state.headerToolbar) railTools.replaceChildren(state.headerToolbar);

      expect(ProjectEngine.settings.isCalibrating).toBe(false);
      const patternLayer = view.element.querySelector(".pattern-layer") as HTMLElement;
      expect(patternLayer.style.display).toBe("block");

      const recalibrateBtn = railTools.querySelector(".btn-recalibrate") as HTMLButtonElement;
      expect(recalibrateBtn).toBeTruthy();
      recalibrateBtn.click();

      expect(ProjectEngine.settings.isCalibrating).toBe(true);
      // Calibrating takes over the rail: Done is there, and the tools (and Recalibrate) aren't.
      expect(railTools.querySelector(".btn-save-project-calibrate")).toBeTruthy();
      expect(railTools.querySelector(".btn-recalibrate")).toBeNull();
      expect(patternLayer.style.display).toBe("none");
    } finally {
      view.destroy();
      view.element.remove();
      rail.remove();
      setSessionCalibration(null);
      ProjectEngine.resetPatternState();
      state.currentFileName = "";
      state.currentSvg = null;
    }
  });
});
