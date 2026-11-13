import { el } from "@/lib/dom";
import { t } from "@/lib/i18n";
import { createModal } from "@/components/modal";
import { STORAGE_KEYS } from "@/lib/storage-keys";
import { canExtend, isExtended, startExtend } from "@/lib/extend/controller";

/**
 * Before calibrating, suggests extended mode where it works: the pattern goes on the projector in
 * a second window and the controls stay on this screen. Resolves once they've chosen, or closed it.
 */
export function askToExtend(): Promise<void> {
  if (!canExtend() || isExtended()) return Promise.resolve();
  try {
    if (localStorage.getItem(STORAGE_KEYS.EXTEND_PROMPT_OFF) === "true") return Promise.resolve();
  } catch {}

  return new Promise((resolve) => {
    const { close } = createModal({
      title: t("Extend.promptTitle"),
      body: t("Extend.promptBody"),
      className: "extend-prompt",
      onClose: () => resolve(),
      actions: [
        el("button", {
          class: "btn-ghost extend-prompt-never",
          onclick: () => {
            try {
              localStorage.setItem(STORAGE_KEYS.EXTEND_PROMPT_OFF, "true");
            } catch {}
            close();
          },
        }, [t("Extend.promptNever")]),
        el("button", { class: "btn-ghost extend-prompt-skip", onclick: () => close() }, [t("Extend.promptNotNow")]),
        el("button", {
          class: "btn-primary extend-prompt-start",
          onclick: () => {
            // Opened from the click itself, or the browser blocks the window.
            void startExtend();
            close();
          },
        }, [t("Extend.promptStart")]),
      ],
    });
  });
}
