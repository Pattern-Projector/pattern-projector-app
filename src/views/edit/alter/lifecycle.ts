import { waitForCleanUp } from "@/views/edit/clean-up-wait";
import * as Engine from "@/views/edit/engine";
import { showToast } from "@/lib/dom";
import { renameOpenCuttingPiece } from "@/views/edit/cutting";
import { t } from "@/lib/i18n";
import type { AlterationId, AlterMode, SavedAlteration } from "./types";
import { alterState, clearHelpers } from "./state";
import { alterationDef, isRegistered, openDefinition, savedAlteration, savedRecord, settingsOf, type AlterationDef } from "./registry";
import { layerNamed } from "./dart-geometry";
import { letGoOfPiece } from "./held-piece";
import { placeOf } from "./printed-lines";
import { setAsOn } from "./repeat";
import { alteredName } from "./utils";
import { alterationSteps, clearStepState, finishStep, isStepAlteration, originalOf, removeStep, replayStep } from "./steps";

/**
 * Starts altering a copy of `base`, the piece as it is now: every other piece is put away, the
 * piece is hidden under its copy, and the copy is named for `nameFrom`.
 */
function openWorkingCopy(base: paper.Layer, nameFrom: string): paper.Layer {
  const scope = Engine.paperScope!;
  alterState.hiddenPieceNames = [];

  // Deselect any selected items so alteration starts with clean unselected pieces
  scope.project.deselectAll();
  Engine.clearPathHandles();
  Engine.updateLayoutSelectionBoxes();
  Engine.setActiveGrainlineItem(null);
  Engine.setActiveStampItem(null);
  Engine.setActiveSeamAllowancePath(null, -1);

  // Hide all other layers
  for (const layer of scope.project.layers) {
    if (layer.name !== "Background" && layer !== base && layer.visible) {
      layer.visible = false;
      alterState.hiddenPieceNames.push(layer.name);
    }
  }

  // A copy to alter, named for the piece (and no other piece's name).
  const working = new scope.Layer();
  working.name = alteredName(nameFrom);
  Engine.copyPieceLayers(base, working);
  for (const item of base.children) {
    if (!item.data?.isHelper && !item.data?.isBustPointMark && item.name !== "fabricBoundary" && !Engine.isSetAside(item)) {
      const cloned = item.clone({ insert: false, deep: true });
      cloned.selected = false;
      working.addChild(cloned);
    }
  }

  // Hide the piece itself so only the copy is visible
  base.visible = false;
  alterState.originalLayerName = base.name;
  alterState.alteredLayerName = working.name;
  Engine.settings.activeLayerName = working.name;
  return working;
}

/**
 * Starts an alteration on the piece picked. `preset` is how it was offered: "lengthen" starts a
 * slash and spread as a level cut spread evenly, a piece made longer or shorter.
 */
export function startAlteration(mode: AlterMode, preset?: string) {
  if (waitForCleanUp()) return;
  cancelAlteration();
  if (!Engine.paperScope || !Engine.paperScope.project) return;

  const activeLayer = Engine.getActiveLayer();
  if (!activeLayer || activeLayer.name === "Background") return;

  // A bust adjustment is opened again, not started over. (A step is added after the piece's
  // others, and a piece made by adding a seam can have another seam added.)
  if (mode === "bust_adjustment" && activeLayer.data?.alterationRecord?.type === mode) {
    reopenAlteration(activeLayer);
    return;
  }

  // A blend goes before the piece's darts: they're made on one size's cutting line, so they're
  // done again on the blended one.
  if (mode === "blend_sizes") {
    const made = alterationSteps(activeLayer);
    const firstDart = made.findIndex((s) => s.type === "dart" || s.type === "tummy_adjustment");
    if (firstDart >= 0) {
      if (openStep(activeLayer, mode, made.slice(0, firstDart), made.slice(firstDart))) alterationDef(mode).start(undefined, preset);
      return;
    }
  }

  Engine.pushHistory();

  alterState.mode = mode;
  clearStepState();
  const steps = isStepAlteration(mode) ? alterationSteps(activeLayer) : [];
  if (steps.length > 0) {
    // Another step on the piece: it takes the piece's place when it's done.
    alterState.stepPieceName = activeLayer.name;
    alterState.stepsBefore = steps;
    alterState.stepOriginalName = originalOf(activeLayer);
  }
  openWorkingCopy(activeLayer, steps.length > 0 ? Engine.withoutAltered(activeLayer.name) : activeLayer.name);

  if (isRegistered(mode)) {
    Engine.settings.activeTool = "alter";
    alterationDef(mode).start(undefined, preset);
  }
}

export function startBustAdjustment() {
  startAlteration("bust_adjustment");
}

/**
 * Puts the pieces of an alteration opened again back where they were (its working copies taken
 * out). Not one that's there already: the pattern was read in again, as it was saved.
 */
function putBackReopened() {
  const project = Engine.paperScope!.project;
  for (const { layer, index } of [...alterState.reopenedPieces].reverse()) {
    if (!project.layers.some((l) => l.name === layer.name)) project.insertLayer(Math.min(index, project.layers.length), layer);
  }
}

/** The pieces put away while altering that show again after it: not those an altered piece stands in for. */
function piecesToShow(): paper.Layer[] {
  const putAway = alterState.reopenedPieces.length > 0 ? Engine.putAwayPieceNames() : new Set<string>();
  const layers = Engine.paperScope?.project.layers ?? [];
  return alterState.hiddenPieceNames
    .filter((name) => !putAway.has(name))
    .map((name) => layers.find((l) => l.name === name && !l.data?.isStepBase))
    .filter((l): l is paper.Layer => !!l);
}

/** Shows those again. One put away in a saved pattern is listed as hidden: it isn't any more. */
function showPiecesAgain() {
  const shown = piecesToShow();
  for (const layer of shown) layer.visible = true;
  const names = new Set(shown.map((l) => l.name));
  if (Engine.settings.hiddenPieceNames?.some((name) => names.has(name))) {
    Engine.settings.hiddenPieceNames = Engine.settings.hiddenPieceNames.filter((name) => !names.has(name));
  }
}

/**
 * Does `fn` (a save) with the pattern as it was before the alteration being made, if there is one:
 * the copy being altered, and the piece before a step being changed, taken out, and the pieces
 * put away while altering shown (or, for one opened again, the pieces it made put back). A save
 * then keeps the piece and its steps, not a half-made copy.
 */
function withoutOpenAlteration<T>(fn: () => T): T {
  const project = Engine.paperScope?.project;
  if (alterState.mode === "none" || !project) return fn();
  const working = new Set([alterState.alteredLayerName, alterState.cfAlteredLayerName]);
  const taken = project.layers
    .filter((l) => working.has(l.name) || l.data?.isStepBase)
    .map((layer) => ({ layer, index: layer.index }));
  const active = Engine.settings.activeLayerName;
  for (const { layer } of taken) layer.remove();
  const reopened = alterState.reopenedPieces;
  putBackReopened();
  const piece = reopened[0]?.layer.name ?? alterState.stepPieceName ?? alterState.originalLayerName;
  const own = project.layers.find((l) => l.name === piece && !l.data?.isStepBase);
  const back = [...piecesToShow(), ...(own ? [own] : [])].filter((l) => !l.visible);
  for (const layer of back) layer.visible = true;
  if (piece && project.layers.some((l) => l.name === piece)) Engine.settings.activeLayerName = piece;
  try {
    return fn();
  } finally {
    Engine.settings.activeLayerName = active;
    for (const layer of back) layer.visible = false;
    for (const { layer } of reopened) layer.remove();
    for (const { layer, index } of taken) project.insertLayer(Math.min(index, project.layers.length), layer);
  }
}
Engine.setIOHooks({ aroundExport: withoutOpenAlteration });
const isOpen = () => alterState.mode !== "none";
Engine.setHistoryHooks({ isAlterationOpen: isOpen });
Engine.setIsAltering(isOpen);
Engine.setMeasuredAlteration(() =>
  alterState.mode === "none"
    ? null
    : {
        working: [alterState.alteredLayerName, alterState.cfAlteredLayerName],
        of: [alterState.originalLayerName, alterState.stepPieceName, alterState.stepOriginalName, alterState.cfOriginalLayerName, ...alterState.reopenedPieces.map((p) => p.layer.name)],
        cuts: alterState.mode === "add_seam" && !isStepAlteration(alterState.mode, openDefinition()?.current()),
      },
);

export function cancelAlteration() {
  if (alterState.mode === "none") return;

  clearHelpers();

  if (Engine.paperScope && Engine.paperScope.project) {
    for (const name of [alterState.alteredLayerName, alterState.cfAlteredLayerName]) {
      if (name) Engine.paperScope.project.layers.find((l) => l.name === name)?.remove();
    }

    const reopened = alterState.reopenedPieces[0]?.layer.name;
    if (reopened) {
      // Opened again: the pieces it made come back as they were, and what they were made from stays put away.
      putBackReopened();
      const original = Engine.paperScope.project.layers.find((l) => l.name === alterState.originalLayerName);
      if (original) original.visible = false;
      Engine.settings.activeLayerName = reopened;
    } else if (alterState.originalLayerName) {
      const layers = Engine.paperScope.project.layers;
      const origLayer = layers.find((l) => l.name === alterState.originalLayerName);
      // A piece having a step changed comes back as it was; the piece before the step, made to
      // change it, goes.
      const piece = alterState.stepPieceName ? layers.find((l) => l.name === alterState.stepPieceName) : null;
      if (origLayer?.data?.isStepBase) origLayer.remove();
      const back = piece ?? (origLayer?.project ? origLayer : null);
      if (back) {
        back.visible = true;
        Engine.settings.activeLayerName = back.name;
      }
    }

    showPiecesAgain();
  }

  openDefinition()?.reset();
  forgetOpenAlteration();
}


/** How the alteration opened again was set when it opened; null for a new one. */
let openedAs: string | null = null;

/** How the open alteration is set, to tell whether it's been changed. Rounded, as working it out again can shift a point by a hair. */
function setAs(): string | null {
  const settings = openDefinition()?.current();
  if (!settings) return null;
  const { seamAllowanceStr, seamAllowanceUnit, grainLine } = alterState;
  return JSON.stringify([settings, seamAllowanceStr, seamAllowanceUnit, grainLine], (_, v) => (typeof v === "number" ? Number(v.toFixed(4)) : v));
}

/**
 * Applies the alteration being made. One opened again and left as it was keeps the piece as it was
 * saved: the app may work it out differently now, and the fabric may be cut already. `again` works it
 * out again all the same (the tests check that gives the same piece).
 */
export function commitAlteration({ again = false } = {}) {
  const def = openDefinition();
  if (!def) return;
  if (!again && openedAs !== null && setAs() === openedAs) cancelAlteration();
  else commitRegistered(def);
}

/** Forgets the alteration being made, once it's finished or cancelled. */
function forgetOpenAlteration() {
  letGoOfPiece();
  openedAs = null;
  alterState.mode = "none";
  clearStepState();
  alterState.reopenedPieces = [];
  alterState.slashStart = null;
  alterState.slashEnd = null;
  alterState.slashCorners = [];
  alterState.slashPivotAtCorner = false;
  alterState.reliefStart = null;
  alterState.reliefEnd = null;
  alterState.slashSwapped = false;
  alterState.slashSeveral = null;
  alterState.originalLayerName = null;
  alterState.alteredLayerName = null;
  alterState.hiddenPieceNames = [];
  alterState.currentSpreadAngle = 0;
  alterState.currentSpreadTranslation = null;

  Engine.settings.activeTool = "select";
}

/**
 * Finishes one of the registry's alterations: the pieces it made are shown, and each keeps the
 * record of it (what it was made from, and how), to change or undo it. A step takes the piece's
 * place, among its other steps.
 */
function commitRegistered(def: AlterationDef) {
  const id = alterState.mode;
  const scope = Engine.paperScope;
  if (!isRegistered(id) || !scope?.project) return;
  const done = def.finish();
  if (!done || done.pieces.length === 0) return;
  clearHelpers();
  const layers = scope.project.layers;
  showPiecesAgain();
  const original = alterState.originalLayerName;
  if (isStepAlteration(id, done.settings)) {
    // A step: among the piece's others, and the ones after it done again.
    const piece = finishStep(done.pieces[0], id, done.settings);
    Engine.settings.activeLayerName = piece.name;
    def.finished?.(piece);
    if (original) renameOpenCuttingPiece(original, piece.name);
    Engine.settleMeasurements(true);
    Engine.pushHistory();
    Engine.saveSettings();
    def.reset();
    forgetOpenAlteration();
    return;
  }
  // A piece's only step, changed to alter another piece too: it isn't a step any more, and takes the piece's place.
  const replaced = alterState.stepPieceName !== original && alterState.stepsBefore.length + alterState.stepsAfter.length === 0
    ? layers.find((l) => l.name === alterState.stepPieceName)
    : null;
  if (replaced) {
    const name = replaced.name;
    done.pieces[0].data = { ...Engine.withoutAlteration(replaced.data), ...done.pieces[0].data };
    done.pieces[0].insertAbove(replaced);
    replaced.remove();
    done.pieces[0].name = name;
  }
  Engine.bringOriginalLines(layers.find((l) => l.name === original), done.pieces[0]);
  const record = savedRecord(id, original, done.pieces, done.settings);
  for (const piece of done.pieces) {
    piece.visible = true;
    piece.data = { ...(piece.data || {}), isAlteredLayer: true, alterationRecord: record };
  }
  Engine.settings.activeLayerName = done.pieces[0].name;
  if (original) renameOpenCuttingPiece(original, done.pieces[0].name);
  def.finished?.(done.pieces[0]);

  Engine.settleMeasurements(true);
  Engine.pushHistory();
  Engine.saveSettings();
  def.reset();
  forgetOpenAlteration();
}

/**
 * The pieces an alteration made: the one given, and the other half of an added seam, or the
 * other piece altered with it (other-piece.ts).
 */
function alteredPieces(layer: paper.Layer): paper.Layer[] {
  if (!Engine.paperScope) return [layer];
  const record = layer.data?.alterationRecord;
  const layers = Engine.paperScope.project.layers;
  if (record?.partOf) {
    const main = layers.find((l) => l.name === record.partOf);
    return main ? alteredPieces(main) : [layer];
  }
  const others = layers.filter((l) => l.data?.alterationRecord?.partOf === layer.name);
  if (others.length > 0) return [layer, ...others];
  const parts: string[] | undefined = record?.parts;
  if (!parts) return [layer];
  return layers.filter((l) => l === layer || (parts.includes(l.name) && l.data?.alterationRecord?.originalLayerName === record.originalLayerName));
}


export function revertAlteration(targetLayer?: paper.Layer) {
  if (waitForCleanUp()) return;
  if (!Engine.paperScope || !Engine.paperScope.project) return;
  const scope = Engine.paperScope;
  const layer = targetLayer || Engine.getActiveLayer();
  if (!layer) return;

  const pieces = alteredPieces(layer);
  const originals = pieces
    .map((piece) => piece.data?.alterationRecord?.originalLayerName || Engine.withoutAltered(piece.name))
    .map((name) => scope.project.layers.find((l) => l.name === name))
    .filter((l): l is paper.Layer => !!l);
  if (originals.length === 0) {
    // A pattern saved before originals were kept: the alteration can't be taken back, so the
    // piece is left as it is, no longer altered, and can be altered again.
    for (const piece of pieces) {
      piece.data = Engine.withoutAlteration(piece.data);
    }
    showToast(t("Edit.alterationKept"));
    Engine.pushHistory();
    Engine.saveSettings();
    return;
  }
  for (const original of originals) Engine.setLayerVisible(original, true);
  Engine.settings.activeLayerName = originals[0].name;
  for (const piece of pieces) piece.remove();
  Engine.pushHistory();
  Engine.saveSettings();
}

export function reopenAlteration(targetLayer?: paper.Layer) {
  if (waitForCleanUp()) return;
  cancelAlteration();
  if (!Engine.paperScope || !Engine.paperScope.project) return;
  const scope = Engine.paperScope;

  let layer = targetLayer || Engine.getActiveLayer();
  if (!layer) return;
  // The other piece of two is changed with the first (a princess seam's centre front with its side front).
  const partOf = layer.data?.alterationRecord?.partOf;
  if (partOf) layer = scope.project.layers.find((l) => l.name === partOf) ?? layer;

  // A piece with steps changes its last.
  const steps = alterationSteps(layer);
  if (steps.length > 0) {
    changeStep(layer, steps.length - 1);
    return;
  }

  const record = layer.data?.alterationRecord;
  const origName = record?.originalLayerName || Engine.withoutAltered(layer.name);
  const origLayer = scope.project.layers.find((l) => l.name === origName && l !== layer);

  if (!origLayer) return;
  // Saved by an older version that can't be opened again: it can only be undone.
  const saved = savedAlteration(layer);
  if (isRegistered(record?.type) && saved?.settings == null) {
    showToast(t("Edit.alterationCantChange"));
    return;
  }

  Engine.pushHistory();

  // Taken out, to put back if it's cancelled.
  const pieces = alteredPieces(layer);
  alterState.reopenedPieces = [layer, ...pieces.filter((p) => p !== layer)].map((piece) => {
    const index = piece.index;
    piece.remove();
    return { layer: piece, index };
  });
  openWorkingCopy(origLayer, origName);
  Engine.settings.activeTool = "alter";

  alterState.mode = record?.type || "bust_adjustment";
  if (saved) alterationDef(saved.id).start(saved.settings);
  openedAs = setAs();
}

/** A piece with steps done again on it: a hidden piece of its own, or with none, the piece itself. */
function withSteps(original: paper.Layer, steps: SavedAlteration[]): paper.Layer {
  let base = original;
  for (const step of steps) {
    const next = replayStep(base.name, step);
    if (!next) continue;
    if (base !== original) base.remove();
    base = next;
  }
  return base;
}

/**
 * Repeats one of a piece's steps on another piece: starts the same alteration there, set the same
 * (repeat.ts), to place and apply.
 */
export function repeatStep(piece: paper.Layer, index: number, onto: paper.Layer) {
  if (waitForCleanUp()) return;
  cancelAlteration();
  const steps = alterationSteps(piece);
  const step = steps[index];
  const original = layerNamed(originalOf(piece));
  if (!step) return;
  if (!original) {
    showToast(t("Edit.alterationOriginalMissing"));
    return;
  }
  // The piece as it was before the step, looked at before the new one starts.
  const before = withSteps(original, steps.slice(0, index));
  const from = placeOf(before);
  if (before !== original) before.remove();
  onto.activate();
  Engine.settings.activeLayerName = onto.name;
  startAlteration(step.type);
  if (alterState.mode === step.type) setAsOn(step, from);
}

/**
 * Opens a working copy for a step of a piece that goes after the steps `before` and has `after`
 * done again on its result: the original with the steps before it done again. The step itself is
 * still to be started. False, with a message, when the original is gone.
 */
function openStep(piece: paper.Layer, id: AlterationId, before: SavedAlteration[], after: SavedAlteration[]): boolean {
  const original = Engine.paperScope!.project.layers.find((l) => l.name === originalOf(piece) && l !== piece);
  if (!original) {
    showToast(t("Edit.alterationOriginalMissing"));
    return false;
  }
  Engine.pushHistory();

  const base = withSteps(original, before);
  if (base !== original) base.data = { ...(base.data || {}), isStepBase: true };

  clearStepState();
  alterState.mode = id;
  alterState.stepPieceName = piece.name;
  alterState.stepsBefore = before;
  alterState.stepsAfter = after;
  alterState.stepOriginalName = original.name;
  openWorkingCopy(base, Engine.withoutAltered(piece.name));
  Engine.settings.activeTool = "alter";
  return true;
}

/**
 * Changes one step of a piece. The piece is put back as it was before that step (the original
 * with the steps before it done again), and the step is opened on it; the steps after it are done
 * again on the result when it's finished.
 */
export function changeStep(target: paper.Layer, index: number) {
  if (waitForCleanUp()) return;
  // Picked from the step list while another step is open: the list is the copy's, standing in for the piece.
  const pieceName = alterState.stepPieceName && target.name === alterState.alteredLayerName ? alterState.stepPieceName : target.name;
  cancelAlteration();
  const scope = Engine.paperScope;
  if (!scope?.project) return;
  const piece = scope.project.layers.find((l) => l.name === pieceName) ?? target;
  const steps = alterationSteps(piece);
  const step = steps[index];
  if (!step) return;
  // Saved by an older version that can't be opened again: it can only be deleted.
  const settings = settingsOf(step);
  if (settings == null) {
    showToast(t("Edit.alterationCantChange"));
    return;
  }
  if (!openStep(piece, step.type, steps.slice(0, index), steps.slice(index + 1))) return;
  alterationDef(step.type).start(settings);
  openedAs = setAs();
}

/**
 * Takes the last step off a piece; with only the one, it's undone. An earlier
 * step can't be taken off, so the steps after it are still as they were made.
 */
export function deleteAlterationStep(piece: paper.Layer, index: number) {
  if (waitForCleanUp()) return;
  cancelAlteration();
  if (index !== alterationSteps(piece).length - 1) return;
  if (alterationSteps(piece).length < 2) {
    revertAlteration(piece);
    return;
  }
  if (removeStep(piece, index)) {
    Engine.pushHistory();
    Engine.saveSettings();
  }
}

/** Whether Apply would change anything. */
export function isAlterationReady(): boolean {
  return openDefinition()?.isReady() ?? false;
}
