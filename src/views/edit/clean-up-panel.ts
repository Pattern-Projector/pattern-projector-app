/**
 * Clean up outlines, in the Layers tab: what it would do is shown on the pattern (the new outlines
 * over the faded old lines, with a mark where a gap was filled in) and listed in the tab, by size and
 * piece, before anything's changed. A tap on a line leaves it out, and on two loose ends joins them.
 * The engine works it out and does it (engine/clean-up.ts).
 */
import { renderButton } from "@/components/button";
import { el, showToast } from "@/lib/dom";
import { t, tCount } from "@/lib/i18n";
import type { LooseEnd } from "@/lib/pattern-geometry/loose-ends";
import { bboxContainsPoint, pointInPolygon } from "@/lib/pattern-geometry/polygon";
import type { Point2D } from "@/lib/pattern-geometry/types";
import * as Engine from "./engine";

interface CleanUpActions {
  refresh: () => void;
  refreshCanvas: () => void;
  showRect?: (rect: paper.Rectangle) => void;
}

/** A filled gap this wide, in pattern units (3/8 in), is worth a look. */
const WIDE_GAP = 36;
const NEW_LINE = "#2563eb";
const GAP_MARK = "#ef4444";
const LEFT_OUT = "#6b7280";
const LINE_LEFT_OUT = "#d97706";
/** How big a loose end's ring is, in screen pixels. */
const END_RING = 8;

/** The clean-up after each fix by hand, and each piece or size ticked or unticked, for Undo. */
interface FixStep {
  fixes: Engine.CleanUpFixes;
  /** Pieces unticked, by id, and sizes, by their place in the plan's. */
  leftOut: ReadonlySet<string>;
  sizesOff: ReadonlySet<number>;
  /** What it would do, or null while that's worked out, or when it couldn't be. */
  plan: Engine.CleanUpPlan | null;
}

interface CleanUpState {
  /** As it was found, then after each fix, and which of them is showing. */
  steps: FixStep[];
  at: number;
  failed: boolean;
  /** The loose end tapped first, to join to the next one tapped. */
  joinFrom: { end: LooseEnd; layer: number } | null;
  /** Stops working it out. */
  stop: () => void;
  /** The pattern it was worked out from: changed since (an undo, a piece moved), it's worked out again. */
  stamp: string;
  highlighted: string | null;
}

let open: CleanUpState | null = null;
let actions: CleanUpActions | null = null;
/** The preview on the canvas, and what it shows. */
let preview: { layer: paper.Layer; of: string; plan: Engine.CleanUpPlan } | null = null;

export function isCleaningUp(): boolean {
  return open !== null;
}

/** The clean-up to show: with the last fix or, while that's worked out, as it was before. */
function shownPlan(): Engine.CleanUpPlan | null {
  if (!open) return null;
  for (let i = open.at; i >= 0; i--) if (open.steps[i].plan) return open.steps[i].plan;
  return null;
}

/** Whether what's showing is still being worked out. */
const isBusy = () => !!open && !open.steps[open.at].plan;

/** The pieces and sizes unticked. */
const leftOut = (): ReadonlySet<string> => open?.steps[open.at].leftOut ?? new Set();
const sizesOff = (): ReadonlySet<number> => open?.steps[open.at].sizesOff ?? new Set();

/** Works out the step showing, if it isn't yet: from the one before, so only what a fix changes is looked for again. */
function workOut(): void {
  const state = open;
  if (!state) return;
  state.stop();
  state.stop = () => {};
  const step = state.steps[state.at];
  if (step.plan) return;
  const from = shownPlan();
  let done = false;
  const stop = Engine.planCleanUpInBackground(
    (plan) => {
      done = true;
      if (open !== state) return;
      step.plan = plan;
      if (!plan && state.at > 0) {
        // This fix couldn't be worked out: it's taken off.
        state.steps.length = state.at;
        state.at--;
        showToast(t("Edit.cleanUpFailed"), 4000);
        // The one before might not have been worked out either.
        workOut();
      } else state.failed = !plan;
      changed();
    },
    from ? { from, fixes: step.fixes } : undefined,
  );
  if (!done) state.stop = stop;
}

/** Adds a step, which Undo takes off. */
function addStep(change: Partial<FixStep>): void {
  if (!open) return;
  open.steps = [...open.steps.slice(0, open.at + 1), { ...open.steps[open.at], ...change }];
  open.at++;
  open.joinFrom = null;
  workOut();
}

/** Adds a fix by hand. */
const fix = (fixes: Engine.CleanUpFixes) => addStep({ fixes, plan: null });

/** Ticks or unticks a piece or a size. */
function toggle<T>(set: ReadonlySet<T>, one: T): Set<T> {
  const next = new Set(set);
  if (!next.delete(one)) next.add(one);
  return next;
}

export const canRedoCleanUp = () => !!open && open.at < open.steps.length - 1;

/** Undo while it's open: the last fix or tick or, with none left, it's closed. False when it isn't open. */
export function undoCleanUp(): boolean {
  if (!open) return false;
  if (open.at === 0) return cancelCleaningUp();
  open.at--;
  open.joinFrom = null;
  workOut();
  return true;
}

/** Redo while it's open: only its own fixes and ticks, as the pattern isn't to change under it. False when it isn't open. */
export function redoCleanUp(): boolean {
  if (!open) return false;
  if (canRedoCleanUp()) {
    open.at++;
    open.joinFrom = null;
    workOut();
  }
  return true;
}

/** Opens it, or works it out again after the pattern has changed. */
export function startCleaningUp(with_: CleanUpActions): void {
  open?.stop();
  Engine.deselectEverything();
  actions = with_;
  open = { steps: [{ fixes: Engine.NO_FIXES, leftOut: new Set(), sizesOff: new Set(), plan: null }], at: 0, failed: false, joinFrom: null, stop: () => {}, stamp: Engine.historyStamp(), highlighted: null };
  workOut();
}

/** Closes it with the pattern as it was (Cancel, Escape, another tool), if it's open. */
export function cancelCleaningUp(): boolean {
  if (!open) return false;
  open.stop();
  open = null;
  renderCleanUpPreview();
  return true;
}

function changed(): void {
  actions?.refresh();
  actions?.refreshCanvas();
}

/** The outlines of a piece that would be drawn again, with the sizes and pieces ticked. */
function toDraw(piece: Engine.PlannedPiece) {
  if (!open || leftOut().has(piece.id)) return [];
  return piece.outlines.filter((o) => o.clean && !sizesOff().has(o.outline.size));
}

function apply(): void {
  const plan = shownPlan();
  if (!open || !plan || isBusy() || !actions) return;
  // Changed since it was worked out, with the tab not drawn again yet.
  if (open.stamp !== Engine.historyStamp()) return startCleaningUp(actions);
  const choice = { leaveOut: leftOut(), sizes: new Set(plan.sizes.flatMap((_, i) => (sizesOff().has(i) ? [] : [i]))) };
  const count = plan.pieces.filter((p) => toDraw(p).length > 0).length;
  cancelCleaningUp();
  Engine.pushHistory(t("Edit.historyCleanUp"));
  Engine.cleanUpOutlines(plan, choice);
  Engine.syncLayoutCopies();
  Engine.saveSettings();
  changed();
  showToast(tCount("Edit.cleanedUp", count), 4000);
}

/** A width in the unit the pattern's fabric is measured in. */
function widthText(units: number): string {
  const metric = Engine.activeFabric().unit === "cm";
  const value = metric ? Math.round((units / 96) * 25.4) / 10 : Math.round((units / 96) * 8) / 8;
  return `${Engine.formatFabricSize(value, metric ? "cm" : "in")} ${metric ? "cm" : "in"}`;
}

/** Why a piece needs a look, if it does. */
function reasonsOf(piece: Engine.PlannedPiece, plan: Engine.CleanUpPlan): string[] {
  if (piece.altered) return [t("Edit.cleanUpAltered")];
  const off = sizesOff();
  const reasons: string[] = [];
  const unclosed = piece.unclosed.filter((size) => !off.has(size)).map((size) => plan.sizes[size].name);
  if (unclosed.length > 0) reasons.push(t("Edit.cleanUpUnclosed").replace("{sizes}", unclosed.join(", ")));
  const gap = Engine.widestGap(piece.outlines.filter((o) => !off.has(o.outline.size)));
  if (gap >= WIDE_GAP) reasons.push(t("Edit.cleanUpGap").replace("{width}", widthText(gap)));
  if (piece.outlines.some((o) => o.attached && !off.has(o.outline.size))) reasons.push(t("Edit.cleanUpAttached"));
  return reasons;
}

function rectOf({ minX, minY, maxX, maxY }: Engine.PlannedPiece["box"]): paper.Rectangle {
  return new Engine.paperScope!.Rectangle(minX, minY, maxX - minX, maxY - minY);
}

/** Picks a piece out, on the pattern and in the list. */
function highlight(id: string | null): void {
  if (!open) return;
  open.highlighted = id;
  changed();
}

function pieceRow(piece: Engine.PlannedPiece, reasons: string[]): HTMLElement {
  const canClean = piece.outlines.some((o) => o.clean);
  const ticked = canClean && !leftOut().has(piece.id);
  const active = open!.highlighted === piece.id;
  return el("div", { class: `edit-clean-up-row ${active ? "active" : ""} ${canClean ? "" : "is-skipped"}`.trim(), "data-piece": piece.id }, [
    // The label's the room around the box, so it's easy to hit.
    el("label", { class: "edit-clean-up-tick" }, [
      el("input", {
        type: "checkbox",
        class: "ui-checkbox",
        "aria-label": t("Edit.cleanUpInclude").replace("{piece}", piece.name),
        checked: ticked,
        disabled: !canClean,
        onclick: () => {
          addStep({ leftOut: toggle(leftOut(), piece.id) });
          changed();
        },
      }),
    ]),
    el("button", {
      type: "button",
      class: "edit-clean-up-piece",
      "aria-pressed": String(active),
      onclick: () => {
        const box = rectOf(piece.box);
        actions?.showRect?.(box.expand(box.width * 0.1, box.height * 0.1));
        highlight(piece.id);
      },
    }, [el("span", {}, [piece.name]), ...reasons.map((r) => el("span", { class: "edit-clean-up-reason" }, [r]))]),
  ]);
}

function sizeChips(plan: Engine.CleanUpPlan): HTMLElement[] {
  if (plan.sizes.length < 2) return [];
  const chips = plan.sizes.map((size, i) => {
    const on = !sizesOff().has(i);
    return el("button", {
      type: "button",
      class: `layer-chip ${on ? "active" : ""}`.trim(),
      "aria-pressed": String(on),
      onclick: () => {
        addStep({ sizesOff: toggle(sizesOff(), i) });
        changed();
      },
    }, [size.name]);
  });
  return [el("p", { class: "edit-drawer-note" }, [t("Edit.cleanUpSizes")]), el("div", { class: "edit-clean-up-sizes", role: "group", "aria-label": t("Edit.cleanUpSizes") }, chips)];
}

/** What the Layers tab holds while it's open: Cancel and Apply in the action bar, then the sizes and pieces. */
export function renderCleanUpTab(with_: CleanUpActions): { actions: HTMLElement[]; body: HTMLElement[] } {
  actions = with_;
  if (open && open.stamp !== Engine.historyStamp()) startCleaningUp(with_);
  const plan = shownPlan();
  const bar = [
    renderButton({ variant: "ghost", className: "edit-clean-up-cancel", icon: "close", text: t("Common.cancel"), onclick: () => cancelCleaningUp() && changed() }),
    renderButton({ variant: "done", className: "edit-clean-up-apply", icon: "check", text: t("Common.apply"), disabled: isBusy() || !plan?.pieces.some((p) => toDraw(p).length > 0), onclick: apply }),
  ];
  const note = (text: string) => el("p", { class: "edit-drawer-note", role: "status" }, [text]);
  if (!plan) return { actions: bar, body: [note(t(open?.failed ? "Edit.cleanUpFailed" : "Edit.cleanUpLooking"))] };
  const canClean = plan.pieces.some((p) => p.outlines.some((o) => o.clean));
  const foundAny = plan.layers.some((l) => l.outlines.length > 0);
  const looseEnds = endsShown(plan).length;
  const hint = (text: string) => el("p", { class: "edit-drawer-note edit-clean-up-hint" }, [text]);
  const listed = plan.pieces.map((piece) => ({ piece, reasons: reasonsOf(piece, plan) }));
  // The ones to look at first, and those it can't do anything for last.
  const place = ({ piece, reasons }: (typeof listed)[number]) => (piece.altered ? 2 : reasons.length > 0 ? 0 : 1);
  listed.sort((a, b) => place(a) - place(b));
  return {
    actions: bar,
    body: [
      ...(isBusy() ? [note(t("Edit.cleanUpLooking"))] : []),
      ...(canClean || looseEnds > 0 ? (open?.joinFrom ? [hint(t("Edit.cleanUpJoinNext"))] : [hint(t("Edit.cleanUpLineHint")), ...(looseEnds > 0 ? [hint(t("Edit.cleanUpJoinHint"))] : [])]) : []),
      ...(canClean ? sizeChips(plan) : !foundAny ? [note(t("Edit.cleanUpNoneClosed"))] : looseEnds === 0 ? [note(t("Edit.cleanUpNone"))] : []),
      ...(listed.length > 0 ? [el("p", { class: "edit-drawer-note" }, [t("Edit.pieces")]), el("div", { class: "edit-clean-up-list" }, listed.map(({ piece, reasons }) => pieceRow(piece, reasons)))] : []),
    ],
  };
}

/** The loose ends marked on the pattern, of the sizes ticked. With one picked, only its size's: the others can be close by. */
const endsShown = (plan: Engine.CleanUpPlan) =>
  Engine.endsToPointOut(plan).filter(({ end, layer }) => (open?.joinFrom ? layer === open.joinFrom.layer && end.size === open.joinFrom.end.size : !sizesOff().has(end.size)));

/** A tap on or near a loose end: the first is picked, and the second joined to it. False when there's none there. */
function tapLooseEnd(plan: Engine.CleanUpPlan, at: Point2D, within: number): boolean {
  if (!open) return false;
  const marked = endsShown(plan).map((e) => ({ ...e, at: e.end.at }));
  const from = open.joinFrom;
  if (from) {
    const { end, layer } = from;
    // One marked is likelier to be meant than any other end there. The nearest counts: two can both be under a finger.
    const near = Engine.nearestEnd(marked, at, within);
    if (near && near.at.x === end.at.x && near.at.y === end.at.y) {
      open.joinFrom = null;
      return true;
    }
    const to = near ?? Engine.nearestEnd(Engine.endsToJoin(plan.layers[layer], end), at, within);
    if (to) {
      const { fixes } = open.steps[open.at];
      fix({ ...fixes, joined: [...fixes.joined, { layer, size: end.size, a: end.at, b: to.at }] });
      return true;
    }
    // Nowhere near an end: it's let go.
    open.joinFrom = null;
    return true;
  }
  const picked = Engine.nearestEnd(marked, at, within);
  if (!picked) return false;
  open.joinFrom = { end: picked.end, layer: picked.layer };
  return true;
}

/** A tap on a line an outline's drawn from leaves it out, or puts it back. False when there's none there. */
function tapLine(plan: Engine.CleanUpPlan, at: Point2D, within: number): boolean {
  if (!open) return false;
  const { fixes } = open.steps[open.at];
  const line = Engine.cleanUpLineAt(plan, at, within, { sizes: sizesOff(), pieces: leftOut() });
  if (!line) return false;
  const without = new Set(fixes.leftOut);
  const putBack = without.has(line[0]);
  for (const id of line) {
    if (putBack) without.delete(id);
    else without.add(id);
  }
  fix({ ...fixes, leftOut: without });
  return true;
}

/**
 * A tap on the pattern while it's open, `within` this far of what it's on: a loose end, then a line.
 * Anywhere else, the smallest piece there is picked out in the list.
 */
export function handleCleanUpTap(pt: paper.Point, within: number): void {
  const plan = shownPlan();
  if (!plan) return;
  const at = { x: pt.x, y: pt.y };
  // While a fix is worked out the lines are the same, but the ends may not be.
  if ((!isBusy() && tapLooseEnd(plan, at, within)) || tapLine(plan, at, within / 2)) return changed();
  const hit = plan.pieces
    .flatMap((piece) => piece.outlines.slice(0, 1).map(({ outline }) => ({ piece, loop: outline.loop })))
    .filter(({ loop }) => bboxContainsPoint(loop.bbox, at) && pointInPolygon(at, loop.points))
    .sort((a, b) => a.loop.area - b.loop.area)[0];
  highlight(hit?.piece.id ?? null);
  if (hit) document.querySelector(`.edit-clean-up-row[data-piece="${hit.piece.id}"]`)?.scrollIntoView({ block: "nearest" });
}

/** The new outlines over the pattern, faded, with a mark on each gap filled in. On a layer of the app's own, so it's never saved. */
export function renderCleanUpPreview(): void {
  const scope = Engine.paperScope;
  const plan = shownPlan();
  const zoom = Math.max(0.05, Engine.settings.zoom || 1);
  const of = open ? [[...leftOut()], [...sizesOff()], open.highlighted, open.at, isBusy(), open.joinFrom?.end.at.x, open.joinFrom?.end.at.y, zoom].join("|") : "";
  if (plan && preview?.plan === plan && preview.of === of && preview.layer.isInserted()) return;
  preview?.layer.remove();
  preview = null;
  if (!scope?.project || !open || !plan) return;
  const ends = isBusy() ? [] : endsShown(plan);
  if (plan.pieces.length === 0 && ends.length === 0) return;

  const before = scope.project.activeLayer;
  const layer = new scope.Layer({ data: { isHelper: true, isCleanUpPreview: true }, locked: true });
  before?.activate();
  const add = <T extends paper.Item>(item: T, style: object): T => {
    item.set({ strokeScaling: false, ...style });
    item.data = { isHelper: true };
    layer.addChild(item);
    return item;
  };
  const tinted = (colour: string, alpha: number) => {
    const c = new scope.Color(colour);
    c.alpha = alpha;
    return c;
  };

  // The old lines, faded.
  const boxes = plan.layers.map((l) => l.layer.bounds).filter((b) => b.width > 0 || b.height > 0);
  if (boxes.length > 0) add(new scope.Path.Rectangle(boxes.reduce((a, b) => a.unite(b)).expand(40)), { fillColor: tinted(Engine.settings.svgBackgroundColor || "#ffffff", 0.65) });

  for (const piece of plan.pieces) {
    const unticked = leftOut().has(piece.id);
    const bold = open.highlighted === piece.id;
    // Clean already: shown too, so it doesn't look missed.
    if (!unticked) for (const { already, outline } of piece.outlines) {
      if (already && !sizesOff().has(outline.size)) add(already.clone({ insert: false }), { strokeColor: NEW_LINE, strokeWidth: bold ? 3 : 1.5, dashArray: [], fillColor: null });
    }
    const outlines = unticked ? piece.outlines.filter((o) => o.clean).slice(0, 1) : toDraw(piece);
    for (const [i, { clean }] of outlines.entries()) {
      add(clean!.path.clone({ insert: false }), {
        strokeColor: unticked ? LEFT_OUT : NEW_LINE,
        strokeWidth: unticked ? 1 : bold ? 3 : 1.5,
        dashArray: unticked ? [6, 5] : [],
        fillColor: bold && i === 0 ? tinted(unticked ? LEFT_OUT : NEW_LINE, 0.12) : null,
      });
      if (unticked) continue;
      for (const gap of clean!.gaps) {
        const [a, b] = [new scope.Point(gap.a.x, gap.a.y), new scope.Point(gap.b.x, gap.b.y)];
        add(new scope.Path.Line(a, b), { strokeColor: GAP_MARK, strokeWidth: 3 });
        if (gap.length >= WIDE_GAP) add(new scope.Path.Circle(a.add(b).divide(2), gap.length / 2 + 8 / zoom), { strokeColor: GAP_MARK, strokeWidth: 2 });
      }
    }
    if (piece.outlines.length > 0) {
      const { x, y } = rectOf(piece.box).center;
      add(new scope.PointText({ point: [x, y], content: piece.name }), {
        fillColor: unticked ? LEFT_OUT : NEW_LINE,
        fontSize: Math.max(11, 14 / zoom),
        fontFamily: "sans-serif",
        fontWeight: "bold",
        justification: "center",
      });
    }
  }

  // What's fixed by hand: shown at once, while the outlines are worked out again.
  const { fixes } = open.steps[open.at];
  for (const id of fixes.leftOut) {
    const item = plan.layers.map((l) => l.found.items.get(id)).find((i) => i);
    if (item) add(item.clone({ insert: false }), { strokeColor: LINE_LEFT_OUT, strokeWidth: 2.5, dashArray: [7, 5], fillColor: null, opacity: 1 });
  }
  for (const { a, b } of fixes.joined) add(new scope.Path.Line(new scope.Point(a.x, a.y), new scope.Point(b.x, b.y)), { strokeColor: GAP_MARK, strokeWidth: 3 });
  for (const { end } of ends) {
    const picked = open.joinFrom?.end.at.x === end.at.x && open.joinFrom.end.at.y === end.at.y;
    add(new scope.Path.Circle(new scope.Point(end.at.x, end.at.y), END_RING / zoom), { strokeColor: GAP_MARK, strokeWidth: 2.5, fillColor: picked ? GAP_MARK : tinted("#ffffff", 0.7) });
  }
  preview = { layer, of, plan };
}
