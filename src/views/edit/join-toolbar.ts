/**
 * The top toolbar while picking things on the canvas: Cancel, what to do, and a button that uses
 * what's picked. For pieces to join (in the split and from a piece's menu alike), a piece's
 * name, and the lines of each size.
 */
import { el } from "@/lib/dom";
import { renderButton } from "@/components/button";
import { t, tCount } from "@/lib/i18n";
import type { IconName } from "@/lib/icons";
import { withShortcut } from "@/lib/shortcuts";

export function renderPickingToolbar(opts: {
  /** What the buttons' classes start with. */
  name: string;
  hint: string;
  /** What's shown after the hint, such as what's picked so far. */
  extra?: HTMLElement[];
  /** The button that uses what's picked. Left out when the first tap does. */
  apply?: { icon: IconName; text: string; disabled: boolean; onclick: () => void };
  onCancel: () => void;
}): HTMLElement {
  return el("div", { class: "edit-find-pieces-wizard" }, [
    renderButton({
      variant: "ghost",
      className: `${opts.name}-cancel`,
      icon: "close",
      text: t("Common.cancel"),
      title: withShortcut(t("Common.cancel"), "cancel"),
      onclick: opts.onCancel,
    }),
    el("p", { class: "edit-drawer-note" }, [opts.hint]),
    ...(opts.extra ?? []),
    el("span", { class: "edit-find-pieces-spacer" }),
    ...(opts.apply ? [renderButton({ variant: "done", className: `${opts.name}-apply`, ...opts.apply })] : []),
  ]);
}

export function renderJoinToolbar(picked: number, onCancel: () => void, onJoin: () => void): HTMLElement {
  return renderPickingToolbar({
    name: "edit-join-pieces",
    hint: t("Edit.joinPiecesHint"),
    apply: { icon: "unite", text: tCount("Edit.joinNPieces", picked), disabled: picked < 2, onclick: onJoin },
    onCancel,
  });
}
