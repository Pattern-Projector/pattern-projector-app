import { el } from "@/lib/dom";
import { renderButton } from "@/components/button";
import "./index.css";
import { t } from "@/lib/i18n";

/**
 * Says why a tool can't do something while the pattern is mirrored, with a one-tap way out.
 * Used instead of greying the tool out, so it's never a mystery, and instead of turning the
 * mirror off by itself, so the projection never changes unless you choose to.
 */
export function renderMirrorNote(message: string, onTurnOffMirror: () => void): HTMLElement {
  return el("div", { class: "mirror-note", role: "note" }, [
    el("span", { class: "mirror-note-text" }, [message]),
    renderButton({
      variant: "primary",
      className: "mirror-note-btn",
      text: t("Project.turnOffMirror"),
      onclick: () => onTurnOffMirror(),
    }),
  ]);
}
