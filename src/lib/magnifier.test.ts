import { describe, it, expect } from "vitest";
import { getMagnifierPosition, getLensPosition, computeCalloutTangents, createLoupeTrail } from "./magnifier";

describe("getMagnifierPosition", () => {
  it("places magnifier above cursor when there is enough room", () => {
    const pos = getMagnifierPosition({
      cursorX: 500,
      cursorY: 600,
      magWidth: 250,
      magHeight: 250,
      viewportWidth: 1000,
      viewportHeight: 800,
      margin: 12,
      gap: 20,
    });

    // top + magHeight <= cursorY
    expect(pos.top + 250).toBeLessThanOrEqual(600);
    expect(pos.top).toBe(600 - 250 - 20);
    expect(pos.left).toBe(500 - 125);
  });

  it("places magnifier below cursor when not enough room above", () => {
    const pos = getMagnifierPosition({
      cursorX: 500,
      cursorY: 100,
      magWidth: 250,
      magHeight: 250,
      viewportWidth: 1000,
      viewportHeight: 800,
      margin: 12,
      gap: 20,
    });

    // top >= cursorY
    expect(pos.top).toBeGreaterThanOrEqual(100);
    expect(pos.top).toBe(100 + 20);
    expect(pos.left).toBe(500 - 125);
  });

  it("places magnifier to the right when not enough vertical room", () => {
    const pos = getMagnifierPosition({
      cursorX: 300,
      cursorY: 250,
      magWidth: 400,
      magHeight: 400,
      viewportWidth: 1280,
      viewportHeight: 500,
      margin: 12,
      gap: 20,
    });

    // left >= cursorX
    expect(pos.left).toBeGreaterThanOrEqual(300 + 20);
  });

  it("places magnifier to the left when not enough vertical room and right is full", () => {
    const pos = getMagnifierPosition({
      cursorX: 1000,
      cursorY: 250,
      magWidth: 400,
      magHeight: 400,
      viewportWidth: 1280,
      viewportHeight: 500,
      margin: 12,
      gap: 20,
    });

    // left + magWidth <= cursorX
    expect(pos.left + 400).toBeLessThanOrEqual(1000 - 20);
  });

  it("never covers cursor across a grid of points on standard 1280x660 window with 400px magnifier", () => {
    const viewportWidth = 1280;
    const viewportHeight = 660;
    const magWidth = 400;
    const magHeight = 400;

    for (let cx = 50; cx <= 1230; cx += 50) {
      for (let cy = 50; cy <= 610; cy += 50) {
        const { left, top } = getMagnifierPosition({
          cursorX: cx,
          cursorY: cy,
          magWidth,
          magHeight,
          viewportWidth,
          viewportHeight,
        });

        const coversX = cx >= left && cx <= left + magWidth;
        const coversY = cy >= top && cy <= top + magHeight;
        const isCovering = coversX && coversY;

        expect(isCovering).toBe(false);
      }
    }
  });

  it("never covers cursor across a grid of points on 1280x660 window with 250px magnifier", () => {
    const viewportWidth = 1280;
    const viewportHeight = 660;
    const magWidth = 250;
    const magHeight = 250;

    for (let cx = 20; cx <= 1260; cx += 40) {
      for (let cy = 20; cy <= 640; cy += 40) {
        const { left, top } = getMagnifierPosition({
          cursorX: cx,
          cursorY: cy,
          magWidth,
          magHeight,
          viewportWidth,
          viewportHeight,
        });

        const coversX = cx >= left && cx <= left + magWidth;
        const coversY = cy >= top && cy <= top + magHeight;
        const isCovering = coversX && coversY;

        expect(isCovering).toBe(false);
      }
    }
  });

  it("computes external callout tangents connecting small sample circle to large lens circle", () => {
    const res = computeCalloutTangents({ x: 100, y: 100 }, 30, { x: 100, y: 300 }, 90);
    expect(res).not.toBeNull();
    if (!res) return;

    // Small circle radius and large circle radius preserved
    expect(res.r1).toBe(30);
    expect(res.r2).toBe(90);

    // Tangents should be symmetric across the x=100 vertical axis
    expect(res.p1Small.x + res.p2Small.x).toBeCloseTo(200, 1);
    expect(res.p1Large.x + res.p2Large.x).toBeCloseTo(200, 1);

    // Distance from c1 to small tangent points is r1
    const dSmall1 = Math.hypot(res.p1Small.x - 100, res.p1Small.y - 100);
    expect(dSmall1).toBeCloseTo(30, 2);

    // Distance from c2 to large tangent points is r2
    const dLarge1 = Math.hypot(res.p1Large.x - 100, res.p1Large.y - 300);
    expect(dLarge1).toBeCloseTo(90, 2);
  });

  it("returns null when circles overlap too closely for external tangents", () => {
    const res = computeCalloutTangents({ x: 100, y: 100 }, 50, { x: 100, y: 120 }, 90);
    expect(res).toBeNull();
  });
});

describe("getLensPosition", () => {
  it("puts the lens's middle on the pointer", () => {
    expect(getLensPosition(500, 300, 400)).toEqual({ left: 300, top: 100 });
  });
});

describe("the loupe trailing the pointer", () => {
  const view = { viewportWidth: 1000, viewportHeight: 800, pointerType: "mouse" };
  const centre = (p: { left: number; top: number }) => ({ x: p.left + 50, y: p.top + 50 });
  /** Moves the pointer in steps from (x, y) by (dx, dy) each time, returning the last place. */
  const move = (trail: ReturnType<typeof createLoupeTrail>, x: number, y: number, dx: number, dy: number, steps = 40) => {
    let p = trail.place(x, y, 100, view);
    for (let i = 1; i <= steps; i++) p = trail.place(x + dx * i, y + dy * i, 100, view);
    return { pos: p, x: x + dx * steps, y: y + dy * steps };
  };

  it("starts above the pointer", () => {
    const c = centre(createLoupeTrail().place(500, 400, 100, view));
    expect(c.x).toBeCloseTo(500);
    expect(c.y).toBeLessThan(400);
  });

  it("ends up behind the pointer: moving right, it's on the left", () => {
    const { pos, x, y } = move(createLoupeTrail(), 300, 400, 5, 0);
    const c = centre(pos);
    expect(c.x).toBeLessThan(x - 50);
    expect(Math.abs(c.y - y)).toBeLessThan(10);
  });

  it("never covers the cursor, turning round or at the edges of the screen", () => {
    // The cursor: its hot spot, and an arrow reaching down and right from it.
    const clearOfCursor = (p: { left: number; top: number }, x: number, y: number) => {
      const c = centre(p);
      const dx = Math.max(x - 12 - c.x, 0, c.x - (x + 18));
      const dy = Math.max(y - 12 - c.y, 0, c.y - (y + 26));
      return Math.hypot(dx, dy) > 50;
    };
    const trail = createLoupeTrail();
    // Back and forth, fast and slow, into each edge and corner.
    const path: [number, number][] = [];
    for (let i = 0; i <= 60; i++) path.push([500 + i * 8, 400]);
    for (let i = 0; i <= 60; i++) path.push([980 - i * 25, 400]);
    for (let i = 0; i <= 40; i++) path.push([10 + i * 3, 400 - i * 10]);
    for (let i = 0; i <= 80; i++) path.push([130 + i * 10, 5 + i * 9.8]);
    for (let i = 0; i <= 50; i++) path.push([930 - i * 2, 790 - i * 15]);
    for (const [x, y] of path) {
      const p = trail.place(x, y, 100, view);
      expect(clearOfCursor(p, x, y)).toBe(true);
      expect(p.left).toBeGreaterThanOrEqual(0);
      expect(p.top).toBeGreaterThanOrEqual(0);
      expect(p.left + 100).toBeLessThanOrEqual(1000);
      expect(p.top + 100).toBeLessThanOrEqual(800);
    }
  });

  it("keeps clear of the pointer too, when it's off the spot being magnified", () => {
    const trail = createLoupeTrail();
    // Moving left, the loupe trails on the right, where the pointer is, 20px off the corner.
    let p = trail.place(600, 400, 180, view);
    for (let i = 1; i <= 30; i++) p = trail.place(600 - i * 5, 400, 180, { ...view, pointer: { x: 620 - i * 5, y: 400 } });
    const c = { x: p.left + 90, y: p.top + 90 };
    expect(c.x - 90).toBeGreaterThan(470 + 18);
  });

  it("doesn't turn for a small wobble", () => {
    const trail = createLoupeTrail();
    const first = trail.place(500, 400, 100, view);
    expect(trail.place(502, 401, 100, view)).toEqual({ left: first.left + 2, top: first.top + 1 });
  });

  it("stays above the point for touch and pen, where the hand covers what's below", () => {
    for (const pointerType of ["touch", "pen"]) {
      const trail = createLoupeTrail();
      let p = trail.place(300, 400, 100, { ...view, pointerType });
      for (let i = 1; i <= 40; i++) p = trail.place(300, 400 - i * 5, 100, { ...view, pointerType });
      expect(p.top + 100).toBeLessThanOrEqual(200);
    }
  });

  it("moves out of the way when the edge of the screen pushes it over the pointer", () => {
    // Moving left, it trails on the right; near the right edge there's no room there.
    const trail = createLoupeTrail();
    move(trail, 990, 400, -5, 0, 20);
    const p = trail.place(890, 400, 100, view);
    expect(Math.hypot(centre(p).x - 890, centre(p).y - 400)).toBeGreaterThan(50);
    expect(p.left + 100).toBeLessThanOrEqual(1000);
  });

  it("starts above again after a reset", () => {
    const trail = createLoupeTrail();
    move(trail, 300, 400, 5, 0);
    trail.reset();
    const c = centre(trail.place(500, 400, 100, view));
    expect(c.x).toBeCloseTo(500);
    expect(c.y).toBeLessThan(400);
  });

  it("places the loupe so its edge touches the sample circle when zoom is given", () => {
    const zoom = 2.5;
    const size = 100;
    const sampleRadius = size / 2 / zoom; // 20
    const expectedDist = size / 2 + sampleRadius; // 70

    for (const pointerType of ["mouse", "touch"]) {
      const trail = createLoupeTrail();
      const p = trail.place(500, 400, size, { ...view, pointerType, zoom });
      const c = centre(p);
      expect(Math.hypot(c.x - 500, c.y - 400)).toBeCloseTo(expectedDist, 1);
    }
  });
});
