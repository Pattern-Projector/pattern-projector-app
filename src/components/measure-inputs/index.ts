import { evaluateMath, renderStepper } from "@/components/stepper";
import {
  type ProjectSettings,
  type Matrix3x3,
  mmul,
  getPatternToMatMatrix,
  getPerspectiveMatrix,
  getZoomedOutView,
  transformPointSafe,
  draftingLineLength,
  draftingLineHalfway,
} from "@/views/project/engine";
import { getTransformedLineAngle } from "@/components/guideline/overlay";
import "./style.css";
import { t } from "@/lib/i18n";

/**
 * Editable measurements drawn beside what they measure: a selected guideline's length and angle
 * at its arrow end, a selected rectangle's width and height along its edges, a selected drafted
 * line's length beside its middle. They replace the static labels that used to sit there, and
 * the unit (cm / in) is part of the box: tap it to switch, or type it ("5in", "12.5 cm").
 *
 * The overlays are rebuilt from HTML on every view update, which would take the focus away from
 * an input mid-typing, so the inputs live in their own layer and are only moved, not recreated.
 */

export type Unit = "in" | "cm";

interface MeasureFieldSpec {
  key: string;
  value: string;
  /** A unit button for lengths; "°" is shown as a plain suffix. */
  unit: Unit | "°";
  label: string;
  /** While typing: apply the value if it's complete (math like "1+1/2" works). */
  onLive?: (expr: string) => void;
  /** Enter or leaving the box. `unit` is set when one was typed. */
  onCommit: (num: number, unit: Unit | null) => void;
  onToggleUnit?: () => void;
  /**
   * "stepper": a − value + stepper like the calibration grid's (the unit is set in the
   * toolbar, so none is shown). Each change is committed as it happens. Defaults to a text box.
   */
  kind?: "text" | "stepper";
  step?: number;
  min?: number;
}

interface MeasureGroupSpec {
  key: string;
  /** Screen point the box is placed beside, and the direction (unit vector) to move it away in. */
  anchor: { x: number; y: number };
  dir: { x: number; y: number };
  gap: number;
  tone: "guide" | "draft";
  fields: MeasureFieldSpec[];
  /** Turned a quarter turn to run along an upright edge (a stepper beside the height). */
  vertical?: boolean;
  /** When set, the placed box's top edge on screen will not go above this Y coordinate. */
  minTop?: number;
}

export interface MeasureActions {
  updateLineDistance: (val: string) => void;
  updateLineAngle: (val: string) => void;
  toggleLineUnit: () => void;
  updateRectangleDimensions: (w: string, h: string) => void;
  updateRectangleUnit: (unit: Unit) => void;
  updateDraftingLineDimensions: (length: string, weight: string) => void;
  updateDraftingLineUnit: (unit: Unit) => void;
  /** After a rectangle's size changes on the canvas, so the toolbar shows it too. */
  onRectangleEdited?: () => void;
}

interface MeasureViewContext {
  isPanning: boolean;
  workspaceRect: { width: number; height: number };
  totalW: number;
  totalH: number;
  isSVG: boolean;
}

/** "12.5cm", "5 in", '3"', "90°", "1 1/2" → the number and the unit typed, if any. */
export function parseMeasure(text: string): { expr: string; num: number | null; unit: Unit | null } {
  const m = text.trim().match(/^(.*?)\s*(cm|in|inch|inches|"|″|°)?\s*$/i);
  const expr = (m?.[1] ?? text).trim();
  const u = m?.[2]?.toLowerCase();
  const unit: Unit | null = !u || u === "°" ? null : u === "cm" ? "cm" : "in";
  const num = evaluateMath(expr, true);
  return { expr, num: num !== null && isFinite(num) ? num : null, unit };
}

const round = (n: number, digits = 2) => String(Number(n.toFixed(digits)));
const pxToUnit = (px: number, unit: Unit) => (px / 96) * (unit === "cm" ? 2.54 : 1);

function normalize(x: number, y: number, fallback = { x: 0, y: -1 }) {
  const len = Math.hypot(x, y);
  return len > 1e-6 ? { x: x / len, y: y / len } : fallback;
}

function viewMatrix(settings: ProjectSettings, ctx: MeasureViewContext): Matrix3x3 {
  if (settings.isZoomedOut) {
    return getZoomedOutView(settings, ctx.workspaceRect as DOMRect, ctx.totalW, ctx.totalH).matrix;
  }
  const U = getPatternToMatMatrix(settings, ctx.totalW, ctx.totalH);
  return mmul(getPerspectiveMatrix(settings.points, settings.width, settings.height), U);
}

/** The boxes to show for the current selection, in workspace (screen) coordinates. */
export function getMeasureGroups(settings: ProjectSettings, ctx: MeasureViewContext, actions: MeasureActions): MeasureGroupSpec[] {
  if (settings.isCalibrating) return [];
  const m = viewMatrix(settings, ctx);
  const groups: MeasureGroupSpec[] = [];

  // Guideline: length and angle together, past the arrow end.
  const li = settings.selectedLineIndex;
  if (settings.showGuideline && li >= 0 && li < settings.lines.length) {
    const line = settings.lines[li];
    const p0 = transformPointSafe(line.points[0], m);
    const p1 = transformPointSafe(line.points[1], m);
    if (p0 && p1) {
      const arrowAt1 = line.arrowEndIndex !== 0;
      const tip = arrowAt1 ? p1 : p0;
      const tail = arrowAt1 ? p0 : p1;
      groups.push({
        key: `guide:${li}`,
        anchor: tip,
        dir: normalize(tip.x - tail.x, tip.y - tail.y),
        gap: 30,
        tone: "guide",
        fields: [
          {
            key: `guide:${li}:len`,
            value: String(line.distance),
            unit: line.unit,
            label: t("Edit.guidelineLength"),
            kind: "stepper",
            step: line.unit === "cm" ? 0.5 : 0.25,
            min: 0.1,
            onLive: (expr) => actions.updateLineDistance(expr),
            onCommit: (num, unit) => {
              if (unit && unit !== line.unit) actions.toggleLineUnit();
              if (num > 0) actions.updateLineDistance(round(num, 3));
            },
            onToggleUnit: () => actions.toggleLineUnit(),
          },
          {
            key: `guide:${li}:angle`,
            value: String(getTransformedLineAngle(line, settings, ctx)),
            unit: "°",
            label: t("Project.guidelineAngleDegrees"),
            kind: "stepper",
            step: 1,
            onLive: (expr) => actions.updateLineAngle(expr),
            onCommit: (num) => actions.updateLineAngle(String(num)),
          },
        ],
      });
    }
  }

  const interactable = settings.showDraftingToolbar && !ctx.isPanning;

  // Rectangle: steppers like the calibration grid's, the width above the top edge and the
  // height beside the right edge, each turned to run along its edge.
  const ri = settings.selectedRectangleIndex;
  if (interactable && ri >= 0 && ri < settings.rectangles.length) {
    const r = settings.rectangles[ri];
    const c = transformPointSafe({ x: r.x + r.w / 2, y: r.y + r.h / 2 }, m);
    const top = transformPointSafe({ x: r.x + r.w / 2, y: r.y }, m);
    const right = transformPointSafe({ x: r.x + r.w, y: r.y + r.h / 2 }, m);
    const tl = transformPointSafe({ x: r.x, y: r.y }, m);
    const tr = transformPointSafe({ x: r.x + r.w, y: r.y }, m);
    const br = transformPointSafe({ x: r.x + r.w, y: r.y + r.h }, m);
    if (c && top && right && tl && tr && br) {
      const upright = (a: { x: number; y: number }, b: { x: number; y: number }) => Math.abs(b.y - a.y) > Math.abs(b.x - a.x);
      const step = r.unit === "cm" ? 0.5 : 0.25;
      const stepper = (which: "w" | "h", label: string, px: number): MeasureFieldSpec => ({
        key: `rect:${ri}:${which}`,
        value: round(pxToUnit(px, r.unit)),
        unit: r.unit,
        label,
        kind: "stepper",
        step,
        min: 0.1,
        onCommit: (num) => {
          if (!(num > 0)) return;
          actions.updateRectangleDimensions(which === "w" ? String(num) : "", which === "h" ? String(num) : "");
          actions.onRectangleEdited?.();
        },
        onToggleUnit: () => actions.updateRectangleUnit(r.unit === "cm" ? "in" : "cm"),
      });
      groups.push({
        key: `rect:${ri}:w`,
        anchor: top,
        dir: normalize(top.x - c.x, top.y - c.y),
        gap: 10,
        tone: "draft",
        vertical: upright(tl, tr),
        fields: [stepper("w", t("Edit.rectWidth"), r.w)],
      });
      groups.push({
        key: `rect:${ri}:h`,
        anchor: right,
        dir: normalize(right.x - c.x, right.y - c.y, { x: 1, y: 0 }),
        gap: 10,
        tone: "draft",
        vertical: upright(tr, br),
        minTop: tr.y,
        fields: [stepper("h", t("Edit.rectHeight"), r.h)],
      });
    }
  }

  // Drafted line: its length (along curves; a closed shape's perimeter), beside the point half
  // way along it. Not while the pen is still adding points.
  const di = settings.selectedDraftingLineIndex;
  if (interactable && di >= 0 && di < settings.draftingLines.length && settings.penLineIndex !== di) {
    const dl = settings.draftingLines[di];
    const half = draftingLineHalfway(dl);
    const mid = transformPointSafe(half.point, m);
    const ahead = transformPointSafe({ x: half.point.x + half.tangent.x * 0.01, y: half.point.y + half.tangent.y * 0.01 }, m);
    if (mid && ahead && dl.nodes.length >= 2) {
      let n = normalize(-(ahead.y - mid.y), ahead.x - mid.x);
      // Whichever side is up on screen.
      if (n.y > 0) n = { x: -n.x, y: -n.y };
      const len = draftingLineLength(dl);
      groups.push({
        key: `dline:${di}`,
        anchor: mid,
        dir: n,
        gap: 14,
        tone: "draft",
        fields: [{
          key: `dline:${di}:len`,
          value: round(pxToUnit(len, dl.unit)),
          unit: dl.unit,
          label: dl.closed ? t("Project.perimeter") : t("Project.lineLength"),
          kind: "stepper",
          step: dl.unit === "cm" ? 0.5 : 0.25,
          min: 0.1,
          onCommit: (num) => {
            if (num > 0) actions.updateDraftingLineDimensions(String(num), "");
          },
          onToggleUnit: () => actions.updateDraftingLineUnit(dl.unit === "cm" ? "in" : "cm"),
        }],
      });
    }
  }

  return groups;
}

interface FieldEl {
  wrap: HTMLElement;
  input: HTMLInputElement;
  /** The unit button or suffix (text boxes only). */
  unit: HTMLElement | null;
  spec: MeasureFieldSpec;
}

interface GroupEl {
  el: HTMLElement;
  fields: Map<string, FieldEl>;
  spec: MeasureGroupSpec;
}

/** Keeps the measurement boxes in a layer over the workspace in step with getGroups(). */
export class MeasureInputs {
  readonly root: HTMLElement;
  private groups = new Map<string, GroupEl>();
  private observer: MutationObserver | null = null;
  private onViewport = () => this.sync();
  private frame: number | null = null;

  constructor(private getGroups: () => MeasureGroupSpec[], watch: Element[] = []) {
    this.root = document.createElement("div");
    this.root.className = "measure-inputs";
    // Taps and wheel in a box must not reach the workspace (pan, deselect, draw).
    for (const type of ["pointerdown", "pointermove", "pointerup", "wheel", "touchstart", "mousedown", "dblclick"]) {
      this.root.addEventListener(type, (e) => {
        if ((e.target as HTMLElement).closest?.(".measure-group")) e.stopPropagation();
      }, { passive: true });
    }
    if (typeof MutationObserver !== "undefined" && watch.length) {
      // The overlays redraw whenever the view or the selection changes; follow them.
      this.observer = new MutationObserver(() => this.scheduleSync());
      for (const w of watch) this.observer.observe(w, { childList: true, attributes: true, attributeFilter: ["style"] });
    }
    window.visualViewport?.addEventListener("resize", this.onViewport);
    window.visualViewport?.addEventListener("scroll", this.onViewport);
  }

  private scheduleSync() {
    if (this.frame !== null) return;
    this.frame = requestAnimationFrame(() => {
      this.frame = null;
      this.sync();
    });
  }

  sync() {
    let specs: MeasureGroupSpec[] = [];
    try {
      specs = this.getGroups();
    } catch {
      specs = [];
    }
    const seen = new Set<string>();
    for (const spec of specs) {
      seen.add(spec.key);
      let g = this.groups.get(spec.key);
      if (!g) {
        const el = document.createElement("div");
        g = { el, fields: new Map(), spec };
        this.groups.set(spec.key, g);
        this.root.appendChild(el);
      }
      g.spec = spec;
      const isStepper = spec.fields.some((f) => f.kind === "stepper");
      g.el.className = `measure-group tone-${spec.tone}${isStepper ? " measure-stepper-group" : ""}${spec.vertical ? " is-vertical" : ""}`;
      this.syncFields(g);
      this.place(g);
    }
    for (const [key, g] of this.groups) {
      if (!seen.has(key)) {
        g.el.remove();
        this.groups.delete(key);
      }
    }
  }

  private syncFields(g: GroupEl) {
    const keys = new Set(g.spec.fields.map((f) => f.key));
    for (const [key, f] of g.fields) {
      if (!keys.has(key)) {
        f.wrap.remove();
        g.fields.delete(key);
      }
    }
    g.spec.fields.forEach((spec, i) => {
      let f = g.fields.get(spec.key);
      // A field that changed kind (or a stepper whose step/unit changed) is rebuilt.
      if (f && (f.spec.kind !== spec.kind || f.spec.step !== spec.step || f.spec.unit !== spec.unit) && document.activeElement !== f.input) {
        f.wrap.remove();
        g.fields.delete(spec.key);
        f = undefined;
      }
      if (!f) {
        f = spec.kind === "stepper" ? this.createStepperField(spec) : this.createField(spec);
        g.fields.set(spec.key, f);
      }
      f.spec = spec;
      // Keep the spec's order. Only move a box when it's out of place: moving the focused one
      // would take the focus (and the keyboard) away.
      if (g.el.children[i] !== f.wrap) g.el.insertBefore(f.wrap, g.el.children[i] ?? null);
      if (document.activeElement !== f.input && f.input.value !== spec.value) {
        if (spec.kind === "stepper") {
          (f.wrap as any).setValue?.(Number(spec.value) || 0);
        } else {
          f.input.value = spec.value;
          sizeInput(f.input);
        }
      }
      f.input.setAttribute("aria-label", spec.label);
      if (spec.kind === "stepper") {
        if (spec.unit) {
          (f.wrap as any).setUnit?.(spec.unit);
        }
      } else {
        if (!f.unit) return;
        const unitText = spec.unit;
        if (f.unit.textContent !== unitText) f.unit.textContent = unitText;
        if (spec.unit !== "°") {
          f.unit.title = spec.unit === "cm" ? t("Core.switchToInches") : t("Core.switchToCm");
          f.unit.setAttribute("aria-label", f.unit.title);
        }
      }
    });
  }

  /** A − value + stepper, committing each change as it happens. */
  private createStepperField(spec: MeasureFieldSpec): FieldEl {
    const field = { spec } as FieldEl;
    const stepper = renderStepper(
      Number(spec.value) || 0,
      spec.min ?? null,
      null,
      (val) => field.spec.onCommit(val, null),
      spec.step ?? 1,
      false,
      undefined,
      spec.unit ? {
        unit: spec.unit,
        onToggleUnit: spec.onToggleUnit,
        title: spec.unit === "°" ? undefined : (spec.unit === "cm" ? t("Core.switchToInches") : t("Core.switchToCm")),
      } : undefined,
    );
    stepper.classList.add("measure-stepper");
    field.wrap = stepper;
    field.input = stepper.querySelector("input") as HTMLInputElement;
    field.unit = stepper.querySelector(".stepper-unit") as HTMLElement | null;
    // Show the settled value once you're done typing.
    field.input.addEventListener("blur", () => requestAnimationFrame(() => this.sync()));
    return field;
  }

  private createField(spec: MeasureFieldSpec): FieldEl {
    const wrap = document.createElement("label");
    wrap.className = "measure-field";
    const input = document.createElement("input");
    input.type = "text";
    input.inputMode = "decimal";
    input.autocomplete = "off";
    input.spellcheck = false;
    input.className = "measure-input";
    input.value = spec.value;
    sizeInput(input);

    const isAngle = spec.unit === "°";
    const unit = document.createElement(isAngle ? "span" : "button");
    unit.className = isAngle ? "measure-suffix" : "measure-unit";
    if (!isAngle) (unit as HTMLButtonElement).type = "button";
    unit.textContent = spec.unit;
    wrap.append(input, unit);

    const field: FieldEl = { wrap, input, unit, spec };
    let original = spec.value;
    let cancelled = false;

    input.addEventListener("focus", () => {
      original = input.value;
      cancelled = false;
      input.select();
      this.sync();
    });
    input.addEventListener("input", () => {
      sizeInput(input);
      const p = parseMeasure(input.value);
      const s = field.spec;
      // Live only in the box's own unit; a typed unit switch waits for Enter.
      if (s.onLive && p.num !== null && (!p.unit || p.unit === s.unit)) s.onLive(p.expr);
    });
    input.addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        e.preventDefault();
        input.blur();
      } else if (e.key === "Escape") {
        e.preventDefault();
        cancelled = true;
        input.value = original;
        const p = parseMeasure(original);
        if (field.spec.onLive && p.num !== null) field.spec.onLive(p.expr);
        input.blur();
      }
    });
    input.addEventListener("blur", () => {
      if (!cancelled) {
        const p = parseMeasure(input.value);
        if (p.num !== null) field.spec.onCommit(p.num, p.unit);
      }
      // Show the settled value (math replaced by its result).
      requestAnimationFrame(() => this.sync());
    });

    if (!isAngle) {
      // Keep the focus where it is (a tap on the unit shouldn't close the keyboard).
      unit.addEventListener("mousedown", (e) => e.preventDefault());
      unit.addEventListener("click", (e) => {
        e.preventDefault();
        field.spec.onToggleUnit?.();
        this.sync();
      });
    }
    return field;
  }

  private place(g: GroupEl) {
    const el = g.el;
    const { anchor, dir, gap } = g.spec;
    // Turned a quarter turn about its centre: on screen it's as wide as it is tall unturned.
    const boxW = el.offsetWidth;
    const boxH = el.offsetHeight;
    const vertical = !!g.spec.vertical;
    const w = vertical ? boxH : boxW;
    const h = vertical ? boxW : boxH;
    const reach = gap + Math.abs(dir.x) * (w / 2) + Math.abs(dir.y) * (h / 2);
    let left = anchor.x + dir.x * reach - w / 2;
    let top = anchor.y + dir.y * reach - h / 2;

    // Stay on screen, and above the on-screen keyboard while typing.
    const margin = 8;
    const W = this.root.clientWidth || window.innerWidth;
    let H = this.root.clientHeight || window.innerHeight;
    const vv = window.visualViewport;
    if (vv && el.contains(document.activeElement)) {
      const rootTop = this.root.getBoundingClientRect().top;
      H = Math.min(H, vv.offsetTop + vv.height - rootTop);
    }
    left = Math.max(margin, Math.min(left, W - w - margin));
    top = Math.max(margin, Math.min(top, H - h - margin));
    if (g.spec.minTop !== undefined && H - h - margin >= g.spec.minTop) {
      top = Math.max(top, g.spec.minTop);
    }
    if (vertical) {
      // Place the unturned box so its centre lands on the turned box's centre.
      const x = left + w / 2 - boxW / 2;
      const y = top + h / 2 - boxH / 2;
      el.style.transform = `translate(${Math.round(x)}px, ${Math.round(y)}px) rotate(-90deg)`;
    } else {
      el.style.transform = `translate(${Math.round(left)}px, ${Math.round(top)}px)`;
    }
  }

  destroy() {
    this.observer?.disconnect();
    if (this.frame !== null) cancelAnimationFrame(this.frame);
    window.visualViewport?.removeEventListener("resize", this.onViewport);
    window.visualViewport?.removeEventListener("scroll", this.onViewport);
    this.root.remove();
    this.groups.clear();
  }
}

function sizeInput(input: HTMLInputElement) {
  input.style.width = `${Math.max(2, input.value.length) + 0.5}ch`;
}
