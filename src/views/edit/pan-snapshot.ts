import paper from "paper";

/** How long after the last pan or zoom the pattern is drawn properly again. */
const SETTLE_MS = 150;
/** How long things stay still before the wider picture is drawn. */
const IDLE_MS = 300;
/** Most pixels the wider picture may have (memory is tight on phones and tablets). */
const MAX_WIDE_PIXELS = 4_000_000;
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
  isInserted: () => boolean;
}
const internals = (item: paper.Item) => item as unknown as ItemInternals;
const isHelper = (item: paper.Item) => !!internals(item)._data?.isHelper;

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
}
const trackers = new Map<paper.Project, ChangeTracker>();
/** More changes than this between two drawings aren't looked through: the picture is retaken. */
const MAX_TRACKED = 2000;

/** Whether the item, or something it's in, is one of these. */
function isWithin(item: paper.Item, set: Set<paper.Item>): boolean {
  for (let i: paper.Item | null = item; i; i = internals(i)._parent) {
    if (set.has(i)) return true;
  }
  return false;
}

let trackingInstalled = false;
/** Notes what's added to and removed from a tracked project (paper.js only says where). */
function installChangeTracking() {
  if (trackingInstalled) return;
  trackingInstalled = true;
  const proto = paper.Item.prototype as unknown as {
    insertChildren: (this: paper.Item, index: number, items: paper.Item[]) => paper.Item[] | null;
    _remove: (this: paper.Item, notifySelf: boolean, notifyParent: boolean) => boolean;
  };
  const insertChildren = proto.insertChildren;
  proto.insertChildren = function (index, items) {
    const inserted = insertChildren.call(this, index, items);
    const tracker = trackers.get(internals(this)._project);
    if (tracker && !tracker.stale && inserted) {
      for (const item of inserted) tracker.added.add(item);
      if (tracker.added.size > MAX_TRACKED) tracker.stale = true;
    }
    return inserted;
  };
  const remove = proto._remove;
  proto._remove = function (notifySelf, notifyParent) {
    const tracker = trackers.get(internals(this)._project);
    // Taken out of the picture, unless it was never in it: a helper on top, or not drawn yet.
    if (tracker && !tracker.stale && internals(this).isInserted() && !isWithin(this, tracker.onTop) && !isWithin(this, tracker.added)) {
      tracker.stale = true;
    }
    return remove.call(this, notifySelf, notifyParent);
  };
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
    // A see-through, blended or clipped layer is drawn as one: its helpers can't be drawn apart.
    if (layer.opacity === 1 && layer.blendMode === "normal" && !layer.clipped) {
      const children = layer.children;
      for (let j = children.length - 1; j >= 0 && isHelper(children[j]); j--) {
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
    draw.call(this, ctx, param, parentStrokeMatrix);
  };

  // A dashed line is dashed along its whole length, even the part off screen: slow for long
  // outlines when zoomed in. Only the parts near drawArea are drawn, each starting where the
  // dashes would be at that point.
  const pathProto = paper.Path.prototype as unknown as { _draw: PathDraw };
  const pathDraw = pathProto._draw;
  pathProto._draw = function (ctx, param, viewMatrix, strokeMatrix) {
    if (!drawArea || param.dontStart || param.dontFinish || param.clip || !drawDashesInArea(this, drawArea, ctx, param, viewMatrix, strokeMatrix)) {
      pathDraw.call(this, ctx, param, viewMatrix, strokeMatrix);
    }
  };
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
  const tracker: ChangeTracker = { stale: true, added: new Set(), changed: new Set(), onTop: new Set() };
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

  const drawMoving = (): boolean => {
    if (!v._needsUpdate) return false;
    const ctx = v._context;
    if (!ctx) return false;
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
    return true;
  };

  /** Whether the pattern's picture is still right: only helpers on top have changed. */
  const patternUnchanged = (top: Set<paper.Item>, canvas: HTMLCanvasElement): boolean => {
    if (tracker.stale || !pattern.ratio) return false;
    if (pattern.canvas.width !== canvas.width || pattern.canvas.height !== canvas.height) return false;
    if (pattern.ratio !== v._pixelRatio || !pattern.matrix.equals(v._matrix)) return false;
    // A helper on top that's in the picture (it wasn't on top, or a helper, when it was taken).
    for (const item of top) {
      if (!tracker.onTop.has(item) && !tracker.added.has(item)) return false;
    }
    for (const set of [tracker.added, tracker.changed]) {
      for (const item of set) {
        if (internals(item).isInserted() && !isWithin(item, top)) return false;
      }
    }
    return true;
  };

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
    if (patternUnchanged(top.items, canvas)) {
      ctx!.save();
      ctx!.setTransform(1, 0, 0, 1, 0, 0);
      ctx!.globalCompositeOperation = "copy";
      ctx!.drawImage(pattern.canvas, 0, 0);
      ctx!.restore();
      v._needsUpdate = false;
      drewPattern = false;
      drew = true;
    } else {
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
    tracker.onTop = top.items;
    return drew;
  };

  const cancelBuild = () => {
    clearTimeout(buildTimer);
    clearTimeout(idleTimer);
    building = null;
  };

  /** Draws the wider picture around the view, a strip at a time between frames. */
  const buildWide = () => {
    cancelBuild();
    const ctx = v._context;
    const size = view.viewSize;
    if (!size.width || !size.height || !ctx?.canvas?.width) return;
    // Half a screen past each edge.
    const mx = size.width / 2;
    const my = size.height / 2;
    const w = size.width * 2;
    const h = size.height * 2;
    const ratio = Math.min(1, v._pixelRatio, Math.sqrt(MAX_WIDE_PIXELS / (w * h)));
    const canvas = document.createElement("canvas");
    canvas.width = Math.ceil(w * ratio);
    canvas.height = Math.ceil(h * ratio);
    const pic: Picture = { canvas, matrix: new paper.Matrix().translate(mx, my).append(v._matrix), ratio };
    const bctx = canvas.getContext("2d");
    if (!bctx) return;
    // The middle is what's on screen now.
    bctx.drawImage(ctx.canvas, mx * ratio, my * ratio, size.width * ratio, size.height * ratio);
    // The rest in strips: above, below, left and right, each in two.
    const strips: paper.Rectangle[] = [];
    for (const [x, y, sw, sh] of [
      [0, 0, w, my],
      [0, my + size.height, w, my],
      [0, my, mx, size.height],
      [mx + size.width, my, mx, size.height],
    ]) {
      if (sw >= sh) {
        strips.push(new paper.Rectangle(x, y, sw / 2, sh), new paper.Rectangle(x + sw / 2, y, sw / 2, sh));
      } else {
        strips.push(new paper.Rectangle(x, y, sw, sh / 2), new paper.Rectangle(x, y + sh / 2, sw, sh / 2));
      }
    }
    building = pic;
    const toPattern = pic.matrix.inverted();
    const next = () => {
      if (building !== pic) return;
      const strip = strips.shift();
      if (!strip) {
        wide = pic;
        building = null;
        return;
      }
      const project = v._project;
      if (project) {
        bctx.save();
        bctx.setTransform(ratio, 0, 0, ratio, 0, 0);
        bctx.beginPath();
        bctx.rect(strip.x, strip.y, strip.width, strip.height);
        bctx.clip();
        const area = strip.expand(CULL_MARGIN);
        const corners = [area.topLeft, area.topRight, area.bottomLeft, area.bottomRight].map((p) => toPattern.transform(p));
        withDrawArea(new paper.Rectangle(corners[0], corners[3]).include(corners[1]).include(corners[2]), () => {
          (project as unknown as { draw: ProjectDraw }).draw(bctx, pic.matrix, ratio);
        });
        bctx.restore();
      }
      // The next strip after the browser's had a frame.
      buildTimer = window.setTimeout(next, 0);
    };
    next();
  };

  /** The pattern's changed (or was drawn again): the wider picture is out of date. */
  const contentChanged = () => {
    wide = null;
    cancelBuild();
    idleTimer = window.setTimeout(buildWide, IDLE_MS);
  };

  // Every drawing goes through here.
  v.update = () => {
    if (moving) return drawMoving();
    const drew = drawProperly();
    if (drew && drewPattern) contentChanged();
    return drew;
  };

  const stop = () => {
    clearTimeout(settleTimer);
    if (!moving) return;
    moving = false;
    v._needsUpdate = true;
    drawProperly();
    // Same pattern, so the wider picture is still right; a new one around where the view is now.
    cancelBuild();
    idleTimer = window.setTimeout(buildWide, IDLE_MS);
  };

  const beforeMove = () => {
    if (!moving) {
      const canvas = v._context?.canvas;
      if (!canvas?.width || !canvas?.height) return;
      // Brought up to date first, so the picture is of the pattern as it is.
      if (v._needsUpdate) v.update();
      cancelBuild();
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
    cancelBuild();
    moving = false;
    wide = null;
    sharp.canvas.width = 0;
    pattern.canvas.width = 0;
    trackers.delete(v._project);
    if (project) delete (project as Partial<typeof project>)._changed;
    // Back to paper.js's own drawing.
    delete (v as Partial<ViewInternals>).update;
  };

  return { beforeMove, stop, destroy };
}
