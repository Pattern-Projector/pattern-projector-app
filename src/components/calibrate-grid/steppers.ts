/**
 * The width and height boxes on the calibration grid: where they sit (they follow the grid's
 * edges, clear of the rail, and are hidden rather than ever covering a corner), and what they show.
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
  // put, so they don't slide under the finger), and they're hidden rather than ever covering a corner.
  type StepperSpot = { x: number; y: number };
  let widthSpot: StepperSpot | null = null;
  let heightSpot: StepperSpot | null = null;
  const STEPPER_GAP = 25;
  const CORNER_CLEARANCE = 28;
  const RAIL_GAP = 8;
  const coversCorner = (spot: StepperSpot, box: HTMLElement, turned: boolean, pts: Point[]) => {
    const w = (turned ? box.offsetHeight : box.offsetWidth) / 2 + CORNER_CLEARANCE;
    const h = (turned ? box.offsetWidth : box.offsetHeight) / 2 + CORNER_CLEARANCE;
    return pts.some((p) => Math.abs(p.x - spot.x) < w && Math.abs(p.y - spot.y) < h);
  };
  /** The first spot along the edge that's clear of the corners, starting from the middle. */
  const clearSpot = (pts: Point[], box: HTMLElement, turned: boolean, at: (along: number) => StepperSpot): StepperSpot | null => {
    for (const along of [0.5, 0.4, 0.6, 0.3, 0.7, 0.2, 0.8]) {
      const spot = at(along);
      if (!coversCorner(spot, box, turned, pts)) return spot;
    }
    return null;
  };
  /** Fits on screen, all of it. */
  const onScreen = (spot: StepperSpot, box: HTMLElement, turned: boolean) => {
    const w = (turned ? box.offsetHeight : box.offsetWidth) / 2;
    const h = (turned ? box.offsetWidth : box.offsetHeight) / 2;
    return spot.x - w >= 0 && spot.y - h >= 0 && spot.x + w <= o.container().clientWidth && spot.y + h <= o.container().clientHeight;
  };
  /**
   * When an edge is too short for its stepper, a spot just outside the grid, past that edge's
   * middle (or the opposite edge's, when that one's off screen).
   */
  const outsideSpot = (pts: Point[], box: HTMLElement, turned: boolean, at: (across: number) => Point): StepperSpot | null => {
    for (const [edge, other] of [[0, 1], [1, 0]]) {
      const p = at(edge), q = at(other);
      const len = Math.hypot(p.x - q.x, p.y - q.y) || 1;
      const out = { x: (p.x - q.x) / len, y: (p.y - q.y) / len };
      for (let d = STEPPER_GAP; d <= 240; d += 8) {
        const spot = { x: p.x + out.x * d, y: p.y + out.y * d };
        if (!coversCorner(spot, box, turned, pts)) {
          if (onScreen(spot, box, turned)) return spot;
          break;
        }
      }
    }
    return null;
  };
  /** Moved the shortest way off the rail when it'd be under it, if there's room for it there. */
  const clearOfRail = (spot: StepperSpot | null, box: HTMLElement, turned: boolean, pts: Point[]): StepperSpot | null => {
    const rail = document.querySelector(".app-rail")?.getBoundingClientRect();
    if (!spot || !rail || !rail.width || !rail.height) return spot;
    const from = o.container().getBoundingClientRect();
    const w = (turned ? box.offsetHeight : box.offsetWidth) / 2 + RAIL_GAP;
    const h = (turned ? box.offsetWidth : box.offsetHeight) / 2 + RAIL_GAP;
    const left = rail.left - from.left - w, right = rail.right - from.left + w;
    const top = rail.top - from.top - h, bottom = rail.bottom - from.top + h;
    if (spot.x <= left || spot.x >= right || spot.y <= top || spot.y >= bottom) return spot;
    const away = (p: StepperSpot) => Math.abs(p.x - spot.x) + Math.abs(p.y - spot.y);
    const beside = [{ x: left, y: spot.y }, { x: right, y: spot.y }, { x: spot.x, y: top }, { x: spot.x, y: bottom }]
      .sort((a, b) => away(a) - away(b))
      .find((p) => onScreen(p, box, turned) && !coversCorner(p, box, turned, pts));
    return beside ?? spot;
  };
  const place = (pts: Point[], draggingCorner: boolean) => {
    if (!(draggingCorner && widthSpot && heightSpot)) {
      widthSpot = clearSpot(pts, wOverlay, false, (u) => {
        const p = getPointInQuad(pts, u, 0);
        return { x: p.x, y: p.y + STEPPER_GAP };
      }) ?? outsideSpot(pts, wOverlay, false, (v) => getPointInQuad(pts, 0.5, v));
      heightSpot = clearSpot(pts, hOverlay, true, (v) => {
        const p = getPointInQuad(pts, 0, v);
        return { x: p.x + STEPPER_GAP, y: p.y };
      }) ?? outsideSpot(pts, hOverlay, true, (u) => getPointInQuad(pts, u, 0.5));
      widthSpot = clearOfRail(widthSpot, wOverlay, false, pts);
      heightSpot = clearOfRail(heightSpot, hOverlay, true, pts);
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
