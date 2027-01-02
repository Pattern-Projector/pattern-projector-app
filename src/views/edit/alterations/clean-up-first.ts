/** Clean up, offered by an alteration the piece's lines are in the way of. The alteration is started again after. */
import { el } from "@/lib/dom";
import { t } from "@/lib/i18n";
import * as AlterEngine from "@/views/edit/alter-engine";
import * as Engine from "@/views/edit/engine";
import type { EditActions } from "@/views/edit/toolbar";
import { textButton } from "@/views/edit/toolbar-buttons";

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

/** The Clean up button, for an alteration that couldn't find the cutting line. None when it wouldn't help. */
export function cleanUpFirstButton(actions: EditActions): HTMLElement[] {
  const cleanUp = cleanUpFirst(actions);
  if (!cleanUp) return [];
  return [textButton({ icon: "cleaning_services", text: t("Edit.cleanUp"), title: t("Edit.cleanUpTitle"), className: "edit-clean-up-first", primary: true, onclick: cleanUp })];
}

/** The same button, then why (after it, so the button's in reach on a phone), for an alteration that may be going by the wrong line. Its own settings still work, as the line may be right. */
export function wrongLineOffer(actions: EditActions): HTMLElement[] {
  const button = AlterEngine.mayHaveWrongLine() ? cleanUpFirstButton(actions) : [];
  return button.length > 0 ? [...button, el("span", { class: "edit-wrong-line", role: "status" }, [t("Edit.wrongCuttingLine")])] : [];
}
