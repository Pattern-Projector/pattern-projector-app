import { t, tNode } from "@/lib/i18n";
import { el } from "@/lib/dom";
import { createModal } from "@/components/modal";
import { renderButton } from "@/components/button";
import { STORAGE_KEYS } from "@/lib/storage-keys";
import { state } from "@/state";
import { icon, type IconName } from "@/lib/icons";
import "@/components/install-prompt.css";

// Material Symbols Rounded (Apache-2.0), from @material-symbols/svg-400: the app's icons
// don't include these, and they're only needed here.
const SVG_PATHS = {
  share:
    "M220-80q-24 0-42-18t-18-42v-469q0-24 18-42t42-18h139q12.75 0 21.38 8.68 8.62 8.67 8.62 21.5 0 12.82-8.62 21.32-8.63 8.5-21.38 8.5H220v469h520v-469H599q-12.75 0-21.37-8.68-8.63-8.67-8.63-21.5 0-12.82 8.63-21.32 8.62-8.5 21.37-8.5h141q24 0 42 18t18 42v469q0 24-18 42t-42 18H220Zm237.5-275.63Q449-364.25 449-377v-427l-67 67q-9 9-21 9t-21.39-9q-8.61-9-8.61-21.5t9-21.5l118-119q5-5 10.13-7 5.14-2 11-2 5.87 0 10.87 2 5 2 10 7l119 119q9 9 9 21.16t-8.61 21Q610-729 597.53-729q-12.46 0-21.53-9l-67-66v427q0 12.75-8.68 21.37-8.67 8.63-21.5 8.63-12.82 0-21.32-8.63Z",
  moreHoriz:
    "M207.86-432Q188-432 174-446.14t-14-34Q160-500 174.14-514t34-14Q228-528 242-513.86t14 34Q256-460 241.86-446t-34 14Zm272 0Q460-432 446-446.14t-14-34Q432-500 446.14-514t34-14Q500-528 514-513.86t14 34Q528-460 513.86-446t-34 14Zm272 0Q732-432 718-446.14t-14-34Q704-500 718.14-514t34-14Q772-528 786-513.86t14 34Q800-460 785.86-446t-34 14Z",
  moreVert:
    "M479.86-160Q460-160 446-174.14t-14-34Q432-228 446.14-242t34-14Q500-256 514-241.86t14 34Q528-188 513.86-174t-34 14Zm0-272Q460-432 446-446.14t-14-34Q432-500 446.14-514t34-14Q500-528 514-513.86t14 34Q528-460 513.86-446t-34 14Zm0-272Q460-704 446-718.14t-14-34Q432-772 446.14-786t34-14Q500-800 514-785.86t14 34Q528-732 513.86-718t-34 14Z",
};

/** The browser's own button, drawn inline in the step so it's easy to spot on screen. */
function svgIcon(name: keyof typeof SVG_PATHS): HTMLElement {
  return el("span", {
    class: "install-step-icon",
    "aria-hidden": "true",
    innerHTML: `<svg viewBox="0 -960 960 960" width="20" height="20" fill="currentColor"><path d="${SVG_PATHS[name]}"/></svg>`,
  });
}

function appIcon(name: IconName): HTMLElement {
  return el("span", { class: "install-step-icon", "aria-hidden": "true" }, [
    icon(name),
  ]);
}

const ICONS = {
  share: () => svgIcon("share"),
  more: () => svgIcon("moreHoriz"),
  menu: () => svgIcon("moreVert"),
  down: () => appIcon("keyboard_arrow_down"),
  add: () => appIcon("add_box"),
  install: () => appIcon("install_desktop"),
  b: (text: string) => el("strong", {}, [text]),
};

type Platform =
  | "iosSafari26" // iOS / iPadOS 26+: Share moved into the ⋯ menu beside the address bar
  | "iphoneSafari" // earlier iPhone Safari: Share in the bottom toolbar
  | "ipadSafari" // earlier iPad Safari: Share at the top right
  | "iosOther" // Chrome, Firefox, Edge… on iOS
  | "macSafari"
  | "android"
  | "desktop";

function getPlatform(): Platform {
  const ua = navigator.userAgent;
  const isIPad = /iPad/.test(ua) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  const isIOS = isIPad || /iPhone|iPod/.test(ua);
  const isSafari = /^((?!chrome|android|crios|fxios|edgios|opios).)*safari/i.test(ua);
  if (isIOS) {
    if (!isSafari) return "iosOther";
    // Safari 26 still reports iOS 18 in the user agent, but its own version is current.
    const version = Number(/Version\/(\d+)/.exec(ua)?.[1] ?? 0);
    if (version >= 26) return "iosSafari26";
    return isIPad ? "ipadSafari" : "iphoneSafari";
  }
  if (/Android/.test(ua)) return "android";
  if (isSafari) return "macSafari";
  return "desktop";
}

const STEPS: Record<Platform, string[]> = {
  iosSafari26: ["Install.iosSafari26More", "Install.iosSafari26Share", "Install.iosAddToHome", "Install.iosAdd"],
  iphoneSafari: ["Install.iphoneShare", "Install.iosAddToHome", "Install.iosAdd"],
  ipadSafari: ["Install.ipadShare", "Install.iosAddToHome", "Install.iosAdd"],
  iosOther: ["Install.iosOtherShare", "Install.iosAddToHome", "Install.iosAdd"],
  macSafari: ["Install.macFile", "Install.macShare"],
  android: ["Install.androidMenu", "Install.androidInstall"],
  desktop: ["Install.desktopIcon", "Install.desktopMenu"],
};

/** Numbered steps, each with the button to look for drawn in it. */
function renderSteps(platform: Platform): HTMLElement {
  return el(
    "ol",
    { class: "install-steps" },
    STEPS[platform].map((key) => el("li", {}, tNode(key, ICONS))),
  );
}

export function showOpenInstructions(reason: "open" | "install" | "unsupported" = "open") {
  const platform = getPlatform();
  const isApple = platform !== "android" && platform !== "desktop";

  const title = reason === "open" ? t("Core.appInstalled") : t("Core.installInstructions");

  let body: string | HTMLElement;
  if (reason === "unsupported") {
    body = t("Core.installUnsupported");
  } else if (reason === "install") {
    body = renderSteps(platform);
  } else {
    body = isApple ? t("Core.openIOS") : t("Core.openDesktop");
  }

  const modalActions = [
    renderButton({
      variant: "primary",
      text: t("Common.gotIt"),
      onclick: () => close(),
    }),
  ];

  if (reason === "open") {
    modalActions.unshift(
      renderButton({
        variant: "ghost",
        text: t("Core.reinstall"),
        onclick: () => {
          localStorage.removeItem(STORAGE_KEYS.PWA_INSTALLED);
          close();
          state.notifyChrome();
          showOpenInstructions("install");
        },
      }),
    );
  }

  const { close } = createModal({
    title: title || "",
    body,
    actions: modalActions
  });
}
