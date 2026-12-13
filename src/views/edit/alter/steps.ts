import * as Engine from "@/views/edit/engine";
import { alterState, clearHelpers } from "./state";
import { performSlash } from "./slash-spread";
import { AlterState, SlashStep } from "./types";

/**
 * The slash and spread steps that made a piece, first to last. A piece altered before steps
 * were kept has the one.
 */
export function alterationSteps(layer: paper.Layer | null | undefined): SlashStep[] {
  const data = layer?.data;
  if (Array.isArray(data?.alterationSteps)) return data.alterationSteps as SlashStep[];
  return data?.alterationRecord?.type === "slash_spread" ? [data.alterationRecord as SlashStep] : [];
}

/** The name of the piece as it was before it was altered. */
export function originalOf(layer: paper.Layer | null | undefined): string | null {
  return Engine.alterationOriginalName(layer);
}

/** Which name a step goes by: what it was started as, and for a lengthen, which way it went. */
export function stepKind(step: SlashStep): "lengthen" | "shorten" | "slashSpread" {
  if (!step.lengthen) return "slashSpread";
  return step.spreadDirection === "remove" ? "shorten" : "lengthen";
}

/** What of the alteration state a replay borrows, and puts back. */
const BORROWED = [
  "mode", "originalLayerName", "alteredLayerName", "spreadAmount", "spreadUnit", "spreadDirection", "spreadType",
  "slashMethod", "slashStart", "slashEnd", "grainAngle", "alongGrain", "splitSideA", "splitSideB", "movedNodes", "currentSpreadAngle",
  "currentSpreadTranslation", "currentSpreadPivot",
] as const satisfies readonly (keyof AlterState)[];

let replays = 0;

/**
 * Does a step again on the piece named `baseName`, into a new hidden piece, which it returns.
 * Nothing is left on screen and the alteration being made, if any, is as it was.
 */
export function replaySlashStep(baseName: string, step: SlashStep): paper.Layer | null {
  const scope = Engine.paperScope;
  if (!scope?.project || !step.slashStart || !step.slashEnd) return null;
  const taken = new Set(scope.project.layers.map((l) => l.name));
  let name = `step ${++replays}`;
  while (taken.has(name)) name = `step ${++replays}`;
  const result = new scope.Layer({ name });
  const active = scope.project.activeLayer;
  const kept = Object.fromEntries(BORROWED.map((key) => [key, alterState[key]])) as Pick<AlterState, (typeof BORROWED)[number]>;

  Object.assign(alterState, {
    mode: "slash_spread",
    originalLayerName: baseName,
    alteredLayerName: name,
    spreadAmount: step.spreadAmount,
    spreadUnit: step.spreadUnit,
    spreadDirection: step.spreadDirection,
    spreadType: step.spreadType,
    slashMethod: step.slashMethod,
    // As it was done: along the grainline it was done along, even if the grainline has moved since.
    grainAngle: step.grainAngle ?? null,
    alongGrain: step.grainAngle != null,
  });
  performSlash(new scope.Point(step.slashStart.x, step.slashStart.y), new scope.Point(step.slashEnd.x, step.slashEnd.y));
  clearHelpers();
  Object.assign(alterState, kept);

  result.visible = false;
  active?.activate();
  return result;
}

/** Forgets the piece whose steps were being changed. */
export function clearStepState() {
  alterState.stepPieceName = null;
  alterState.stepsBefore = [];
  alterState.stepsAfter = [];
  alterState.stepOriginalName = null;
}

/**
 * Finishes a step: puts it among the piece's other steps, does the ones after it again on the
 * result, and makes that the piece (in place of the one it was made from, with its name). Returns
 * the finished piece.
 */
export function finishSlashStep(working: paper.Layer, step: SlashStep): paper.Layer {
  const layers = Engine.paperScope!.project.layers;
  const original = alterState.stepOriginalName ?? alterState.originalLayerName;
  const steps = [...alterState.stepsBefore, { ...step, originalLayerName: original }];
  let result = working;
  for (const later of alterState.stepsAfter) {
    const next = replaySlashStep(result.name, later);
    if (!next) continue;
    result.remove();
    result = next;
    steps.push({ ...later, originalLayerName: original });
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
function standIn(result: paper.Layer, piece: paper.Layer | null, source: paper.Layer | null | undefined, steps: SlashStep[], original: string | null) {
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
export function removeSlashStep(layer: paper.Layer, index: number): paper.Layer | null {
  const scope = Engine.paperScope;
  const steps = alterationSteps(layer);
  const original = scope?.project.layers.find((l) => l.name === originalOf(layer) && l !== layer);
  if (!scope || !original || steps.length < 2 || !steps[index]) return null;

  let result = original;
  const kept: SlashStep[] = [];
  for (const step of steps.filter((_, i) => i !== index)) {
    const next = replaySlashStep(result.name, step);
    if (!next) continue;
    if (result !== original) result.remove();
    result = next;
    kept.push(step);
  }
  if (result === original) return null;

  const wasActive = Engine.settings.activeLayerName === layer.name;
  standIn(result, layer, layer, kept, original.name);
  if (wasActive) Engine.settings.activeLayerName = result.name;
  return result;
}
