/**
 * The width and height boxes on the calibration grid: where they sit (they follow the grid's
 * edges but always stay on screen, clear of the rail and each other when there's room, and never
 * cover a corner),
 * and what they show.
 */
import { el } from "@/lib/dom";
import { renderStepper } from "@/components/stepper";
import { getPointInQuad, type Point } from "@/lib/canvas-utils";
import type { CalibrateSettings } from "@/views/project/engine";

export function createSizeSteppers(s: CalibrateSettings, o: {
  /** The grid they're on, which is made after them. */
  container: () => HTMLElement;
  /** Draws the grid again. */
  refresh: () => void;
  onUpdate?: () => void;
  onSave?: () => void;
}) {
  let isUpdatingWidth = false;
  let isUpdatingHeight = false;

  const widthStepper = renderStepper(s.width, 1, 1000, (val) => {
    s.width = val;
    isUpdatingWidth = true;
    o.refresh();
    isUpdatingWidth = false;
    o.onUpdate?.();
    o.onSave?.();
  }, 1, false, undefined, {
    unit: s.unit,
  });
  const heightStepper = renderStepper(s.height, 1, 1000, (val) => {
    s.height = val;
    isUpdatingHeight = true;
    o.refresh();
    isUpdatingHeight = false;
    o.onUpdate?.();
    o.onSave?.();
  }, 1, true, undefined, {
    unit: s.unit,
  });


  // The sizes in large type, shown instead of the steppers on the projector's display, so they
  // can be read in a photo of the mat.
  const sizeLabel = () => ({ box: el("div", { class: "calibrate-size-label" }), value: el("span"), unit: el("span") });
  const widthLabel = sizeLabel();
  const heightLabel = sizeLabel();
  for (const label of [widthLabel, heightLabel]) label.box.append(label.value, label.unit);
  const wOverlay = el("div", { class: "calibrate-stepper width-stepper" }, [widthStepper, widthLabel.box]);
  const hOverlay = el("div", { class: "calibrate-stepper height-stepper" }, [heightStepper, heightLabel.box]);
  // Where the steppers sit. They follow the grid, except while a corner is dragged (then they stay
  // put, so they don't slide under the finger, and one is hidden while the corner's dragged over it).
  type StepperSpot = { x: number; y: number };
  let widthSpot: StepperSpot | null = null;
  let heightSpot: StepperSpot | null = null;
  const STEPPER_GAP = 25;
  const CORNER_CLEARANCE = 28;
  const RAIL_GAP = 8;
  const SCREEN_GAP = 4;
  /** How far along an edge to try, from the middle out. */
  const ALONG = [0.5, 0.4, 0.6, 0.3, 0.7, 0.2, 0.8];
  const coversCorner = (spot: StepperSpot, box: HTMLElement, turned: boolean, pts: Point[]) => {
    const w = (turned ? box.offsetHeight : box.offsetWidth) / 2 + CORNER_CLEARANCE;
    const h = (turned ? box.offsetWidth : box.offsetHeight) / 2 + CORNER_CLEARANCE;
    return pts.some((p) => Math.abs(p.x - spot.x) < w && Math.abs(p.y - spot.y) < h);
  };
  /** The box that's been placed already, which the other one keeps clear of. */
  let placed: { spot: StepperSpot; box: HTMLElement; turned: boolean } | null = null;
  const BOX_GAP = 8;
  const coversPlaced = (spot: StepperSpot, box: HTMLElement, turned: boolean) => {
    if (!placed) return false;
    const across = (b: HTMLElement, t: boolean) => (t ? b.offsetHeight : b.offsetWidth) / 2;
    const down = (b: HTMLElement, t: boolean) => (t ? b.offsetWidth : b.offsetHeight) / 2;
    return (
      Math.abs(spot.x - placed.spot.x) < across(box, turned) + across(placed.box, placed.turned) + BOX_GAP &&
      Math.abs(spot.y - placed.spot.y) < down(box, turned) + down(placed.box, placed.turned) + BOX_GAP
    );
  };
  const isTaken = (spot: StepperSpot, box: HTMLElement, turned: boolean, pts: Point[]) => coversCorner(spot, box, turned, pts) || coversPlaced(spot, box, turned);
  /** Moved in from the sides of the screen, so all of it shows. */
  const ontoScreen = (spot: StepperSpot, box: HTMLElement, turned: boolean): StepperSpot => {
    const { clientWidth, clientHeight } = o.container();
    if (!clientWidth || !clientHeight) return spot;
    const w = (turned ? box.offsetHeight : box.offsetWidth) / 2 + SCREEN_GAP;
    const h = (turned ? box.offsetWidth : box.offsetHeight) / 2 + SCREEN_GAP;
    return {
      x: Math.max(w, Math.min(clientWidth - w, spot.x)),
      y: Math.max(h, Math.min(clientHeight - h, spot.y)),
    };
  };
  /**
   * The first spot along the edge that's on screen and clear of the corners and the other box, starting from the
   * middle: clear of the rail too if there is one, or else under it (the rail can be moved).
   */
  const clearSpot = (pts: Point[], box: HTMLElement, turned: boolean, at: (along: number) => StepperSpot): StepperSpot | null => {
    const spots = ALONG.map((along) => ontoScreen(at(along), box, turned));
    for (const spot of spots) {
      const clear = clearOfRail(spot, box, turned, pts);
      if (clear && !isTaken(clear, box, turned, pts)) return clear;
    }
    return spots.find((spot) => !isTaken(spot, box, turned, pts)) ?? null;
  };
  /** Fits on screen, all of it. */
  const onScreen = (spot: StepperSpot, box: HTMLElement, turned: boolean) => {
    const w = (turned ? box.offsetHeight : box.offsetWidth) / 2;
    const h = (turned ? box.offsetWidth : box.offsetHeight) / 2;
    return spot.x - w >= 0 && spot.y - h >= 0 && spot.x + w <= o.container().clientWidth && spot.y + h <= o.container().clientHeight;
  };
  /**
   * When an edge is too short for its stepper, a spot past that edge's middle: just outside the
   * grid, or just inside it when that's off screen. The opposite edge is the last resort.
   */
  const besideEdge = (pts: Point[], box: HTMLElement, turned: boolean, at: (across: number) => Point): StepperSpot | null => {
    const near = at(0), far = at(1);
    const len = Math.hypot(near.x - far.x, near.y - far.y) || 1;
    const out = { x: (near.x - far.x) / len, y: (near.y - far.y) / len };
    let underRail: StepperSpot | null = null;
    for (const [p, way] of [[near, 1], [near, -1], [far, -1]] as const) {
      for (let d = STEPPER_GAP; d <= 240; d += 8) {
        const spot = { x: p.x + out.x * d * way, y: p.y + out.y * d * way };
        if (isTaken(spot, box, turned, pts) || !onScreen(spot, box, turned)) continue;
        const clear = clearOfRail(spot, box, turned, pts);
        if (clear) return clear;
        underRail ??= spot;
      }
    }
    return underRail;
  };
  /** Moved the shortest way off the rail when it'd be under it. Null when there's no room for it there. */
  const clearOfRail = (spot: StepperSpot, box: HTMLElement, turned: boolean, pts: Point[]): StepperSpot | null => {
    const rail = document.querySelector(".app-rail")?.getBoundingClientRect();
    if (!rail || !rail.width || !rail.height) return spot;
    const from = o.container().getBoundingClientRect();
    const w = (turned ? box.offsetHeight : box.offsetWidth) / 2 + RAIL_GAP;
    const h = (turned ? box.offsetWidth : box.offsetHeight) / 2 + RAIL_GAP;
    const left = rail.left - from.left - w, right = rail.right - from.left + w;
    const top = rail.top - from.top - h, bottom = rail.bottom - from.top + h;
    if (spot.x <= left || spot.x >= right || spot.y <= top || spot.y >= bottom) return spot;
    const away = (p: StepperSpot) => Math.abs(p.x - spot.x) + Math.abs(p.y - spot.y);
    return [{ x: left, y: spot.y }, { x: right, y: spot.y }, { x: spot.x, y: top }, { x: spot.x, y: bottom }]
      .sort((a, b) => away(a) - away(b))
      .find((p) => onScreen(p, box, turned) && !isTaken(p, box, turned, pts)) ?? null;
  };
  /** A spot along the edge, or past it when getting clear of the rail takes the box further from its edge than that. */
  const nearEdge = (pts: Point[], box: HTMLElement, turned: boolean, along: (along: number) => StepperSpot, across: (across: number) => Point): StepperSpot | null => {
    const spot = clearSpot(pts, box, turned, along);
    const offEdge = (p: StepperSpot) => Math.min(...ALONG.map((u) => Math.hypot(along(u).x - p.x, along(u).y - p.y)));
    if (spot && offEdge(spot) <= box.offsetWidth / 2) return spot;
    const beside = besideEdge(pts, box, turned, across);
    if (!spot || !beside) return spot ?? beside;
    return clearOfRail(beside, box, turned, pts) === beside && offEdge(beside) < offEdge(spot) ? beside : spot;
  };
  const place = (pts: Point[], draggingCorner: boolean) => {
    if (!(draggingCorner && widthSpot && heightSpot)) {
      const widthAt = () =>
        nearEdge(pts, wOverlay, false, (u) => {
          const p = getPointInQuad(pts, u, 0);
          return { x: p.x, y: p.y + STEPPER_GAP };
        }, (v) => getPointInQuad(pts, 0.5, v));
      const heightAt = () =>
        nearEdge(pts, hOverlay, true, (v) => {
          const p = getPointInQuad(pts, 0, v);
          return { x: p.x + STEPPER_GAP, y: p.y };
        }, (u) => getPointInQuad(pts, u, 0.5));
      const isClear = (spot: StepperSpot | null, box: HTMLElement, turned: boolean) => !!spot && clearOfRail(spot, box, turned, pts) === spot;
      placed = null;
      const [width, height] = [widthAt(), heightAt()];
      // One keeps its place and the other moves over: the height, unless there's only room for the width to.
      placed = width && { spot: width, box: wOverlay, turned: false };
      const heightOver = heightAt();
      const heightFits = isClear(heightOver, hOverlay, true);
      placed = height && { spot: height, box: hOverlay, turned: true };
      const widthOver = heightFits ? null : widthAt();
      placed = null;
      if (heightOver && (heightFits || !isClear(widthOver, wOverlay, false))) [widthSpot, heightSpot] = [width, heightOver];
      else [widthSpot, heightSpot] = [widthOver ?? width, height];
    }
    // Where a stepper would sit on a corner, it's hidden until the corner's moved on.
    const placeBox = (box: HTMLElement, spot: StepperSpot | null, turned: boolean) => {
      const hidden = !spot || coversCorner(spot, box, turned, pts);
      box.style.visibility = hidden ? "hidden" : "";
      if (spot) {
        box.style.left = `${spot.x}px`;
        box.style.top = `${spot.y}px`;
      }
    };
    placeBox(wOverlay, widthSpot, false);
    placeBox(hOverlay, heightSpot, true);
  };

  /** Makes the width box's field as wide as its number, so it sits centred with its unit. */
  const fitInput = () => {
    const input = wOverlay.querySelector("input");
    if (input) input.style.width = `${input.value.length + 1}ch`;
  };
  wOverlay.addEventListener("input", fitInput);

  /** Shows the unit and size, unless a box is being typed in. */
  const showValues = () => {
    (widthStepper as any).setUnit?.(s.unit);
    (heightStepper as any).setUnit?.(s.unit);
    widthLabel.value.textContent = s.width.toString();
    heightLabel.value.textContent = s.height.toString();
    widthLabel.unit.textContent = heightLabel.unit.textContent = s.unit;
    const wInput = wOverlay.querySelector("input") as HTMLInputElement;
    const hInput = hOverlay.querySelector("input") as HTMLInputElement;
    if (wInput && !isUpdatingWidth && document.activeElement !== wInput) wInput.value = s.width.toString();
    if (hInput && !isUpdatingHeight && document.activeElement !== hInput) hInput.value = s.height.toString();
    fitInput();
  };

  const inputs = [wOverlay, hOverlay].map((box) => box.querySelector("input")!);
  /** Goes from the width to the height, or back. False when the other one's hidden. */
  const switchBox = (from: HTMLInputElement): boolean => {
    const other = inputs.find((i) => i !== from)!;
    if ([wOverlay, hOverlay].some((box) => box.style.visibility === "hidden")) return false;
    other.focus();
    other.select();
    return true;
  };
  /** Has Tab go past the boxes, until the focus has left the grid. */
  const passByTab = () => {
    for (const input of inputs) input.tabIndex = -1;
    o.container().addEventListener("focusout", function onOut(e) {
      if (e.target !== o.container()) return;
      o.container().removeEventListener("focusout", onOut);
      for (const input of inputs) input.tabIndex = 0;
    });
  };

  return {
    switchBox,
    passByTab,
    wOverlay,
    hOverlay,
    place,
    showValues,
    /** The next layout puts them where they belong, not where they were. */
    forgetSpots: () => {
      widthSpot = heightSpot = null;
    },
  };
}
