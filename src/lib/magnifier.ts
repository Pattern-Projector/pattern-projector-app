import "@/lib/magnifier.css";

/**
 * The two kinds of magnifier.
 * - "lens": sits right over the pointer, centred on it, and hides the pointer, so you look
 *   through it. No crosshair or callout. The project view's magnify tool.
 * - "loupe": sits beside the pointer so it doesn't cover the spot, with a crosshair and a
 *   callout to the spot. For placing something precisely: guidelines, moving points, tracing.
 */
export type MagnifierKind = "lens" | "loupe";

/** How big the loupe is on screen with a mouse. Small, so it stays out of the way. */
const LOUPE_SIZE = 100;
/** How big the loupe is on a touch screen: big enough to see round a finger. */
const TOUCH_LOUPE_SIZE = 240;
/** The Pen's loupe while a finger or stylus is down: smaller, to leave the next spot in sight. */
const PEN_TOUCH_LOUPE_SIZE = 140;
/** The Pen's loupe with arrows round it. Also in components/loupe-nudge/index.css. */
export const PEN_NUDGE_SIZE = 180;
/** The project view's magnify tool on a touch screen, where it's a loupe: for looking, so bigger. */
export const TOUCH_MAGNIFY_SIZE = 360;

/** A loupe size that still fits on a small screen. */
export function fitLoupeSize(size: number): number {
  const screen = Math.min(window.innerWidth || size, window.innerHeight || size);
  return Math.max(LOUPE_SIZE, Math.min(size, screen - 48));
}

/** How big the loupe is for this pointer. */
export function loupeSize(pointerType?: string, forPen = false): number {
  if (pointerType !== "touch" && pointerType !== "pen") return LOUPE_SIZE;
  return fitLoupeSize(forPen ? PEN_TOUCH_LOUPE_SIZE : TOUCH_LOUPE_SIZE);
}

/** Where a lens of this size goes so its middle is on the pointer. */
export function getLensPosition(cursorX: number, cursorY: number, size: number): { left: number; top: number } {
  return { left: cursorX - size / 2, top: cursorY - size / 2 };
}

interface MagnifierPositionOptions {
  cursorX: number;
  cursorY: number;
  magWidth: number;
  magHeight: number;
  viewportWidth?: number;
  viewportHeight?: number;
  margin?: number;
  gap?: number;
}

/**
 * Calculates a viewport-clamped position for a magnifier/loupe
 * that guarantees the magnifier does NOT cover the cursor.
 */
export function getMagnifierPosition(options: MagnifierPositionOptions): { left: number; top: number } {
  const {
    cursorX,
    cursorY,
    magWidth,
    magHeight,
    viewportWidth = typeof window !== "undefined" ? window.innerWidth : 1920,
    viewportHeight = typeof window !== "undefined" ? window.innerHeight : 1080,
    margin = 12,
    gap = 20,
  } = options;

  const minLeft = margin;
  const maxLeft = Math.max(margin, viewportWidth - magWidth - margin);
  const minTop = margin;
  const maxTop = Math.max(margin, viewportHeight - magHeight - margin);

  // 1. Try placing above cursor
  const topAbove = cursorY - magHeight - gap;
  if (topAbove >= minTop) {
    const left = Math.max(minLeft, Math.min(maxLeft, cursorX - magWidth / 2));
    return { left, top: topAbove };
  }

  // 2. Try placing below cursor
  const topBelow = cursorY + gap;
  if (topBelow <= maxTop) {
    const left = Math.max(minLeft, Math.min(maxLeft, cursorX - magWidth / 2));
    return { left, top: topBelow };
  }

  // 3. Try placing to the right of cursor
  const leftRight = cursorX + gap;
  if (leftRight <= maxLeft) {
    const top = Math.max(minTop, Math.min(maxTop, cursorY - magHeight / 2));
    return { left: leftRight, top };
  }

  // 4. Try placing to the left of cursor
  const leftLeft = cursorX - magWidth - gap;
  if (leftLeft >= minLeft) {
    const top = Math.max(minTop, Math.min(maxTop, cursorY - magHeight / 2));
    return { left: leftLeft, top };
  }

  // 5. Fallback for constrained viewports:
  // Place in the quadrant furthest away from the cursor
  const left = cursorX < viewportWidth / 2 ? maxLeft : minLeft;
  const top = cursorY < viewportHeight / 2 ? maxTop : minTop;
  return { left, top };
}

// ---- Where the loupe goes beside the pointer ----

/**
 * Tuning for where the loupe sits. It picks one of eight spots round the pointer, each scored:
 * a base score (above first, as a right hand covers below and to the right), less for touch where
 * the hand is, more for spots off to the side of the way the pointer's moving and much less for
 * spots right on its line (drawing up or down, it goes up and to the left), and more for the spot
 * it's in already, so it doesn't flick back and forth.
 */
export const LOUPE_PLACEMENT = {
  /** The loupe's radius when no size is given (the mouse loupe's). Screen pixels. */
  loupeRadius: LOUPE_SIZE / 2,
  /** Space between the pointer and the loupe's edge: more round a finger. */
  padding: { touch: 45, other: 24 },
  /** Space kept between the loupe and the edge of the screen. */
  margin: 12,
  /** Added to the spot it's in already: another has to beat it by this much to take over. */
  hysteresisBonus: 25,
  /** Most added to a spot off to the side of the way the pointer's moving, at full speed. Small,
   * so a spot straight out to the side doesn't win over one a little ahead of it, up and to the left. */
  velocityBonusMax: 15,
  /** Most taken off a spot right ahead of or behind the pointer, on the line being drawn, at full speed. */
  aheadPenaltyMax: 40,
  /** How square to the way it's going a spot has to be (1, straight ahead) to count as on the line. */
  aheadAlignment: 0.75,
  /** Slower than this (px/s), the pointer's being nudged into place: which way doesn't count. */
  minVelocityThreshold: 40,
  /** From this fast (px/s), the way it's moving counts in full. */
  fullVelocity: 200,
  /** Taken off spots below and to the right with touch or a pen, where the hand is. */
  handPenalty: 30,
  /** How quickly the speed follows the pointer (ms): smooths out a shaky hand. */
  velocitySmoothingMs: 60,
  /** How long the loupe takes to glide to a new spot (ms). */
  glideMs: 120,
};

/** The eight spots round the pointer, as directions, with how much each is liked. */
const ANCHORS = [
  { name: "top", x: 0, y: -1, score: 100 },
  { name: "top-left", x: -Math.SQRT1_2, y: -Math.SQRT1_2, score: 90 },
  { name: "top-right", x: Math.SQRT1_2, y: -Math.SQRT1_2, score: 90 },
  { name: "left", x: -1, y: 0, score: 75 },
  { name: "bottom-left", x: -Math.SQRT1_2, y: Math.SQRT1_2, score: 65 },
  { name: "right", x: 1, y: 0, score: 55 },
  { name: "bottom", x: 0, y: 1, score: 45 },
  { name: "bottom-right", x: Math.SQRT1_2, y: Math.SQRT1_2, score: 20 },
] as const;
type Anchor = (typeof ANCHORS)[number];
/** Where a right hand holding a finger or pen to the screen covers it. */
const UNDER_THE_HAND = new Set<Anchor["name"]>(["bottom", "right", "bottom-right"]);
/** Spots that would cover the cursor, or the pointer when it's off the spot magnified. */
const COVERS_POINTER_PENALTY = 1000;

interface LoupePlaceOptions {
  /** The pointer's type, from the pointer event. Left out, a coarse pointer counts as touch. */
  pointerType?: string;
  /** Where the pointer is, when that isn't the spot being magnified (a corner grabbed off-centre). */
  pointer?: { x: number; y: number };
  viewportWidth?: number;
  viewportHeight?: number;
  margin?: number;
  /** Space between the spot and the loupe's edge, in place of LOUPE_PLACEMENT.padding. */
  padding?: number;
  /** When this update happened (ms), for the pointer's speed; now, when it's left out. */
  time?: number;
  /** The loupe itself: moved on each frame while it glides to a new spot, between pointer moves. */
  element?: HTMLElement;
}

// Room for the cursor round its hot spot: an arrow reaches down and right, a crosshair spreads
// round it. Every spot is clear of it at the usual padding; one pushed over it (by the pointer
// being off the spot) is a last resort.
const CURSOR_BOX = { left: 12, top: 12, right: 12, bottom: 20 };

type Box = { left: number; top: number; right: number; bottom: number };

const cursorBox = (x: number, y: number): Box => ({
  left: x - CURSOR_BOX.left,
  top: y - CURSOR_BOX.top,
  right: x + CURSOR_BOX.right,
  bottom: y + CURSOR_BOX.bottom,
});

const distanceToBox = (x: number, y: number, b: Box) =>
  Math.hypot(Math.max(b.left - x, 0, x - b.right), Math.max(b.top - y, 0, y - b.bottom));

const easeOut = (t: number) => 1 - (1 - t) ** 3;

const reducedMotion = () => typeof window !== "undefined" && !!window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

/**
 * Keeps the loupe beside the pointer, in the best of eight spots round it (see LOUPE_PLACEMENT),
 * always on the screen. It follows the pointer exactly; only when it changes spot does it glide
 * round to the new one.
 */
export function createLoupeAnchors() {
  let current: Anchor | null = null;
  /** The pointer's speed (px/s), smoothed. */
  let velocity = { x: 0, y: 0 };
  let last: { x: number; y: number; time: number } | null = null;
  /** The glide to a new spot: from the offset it was at (as an angle and distance), when it began. */
  let glide: { angle: number; distance: number; from: number } | null = null;
  /** Where the loupe is from the spot, once any glide is over. */
  let target = { x: 0, y: 0 };
  /** The last spot, size and screen, to work out the loupe's place while it glides. */
  let view = { x: 0, y: 0, half: 0, minX: 0, maxX: 0, minY: 0, maxY: 0 };

  /** The offset from the spot at a time: the target, or part of the way round to it. */
  const offsetAt = (time: number) => {
    if (!glide) return target;
    const t = Math.min(1, (time - glide.from) / LOUPE_PLACEMENT.glideMs);
    if (t >= 1) {
      glide = null;
      return target;
    }
    // Round the spot, not across it, so it never passes over what's magnified.
    const to = Math.atan2(target.y, target.x);
    const turn = Math.atan2(Math.sin(to - glide.angle), Math.cos(to - glide.angle));
    const k = easeOut(t);
    const angle = glide.angle + turn * k;
    const distance = glide.distance + (Math.hypot(target.x, target.y) - glide.distance) * k;
    return { x: Math.cos(angle) * distance, y: Math.sin(angle) * distance };
  };

  /** Where the loupe's top left is at a time: kept on the screen, gliding from a spot that's gone off it too. */
  const positionAt = (time: number) => {
    const o = offsetAt(time);
    const x = Math.max(view.minX, Math.min(view.maxX, view.x + o.x));
    const y = Math.max(view.minY, Math.min(view.maxY, view.y + o.y));
    return { left: x - view.half, top: y - view.half };
  };

  return {
    place(cursorX: number, cursorY: number, size: number, options: LoupePlaceOptions = {}): { left: number; top: number } {
      const {
        pointerType,
        pointer,
        viewportWidth = typeof window !== "undefined" ? window.innerWidth : 1920,
        viewportHeight = typeof window !== "undefined" ? window.innerHeight : 1080,
        margin = LOUPE_PLACEMENT.margin,
        time = typeof performance !== "undefined" ? performance.now() : Date.now(),
      } = options;
      const half = size > 0 ? size / 2 : LOUPE_PLACEMENT.loupeRadius;
      const kind = pointerType ?? (typeof window !== "undefined" && window.matchMedia?.("(pointer: coarse)").matches ? "touch" : "mouse");
      const isTouch = kind === "touch";
      const handInTheWay = isTouch || kind === "pen";
      const padding = options.padding ?? (isTouch ? LOUPE_PLACEMENT.padding.touch : LOUPE_PLACEMENT.padding.other);
      const reach = half + padding;

      // How fast and which way the pointer's going, smoothed.
      if (last && time > last.time) {
        const dt = time - last.time;
        const now = { x: ((cursorX - last.x) / dt) * 1000, y: ((cursorY - last.y) / dt) * 1000 };
        const k = 1 - Math.exp(-dt / LOUPE_PLACEMENT.velocitySmoothingMs);
        velocity = { x: velocity.x + (now.x - velocity.x) * k, y: velocity.y + (now.y - velocity.y) * k };
      }
      last = { x: cursorX, y: cursorY, time };
      const speed = Math.hypot(velocity.x, velocity.y);
      const { minVelocityThreshold: slow, fullVelocity: fast } = LOUPE_PLACEMENT;
      const speedFactor = speed < slow ? 0 : Math.min(1, (speed - slow) / Math.max(1, fast - slow));
      const heading = speed > 0 ? { x: velocity.x / speed, y: velocity.y / speed } : { x: 0, y: 0 };

      // The loupe's middle has to stay this far in from the edges of the screen.
      const minX = margin + half, maxX = viewportWidth - margin - half;
      const minY = margin + half, maxY = viewportHeight - margin - half;
      const clear = pointer
        ? (({ left, top, right, bottom }) => {
            const here = cursorBox(cursorX, cursorY);
            return { left: Math.min(here.left, left), top: Math.min(here.top, top), right: Math.max(here.right, right), bottom: Math.max(here.bottom, bottom) };
          })(cursorBox(pointer.x, pointer.y))
        : cursorBox(cursorX, cursorY);

      const scored = ANCHORS.map((anchor) => {
        const x = cursorX + anchor.x * reach, y = cursorY + anchor.y * reach;
        const outside = Math.max(0, minX - x, x - maxX) + Math.max(0, minY - y, y - maxY);
        let score = anchor.score;
        if (handInTheWay && UNDER_THE_HAND.has(anchor.name)) score -= LOUPE_PLACEMENT.handPenalty;
        // Off to the side of the way it's moving, not on the line being drawn.
        const alignment = Math.abs(anchor.x * heading.x + anchor.y * heading.y);
        const { velocityBonusMax, aheadPenaltyMax, aheadAlignment } = LOUPE_PLACEMENT;
        score += velocityBonusMax * (1 - alignment) * speedFactor;
        score -= aheadPenaltyMax * Math.max(0, (alignment - aheadAlignment) / (1 - aheadAlignment)) * speedFactor;
        if (anchor === current) score += LOUPE_PLACEMENT.hysteresisBonus;
        // With a mouse, not over the cursor; anywhere, not over the pointer when it's elsewhere.
        if ((!handInTheWay || pointer) && distanceToBox(x, y, handInTheWay ? cursorBox(pointer!.x, pointer!.y) : clear) < half) score -= COVERS_POINTER_PENALTY;
        return { anchor, x, y, outside, score };
      });
      const fits = scored.filter((c) => c.outside === 0);
      // Off the screen everywhere (a corner of a small screen): the one that's off it least, kept on it.
      const pool = fits.length ? fits : [...scored].sort((a, b) => (Math.abs(a.outside - b.outside) > 1e-6 ? a.outside - b.outside : b.score - a.score)).slice(0, 1);
      // Highest score; ties go to the one liked more.
      const best = pool.reduce((a, b) => (b.score > a.score ? b : a));
      const stay = pool.find((c) => c.anchor === current);
      const chosen = stay && best.score <= stay.score ? stay : best;

      const offset = { x: chosen.anchor.x * reach, y: chosen.anchor.y * reach };
      if (current && chosen.anchor !== current && !reducedMotion()) {
        // Glide round from where it is now (part way through a glide, perhaps) to the new spot.
        const from = offsetAt(time);
        glide = { angle: Math.atan2(from.y, from.x), distance: Math.hypot(from.x, from.y), from: time };
      } else if (!current) {
        glide = null;
      }
      current = chosen.anchor;
      target = offset;
      view = { x: cursorX, y: cursorY, half, minX, maxX, minY, maxY };
      return positionAt(time);
    },
    /** Whether it's gliding to a new spot, so the loupe should move between pointer moves. */
    gliding: (time: number) => !!glide && time - glide.from < LOUPE_PLACEMENT.glideMs,
    /** Where the loupe's top left is now, part way through a glide. */
    positionAt,
    /** Starts afresh, above the pointer, for the next time the loupe shows. */
    reset() {
      current = null;
      velocity = { x: 0, y: 0 };
      last = null;
      glide = null;
    },
  };
}

interface CalloutConeGeometry {
  r1: number;
  r2: number;
  p1Small: { x: number; y: number };
  p1Large: { x: number; y: number };
  p2Small: { x: number; y: number };
  p2Large: { x: number; y: number };
}

/**
 * Calculates the external tangent points connecting the target sample circle around the cursor (r1)
 * to the larger floating magnifier preview circle (r2).
 */
export function computeCalloutTangents(
  c1: { x: number; y: number },
  r1: number,
  c2: { x: number; y: number },
  r2: number,
): CalloutConeGeometry | null {
  const dx = c2.x - c1.x;
  const dy = c2.y - c1.y;
  const d = Math.hypot(dx, dy);
  if (d <= Math.abs(r2 - r1) || d === 0) return null;

  const theta = Math.atan2(dy, dx);
  const sinBeta = Math.max(-1, Math.min(1, (r2 - r1) / d));
  const beta = Math.asin(sinBeta);
  const a1 = theta + Math.PI / 2 - beta;
  const a2 = theta - Math.PI / 2 + beta;

  return {
    r1,
    r2,
    p1Small: { x: c1.x + r1 * Math.cos(a1), y: c1.y + r1 * Math.sin(a1) },
    p1Large: { x: c2.x + r2 * Math.cos(a1), y: c2.y + r2 * Math.sin(a1) },
    p2Small: { x: c1.x + r1 * Math.cos(a2), y: c1.y + r1 * Math.sin(a2) },
    p2Large: { x: c2.x + r2 * Math.cos(a2), y: c2.y + r2 * Math.sin(a2) },
  };
}

export interface MagnifierCallout {
  element: SVGSVGElement;
  /** Where the loupe goes: the best spot beside the pointer (see createLoupeAnchors). Given the
   * loupe's element, it glides it to a new spot between pointer moves. */
  place: (cursorX: number, cursorY: number, size: number, options?: LoupePlaceOptions) => { left: number; top: number };
  update: (cursorX: number, cursorY: number, magLeft: number, magTop: number, magSize: number, zoom: number) => void;
  show: () => void;
  hide: () => void;
  destroy: () => void;
}

/**
 * Creates the SVG callout spotlight overlay: a small circle around the cursor corresponding
 * to the exact area magnified, connected by dashed beam lines to the floating magnifier lens.
 */
export function createMagnifierCallout(container: HTMLElement = document.body): MagnifierCallout {
  const NS = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(NS, "svg") as SVGSVGElement;
  svg.setAttribute("class", "magnifier-callout");
  svg.setAttribute("aria-hidden", "true");
  svg.style.display = "none";

  const line1 = document.createElementNS(NS, "line") as SVGLineElement;
  line1.setAttribute("class", "magnifier-beam-line");

  const line2 = document.createElementNS(NS, "line") as SVGLineElement;
  line2.setAttribute("class", "magnifier-beam-line");

  const reticle = document.createElementNS(NS, "circle") as SVGCircleElement;
  reticle.setAttribute("class", "magnifier-reticle");

  svg.append(line1, line2, reticle);
  container.appendChild(svg);

  const anchors = createLoupeAnchors();
  /** The last spot drawn, to draw the callout again while the loupe glides. */
  let drawn: { cursorX: number; cursorY: number; magSize: number; zoom: number } | null = null;
  let frame = 0;

  /** Moves the loupe a frame further round to its new spot, and the callout with it. */
  const glide = (element: HTMLElement) => {
    frame = 0;
    if (svg.style.display === "none") return;
    const now = performance.now();
    const pos = anchors.positionAt(now);
    element.style.left = `${pos.left}px`;
    element.style.top = `${pos.top}px`;
    if (drawn) update(drawn.cursorX, drawn.cursorY, pos.left, pos.top, drawn.magSize, drawn.zoom);
    if (anchors.gliding(now)) frame = requestAnimationFrame(() => glide(element));
  };

  const update = (cursorX: number, cursorY: number, magLeft: number, magTop: number, magSize: number, zoom: number) => {
    drawn = { cursorX, cursorY, magSize, zoom };
    const magRadius = magSize / 2;
    const magCenterX = magLeft + magRadius;
    const magCenterY = magTop + magRadius;
    const sampleRadius = Math.max(8, magRadius / Math.max(1, zoom));

    reticle.setAttribute("cx", String(cursorX));
    reticle.setAttribute("cy", String(cursorY));
    reticle.setAttribute("r", String(sampleRadius));

    const tangents = computeCalloutTangents(
      { x: cursorX, y: cursorY },
      sampleRadius,
      { x: magCenterX, y: magCenterY },
      magRadius,
    );

    if (tangents) {
      const { p1Small, p1Large, p2Small, p2Large } = tangents;
      line1.setAttribute("x1", String(p1Small.x));
      line1.setAttribute("y1", String(p1Small.y));
      line1.setAttribute("x2", String(p1Large.x));
      line1.setAttribute("y2", String(p1Large.y));

      line2.setAttribute("x1", String(p2Small.x));
      line2.setAttribute("y1", String(p2Small.y));
      line2.setAttribute("x2", String(p2Large.x));
      line2.setAttribute("y2", String(p2Large.y));

      line1.style.display = "";
      line2.style.display = "";
    } else {
      line1.style.display = "none";
      line2.style.display = "none";
    }

    if (svg.style.display !== "block") svg.style.display = "block";
    // Only when it changes: it's called every frame while dragging.
    if (!document.body.classList.contains("magnifier-active")) document.body.classList.add("magnifier-active");
  };

  const stopGlide = () => {
    if (frame) cancelAnimationFrame(frame);
    frame = 0;
  };

  return {
    element: svg,
    place: (cursorX, cursorY, size, options = {}) => {
      const pos = anchors.place(cursorX, cursorY, size, options);
      stopGlide();
      const { element } = options;
      if (element && anchors.gliding(options.time ?? performance.now())) frame = requestAnimationFrame(() => glide(element));
      return pos;
    },
    update,
    show: () => {
      svg.style.display = "block";
      document.body.classList.add("magnifier-active");
    },
    hide: () => {
      stopGlide();
      drawn = null;
      anchors.reset();
      svg.style.display = "none";
      document.body.classList.remove("magnifier-active");
    },
    destroy: () => {
      stopGlide();
      document.body.classList.remove("magnifier-active");
      if (svg.parentElement) {
        svg.parentElement.removeChild(svg);
      }
    },
  };
}

/**
 * Draws the spot at (clientX, clientY) on `source`, `zoom` times bigger, into `target`: a loupe
 * `size` CSS pixels across. Past the edge of the source is white.
 */
export function drawMagnified(
  source: HTMLCanvasElement,
  target: HTMLCanvasElement,
  size: number,
  clientX: number,
  clientY: number,
  zoom: number,
) {
  const dpr = window.devicePixelRatio || 1;
  if (target.width !== size * dpr || target.height !== size * dpr) {
    target.width = size * dpr;
    target.height = size * dpr;
  }
  const ctx = target.getContext("2d");
  if (!ctx || source.width <= 0 || source.height <= 0) return;
  ctx.save();
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, target.width, target.height);

  const rect = source.getBoundingClientRect();
  const scaleX = source.width / rect.width;
  const scaleY = source.height / rect.height;
  const srcW = (size / zoom) * scaleX;
  const srcH = (size / zoom) * scaleY;
  let sx = (clientX - rect.left) * scaleX - srcW / 2;
  let sy = (clientY - rect.top) * scaleY - srcH / 2;
  let sw = srcW;
  let sh = srcH;
  let dx = 0;
  let dy = 0;
  let dw = target.width;
  let dh = target.height;

  // Only the part that's on the source: the rest stays white.
  if (sx < 0) {
    const diff = -sx;
    dx += (diff / sw) * dw;
    dw -= (diff / sw) * dw;
    sw -= diff;
    sx = 0;
  }
  if (sy < 0) {
    const diff = -sy;
    dy += (diff / sh) * dh;
    dh -= (diff / sh) * dh;
    sh -= diff;
    sy = 0;
  }
  if (sx + sw > source.width) {
    const diff = (sx + sw) - source.width;
    dw -= (diff / sw) * dw;
    sw -= diff;
  }
  if (sy + sh > source.height) {
    const diff = (sy + sh) - source.height;
    dh -= (diff / sh) * dh;
    sh -= diff;
  }
  if (sw > 0 && sh > 0 && dw > 0 && dh > 0) {
    ctx.drawImage(source, sx, sy, sw, sh, dx, dy, dw, dh);
  }
  ctx.restore();
}
