import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import paper from "paper";
import * as Engine from "../engine";
import { historyLimits, patternText } from "./history";
import { assemble, snapshotPattern } from "./pattern-snapshot";
import { makeEdit, makePattern, random } from "./pattern-edits.testing";

/** The pattern written out whole as snapshots leave it: no background, no helpers. */
const whole = () => Engine.exportPatternJSON();

describe("the pattern kept in parts", () => {
  let scope: paper.PaperScope;
  beforeEach(() => {
    Object.assign(Engine.settings, JSON.parse(JSON.stringify(Engine.defaultSettings)));
    scope = new paper.PaperScope();
    scope.setup(new paper.Size(800, 600));
    Engine.setPaperScope(scope);
    scope.project.clear();
  });

  it("is exactly what paper.js writes for the whole pattern, whatever's changed", () => {
    for (const seed of [1, 2, 3]) {
      scope.project.clear();
      makePattern(scope);
      const rnd = random(seed);
      for (let n = 0; n < 300; n++) {
        makeEdit(scope, rnd, n);
        if (rnd() < 0.5) {
          const snap = snapshotPattern(scope.project)!;
          expect(assemble(snap)).toBe(whole());
        }
      }
    }
  });

  it("writes out again only the parts that changed", () => {
    makePattern(scope);
    for (let i = 0; i < 40; i++) new scope.Path.Rectangle({ point: [i * 10, 300], size: [5, 5], strokeColor: "#000000", parent: scope.project.layers[2] });
    snapshotPattern(scope.project);
    const Base = (paper as unknown as { Base: { serialize: (...args: unknown[]) => unknown } }).Base;
    const serialize = vi.spyOn(Base, "serialize");
    // Written out whole, each part and layer once. A call with two arguments writes something out.
    const writes = () => serialize.mock.calls.filter((c) => c.length === 2).length;

    snapshotPattern(scope.project);
    expect(writes()).toBe(0);

    const back = scope.project.layers[2];
    (back.children[5] as paper.Path).segments[0].point = new scope.Point(1, 1);
    snapshotPattern(scope.project);
    // The part, and the layer it's in (whose children changed).
    expect(writes()).toBe(2);

    serialize.mockClear();
    back.children[7].data.note = "in place";
    snapshotPattern(scope.project);
    expect(writes()).toBe(1);
    serialize.mockRestore();
  });

  it("is written out whole when paper.js would write out a dictionary (gradients)", () => {
    makePattern(scope);
    const path = scope.project.layers[1].children[0].children[0] as paper.Path;
    path.fillColor = new scope.Color({ gradient: { stops: ["#ff0000", "#0000ff"] }, origin: [0, 0], destination: [10, 0] });
    expect(snapshotPattern(scope.project)).toBeNull();
    // And still kept right, by snapshotProject.
    Engine.snapshotProject();
    expect(Engine.settings.paperJSON).toBe(whole());
  });
});

describe("Undo with the pattern kept in parts", () => {
  let scope: paper.PaperScope;
  const saved = { ...historyLimits };
  beforeEach(() => {
    Object.assign(Engine.settings, JSON.parse(JSON.stringify(Engine.defaultSettings)));
    scope = new paper.PaperScope();
    scope.setup(new paper.Size(800, 600));
    Engine.setPaperScope(scope);
    scope.project.clear();
  });
  afterEach(() => Object.assign(historyLimits, saved));

  it("goes back and forth to exactly each step, whatever was changed", () => {
    // Steps are checked as they're put back in parts (history.ts, in tests): against reading the
    // step in whole. Here they're also checked against the pattern as it was recorded.
    Object.assign(historyLimits, { maxSteps: 400 });
    let keptItems = 0;
    for (const seed of [11, 12, 13]) {
      scope.project.clear();
      makePattern(scope, true);
      Engine.snapshotProject();
      Engine.resetHistory("Opened");
      const recorded: string[] = [patternText(Engine.settings.paperJSON!)];
      const current = () => Engine.getHistoryList().findIndex((s) => s.isCurrent);
      const rnd = random(seed);
      for (let n = 0; n < 200; n++) {
        if (rnd() < 0.7) {
          // The layers' visibility is the view's, put back as it is now: not changed here.
          makeEdit(scope, rnd, n, { visibility: false, copies: false });
          Engine.pushHistory(`Edit ${n}`);
          // A step's added, the ones to redo dropped; or the pattern's as it was, and they're kept.
          recorded.length = Engine.getHistoryList().length;
          recorded[current()] = patternText(Engine.settings.paperJSON!);
        } else {
          const before = scope.project.getItems({});
          const r = rnd();
          if (r < 0.45) Engine.undo();
          else if (r < 0.8) Engine.redo();
          else Engine.goToHistoryIndex(Math.floor(rnd() * recorded.length));
          keptItems += before.filter((i) => i.isInserted()).length;
          expect(patternText(whole())).toBe(recorded[current()]);
        }
      }
    }
    // Going back changed only some of the pattern: much of it stayed as it was.
    expect(keptItems).toBeGreaterThan(100);
  });

  it("keeps only once what steps share, so many more steps of a big pattern fit", () => {
    Engine.resetHistory("Opened");
    const layer = new scope.Layer({ name: "Big" });
    for (let i = 0; i < 200; i++) layer.addChild(new scope.Path.Rectangle({ point: [i, i], size: [10, 10], strokeColor: "#000000" }));
    Engine.pushHistory("Big");
    const size = Engine.settings.paperJSON!.length;
    // Room for about three whole patterns.
    Object.assign(historyLimits, { chars: size * 3, minSteps: 2, maxSteps: 50 });
    for (let i = 0; i < 20; i++) {
      new scope.Path.Line({ from: [i, 0], to: [i, 10], strokeColor: "#000000", parent: layer });
      Engine.pushHistory(`Line ${i}`);
    }
    // Each step adds a line to what's shared: all 22 kept.
    expect(Engine.getHistoryList().length).toBe(22);
    expect(Engine.canUndo()).toBe(true);
  });
});
