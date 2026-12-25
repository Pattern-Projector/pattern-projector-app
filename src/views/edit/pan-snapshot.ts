import paper from "paper";

/** How long after the last pan or zoom the pattern is drawn properly again. */
const SETTLE_MS = 150;
/** How long things stay still before the wider picture is drawn. */
const IDLE_MS = 100;
/** Most pixels the wider picture may have (memory is tight on phones and tablets). */
const MAX_WIDE_PIXELS = 6_000_000;
/** How far the wider picture reaches past each edge of the view, in screens. */
const WIDE_MARGIN = 1;
/** Once the view is this far (in screens) from the middle of the wider picture, a new one is drawn round it. */
const RECENTRE_AT = 0.4;
/** While panning past what the pictures show, the pattern is drawn properly at most this often. */
const REDRAW_WHILE_MOVING_MS = 80;
/** Drawing part of the picture again, dashed lines shorter than this (on screen) are dashed whole. */
const DASH_WHOLE_UNDER = 30_000;
/** Off-screen lines this close (in screen pixels) are still drawn, for their stroke. */
const CULL_MARGIN = 20;

/** The parts of paper.js this needs (not in its types). */
interface ViewInternals {
  _matrix: paper.Matrix;
  _pixelRatio: number;
  _context: CanvasRenderingContext2D | null | undefined;
  _needsUpdate: boolean;
  _project: paper.Project;
  update: () => boolean;
}
interface DrawParam {
  /** Where the canvas being drawn on starts, in the view (paper.js draws by it where it resets the transform). */
  offset?: paper.Point;
  pixelRatio?: number;
  clip?: boolean;
  dontStart?: boolean;
  dontFinish?: boolean;
  matrices: paper.Matrix[];
}
type PathDraw = (this: paper.Path, ctx: CanvasRenderingContext2D, param: DrawParam, viewMatrix: paper.Matrix, strokeMatrix?: paper.Matrix) => void;
type ProjectDraw = (ctx: CanvasRenderingContext2D, matrix: paper.Matrix, pixelRatio: number) => void;
type SetStyles = (ctx: CanvasRenderingContext2D, param: DrawParam, viewMatrix: paper.Matrix) => void;
type ItemDraw = (this: paper.Item, ctx: CanvasRenderingContext2D, param: DrawParam, parentStrokeMatrix?: paper.Matrix) => void;

// Where on the pattern is being drawn: lines outside it are skipped. Null draws everything.
let drawArea: paper.Rectangle | null = null;
/**
 * Dashed lines shorter than this on screen (in pixels, roughly) are dashed along their whole
 * length, as when drawn whole: drawn again in part of the picture, their dashes then meet the
 * ones around just as they were. Longer ones are only dashed near drawArea (see drawDashesInArea).
 */
let dashWholeUnder = 0;
let skipInstalled = false;

// The helpers on top of the pattern (the pen's points and dashed line, a line's handles) change
// far more often than the pattern, and paper.js draws everything again for any change: slow for
// a big pattern. So the pattern is drawn without them and kept as a picture; while only they
// change, that picture is put back and just they are drawn over it.
/** Left out of this drawing (the helpers on top, while the pattern's picture is taken). */
let leaveOut: Set<paper.Item> | null = null;
/** The only things drawn in this drawing (the helpers on top, over the pattern's picture). */
let drawOnly: Set<paper.Item> | null = null;
/** The layer the helpers on top are in: gone through to reach them. */
let drawOnlyThrough: paper.Item | null = null;
let insideDrawOnly = 0;

/** The parts of an item this needs (not in paper.js's types). */
interface ItemInternals {
  _data?: { isHelper?: boolean };
  _parent: paper.Item | null;
  _project: paper.Project;
  _blendMode?: string;
  _opacity?: number;
  _visible?: boolean;
  isInserted: () => boolean;
}
const internals = (item: paper.Item) => item as unknown as ItemInternals;
const isHelper = (item: paper.Item) => !!internals(item)._data?.isHelper;

/** The line being drawn with the pen: each point changes it, so, like the helpers, it's drawn
 * over the pattern's picture while it's on top, not the whole pattern again for each point. */
let beingDrawn: paper.Item | null = null;
export function setBeingDrawn(item: paper.Item | null) {
  beingDrawn = item;
}

// Single reusable offscreen canvas for viewport/tile-clamped container blending.
let sharedBlendCanvas: HTMLCanvasElement | null = null;
let blendDepth = 0;
let activeTileRect: { x: number; y: number; width: number; height: number } | null = null;

function releaseSharedBlendCanvas() {
  if (sharedBlendCanvas) {
    sharedBlendCanvas.width = 0;
    sharedBlendCanvas.height = 0;
  }
}

/** What's changed in a project since its pattern's picture was taken. */
interface ChangeTracker {
  /** Something in the picture changed: it has to be taken again. */
  stale: boolean;
  /** Added since the last drawing, so not in any picture yet. */
  added: Set<paper.Item>;
  /** Changed since the last drawing. */
  changed: Set<paper.Item>;
  /** The helpers drawn on top in the last drawing, so not in the picture. */
  onTop: Set<paper.Item>;
  /** Where on the pattern what's changed or gone was in the picture: drawn again there. */
  areas: paper.Rectangle[];
  /** Changed since the last drawing, with where they were noted in areas. */
  noted: Set<paper.Item>;
}
const trackers = new Map<paper.Project, ChangeTracker>();
/** More changes than this between two drawings aren't looked through: the picture is retaken. */
const MAX_TRACKED = 2000;

/** paper.js's bounds as it last worked them out (not in its types). */
interface BoundsInternals {
  _bounds?: Record<string, { rect: paper.Rectangle; internal?: boolean }>;
  _matrix: paper.Matrix;
}

/** Whether everything the item is in draws in the pattern's own coordinates. */
function inPatternSpace(item: paper.Item): boolean {
  for (let i = internals(item)._parent; i; i = internals(i)._parent) {
    if (!(i as unknown as BoundsInternals)._matrix.isIdentity()) return false;
  }
  return true;
}

/** Where the item is on the pattern now; null if that can't be said simply. */
function areaNow(item: paper.Item): paper.Rectangle | null {
  return inPatternSpace(item) ? item.bounds.clone() : null;
}

/**
 * Where the item was on the pattern when its bounds were last worked out (drawing works them out
 * for everything drawn), from what paper.js keeps until it hears of a change; or where what it's
 * in was, which covers it. Null if neither is known.
 */
function areaBefore(item: paper.Item): paper.Rectangle | null {
  for (let i: paper.Item | null = item; i && i.className !== "Layer"; i = internals(i)._parent) {
    const cached = (i as unknown as BoundsInternals)._bounds;
    if (!cached) continue;
    for (const key in cached) {
      if (!cached[key].internal) return inPatternSpace(i) ? cached[key].rect.clone() : null;
    }
  }
  return null;
}

/**
 * Notes where an item in the picture was, before it changes or is taken out; the picture's
 * retaken if that's not known. `still`: it hasn't moved yet, so where it is now will do.
 */
function noteArea(tracker: ChangeTracker, item: paper.Item, still: boolean) {
  // (What it's in, noted, covers it.)
  if (tracker.stale || isWithin(item, tracker.noted)) return;
  if (isWithin(item, tracker.onTop) || isWithin(item, tracker.added)) return;
  // paper.js forgets where an item was when one beside it changes too. Unchanged since it was
  // drawn: where it is is where it was.
  const area = areaBefore(item) ?? (still && !isWithin(item, tracker.changed) ? areaNow(item) : null);
  if (!area || tracker.areas.length >= MAX_TRACKED) {
    tracker.stale = true;
    return;
  }
  tracker.areas.push(area);
  tracker.noted.add(item);
}

/** Whether the item, or something it's in, is one of these. */
function isWithin(item: paper.Item, set: Set<paper.Item>): boolean {
  for (let i: paper.Item | null = item; i; i = internals(i)._parent) {
    if (set.has(i)) return true;
  }
  return false;
}

/**
 * Runs fn, which takes things out of the project and puts them back just where they were (as
 * saving a step in the history does): the pattern's picture is still right after it.
 */
export function asItWas<T>(project: paper.Project, fn: () => T): T {
  const tracker = trackers.get(project);
  if (!tracker) return fn();
  const stale = tracker.stale;
  const added = new Set(tracker.added);
  const changed = new Set(tracker.changed);
  const areas = tracker.areas.slice();
  const noted = new Set(tracker.noted);
  try {
    return fn();
  } finally {
    tracker.stale = stale;
    tracker.added = added;
    tracker.changed = changed;
    tracker.areas = areas;
    tracker.noted = noted;
  }
}

/** paper.js's methods that change tracking goes round (not in its types). */
interface TrackedMethods {
  insertChildren: (this: paper.Item, index: number, items: paper.Item[]) => paper.Item[] | null;
  _remove: (this: paper.Item, notifySelf: boolean, notifyParent: boolean) => boolean;
  _changed: (this: paper.Item, flags: number) => void;
  transform: (this: paper.Item, matrix: paper.Matrix | null, ...rest: unknown[]) => paper.Item;
}

/**
 * Puts a wrapper round a method everywhere paper.js has its own version of it. The versions of
 * paths and groups call the plain item's one directly, not the wrapped one, so wrapping only that
 * would miss them (and wrapping them all still tells of each call once).
 */
function wrapEverywhere<K extends keyof TrackedMethods>(name: K, wrap: (method: TrackedMethods[K]) => TrackedMethods[K]) {
  for (const type of [paper.Item, paper.Group, paper.Layer, paper.Shape, paper.Raster, paper.SymbolItem, paper.PathItem, paper.Path, paper.CompoundPath, paper.TextItem, paper.PointText]) {
    const proto = type.prototype as unknown as TrackedMethods;
    if (Object.prototype.hasOwnProperty.call(proto, name)) proto[name] = wrap(proto[name]);
  }
}

let trackingInstalled = false;
/** Notes what's added to and removed from a tracked project (paper.js only says where), and where what changes was. */
function installChangeTracking() {
  if (trackingInstalled) return;
  trackingInstalled = true;
  wrapEverywhere("insertChildren", (insertChildren) => function (index, items) {
    const inserted = insertChildren.call(this, index, items);
    const tracker = trackers.get(internals(this)._project);
    if (tracker && !tracker.stale && inserted) {
      for (const item of inserted) tracker.added.add(item);
      if (tracker.added.size > MAX_TRACKED) tracker.stale = true;
    }
    return inserted;
  });
  /** Notes where an item was, if it's in a tracked project and still counted in its picture. */
  const note = (item: paper.Item, still: boolean) => {
    const tracker = trackers.get(internals(item)._project);
    if (tracker && !tracker.stale && internals(item).isInserted()) noteArea(tracker, item, still);
  };
  wrapEverywhere("_remove", (remove) => function (notifySelf, notifyParent) {
    // Taken out of the picture, unless it was never in it (a helper on top, or not drawn yet):
    // drawn again where it was.
    note(this, true);
    return remove.call(this, notifySelf, notifyParent);
  });
  // Before it's moved: it's told of as changed only after.
  wrapEverywhere("transform", (transform) => function (matrix, ...rest) {
    if (matrix && !matrix.isIdentity()) note(this, true);
    return transform.call(this, matrix, ...rest);
  });
  // Before paper.js forgets where a changed item was (it does as it hears of the change).
  wrapEverywhere("_changed", (changed) => function (flags) {
    // 1: how it looks. 2: what's in it (noted as things are added and removed). It's where it was
    // unless its geometry changed (8); showing or hiding it counts as that, but as an attribute (256) too.
    if (flags & 1 && !(flags & 2)) note(this, !(flags & 8) || !!(flags & 256));
    return changed.call(this, flags);
  });
}

/**
 * The helpers drawn after everything else: whole helper layers on top, and the helpers at the
 * end of the top layer of the pattern. Drawn apart, they look the same as drawn in turn.
 */
function helpersOnTop(project: paper.Project): { items: Set<paper.Item>; through: paper.Item | null } {
  const items = new Set<paper.Item>();
  let through: paper.Item | null = null;
  const layers = project.layers;
  for (let i = layers.length - 1; i >= 0; i--) {
    const layer = layers[i];
    if (!layer.visible) continue;
    if (isHelper(layer)) {
      items.add(layer);
      continue;
    }
    // A see-through, clipped, or blended layer: helpers on top of a blended layer can still be drawn
    // separately over the composited result (leaveOut skips them during the layer's blend pass).
    if (layer.opacity === 1 && !layer.clipped) {
      const children = layer.children;
      // The line being drawn too, under them, only where drawing it on its own over the picture
      // looks just the same: not in a layer that's blended as a whole.
      const blended = !!layer.blendMode && layer.blendMode !== "normal";
      for (let j = children.length - 1; j >= 0 && (isHelper(children[j]) || (children[j] === beingDrawn && !blended)); j--) {
        items.add(children[j]);
        through = layer;
      }
    }
    break;
  }
  return { items, through };
}

/** Makes paper.js skip lines outside drawArea, which it otherwise draws every time. */
function installSkipOffscreen() {
  if (skipInstalled) return;
  skipInstalled = true;

  // Let CompoundPath and PointText composite natively when they don't have both fill and stroke,
  // avoiding per-item offscreen canvas allocations when a blend mode is used on shapes.
  for (const Ctor of [paper.CompoundPath, paper.PointText]) {
    const proto = Ctor?.prototype as unknown as {
      _canComposite?: (this: paper.Item) => boolean;
      hasFill: () => boolean;
      hasStroke: () => boolean;
    };
    if (proto && !Object.prototype.hasOwnProperty.call(proto, "_canComposite")) {
      proto._canComposite = function () {
        return !(this.hasFill() && this.hasStroke());
      };
    }
  }

  const proto = paper.Item.prototype as unknown as { draw: ItemDraw };
  const draw = proto.draw;
  proto.draw = function (ctx, param, parentStrokeMatrix) {
    if (leaveOut && leaveOut.has(this)) return;
    if (drawOnly && insideDrawOnly === 0) {
      if (drawOnly.has(this)) {
        insideDrawOnly++;
        try {
          draw.call(this, ctx, param, parentStrokeMatrix);
        } finally {
          insideDrawOnly--;
        }
        return;
      }
      if (this !== drawOnlyThrough) return;
    }
    if (drawArea && !param.clip && this.parent && this.parent.className !== "CompoundPath") {
      // Only where the item's bounds are in the pattern's own coordinates.
      const parentMatrix = param.matrices[param.matrices.length - 1];
      if (parentMatrix.isIdentity() && !this.bounds.intersects(drawArea)) return;
    }

    // Composite blended Layers/Groups in a single viewport/tile-clamped pass so children render
    // directly with source-over and offscreen culling instead of allocating per-item canvases.
    const itemInt = internals(this);
    const blendMode = itemInt._blendMode;
    const opacity = itemInt._opacity ?? 1;
    const isContainer = this.className === "Layer" || this.className === "Group";
    if (
      isContainer &&
      itemInt._visible !== false &&
      opacity > 0 &&
      blendMode &&
      blendMode !== "normal" &&
      !param.clip &&
      !param.dontStart &&
      insideDrawOnly === 0 &&
      ctx?.canvas?.width > 0 &&
      ctx?.canvas?.height > 0 &&
      typeof ctx.getTransform === "function"
    ) {
      const cw = ctx.canvas.width;
      const ch = ctx.canvas.height;
      // Only where it's being drawn: a tile, or the part drawn again. (Blended inside another
      // blend, what's drawn is all of that one's canvas, already only as big as its part.)
      const tile = blendDepth === 0 ? activeTileRect : null;
      const cx = tile ? Math.max(0, Math.floor(tile.x)) : 0;
      const cy = tile ? Math.max(0, Math.floor(tile.y)) : 0;
      const cwidth = tile ? Math.min(cw - cx, Math.ceil(tile.width)) : cw;
      const cheight = tile ? Math.min(ch - cy, Math.ceil(tile.height)) : ch;
      if (cwidth > 0 && cheight > 0) {
        // That part's drawn at the corner of a canvas just big enough for it (the shared one only
        // ever grows, so it isn't made again for each).
        let offCanvas: HTMLCanvasElement;
        if (blendDepth === 0) {
          if (!sharedBlendCanvas) sharedBlendCanvas = document.createElement("canvas");
          offCanvas = sharedBlendCanvas;
          if (offCanvas.width < cwidth) offCanvas.width = cwidth;
          if (offCanvas.height < cheight) offCanvas.height = cheight;
        } else {
          offCanvas = document.createElement("canvas");
          offCanvas.width = cwidth;
          offCanvas.height = cheight;
        }
        const bctx = offCanvas.getContext("2d");
        if (bctx) {
          bctx.save();
          bctx.setTransform(1, 0, 0, 1, 0, 0);
          bctx.clearRect(0, 0, cwidth, cheight);
          const t = ctx.getTransform();
          bctx.setTransform(t.a, t.b, t.c, t.d, t.e - cx, t.f - cy);

          const savedBlend = itemInt._blendMode;
          const savedOpacity = itemInt._opacity;
          itemInt._blendMode = "normal";
          itemInt._opacity = 1;
          // paper.js also places some things by where the canvas starts (lines whose width
          // doesn't zoom, and things it blends itself), so it's told it starts that much further on.
          const savedOffset = param.offset;
          if (cx || cy) {
            const ratio = param.pixelRatio || 1;
            param.offset = new paper.Point((savedOffset?.x ?? 0) + cx / ratio, (savedOffset?.y ?? 0) + cy / ratio);
          }
          blendDepth++;
          try {
            draw.call(this, bctx, param, parentStrokeMatrix);
          } finally {
            blendDepth--;
            param.offset = savedOffset;
            itemInt._blendMode = savedBlend;
            itemInt._opacity = savedOpacity;
            bctx.restore();
          }

          ctx.save();
          ctx.setTransform(1, 0, 0, 1, 0, 0);
          ctx.globalAlpha = Math.max(0, Math.min(1, opacity));
          ctx.globalCompositeOperation = blendMode as GlobalCompositeOperation;
          ctx.drawImage(offCanvas, 0, 0, cwidth, cheight, cx, cy, cwidth, cheight);
          ctx.restore();
          if (blendDepth > 0) {
            offCanvas.width = 0;
            offCanvas.height = 0;
          }
          return;
        }
        if (blendDepth > 0) {
          offCanvas.width = 0;
          offCanvas.height = 0;
        }
      }
    }

    draw.call(this, ctx, param, parentStrokeMatrix);
  };

  // A dashed line is dashed along its whole length, even the part off screen: slow for long
  // outlines when zoomed in. Only the parts near drawArea are drawn, each starting where the
  // dashes would be at that point.
  const pathProto = paper.Path.prototype as unknown as { _draw: PathDraw };
  const pathDraw = pathProto._draw;
  pathProto._draw = function (ctx, param, viewMatrix, strokeMatrix) {
    if (!drawArea || (dashWholeUnder && onScreenSize(this, viewMatrix) < dashWholeUnder) || param.dontStart || param.dontFinish || param.clip || !drawDashesInArea(this, drawArea, ctx, param, viewMatrix, strokeMatrix)) {
      pathDraw.call(this, ctx, param, viewMatrix, strokeMatrix);
    }
  };
}

/** About how far round the line's bounds is, on screen. */
function onScreenSize(path: paper.Path, viewMatrix: paper.Matrix): number {
  const b = path.bounds;
  const m = viewMatrix;
  const scale = m ? Math.sqrt(Math.abs(m.a * m.d - m.b * m.c)) : 1;
  return 2 * (b.width + b.height) * scale;
}

/** Draws the parts of a dashed line near area; false if it should be drawn as usual. */
function drawDashesInArea(
  path: paper.Path,
  area: paper.Rectangle,
  ctx: CanvasRenderingContext2D,
  param: DrawParam,
  viewMatrix: paper.Matrix,
  strokeMatrix: paper.Matrix | undefined,
): boolean {
  const style = path.style;
  if (path.hasFill() || !path.hasStroke() || !style.dashArray?.length) return false;
  // Only where the line's own coordinates are the pattern's, and it isn't all in the area.
  if (!param.matrices[param.matrices.length - 1].isIdentity() || area.contains(path.bounds)) return false;
  const m = strokeMatrix;
  // Dashes are in screen pixels when the stroke doesn't scale with zoom.
  const scale = m ? Math.sqrt(Math.abs(m.a * m.d - m.b * m.c)) : 1;
  (path as unknown as { _setStyles: SetStyles })._setStyles(ctx, param, viewMatrix);
  let along = 0;
  let drawing = false;
  for (const curve of path.curves) {
    if (curve.bounds.intersects(area)) {
      const [x1, y1, h1x, h1y, h2x, h2y, x2, y2] = (curve as unknown as { getValues: (m?: paper.Matrix) => number[] }).getValues(m);
      if (!drawing) {
        ctx.beginPath();
        ctx.lineDashOffset = style.dashOffset + along * scale;
        ctx.moveTo(x1, y1);
        drawing = true;
      }
      ctx.bezierCurveTo(h1x, h1y, h2x, h2y, x2, y2);
    } else if (drawing) {
      ctx.stroke();
      drawing = false;
    }
    along += curve.length;
  }
  if (drawing) ctx.stroke();
  return true;
}

/** Draws the pattern with only what's in area. */
function withDrawArea(area: paper.Rectangle, draw: () => void) {
  drawArea = area;
  try {
    draw();
  } finally {
    drawArea = null;
  }
}

/** A picture of the pattern and where the view was when it was taken. */
interface Picture {
  canvas: HTMLCanvasElement;
  /** From the pattern to the picture's own coordinates, in screen pixels. */
  matrix: paper.Matrix;
  /** Pixels per screen pixel. */
  ratio: number;
}

interface PanSnapshot {
  /** Call just before the view pans or zooms: shows a picture of the canvas moved along. */
  beforeMove: () => void;
  /** Draws the pattern properly now, e.g. when it's changed. */
  stop: () => void;
  destroy: () => void;
}

/**
 * While the canvas is panned or zoomed, shows a picture of it moved along instead of drawing the
 * whole pattern again every frame, which is slow for big patterns. Under it is a wider, softer
 * picture drawn while things are still, so what's panned into view isn't blank. When the
 * panning settles, the pattern is drawn properly.
 */
export function createPanSnapshot(view: paper.View): PanSnapshot {
  installSkipOffscreen();
  installChangeTracking();
  const v = view as unknown as ViewInternals;
  const paperUpdate = v.update;

  // The pattern without the helpers on top, as last drawn (see leaveOut).
  const pattern: Picture = { canvas: document.createElement("canvas"), matrix: new paper.Matrix(), ratio: 0 };
  const tracker: ChangeTracker = { stale: true, added: new Set(), changed: new Set(), onTop: new Set(), areas: [], noted: new Set() };
  const project = v._project as unknown as { _changed: (flags: number, item?: paper.Item) => void } | undefined;
  const projectChanged = project?._changed;
  if (project && projectChanged) {
    trackers.set(v._project, tracker);
    project._changed = function (flags, item) {
      projectChanged.call(this, flags, item);
      // 1: how it looks. 2: what's in it, which is noted as things are added and removed.
      if (!(flags & 1) || tracker.stale || flags & 2) return;
      if (!item || tracker.changed.size >= MAX_TRACKED) tracker.stale = true;
      else tracker.changed.add(item);
    };
  }

  const sharp: Picture = { canvas: document.createElement("canvas"), matrix: new paper.Matrix(), ratio: 1 };
  // The wider picture, and the one being drawn (swapped in when it's done).
  let wide: Picture | null = null;
  let building: Picture | null = null;
  /** Where the wider picture's out of date, to be drawn again there once things are still. */
  let wideOutOfDate: paper.Rectangle | null = null;
  let patchTimer = 0;
  let buildTimer = 0;
  let idleTimer = 0;
  let moving = false;
  let settleTimer = 0;

  const drawPicture = (ctx: CanvasRenderingContext2D, pic: Picture, x: number, y: number, w: number, h: number) => {
    const r = v._pixelRatio;
    // From where things were in the picture to where they are now.
    const m = v._matrix.appended(pic.matrix.inverted());
    ctx.setTransform(r * m.a, r * m.b, r * m.c, r * m.d, r * m.tx, r * m.ty);
    ctx.drawImage(pic.canvas, x, y, w, h);
  };

  /** Whether a picture covers the whole view where it is now. */
  const covers = (pic: Picture): boolean => {
    const size = view.viewSize;
    // The view's corners go back to the pattern, then into the picture.
    const back = v._matrix.inverted();
    const w = pic.canvas.width / pic.ratio;
    const h = pic.canvas.height / pic.ratio;
    return [
      [0, 0],
      [size.width, 0],
      [0, size.height],
      [size.width, size.height],
    ].every(([x, y]) => {
      const p = pic.matrix.transform(back.transform(new paper.Point(x, y)));
      return p.x >= -1 && p.y >= -1 && p.x <= w + 1 && p.y <= h + 1;
    });
  };

  let lastRedrawAt = 0;

  /** Draws the pattern properly while still moving, and takes that as the picture to move along. */
  const redrawWhileMoving = (): boolean => {
    v._needsUpdate = true;
    const drew = drawProperly();
    lastRedrawAt = performance.now();
    const canvas = v._context?.canvas;
    if (drew && canvas?.width && canvas?.height) {
      sharp.canvas.width = canvas.width;
      sharp.canvas.height = canvas.height;
      sharp.canvas.getContext("2d")?.drawImage(canvas, 0, 0);
      sharp.matrix = v._matrix.clone();
      sharp.ratio = v._pixelRatio;
    }
    return drew;
  };

  const drawMoving = (): boolean => {
    if (!v._needsUpdate) return false;
    const ctx = v._context;
    if (!ctx) return false;
    // Panned further than the pictures reach: blank where they end. Draw the pattern for real
    // now and then, so it's there while you pan, not only after you stop.
    if (!covers(sharp) && !(wide && covers(wide)) && performance.now() - lastRedrawAt > REDRAW_WHILE_MOVING_MS) {
      return redrawWhileMoving();
    }
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, ctx.canvas.width, ctx.canvas.height);
    if (wide) {
      const w = wide.canvas.width / wide.ratio;
      const h = wide.canvas.height / wide.ratio;
      drawPicture(ctx, wide, 0, 0, w, h);
    }
    drawPicture(ctx, sharp, 0, 0, sharp.canvas.width / sharp.ratio, sharp.canvas.height / sharp.ratio);
    ctx.restore();
    v._needsUpdate = false;
    // Keep a wider picture ahead of the view, drawn between frames.
    refillWide();
    return true;
  };

  /**
   * What was drawn on top and isn't now, to be drawn onto the pattern's picture: the line that was
   * being drawn, once it's finished, still the last thing in the top layer under the helpers.
   * Null when nothing's left the top; undefined when something has that can't be drawn like that.
   */
  const settledOnTop = (top: { items: Set<paper.Item>; through: paper.Item | null }): Set<paper.Item> | null | undefined => {
    const left = new Set<paper.Item>();
    for (const item of tracker.onTop) if (!top.items.has(item) && internals(item).isInserted()) left.add(item);
    if (left.size === 0) return null;
    const layer = left.values().next().value!.parent as paper.Layer | null;
    if (!layer || layer.className !== "Layer" || (top.through && top.through !== layer)) return undefined;
    // The top layer (under any layers of helpers), as helpersOnTop goes through them.
    if (layer !== v._project.layers.findLast((l) => l.visible && !isHelper(l))) return undefined;
    if (layer.opacity !== 1 || layer.clipped || (layer.blendMode && layer.blendMode !== "normal")) return undefined;
    const children = layer.children;
    let j = children.length - 1;
    while (j >= 0 && top.items.has(children[j])) j--;
    for (let k = 0; k < left.size; k++, j--) if (j < 0 || !left.has(children[j])) return undefined;
    return left;
  };

  /** Whether the pattern's picture is still right: only helpers on top have changed. */
  const patternUnchanged = (top: Set<paper.Item>, canvas: HTMLCanvasElement, settled: Set<paper.Item> | null = null): boolean => {
    if (tracker.stale || !pattern.ratio || tracker.areas.length) return false;
    if (pattern.canvas.width !== canvas.width || pattern.canvas.height !== canvas.height) return false;
    if (pattern.ratio !== v._pixelRatio || !pattern.matrix.equals(v._matrix)) return false;
    // A helper on top that's in the picture (it wasn't on top, or a helper, when it was taken).
    for (const item of top) {
      if (!tracker.onTop.has(item) && !tracker.added.has(item)) return false;
    }
    // What was drawn on top and isn't now (the line once it's finished): the picture hasn't got
    // it, unless it's about to be drawn onto it.
    for (const item of tracker.onTop) {
      if (!top.has(item) && internals(item).isInserted() && !settled?.has(item)) return false;
    }
    for (const set of [tracker.added, tracker.changed]) {
      for (const item of set) {
        if (internals(item).isInserted() && !isWithin(item, top) && !(settled && isWithin(item, settled))) return false;
      }
    }
    return true;
  };

  /**
   * Where on the pattern the picture's out of date, when only some of it is: where what changed,
   * went or came was and is. Null when all of it has to be drawn again.
   */
  const outOfDate = (top: Set<paper.Item>, canvas: HTMLCanvasElement): paper.Rectangle | null => {
    if (tracker.stale || !pattern.ratio) return null;
    if (pattern.canvas.width !== canvas.width || pattern.canvas.height !== canvas.height) return null;
    if (pattern.ratio !== v._pixelRatio || !pattern.matrix.equals(v._matrix)) return null;
    let area: paper.Rectangle | null = null;
    const add = (rect: paper.Rectangle | null): boolean => {
      if (!rect) return false;
      area = area ? area.unite(rect) : rect;
      return true;
    };
    for (const rect of tracker.areas) add(rect);
    // On top now, but drawn in the picture (it wasn't on top, or a helper, when that was taken).
    for (const item of top) {
      if (!tracker.onTop.has(item) && !tracker.added.has(item) && !add(areaBefore(item) ?? areaNow(item))) return null;
    }
    // Drawn on top before, so not in the picture: in it from now on (the line once it's finished).
    for (const item of tracker.onTop) {
      if (!top.has(item) && internals(item).isInserted() && !add(areaNow(item))) return null;
    }
    // Where what's changed or come is now.
    for (const set of [tracker.added, tracker.changed]) {
      for (const item of set) {
        if (internals(item).isInserted() && !isWithin(item, top) && !add(areaNow(item))) return null;
      }
    }
    return area;
  };

  /**
   * The pattern drawn again where it's out of date, in a picture (`ctx`, drawn from the pattern
   * by `matrix` and `ratio`), cleared there first. False if that's most of it: it's quicker drawn
   * whole.
   */
  const redrawWithin = (ctx: CanvasRenderingContext2D, matrix: paper.Matrix, ratio: number, area: paper.Rectangle, leave: Set<paper.Item> | null, most = 0.6): boolean => {
    const canvas = ctx.canvas;
    // Strokes reach past what's drawn as far as culling allows for.
    const zoom = Math.sqrt(Math.abs(matrix.a * matrix.d - matrix.b * matrix.c)) || 1;
    const pad = area.expand((CULL_MARGIN * 2) / zoom);
    const corners = [pad.topLeft, pad.topRight, pad.bottomLeft, pad.bottomRight].map((p) => matrix.transform(p));
    const x0 = Math.max(0, Math.floor(Math.min(...corners.map((p) => p.x)) * ratio));
    const y0 = Math.max(0, Math.floor(Math.min(...corners.map((p) => p.y)) * ratio));
    const x1 = Math.min(canvas.width, Math.ceil(Math.max(...corners.map((p) => p.x)) * ratio));
    const y1 = Math.min(canvas.height, Math.ceil(Math.max(...corners.map((p) => p.y)) * ratio));
    if (x1 <= x0 || y1 <= y0) return true;
    if ((x1 - x0) * (y1 - y0) > most * canvas.width * canvas.height) return false;
    // What's drawn: anything near the cleared part (its stroke may reach into it).
    const back = matrix.inverted();
    const shown = [
      [x0, y0],
      [x1, y0],
      [x0, y1],
      [x1, y1],
    ].map(([x, y]) => back.transform(new paper.Point(x / ratio, y / ratio)));
    const near = new paper.Rectangle(shown[0], shown[3]).include(shown[1]).include(shown[2]).expand(CULL_MARGIN / zoom);
    ctx.save();
    ctx.globalCompositeOperation = "source-over";
    ctx.globalAlpha = 1;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(x0, y0, x1 - x0, y1 - y0);
    ctx.beginPath();
    ctx.rect(x0, y0, x1 - x0, y1 - y0);
    ctx.clip();
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    leaveOut = leave && leave.size ? leave : null;
    activeTileRect = { x: x0, y: y0, width: x1 - x0, height: y1 - y0 };
    dashWholeUnder = DASH_WHOLE_UNDER;
    try {
      withDrawArea(near, () => {
        (v._project as unknown as { draw: ProjectDraw }).draw(ctx, matrix, ratio);
      });
    } finally {
      leaveOut = null;
      activeTileRect = null;
      dashWholeUnder = 0;
      ctx.restore();
    }
    return true;
  };

  /** Where the last drawing drew the pattern again, when it was only some of it. */
  let redrewArea: paper.Rectangle | null = null;
  /** How often the pattern was drawn again in part and whole (for tests). */
  const redraws = { part: 0, whole: 0 };
  (view as unknown as { _redraws: typeof redraws })._redraws = redraws;

  /** Draws just the helpers on top, over what's on the canvas. */
  const drawOnTop = (top: { items: Set<paper.Item>; through: paper.Item | null }, area: paper.Rectangle) => {
    if (top.items.size === 0) return;
    drawOnly = top.items;
    drawOnlyThrough = top.through;
    try {
      withDrawArea(area, () => {
        (v._project as unknown as { draw: ProjectDraw }).draw(v._context!, v._matrix, v._pixelRatio);
      });
    } finally {
      drawOnly = null;
      drawOnlyThrough = null;
    }
  };

  /** Whether the last drawing drew the pattern itself (not just the helpers over its picture). */
  let drewPattern = false;

  /** paper.js's drawing, with off-screen lines skipped and the pattern drawn only when it's changed. */
  const drawProperly = (): boolean => {
    if (!v._needsUpdate) return false;
    drewPattern = true;
    redrewArea = null;
    const area = view.bounds.expand(CULL_MARGIN / view.zoom);
    const ctx = v._context;
    const canvas = ctx?.canvas;
    let drew = false;
    if (!canvas || !canvas.width || !canvas.height || !v._project || !projectChanged) {
      withDrawArea(area, () => {
        drew = paperUpdate.call(v);
      });
      return drew;
    }

    const top = helpersOnTop(v._project);
    // (undefined: something left the top that can't just be drawn onto the picture.)
    const settled = settledOnTop(top);
    if (settled !== undefined && patternUnchanged(top.items, canvas, settled)) {
      ctx!.save();
      ctx!.setTransform(1, 0, 0, 1, 0, 0);
      ctx!.globalCompositeOperation = "copy";
      ctx!.drawImage(pattern.canvas, 0, 0);
      ctx!.restore();
      v._needsUpdate = false;
      drewPattern = false;
      drew = true;
      if (settled) {
        // Drawn onto the pattern's picture, which is then taken with it.
        drawOnTop({ items: settled, through: settled.values().next().value!.parent }, area);
        const pctx = pattern.canvas.getContext("2d");
        if (pctx) {
          pctx.globalCompositeOperation = "copy";
          pctx.drawImage(canvas, 0, 0);
        } else {
          pattern.ratio = 0;
        }
        drewPattern = true;
      }
    } else if (redrawPart(top.items, canvas)) {
      drew = true;
      redraws.part++;
    } else {
      redraws.whole++;
      leaveOut = top.items.size ? top.items : null;
      try {
        withDrawArea(area, () => {
          drew = paperUpdate.call(v);
        });
      } finally {
        leaveOut = null;
      }
      if (!drew) return false;
      if (pattern.canvas.width !== canvas.width) pattern.canvas.width = canvas.width;
      if (pattern.canvas.height !== canvas.height) pattern.canvas.height = canvas.height;
      const pctx = pattern.canvas.getContext("2d");
      if (pctx) {
        pctx.globalCompositeOperation = "copy";
        pctx.drawImage(canvas, 0, 0);
        pattern.matrix = v._matrix.clone();
        pattern.ratio = v._pixelRatio;
      } else {
        pattern.ratio = 0;
      }
    }
    drawOnTop(top, area);
    tracker.stale = false;
    tracker.added.clear();
    tracker.changed.clear();
    tracker.areas = [];
    tracker.noted.clear();
    tracker.onTop = top.items;
    return drew;
  };

  /**
   * The pattern's picture drawn again only where it's out of date, then put on the canvas. False,
   * having drawn nothing, if all or most of it has to be drawn again.
   */
  const redrawPart = (top: Set<paper.Item>, canvas: HTMLCanvasElement): boolean => {
    const changedArea = outOfDate(top, canvas);
    const pctx = changedArea && pattern.canvas.getContext("2d");
    if (!changedArea || !pctx) return false;
    if (!redrawWithin(pctx, v._matrix, v._pixelRatio, changedArea, top)) return false;
    const ctx = v._context!;
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalCompositeOperation = "copy";
    ctx.drawImage(pattern.canvas, 0, 0);
    ctx.restore();
    v._needsUpdate = false;
    redrewArea = changedArea;
    return true;
  };

  const cancelBuild = () => {
    clearTimeout(buildTimer);
    clearTimeout(idleTimer);
    building = null;
  };

  /**
   * Draws the wider picture around the view, a tile at a time between frames. It's drawn from the
   * pattern itself, not from the screen, so it carries on while the view pans; only when the view
   * is still is the middle copied from the screen, which is quicker.
   */
  const buildWide = () => {
    cancelBuild();
    const ctx = v._context;
    const size = view.viewSize;
    if (!size.width || !size.height || !ctx?.canvas?.width) return;
    const copyMiddle = !moving && !v._needsUpdate;
    const mx = size.width * WIDE_MARGIN;
    const my = size.height * WIDE_MARGIN;
    const w = size.width + mx * 2;
    const h = size.height + my * 2;
    const ratio = Math.min(1, v._pixelRatio, Math.sqrt(MAX_WIDE_PIXELS / (w * h)));
    const canvas = document.createElement("canvas");
    canvas.width = Math.ceil(w * ratio);
    canvas.height = Math.ceil(h * ratio);
    const pic: Picture = { canvas, matrix: new paper.Matrix().translate(mx, my).append(v._matrix), ratio };
    const bctx = canvas.getContext("2d");
    if (!bctx) return;
    // Tiles the size of the view, the middle one first, then the ones touching it.
    const across = WIDE_MARGIN * 2 + 1;
    const tiles: paper.Rectangle[] = [];
    const order: [number, number][] = [];
    for (let row = 0; row < across; row++) for (let col = 0; col < across; col++) order.push([col, row]);
    order.sort(([c1, r1], [c2, r2]) => Math.abs(c1 - WIDE_MARGIN) + Math.abs(r1 - WIDE_MARGIN) - (Math.abs(c2 - WIDE_MARGIN) + Math.abs(r2 - WIDE_MARGIN)));
    for (const [col, row] of order) {
      if (copyMiddle && col === WIDE_MARGIN && row === WIDE_MARGIN) continue;
      tiles.push(new paper.Rectangle(col * size.width, row * size.height, size.width, size.height));
    }
    if (copyMiddle) bctx.drawImage(ctx.canvas, mx * ratio, my * ratio, size.width * ratio, size.height * ratio);
    building = pic;
    const toPattern = pic.matrix.inverted();
    const next = () => {
      if (building !== pic) return;
      const tile = tiles.shift();
      if (!tile) {
        wide = pic;
        building = null;
        return;
      }
      const project = v._project;
      const t0 = performance.now();
      if (project) {
        bctx.save();
        bctx.setTransform(ratio, 0, 0, ratio, 0, 0);
        bctx.beginPath();
        bctx.rect(tile.x, tile.y, tile.width, tile.height);
        bctx.clip();
        const area = tile.expand(CULL_MARGIN);
        const corners = [area.topLeft, area.topRight, area.bottomLeft, area.bottomRight].map((p) => toPattern.transform(p));
        activeTileRect = {
          x: tile.x * ratio,
          y: tile.y * ratio,
          width: tile.width * ratio,
          height: tile.height * ratio,
        };
        try {
          withDrawArea(new paper.Rectangle(corners[0], corners[3]).include(corners[1]).include(corners[2]), () => {
            (project as unknown as { draw: ProjectDraw }).draw(bctx, pic.matrix, ratio);
          });
        } finally {
          activeTileRect = null;
          bctx.restore();
        }
      }
      // Yield enough time between background tiles so user input and paints stay responsive.
      const elapsed = performance.now() - t0;
      buildTimer = window.setTimeout(next, Math.max(16, Math.min(200, Math.round(elapsed * 2))));
    };
    next();
  };

  /** How far the view is from the middle of the wider picture, in screens (the larger way). */
  const offCentre = (pic: Picture): number => {
    const size = view.viewSize;
    const middle = pic.matrix.transform(v._matrix.inverted().transform(new paper.Point(size.width / 2, size.height / 2)));
    const w = pic.canvas.width / pic.ratio;
    const h = pic.canvas.height / pic.ratio;
    return Math.max(Math.abs(middle.x - w / 2) / size.width, Math.abs(middle.y - h / 2) / size.height);
  };

  /** Draws a new wider picture round the view if there's none, or the view's well away from its middle. */
  const refillWide = () => {
    if (building) return;
    if (!wide || offCentre(wide) > RECENTRE_AT) buildWide();
  };

  /** The pattern's changed (or was drawn again): the wider picture is out of date. */
  const contentChanged = () => {
    clearTimeout(patchTimer);
    wideOutOfDate = null;
    wide = null;
    cancelBuild();
    idleTimer = window.setTimeout(buildWide, IDLE_MS);
  };

  /** The wider picture drawn again where the pattern changed, when things are still. */
  const patchWideLater = (changedArea: paper.Rectangle) => {
    if (!wide || building) {
      contentChanged();
      return;
    }
    wideOutOfDate = wideOutOfDate ? wideOutOfDate.unite(changedArea) : changedArea;
    clearTimeout(patchTimer);
    patchTimer = window.setTimeout(patchWide, IDLE_MS);
  };
  const patchWide = () => {
    const area = wideOutOfDate;
    wideOutOfDate = null;
    if (!area || !wide) return;
    const wctx = wide.canvas.getContext("2d");
    if (!wctx || !redrawWithin(wctx, wide.matrix, wide.ratio, area, null, 1)) contentChanged();
  };
  /** Forgets the wider picture if it's out of date (it's drawn again later, round where the view is then). */
  const dropWideIfOutOfDate = () => {
    if (!wideOutOfDate) return;
    clearTimeout(patchTimer);
    wideOutOfDate = null;
    wide = null;
  };

  // Every drawing goes through here.
  v.update = () => {
    if (moving) return drawMoving();
    const drew = drawProperly();
    if (drew && drewPattern) {
      if (redrewArea) patchWideLater(redrewArea);
      else contentChanged();
    }
    return drew;
  };

  const stop = () => {
    clearTimeout(settleTimer);
    if (!moving) return;
    moving = false;
    v._needsUpdate = true;
    drawProperly();
    // Same pattern, so the wider picture is still right; a new one round where the view is now, if it's off.
    clearTimeout(idleTimer);
    idleTimer = window.setTimeout(refillWide, IDLE_MS);
  };

  const beforeMove = () => {
    if (!moving) {
      const canvas = v._context?.canvas;
      if (!canvas?.width || !canvas?.height) return;
      // Brought up to date first, so the picture is of the pattern as it is.
      if (v._needsUpdate) v.update();
      // A wider picture being drawn carries on: it's drawn from the pattern, not the screen.
      clearTimeout(idleTimer);
      dropWideIfOutOfDate();
      sharp.canvas.width = canvas.width;
      sharp.canvas.height = canvas.height;
      sharp.canvas.getContext("2d")?.drawImage(canvas, 0, 0);
      sharp.matrix = v._matrix.clone();
      sharp.ratio = v._pixelRatio;
      moving = true;
    }
    clearTimeout(settleTimer);
    settleTimer = window.setTimeout(stop, SETTLE_MS);
  };

  const destroy = () => {
    clearTimeout(settleTimer);
    clearTimeout(patchTimer);
    cancelBuild();
    moving = false;
    wide = null;
    sharp.canvas.width = 0;
    pattern.canvas.width = 0;
    releaseSharedBlendCanvas();
    trackers.delete(v._project);
    if (project) delete (project as Partial<typeof project>)._changed;
    // Back to paper.js's own drawing.
    delete (v as Partial<ViewInternals>).update;
  };

  return { beforeMove, stop, destroy };
}
