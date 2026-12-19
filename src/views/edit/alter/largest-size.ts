/** Whether the piece being altered shows several sizes: an alteration that draws a dart does it on the largest shown one's cutting line only. */
import * as Engine from "@/views/edit/engine";
import { blendablePieceOf } from "@/views/edit/engine/size-outlines";
import { alterState } from "./state";
import { layerNamed } from "./dart-geometry";

/** The piece's sizes, once they've been found: finding them takes a moment. */
let sizes: string[] | null = null;

function findSizes(): string[] {
  const original = layerNamed(alterState.originalLayerName);
  if (!original) return [];
  // The piece as it was is hidden under its copy, and a hidden piece's lines aren't looked at.
  const { visible } = original;
  original.visible = true;
  sizes = blendablePieceOf(original)?.sizes.map((s) => s.id) ?? [];
  original.visible = visible;
  return sizes;
}

/** Blending the sizes goes before a dart, which is done again on the blended line (startAlteration). */
export function onLargestSize(): boolean {
  const hidden = new Set((Engine.settings.patternLayers ?? []).filter((l) => !l.visible).map((l) => l.id));
  return (sizes ?? findSizes()).filter((id) => !hidden.has(id)).length > 1;
}

/** Asked again for the next alteration. */
export function forgetSizes() {
  sizes = null;
}
