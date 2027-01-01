/** Clean up, offered by an alteration the piece's lines are in the way of. The alteration is started again after. */
import * as AlterEngine from "@/views/edit/alter-engine";
import * as Engine from "@/views/edit/engine";
import type { EditActions } from "@/views/edit/toolbar";

/** What to do with the button for it, or null when cleaning up wouldn't help the piece being altered. */
export function cleanUpFirst(actions: EditActions): (() => void) | null {
  const { mode, originalLayerName: piece } = AlterEngine.alterState;
  const { cleanUp } = actions;
  if (!cleanUp || !piece || mode === "none" || !AlterEngine.canCleanUpFirst()) return null;
  const preset = mode === "dart" ? AlterEngine.dartKind() : undefined;
  const goBack = () => {
    const layer = Engine.paperScope?.project.layers.find((l) => l.name === piece);
    if (!layer) return;
    layer.activate();
    Engine.settings.activeLayerName = piece;
    AlterEngine.startAlteration(mode, preset);
  };
  return () => cleanUp({ piece, goBack });
}
