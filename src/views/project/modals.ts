import { state } from "@/state";
import { el, isFullscreen, canUseFullscreen, exitFullscreen } from "@/lib/dom";
import { createModal } from "@/components/modal";
import { STORAGE_KEYS } from "@/lib/storage-keys";
import { t } from "@/lib/i18n";
import * as Engine from "@/views/project/engine";

export const showAutoFullScreenModal = () => {
  if (!canUseFullscreen()) return;
  if (localStorage.getItem(STORAGE_KEYS.HAS_SEEN_AUTO_FULLSCREEN_MODAL)) return;
  localStorage.setItem(STORAGE_KEYS.HAS_SEEN_AUTO_FULLSCREEN_MODAL, "true");

  const { close } = createModal({
    title: t("Header.autoFullScreen"),
    body: t("Core.autoFullScreenModalMessage"),
    actions: [
      el("button", { class: "btn-ghost", onclick: () => {
        state.autoFullScreen = false;
        Engine.saveSettings();
        state.notifyChrome();
        if (isFullscreen()) {
          exitFullscreen();
        }
        close();
      } }, [t("Core.autoFullScreenModalTurnOff")]),
      el("button", { class: "btn-primary", onclick: () => close() }, [t("Core.autoFullScreenModalKeepOn")])
    ]
  });
};
