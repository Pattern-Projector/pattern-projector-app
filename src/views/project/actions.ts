import { evaluateMath } from "@/components/stepper";
import { state } from "@/state";
import * as Engine from "@/views/project/engine";
import type { ProjectInteractionContext } from "./interaction";
import { getLastAppearanceTab, setLastAppearanceTab, resolveAppearanceTab, type AppearanceTab } from "@/components/appearance-tabs";

export function rotate(ctx: ProjectInteractionContext) {
  const s = Engine.settings;
  s.showGuideline = false;
  const oldPanX = s.panX;
  s.panX = -s.panY;
  s.panY = oldPanX;
  s.rotation = (s.rotation + 90) % 360;
  ctx.callbacks.updateTransform();
  Engine.saveSettings();
  ctx.callbacks.refreshView();
}

export function setRotation(ctx: ProjectInteractionContext, targetAngle: number) {
  const s = Engine.settings;
  s.showGuideline = false;
  const deltaDeg = targetAngle - s.rotation;
  const rad = (deltaDeg * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const newPanX = s.panX * cos - s.panY * sin;
  const newPanY = s.panX * sin + s.panY * cos;
  s.panX = Math.round(newPanX * 100) / 100;
  s.panY = Math.round(newPanY * 100) / 100;
  s.rotation = Math.round((((targetAngle % 360) + 360) % 360) * 100) / 100;
  ctx.callbacks.updateTransform();
  Engine.saveSettings();
  ctx.callbacks.refreshView();
}

/** A quarter turn the other way (three clockwise turns, so flips stay consistent). */
export function rotateCounterClockwise(ctx: ProjectInteractionContext) {
  const s = Engine.settings;
  s.showGuideline = false;
  for (let i = 0; i < 3; i++) {
    const oldPanX = s.panX;
    s.panX = -s.panY;
    s.panY = oldPanX;
    s.rotation = (s.rotation + 90) % 360;
  }
  ctx.callbacks.updateTransform();
  Engine.saveSettings();
  ctx.callbacks.refreshView();
}

export function flipH(ctx: ProjectInteractionContext) {
  const s = Engine.settings;
  s.showGuideline = false;
  s.rotation = (360 - s.rotation) % 360;
  s.flipH = !s.flipH;
  s.panX = -s.panX;
  ctx.callbacks.updateTransform();
  Engine.saveSettings();
  ctx.callbacks.refreshView();
}

export function flipV(ctx: ProjectInteractionContext) {
  const s = Engine.settings;
  s.showGuideline = false;
  s.rotation = (360 - s.rotation) % 360;
  s.flipV = !s.flipV;
  s.panY = -s.panY;
  ctx.callbacks.updateTransform();
  Engine.saveSettings();
  ctx.callbacks.refreshView();
}

export function recenter(ctx: ProjectInteractionContext) {
  Engine.settings.showGuideline = false;
  Engine.settings.rotation = 0;
  Engine.settings.flipH = false;
  Engine.settings.flipV = false;
  Engine.settings.zoom = 1;
  Engine.settings.panX = 0;
  Engine.settings.panY = 0;
  ctx.callbacks.updateTransform();
  Engine.saveSettings();
  ctx.callbacks.refreshView();
}

export function nudgePattern(
  ctx: ProjectInteractionContext,
  direction: "up" | "down" | "left" | "right",
  amount: number,
  moveUnit?: "in" | "cm"
) {
  Engine.nudgePattern(Engine.settings, direction, amount, moveUnit);
  Engine.saveSettings();
  ctx.callbacks.updateTransform();
}

export function panPattern(
  ctx: ProjectInteractionContext,
  dx: number,
  dy: number,
  moveUnit?: "in" | "cm"
) {
  Engine.panPattern(Engine.settings, dx, dy, moveUnit);
  ctx.callbacks.updateTransform();
}

export function toggleGuideline(ctx: ProjectInteractionContext) {
  const s = Engine.settings;
  const isActive = s.showGuideline || s.isWaitingToDrawNewLine || s.selectedLineIndex >= 0;
  
  if (isActive) {
    s.showGuideline = false;
    s.isWaitingToDrawNewLine = false;
    s.selectedLineIndex = -1;
  } else {
    s.showGuideline = true;
    s.isZoomedOut = false;
    s.isMagnifying = false;
    s.isWaitingToDrawNewLine = !s.isMirroring;
    s.showDraftingToolbar = false;
    s.draftingMode = "none";
    s.showLineSettings = false;
    s.showLayers = false;
    if (s.isMirroring && s.mirroredLineIndex !== undefined && s.mirroredLineIndex >= 0 && s.mirroredLineIndex < s.lines.length) {
      s.selectedLineIndex = s.mirroredLineIndex;
    } else if (s.lines.length > 0 && s.selectedLineIndex < 0) {
      s.selectedLineIndex = s.lines.length - 1;
    }
  }
  ctx.callbacks.updateTransform();
  ctx.callbacks.refreshView();
}

export function deleteLine(ctx: ProjectInteractionContext) {
  const s = Engine.settings;
  if (s.selectedLineIndex >= 0) {
    const deletedIdx = s.selectedLineIndex;
    s.lines.splice(s.selectedLineIndex, 1);
    s.selectedLineIndex = s.lines.length - 1;
    if (s.isMirroring) {
      if (s.mirroredLineIndex === deletedIdx || s.selectedLineIndex < 0) {
        s.isMirroring = false;
        s.mirroredLineIndex = -1;
      } else if (s.mirroredLineIndex !== undefined && s.mirroredLineIndex > deletedIdx) {
        s.mirroredLineIndex--;
      }
    }
    Engine.saveSettings();
    ctx.callbacks.updateTransform();
    ctx.callbacks.refreshView();
  }
}

export function alignToCenter(ctx: ProjectInteractionContext) {
  const s = Engine.settings;
  if (s.selectedLineIndex < 0) return;
  const line = s.lines[s.selectedLineIndex];
  const [p0, p1] = line.points;
  const dx = p1.x - p0.x;
  const dy = p1.y - p0.y;
  const patternAngleRad = Math.atan2(dy, dx);
  const patternAngleDeg = (patternAngleRad * 180) / Math.PI;

  const unitFactor = s.unit === "in" ? 1 : 2.54;
  const pxToUnits = unitFactor / 96;

  const midX = (p0.x + p1.x) / 2;
  const midY = (p0.y + p1.y) / 2;
  const T_origin_center = [1, 0, -midX, 0, 1, -midY, 0, 0, 1] as Engine.Matrix3x3;
  const rad = (-patternAngleDeg * Math.PI) / 180;
  const c = Math.cos(rad), sinVal = Math.sin(rad);
  const R_neg_angle = [c, -sinVal, 0, sinVal, c, 0, 0, 0, 1] as Engine.Matrix3x3;
  const F = [s.flipH ? -1 : 1, 0, 0, 0, s.flipV ? -1 : 1, 0, 0, 0, 1] as Engine.Matrix3x3;
  const S_zoom = [s.zoom, 0, 0, 0, s.zoom, 0, 0, 0, 1] as Engine.Matrix3x3;
  const S_to_units = [pxToUnits, 0, 0, 0, pxToUnits, 0, 0, 0, 1] as Engine.Matrix3x3;
  const T_mat_center = [1, 0, s.width / 2, 0, 1, s.height / 2, 0, 0, 1] as Engine.Matrix3x3;

  const U_new = Engine.mmul(T_mat_center, Engine.mmul(S_zoom, Engine.mmul(F, Engine.mmul(R_neg_angle, Engine.mmul(S_to_units, T_origin_center)))));

  const { totalW, totalH } = ctx.callbacks.getStitchedDimensions();

  Engine.decomposeUserMatrix(s, U_new, totalW, totalH);
  Engine.saveSettings();
  ctx.callbacks.updateTransform();
  ctx.callbacks.refreshView();
}

export function addBookmark(ctx: ProjectInteractionContext) {
  const s = Engine.settings;
  if (s.isMirroring) return;
  const { totalW, totalH } = ctx.callbacks.getStitchedDimensions();

  const matPt = { x: s.width / 2, y: s.height / 2 };
  const matToPattern = Engine.getMatToPatternMatrix(s, totalW, totalH);
  const patternCenter = Engine.transformPoint(matPt, matToPattern);

  const halfLen = 48; // 1 inch total = 96px at 96 DPI
  const p0 = { x: patternCenter.x - halfLen, y: patternCenter.y };
  const p1 = { x: patternCenter.x + halfLen, y: patternCenter.y };

  const newLine = Engine.createLine(p0, p1, state.unit);
  s.lines.push(newLine);
  s.selectedLineIndex = s.lines.length - 1;
  s.isWaitingToDrawNewLine = false;

  Engine.saveSettings();
  ctx.callbacks.updateTransform();
  ctx.callbacks.refreshView();
}

export function flipAlong(ctx: ProjectInteractionContext) {
  const s = Engine.settings;
  if (s.selectedLineIndex < 0) return;
  const line = s.lines[s.selectedLineIndex];

  const { totalW, totalH } = ctx.callbacks.getStitchedDimensions();

  const U_old = Engine.getPatternToMatMatrix(s, totalW, totalH);
  const F_pattern = Engine.getFlipAlongLineMatrix(line.points);
  const U_new = Engine.mmul(U_old, F_pattern);

  Engine.decomposeUserMatrix(s, U_new, totalW, totalH);
  Engine.saveSettings();
  ctx.callbacks.updateTransform();
  ctx.callbacks.refreshView();
}

/** Back to the pattern as it is (the "Mirrored ×" chip, and the notes in tools that can't mirror). */
export function turnOffMirror(ctx: ProjectInteractionContext) {
  const s = Engine.settings;
  if (!s.isMirroring) return;
  s.isMirroring = false;
  s.mirroredLineIndex = -1;
  // A guideline tool that's open can draw new lines again.
  if (s.showGuideline) s.isWaitingToDrawNewLine = true;
  Engine.saveSettings();
  ctx.callbacks.updateTransform();
  ctx.callbacks.refreshView();
}

export function toggleMirror(ctx: ProjectInteractionContext, side: "left" | "right" = "left") {
  const s = Engine.settings;
  const targetIdx = s.selectedLineIndex >= 0 ? s.selectedLineIndex : (s.mirroredLineIndex ?? -1);
  if (targetIdx < 0 || targetIdx >= s.lines.length) {
    s.isMirroring = false;
    s.mirroredLineIndex = -1;
  } else {
    // The same side of the same line again turns it off; another line or side switches to it.
    if (s.isMirroring && s.mirrorSide === side && s.mirroredLineIndex === targetIdx) {
      s.isMirroring = false;
      s.mirroredLineIndex = -1;
    } else {
      s.isMirroring = true;
      s.mirrorSide = side;
      s.mirroredLineIndex = targetIdx;
      s.selectedLineIndex = targetIdx;
      s.isWaitingToDrawNewLine = false;
      // Drafted marks can't be drawn or edited while mirrored: stop any drawing and selection.
      if (getPenLine(s)) finishPen(ctx, { refresh: false });
      s.draftingMode = "none";
      s.isWaitingToDrawNewRectangle = false;
      s.selectedRectangleIndex = -1;
      s.selectedDraftingLineIndex = -1;
      s.selectedDraftingTextIndex = -1;
    }
  }
  ctx.callbacks.updateTransform();
  ctx.callbacks.refreshView();
}

export function translatePatternByLine(ctx: ProjectInteractionContext) {
  const s = Engine.settings;
  if (s.selectedLineIndex < 0) return;
  const line = s.lines[s.selectedLineIndex];
  const [p0, p1] = line.points;

  const { totalW, totalH } = ctx.callbacks.getStitchedDimensions();

  const U_old = Engine.getPatternToMatMatrix(s, totalW, totalH);
  const matP0 = Engine.transformPoint(p0, U_old);
  const matP1 = Engine.transformPoint(p1, U_old);

  const dx = matP1.x - matP0.x;
  const dy = matP1.y - matP0.y;

  s.panX += dx;
  s.panY += dy;

  // Reverse the line so the next move goes back the other way. The arrow keeps its index, so it
  // moves to the other end of the line and keeps pointing the way the next move will go.
  line.points = [p1, p0];
  s.lines[s.selectedLineIndex] = Engine.updateLineMeasurements(line);

  Engine.saveSettings();
  ctx.callbacks.updateTransform();
  ctx.callbacks.refreshView();
}

export function updateLineDistance(ctx: ProjectInteractionContext, val: string) {
  const s = Engine.settings;
  if (s.selectedLineIndex < 0) return;
  const line = s.lines[s.selectedLineIndex];
  line.distance = val;
  // Math works here too, e.g. "1+1/2" or "1 1/2" for 1.5. Half-typed input waits until complete.
  const num = evaluateMath(val, true);
  if (num !== null && isFinite(num) && num > 0) {
    const p0 = line.points[0];
    const dx = line.points[1].x - p0.x;
    const dy = line.points[1].y - p0.y;
    const len = Math.hypot(dx, dy);
    if (len > 0) {
      const distInPixels = num * 96 * (line.unit === "cm" ? 1 / 2.54 : 1);
      line.points[1] = {
        x: p0.x + (dx / len) * distInPixels,
        y: p0.y + (dy / len) * distInPixels
      };
    }
  }
  Engine.saveSettings();
  ctx.callbacks.updateTransform();
}

/** Normalizes an angle (which may be typed as math, e.g. "90+45" or "-30") to 0–360. */
export function parseLineAngle(val: string): number | null {
  const raw = evaluateMath(val, true);
  if (raw === null || !isFinite(raw)) return null;
  const wrapped = ((raw % 360) + 360) % 360;
  // Keep 360 as typed instead of wrapping it to 0.
  return raw !== 0 && wrapped === 0 && Math.abs(raw) % 360 === 0 ? 360 : wrapped;
}

export function updateLineAngle(ctx: ProjectInteractionContext, val: string) {
  const s = Engine.settings;
  if (s.selectedLineIndex < 0) return;
  const line = s.lines[s.selectedLineIndex];
  const num = parseLineAngle(val);
  if (num !== null) {
    const { totalW, totalH } = ctx.callbacks.getStitchedDimensions();

    const U_old = Engine.getPatternToMatMatrix(s, totalW, totalH);

    const p0_mat = Engine.transformPoint(line.points[0], U_old);
    const rad = (num * Math.PI) / 180;
    const p1_mat = { x: p0_mat.x + 100 * Math.cos(rad), y: p0_mat.y - 100 * Math.sin(rad) };

    const matToPattern = Engine.getMatToPatternMatrix(s, totalW, totalH);
    const p1_pat = Engine.transformPoint(p1_mat, matToPattern);

    const v = { x: p1_pat.x - line.points[0].x, y: p1_pat.y - line.points[0].y };
    const len = Math.hypot(v.x, v.y);
    if (len > 0) {
      v.x /= len;
      v.y /= len;
      const distVal = Engine.calculateLineDistance(line);
      const distInPixels = distVal * 96 * (line.unit === "cm" ? 1 / 2.54 : 1);
      line.points[1] = {
        x: line.points[0].x + v.x * distInPixels,
        y: line.points[0].y + v.y * distInPixels
      };
    }
  }
  line.angle = val;
  Engine.saveSettings();
  ctx.callbacks.updateTransform();
}

/** Switches the selected guideline between inches and centimetres; its length is unchanged. */
export function toggleLineUnit(ctx: ProjectInteractionContext) {
  const s = Engine.settings;
  if (s.selectedLineIndex < 0) return;
  const line = s.lines[s.selectedLineIndex];
  line.unit = line.unit === "cm" ? "in" : "cm";
  state.unit = line.unit;
  s.lines[s.selectedLineIndex] = Engine.updateLineMeasurements(line);
  Engine.saveSettings();
  ctx.callbacks.refreshView();
}

export function toggleLineSettings(ctx: ProjectInteractionContext) {
  const s = Engine.settings;
  s.showLineSettings = !s.showLineSettings;
  if (s.showLineSettings) {
    s.showGuideline = false;
    s.showDraftingToolbar = false;
    s.showLayers = false;
  }
  ctx.callbacks.refreshView();
}

export function toggleLayers(ctx: ProjectInteractionContext) {
  const s = Engine.settings;
  s.showLayers = !s.showLayers;
  if (s.showLayers) {
    s.showGuideline = false;
    s.showDraftingToolbar = false;
    s.showLineSettings = false;
  }
  ctx.callbacks.refreshView();
}

export function cancelOrDeselect(ctx: ProjectInteractionContext) {
  const s = Engine.settings;
  let changed = false;

  // Esc while drawing with the pen just finishes the line (keeping it), like Done.
  if (getPenLine(s)) {
    finishPen(ctx);
    return;
  }

  if (s.selectedRectangleIndex >= 0 || s.selectedDraftingLineIndex >= 0 || s.selectedDraftingTextIndex >= 0) {
    s.selectedRectangleIndex = -1;
    s.selectedDraftingLineIndex = -1;
    s.selectedDraftingTextIndex = -1;
    changed = true;
  }

  if (s.draftingMode !== "none") {
    s.draftingMode = "none";
    s.isWaitingToDrawNewRectangle = false;
    changed = true;
  }

  if (s.showDraftingToolbar) {
    s.showDraftingToolbar = false;
    changed = true;
  }

  if (s.showGuideline || s.isWaitingToDrawNewLine || s.selectedLineIndex >= 0) {
    s.showGuideline = false;
    s.isWaitingToDrawNewLine = false;
    s.selectedLineIndex = -1;
    changed = true;
  }

  if (s.showLineSettings) {
    s.showLineSettings = false;
    changed = true;
  }

  if (s.isMagnifying) {
    s.isMagnifying = false;
    changed = true;
  }

  if (s.isZoomedOut) {
    s.isZoomedOut = false;
    changed = true;
  }

  if (changed) {
    ctx.callbacks.refreshView();
  }
}

export function toggleDraftingToolbar(ctx: ProjectInteractionContext) {
  const s = Engine.settings;
  s.showDraftingToolbar = !s.showDraftingToolbar;
  if (s.showDraftingToolbar) {
    s.showGuideline = false;
    s.isWaitingToDrawNewLine = false;
    s.isZoomedOut = false;
    s.isMagnifying = false;
    s.showLineSettings = false;
    s.showLayers = false;
    s.draftingMode = "line";
  } else {
    if (getPenLine(s)) finishPen(ctx, { refresh: false });
    s.draftingMode = "none";
    s.isWaitingToDrawNewRectangle = false;
  }
  ctx.callbacks.refreshView();
}

export function setDraftingMode(ctx: ProjectInteractionContext, mode: "none" | "rectangle" | "line" | "text") {
  const s = Engine.settings;
  // Mirrored: no drawing (the drafting toolbar explains why).
  if (Engine.getActiveMirror(s)) mode = "none";
  // Another tool (or none): the line being drawn is finished as it is.
  if (getPenLine(s)) finishPen(ctx, { refresh: false });
  s.draftingMode = mode;
  s.selectedRectangleIndex = -1;
  s.selectedDraftingLineIndex = -1;
  s.selectedDraftingTextIndex = -1;
  if (mode === "rectangle") {
    s.isWaitingToDrawNewRectangle = true;
  } else {
    s.isWaitingToDrawNewRectangle = false;
  }
  ctx.callbacks.refreshView();
}

/**
 * A drafting tool's shortcut (R, P, T): opens the drafting toolbar in that mode, or turns the
 * mode off when it's already on.
 */
export function toggleDraftingTool(ctx: ProjectInteractionContext, mode: "rectangle" | "line" | "text") {
  const s = Engine.settings;
  if (!s.showDraftingToolbar) {
    toggleDraftingToolbar(ctx);
    setDraftingMode(ctx, mode);
    return;
  }
  setDraftingMode(ctx, s.draftingMode === mode ? "none" : mode);
}

/**
 * Toggles the Show panel (layers / styles / paths): closes whichever is open,
 * or opens the last used appearance tab (defaults to layers, or styles if no layers).
 */
export function toggleAppearance(ctx: ProjectInteractionContext) {
  const s = Engine.settings;
  if (s.showLayers || s.showLineSettings) {
    s.showLayers = false;
    s.showLineSettings = false;
    ctx.callbacks.refreshView();
    return;
  }
  const hasLayers = ctx.callbacks.hasLayers ? ctx.callbacks.hasLayers() : true;
  const tab = resolveAppearanceTab(hasLayers);
  if (tab === "layers") toggleLayers(ctx);
  else toggleLineSettings(ctx);
}

/**
 * A show/hide tab's shortcut: opens the panel on that tab, or closes the panel when it's
 * already showing that tab.
 */
export function toggleAppearanceTab(ctx: ProjectInteractionContext, tab: AppearanceTab) {
  const s = Engine.settings;
  const showing = tab === "layers" ? s.showLayers : s.showLineSettings && getLastAppearanceTab() === tab;
  if (showing) {
    s.showLayers = false;
    s.showLineSettings = false;
    ctx.callbacks.refreshView();
    return;
  }
  if (tab === "layers" && ctx.callbacks.hasLayers && !ctx.callbacks.hasLayers()) return;
  setLastAppearanceTab(tab);
  if (tab === "layers") {
    if (!s.showLayers) toggleLayers(ctx);
    else ctx.callbacks.refreshView();
  } else if (!s.showLineSettings) {
    toggleLineSettings(ctx);
  } else {
    ctx.callbacks.refreshView();
  }
}

/** Back to the pattern at its true size: leaves the zoomed-out overview and the magnifier. */
export function actualSize(ctx: ProjectInteractionContext) {
  const s = Engine.settings;
  if (s.isZoomedOut) toggleZoomOut(ctx);
  if (s.isMagnifying) toggleMagnify(ctx);
}

/** The line the pen is drawing, if it's still there. */
export function getPenLine(s: Engine.ProjectSettings = Engine.settings): Engine.DraftingLine | null {
  return s.penLineIndex >= 0 && s.penLineIndex < s.draftingLines.length ? s.draftingLines[s.penLineIndex] : null;
}

/**
 * Pen: adds a node to the line being drawn, or starts a new line with it. Returns where it
 * went, so a drag can pull handles out of it until it's let go.
 */
export function penAddPoint(ctx: ProjectInteractionContext, p: { x: number; y: number }): { line: number; point: number } {
  const s = Engine.settings;
  let line = getPenLine(s);
  if (!line) {
    line = { nodes: [], unit: state.unit };
    s.draftingLines.push(line);
    s.penLineIndex = s.draftingLines.length - 1;
  }
  line.nodes.push({ x: p.x, y: p.y });
  s.selectedDraftingLineIndex = s.penLineIndex;
  s.selectedRectangleIndex = -1;
  s.selectedDraftingTextIndex = -1;
  return { line: s.penLineIndex, point: line.nodes.length - 1 };
}

/** Pen: takes back the last node (the whole line once it's down to nothing). */
export function penUndoPoint(ctx: ProjectInteractionContext) {
  const s = Engine.settings;
  const line = getPenLine(s);
  if (!line) return;
  line.nodes.pop();
  if (line.nodes.length === 0) {
    s.draftingLines.splice(s.penLineIndex, 1);
    s.penLineIndex = -1;
    s.selectedDraftingLineIndex = -1;
  }
  Engine.saveSettings();
  ctx.callbacks.refreshView();
}

/**
 * Pen: done with this line (Done, Enter, Esc, a double tap, or tapping the first node to close
 * it). A line needs two nodes to stay. It's left selected, to reshape or move, and the pen is
 * put down; pick Pen again for the next line.
 */
export function finishPen(ctx: ProjectInteractionContext, options: { close?: boolean; refresh?: boolean } = {}) {
  const s = Engine.settings;
  const line = getPenLine(s);
  const index = s.penLineIndex;
  s.penLineIndex = -1;
  if (s.draftingMode === "line") s.draftingMode = "none";
  if (!line) {
    if (options.refresh !== false) ctx.callbacks.refreshView();
    return;
  }
  if (line.nodes.length < 2) {
    s.draftingLines.splice(index, 1);
    s.selectedDraftingLineIndex = -1;
  } else {
    if (options.close && line.nodes.length >= 3) line.closed = true;
    s.selectedDraftingLineIndex = index;
  }
  Engine.saveSettings();
  if (options.refresh !== false) ctx.callbacks.refreshView();
}

export function deleteSelected(ctx: ProjectInteractionContext) {
  const s = Engine.settings;
  let changed = false;
  if (s.selectedRectangleIndex >= 0) {
    s.rectangles.splice(s.selectedRectangleIndex, 1);
    s.selectedRectangleIndex = -1;
    changed = true;
  } else if (s.selectedDraftingLineIndex >= 0) {
    s.draftingLines.splice(s.selectedDraftingLineIndex, 1);
    if (s.penLineIndex === s.selectedDraftingLineIndex) s.penLineIndex = -1;
    else if (s.penLineIndex > s.selectedDraftingLineIndex) s.penLineIndex--;
    s.selectedDraftingLineIndex = -1;
    changed = true;
  } else if (s.selectedDraftingTextIndex >= 0) {
    s.draftingTexts.splice(s.selectedDraftingTextIndex, 1);
    s.selectedDraftingTextIndex = -1;
    changed = true;
  }
  
  if (changed) {
    Engine.saveSettings();
    ctx.callbacks.refreshView();
  }
}

/** How far a copy is set off from what it copies: a quarter inch, so both can be seen. */
const DUPLICATE_OFFSET_PX = 24;

/**
 * Copies the selected rectangle, drafted line or text, a little down and to the right, and
 * selects the copy (so repeating it makes a row). Returns false when nothing drafted is selected.
 */
export function duplicateSelected(ctx: ProjectInteractionContext): boolean {
  const s = Engine.settings;
  const d = DUPLICATE_OFFSET_PX;
  if (s.selectedRectangleIndex >= 0 && s.rectangles[s.selectedRectangleIndex]) {
    const r = s.rectangles[s.selectedRectangleIndex];
    s.rectangles.push({ ...JSON.parse(JSON.stringify(r)), x: r.x + d, y: r.y + d });
    s.selectedRectangleIndex = s.rectangles.length - 1;
  } else if (s.selectedDraftingTextIndex >= 0 && s.draftingTexts[s.selectedDraftingTextIndex]) {
    const t = s.draftingTexts[s.selectedDraftingTextIndex];
    s.draftingTexts.push({ ...JSON.parse(JSON.stringify(t)), id: crypto.randomUUID(), x: t.x + d, y: t.y + d });
    s.selectedDraftingTextIndex = s.draftingTexts.length - 1;
  } else {
    return false;
  }
  s.showDraftingToolbar = true;
  Engine.saveSettings();
  ctx.callbacks.refreshView();
  return true;
}

/** Text upright on screen whatever way the pattern is turned. */
function uprightTextRotation(s: Engine.ProjectSettings): number {
  return (((360 - (s.rotation || 0)) % 360) + 360) % 360;
}

/** Adds a text at a point on the pattern and starts typing into it there. */
export function addDraftingTextAt(ctx: ProjectInteractionContext, x: number, y: number, text?: string) {
  const s = Engine.settings;
  s.draftingTexts.push({
    id: crypto.randomUUID(),
    x,
    y,
    text: text ?? "",
    fontSize: 72,
    unit: state.unit,
    rotation: uprightTextRotation(s),
  });
  const index = s.draftingTexts.length - 1;
  s.selectedDraftingTextIndex = index;
  s.selectedDraftingLineIndex = -1;
  s.selectedRectangleIndex = -1;
  s.draftingMode = "none";
  Engine.saveSettings();
  ctx.callbacks.refreshView();
  requestAnimationFrame(() => ctx.callbacks.editDraftingText?.(index));
}

/** Adds typed text in the middle of the projected area (the toolbar's text box). */
export function addDraftingTextAtCenter(ctx: ProjectInteractionContext, text: string) {
  const s = Engine.settings;
  if (!text.trim()) return;
  const { totalW, totalH } = ctx.callbacks.getStitchedDimensions();
  const p = Engine.transformPoint({ x: s.width / 2, y: s.height / 2 }, Engine.getMatToPatternMatrix(s, totalW, totalH));
  s.draftingTexts.push({
    id: crypto.randomUUID(),
    x: p.x,
    y: p.y,
    text,
    fontSize: 72,
    unit: state.unit,
    rotation: uprightTextRotation(s),
  });
  s.selectedDraftingTextIndex = s.draftingTexts.length - 1;
  s.selectedDraftingLineIndex = -1;
  s.selectedRectangleIndex = -1;
  s.draftingMode = "none";
  Engine.saveSettings();
  ctx.callbacks.refreshView();
}

/** While typing on the pattern: keeps the text even when it's briefly empty. */
export function setDraftingTextContent(ctx: ProjectInteractionContext, index: number, text: string) {
  const t = Engine.settings.draftingTexts[index];
  if (!t) return;
  t.text = text;
  ctx.callbacks.updateTransform();
}

/** Typing finished: a text left empty is removed. */
export function finishDraftingTextEdit(ctx: ProjectInteractionContext, index: number) {
  const s = Engine.settings;
  const t = s.draftingTexts[index];
  if (t && !t.text.trim()) {
    s.draftingTexts.splice(index, 1);
    if (s.selectedDraftingTextIndex === index) s.selectedDraftingTextIndex = -1;
    else if (s.selectedDraftingTextIndex > index) s.selectedDraftingTextIndex--;
  }
  Engine.saveSettings();
  ctx.callbacks.refreshView();
}

export function updateDraftingTextContent(ctx: ProjectInteractionContext, text: string) {
  const s = Engine.settings;
  if (s.selectedDraftingTextIndex < 0) return;
  
  if (text.trim() === "") {
    s.draftingTexts.splice(s.selectedDraftingTextIndex, 1);
    s.selectedDraftingTextIndex = -1;
    Engine.saveSettings();
    ctx.callbacks.refreshView();
  } else {
    s.draftingTexts[s.selectedDraftingTextIndex].text = text;
    Engine.saveSettings();
    ctx.callbacks.updateTransform();
  }
}

export function updateRectangleUnit(ctx: ProjectInteractionContext, unit: "in" | "cm") {
  const s = Engine.settings;
  state.unit = unit;
  if (s.selectedRectangleIndex >= 0) {
    s.rectangles[s.selectedRectangleIndex].unit = unit;
    Engine.saveSettings();
    ctx.callbacks.refreshView();
  }
}

export function addRectangleAtCenter(ctx: ProjectInteractionContext, wVal: string, hVal: string, unit: "in" | "cm" = state.unit) {
  const s = Engine.settings;
  const numW = parseFloat(wVal);
  const numH = parseFloat(hVal);
  if (isNaN(numW) || isNaN(numH) || numW <= 0 || numH <= 0) return;

  const { totalW, totalH } = ctx.callbacks.getStitchedDimensions();
  const patternW_px = totalW * Engine.PDF_TO_CSS_UNITS;
  const patternH_px = totalH * Engine.PDF_TO_CSS_UNITS;

  const cx = patternW_px / 2;
  const cy = patternH_px / 2;

  // In the unit picked next to the sizes (it used to use the calibration unit regardless).
  const w_px = numW * 96 * (unit === "cm" ? 1 / 2.54 : 1);
  const h_px = numH * 96 * (unit === "cm" ? 1 / 2.54 : 1);

  const rect: Engine.Rectangle = {
    x: cx - w_px / 2,
    y: cy - h_px / 2,
    w: w_px,
    h: h_px,
    unit: unit
  };

  s.rectangles.push(rect);
  s.selectedRectangleIndex = s.rectangles.length - 1;
  // The rectangle tool stays on, so another can be drawn or placed.
  s.isWaitingToDrawNewRectangle = s.draftingMode === "rectangle";
  
  Engine.saveSettings();
  ctx.callbacks.updateTransform();
  ctx.callbacks.refreshView();
}

export function updateRectangleDimensions(ctx: ProjectInteractionContext, wVal: string, hVal: string) {
  const s = Engine.settings;
  if (s.selectedRectangleIndex < 0) return;
  const rect = s.rectangles[s.selectedRectangleIndex];
  
  if (wVal) {
    const numW = parseFloat(wVal);
    if (!isNaN(numW) && numW > 0) {
      rect.w = numW * 96 * (rect.unit === "cm" ? 1 / 2.54 : 1);
    }
  }
  
  if (hVal) {
    const numH = parseFloat(hVal);
    if (!isNaN(numH) && numH > 0) {
      rect.h = numH * 96 * (rect.unit === "cm" ? 1 / 2.54 : 1);
    }
  }

  Engine.saveSettings();
  ctx.callbacks.updateTransform();
}

export function updateDraftingLineDimensions(ctx: ProjectInteractionContext, lengthVal: string, weightVal: string) {
  const s = Engine.settings;
  if (s.selectedDraftingLineIndex < 0) return;
  const line = s.draftingLines[s.selectedDraftingLineIndex];
  
  if (lengthVal) {
    const numL = parseFloat(lengthVal);
    if (!isNaN(numL) && numL > 0) {
      const dist_px = numL * 96 * (line.unit === "cm" ? 1 / 2.54 : 1);
      // Along the curve for a curved line; it's scaled about its start so it keeps its shape.
      Engine.setDraftingLineLength(line, dist_px);
    }
  }
  
  if (weightVal) {
    const numW = parseFloat(weightVal);
    if (!isNaN(numW) && numW > 0) {
      line.lineWeight = numW;
    }
  }

  Engine.saveSettings();
  ctx.callbacks.updateTransform();
}

export function updateDraftingLineUnit(ctx: ProjectInteractionContext, unit: "in" | "cm") {
  const s = Engine.settings;
  state.unit = unit;
  if (s.selectedDraftingLineIndex >= 0) {
    s.draftingLines[s.selectedDraftingLineIndex].unit = unit;
    Engine.saveSettings();
    ctx.callbacks.refreshView();
  }
}

export function updateDraftingTextFontSize(ctx: ProjectInteractionContext, sizeVal: string) {
  const s = Engine.settings;
  if (s.selectedDraftingTextIndex < 0) return;
  const text = s.draftingTexts[s.selectedDraftingTextIndex];
  
  if (sizeVal) {
    const numS = parseFloat(sizeVal);
    if (!isNaN(numS) && numS > 0) {
      text.fontSize = numS;
    }
  }

  Engine.saveSettings();
  ctx.callbacks.updateTransform();
}


export function toggleMagnify(ctx: ProjectInteractionContext) {
  const s = Engine.settings;
  s.isMagnifying = !s.isMagnifying;
  if (s.isMagnifying) {
    s.isZoomedOut = false;
    s.showGuideline = false;
    s.isWaitingToDrawNewLine = false;
    s.showDraftingToolbar = false;
    s.draftingMode = "none";
    s.showLineSettings = false;
  } else {
    ctx.elements.magnifier.style.display = "none";
    ctx.elements.magnifier.classList.remove("magnifier-lens");
    ctx.elements.callout?.hide();
  }
  ctx.callbacks.refreshView();
}

export function toggleZoomOut(ctx: ProjectInteractionContext) {
  const s = Engine.settings;
  s.isZoomedOut = !s.isZoomedOut;
  if (s.isZoomedOut) {
    s.isMagnifying = false;
    s.savedZoom = s.zoom;
    s.savedPanX = s.panX;
    s.savedPanY = s.panY;
  }
  ctx.callbacks.refreshView();
}

export function toggleMovement(ctx: ProjectInteractionContext) {
  Engine.settings.showMovement = !Engine.settings.showMovement;
  Engine.saveSettings();
  ctx.callbacks.refreshView();
}
