/**
 * The top toolbar while picking pieces to join, in the split and from a piece's menu alike:
 * Cancel, what to do, and Join with how many are picked.
 */
import { el } from "@/lib/dom";
import { t, tCount } from "@/lib/i18n";
import { icon } from "@/lib/icons";
import { withShortcut } from "@/lib/shortcuts";

export function renderJoinToolbar(picked: number, onCancel: () => void, onJoin: () => void): HTMLElement {
  return el("div", { class: "edit-find-pieces-wizard" }, [
    el("button", {
      type: "button",
      class: "btn-ghost edit-join-pieces-cancel",
      title: withShortcut(t("Common.cancel"), "cancel"),
      onclick: onCancel,
    }, [icon("close"), t("Common.cancel")]),
    el("p", { class: "edit-drawer-note" }, [t("Edit.joinPiecesHint")]),
    el("span", { class: "edit-find-pieces-spacer" }),
    el("button", {
      type: "button",
      class: "btn-primary btn-done edit-join-pieces-apply",
      disabled: picked < 2,
      onclick: onJoin,
    }, [icon("unite"), tCount("Edit.joinNPieces", picked)]),
  ]);
}
