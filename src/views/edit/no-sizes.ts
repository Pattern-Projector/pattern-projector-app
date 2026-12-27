/**
 * What's said when no sizes were found: why, in one line, with a button to copy details to send when
 * asking for help (engine/size-report.ts). Nothing's sent from here: the person pastes them.
 */
import { renderButton } from "@/components/button";
import { el, showToast } from "@/lib/dom";
import { t } from "@/lib/i18n";
import * as Engine from "./engine";

const SAID: Record<Engine.NoSizesReason, string> = {
  looking: "Edit.noSizesLooking",
  failed: "Edit.noSizesFailed",
  picture: "Edit.noSizesPicture",
  filled: "Edit.noSizesFilled",
  picked: "Edit.sizesPickedNone",
  alike: "Edit.noSizesAlike",
  outlines: "Edit.noSizesOutlines",
  empty: "Edit.noSizes",
};

function saidWhy(): string {
  const { reason, styles } = Engine.whyNoSizes();
  return t(SAID[reason]).replace("{n}", String(styles.length));
}

/** Copies the details. They can take a moment, and a browser only lets a press copy: it's given the promise of them. */
async function copyDetails(): Promise<void> {
  const details = Engine.sizeDetails();
  try {
    if (typeof ClipboardItem === "undefined") await navigator.clipboard.writeText(await details);
    else await navigator.clipboard.write([new ClipboardItem({ "text/plain": details.then((text) => new Blob([text], { type: "text/plain" })) })]);
    showToast(t("Edit.sizeDetailsCopied"), 8000);
  } catch (e) {
    console.error("Copying the size details failed:", e);
    showToast(t("Edit.sizeDetailsNotCopied"), 5000);
  }
}

/** The Layers tab of a pattern with no sizes and no layers: why, and what can be done. */
export function noSizesNote(cleanUp?: () => void): HTMLElement {
  const { reason } = Engine.whyNoSizes();
  return el("div", { class: "edit-drawer-layers edit-no-sizes" }, [
    el("p", { class: "edit-drawer-hint" }, [saidWhy()]),
    ...(reason === "looking" ? [] : [el("div", { class: "edit-no-sizes-actions" }, [
      ...(reason === "filled" && cleanUp ? [renderButton({ variant: "primary", text: t("Edit.cleanUp"), title: t("Edit.cleanUpTitle"), className: "edit-no-sizes-clean-up", onclick: () => cleanUp() })] : []),
      renderButton({ text: t("Edit.copySizeDetails"), title: t("Edit.copySizeDetailsTitle"), className: "edit-copy-size-details", onclick: () => void copyDetails() }),
    ])]),
  ]);
}

/** Says why the lines picked as sizes didn't make any. */
export function sayNoSizes(): void {
  showToast(saidWhy(), { durationMs: 12000, action: { label: t("Edit.copySizeDetails"), onClick: () => void copyDetails() } });
}
