/**
 * The top toolbar while picking pieces to join, in the split and from a piece's menu alike:
 * Cancel, what to do, and Join with how many are picked.
 */
import { el } from "@/lib/dom";
import { renderButton } from "@/components/button";
import { t, tCount } from "@/lib/i18n";
import { withShortcut } from "@/lib/shortcuts";

export function renderJoinToolbar(picked: number, onCancel: () => void, onJoin: () => void): HTMLElement {
  return el("div", { class: "edit-find-pieces-wizard" }, [
    renderButton({
      variant: "ghost",
      className: "edit-join-pieces-cancel",
      icon: "close",
      text: t("Common.cancel"),
      title: withShortcut(t("Common.cancel"), "cancel"),
      onclick: onCancel,
    }),
    el("p", { class: "edit-drawer-note" }, [t("Edit.joinPiecesHint")]),
    el("span", { class: "edit-find-pieces-spacer" }),
    renderButton({
      variant: "done",
      className: "edit-join-pieces-apply",
      icon: "unite",
      text: tCount("Edit.joinNPieces", picked),
      disabled: picked < 2,
      onclick: onJoin,
    }),
  ]);
}
