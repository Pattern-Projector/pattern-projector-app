/**
 * Clean up, in the Pieces tab. What it would do is in the pattern as a draft (engine/clean-up-draft.ts)
 * until it's applied or cancelled: its new outlines are shown over the faded old lines, and each piece in the
 * list opens to its sizes. Selecting a size, there or by a tap on its line, shows its points in the Points tool.
 * With a tool other than Select and Points, the pattern's shown as it was.
 */
import { renderButton } from "@/components/button";
import { el, showToast } from "@/lib/dom";
import { t, tCount } from "@/lib/i18n";
import { bboxContainsPoint, pointInPolygon } from "@/lib/pattern-geometry/polygon";
import * as Engine from "./engine";
import { flatPoints } from "./engine/clean-outline";

interface CleanUpActions {
  refresh: () => void;
  refreshCanvas: () => void;
  showRect?: (rect: paper.Rectangle) => void;
  /** Opens or closes the drawer the list's in. */
  showDrawer?: (open: boolean) => void;
}

/** The piece of an alteration that started it, and how to go back to that. */
export interface CleanUpFrom {
  piece: string;
  goBack: () => void;
}

type Outline = Engine.ListedPiece["outlines"][number];

const NEW_LINE = "#2563eb";
const RED = "#ef4444";
/** Behind a label's white text. */
const LABEL = "#c42f2f";
/** On a screen narrower than this, the drawer covers the pattern. */
const NARROW = 720;

/** Looking for the outlines, before there's a draft: stops it. */
let looking: { stop: () => void } | null = null;
/** What to go back to once it's applied or cancelled, if an alteration started it. */
let from: CleanUpFrom | null = null;
/** The piece whose sizes are shown in the list, by its id. */
let openPiece: string | null = null;
/** The preview on the canvas, and what it shows. The line being edited is on its own, as it's drawn again at each move. */
let preview: { layer: paper.Layer; edited: paper.Group; of: string; draft: unknown } | null = null;

const draft = () => Engine.settings.cleanUp;

/** Whether it's under way: the list is of its pieces and sizes, and other changes to the pattern wait. */
export const isCleaningUp = () => looking !== null || draft() !== null;

/** Whether its new lines are shown over the pattern, and a tap picks one. */
export const showsCleanUp = () => draft() !== null && (Engine.settings.activeTool === "select" || Engine.settings.activeTool === "node");

/** Makes a change to the pattern or the draft, as a step of its own. */
function step(change: () => void): void {
  Engine.pushHistory();
  change();
  Engine.saveSettings();
  Engine.commitHistory();
}

function redraw(actions: CleanUpActions): void {
  actions.refresh();
  actions.refreshCanvas();
}

/** Goes back to the alteration that started it. `done`: unless it was cancelled, so it isn't offered there again. */
function goBack(to: CleanUpFrom | null, done: boolean): void {
  from = null;
  if (!to) return;
  const piece = Engine.paperScope?.project.layers.find((l) => l.name === to.piece);
  if (done && piece) Engine.noteNoHelp(piece);
  to.goBack();
}

/**
 * Looks for the outlines, to make a draft of them, unless there's one already. Started from an alteration,
 * it opens at that piece, and goes straight back when there's nothing to do to it.
 */
export function startCleaningUp(actions: CleanUpActions, startedFrom: CleanUpFrom | null = null): void {
  stopLooking();
  Engine.deselectEverything();
  if (draft()) return;
  from = startedFrom;
  openPiece = null;
  const state = { stop: () => {} };
  looking = state;
  let done = false;
  const stop = Engine.findCleanUp((plan) => {
    done = true;
    if (looking !== state) return;
    looking = null;
    const about = plan && { ...plan, layers: plan.layers.filter((l) => !from || l.layer.name === from.piece) };
    if (plan && about && Engine.hasAnythingToDraft(about)) {
      Engine.deselectEverything();
      step(() => Engine.draftCleanUp(plan));
      const pieces = from ? Engine.cleanUpPieces().filter((p) => p.layer.name === from?.piece) : [];
      if (pieces.length === 1) {
        openPiece = pieces[0].id;
        showPiece(pieces[0], actions);
      }
    } else {
      const foundAny = about?.layers.some((l) => l.pieces.some((p) => p.outlines.length > 0));
      showToast(t(!plan ? "Edit.cleanUpFailed" : foundAny ? "Edit.cleanUpNone" : "Edit.cleanUpNoneClosed"), 5000);
      goBack(from, true);
    }
    redraw(actions);
  });
  if (!done) state.stop = stop;
}

/** Stops looking for outlines, for another tool. False when it wasn't. */
export function stopLooking(): boolean {
  if (!looking) return false;
  looking.stop();
  looking = null;
  from = null;
  return true;
}

/** The same, for Undo and Escape: back to the alteration that started it, if one did. */
export function cancelLooking(): boolean {
  const to = from;
  if (!stopLooking()) return false;
  goBack(to, false);
  return true;
}

/** Whether Undo has something of its own here to take back. */
export const isLookingForOutlines = () => looking !== null;

/** Lets go of the size whose points are shown. False when there's none. */
export function letGoOfOutline(): boolean {
  const was = Engine.editedOutline() !== null;
  Engine.editOutline(null);
  if (!was) return false;
  Engine.settings.activeTool = "select";
  Engine.setSelectMore(false);
  Engine.clearPathHandles();
  return true;
}

/** Shows the points of an outline's new line, in the Points tool. */
function selectOutline(piece: Engine.ListedPiece, id: number): void {
  if (!Engine.editedOutline()) Engine.settings.nodeSelectTool = "pointer";
  Engine.deselectEverything();
  Engine.editOutline(id);
  Engine.settings.activeTool = "node";
  openPiece = piece.id;
}

/** The pattern's closed, or another's opened: what isn't in the draft yet is let go. */
export function leaveCleaningUp(): void {
  stopLooking();
  letGoOfOutline();
  renderCleanUpPreview();
  openPiece = null;
  from = null;
  Engine.forgetCleanUp();
}

function cancel(): void {
  letGoOfOutline();
  const to = from;
  if (!stopLooking() && draft()) step(Engine.dropDraft);
  goBack(to, false);
}

function apply(): void {
  letGoOfOutline();
  const count = Engine.cleanUpPieces().filter((p) => p.outlines.some((o) => o.state === "drawn")).length;
  step(() => {
    Engine.applyCleanUp();
    Engine.syncLayoutCopies();
  });
  showToast(tCount("Edit.cleanedUp", count), 4000);
  goBack(from, true);
}

/** Cancel and Apply, for the top of the Pieces tab while it's under way. */
export function cleanUpBar(actions: CleanUpActions): HTMLElement[] {
  const press = (go: () => void) => () => {
    go();
    redraw(actions);
  };
  return [
    renderButton({ variant: "ghost", className: "edit-clean-up-cancel", icon: "close", text: t("Common.cancel"), onclick: press(cancel) }),
    renderButton({ variant: "done", className: "edit-clean-up-apply", icon: "check", text: t("Common.apply"), disabled: !draft(), onclick: press(apply) }),
  ];
}

/** Said over the list while the outlines are looked for. */
export const cleanUpNote = (): HTMLElement[] => (looking ? [el("p", { class: "edit-drawer-note", role: "status" }, [t("Edit.cleanUpLooking")])] : []);

/** Whether an outline has a red part. */
const isRed = (outline: Outline) => Engine.gapsToCheck(outline).length > 0 || Engine.stretchesToCheck(outline).length > 0;

const redDot = (outlines: readonly Outline[]): HTMLElement[] =>
  outlines.some(isRed) ? [el("span", { class: "edit-attention-dot is-red", role: "img", "aria-label": t("Edit.cleanUpRed") })] : [];

/** Why a size stays as it is, when it does. */
const WHY_LEFT = { already: "Edit.cleanUpAlready", attached: "Edit.cleanUpAttached", left: "Edit.cleanUpUnclosed" } as const;

/** A button for each of a piece's sizes, to show its points. One that stays as it is, is greyed out. */
function sizeButtons(piece: Engine.ListedPiece, actions: CleanUpActions): HTMLElement {
  const sizes = draft()?.sizes ?? [];
  const edited = Engine.editedOutline()?.id;
  const all: { size: number; outline: Outline | null }[] = [...piece.outlines.map((outline) => ({ size: outline.size, outline })), ...piece.unclosed.map((size) => ({ size, outline: null }))];
  all.sort((a, b) => a.size - b.size);
  const buttons = all.map(({ size, outline }) => {
    // Numbered where the size's name isn't enough to tell.
    const same = all.filter((o) => o.size === size);
    const number = same.length > 1 ? String(same.findIndex((o) => o.outline === outline) + 1) : "";
    const name = [sizes[size]?.name ?? t("Edit.cleanUpOutline"), number].filter(Boolean).join(" ");
    if (outline?.state !== "drawn") return el("button", { type: "button", class: "layer-chip", disabled: true, title: t(WHY_LEFT[outline?.state ?? "left"]) }, [name]);
    const isPicked = outline.id === edited;
    const pick = () => {
      if (isPicked) letGoOfOutline();
      else {
        selectOutline(piece, outline.id);
        if (window.innerWidth < NARROW) {
          actions.showDrawer?.(false);
          showPiece(piece, actions);
        }
      }
      redraw(actions);
    };
    return el("button", { type: "button", class: `layer-chip ${isPicked ? "active" : ""}`.trim(), "aria-pressed": String(isPicked), onclick: pick }, [name, ...redDot([outline])]);
  });
  // Not one for each: how many sizes the lines left are can't be told.
  if (piece.missed) buttons.push(el("button", { type: "button", class: "layer-chip", disabled: true, title: t("Edit.cleanUpMissedTitle") }, [t("Edit.cleanUpMissed")]));
  return el("div", { class: "edit-clean-up-sizes", role: "group", "aria-label": t("Edit.cleanUpSizes") }, buttons);
}

/** Brings a piece into view. */
function showPiece({ box: { minX, minY, maxX, maxY } }: Engine.ListedPiece, actions: CleanUpActions): void {
  const [width, height] = [maxX - minX, maxY - minY];
  actions.showRect?.(new Engine.paperScope!.Rectangle(minX, minY, width, height).expand(width * 0.1, height * 0.1));
}

/** Opens a piece in the list to its sizes, or closes it. */
function togglePiece(piece: Engine.ListedPiece, actions: CleanUpActions): void {
  letGoOfOutline();
  openPiece = openPiece === piece.id ? null : piece.id;
  if (openPiece) showPiece(piece, actions);
  redraw(actions);
}

/** What a piece's row in the list has while it's under way. */
interface CleanUpRow {
  /** Next to its name, when it has a red part. */
  dot: HTMLElement[];
  /** Whether its sizes are shown, and what pressing the row does. Null when it has none of its own to show. */
  sizes: { isOpen: boolean; toggle: () => void } | null;
  /** Under the row: its sizes or, in a layer that isn't split, the pieces found in it. */
  under: HTMLElement[];
}

export function cleanUpRow(layer: paper.Layer, actions: CleanUpActions): CleanUpRow {
  const pieces = Engine.cleanUpPieces().filter((p) => p.layer === layer);
  if (pieces.length === 1) {
    const [piece] = pieces;
    const isOpen = openPiece === piece.id;
    return { dot: redDot(piece.outlines), sizes: { isOpen, toggle: () => togglePiece(piece, actions) }, under: isOpen ? [sizeButtons(piece, actions)] : [] };
  }
  const rows = pieces.map((piece) => {
    const isOpen = openPiece === piece.id;
    return el("div", { class: `edit-clean-up-piece ${isOpen ? "is-open" : ""}`.trim() }, [
      el("button", { type: "button", class: "menu-item", "aria-expanded": String(isOpen), onclick: () => togglePiece(piece, actions) }, [el("span", {}, [piece.name]), ...redDot(piece.outlines)]),
      ...(isOpen ? [sizeButtons(piece, actions)] : []),
    ]);
  });
  return { dot: [], sizes: null, under: rows.length > 0 ? [el("div", { class: "edit-clean-up-pieces" }, rows)] : [] };
}

/** Whether an outline's piece and size are showing: either can be hidden, as at any other time. */
function isShown(piece: Engine.ListedPiece, { size }: Outline): boolean {
  const layer = draft()?.sizes[size]?.layer;
  return Engine.isLayerVisible(piece.layer) && (!layer || !Engine.hiddenLayersOn(piece.layer).has(layer));
}

/** The new lines that are showing, darts and all. */
const shownLines = (pieces: readonly Engine.ListedPiece[]) =>
  pieces.flatMap((piece) => piece.outlines.filter((o) => o.line && (o.state === "drawn" || o.state === "already") && isShown(piece, o)).flatMap((outline) => [outline.line!, ...outline.darts.map((d) => d.line)].map((line) => ({ piece, outline, line }))));

/** Lines this close to each other, in pattern units, are as near a tap as each other. */
const AS_NEAR = 0.5;

/**
 * A tap on the pattern: the nearest new line within `within` is selected, to show its points. Anywhere else,
 * the smallest piece there is opened in the list, and the size selected is let go. The caller draws it again.
 */
export function handleCleanUpTap(at: paper.Point, within: number): void {
  const edited = Engine.editedOutline()?.id;
  const pieces = Engine.cleanUpPieces();
  const near = shownLines(pieces)
    .filter(({ outline, line }) => outline.state === "drawn" && line.bounds.expand(2 * within).contains(at))
    .map((l) => ({ ...l, off: l.line.getNearestPoint(at).getDistance(at) }))
    .filter(({ off }) => off <= within)
    .sort((a, b) => a.off - b.off);
  const best = near.find(({ outline, off }) => outline.id === edited && off <= near[0].off + AS_NEAR) ?? near[0];
  if (best) {
    if (best.outline.id !== edited) selectOutline(best.piece, best.outline.id);
  } else {
    letGoOfOutline();
    const area = ({ box }: Engine.ListedPiece) => (box.maxX - box.minX) * (box.maxY - box.minY);
    const inside = pieces.filter(({ box, layer, outlines: [first] }) => first?.line && Engine.isLayerVisible(layer) && bboxContainsPoint(box, at) && pointInPolygon({ x: at.x, y: at.y }, flatPoints(first.line)));
    openPiece = inside.sort((a, b) => area(a) - area(b))[0]?.id ?? null;
  }
  // Once the list's drawn again.
  requestAnimationFrame(() => document.querySelector(".edit-clean-up-sizes")?.scrollIntoView({ block: "nearest" }));
}

/** The draft's own lines are hidden and locked: copies of them to show aren't. */
const SHOWN = { visible: true, locked: false };

/** The new outlines over the faded pattern, their red parts in red. On a layer of the app's own, so it's never saved. */
export function renderCleanUpPreview(): void {
  const scope = Engine.paperScope;
  const zoom = Math.max(0.05, Engine.settings.zoom || 1);
  const shown = scope?.project && showsCleanUp() ? draft() : null;
  const edited = shown ? Engine.editedOutline() : null;
  const pieces = shown ? Engine.cleanUpPieces() : [];
  const lines = shownLines(pieces);
  // Where each piece is, by a line that's not changed by editing its points.
  const places = pieces.map(({ box, outlines }) => String(outlines[0]?.unedited?.bounds ?? Object.values(box)));
  const of = [openPiece, Engine.historyStamp(), zoom, edited?.id, ...lines.map((l) => l.outline.id), ...places].join("|");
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

  // The old lines, faded.
  const boxes = Engine.gradablePieces().map((l) => l.bounds).filter((b) => b.width > 0 || b.height > 0);
  if (boxes.length > 0) addHelper(layer, new scope.Path.Rectangle(boxes.reduce((a, b) => a.unite(b)).expand(40)), { fillColor: tinted(Engine.settings.svgBackgroundColor || "#ffffff", 0.65) });

  for (const { piece, outline, line } of lines) {
    if (outline.id === edited?.id) continue;
    const isOpen = openPiece === piece.id && !edited;
    addHelper(layer, line.clone({ insert: false }), {
      ...SHOWN,
      strokeColor: tinted(NEW_LINE, edited ? BESIDE : 1),
      strokeWidth: edited ? 1 : isOpen ? 3 : 1.5,
      dashArray: [],
      fillColor: isOpen && line === piece.outlines[0].line ? tinted(NEW_LINE, 0.12) : null,
    });
    if (!edited && line === outline.line) for (const part of redParts(outline)) addHelper(layer, part.path.clone({ insert: false }), { ...SHOWN, strokeColor: RED, strokeWidth: 3 });
  }
  // The names of the pieces found, where they aren't split yet.
  if (!edited) for (const { name, layer: of, box } of pieces) {
    if (name === of.name || !Engine.isLayerVisible(of)) continue;
    addHelper(layer, new scope.PointText({ point: [(box.minX + box.maxX) / 2, (box.minY + box.maxY) / 2], content: name }), { fillColor: NEW_LINE, fontSize: Math.max(11, 14 / zoom), fontFamily: "sans-serif", fontWeight: "bold", justification: "center" });
  }

  preview = { layer, edited: addHelper(layer, new scope.Group(), {}), of, draft: shown };
  if (!edited) return;
  drawEdited(edited);
  // Its points were on the layer that's gone.
  Engine.updatePathHandles();
}

/** How strong the other lines are beside the one being edited. */
const BESIDE = 0.35;
/** How wide the red behind a red part is on the line being edited, on screen: more than a point is on a phone. */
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

/** An outline's red parts, and what to say about each. */
const redParts = (outline: Outline): { path: paper.Path; why: string }[] => [
  ...Engine.stretchesToCheck(outline).map((path) => ({ path, why: t(outline.look === "short" ? "Edit.cleanUpShort" : "Edit.cleanUpGuessed") })),
  ...Engine.gapsToCheck(outline).map((path) => ({ path, why: t("Edit.cleanUpGap") })),
];

/** Draws the line being edited as it is now, under its points, with a label by each red part. */
function drawEdited({ id, line, lines, piece }: NonNullable<ReturnType<typeof Engine.editedOutline>>): void {
  const group = preview!.edited;
  group.removeChildren();
  for (const own of lines) addHelper(group, own.clone({ insert: false }), { ...SHOWN, strokeColor: NEW_LINE, strokeWidth: 2 });
  const outline = Engine.cleanUpPieces().find((p) => p.id === piece)?.outlines.find((o) => o.id === id);
  const parts = outline ? redParts(outline) : [];
  // One can have a point at each end, which can cover it: this shows round them.
  for (const { path } of parts) addHelper(group, path.clone({ insert: false }), { ...SHOWN, strokeColor: tinted(RED, 0.35), strokeWidth: GLOW, strokeCap: "round" });
  for (const { path } of parts) addHelper(group, path.clone({ insert: false }), { ...SHOWN, strokeColor: RED, strokeWidth: 3 });
  const labels: paper.Rectangle[] = [];
  // Longest first: parts that carry on from one another are one place, with one label.
  parts.sort((a, b) => b.path.length - a.path.length);
  for (const [i, { path, why }] of parts.entries()) if (!parts.slice(0, i).some((p) => p.why === why && isBeside(p.path, path))) addLabel(group, path, why, labels);
  // Let go of (a press away from it, say): there's no other line to pick, so its points stay.
  if (!lines.includes(Engine.selectedPathForHandles!)) Engine.updatePathHandles(line);
}

/** Whether one red part ends where another is, or next to it (1/2 in). */
const isBeside = (a: paper.Path, b: paper.Path) =>
  [[a, b], [b, a]].some(([one, other]) => [one.firstSegment, one.lastSegment].some(({ point }) => other.getNearestPoint(point).getDistance(point) <= 48));

/** A label beside a red part, the same size on screen however far it's zoomed. Not over another one (`taken`): that's mostly the same place. */
function addLabel(to: paper.Item, part: paper.Path, text: string, taken: paper.Rectangle[]): void {
  const scope = Engine.paperScope!;
  const px = 1 / Math.max(0.05, Engine.settings.zoom || 1);
  const middle = part.getPointAt(part.length / 2);
  const label = new scope.PointText({ point: middle.add([(GLOW / 2 + 12) * px, 4 * px]), content: text, insert: false });
  label.set({ fontSize: 12 * px, fontFamily: "sans-serif", fontWeight: "bold", fillColor: "#ffffff" });
  // On its left where there's no room on its right.
  if (label.bounds.right + 6 * px > scope.view.bounds.right) label.translate(new scope.Point(2 * (middle.x - label.bounds.center.x), 0));
  const box = label.bounds.expand(12 * px, 8 * px);
  if (taken.some((b) => b.intersects(box))) return;
  taken.push(box);
  addHelper(to, new scope.Path.Rectangle(box, new scope.Size(6 * px, 6 * px)), { fillColor: LABEL });
  addHelper(to, label, {});
}
