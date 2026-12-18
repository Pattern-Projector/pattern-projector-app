/** Whether the piece being altered has several sizes: an alteration that draws a dart does it on the largest one's cutting line only. */
import { blendablePieceOf } from "@/views/edit/engine/size-outlines";
import { alterState } from "./state";
import { layerNamed } from "./dart-geometry";

/** Once it's been asked: finding the sizes takes a moment. */
let severalSizes: boolean | null = null;

/** Blending the sizes goes before a dart, which is done again on the blended line (startAlteration). */
export function onLargestSize(): boolean {
  if (severalSizes !== null) return severalSizes;
  const original = layerNamed(alterState.originalLayerName);
  if (!original) return false;
  // The piece as it was is hidden under its copy, and a hidden piece's lines aren't looked at.
  const { visible } = original;
  original.visible = true;
  severalSizes = blendablePieceOf(original) !== null;
  original.visible = visible;
  return severalSizes;
}

/** Asked again for the next alteration. */
export function forgetSizes() {
  severalSizes = null;
}
