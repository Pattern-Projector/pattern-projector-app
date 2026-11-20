/**
 * How each piece is cut, while laying out. A piece's row in the drawer sums it up ("2 Main · 1
 * Interfacing", dashed while it's a guess) and opens to edit it: one row for each fabric (how many,
 * on the fold or not). While a piece is open, the canvas shows its grainline and fold in their own
 * colours (dashed while guessed) and a tap on its lines chooses them. Tapping a piece on the fabric
 * opens it. Before Lay out none of this is shown: only the outline and what's inside matter there.
 */
import { el } from "@/lib/dom";
import { t } from "@/lib/i18n";
import { icon } from "@/lib/icons";
import { MAX_CUT_COUNT, type CutRow, type FabricKind } from "@/lib/cutting";
import { renderDropdown } from "@/components/dropdown";
import { renderStepper } from "@/components/stepper";
import "@/components/stepper/index.css";
import * as Engine from "./engine";
import { INK_KEY } from "./engine/ink";

interface Redraw {
  refresh: () => void;
  refreshCanvas: () => void;
}

const KIND_NAMES: Record<FabricKind, string> = {
  main: "Edit.fabricMain",
  contrast: "Edit.fabricContrast",
  lining: "Edit.fabricLining",
  interfacing: "Edit.fabricInterfacing",
};

/** A fabric's name: the one it was given, otherwise its kind's. */
export function fabricName(id: string): string {
  const fabric = Engine.findFabric(id);
  if (!fabric) return id;
  return fabric.name ?? t(KIND_NAMES[fabric.kind]);
}

/** What a piece is cut as, in a few words ("2 Main · 2 Interfacing", or "Left out"), and whether it's still a guess. */
export function describeCutting(piece: paper.Layer): { text: string; guessed: boolean } {
  const cutting = Engine.getCutting(piece);
  const text = cutting.rows.length === 0 ? t("Edit.leftOut") : cutting.rows.map((r) => `${r.count} ${fabricName(r.fabric)}`).join(" · ");
  return { text, guessed: !cutting.confirmed };
}

// ---- Which piece is open ----

/** The piece whose cutting is open in the drawer, by name. Only while laying out. */
let openName: string | null = null;

export function getOpenCuttingPiece(): paper.Layer | null {
  if (!openName || Engine.settings.activeTool !== "layout") return null;
  return Engine.getLayoutPieces().find((l) => l.name === openName) ?? null;
}

export function setOpenCuttingPiece(name: string | null) {
  openName = name;
}

/** Opens a piece's cutting in the drawer (set by the edit view: it opens the drawer too). */
let opener: ((name: string) => void) | null = null;
export function setCuttingOpener(fn: ((name: string) => void) | null) {
  opener = fn;
}
export function openCuttingAt(name: string) {
  if (opener) opener(name);
  else openName = name;
}

// ---- Editing it ----

/** The fabrics a row can be on: the pattern's own, and the kinds it doesn't have yet (picking one adds it). */
function fabricChoices(taken: ReadonlySet<string>): { value: string; label: string }[] {
  const choices = Engine.settings.fabrics.filter((f) => !taken.has(f.id)).map((f) => ({ value: f.id, label: fabricName(f.id) }));
  for (const kind of Engine.FABRIC_KINDS) {
    if (Engine.settings.fabrics.some((f) => f.kind === kind) || taken.has(kind)) continue;
    choices.push({ value: `new:${kind}`, label: t(KIND_NAMES[kind]) });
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
  a.refresh();
  a.refreshCanvas();
}

function rowElement(piece: paper.Layer, row: CutRow, rows: CutRow[], a: Redraw): HTMLElement {
  const taken = new Set(rows.filter((r) => r !== row).map((r) => r.fabric));
  const mine = (next: CutRow[]) => next.find((r) => r.fabric === row.fabric);
  const change = (apply: (r: CutRow) => void) => changeRows(piece, a, (next) => {
    const r = mine(next);
    if (r) apply(r);
    return next;
  });
  const options = fabricChoices(taken);
  const fabric = renderDropdown(options, choiceOf(row.fabric), (value) => {
    if (value !== choiceOf(row.fabric)) change((r) => (r.fabric = resolveChoice(value)));
  });
  fabric.classList.add("edit-cutting-fabric");
  fabric.title = t("Edit.fabric");
  const count = renderStepper(row.count, 1, MAX_CUT_COUNT, (value, typing) => {
    if (typing || value === row.count) return;
    change((r) => (r.count = value));
  });
  count.classList.add("edit-cutting-count");
  count.querySelector("input")?.setAttribute("aria-label", t("Edit.cutCount"));
  return el("div", { class: "edit-cutting-row", "data-fabric": row.fabric }, [
    fabric,
    count,
    el("button", {
      type: "button",
      class: `btn-ghost icon-only edit-cutting-fold ${row.onFold ? "active" : ""}`.trim(),
      "aria-pressed": String(row.onFold),
      title: t("Edit.onFold"),
      "aria-label": t("Edit.onFold"),
      onclick: () => change((r) => (r.onFold = !r.onFold)),
    }, [icon("flip")]),
    el("button", {
      type: "button",
      class: "btn-ghost icon-only edit-cutting-remove",
      title: t("Common.remove"),
      "aria-label": t("Common.remove"),
      onclick: () => changeRows(piece, a, (next) => next.filter((r) => r.fabric !== row.fabric)),
    }, [icon("close")]),
  ]);
}

/** A piece's cutting, opened under its row in the drawer: what the pattern said, its rows, and Add fabric. */
export function renderCuttingEditor(piece: paper.Layer, a: Redraw): HTMLElement {
  const cutting = Engine.getCutting(piece);
  const rows = cutting.rows;
  const more = fabricChoices(new Set(rows.map((r) => r.fabric)))[0];
  const needsFold = rows.some((r) => r.onFold) && !Engine.isFoldPicked(piece);
  const note = (cls: string, text: string) => el("p", { class: `edit-cutting-note ${cls}` }, [text]);
  return el("div", { class: "edit-cutting", role: "group", "aria-label": t("Edit.cutting") }, [
    ...(cutting.source ? [note("edit-cutting-source", t("Edit.fromPattern").replace("{note}", cutting.source))] : []),
    ...rows.map((row) => rowElement(piece, row, rows, a)),
    ...(rows.length === 0 ? [note("edit-cutting-left-out", t("Edit.leftOut"))] : []),
    ...(more
      ? [el("button", {
          type: "button",
          class: "btn-ghost edit-cutting-add",
          onclick: () => {
            const fabric = resolveChoice(more.value);
            changeRows(piece, a, (next) => [...next, { fabric, count: 1, onFold: false }]);
          },
        }, [icon("add"), t("Edit.addFabric")])]
      : []),
    ...(needsFold ? [note("edit-cutting-pick-fold", t("Edit.tapFoldSide"))] : []),
    ...(!Engine.getGrainline(piece) ? [note("edit-cutting-no-grain", t("Edit.noGrainline"))] : []),
    // A guess that's right: Looks right keeps it as it is, and goes on to the next guess.
    ...(isGuess(piece)
      ? [el("button", {
          type: "button",
          class: "btn-primary edit-cutting-confirm",
          onclick: () => looksRight(piece, a),
        }, [icon("check"), t("Edit.looksRight")])]
      : []),
  ]);
}

/** Whether anything about how a piece is cut is still a guess: its rows, or its grainline. */
function isGuess(piece: paper.Layer): boolean {
  return !Engine.getCutting(piece).confirmed || !!Engine.getGrainline(piece)?.guessed;
}

/** Keeps a piece's cutting as it is, then opens the next guess on this fabric (or closes, with none left). */
function looksRight(piece: paper.Layer, a: Redraw) {
  Engine.pushHistory(t("Edit.historyChecked"));
  Engine.confirmPiece(piece);
  Engine.syncLayoutCopies();
  Engine.saveSettings();
  const next = Engine.getGuessedPieceNames(Engine.activeFabric().id).find((name) => name !== piece.name) ?? null;
  setOpenCuttingPiece(next);
  a.refresh();
  a.refreshCanvas();
}

// ---- On the canvas ----

/**
 * For the piece that's open: the sides a fold can be and the lines a grainline can be (faint), and
 * the grainline and the fold in their own colours (dashed while guessed). Under the pattern, like the fabric.
 */
export function renderCuttingChoices(host: paper.Group | paper.Layer) {
  host.getItems({ match: (i: paper.Item) => !!i.data?.isCuttingChoice }).forEach((i) => i.remove());
  const scope = Engine.paperScope;
  const piece = getOpenCuttingPiece();
  if (!scope || !piece || !piece.visible) return;
  const line = (a: paper.Point, b: paper.Point, color: string, alpha: number, width: number, dashed: boolean) => {
    const path = new scope.Path.Line(a, b);
    path.data = { isHelper: true, isCuttingChoice: true };
    host.addChild(path);
    path.strokeColor = new scope.Color(color);
    path.strokeColor.alpha = alpha;
    path.strokeWidth = width;
    path.strokeScaling = false;
    if (dashed) path.dashArray = [10, 6];
  };
  const onFold = Engine.getCutting(piece).rows.some((r) => r.onFold);
  const FOLD = Engine.EDIT_ANNOTATION_COLOR;
  const grain = Engine.getGrainline(piece);
  const fold = onFold ? Engine.getFoldEdge(piece) : null;
  const same = (p: { a: paper.Point; b: paper.Point }, q: { a: paper.Point; b: paper.Point } | null) =>
    !!q && ((p.a.getDistance(q.a) < 2 && p.b.getDistance(q.b) < 2) || (p.a.getDistance(q.b) < 2 && p.b.getDistance(q.a) < 2));
  for (const choice of Engine.getStraightLines(piece)) {
    if (same(choice, fold) || same(choice, grain)) continue;
    if (choice.outline) {
      if (onFold) line(choice.a, choice.b, FOLD, 0.25, 7, false);
    } else {
      line(choice.a, choice.b, INK_KEY, 0.25, 5, false);
    }
  }
  if (grain) line(grain.a, grain.b, INK_KEY, 0.8, 5, grain.guessed);
  if (fold) line(fold.a, fold.b, FOLD, 0.9, 5, !Engine.isFoldPicked(piece));
}

/**
 * A tap on a line of the open piece: a side of its outline is the fold (while anything is cut on
 * the fold), a line inside it the grainline. `onChange` runs after a change. True when it was on one.
 */
export function handleCuttingTap(pt: paper.Point, zoom: number, onChange: () => void): boolean {
  const piece = getOpenCuttingPiece();
  if (!piece || !piece.visible) return false;
  const tolerance = 12 / Math.max(0.05, zoom);
  const hit = Engine.findLineAt(piece, pt, tolerance);
  if (!hit) return false;
  Engine.pushHistory(hit.kind === "fold" ? t("Edit.historyFoldSide") : t("Edit.historyGrain"));
  const done = hit.kind === "fold" ? Engine.setFoldEdgeAt(piece, pt, tolerance) : Engine.setGrainlineAt(piece, hit.a, hit.b);
  if (!done) return false;
  Engine.syncLayoutCopies();
  Engine.saveSettings();
  onChange();
  return true;
}
