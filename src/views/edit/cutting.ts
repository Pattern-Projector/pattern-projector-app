/**
 * How each piece is cut. A piece's row in the drawer sums it up ("2 Main · 1 Interfacing", with a
 * question mark while it's a guess) and opens to edit it: one row for each fabric (how many, which
 * way, on the fold or not). While a piece is open, the canvas shows its grainline and fold in their
 * own colours (dashed while guessed), and a tap on its lines, or on a copy's on a fabric, chooses
 * them.
 *
 * A piece traced with the pen has no printed note, so its label says how to cut it, under its name
 * ("Piece 3", "Cut 2"), muted while it's a guess. Its cut line can be typed (after the name, with
 * Enter or Tab), or tapped to open its cutting under its row in the drawer.
 */
import { el } from "@/lib/dom";
import { renderButton } from "@/components/button";
import { t } from "@/lib/i18n";
import { icon } from "@/lib/icons";
import { MAIN_FABRIC_ID, MAX_CUT_COUNT, guessCutting, isUsualTurn, rightWayUp, turnedOver, withTurns, type CutRow, type FabricKind } from "@/lib/cutting";
import { parseCutInfo } from "@/lib/pattern-geometry/cut-notes";
import { renderDropdown } from "@/components/dropdown";
import { renderStepper } from "@/components/stepper";
import "@/components/stepper/index.css";
import * as Engine from "./engine";
import { INK_YELLOW } from "@/lib/ink-colours";
import { isEditingText } from "./text-editor";
import { looksForLeftovers } from "./alter/held-piece";
import { alterState } from "./alter/state";
import { spreadGrain } from "./alter/slash-spread";
import { grainDirectionText, renderLineChip } from "./line-chip";

interface Redraw {
  refresh: () => void;
  refreshCanvas: () => void;
}


/** After a row's count on a piece's label, when it isn't cut in pairs: ", same way" or ", 2 turned". Nothing for the usual. */
function turnNote(row: CutRow): string {
  if (isUsualTurn(row)) return "";
  const over = turnedOver(row);
  return `, ${over === 0 ? t("Edit.cutSameWayShort") : t("Edit.cutTurnsShort").replace("{n}", String(over))}`;
}

// ---- Which piece is open ----

/** The piece whose cutting is open in the drawer, by name. */
let openName: string | null = null;
/** Which line on the open piece is being chosen from the canvas, if any. */
let pickingLine: "grain" | "fold" | null = null;
/** Which line row is currently hovered/focused in the drawer. */
let hoveredLine: "grain" | "fold" | null = null;
/** While choosing a line on the canvas, the one under the pointer: the one a tap would choose. */
let lineUnderPointer: { a: paper.Point; b: paper.Point } | null = null;
/** The lines highlighted to choose from, as last drawn, so following the pointer doesn't work them out again. */
let shownLines: ReturnType<typeof Engine.getStraightLines> | null = null;

export function getOpenCuttingPiece(): paper.Layer | null {
  if (!openName) return null;
  return Engine.getLayoutPieces().find((l) => l.name === openName) ?? null;
}

/** A piece whose cutting is open has a new name (an alteration made a copy of it): it stays open. */
export function renameOpenCuttingPiece(from: string, to: string) {
  if (openName === from) openName = to;
}

export function setOpenCuttingPiece(name: string | null) {
  if (name !== openName) {
    pickingLine = null;
    hoveredLine = null;
    lineUnderPointer = null;
  }
  openName = name;
}

/** Whether the grainline button in the slash and spread toolbar is hovered, so the line is picked out. */
let alterGrainHovered = false;
export function setAlterGrainHovered(on: boolean) {
  alterGrainHovered = on;
}

/** While an even slash and spread is open: the piece being altered, whose grainline is shown. A pivot doesn't go by it. */
function alteredPiece(): paper.Layer | null {
  const alter = alterState;
  if (alter.mode !== "slash_spread" || alter.spreadType !== "parallel" || !alter.alteredLayerName) return null;
  return Engine.getLayoutPieces().find((l) => l.name === alter.alteredLayerName) ?? null;
}

export function getPickingLine(): "grain" | "fold" | null {
  return getOpenCuttingPiece() ? pickingLine : null;
}

export function setPickingLine(kind: "grain" | "fold" | null): void {
  lineUnderPointer = null;
  const piece = getOpenCuttingPiece();
  if (!piece || (kind === "fold" && Engine.getCutting(piece).rows.length === 0)) {
    pickingLine = null;
    return;
  }
  pickingLine = kind;
}

export function isPickingLine(): boolean {
  return !!getOpenCuttingPiece() && pickingLine !== null;
}

export function cancelPickingLine(): boolean {
  if (pickingLine === null) return false;
  pickingLine = null;
  lineUnderPointer = null;
  return true;
}

/** Opens a piece's cutting in the drawer (set by the edit view: it opens the drawer too). */
let opener: ((name: string) => void) | null = null;
export function setCuttingOpener(fn: ((name: string) => void) | null) {
  opener = fn;
}
export function openCuttingAt(name: string) {
  // Opened is checked: its cutting, fold and grainline are the person's now, as they are.
  const piece = Engine.getLayoutPieces().find((l) => l.name === name);
  if (piece && isGuess(piece)) {
    Engine.confirmPiece(piece);
    Engine.syncLayoutCopies();
    Engine.saveSettings();
  }
  if (opener) opener(name);
  else openName = name;
}

// ---- Editing it ----

/** The fabrics a row can be on: the pattern's own, and the kinds it doesn't have yet (picking one adds it). */
function fabricChoices(taken: ReadonlySet<string>): { value: string; label: string }[] {
  const choices = Engine.settings.fabrics.filter((f) => !taken.has(f.id)).map((f) => ({ value: f.id, label: Engine.fabricName(f.id) }));
  for (const kind of Engine.FABRIC_KINDS) {
    if (Engine.settings.fabrics.some((f) => f.kind === kind) || taken.has(kind)) continue;
    choices.push({ value: `new:${kind}`, label: Engine.fabricKindName(kind) });
  }
  return choices;
}

/** What a select shows for a fabric: its id, or the kind it would be if the pattern has none yet. */
function choiceOf(fabric: string): string {
  return Engine.settings.fabrics.some((f) => f.id === fabric) ? fabric : `new:${fabric}`;
}

/** The id a chosen value means, adding the fabric when it's a kind the pattern has none of. */
function resolveChoice(value: string): string {
  return value.startsWith("new:") ? Engine.addFabricOfKind(value.slice(4) as FabricKind).id : value;
}

/** Changes how the piece is cut (one step in the history). Anything changed is the person's, no longer a guess. */
function changeRows(piece: paper.Layer, a: Redraw, change: (rows: CutRow[]) => CutRow[]) {
  const cutting = Engine.getCutting(piece);
  Engine.pushHistory();
  const rows = change(cutting.rows.map((row) => ({ ...row })));
  Engine.ensureFabricsFor(rows);
  Engine.setCutting(piece, { ...cutting, rows, confirmed: true });
  Engine.dropUnusedFabrics();
  Engine.syncLayoutCopies();
  Engine.saveSettings();
  const onFold = rows.some((r) => r.onFold);
  if (!onFold && pickingLine === "fold") pickingLine = null;
  if (onFold && !Engine.isFoldPicked(piece)) pickingLine = "fold";
  askForFoldSide(piece);
  a.refresh();
  a.refreshCanvas();
}

function rowElement(piece: paper.Layer, row: CutRow, rows: CutRow[], pieceOnFold: boolean, a: Redraw): HTMLElement {
  const taken = new Set(rows.filter((r) => r !== row).map((r) => r.fabric));
  const replace = (make: (r: CutRow) => CutRow) => changeRows(piece, a, (next) => next.map((r) => (r.fabric === row.fabric ? make(r) : r)));
  const options = fabricChoices(taken);
  const fabric = renderDropdown(options, choiceOf(row.fabric), (value) => {
    if (value !== choiceOf(row.fabric)) replace((r) => ({ ...r, fabric: resolveChoice(value) }));
  });
  fabric.classList.add("edit-cutting-fabric");
  fabric.querySelector(".dropdown-trigger")?.setAttribute("aria-label", t("Edit.fabric"));
  const { inline, extra } = countControls(piece, row, replace, a);
  const top = el("div", { class: "edit-cutting-row-top" }, [
    fabric,
    ...(inline ? [inline] : []),
    renderButton({
      variant: "ghost",
      iconOnly: true,
      className: "edit-cutting-remove",
      icon: "close",
      title: t("Common.remove"),
      label: "",
      ariaLabel: t("Common.remove"),
      onclick: () => changeRows(piece, a, (next) => next.filter((r) => r.fabric !== row.fabric)),
    }),
  ]);
  // On the fold for the whole piece; with more than one fabric, one can be the exception.
  const notOnFold = pieceOnFold && rows.length > 1
    ? [renderButton({
        variant: "ghost",
        className: "edit-cutting-not-fold",
        text: t("Edit.notOnFold"),
        active: !row.onFold,
        onclick: () => replace((r) => ({ ...r, onFold: !r.onFold })),
      })]
    : [];
  const secondary = [...extra, ...notOnFold];
  return el("div", { class: "edit-cutting-row", "data-fabric": row.fabric }, [
    top,
    ...(secondary.length > 0 ? [el("div", { class: "edit-cutting-counts" }, secondary)] : []),
  ]);
}

/** Which way a row's pieces go: mirrored pairs (as nearly every pattern means), all the same way, or each counted. */
type Way = "pairs" | "same" | "each";

/** Rows showing their two counts because "Choose each" was picked, by piece and fabric. */
const choosingEach = new Set<string>();

function wayOf(piece: paper.Layer, row: CutRow): Way {
  if (row.onFold) return "pairs";
  if (choosingEach.has(`${piece.name}\n${row.fabric}`)) return "each";
  if (isUsualTurn(row)) return "pairs";
  return turnedOver(row) === 0 ? "same" : "each";
}

/**
 * How many to cut: one count, cut as mirrored pairs unless the row says otherwise (all the same
 * way); "Choose each" shows how many the right way up and how many turned over. On the fold, one count.
 */
function countControls(
  piece: paper.Layer,
  row: CutRow,
  replace: (make: (r: CutRow) => CutRow) => void,
  a: Redraw,
): { inline?: HTMLElement; extra: HTMLElement[] } {
  const stepper = (value: number, min: number, max: number, label: string, set: (value: number) => void, iconEl: Element | null) => {
    const s = renderStepper(value, min, max, (next, typing) => {
      if (!typing && next !== value) set(next);
    });
    s.classList.add("edit-cutting-count");
    s.querySelector("input")?.setAttribute("aria-label", label);
    if (iconEl) s.prepend(iconEl);
    return s;
  };
  if (row.onFold) {
    return {
      inline: stepper(row.count, 1, MAX_CUT_COUNT, t("Edit.cutCount"), (n) => replace((r) => ({ ...r, count: n })), null),
      extra: [],
    };
  }
  const key = `${piece.name}\n${row.fabric}`;
  const way = wayOf(piece, row);
  const pairs = (r: CutRow, n: number) => withTurns(r, n - Math.floor(n / 2), Math.floor(n / 2));
  const menu = renderDropdown([
    { value: "pairs", label: t("Edit.cutWayPairs") },
    { value: "same", label: t("Edit.cutWaySame") },
    { value: "each", label: t("Edit.cutWayEach") },
  ], way, (value) => {
    if (value === way) return;
    if (value === "each") {
      choosingEach.add(key);
      a.refresh();
      return;
    }
    choosingEach.delete(key);
    replace((r) => (value === "same" ? withTurns(r, r.count, 0) : pairs(r, r.count)));
  });
  menu.classList.add("edit-cutting-way-menu");
  if (way !== "pairs") menu.classList.add("is-unusual");
  menu.querySelector(".dropdown-trigger")?.setAttribute("aria-label", t("Edit.cutWay"));
  if (way !== "each") {
    const count = stepper(row.count, 1, MAX_CUT_COUNT, t("Edit.cutCount"), (n) => replace((r) => (way === "same" ? withTurns(r, n, 0) : pairs(r, n))), null);
    // One piece is cut as drawn: which way only matters for two or more.
    return { inline: count, extra: row.count > 1 ? [menu] : [] };
  }
  const up = rightWayUp(row);
  const over = turnedOver(row);
  const flag = (turned: boolean) => icon("flag", { class: `edit-cutting-way ${turned ? "is-turned" : ""}`.trim() });
  return {
    extra: [
      stepper(up, over > 0 ? 0 : 1, MAX_CUT_COUNT - over, t("Edit.rightWayUp"), (n) => replace((r) => withTurns(r, n, over)), flag(false)),
      stepper(over, up > 0 ? 0 : 1, MAX_CUT_COUNT - up, t("Edit.turnedOver"), (n) => replace((r) => withTurns(r, up, n)), flag(true)),
      menu,
    ],
  };
}

function foldEdgeText(piece: paper.Layer, fold: { a: paper.Point; b: paper.Point }): string {
  const bounds = Engine.getPieceOutline(piece)?.bounds ?? piece.bounds;
  const dx = Math.abs(fold.b.x - fold.a.x);
  const dy = Math.abs(fold.b.y - fold.a.y);
  const mid = fold.a.add(fold.b).divide(2);
  if (dy > dx * 3) return mid.x <= bounds.center.x ? t("Edit.foldLeftEdge") : t("Edit.foldRightEdge");
  if (dx > dy * 3) return mid.y <= bounds.center.y ? t("Edit.foldTopEdge") : t("Edit.foldBottomEdge");
  return t("Edit.foldAngledEdge");
}

/** A piece's cutting, opened under its row in the drawer: layout lines, its rows, and Add fabric. */
export function renderCuttingEditor(piece: paper.Layer, a: Redraw): HTMLElement {
  const cutting = Engine.getCutting(piece);
  const rows = cutting.rows;
  const more = fabricChoices(new Set(rows.map((r) => r.fabric)))[0];
  const onFold = rows.some((r) => r.onFold);
  const needsFold = onFold && !Engine.isFoldPicked(piece);
  const note = (cls: string, text: string) => el("p", { class: `edit-cutting-note ${cls}` }, [text]);
  const setHovered = (kind: "grain" | "fold", on: boolean) => {
    const next = on ? kind : hoveredLine === kind ? null : hoveredLine;
    if (next === hoveredLine) return;
    hoveredLine = next;
    a.refreshCanvas();
  };
  // Only looked for while choosing one: it takes seconds on a big pattern, and the drawer is drawn after every drag.
  const linesToPick = () => Engine.getStraightLines(piece);
  const grain = Engine.getGrainline(piece);
  const pickingGrain = pickingLine === "grain";
  const fold = onFold ? Engine.getFoldEdge(piece) : null;
  const foldMissing = onFold && (needsFold || !fold);
  const pickingFold = pickingLine === "fold";

  const clearFold = () => {
    Engine.pushHistory();
    Engine.clearFoldEdge(piece);
    const nextRows = cutting.rows.map((r) => ({ ...r, onFold: false }));
    Engine.setCutting(piece, { ...cutting, rows: nextRows, confirmed: true });
    if (pickingLine === "fold") pickingLine = null;
    Engine.syncLayoutCopies();
    Engine.saveSettings();
    a.refresh();
    a.refreshCanvas();
  };

  return el("div", { class: "edit-cutting", role: "group", "aria-label": t("Edit.cutting") }, [
    el("div", { class: "edit-cutting-lines" }, [
      el("div", { class: "edit-cutting-lines-row" }, [
        renderLineChip({
          kind: "grain",
          label: t("Core.grainline"),
          status: grain ? grainDirectionText(grain) : t("Edit.lineNotSet"),
          missing: !grain,
          picking: pickingGrain,
          onToggle: () => {
            setPickingLine(pickingGrain ? null : "grain");
            a.refresh();
            a.refreshCanvas();
          },
          onHover: (on) => setHovered("grain", on),
        }),
        ...(rows.length > 0
          ? [
              renderLineChip({
                kind: "fold",
                label: t("Edit.foldLine"),
                status: !onFold ? t("Edit.foldNone") : !foldMissing && fold ? foldEdgeText(piece, fold) : t("Edit.lineNotSet"),
                missing: foldMissing,
                none: !onFold,
                picking: pickingFold,
                onToggle: () => {
                  setPickingLine(pickingFold ? null : "fold");
                  a.refresh();
                  a.refreshCanvas();
                },
                ...(onFold ? { onClear: clearFold } : {}),
                onHover: (on) => setHovered("fold", on),
              }),
            ]
          : []),
      ]),
      ...(pickingGrain
        ? [note("edit-cutting-pick-grain", linesToPick().some((l) => !l.outline) ? t("Edit.tapGrainline") : t("Edit.noInteriorLines"))]
        : []),
      ...(rows.length > 0 && pickingFold
        ? [note("edit-cutting-pick-fold", linesToPick().length > 0 ? t("Edit.tapFoldSide") : t("Edit.noFoldSides"))]
        : []),
    ]),
    ...rows.map((row) => rowElement(piece, row, rows, onFold, a)),
    ...(rows.length === 0 ? [note("edit-cutting-left-out", t("Edit.leftOut"))] : []),
    ...(more
      ? [renderButton({
          variant: "ghost",
          className: "edit-cutting-add",
          icon: "add",
          text: t("Edit.addFabric"),
          onclick: () => {
            changeRows(piece, a, (next) => [...next, { fabric: resolveChoice(more.value), count: 1, onFold }]);
          },
        })]
      : []),
  ]);
}

/** Whether anything about how a piece is cut is still a guess: its rows, or its grainline. */
function isGuess(piece: paper.Layer): boolean {
  return !Engine.getCutting(piece).confirmed || !!Engine.getGrainline(piece)?.guessed;
}

// ---- On the canvas ----

/** What renderCuttingChoices last drew. */
let choicesHost: paper.Group | null = null;

/**
 * For the piece that's open: the lines a fold can be and the lines a grainline can be (faint), and
 * the grainline and the fold in their own colours (dashed while guessed). On top of the piece, in
 * its own layer: under it, a photo or a page's white paper in the piece would hide them.
 */
export function renderCuttingChoices() {
  const scope = Engine.paperScope;
  if (!scope?.project) return;
  if (looksForLeftovers("cuttingChoices")) scope.project.getItems({ match: (i: paper.Item) => !!i.data?.isCuttingChoices }).forEach((i) => i.remove());
  else choicesHost?.remove();
  choicesHost = null;
  shownLines = null;
  const altering = alteredPiece();
  if (!altering) alterGrainHovered = false;
  const piece = altering ?? getOpenCuttingPiece();
  if (!piece || !piece.visible) return;
  // A piece that isn't cut (its panel open for its alterations) has no lines to lay it out by.
  if (!altering && !isTracedPiece(piece) && !Engine.isCutPiece(piece)) return;
  // Slash and spread shows the grainline only: picked out while its button is on, hovered or being picked.
  const pickingNow = altering ? (alterState.pickingGrain ? ("grain" as const) : null) : pickingLine;
  const hoveredNow = altering ? (alterGrainHovered || spreadGrain() !== null ? ("grain" as const) : null) : hoveredLine;
  const host = new scope.Group({ insert: false });
  host.data = { isHelper: true, isCuttingChoices: true };
  piece.addChild(host);
  choicesHost = host;
  const line = (
    a: paper.Point,
    b: paper.Point,
    color: string,
    alpha: number,
    width: number,
    dashed: boolean,
    cap: "round" | "butt" = "butt",
  ) => {
    const path = new scope.Path.Line(a, b);
    path.data = { isHelper: true, isCuttingChoice: true };
    host.addChild(path);
    path.strokeColor = new scope.Color(color);
    path.strokeColor.alpha = alpha;
    path.strokeWidth = width;
    path.strokeCap = cap;
    path.strokeScaling = false;
    if (dashed) path.dashArray = [10, 6];
    return path;
  };
  const onFold = !altering && Engine.getCutting(piece).rows.some((r) => r.onFold);
  const FOLD = Engine.EDIT_ANNOTATION_COLOR;
  const GRAIN = INK_YELLOW;
  const picked = altering ? alterState.grainLine : null;
  const grain = picked
    ? { a: new scope.Point(picked.a.x, picked.a.y), b: new scope.Point(picked.b.x, picked.b.y), guessed: false }
    : Engine.isGrainlineShown(piece) ? Engine.getGrainline(piece) : null;
  const fold = onFold ? Engine.getFoldEdge(piece) : null;
  const zoom = Engine.settings.zoom || scope.view?.zoom || 1;
  const same = (p: { a: paper.Point; b: paper.Point }, q: { a: paper.Point; b: paper.Point } | null) =>
    !!q && ((p.a.getDistance(q.a) < 2 && p.b.getDistance(q.b) < 2) || (p.a.getDistance(q.b) < 2 && p.b.getDistance(q.a) < 2));

  // The line under the pointer stands out and the rest fade, so it's clear a tap chooses only that one.
  const pointed = pickingNow !== null && !altering ? lineUnderPointer : null;
  if (pickingNow !== null) {
    const color = pickingNow === "fold" ? FOLD : GRAIN;
    const current = pickingNow === "fold" ? fold : grain;
    const fade = pointed ? 0.4 : 1;
    const choices = Engine.getStraightLines(piece);
    if (!altering) shownLines = choices;
    for (const choice of choices) {
      if ((pickingNow === "grain" && choice.outline) || same(choice, current) || same(choice, pointed)) continue;
      // Any straight line can be the fold. The ones inside are a little fainter, as it's most likely an edge.
      const faint = pickingNow === "fold" && !choice.outline;
      line(choice.a, choice.b, color, (faint ? 0.14 : 0.18) * fade, 14, false, "round");
      line(choice.a, choice.b, color, (faint ? 0.55 : 0.7) * fade, 3.5, true, "round");
    }
  }

  if (grain) {
    const passedOver = pickingNow === "grain" && !!pointed && !same(pointed, grain);
    const emphasize = !passedOver && (hoveredNow === "grain" || pickingNow === "grain");
    const dim = passedOver || hoveredNow === "fold" || pickingNow === "fold";
    line(grain.a, grain.b, GRAIN, emphasize ? 0.34 : dim ? 0.1 : 0.22, emphasize ? 18 : 14, false, "round");
    line(grain.a, grain.b, GRAIN, dim ? 0.45 : 0.95, emphasize ? 6 : 4.5, grain.guessed, "round");

    const delta = grain.b.subtract(grain.a);
    const len = delta.length;
    if (len > 1e-4) {
      const dir = delta.divide(len);
      if (len > 12 / zoom) {
        const head = 9 / zoom;
        const drawArrow = (tip: paper.Point, away: paper.Point) => {
          const base = tip.add(away.multiply(head));
          const perp = new scope.Point(-away.y, away.x).multiply(head * 0.6);
          const p = new scope.Path([base.subtract(perp), tip, base.add(perp)]);
          p.data = { isHelper: true, isCuttingChoice: true };
          p.strokeColor = new scope.Color(GRAIN);
          p.strokeColor.alpha = dim ? 0.45 : 0.95;
          p.strokeWidth = emphasize ? 3 : 2.5;
          p.strokeCap = "round";
          p.strokeJoin = "round";
          p.strokeScaling = false;
          host.addChild(p);
        };
        drawArrow(grain.a, dir);
        drawArrow(grain.b, dir.multiply(-1));
      }
    }
  }

  if (fold) {
    const picked = Engine.isFoldPicked(piece);
    const passedOver = pickingNow === "fold" && !!pointed && !same(pointed, fold);
    const emphasize = !passedOver && (hoveredNow === "fold" || pickingNow === "fold");
    const dim = passedOver || hoveredNow === "grain" || pickingNow === "grain";
    line(fold.a, fold.b, FOLD, emphasize ? 0.36 : dim ? 0.12 : 0.28, emphasize ? 20 : 16, false, "round");
    line(fold.a, fold.b, FOLD, dim ? 0.45 : 1, emphasize ? 7 : 6, !picked, "round");

    const delta = fold.b.subtract(fold.a);
    const len = delta.length;
    if (len > 1e-4) {
      const dir = delta.divide(len);
      const mid = fold.a.add(fold.b).divide(2);
      // The bracket goes inside the piece, as patterns draw it: over the pattern's own when it has one.
      const printed = Engine.getFoldBracket(piece, fold);
      const inside = printed ? printed.a.add(printed.b).divide(2) : (Engine.getPieceOutline(piece) ?? piece).bounds.center;
      let into = new scope.Point(-dir.y, dir.x);
      if (inside.subtract(mid).dot(into) < 0) into = into.multiply(-1);

      if (len > 24 / zoom) {
        const inset = Math.min(len * 0.15, 18 / zoom);
        const offset = printed ? inside.subtract(mid).dot(into) : 14 / zoom;
        const ends = printed ? [printed.a, printed.b].map((pt) => pt.subtract(fold.a).dot(dir)).sort((p, q) => p - q) : [inset, len - inset];
        const [start, end] = ends.map((t) => fold.a.add(dir.multiply(t)));
        const startIn = start.add(into.multiply(offset));
        const endIn = end.add(into.multiply(offset));
        const styleBracket = (p: paper.Path, dashed: boolean) => {
          p.data = { isHelper: true, isCuttingChoice: true };
          p.strokeColor = new scope.Color(FOLD);
          if (dim) p.strokeColor.alpha = 0.45;
          p.strokeWidth = 2;
          p.strokeCap = "round";
          p.strokeJoin = "round";
          p.strokeScaling = false;
          if (dashed) p.dashArray = [6, 4];
          host.addChild(p);
        };
        styleBracket(new scope.Path.Line(startIn, endIn), !picked);
        styleBracket(new scope.Path.Line(startIn, start), false);
        styleBracket(new scope.Path.Line(endIn, end), false);
        const head = 5 / zoom;
        for (const tip of [start, end]) {
          const base = tip.add(into.multiply(head));
          styleBracket(new scope.Path([base.subtract(dir.multiply(head * 0.7)), tip, base.add(dir.multiply(head * 0.7))]), false);
        }
      }
    }
  }

  if (pointed && !same(pointed, pickingNow === "fold" ? fold : grain)) {
    const color = pickingNow === "fold" ? FOLD : GRAIN;
    line(pointed.a, pointed.b, color, 0.36, 20, false, "round");
    line(pointed.a, pointed.b, color, 1, 7, false, "round");
  }
}

/**
 * The line of the open piece at a place on the canvas, and that place on the piece: it can be on a copy of the
 * piece on a fabric, or its other half.
 */
function cuttingLineAt(piece: paper.Layer, pt: paper.Point, zoom: number, kind?: "grain" | "fold", lines = Engine.getStraightLines(piece)) {
  const tolerance = 12 / Math.max(0.05, zoom);
  const hit = Engine.findLineAt(piece, pt, tolerance, kind, lines);
  if (hit) return { hit, at: pt, tolerance };
  for (const place of Engine.layoutPlaces(piece)) {
    const inverse = place.inverted();
    if (!inverse) continue;
    const at = inverse.transform(pt);
    const there = Engine.findLineAt(piece, at, tolerance, kind, lines);
    if (there) return { hit: there, at, tolerance };
  }
  return null;
}

/** The pointer moved to `pt` (null: off the canvas) while choosing a line. Returns whether another line is under it now. */
export function pointAtCuttingLine(pt: paper.Point | null, zoom: number): boolean {
  const piece = getOpenCuttingPiece();
  const found = pt && piece?.visible && pickingLine ? cuttingLineAt(piece, pt, zoom, pickingLine, shownLines ?? undefined)?.hit ?? null : null;
  const before = lineUnderPointer;
  if (found && before ? found.a.equals(before.a) && found.b.equals(before.b) : !found && !before) return false;
  lineUnderPointer = found && { a: found.a, b: found.b };
  return true;
}

/** Whether the pointer is on a line a tap would choose. */
export function isOverCuttingLine(): boolean {
  return lineUnderPointer !== null;
}

/**
 * A tap on a line of the open piece: a side of its outline is the fold (while anything is cut on
 * the fold), a line inside it the grainline. `onChange` runs after a change. True when it was on one.
 */
export function handleCuttingTap(
  pt: paper.Point,
  zoom: number,
  onChange: () => void,
  kind?: "grain" | "fold",
): boolean {
  const piece = getOpenCuttingPiece();
  if (!piece || !piece.visible) return false;
  const found = cuttingLineAt(piece, pt, zoom, kind);
  if (!found) return false;
  const { hit, at, tolerance } = found;
  Engine.pushHistory();
  const done = hit.kind === "fold" ? Engine.setFoldEdgeAt(piece, at, tolerance, hit) : Engine.setGrainlineAt(piece, hit.a, hit.b);
  if (!done) return false;
  if (hit.kind === "fold") {
    const cutting = Engine.getCutting(piece);
    if (!cutting.rows.some((r) => r.onFold)) {
      Engine.setCutting(piece, {
        ...cutting,
        rows: cutting.rows.map((r) => ({ ...r, onFold: true })),
        confirmed: true,
      });
    }
  }
  pickingLine = null;
  lineUnderPointer = null;
  Engine.syncLayoutCopies();
  Engine.saveSettings();
  onChange();
  return true;
}

// ---- A traced piece's label: its name, then how to cut it ----

/** Whether a piece was traced with the pen, so its label says how to cut it. Split's pieces have the pattern's own note. */
export function isTracedPiece(layer: paper.Layer): boolean {
  return !!layer.data?.traced && Engine.isCutPiece(layer);
}

/** How a piece is cut, as written on it: "Cut 2", "Cut 1 on fold", "Cut 2 Main · 2 Interfacing", or "Left out". */
export function cutLabelText(piece: paper.Layer): string {
  const { rows } = Engine.getCutting(piece);
  if (rows.length === 0) return t("Edit.leftOut");
  const named = rows.length > 1 || rows[0].fabric !== MAIN_FABRIC_ID;
  const parts = rows.map((r) => [String(r.count), ...(named ? [Engine.fabricName(r.fabric)] : []), ...(r.onFold ? [t("Edit.cutLabelOnFold")] : [])].join(" ") + turnNote(r));
  return t("Edit.cutLabel").replace("{rows}", parts.join(" · "));
}

/** A piece's cut line, under its name (`data.isCutLabel`), if it has one. */
export function getCutLabel(layer: paper.Layer): paper.PointText | null {
  return (layer.getItem({ match: (i: paper.Item) => i.className === "PointText" && !!i.data?.isCutLabel }) as paper.PointText | null) ?? null;
}

/** How big the cut line is beside the name. */
const CUT_LABEL_SCALE = 0.75;
/** How far below the name's baseline the cut line's is, in the name's text sizes. */
const CUT_LABEL_DROP = 1.1;
/** How strong a guessed cut line is drawn. */
const GUESSED_OPACITY = 0.5;

/**
 * Keeps each traced piece's cut line under its name: the same turn, a line down, smaller, and
 * muted while it's a guess. One label in two lines, so it moves with the name. A piece that
 * isn't traced (or has no name label) has none.
 */
export function syncCutLabels() {
  const scope = Engine.paperScope;
  if (!scope?.project) return;
  for (const layer of Engine.getLayoutPieces()) {
    const name = Engine.getPieceLabel(layer);
    let cut = getCutLabel(layer);
    if (!name || !isTracedPiece(layer)) {
      cut?.remove();
      continue;
    }
    if (!cut) {
      cut = new scope.PointText({ insert: false, content: "", justification: "center" });
      cut.data = { isCutLabel: true };
      cut.insertAbove(name);
    }
    const size = Number(name.fontSize) || 36;
    if (!isEditingText(cut)) {
      const text = cutLabelText(layer);
      if (cut.content !== text) cut.content = text;
    }
    if (Number(cut.fontSize) !== size * CUT_LABEL_SCALE) cut.fontSize = size * CUT_LABEL_SCALE;
    if (cut.fontFamily !== name.fontFamily) cut.fontFamily = name.fontFamily;
    const color = name.fillColor?.toCSS(true);
    if (color && cut.fillColor?.toCSS(true) !== color) cut.fillColor = new scope.Color(color);
    const opacity = Engine.getCutting(layer).confirmed ? 1 : GUESSED_OPACITY;
    if (cut.opacity !== opacity) cut.opacity = opacity;
    const at = name.matrix.clone().translate(0, size * CUT_LABEL_DROP);
    if (!cut.matrix.equals(at)) cut.matrix = at;
  }
}

/**
 * What was typed on a cut line ("2", "2 on fold", "1 lining", "Cut 2 x interfacing"), as the
 * piece's cutting. Read like a printed note, in any language. Nothing readable: nothing changes.
 */
export function setCuttingFromTyped(piece: paper.Layer, typed: string, a: Redraw): boolean {
  // Typed without the word for cutting ("2 on fold"), it's read as the label would write it ("Cut 2 on fold").
  const info = parseCutInfo([{ text: typed }]) ?? parseCutInfo([{ text: t("Edit.cutLabel").replace("{rows}", typed) }]);
  if (!info) {
    a.refreshCanvas();
    return false;
  }
  const rows = guessCutting(info, Engine.settings.fabrics).rows;
  changeRows(piece, a, () => rows);
  return true;
}

// ---- Choosing the grainline or fold ----

/** A traced piece just put on the fold with no fold side opens in the drawer, which asks for one. */
function askForFoldSide(piece: paper.Layer) {
  if (!isTracedPiece(piece)) return;
  if (!Engine.getCutting(piece).rows.some((r) => r.onFold) || Engine.isFoldPicked(piece)) return;
  openCuttingAt(piece.name);
  pickingLine = "fold";
}

/**
 * A tap while choosing a grainline or fold: on a matching line of the piece, picks it; anywhere
 * else exits pick mode while keeping the piece's cutting open in the drawer.
 */
export function handleCuttingLinePickTap(pt: paper.Point, zoom: number, onChange: () => void) {
  if (!isPickingLine()) return;
  if (handleCuttingTap(pt, zoom, onChange, pickingLine!)) return;
  pickingLine = null;
  lineUnderPointer = null;
  onChange();
}
