/**
 * Check pieces: one piece on its own, with what decides how it's cut. The card holds its name and
 * place in the list, one row for each fabric (how many, on the fold or not), and Looks right. On
 * the canvas the grainline and the fold are drawn in their own colours (dashed while guessed),
 * with what the piece is cut as beside it. Taps choose the fold and the grainline.
 * The state and what it changes in the pattern are in engine/check-pieces.ts.
 */
import { el } from "@/lib/dom";
import { t } from "@/lib/i18n";
import { icon } from "@/lib/icons";
import { withShortcut } from "@/lib/shortcuts";
import type { CutRow, FabricKind } from "@/lib/cutting";
import * as Engine from "./engine";
import { renameInput } from "./rename-input";
import { isFindPiecesWizardActive } from "./find-pieces";
import { INK_KEY } from "./engine/ink";

/** What the card needs from the edit view. */
export interface CheckActions {
  /** Redraws the card, rail and toolbar. */
  refresh: () => void;
  refreshCanvas: () => void;
  /** Leaves Check pieces. */
  close: () => void;
  /** Puts the piece and what it's cut as in view. */
  fit: () => void;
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

/** Opens Check pieces at a piece (set by the edit view). */
let opener: ((name: string) => void) | null = null;
export function setCheckOpener(fn: ((name: string) => void) | null) {
  opener = fn;
}
export function openCheckAt(name: string) {
  opener?.(name);
}

/** The edit view's actions while Check pieces is open, for the keys (set by the view that opens it). */
let currentActions: CheckActions | null = null;
export function setCheckActions(a: CheckActions | null) {
  currentActions = a;
}
export function getCheckActions(): CheckActions | null {
  return Engine.isCheckingPieces() ? currentActions : null;
}

/** The fabric whose row the canvas shows what's cut as; the one last used, or the first. */
let chosenFabric: string | null = null;

function chosenRow(piece: paper.Layer): CutRow | null {
  const rows = Engine.getCutting(piece).rows;
  return rows.find((r) => r.fabric === chosenFabric) ?? rows[0] ?? null;
}

/** Where the piece and what it's cut as lie, to fit them in view. */
export function getCheckViewBounds(): paper.Rectangle | null {
  const piece = Engine.getCheckedPiece();
  return piece ? Engine.getCheckBounds(piece, chosenRow(piece)) : null;
}

// ---- The card ----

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

/** Changes how the piece is cut (one step in the history). Anything typed in is the person's, no longer a guess. */
function changeRows(piece: paper.Layer, a: CheckActions, change: (rows: CutRow[]) => CutRow[]) {
  const cutting = Engine.getCutting(piece);
  Engine.pushHistory(t("Edit.historyCutChoice"));
  const rows = change(cutting.rows.map((row) => ({ ...row })));
  Engine.ensureFabricsFor(rows);
  Engine.setCutting(piece, { ...cutting, rows, confirmed: true });
  Engine.saveSettings();
  a.refresh();
  a.refreshCanvas();
}

function rowElement(piece: paper.Layer, row: CutRow, rows: CutRow[], a: CheckActions): HTMLElement {
  const taken = new Set(rows.filter((r) => r !== row).map((r) => r.fabric));
  const select = el("select", {
    class: "edit-check-fabric",
    "aria-label": t("Edit.fabric"),
    onchange: () => {
      chosenFabric = null;
      changeRows(piece, a, (next) => {
        const mine = next.find((r) => r.fabric === row.fabric);
        if (mine) mine.fabric = resolveChoice(select.value);
        chosenFabric = mine?.fabric ?? null;
        return next;
      });
    },
  }, fabricChoices(taken).map(({ value, label }) => el("option", { value }, [label]))) as HTMLSelectElement;
  select.value = choiceOf(row.fabric);

  const change = (apply: (r: CutRow) => void) => () => {
    chosenFabric = row.fabric;
    changeRows(piece, a, (next) => {
      const mine = next.find((r) => r.fabric === row.fabric);
      if (mine) apply(mine);
      return next;
    });
  };
  const stepper = el("div", { class: "edit-check-count" }, [
    el("button", {
      type: "button",
      class: "btn-ghost edit-check-fewer",
      title: t("Edit.cutFewer"),
      "aria-label": t("Edit.cutFewer"),
      disabled: row.count <= 1,
      onclick: change((r) => (r.count = Math.max(1, r.count - 1))),
    }, [icon("horizontal_rule")]),
    el("span", { class: "edit-check-count-value", "aria-live": "polite" }, [String(row.count)]),
    el("button", {
      type: "button",
      class: "btn-ghost edit-check-more",
      title: t("Edit.cutMore"),
      "aria-label": t("Edit.cutMore"),
      disabled: row.count >= 8,
      onclick: change((r) => (r.count = Math.min(8, r.count + 1))),
    }, [icon("add")]),
  ]);
  const fold = el("button", {
    type: "button",
    class: `btn-ghost edit-check-fold ${row.onFold ? "active" : ""}`.trim(),
    "aria-pressed": String(row.onFold),
    onclick: change((r) => (r.onFold = !r.onFold)),
  }, [t("Edit.onFold")]);
  const remove = el("button", {
    type: "button",
    class: "btn-ghost edit-check-remove",
    title: t("Common.remove"),
    "aria-label": t("Common.remove"),
    onclick: () => {
      chosenFabric = null;
      changeRows(piece, a, (next) => next.filter((r) => r.fabric !== row.fabric));
    },
  }, [icon("close")]);

  return el("div", {
    class: `edit-check-row ${row === chosenRow(piece) ? "is-chosen" : ""}`.trim(),
    "data-fabric": row.fabric,
    onclick: (e: Event) => {
      if (chosenFabric === row.fabric || (e.target as HTMLElement).closest("button, select")) return;
      chosenFabric = row.fabric;
      a.refresh();
      a.refreshCanvas();
    },
  }, [select, stepper, fold, remove]);
}

/** The piece's name, a tap away from being renamed. */
function nameElement(piece: paper.Layer, a: CheckActions): HTMLElement {
  const button = el("button", {
    type: "button",
    class: "btn-ghost edit-check-name",
    title: t("Common.rename"),
    onclick: () => {
      const input = renameInput(piece, piece.name, a, "edit-check-rename", (was) => Engine.renameCheckedPiece(was, piece.name));
      button.replaceWith(input);
      input.focus();
      input.select();
    },
  }, [piece.name]);
  return button;
}

/** Marks the piece looked at, and goes on to the next (or leaves, after the last). */
function looksRight(a: CheckActions) {
  const piece = Engine.getCheckedPiece();
  const progress = Engine.getCheckProgress();
  if (!piece || !progress) return;
  Engine.pushHistory(t("Edit.historyChecked"));
  Engine.confirmPiece(piece);
  Engine.saveSettings();
  if (progress.index + 1 >= progress.total) {
    a.close();
    return;
  }
  Engine.stepCheckPiece(1);
  chosenFabric = null;
  a.refresh();
  a.refreshCanvas();
  a.fit();
}

/** The card, or null when no piece is being checked. */
export function renderCheckCard(a: CheckActions): HTMLElement | null {
  const piece = Engine.getCheckedPiece();
  const progress = Engine.getCheckProgress();
  if (!Engine.isCheckingPieces() || !piece || !progress) return null;
  const cutting = Engine.getCutting(piece);
  const last = progress.index + 1 >= progress.total;

  const step = (by: number) => () => {
    if (!Engine.stepCheckPiece(by)) return;
    chosenFabric = null;
    a.refresh();
    a.refreshCanvas();
    a.fit();
  };
  const header = el("div", { class: "edit-check-header" }, [
    el("button", {
      type: "button",
      class: "btn-ghost edit-check-prev",
      title: t("Edit.previousPiece"),
      "aria-label": t("Edit.previousPiece"),
      disabled: progress.index === 0,
      onclick: step(-1),
    }, [icon("chevron_left")]),
    el("div", { class: "edit-check-title" }, [
      nameElement(piece, a),
      el("span", { class: "edit-check-progress" }, [t("Edit.pieceOfTotal").replace("{n}", String(progress.index + 1)).replace("{total}", String(progress.total))]),
    ]),
    el("button", {
      type: "button",
      class: "btn-ghost edit-check-next",
      title: t("Edit.nextPiece"),
      "aria-label": t("Edit.nextPiece"),
      disabled: last,
      onclick: step(1),
    }, [icon("chevron_right")]),
  ]);

  const rows = cutting.rows;
  const used = new Set(rows.map((r) => r.fabric));
  const more = fabricChoices(used)[0];
  const addFabric = more
    ? el("button", {
        type: "button",
        class: "btn-ghost edit-check-add",
        onclick: () => {
          const fabric = resolveChoice(more.value);
          chosenFabric = fabric;
          changeRows(piece, a, (next) => [...next, { fabric, count: 1, onFold: false }]);
        },
      }, [icon("add"), t("Edit.addFabric")])
    : null;

  const grain = Engine.getGrainline(piece);
  const needsFold = rows.some((r) => r.onFold) && !Engine.isFoldPicked(piece);
  const hints = [
    rows.length === 0 ? el("p", { class: "edit-check-left-out" }, [t("Edit.leftOut")]) : null,
    cutting.source ? el("p", { class: "edit-check-source" }, [t("Edit.fromPattern").replace("{note}", cutting.source)]) : null,
    needsFold ? el("p", { class: "edit-check-hint edit-check-pick-fold" }, [t("Edit.tapFoldSide")]) : null,
    !grain ? el("p", { class: "edit-check-hint edit-check-no-grain" }, [t("Edit.noGrainline")]) : null,
    !cutting.confirmed || grain?.guessed ? el("p", { class: "edit-check-hint edit-check-guessed" }, [t("Edit.checkGuessed")]) : null,
  ].filter((h) => h !== null);

  return el("div", { class: "edit-check-card", role: "region", "aria-label": t("Edit.checkPieces"), "data-confirmed": String(cutting.confirmed) }, [
    header,
    el("div", { class: "edit-check-rows" }, rows.map((row) => rowElement(piece, row, rows, a))),
    ...(addFabric ? [addFabric] : []),
    ...hints,
    el("button", {
      type: "button",
      class: "btn-primary edit-check-confirm",
      title: withShortcut(last ? t("Common.done") : t("Edit.looksRight"), "looksRight"),
      onclick: () => looksRight(a),
    }, [icon("check"), last ? t("Common.done") : t("Edit.looksRight")]),
  ]);
}

// ---- The chip by a traced piece ----

/** Where each chip was drawn (by piece name), for a tap to find. */
let chipRects = new Map<string, paper.Rectangle>();

/**
 * A small dashed chip under each traced piece whose cutting is still a guess ("Cut 1 · Main").
 * Nothing opens by itself, since a magazine pattern means tracing many pieces in a row; a tap on
 * the chip opens Check pieces at the piece.
 */
export function renderCutChips(host: paper.Group | paper.Layer) {
  host.getItems({ match: (i: paper.Item) => !!i.data?.isCutChip }).forEach((i) => i.remove());
  chipRects = new Map();
  const scope = Engine.paperScope;
  const tool = Engine.settings.activeTool;
  if (!scope || tool === "layout" || tool === "check" || isFindPiecesWizardActive()) return;
  const zoom = Math.max(0.05, Engine.settings.zoom || 1);
  for (const piece of Engine.getCheckablePieceNames().map((n) => scope.project.layers.find((l) => l.name === n)!)) {
    if (!piece?.visible || !piece.data?.madeByTrace || Engine.getCutting(piece).confirmed) continue;
    const bounds = Engine.getLayerContentBounds(piece);
    if (!bounds) continue;
    const cutting = Engine.getCutting(piece);
    const text = cutting.rows.length === 0
      ? t("Edit.leftOut")
      : cutting.rows.map((r) => t("Edit.cutChip").replace("{n}", String(r.count)).replace("{fabric}", fabricName(r.fabric))).join(", ");
    const label = new scope.PointText({
      point: [bounds.center.x, bounds.bottom + 26 / zoom],
      content: text,
      fillColor: new scope.Color(Engine.EDIT_ANNOTATION_COLOR),
      fontSize: 12 / zoom,
      fontFamily: "sans-serif",
      justification: "center",
    });
    const box = label.bounds.expand(10 / zoom, 6 / zoom);
    const frame = new scope.Path.Rectangle({ rectangle: box, radius: 8 / zoom });
    frame.fillColor = new scope.Color("#ffffff");
    frame.fillColor.alpha = 0.85;
    frame.strokeColor = new scope.Color(Engine.EDIT_ANNOTATION_COLOR);
    frame.strokeWidth = 1.5;
    frame.strokeScaling = false;
    frame.dashArray = [5, 4];
    for (const item of [frame, label]) {
      item.data = { isHelper: true, isCutChip: true };
      host.addChild(item);
    }
    label.bringToFront();
    chipRects.set(piece.name, box);
  }
}

/** A tap on a chip opens Check pieces at its piece. True when it was on one. */
export function handleCutChipTap(pt: paper.Point): boolean {
  for (const [name, rect] of chipRects) {
    if (!rect.contains(pt)) continue;
    openCheckAt(name);
    return true;
  }
  return false;
}

// ---- The canvas ----

/**
 * Draws what's checked, under the pattern like the fabric: the sides a fold can be and the lines
 * a grainline can be (faint), the grainline and the fold in their own colours (dashed while
 * guessed), and what the piece is cut as, faint beside it.
 */
export function renderCheckChoices(host: paper.Group | paper.Layer) {
  host.getItems({ match: (i: paper.Item) => !!i.data?.isCheckChoice }).forEach((i) => i.remove());
  const scope = Engine.paperScope;
  if (!scope || !Engine.isCheckingPieces()) return;
  Engine.syncFocus();
  const piece = Engine.getCheckedPiece();
  if (!piece) return;
  const zoom = Math.max(0.05, Engine.settings.zoom || 1);
  const mark = <T extends paper.Item>(item: T): T => {
    item.data = { isHelper: true, isCheckChoice: true };
    host.addChild(item);
    return item;
  };
  const line = (a: paper.Point, b: paper.Point, color: string, alpha: number, width: number, dashed: boolean) => {
    const path = mark(new scope.Path.Line(a, b));
    path.strokeColor = new scope.Color(color);
    path.strokeColor.alpha = alpha;
    path.strokeWidth = width;
    path.strokeScaling = false;
    if (dashed) path.dashArray = [10, 6];
    return path;
  };

  const rows = Engine.getCutting(piece).rows;
  const onFold = rows.some((r) => r.onFold);
  const FOLD = Engine.EDIT_ANNOTATION_COLOR;

  // What can be chosen: a side of the outline for the fold, a line inside for the grainline.
  for (const choice of Engine.getStraightLines(piece)) {
    if (choice.outline) {
      if (onFold) line(choice.a, choice.b, FOLD, 0.3, 7, false);
    } else {
      line(choice.a, choice.b, INK_KEY, 0.3, 5, false);
    }
  }

  const grain = Engine.getGrainline(piece);
  if (grain) line(grain.a, grain.b, INK_KEY, 0.8, 5, grain.guessed);
  const fold = onFold ? Engine.getFoldEdge(piece) : null;
  if (fold) line(fold.a, fold.b, FOLD, 0.9, 5, !Engine.isFoldPicked(piece));

  // What it's cut as.
  let preview: paper.Rectangle | null = null;
  for (const item of Engine.makePreviewItems(piece, chosenRow(piece))) {
    item.getItems({}).forEach((child) => (child.data = { isHelper: true }));
    item.opacity = 0.35;
    mark(item);
    preview = preview ? preview.unite(item.bounds) : item.bounds.clone();
  }
  if (preview) {
    mark(new scope.PointText({
      point: [preview.center.x, preview.bottom + 22 / zoom],
      content: t("Edit.whatYoullCut"),
      fillColor: new scope.Color(INK_KEY),
      fontSize: 13 / zoom,
      fontFamily: "sans-serif",
      justification: "center",
    }));
  }
}

/**
 * A tap while checking: on a straight side of the outline, it's the fold (while anything is cut on
 * it); on a line inside the piece, it's the grainline. `onChange` runs after a change (to redraw).
 */
export function handleCheckTap(pt: paper.Point, zoom: number, onChange: () => void): boolean {
  if (!Engine.isCheckingPieces()) return false;
  const piece = Engine.getCheckedPiece();
  if (!piece) return false;
  const tolerance = 14 / Math.max(0.05, zoom);
  const hit = Engine.findLineAt(piece, pt, tolerance);
  if (!hit) return false;
  Engine.pushHistory(hit.kind === "fold" ? t("Edit.historyFoldSide") : t("Edit.historyGrain"));
  const done = hit.kind === "fold" ? Engine.setFoldEdgeAt(piece, pt, tolerance) : Engine.setGrainlineAt(piece, hit.a, hit.b);
  if (!done) return false;
  Engine.saveSettings();
  onChange();
  return true;
}

/** Keys while checking: Enter is Looks right, Escape leaves. True when the key was used. */
export function handleCheckKey(e: KeyboardEvent, a: CheckActions): boolean {
  if (!Engine.isCheckingPieces()) return false;
  if (e.key === "Escape") {
    a.close();
    return true;
  }
  if (e.key === "Enter") {
    looksRight(a);
    return true;
  }
  // Nothing is deleted from here.
  return e.key === "Delete" || e.key === "Backspace";
}
