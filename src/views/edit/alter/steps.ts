/**
 * A piece's steps: the alterations made to it one after another (a slash and spread, then a
 * lengthen, then a bicep adjustment…). Each is kept with its settings, so any of them can be
 * changed and the ones after it done again. An alteration that splits a piece into new pieces
 * (adding a seam) isn't a step: its pieces start afresh.
 */
import * as Engine from "@/views/edit/engine";
import { showToast } from "@/lib/dom";
import { t } from "@/lib/i18n";
import { alterState, clearHelpers } from "./state";
import type { AlterationId, SavedAlteration } from "./types";
import { alterationDef, isRegistered, savedRecord, settingsOf } from "./registry";

/**
 * Whether an alteration is a step (it changes a piece, rather than splitting it), as made with
 * `settings`. Without them, whether it can be: one that's a step for some settings is, until made.
 */
export function isStepAlteration(id: string | null | undefined, settings?: unknown): id is AlterationId {
  if (!isRegistered(id)) return false;
  const def = alterationDef(id);
  if (def.step === false) return false;
  return settings == null || !def.stepFor || def.stepFor(settings);
}

/** Whether a saved alteration is a step, as it was made. */
function isSavedStep(record: SavedAlteration | null | undefined): boolean {
  return !!record && isStepAlteration(record.type, isRegistered(record.type) ? settingsOf(record) : undefined);
}

/**
 * The steps that made a piece, first to last. A piece altered before steps were kept has the
 * one; a piece made by splitting another has none.
 */
export function alterationSteps(layer: paper.Layer | null | undefined): SavedAlteration[] {
  const data = layer?.data;
  const saved: SavedAlteration[] = Array.isArray(data?.alterationSteps) ? data.alterationSteps : data?.alterationRecord ? [data.alterationRecord] : [];
  return saved.filter(isSavedStep);
}

/** The name of the piece as it was before it was altered. */
export function originalOf(layer: paper.Layer | null | undefined): string | null {
  return Engine.alterationOriginalName(layer);
}

let replays = 0;

/**
 * Does a step again on the piece named `baseName`, into a new hidden piece, which it returns.
 * Nothing is left on screen, and the alteration being made, if any, is as it was. Null if the
 * step can't be done again (saved by a version that can't be opened).
 */
export function replayStep(baseName: string, step: SavedAlteration): paper.Layer | null {
  const scope = Engine.paperScope;
  const settings = isSavedStep(step) ? settingsOf(step) : null;
  const base = scope?.project.layers.find((l) => l.name === baseName);
  if (!scope?.project || !base || settings == null) return null;
  const taken = new Set(scope.project.layers.map((l) => l.name));
  let name = `step ${++replays}`;
  while (taken.has(name)) name = `step ${++replays}`;
  const active = scope.project.activeLayer;
  const result = new scope.Layer({ name });
  Engine.copyPieceLayers(base, result);
  for (const item of base.children) {
    if (!item.data?.isHelper && item.name !== "fabricBoundary" && !Engine.isSetAside(item)) result.addChild(item.clone({ insert: false, deep: true }));
  }

  const kept = { ...alterState };
  Object.assign(alterState, { mode: step.type, originalLayerName: baseName, alteredLayerName: name, hiddenPieceNames: [], stepPieceName: null, helperGroup: null });
  const def = alterationDef(step.type);
  def.start(settings);
  const done = def.finish();
  clearHelpers();
  def.reset();
  Object.assign(alterState, kept);

  active?.activate();
  if (!done) {
    result.remove();
    return null;
  }
  Engine.bringOriginalLines(base, result);
  result.visible = false;
  return result;
}

/** Forgets the piece whose steps were being changed. */
export function clearStepState() {
  alterState.stepPieceName = null;
  alterState.stepsBefore = [];
  alterState.stepsAfter = [];
  alterState.stepOriginalName = null;
}

/** A step as it's saved now (one saved by an older version brought up to date), from `original`. */
function asSaved(step: SavedAlteration, original: string | null): SavedAlteration {
  const settings = settingsOf(step);
  return settings == null ? { ...step, originalLayerName: original } : savedRecord(step.type, original, [], settings);
}

/**
 * Finishes a step: puts it among the piece's other steps, does the ones after it again on the
 * result, and makes that the piece (in place of the one it was made from, with its name). Returns
 * the finished piece.
 */
export function finishStep(working: paper.Layer, id: AlterationId, settings: unknown): paper.Layer {
  const layers = Engine.paperScope!.project.layers;
  const original = alterState.stepOriginalName ?? alterState.originalLayerName;
  const steps = [...alterState.stepsBefore.map((s) => asSaved(s, original)), savedRecord(id, original, [], settings)];
  Engine.bringOriginalLines(layers.find((l) => l.name === alterState.originalLayerName), working);
  let result = working;
  for (const later of alterState.stepsAfter) {
    const next = replayStep(result.name, later);
    if (!next) {
      // Say so: a dart whose point is off a smaller size, say.
      showToast(t("Edit.laterStepLeftOff"));
      continue;
    }
    result.remove();
    result = next;
    steps.push(asSaved(later, original));
  }

  const piece = alterState.stepPieceName ? layers.find((l) => l.name === alterState.stepPieceName) : null;
  layers.find((l) => l.name === alterState.originalLayerName && l.data?.isStepBase)?.remove();
  // A first step keeps what the piece it was made from kept.
  const source = piece ?? layers.find((l) => l.name === original && !l.data?.isStepBase);
  standIn(result, piece ?? null, source, steps, original ?? null);
  return result;
}

/**
 * Makes `result` the altered piece, with its steps: in `piece`'s place and with its name, if
 * there's one. What `source` keeps besides its lines (how it's cut, and so on) and the grainline
 * chosen for it stay as they were, since the steps were done again from the piece as it was.
 */
function standIn(result: paper.Layer, piece: paper.Layer | null, source: paper.Layer | null | undefined, steps: SavedAlteration[], original: string | null) {
  const kept = Engine.withoutAlteration(source?.data);
  const pickedGrain = piece ? confirmedGrainline(piece) : null;
  if (piece) {
    result.insertAbove(piece);
    const name = piece.name;
    piece.remove();
    result.name = name;
  }
  result.visible = true;
  result.activate();
  result.data = {
    ...kept,
    ...(result.data || {}),
    isAlteredLayer: true,
    alterationRecord: steps[steps.length - 1],
    alterationSteps: steps,
    alterationOriginal: original,
  };
  if (pickedGrain) Engine.setGrainlineAt(result, pickedGrain.a, pickedGrain.b);
}

/** A grainline the person has chosen for the piece (not one found in the pattern), as its two ends. */
export function confirmedGrainline(piece: paper.Layer): { a: paper.Point; b: paper.Point } | null {
  const chosen = piece.getItems({ match: (i: paper.Item) => !!i.data?.isGrainline && !!i.data?.grainlineConfirmed }).length > 0;
  const grain = chosen ? Engine.getGrainline(piece) : null;
  return grain ? { a: grain.a, b: grain.b } : null;
}

/** Takes one step off a piece with more than one: the others done again, from the original. */
export function removeStep(layer: paper.Layer, index: number): paper.Layer | null {
  const scope = Engine.paperScope;
  const steps = alterationSteps(layer);
  const original = scope?.project.layers.find((l) => l.name === originalOf(layer) && l !== layer);
  if (!scope || !original || steps.length < 2 || !steps[index]) return null;

  let result = original;
  const kept: SavedAlteration[] = [];
  for (const step of steps.filter((_, i) => i !== index)) {
    const next = replayStep(result.name, step);
    if (!next) continue;
    if (result !== original) result.remove();
    result = next;
    kept.push(asSaved(step, original.name));
  }
  if (result === original) return null;

  const wasActive = Engine.settings.activeLayerName === layer.name;
  standIn(result, layer, layer, kept, original.name);
  if (wasActive) Engine.settings.activeLayerName = result.name;
  return result;
}
