/**
 * Clean up outlines, in the Layers tab. What it would do is in the pattern as a draft
 * (engine/clean-up-draft.ts): shown on it (the new outlines over the faded old lines, with a mark where a
 * gap was filled in) and listed in the tab, by size and piece, until it's applied or cancelled. A tap on
 * a line leaves it out. Edit points, on a piece in the list, opens the Points tool on one of its new
 * lines, and Done goes back to the list. Each change is a step in the history.
 * Another tool or view, or closing the pattern, pauses it, and Continue in the tab goes back to it.
 */
import { renderButton } from "@/components/button";
import { renderDropdown } from "@/components/dropdown";
import { renderToolbarGroup } from "@/components/toolbar";
import { el, showToast } from "@/lib/dom";
import { t, tCount } from "@/lib/i18n";
import { bboxContainsPoint, pointInPolygon } from "@/lib/pattern-geometry/polygon";
import * as Engine from "./engine";
import { flatPoints } from "./engine/clean-outline";

interface CleanUpActions {
  refresh: () => void;
  refreshCanvas: () => void;
  showRect?: (rect: paper.Rectangle) => void;
  /** Opens or closes the drawer the tab's in. */
  showDrawer?: (open: boolean) => void;
}

/** A filled gap this wide, in pattern units (3/8 in), is worth a look. */
const WIDE_GAP = 36;
const NEW_LINE = "#2563eb";
const GAP_MARK = "#ef4444";
const LEFT_OUT = "#6b7280";
const LINE_LEFT_OUT = "#d97706";
/** On a screen narrower than this, the drawer covers the pattern. */
const NARROW = 720;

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
let highlighted: string | null = null;
let actions: CleanUpActions | null = null;
/** The preview on the canvas, and what it shows. The line being edited is on its own, as it's drawn again at each move. */
let preview: { layer: paper.Layer; edited: paper.Group; of: string; draft: unknown } | null = null;

const draft = () => Engine.settings.cleanUp;

/** Whether it's open: the pattern's covered by its preview, and taps are its own. */
export const isCleaningUp = () => looking !== null || (draft() !== null && !paused);

/** Whether an unfinished one is put aside. */
export const isCleanUpPaused = () => draft() !== null && paused;

const isFixing = () => fixing.length > 0;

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
  if (draft()) return workOutFixes();
  highlighted = null;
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
  closePoints();
  renderCleanUpPreview();
  return was;
}

/** Puts the Points tool away, if it's open on one of the new lines. */
function closePoints(): boolean {
  const was = Engine.editedOutline() !== null;
  Engine.editOutline(null);
  if (!was) return false;
  Engine.settings.activeTool = "select";
  Engine.setSelectMore(false);
  Engine.clearPathHandles();
  return true;
}

/** Opens the Points tool on an outline's new line. */
function editPoints(piece: Engine.ListedPiece, id: number): void {
  const wasOpen = Engine.editedOutline() !== null;
  Engine.deselectEverything();
  Engine.editOutline(id);
  Engine.settings.activeTool = "node";
  highlighted = piece.id;
  if (!wasOpen) {
    Engine.settings.nodeSelectTool = "pointer";
    if (window.innerWidth < NARROW) actions?.showDrawer?.(false);
    showPiece(piece);
  }
  changed();
}

/** Goes back to the list from the points, with what's been changed kept. False when they weren't open. */
export function doneWithPoints(): boolean {
  if (!closePoints()) return false;
  actions?.showDrawer?.(true);
  changed();
  return true;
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
    if (plan) step(t(fix.putBack ? "Edit.historyCleanUpPutBack" : "Edit.historyCleanUpLeaveOut"), () => Engine.draftCleanUp(plan));
    else showToast(t("Edit.cleanUpFailed"), 4000);
    workOutFixes();
    changed();
  }, fix);
  if (!done) stop = stopThis;
}

/** Adds a fix by hand. */
function addFix(fix: Engine.HandFix): void {
  fixing.push(fix);
  if (fixing.length === 1) workOutFixes();
}

/** The ids of the lines left out, with those still being worked out. */
function leftOutNow(): Set<string> {
  const ids = new Set(Engine.linesLeftOut().map((l) => String(l.id)));
  for (const fix of fixing) {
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
  const pieces = Engine.cleanUpPieces();
  const count = pieces.filter((p) => Engine.outlinesToSwap(p).length > 0).length;
  const unchecked = toCheck(pieces);
  step(t("Edit.historyCleanUp"), () => {
    Engine.applyCleanUp();
    Engine.syncLayoutCopies();
  });
  changed();
  showToast([tCount("Edit.cleanedUp", count), ...unchecked].join(" "), 4000);
}

/** How many red parts haven't been checked, in words, in the pieces and sizes ticked. Empty when they all have. */
function toCheck(pieces: readonly Engine.ListedPiece[]): string[] {
  const places = pieces.reduce((sum, p) => sum + Engine.placesToCheck(Engine.outlinesToSwap(p)), 0);
  return places > 0 ? [tCount("Edit.cleanUpUnchecked", places)] : [];
}

/** A width in the unit the pattern's fabric is measured in. */
function widthText(units: number): string {
  const metric = Engine.activeFabric().unit === "cm";
  const value = metric ? Math.round((units / 96) * 25.4) / 10 : Math.round((units / 96) * 8) / 8;
  return `${Engine.formatFabricSize(value, metric ? "cm" : "in")} ${metric ? "cm" : "in"}`;
}

/** The sizes unticked, by their place in the draft's. */
const sizesOff = (): ReadonlySet<number> => new Set(draft()?.sizesOff);

/** The sizes of a piece that are partly guessed or cut short, and still need a look. */
const sizesToCheck = (piece: Engine.ListedPiece): number[] =>
  [...new Set(Engine.outlinesToSwap(piece).filter((o) => Engine.stretchesToCheck(o).length > 0).map((o) => o.size))].sort((a, b) => a - b);

/** Why a piece needs a look, if it does. */
function reasonsOf(piece: Engine.ListedPiece, sizes: readonly { name: string }[]): string[] {
  if (piece.altered) return [t("Edit.cleanUpAltered")];
  const off = sizesOff();
  const shown = piece.outlines.filter((o) => !off.has(o.size));
  const reasons: string[] = [];
  const look = sizesToCheck(piece).map((size) => sizes[size].name);
  if (look.length > 0) reasons.push(t("Edit.cleanUpCheck").replace("{sizes}", look.join(", ")));
  const unclosed = piece.unclosed.filter((size) => !off.has(size)).map((size) => sizes[size].name);
  if (unclosed.length > 0) reasons.push(t("Edit.cleanUpUnclosed").replace("{sizes}", unclosed.join(", ")));
  const gap = Engine.widestGap(shown);
  if (gap >= WIDE_GAP) reasons.push(t("Edit.cleanUpGap").replace("{width}", widthText(gap)));
  const places = Engine.placesToCheck(Engine.outlinesToSwap(piece));
  if (places > 0 && look.length === 0) reasons.push(tCount("Edit.cleanUpToCheck", places));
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

/** Brings a piece into view. */
function showPiece(piece: Engine.ListedPiece): void {
  const box = rectOf(piece.box);
  actions?.showRect?.(box.expand(box.width * 0.1, box.height * 0.1));
}

/** The new lines of a piece that can be edited, with what to call each: its size, numbered where that's not enough to tell. */
function linesToEdit(piece: Engine.ListedPiece): { id: number; name: string }[] {
  const outlines = Engine.outlinesToSwap(piece).sort((a, b) => a.size - b.size);
  const sizes = draft()?.sizes ?? [];
  return outlines.map(({ id, size }) => {
    const same = outlines.filter((o) => o.size === size);
    const number = same.length > 1 ? String(same.findIndex((o) => o.id === id) + 1) : "";
    return { id, name: [sizes[size]?.name ?? t("Edit.cleanUpOutline"), number].filter(Boolean).join(" ") };
  });
}

/** A chip for each of a piece's lines, to edit its points. */
function lineChips(piece: Engine.ListedPiece, current?: number): HTMLElement {
  const chips = linesToEdit(piece).map(({ id, name }) =>
    el("button", { type: "button", class: `layer-chip ${id === current ? "active" : ""}`.trim(), "aria-pressed": String(id === current), onclick: () => editPoints(piece, id) }, [name]),
  );
  return el("div", { class: "edit-clean-up-sizes", role: "group", "aria-label": t("Edit.cleanUpEditPoints") }, chips);
}

/** Looks right: a piece's red parts have been looked at. Only when it has some. */
function looksRightButton(piece: Engine.ListedPiece): HTMLElement[] {
  const outlines = Engine.outlinesToSwap(piece);
  if (Engine.placesToCheck(outlines) === 0) return [];
  return [
    renderButton({
      variant: "ghost",
      className: "edit-clean-up-right",
      icon: "check",
      text: t("Edit.cleanUpLooksRight"),
      onclick: () => {
        step(t("Edit.historyCleanUpChecked"), () => Engine.markChecked(outlines));
        changed();
      },
    }),
  ];
}

/** What can be done with the piece picked out in the list: edit the points of one of its lines, and say it looks right. */
function pieceTools(piece: Engine.ListedPiece): HTMLElement[] {
  const lines = linesToEdit(piece);
  // Not while a line's being left out: the ones here may be about to change.
  if (lines.length === 0 || isFixing()) return [];
  const edit =
    lines.length === 1
      ? [renderButton({ variant: "ghost", className: "edit-clean-up-points", icon: "points", text: t("Edit.cleanUpEditPoints"), onclick: () => editPoints(piece, lines[0].id) })]
      : [el("span", { class: "edit-drawer-note" }, [t("Edit.cleanUpEditPoints")]), lineChips(piece)];
  return [el("div", { class: "edit-clean-up-tools" }, [...edit, ...looksRightButton(piece)])];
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
        showPiece(piece);
        highlight(piece.id);
      },
    }, [el("span", {}, [piece.name]), ...reasons.map((r) => el("span", { class: "edit-clean-up-reason" }, [r]))]),
    ...(active ? pieceTools(piece) : []),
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

const doneButton = () => renderButton({ variant: "primary", className: "edit-clean-up-done", icon: "check", text: t("Common.done"), title: t("Edit.cleanUpBack"), onclick: () => void doneWithPoints() });

/** The piece whose line is being edited, and which line. */
function editedPiece(): { piece: Engine.ListedPiece; id: number } | null {
  const edited = Engine.editedOutline();
  const piece = edited && Engine.cleanUpPieces().find((p) => p.id === edited.piece);
  return piece ? { piece, id: edited.id } : null;
}

/** For the start of the toolbar while a line's points are edited: Done, and which size's line it is. */
export function cleanUpPointsControls(): HTMLElement[] {
  const edited = editedPiece();
  if (!edited) return [];
  const lines = linesToEdit(edited.piece);
  const sizes = renderDropdown(lines.map(({ id, name }) => ({ value: String(id), label: name })), String(edited.id), (id) => editPoints(edited.piece, Number(id)));
  sizes.setAttribute("title", t("Edit.cleanUpSizes"));
  return [renderToolbarGroup([doneButton()], "edit-mode-buttons"), ...(lines.length > 1 ? [sizes] : [])];
}

/** What the tab holds while a line's points are edited: Done in the action bar, then the piece and its sizes. */
function renderPointsTab({ piece, id }: { piece: Engine.ListedPiece; id: number }): { actions: HTMLElement[]; body: HTMLElement[] } {
  return {
    actions: [doneButton()],
    body: [
      el("p", { class: "edit-drawer-note" }, [piece.name]),
      ...(linesToEdit(piece).length > 1 ? [lineChips(piece, id)] : []),
      el("p", { class: "edit-drawer-note edit-clean-up-hint" }, [t("Edit.cleanUpPointsHint")]),
      ...looksRightButton(piece),
    ],
  };
}

/** What the Layers tab holds while it's open: Cancel and Apply in the action bar, then the sizes and pieces. */
export function renderCleanUpTab(with_: CleanUpActions): { actions: HTMLElement[]; body: HTMLElement[] } {
  actions = with_;
  const edited = editedPiece();
  if (edited) return renderPointsTab(edited);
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
  const hint = (text: string) => el("p", { class: "edit-drawer-note edit-clean-up-hint" }, [text]);
  const listed = pieces.map((piece) => ({ piece, reasons: reasonsOf(piece, sizes) }));
  // The ones with a size to check first, then the others to look at, and those it can't do anything for last.
  const place = ({ piece, reasons }: (typeof listed)[number]) => (piece.altered ? 3 : sizesToCheck(piece).length > 0 ? 0 : reasons.length > 0 ? 1 : 2);
  listed.sort((a, b) => place(a) - place(b));
  return {
    actions: bar,
    body: [
      ...(isFixing() ? [note(t("Edit.cleanUpLooking"))] : []),
      ...(draft() ? [hint(t("Edit.cleanUpLineHint"))] : []),
      ...(canClean ? [hint(t("Edit.cleanUpPieceHint"))] : []),
      ...toCheck(pieces).map(note),
      ...(canClean ? sizeChips(sizes) : [note(t(foundAny ? "Edit.cleanUpNone" : "Edit.cleanUpNoneClosed"))]),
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

/** A tap on a line an outline's drawn from leaves it out, or puts it back. False when there's none there. */
function tapLine(at: { x: number; y: number }, within: number): boolean {
  const lines = Engine.cleanUpLineAt(at, within);
  if (!lines) return false;
  addFix({ lines, putBack: leftOutNow().has(lines[0]) });
  return true;
}

/**
 * A tap on the pattern while it's open, `within` twice as far as a line it's on can be. Anywhere
 * else, the smallest piece there is picked out in the list.
 */
export function handleCleanUpTap(pt: paper.Point, within: number): void {
  if (!draft()) return;
  const at = { x: pt.x, y: pt.y };
  if (tapLine(at, within / 2)) return changed();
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

/**
 * The new outlines over the pattern, faded, with a mark on each gap filled in that's still to be
 * checked. On a layer of the app's own, so it's never saved.
 */
export function renderCleanUpPreview(): void {
  const scope = Engine.paperScope;
  const zoom = Math.max(0.05, Engine.settings.zoom || 1);
  const shown = isCleaningUp() && scope?.project ? draft() : null;
  const edited = shown ? Engine.editedOutline() : null;
  const pieces = shown ? Engine.cleanUpPieces() : [];
  // Where each piece is, by a line that's not changed by editing its points.
  const places = pieces.map(({ box, outlines }) => String(outlines[0]?.found?.bounds ?? Object.values(box)));
  const of = [highlighted, Engine.historyStamp(), fixing.length, zoom, edited?.id, ...places].join("|");
  if (shown && preview?.draft === shown && preview.of === of && preview.layer.isInserted()) {
    if (edited) drawEdited(edited);
    return;
  }
  preview?.layer.remove();
  preview = null;
  if (!scope || !shown) return;

  const before = scope.project.activeLayer;
  const layer = new scope.Layer({ data: { isHelper: true, isCleanUpPreview: true }, locked: true });
  before?.activate();
  const add = <T extends paper.Item>(item: T, style: object): T => addHelper(layer, item, style);

  // The old lines, faded.
  const boxes = Engine.gradablePieces().map((l) => l.bounds).filter((b) => b.width > 0 || b.height > 0);
  if (boxes.length > 0) add(new scope.Path.Rectangle(boxes.reduce((a, b) => a.unite(b)).expand(40)), { fillColor: tinted(Engine.settings.svgBackgroundColor || "#ffffff", 0.65) });

  for (const piece of pieces) {
    const unticked = shown.piecesOff.includes(piece.id);
    const bold = highlighted === piece.id && !edited;
    // Clean already: shown too, so it doesn't look missed.
    if (!unticked) for (const { state, line, size } of piece.outlines) {
      if (state === "already" && line && !shown.sizesOff.includes(size)) add(line.clone({ insert: false }), { strokeColor: tinted(NEW_LINE, edited ? BESIDE : 1), strokeWidth: bold ? 3 : 1.5, dashArray: [], fillColor: null });
    }
    const outlines = unticked ? piece.outlines.filter((o) => o.state === "drawn").slice(0, 1) : Engine.outlinesToSwap(piece);
    for (const [i, outline] of outlines.entries()) {
      if (outline.id === edited?.id) continue;
      add(outline.line!.clone({ insert: false }), {
        ...SHOWN,
        strokeColor: tinted(unticked ? LEFT_OUT : NEW_LINE, edited ? BESIDE : 1),
        strokeWidth: unticked || edited ? 1 : bold ? 3 : 1.5,
        dashArray: unticked ? [6, 5] : [],
        fillColor: bold && i === 0 ? tinted(unticked ? LEFT_OUT : NEW_LINE, 0.12) : null,
      });
      if (!unticked && !edited) markGaps(layer, outline, zoom);
    }
    // Its name, but not over a line being edited.
    if (piece.outlines.length > 0 && !edited) {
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

  // The lines left out by hand: shown at once, while the outlines are worked out again.
  if (!edited) for (const item of Engine.linesWithIds(leftOutNow())) add(item.clone({ insert: false }), { strokeColor: LINE_LEFT_OUT, strokeWidth: 2.5, dashArray: [7, 5], fillColor: null, opacity: 1 });
  preview = { layer, edited: add(new scope.Group(), {}), of, draft: shown };
  if (!edited) return;
  drawEdited(edited);
  // Its points were on the layer that's gone.
  Engine.updatePathHandles(edited.line);
}

/** How strong the other lines are beside the one being edited. */
const BESIDE = 0.35;
/** How wide the red behind a gap is on the line being edited, on screen: more than a point is on a phone. */
const GLOW = 36;

function tinted(colour: string, alpha: number): paper.Color {
  const c = new Engine.paperScope!.Color(colour);
  c.alpha = alpha;
  return c;
}

function addHelper<T extends paper.Item>(to: paper.Item, item: T, style: object): T {
  item.set({ strokeScaling: false, ...style });
  item.data = { isHelper: true };
  to.addChild(item);
  return item;
}

/** Marks an outline's gaps and stretches that are still to be checked, with a ring round the wide gaps. */
function markGaps(to: paper.Item, outline: Engine.ListedPiece["outlines"][number], zoom: number): void {
  for (const gap of Engine.gapsToCheck(outline)) {
    addHelper(to, gap.clone({ insert: false }), { ...SHOWN, strokeColor: GAP_MARK, strokeWidth: 3 });
    if (gap.length >= WIDE_GAP) addHelper(to, new Engine.paperScope!.Path.Circle(gap.bounds.center, gap.length / 2 + 8 / zoom), { strokeColor: GAP_MARK, strokeWidth: 2 });
  }
  for (const part of Engine.stretchesToCheck(outline)) addHelper(to, part.clone({ insert: false }), { ...SHOWN, strokeColor: GAP_MARK, strokeWidth: 3 });
}

/** Draws the line being edited as it is now, under its points. */
function drawEdited({ id, line, piece }: NonNullable<ReturnType<typeof Engine.editedOutline>>): void {
  const group = preview!.edited;
  group.removeChildren();
  addHelper(group, line.clone({ insert: false }), { ...SHOWN, strokeColor: NEW_LINE, strokeWidth: 2 });
  const outline = Engine.cleanUpPieces().find((p) => p.id === piece)?.outlines.find((o) => o.id === id);
  if (outline) {
    // A gap has a point at each end, which can cover it: this shows round them.
    for (const part of [...Engine.gapsToCheck(outline), ...Engine.stretchesToCheck(outline)]) addHelper(group, part.clone({ insert: false }), { ...SHOWN, strokeColor: tinted(GAP_MARK, 0.35), strokeWidth: GLOW, strokeCap: "round" });
    markGaps(group, outline, Math.max(0.05, Engine.settings.zoom || 1));
  }
  // Let go of (a press away from it, say): there's no other line to pick, so its points stay.
  if (Engine.selectedPathForHandles !== line) Engine.updatePathHandles(line);
}
