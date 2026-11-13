import { describe, it, expect, beforeEach } from "vitest";
import { getDrift, nudgeDrift, keepDrift, isMessy, tidyDrift } from "@/lib/card-drift";

describe("card drift", () => {
  beforeEach(() => localStorage.clear());

  it("starts straight", () => {
    expect(getDrift("a")).toEqual({ tilt: 0, x: 0, y: 0 });
    expect(isMessy()).toBe(false);
  });

  it("drifts a little each time a pattern is opened, and stays put", () => {
    nudgeDrift("a", () => 0.9);
    const once = getDrift("a");
    expect(Math.abs(once.tilt)).toBeGreaterThan(0);
    expect(Math.abs(once.tilt)).toBeLessThanOrEqual(1.3);
    expect(getDrift("a")).toEqual(once);
  });

  it("never tilts more than 3 degrees or moves more than 4 px", () => {
    for (let i = 0; i < 50; i++) nudgeDrift("a", () => 0.99);
    const d = getDrift("a");
    expect(Math.abs(d.tilt)).toBeLessThanOrEqual(3);
    expect(Math.abs(d.x)).toBeLessThanOrEqual(4);
    expect(Math.abs(d.y)).toBeLessThanOrEqual(4);
  });

  it("brings out the broom once the cards are messy, and the broom straightens them", () => {
    for (let i = 0; i < 4; i++) nudgeDrift("a", () => 0.99);
    for (let i = 0; i < 4; i++) nudgeDrift("b", () => 0.99);
    expect(isMessy()).toBe(true);
    tidyDrift();
    expect(isMessy()).toBe(false);
    expect(getDrift("a")).toEqual({ tilt: 0, x: 0, y: 0 });
  });

  it("forgets cards that have left the page", () => {
    nudgeDrift("a");
    nudgeDrift("b");
    keepDrift(["b"]);
    expect(getDrift("a")).toEqual({ tilt: 0, x: 0, y: 0 });
    expect(getDrift("b").tilt).not.toBe(0);
  });
});
