import { t } from "@/lib/i18n";
import { el } from "@/lib/dom";
import { createModal } from "@/components/modal";
import { STORAGE_KEYS } from "@/lib/storage-keys";
import { state } from "@/state";

export function showOpenInstructions(reason: "open" | "install" | "unsupported" = "open") {
  const isIOS = /iPad|iPhone|iPod/.test(navigator.userAgent);
  const isAndroid = /Android/.test(navigator.userAgent);
  const isSafari = /^((?!chrome|android).)*safari/i.test(navigator.userAgent);

  const title = reason === "open" ? t("Core.appInstalled") : t("Core.installInstructions");
  
  let message = "";
  if (reason === "unsupported") {
    message = t("Core.installUnsupported");
  } else if (reason === "install") {
    if (isIOS) {
      message = t("Core.installIOS");
    } else if (isSafari) {
      message = t("Core.installSafariMac");
    } else if (isAndroid) {
      message = t("Core.installAndroid");
    } else {
      message = t("Core.installDesktop");
    }
  } else {
    message = isIOS || isSafari ? t("Core.openIOS") : t("Core.openDesktop");
  }

  const modalActions = [
    el(
      "button",
      {
        class: "btn-primary",
        onclick: () => close(),
      },
      [t("Core.gotIt")]
    ),
  ];

  if (reason === "open") {
    modalActions.unshift(
      el(
        "button",
        {
          class: "btn-ghost",
          onclick: () => {
            localStorage.removeItem(STORAGE_KEYS.PWA_INSTALLED);
            close();
            state.triggerNotify();
            showOpenInstructions("install");
          },
        },
        ["Reinstall"]
      )
    );
  }

  const { close } = createModal({
    title: title || "",
    body: message || "",
    actions: modalActions
  });
}
