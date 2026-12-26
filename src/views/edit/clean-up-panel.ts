/**
 * Clean up outlines, in the Layers tab. What it would do is in the pattern as a draft
 * (engine/clean-up-draft.ts): shown on it (the new outlines over the faded old lines, with a mark where a
 * gap was filled in) and listed in the tab, by size and piece, until it's applied or cancelled. A tap on
 * a line leaves it out, and on two loose ends joins them. Each of those is a step in the history.
 * Another tool or view, or closing the pattern, pauses it, and Continue in the tab goes back to it.
 */
import { renderButton } from "@/components/button";
import { el, showToast } from "@/lib/dom";
import { t, tCount } from "@/lib/i18n";
import { bboxContainsPoint, pointInPolygon } from "@/lib/pattern-geometry/polygon";
import type { Point2D } from "@/lib/pattern-geometry/types";
import * as Engine from "./engine";
import { flatPoints } from "./engine/clean-outline";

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

/** Looking for the outlines, before there's a draft. */
interface Looking {
  /** Stops it. */
  stop: () => void;
  failed: boolean;
  /** What was found, when there's nothing in it to make a draft of: only that is said. */
  nothing: Engine.CleanUpPlan | null;
}

let looking: Looking | null = null;
/** The draft is put aside for now. So it is when a pattern's opened. */
let paused = true;
/** Fixes by hand still to be worked out: the first is being. Each goes in the draft, as a step, once it is. */
let fixing: Engine.HandFix[] = [];
let stopFixing = () => {};
/** The loose end tapped first, to join to the next one tapped, in the draft as it was then. */
let joinFrom: { end: Engine.MarkedEnd; of: unknown } | null = null;
let highlighted: string | null = null;
let actions: CleanUpActions | null = null;
/** The preview on the canvas, and what it shows. */
let preview: { layer: paper.Layer; of: string; draft: unknown } | null = null;

const draft = () => Engine.settings.cleanUp;

/** Whether it's open: the pattern's covered by its preview, and taps are its own. */
export const isCleaningUp = () => looking !== null || (draft() !== null && !paused);

/** Whether an unfinished one is put aside. */
export const isCleanUpPaused = () => draft() !== null && paused;

const isFixing = () => fixing.length > 0;
const pickedEnd = () => (joinFrom && joinFrom.of === draft() ? joinFrom.end : null);

function changed(): void {
  actions?.refresh();
  actions?.refreshCanvas();
}

/** Makes a change to the pattern or the draft, as a step of its own. */
function step(label: string, change: () => void): void {
  Engine.pushHistory(label);
  change();
  Engine.saveSettings();
  Engine.commitHistory();
}

/** Opens it: goes back to the draft there is, or looks for the outlines to make one. */
export function startCleaningUp(with_: CleanUpActions): void {
  looking?.stop();
  looking = null;
  Engine.deselectEverything();
  actions = with_;
  paused = false;
  highlighted = null;
  if (draft()) return workOutFixes();
  const state: Looking = { stop: () => {}, failed: false, nothing: null };
  looking = state;
  let done = false;
  const stop = Engine.findCleanUp((plan) => {
    done = true;
    if (looking !== state) return;
    if (!plan) state.failed = true;
    else if (!Engine.hasAnythingToDraft(plan)) state.nothing = plan;
    else {
      looking = null;
      step(t("Edit.historyCleanUpStart"), () => Engine.draftCleanUp(plan));
    }
    changed();
  });
  if (!done) state.stop = stop;
}

/** Stops looking for outlines, if it is. */
function stopLooking(): boolean {
  if (!looking) return false;
  looking.stop();
  looking = null;
  return true;
}

/** Puts it aside (Escape, another tool), with its draft kept. False when it wasn't open. */
export function pauseCleaningUp(): boolean {
  const was = isCleaningUp();
  stopLooking();
  // Not in the middle of what's done next: gone on with after.
  stopFixing();
  paused = true;
  joinFrom = null;
  renderCleanUpPreview();
  return was;
}

/** Puts it aside as the pattern's closed, or another's opened: what isn't in the draft yet is let go. */
export function leaveCleaningUp(): void {
  pauseCleaningUp();
  fixing = [];
  highlighted = null;
  Engine.forgetCleanUp();
}

/** Undo, for what isn't a step yet: the last fix still being worked out, or looking for the outlines. False when there's neither. */
export function undoUnfinishedCleanUp(): boolean {
  if (stopLooking()) return true;
  if (paused || !isFixing()) return false;
  fixing.pop();
  if (!isFixing()) stopFixing();
  return true;
}

/** Whether Undo has something of its own here to take back. */
export const hasUnfinishedCleanUp = () => looking !== null || (!paused && isFixing());

/** Works out the fixes waiting, one at a time: each is looked for in the draft the one before left. */
function workOutFixes(): void {
  stopFixing();
  const fix = fixing[0];
  if (!fix) return;
  let done = false;
  let stop = () => {};
  stopFixing = () => {
    done = true;
    stop();
    stopFixing = () => {};
  };
  const stopThis = Engine.findCleanUp((plan) => {
    if (done || fixing[0] !== fix || !draft()) return;
    done = true;
    fixing.shift();
    if (plan) step(t("from" in fix ? "Edit.historyCleanUpJoin" : fix.putBack ? "Edit.historyCleanUpPutBack" : "Edit.historyCleanUpLeaveOut"), () => Engine.draftCleanUp(plan));
    else showToast(t("Edit.cleanUpFailed"), 4000);
    workOutFixes();
    changed();
  }, fix);
  if (!done) stop = stopThis;
}

/** Adds a fix by hand. */
function addFix(fix: Engine.HandFix): void {
  joinFrom = null;
  fixing.push(fix);
  if (fixing.length === 1) workOutFixes();
}

/** The ids of the lines left out, with those still being worked out. */
function leftOutNow(): Set<string> {
  const ids = new Set(Engine.linesLeftOut().map((l) => String(l.id)));
  for (const fix of fixing) {
    if ("from" in fix) continue;
    for (const id of fix.lines) {
      if (fix.putBack) ids.delete(id);
      else ids.add(id);
    }
  }
  return ids;
}

function cancel(): void {
  fixing = [];
  stopFixing();
  if (!stopLooking() && draft()) step(t("Edit.historyCleanUpCancel"), Engine.dropDraft);
  changed();
}

function apply(): void {
  if (!draft() || isFixing()) return;
  const count = Engine.cleanUpPieces().filter((p) => Engine.outlinesToSwap(p).length > 0).length;
  step(t("Edit.historyCleanUp"), () => {
    Engine.applyCleanUp();
    Engine.syncLayoutCopies();
  });
  changed();
  showToast(tCount("Edit.cleanedUp", count), 4000);
}

/** A width in the unit the pattern's fabric is measured in. */
function widthText(units: number): string {
  const metric = Engine.activeFabric().unit === "cm";
  const value = metric ? Math.round((units / 96) * 25.4) / 10 : Math.round((units / 96) * 8) / 8;
  return `${Engine.formatFabricSize(value, metric ? "cm" : "in")} ${metric ? "cm" : "in"}`;
}

/** The sizes unticked, by their place in the draft's. */
const sizesOff = (): ReadonlySet<number> => new Set(draft()?.sizesOff);

/** Why a piece needs a look, if it does. */
function reasonsOf(piece: Engine.ListedPiece, sizes: readonly { name: string }[]): string[] {
  if (piece.altered) return [t("Edit.cleanUpAltered")];
  const off = sizesOff();
  const shown = piece.outlines.filter((o) => !off.has(o.size));
  const reasons: string[] = [];
  const unclosed = piece.unclosed.filter((size) => !off.has(size)).map((size) => sizes[size].name);
  if (unclosed.length > 0) reasons.push(t("Edit.cleanUpUnclosed").replace("{sizes}", unclosed.join(", ")));
  const gap = Engine.widestGap(shown);
  if (gap >= WIDE_GAP) reasons.push(t("Edit.cleanUpGap").replace("{width}", widthText(gap)));
  if (shown.some((o) => o.state === "attached")) reasons.push(t("Edit.cleanUpAttached"));
  return reasons;
}

function rectOf({ minX, minY, maxX, maxY }: Engine.ListedPiece["box"]): paper.Rectangle {
  return new Engine.paperScope!.Rectangle(minX, minY, maxX - minX, maxY - minY);
}

/** Picks a piece out, on the pattern and in the list. */
function highlight(id: string | null): void {
  highlighted = id;
  changed();
}

function pieceRow(piece: Engine.ListedPiece, reasons: string[]): HTMLElement {
  const canClean = piece.outlines.some((o) => o.state === "drawn");
  const ticked = canClean && !draft()!.piecesOff.includes(piece.id);
  const active = highlighted === piece.id;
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
          step(t("Edit.historyCleanUpTick"), () => Engine.toggleCleanUpPiece(piece.id));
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

function sizeChips(sizes: readonly { name: string }[]): HTMLElement[] {
  if (sizes.length < 2) return [];
  const chips = sizes.map((size, i) => {
    const on = !sizesOff().has(i);
    return el("button", {
      type: "button",
      class: `layer-chip ${on ? "active" : ""}`.trim(),
      "aria-pressed": String(on),
      onclick: () => {
        step(t("Edit.historyCleanUpTick"), () => Engine.toggleCleanUpSize(i));
        changed();
      },
    }, [size.name]);
  });
  return [el("p", { class: "edit-drawer-note" }, [t("Edit.cleanUpSizes")]), el("div", { class: "edit-clean-up-sizes", role: "group", "aria-label": t("Edit.cleanUpSizes") }, chips)];
}

/** What the Layers tab holds while it's open: Cancel and Apply in the action bar, then the sizes and pieces. */
export function renderCleanUpTab(with_: CleanUpActions): { actions: HTMLElement[]; body: HTMLElement[] } {
  actions = with_;
  const nothing = looking?.nothing;
  const sizes = draft()?.sizes ?? nothing?.sizes ?? [];
  const pieces = looking && !nothing ? [] : Engine.cleanUpPieces(nothing ?? undefined);
  const bar = [
    renderButton({ variant: "ghost", className: "edit-clean-up-cancel", icon: "close", text: t("Common.cancel"), onclick: cancel }),
    renderButton({ variant: "done", className: "edit-clean-up-apply", icon: "check", text: t("Common.apply"), disabled: isFixing() || !pieces.some((p) => Engine.outlinesToSwap(p).length > 0), onclick: apply }),
  ];
  const note = (text: string) => el("p", { class: "edit-drawer-note", role: "status" }, [text]);
  if (looking && !nothing) return { actions: bar, body: [note(t(looking.failed ? "Edit.cleanUpFailed" : "Edit.cleanUpLooking"))] };
  const canClean = pieces.some((p) => p.outlines.some((o) => o.state === "drawn"));
  const foundAny = nothing ? nothing.layers.some((l) => l.outlines.length > 0) : Engine.foundOutlines();
  const looseEnds = endsShown().length;
  const hint = (text: string) => el("p", { class: "edit-drawer-note edit-clean-up-hint" }, [text]);
  const listed = pieces.map((piece) => ({ piece, reasons: reasonsOf(piece, sizes) }));
  // The ones to look at first, and those it can't do anything for last.
  const place = ({ piece, reasons }: (typeof listed)[number]) => (piece.altered ? 2 : reasons.length > 0 ? 0 : 1);
  listed.sort((a, b) => place(a) - place(b));
  return {
    actions: bar,
    body: [
      ...(isFixing() ? [note(t("Edit.cleanUpLooking"))] : []),
      ...(draft() ? (pickedEnd() ? [hint(t("Edit.cleanUpJoinNext"))] : [hint(t("Edit.cleanUpLineHint")), ...(looseEnds > 0 ? [hint(t("Edit.cleanUpJoinHint"))] : [])]) : []),
      ...(canClean ? sizeChips(sizes) : !foundAny ? [note(t("Edit.cleanUpNoneClosed"))] : looseEnds === 0 ? [note(t("Edit.cleanUpNone"))] : []),
      ...(listed.length > 0 ? [el("p", { class: "edit-drawer-note" }, [t("Edit.pieces")]), el("div", { class: "edit-clean-up-list" }, listed.map(({ piece, reasons }) => pieceRow(piece, reasons)))] : []),
    ],
  };
}

/** For the top of the Layers tab while an unfinished one is put aside: that it is, and Continue. */
export function cleanUpPausedNote(goOn: () => void): HTMLElement[] {
  if (!isCleanUpPaused()) return [];
  return [
    el("div", { class: "edit-clean-up-paused", role: "status" }, [
      el("span", {}, [t("Edit.cleanUpPaused")]),
      renderButton({ variant: "primary", className: "edit-clean-up-continue", icon: "cleaning_services", text: t("Edit.cleanUpContinue"), onclick: goOn }),
    ]),
  ];
}

/** The loose ends marked on the pattern, of the sizes ticked. With one picked, only its size's: the others can be close by. */
function endsShown(): Engine.MarkedEnd[] {
  const from = pickedEnd();
  return Engine.cleanUpEnds().filter((e) => !from || (e.layer === from.layer && e.size === from.size));
}

const samePoint = (a: Point2D, b: Point2D) => a.x === b.x && a.y === b.y;

/** A tap on or near a loose end: the first is picked, and the second joined to it. False when there's none there. */
function tapLooseEnd(at: Point2D, within: number): boolean {
  const marked = endsShown();
  const from = pickedEnd();
  // One marked is likelier to be meant than any other end there. The nearest counts: two can both be under a finger.
  const near = Engine.nearestEnd(marked, at, within);
  if (from) {
    // Itself, or nowhere near an end: it's let go.
    joinFrom = null;
    const to = near ?? Engine.nearestEnd(Engine.cleanUpEndsToJoin(from), at, within);
    if (to && !samePoint(to.at, from.at)) addFix({ from, to: to.at });
    return true;
  }
  if (near) joinFrom = { end: near, of: draft() };
  return !!near;
}

/** A tap on a line an outline's drawn from leaves it out, or puts it back. False when there's none there. */
function tapLine(at: Point2D, within: number): boolean {
  const lines = Engine.cleanUpLineAt(at, within);
  if (!lines) return false;
  addFix({ lines, putBack: leftOutNow().has(lines[0]) });
  return true;
}

/**
 * A tap on the pattern while it's open, `within` this far of what it's on: a loose end, then a line.
 * Anywhere else, the smallest piece there is picked out in the list.
 */
export function handleCleanUpTap(pt: paper.Point, within: number): void {
  if (!draft()) return;
  const at = { x: pt.x, y: pt.y };
  // While a fix is worked out the lines are the same, but the ends may not be.
  if ((!isFixing() && tapLooseEnd(at, within)) || tapLine(at, within / 2)) return changed();
  const hit = Engine.cleanUpPieces()
    .flatMap((piece) => piece.outlines.slice(0, 1).flatMap(({ line }) => (line && bboxContainsPoint(piece.box, at) ? [{ piece, points: flatPoints(line) }] : [])))
    .filter(({ points }) => pointInPolygon(at, points))
    .sort((a, b) => boxArea(a.piece.box) - boxArea(b.piece.box))[0];
  highlight(hit?.piece.id ?? null);
  if (hit) document.querySelector(`.edit-clean-up-row[data-piece="${hit.piece.id}"]`)?.scrollIntoView({ block: "nearest" });
}

const boxArea = (box: Engine.ListedPiece["box"]) => (box.maxX - box.minX) * (box.maxY - box.minY);

/** The draft's own lines are hidden and locked: copies of them to show aren't. */
const SHOWN = { visible: true, locked: false };

/** The new outlines over the pattern, faded, with a mark on each gap filled in. On a layer of the app's own, so it's never saved. */
export function renderCleanUpPreview(): void {
  const scope = Engine.paperScope;
  const zoom = Math.max(0.05, Engine.settings.zoom || 1);
  const shown = isCleaningUp() && scope?.project ? draft() : null;
  const from = pickedEnd();
  const of = [highlighted, Engine.historyStamp(), fixing.length, from?.at.x, from?.at.y, zoom].join("|");
  if (shown && preview?.draft === shown && preview.of === of && preview.layer.isInserted()) return;
  preview?.layer.remove();
  preview = null;
  if (!scope || !shown) return;
  // While a fix is worked out, the ends may not be loose any more.
  const ends = isFixing() ? [] : endsShown();
  const pieces = Engine.cleanUpPieces();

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
  const boxes = Engine.gradablePieces().map((l) => l.bounds).filter((b) => b.width > 0 || b.height > 0);
  if (boxes.length > 0) add(new scope.Path.Rectangle(boxes.reduce((a, b) => a.unite(b)).expand(40)), { fillColor: tinted(Engine.settings.svgBackgroundColor || "#ffffff", 0.65) });

  for (const piece of pieces) {
    const unticked = shown.piecesOff.includes(piece.id);
    const bold = highlighted === piece.id;
    // Clean already: shown too, so it doesn't look missed.
    if (!unticked) for (const { state, line, size } of piece.outlines) {
      if (state === "already" && line && !shown.sizesOff.includes(size)) add(line.clone({ insert: false }), { strokeColor: NEW_LINE, strokeWidth: bold ? 3 : 1.5, dashArray: [], fillColor: null });
    }
    const outlines = unticked ? piece.outlines.filter((o) => o.state === "drawn").slice(0, 1) : Engine.outlinesToSwap(piece);
    for (const [i, { line, gaps }] of outlines.entries()) {
      add(line!.clone({ insert: false }), {
        ...SHOWN,
        strokeColor: unticked ? LEFT_OUT : NEW_LINE,
        strokeWidth: unticked ? 1 : bold ? 3 : 1.5,
        dashArray: unticked ? [6, 5] : [],
        fillColor: bold && i === 0 ? tinted(unticked ? LEFT_OUT : NEW_LINE, 0.12) : null,
      });
      if (unticked) continue;
      for (const gap of gaps) {
        add(gap.clone({ insert: false }), { ...SHOWN, strokeColor: GAP_MARK, strokeWidth: 3 });
        if (gap.length >= WIDE_GAP) add(new scope.Path.Circle(gap.bounds.center, gap.length / 2 + 8 / zoom), { strokeColor: GAP_MARK, strokeWidth: 2 });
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
  for (const item of Engine.linesWithIds(leftOutNow())) add(item.clone({ insert: false }), { strokeColor: LINE_LEFT_OUT, strokeWidth: 2.5, dashArray: [7, 5], fillColor: null, opacity: 1 });
  for (const gap of Engine.gapsJoined()) add(gap.clone({ insert: false }), { ...SHOWN, strokeColor: GAP_MARK, strokeWidth: 3 });
  for (const fix of fixing) if ("from" in fix) add(new scope.Path.Line(new scope.Point(fix.from.at.x, fix.from.at.y), new scope.Point(fix.to.x, fix.to.y)), { strokeColor: GAP_MARK, strokeWidth: 3 });
  for (const { at } of ends) {
    const picked = from && samePoint(from.at, at);
    add(new scope.Path.Circle(new scope.Point(at.x, at.y), END_RING / zoom), { strokeColor: GAP_MARK, strokeWidth: 2.5, fillColor: picked ? GAP_MARK : tinted("#ffffff", 0.7) });
  }
  preview = { layer, of, draft: shown };
}
