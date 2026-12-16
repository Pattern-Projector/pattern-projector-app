import { describe, it, expect, beforeEach, afterEach } from "vitest";
import paper from "paper";
import * as Engine from "../engine";
import { historyLimits } from "./history";

const saved = { ...historyLimits };

describe("history limits", () => {
  let scope: paper.PaperScope;
  beforeEach(() => {
    scope = new paper.PaperScope();
    scope.setup(new paper.Size(800, 600));
    Engine.setPaperScope(scope);
  });
  afterEach(() => Object.assign(historyLimits, saved));

  /** A line drawn and recorded as a step; returns how long the pattern's text is. */
  const drawStep = (i: number) => {
    new scope.Path.Line(new scope.Point(i, 0), new scope.Point(i + 10, 10));
    Engine.pushHistory(`Line ${i}`);
    return Engine.settings.paperJSON!.length;
  };

  it("keeps fewer steps of a big pattern, but always the fewest allowed", () => {
    Engine.resetHistory("Opened");
    const size = drawStep(0);
    // Room for about four steps of this pattern, and at least three kept.
    Object.assign(historyLimits, { chars: size * 4, minSteps: 3, maxSteps: 50 });
    for (let i = 1; i <= 10; i++) drawStep(i * 20);
    const kept = Engine.getHistoryList();
    expect(kept.length).toBeLessThanOrEqual(5);
    expect(kept.length).toBeGreaterThanOrEqual(3);
    expect(kept.at(-1)!.label).toBe("Line 200");
    expect(kept.at(-1)!.isCurrent).toBe(true);
    expect(Engine.canUndo()).toBe(true);

    Object.assign(historyLimits, { chars: 1 });
    drawStep(400);
    expect(Engine.getHistoryList().length).toBe(3);
  });

  it("still keeps up to the most steps of a small pattern", () => {
    Object.assign(historyLimits, { maxSteps: 6 });
    Engine.resetHistory("Opened");
    for (let i = 0; i < 10; i++) drawStep(i * 20);
    expect(Engine.getHistoryList().length).toBe(6);
  });

  it("tells a changed pattern from one only selected differently", () => {
    Engine.resetHistory("Opened");
    const line = new scope.Path.Line(new scope.Point(0, 0), new scope.Point(10, 10));
    Engine.pushHistory("Line");
    const steps = Engine.getHistoryList().length;
    // Selecting it isn't a step.
    line.selected = true;
    Engine.pushHistory();
    expect(Engine.getHistoryList().length).toBe(steps);
    // Moving it is.
    line.position = line.position.add(new scope.Point(5, 0));
    Engine.pushHistory("Moved");
    expect(Engine.getHistoryList().length).toBe(steps + 1);
  });
});
