import { describe, it, expect, afterEach } from "vitest";
import { getMagnifierPosition, getLensPosition, computeCalloutTangents, createLoupeAnchors, LOUPE_PLACEMENT } from "./magnifier";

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

describe("where the loupe goes beside the pointer", () => {
  const view = { viewportWidth: 1000, viewportHeight: 800, pointerType: "mouse" };
  const centre = (p: { left: number; top: number }, size = 100) => ({ x: p.left + size / 2, y: p.top + size / 2 });
  /** Which way the loupe is from the spot, as a direction. */
  const side = (p: { left: number; top: number }, x: number, y: number) => {
    const c = centre(p);
    return [Math.sign(Math.round(c.x - x)), Math.sign(Math.round(c.y - y))];
  };
  /** Moves the spot in steps from (x, y) by (dx, dy), `ms` apart, returning the last place. */
  const move = (anchors: ReturnType<typeof createLoupeAnchors>, x: number, y: number, dx: number, dy: number, steps: number, ms = 16, t0 = 0) => {
    let p = anchors.place(x, y, 100, { ...view, time: t0 });
    for (let i = 1; i <= steps; i++) p = anchors.place(x + dx * i, y + dy * i, 100, { ...view, time: t0 + i * ms });
    return { pos: p, x: x + dx * steps, y: y + dy * steps, time: t0 + steps * ms };
  };

  it("goes above the pointer where there's room, its edge the padding away", () => {
    const p = createLoupeAnchors().place(500, 400, 100, { ...view, time: 0 });
    expect(side(p, 500, 400)).toEqual([0, -1]);
    expect(Math.hypot(centre(p).x - 500, centre(p).y - 400)).toBeCloseTo(50 + LOUPE_PLACEMENT.padding.other);
  });

  it("is further off round a finger", () => {
    const p = createLoupeAnchors().place(500, 400, 100, { ...view, pointerType: "touch", time: 0 });
    expect(Math.hypot(centre(p).x - 500, centre(p).y - 400)).toBeCloseTo(50 + LOUPE_PLACEMENT.padding.touch);
  });

  it("sits on a circle round the pointer in all eight directions", () => {
    // Near each edge and corner, a different spot's the best that fits.
    const reach = 50 + LOUPE_PLACEMENT.padding.other;
    for (const [x, y] of [[500, 400], [500, 70], [70, 70], [930, 70], [70, 400], [930, 400], [500, 740], [70, 740], [930, 740]]) {
      const c = centre(createLoupeAnchors().place(x, y, 100, { ...view, time: 0 }));
      expect(Math.hypot(c.x - x, c.y - y)).toBeCloseTo(reach);
    }
  });

  it("near the top, goes to the left, then the right, as a right hand likes", () => {
    expect(side(createLoupeAnchors().place(500, 80, 100, { ...view, time: 0 }), 500, 80)).toEqual([-1, 0]);
    expect(side(createLoupeAnchors().place(70, 80, 100, { ...view, time: 0 }), 70, 80)).toEqual([1, 0]);
  });

  it("never goes off the screen or over the cursor, however it moves", () => {
    const clearOfCursor = (p: { left: number; top: number }, x: number, y: number) => {
      const c = centre(p);
      const dx = Math.max(x - 12 - c.x, 0, c.x - (x + 12));
      const dy = Math.max(y - 12 - c.y, 0, c.y - (y + 20));
      return Math.hypot(dx, dy) >= 50;
    };
    const anchors = createLoupeAnchors();
    const path: [number, number][] = [];
    for (let i = 0; i <= 60; i++) path.push([500 + i * 8, 400]);
    for (let i = 0; i <= 60; i++) path.push([980 - i * 25, 400]);
    for (let i = 0; i <= 40; i++) path.push([10 + i * 3, 400 - i * 10]);
    for (let i = 0; i <= 80; i++) path.push([130 + i * 10, 5 + i * 9.8]);
    for (let i = 0; i <= 50; i++) path.push([930 - i * 2, 790 - i * 15]);
    path.forEach(([x, y], i) => {
      const p = anchors.place(x, y, 100, { ...view, time: i * 16 });
      // Mid-glide too: every frame stays on the screen.
      for (const q of [p, anchors.positionAt(i * 16 + 8)]) {
        expect(q.left).toBeGreaterThanOrEqual(LOUPE_PLACEMENT.margin - 1e-9);
        expect(q.top).toBeGreaterThanOrEqual(LOUPE_PLACEMENT.margin - 1e-9);
        expect(q.left + 100).toBeLessThanOrEqual(1000 - LOUPE_PLACEMENT.margin + 1e-9);
        expect(q.top + 100).toBeLessThanOrEqual(800 - LOUPE_PLACEMENT.margin + 1e-9);
      }
      // Once it's settled in a spot (not gliding), it's clear of the cursor; in a corner it can't always be.
      if (!anchors.gliding(i * 16) && x > 150 && x < 850 && y > 150 && y < 650) expect(clearOfCursor(p, x, y)).toBe(true);
    });
  });

  it("in a screen too small for any spot, is kept on it as far as it'll go", () => {
    const p = createLoupeAnchors().place(100, 100, 100, { viewportWidth: 200, viewportHeight: 200, pointerType: "mouse", time: 0 });
    expect(p).toEqual({ left: 12, top: 12 });
  });

  it("keeps clear of the pointer when it's off the spot being magnified", () => {
    // The pointer just above the spot: above is where the loupe would go, so it goes elsewhere.
    const p = createLoupeAnchors().place(500, 400, 100, { ...view, pointer: { x: 500, y: 330 }, time: 0 });
    const c = centre(p);
    const dx = Math.max(500 - 12 - c.x, 0, c.x - 512), dy = Math.max(330 - 12 - c.y, 0, c.y - 350);
    expect(Math.hypot(dx, dy)).toBeGreaterThanOrEqual(50);
  });

  it("with touch, moves out from under the hand sooner", () => {
    // In the top left corner the loupe has to go to the right. Moved out along the top, where the
    // left's free again: the mouse's loupe stays on the right; a finger's leaves it, as the hand's there.
    for (const [pointerType, expected] of [["mouse", [1, 0]], ["touch", [-1, 0]]] as const) {
      const anchors = createLoupeAnchors();
      expect(side(anchors.place(70, 80, 100, { ...view, pointerType, time: 0 }), 70, 80)).toEqual([1, 0]);
      // Slowly, so which way it's going doesn't count.
      anchors.place(200, 80, 100, { ...view, pointerType, time: 10000 });
      // Where it settles, once any glide's over.
      expect(side(anchors.positionAt(10000 + LOUPE_PLACEMENT.glideMs + 1), 200, 80)).toEqual([...expected]);
    }
  });

  it("follows the pointer exactly, and a small wobble doesn't move it to another spot", () => {
    const anchors = createLoupeAnchors();
    const first = anchors.place(500, 400, 100, { ...view, time: 0 });
    expect(anchors.place(502, 401, 100, { ...view, time: 100 })).toEqual({ left: first.left + 2, top: first.top + 1 });
  });

  describe("moving quickly", () => {
    const hysteresis = LOUPE_PLACEMENT.hysteresisBonus;
    afterEach(() => {
      LOUPE_PLACEMENT.hysteresisBonus = hysteresis;
    });

    it("drawing up or down, goes up and to the left, off the line", () => {
      for (const dy of [-3, 3]) {
        // About 190 px/s: an ordinary stroke.
        const anchors = createLoupeAnchors();
        const { x, y, time } = move(anchors, 500, 400, 0, dy, 12, 16);
        expect(side(anchors.positionAt(time + LOUPE_PLACEMENT.glideMs + 1), x, y)).toEqual([-1, -1]);
      }
    });

    it("and stays there while the stroke goes on", () => {
      const anchors = createLoupeAnchors();
      const { time, x } = move(anchors, 500, 600, 0, -3, 40, 16);
      expect(side(anchors.positionAt(time + LOUPE_PLACEMENT.glideMs + 1), x, 600 - 120)).toEqual([-1, -1]);
    });

    it("drawing across, stays above", () => {
      for (const dx of [-3, 3]) {
        const anchors = createLoupeAnchors();
        const { x, y, time } = move(anchors, 500, 400, dx, 0, 12, 16);
        expect(side(anchors.positionAt(time + LOUPE_PLACEMENT.glideMs + 1), x, y)).toEqual([0, -1]);
      }
    });

    it("nudged slowly up or down, stays above: which way doesn't count", () => {
      const anchors = createLoupeAnchors();
      const { x, y, time } = move(anchors, 500, 400, 0, 0.3, 12, 100);
      expect(side(anchors.positionAt(time + LOUPE_PLACEMENT.glideMs + 1), x, y)).toEqual([0, -1]);
    });

    it("without the bonus for where it is, would leave the line sooner", () => {
      // Near the top, the loupe's on the left. Heading straight down, the left is square to it,
      // so it stays; it doesn't wander off to below.
      LOUPE_PLACEMENT.hysteresisBonus = 0;
      const anchors = createLoupeAnchors();
      const { x, y, time } = move(anchors, 480, 75, 0, 3, 6, 16);
      expect(side(anchors.positionAt(time + LOUPE_PLACEMENT.glideMs + 1), x, y)).toEqual([-1, 0]);
    });
  });

  it("glides round to a new spot, rather than jumping there", () => {
    const anchors = createLoupeAnchors();
    const reach = 50 + LOUPE_PLACEMENT.padding.other;
    anchors.place(500, 400, 100, { ...view, time: 0 });
    // Up near the top: there's no room right above, so it goes up and to the left, gliding round.
    const start = anchors.place(600, 120, 100, { ...view, time: 1000 });
    expect(anchors.gliding(1000)).toBe(true);
    // Where it was (above), kept on the screen, not jumped.
    expect(centre(start).x).toBeCloseTo(600);
    const mid = centre(anchors.positionAt(1000 + LOUPE_PLACEMENT.glideMs / 2));
    // Round the spot, not across it: part way round, up and to the left.
    expect(mid.x).toBeLessThan(600 - 10);
    expect(mid.x).toBeGreaterThan(600 - reach * Math.SQRT1_2);
    expect(Math.hypot(mid.x - 600, mid.y - 120)).toBeGreaterThan(reach * 0.8);
    const end = anchors.positionAt(1000 + LOUPE_PLACEMENT.glideMs + 1);
    expect(anchors.gliding(1000 + LOUPE_PLACEMENT.glideMs + 1)).toBe(false);
    expect(side(end, 600, 120)).toEqual([-1, -1]);
  });

  it("starts afresh above after a reset", () => {
    const anchors = createLoupeAnchors();
    anchors.place(500, 80, 100, { ...view, time: 0 });
    anchors.reset();
    expect(side(anchors.place(500, 400, 100, { ...view, time: 10 }), 500, 400)).toEqual([0, -1]);
  });
});
