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
import { t } from "@/lib/i18n";
import { icon } from "@/lib/icons";
import { MAIN_FABRIC_ID, MAX_CUT_COUNT, guessCutting, isUsualTurn, rightWayUp, turnedOver, withTurns, type CutRow, type FabricKind } from "@/lib/cutting";
import { parseCutInfo } from "@/lib/pattern-geometry/cut-notes";
import { renderDropdown } from "@/components/dropdown";
import { renderStepper } from "@/components/stepper";
import "@/components/stepper/index.css";
import * as Engine from "./engine";
import { INK_KEY, inkSurface } from "./engine/ink";
import { isEditingText } from "./text-editor";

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

export function getOpenCuttingPiece(): paper.Layer | null {
  if (!openName) return null;
  return Engine.getLayoutPieces().find((l) => l.name === openName) ?? null;
}

export function setOpenCuttingPiece(name: string | null) {
  if (name !== openName) {
    pickingLine = null;
    hoveredLine = null;
  }
  openName = name;
}

export function getPickingLine(): "grain" | "fold" | null {
  return getOpenCuttingPiece() ? pickingLine : null;
}

export function setPickingLine(kind: "grain" | "fold" | null): void {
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
  Engine.pushHistory(t("Edit.historyCutChoice"));
  const rows = change(cutting.rows.map((row) => ({ ...row })));
  Engine.ensureFabricsFor(rows);
  Engine.setCutting(piece, { ...cutting, rows, confirmed: true });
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
    el("button", {
      type: "button",
      class: "btn-ghost icon-only edit-cutting-remove",
      title: t("Common.remove"),
      "aria-label": t("Common.remove"),
      onclick: () => changeRows(piece, a, (next) => next.filter((r) => r.fabric !== row.fabric)),
    }, [icon("close")]),
  ]);
  // On the fold for the whole piece; with more than one fabric, one can be the exception.
  const notOnFold = pieceOnFold && rows.length > 1
    ? [el("button", {
        type: "button",
        class: `btn-ghost edit-cutting-not-fold ${row.onFold ? "" : "active"}`.trim(),
        "aria-pressed": String(!row.onFold),
        onclick: () => replace((r) => ({ ...r, onFold: !r.onFold })),
      }, [t("Edit.notOnFold")])]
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

function grainDirectionText(grain: { a: paper.Point; b: paper.Point }): string {
  const deg = (((Math.atan2(grain.b.y - grain.a.y, grain.b.x - grain.a.x) * 180) / Math.PI) % 180 + 180) % 180;
  if (Math.abs(deg - 90) <= 3) return t("Edit.grainVertical");
  if (deg <= 3 || deg >= 177) return t("Edit.grainHorizontal");
  const acute = Math.round(deg <= 90 ? deg : 180 - deg);
  return t("Edit.lineAngle").replace("{deg}", String(acute));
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

function renderLineChip(opts: {
  kind: "grain" | "fold";
  label: string;
  status: string;
  missing: boolean;
  none?: boolean;
  picking: boolean;
  onToggle: () => void;
  onClear?: () => void;
  clearLabel?: string;
  onHover: (on: boolean) => void;
}): HTMLElement {
  return el("div", {
    class: `edit-cutting-line-chip is-${opts.kind} ${opts.picking ? "is-picking" : ""} ${opts.missing ? "is-missing" : ""} ${opts.none ? "is-none" : ""}`.trim(),
    onpointerenter: () => opts.onHover(true),
    onpointerleave: () => opts.onHover(false),
    onfocusin: () => opts.onHover(true),
    onfocusout: () => opts.onHover(false),
  }, [
    el("button", {
      type: "button",
      class: "edit-cutting-line-trigger",
      "aria-pressed": String(opts.picking),
      "aria-label": `${opts.label}: ${opts.status}`,
      onclick: opts.onToggle,
    }, [
      el("span", { class: "edit-cutting-line-swatch", "aria-hidden": "true" }),
      el("span", { class: "edit-cutting-line-text" }, [
        el("span", { class: "edit-cutting-line-name" }, [opts.label]),
        el("span", { class: "edit-cutting-line-status" }, [opts.status]),
      ]),
    ]),
    ...(opts.onClear
      ? [el("button", {
          type: "button",
          class: "btn-ghost icon-only edit-cutting-line-clear",
          title: opts.clearLabel ?? t("Common.remove"),
          "aria-label": opts.clearLabel ?? t("Common.remove"),
          onclick: opts.onClear,
        }, [icon("close")])]
      : []),
  ]);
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
  const lines = Engine.getStraightLines(piece);
  const grain = Engine.getGrainline(piece);
  const pickingGrain = pickingLine === "grain";
  const hasInteriorLines = lines.some((l) => !l.outline);
  const hasOutlineSides = lines.some((l) => l.outline);
  const fold = onFold ? Engine.getFoldEdge(piece) : null;
  const foldMissing = onFold && (needsFold || !fold);
  const pickingFold = pickingLine === "fold";

  const clearFold = () => {
    Engine.pushHistory(t("Edit.historyFoldSide"));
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
            pickingLine = pickingGrain ? null : "grain";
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
                  pickingLine = pickingFold ? null : "fold";
                  a.refresh();
                  a.refreshCanvas();
                },
                ...(onFold ? { onClear: clearFold, clearLabel: t("Edit.removeFold") } : {}),
                onHover: (on) => setHovered("fold", on),
              }),
            ]
          : []),
      ]),
      ...(pickingGrain
        ? [note("edit-cutting-pick-grain", hasInteriorLines ? t("Edit.tapGrainline") : t("Edit.noInteriorLines"))]
        : []),
      ...(rows.length > 0 && pickingFold
        ? [note("edit-cutting-pick-fold", hasOutlineSides ? t("Edit.tapFoldSide") : t("Edit.noFoldSides"))]
        : []),
    ]),
    ...rows.map((row) => rowElement(piece, row, rows, onFold, a)),
    ...(rows.length === 0 ? [note("edit-cutting-left-out", t("Edit.leftOut"))] : []),
    ...(more
      ? [el("button", {
          type: "button",
          class: "btn-ghost edit-cutting-add",
          onclick: () => {
            const fabric = resolveChoice(more.value);
            changeRows(piece, a, (next) => [...next, { fabric, count: 1, onFold }]);
          },
        }, [icon("add"), t("Edit.addFabric")])]
      : []),
  ]);
}

/** Whether anything about how a piece is cut is still a guess: its rows, or its grainline. */
function isGuess(piece: paper.Layer): boolean {
  return !Engine.getCutting(piece).confirmed || !!Engine.getGrainline(piece)?.guessed;
}

// ---- On the canvas ----

/**
 * For the piece that's open: the sides a fold can be and the lines a grainline can be (faint), and
 * the grainline and the fold in their own colours (dashed while guessed). On top of the piece, in
 * its own layer: under it, a photo or a page's white paper in the piece would hide them.
 */
export function renderCuttingChoices() {
  const scope = Engine.paperScope;
  if (!scope?.project) return;
  scope.project.getItems({ match: (i: paper.Item) => !!i.data?.isCuttingChoices }).forEach((i) => i.remove());
  scope.project.getItems({ match: (i: paper.Item) => !!i.data?.hiddenByCuttingPill }).forEach((i) => {
    i.visible = true;
    delete i.data.hiddenByCuttingPill;
  });
  const piece = getOpenCuttingPiece();
  if (!piece || !piece.visible) return;
  const host = new scope.Group({ insert: false });
  host.data = { isHelper: true, isCuttingChoices: true };
  piece.addChild(host);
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
  const onFold = Engine.getCutting(piece).rows.some((r) => r.onFold);
  const FOLD = Engine.EDIT_ANNOTATION_COLOR;
  const grain = Engine.getGrainline(piece);
  const fold = onFold ? Engine.getFoldEdge(piece) : null;
  const zoom = Engine.settings.zoom || scope.view?.zoom || 1;
  const same = (p: { a: paper.Point; b: paper.Point }, q: { a: paper.Point; b: paper.Point } | null) =>
    !!q && ((p.a.getDistance(q.a) < 2 && p.b.getDistance(q.b) < 2) || (p.a.getDistance(q.b) < 2 && p.b.getDistance(q.a) < 2));

  const drawPill = (
    center: paper.Point,
    text: string,
    color: string,
    kind: "grain" | "fold",
    emphasized: boolean,
    dimmed: boolean,
  ) => {
    const label = new scope.PointText({
      point: center,
      content: text,
      fillColor: new scope.Color(color),
      fontSize: 12 / zoom,
      fontWeight: "700",
      fontFamily: "'Atkinson Hyperlegible Next', system-ui, sans-serif",
      justification: "center",
    });
    label.position = center;
    label.data = {
      isHelper: true,
      isCuttingChoice: true,
      cuttingPillKind: kind,
      ...(kind === "fold" ? { isFoldLabel: true } : { isGrainLabel: true }),
    };
    if (dimmed) label.opacity = 0.5;
    host.addChild(label);
    const pill = new scope.Path.Rectangle(
      label.bounds.expand(6 / zoom, 3 / zoom),
      new scope.Size(4 / zoom, 4 / zoom),
    );
    pill.data = { isHelper: true, isCuttingChoice: true, cuttingPillKind: kind };
    pill.fillColor = inkSurface();
    pill.strokeColor = new scope.Color(color);
    pill.strokeWidth = emphasized ? 2 : 1.5;
    pill.strokeScaling = false;
    if (dimmed) pill.opacity = 0.5;
    pill.insertBelow(label);
  };

  if (pickingLine !== null) {
    for (const choice of Engine.getStraightLines(piece)) {
      if (pickingLine === "fold" && choice.outline && !same(choice, fold)) {
        line(choice.a, choice.b, FOLD, 0.18, 14, false, "round");
        line(choice.a, choice.b, FOLD, 0.7, 3.5, true, "round");
      } else if (pickingLine === "grain" && !choice.outline && !same(choice, grain)) {
        line(choice.a, choice.b, INK_KEY, 0.18, 14, false, "round");
        line(choice.a, choice.b, INK_KEY, 0.7, 3.5, true, "round");
      }
    }
  }

  if (grain) {
    for (const group of piece.getItems({ match: (i: paper.Item) => !!i.data?.isGrainline })) {
      for (const text of group.getItems({ match: (i: paper.Item) => i.className === "PointText" && i.visible })) {
        text.visible = false;
        text.data = { ...text.data, hiddenByCuttingPill: true };
      }
    }
    const emphasize = hoveredLine === "grain" || pickingLine === "grain";
    const dim = hoveredLine === "fold" || pickingLine === "fold";
    line(grain.a, grain.b, INK_KEY, emphasize ? 0.34 : dim ? 0.1 : 0.22, emphasize ? 18 : 14, false, "round");
    line(grain.a, grain.b, INK_KEY, dim ? 0.45 : 0.95, emphasize ? 6 : 4.5, grain.guessed, "round");

    const delta = grain.b.subtract(grain.a);
    const len = delta.length;
    if (len > 1e-4) {
      const dir = delta.divide(len);
      const mid = grain.a.add(grain.b).divide(2);
      if (len > 12 / zoom) {
        const head = 9 / zoom;
        const drawArrow = (tip: paper.Point, away: paper.Point) => {
          const base = tip.add(away.multiply(head));
          const perp = new scope.Point(-away.y, away.x).multiply(head * 0.6);
          const p = new scope.Path([base.subtract(perp), tip, base.add(perp)]);
          p.data = { isHelper: true, isCuttingChoice: true };
          p.strokeColor = new scope.Color(INK_KEY);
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
      let inward = new scope.Point(-dir.y, dir.x);
      if (piece.bounds.center.subtract(mid).dot(inward) < 0) inward = inward.multiply(-1);
      drawPill(mid.add(inward.multiply(16 / zoom)), t("Core.grainline"), INK_KEY, "grain", emphasize, dim);
    }
  }

  if (fold) {
    const picked = Engine.isFoldPicked(piece);
    const emphasize = hoveredLine === "fold" || pickingLine === "fold";
    const dim = hoveredLine === "grain" || pickingLine === "grain";
    line(fold.a, fold.b, FOLD, emphasize ? 0.36 : dim ? 0.12 : 0.28, emphasize ? 20 : 16, false, "round");
    line(fold.a, fold.b, FOLD, dim ? 0.45 : 1, emphasize ? 7 : 6, !picked, "round");

    const delta = fold.b.subtract(fold.a);
    const len = delta.length;
    if (len > 1e-4) {
      const dir = delta.divide(len);
      const mid = fold.a.add(fold.b).divide(2);
      let out = new scope.Point(-dir.y, dir.x);
      if (piece.bounds.center.subtract(mid).dot(out) > 0) out = out.multiply(-1);

      const offset = 14 / zoom;
      if (len > 24 / zoom) {
        const inset = Math.min(len * 0.15, 18 / zoom);
        const start = fold.a.add(dir.multiply(inset));
        const end = fold.b.subtract(dir.multiply(inset));
        const startOut = start.add(out.multiply(offset));
        const endOut = end.add(out.multiply(offset));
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
        styleBracket(new scope.Path.Line(startOut, endOut), !picked);
        styleBracket(new scope.Path.Line(startOut, start), false);
        styleBracket(new scope.Path.Line(endOut, end), false);
        const head = 5 / zoom;
        for (const tip of [start, end]) {
          const base = tip.add(out.multiply(head));
          styleBracket(new scope.Path([base.subtract(dir.multiply(head * 0.7)), tip, base.add(dir.multiply(head * 0.7))]), false);
        }
      }

      drawPill(mid.add(out.multiply(offset + 14 / zoom)), t("Edit.fabricFold"), FOLD, "fold", emphasize, dim);
    }
  }
}

/** Which cutting pill ("grain" or "fold") on the open piece sits at `pt`, if any. */
export function hitCuttingPill(pt: paper.Point, zoom: number): "grain" | "fold" | null {
  const scope = Engine.paperScope;
  if (!scope?.project) return null;
  const pad = 8 / Math.max(0.05, zoom);
  for (const item of scope.project.getItems({ match: (i: paper.Item) => !!i.data?.cuttingPillKind })) {
    const kind = item.data?.cuttingPillKind as "grain" | "fold" | undefined;
    if (kind && item.bounds.expand(pad).contains(pt)) return kind;
  }
  return null;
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
  const tolerance = 12 / Math.max(0.05, zoom);
  // The tap can be on a copy of the piece on a fabric, or its other half: read on the piece.
  const places = Engine.layoutPlaces(piece);
  let at = pt;
  let hit = Engine.findLineAt(piece, pt, tolerance, kind);
  for (const place of places) {
    if (hit) break;
    const inverse = place.inverted();
    if (!inverse) continue;
    at = inverse.transform(pt);
    hit = Engine.findLineAt(piece, at, tolerance, kind);
  }
  if (!hit) return false;
  Engine.pushHistory(hit.kind === "fold" ? t("Edit.historyFoldSide") : t("Edit.historyGrain"));
  const done = hit.kind === "fold" ? Engine.setFoldEdgeAt(piece, at, tolerance) : Engine.setGrainlineAt(piece, hit.a, hit.b);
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
  onChange();
}
