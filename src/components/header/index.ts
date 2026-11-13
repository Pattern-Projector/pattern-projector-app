import { state } from "@/state";
import { deferredInstallPrompt } from "@/main";
import { handleFileSelection } from "@/lib/file-utils";
import { el, isStandalonePWA } from "@/lib/dom";
import { invalidateLoadViewCache, sweepCards } from "@/views/load";
import { isMessy } from "@/lib/card-drift";
import { toggleSidebar } from "@/components/sidebar";
import { showOpenInstructions } from "@/components/install-prompt";
import { STORAGE_KEYS } from "@/lib/storage-keys";
import { makeFloatingDraggable, forgetFloatingPosition } from "@/components/toolbar/floating-drag";
import { settings as projectSettings } from "@/views/project/engine";
import { LOGO_SVG } from "@/components/icons";
import "@/components/header/index.css";
import { t } from "@/lib/i18n";
import { icon } from "@/lib/icons";

/** Whether the rail is turned sideways. The load view keeps it upright: it's laid out around it. */
function isRailHorizontal(): boolean {
  if (state.view === "load") return false;
  try {
    return localStorage.getItem(STORAGE_KEYS.RAIL_ORIENTATION) === "horizontal";
  } catch {
    return false;
  }
}

/**
 * How far down a sideways rail reaches, as --rail-top-offset on the page, so toolbars at the top
 * start just below it. Nothing while it's upright.
 */
const railHeightObserver = typeof ResizeObserver === "undefined" ? null : new ResizeObserver((entries) => {
  const height = entries[0]?.borderBoxSize?.[0]?.blockSize ?? entries[0]?.contentRect.height ?? 0;
  if (height > 0) document.documentElement.style.setProperty("--rail-top-offset", `${Math.round(height) + 8}px`);
});

function trackRailHeight(rail: HTMLElement, horizontal: boolean) {
  railHeightObserver?.disconnect();
  if (horizontal) railHeightObserver?.observe(rail);
  else document.documentElement.style.removeProperty("--rail-top-offset");
}

/** Turns the rail sideways or back upright, in its usual place for that way round. */
function toggleRailOrientation() {
  try {
    localStorage.setItem(STORAGE_KEYS.RAIL_ORIENTATION, isRailHorizontal() ? "vertical" : "horizontal");
  } catch {
    // Storage can be off; the rail still turns until the next view.
  }
  forgetFloatingPosition("app-rail");
  document.querySelector(".app-rail")?.replaceWith(renderHeader());
}

export function renderHeader() {
  const fileInput = el("input", {
    type: "file",
    id: "header-file-input",
    hidden: true,
    accept: ".pdf,.jpg,.jpeg,.png,.svg",
    onchange: async (e: Event) => {
      const file = (e.target as HTMLInputElement).files?.[0];
      if (file) {
        state.isLoading = true;
        state.currentFileName = "";
        state.thumbnail = "";
        state.fileData = null as any;
        state.triggerNotify();
        await handleFileSelection(file, () => {
          invalidateLoadViewCache();
          // Reset loading only when data is ready to prevent UI flickering
          if (state.currentFileName) {
            state.isLoading = false;
          }
          state.triggerNotify();
        });
      } else {
        state.isLoading = false;
        state.triggerNotify();
      }
      (e.target as HTMLInputElement).value = "";
    },
    oncancel: () => {
      state.isLoading = false;
      state.triggerNotify();
    },
  });

  const isIOS = /iPad|iPhone|iPod/.test(navigator.userAgent);
  const isAndroid = /Android/.test(navigator.userAgent);
  const isMobile = isIOS || isAndroid;

  const isStandalone = isStandalonePWA();
    
  const isPwaInstalled = localStorage.getItem(STORAGE_KEYS.PWA_INSTALLED) === "true";
  const isChromeAndroid =
    /Chrome/.test(navigator.userAgent) && isAndroid;

  const actions: HTMLElement[] = [];

  if (state.headerActions) {
    actions.push(...state.headerActions);
  }

  const isChromium = /Chrome|Edg/.test(navigator.userAgent);

  // The broom comes out once the library's cards have drifted enough to want tidying.
  if (state.view === "load" && isMessy()) {
    actions.push(
      el(
        "button",
        {
          type: "button",
          class: "rail-btn-labeled btn-tidy",
          title: t("Core.tidyUpHint"),
          "aria-label": t("Core.tidyUpHint"),
          onclick: sweepCards,
        },
        [icon("broom"), el("span", { class: "rail-btn-label" }, [t("Core.tidyUp")])],
      ),
    );
  }

  if (
    state.view === "load" &&
    !isStandalone
  ) {
    const isInstallable = !!deferredInstallPrompt;
    const looksInstalled = isPwaInstalled && !isInstallable && !state.forceShowInstallButton;
    
    // Safari 17+ on the Mac installs web apps too (File > Add to Dock).
    const safariVersion = /^((?!chrome|android).)*safari/i.test(navigator.userAgent)
      ? Number(/Version\/(\d+)/.exec(navigator.userAgent)?.[1] ?? 0)
      : 0;
    const isUnsupportedDesktop = !isMobile && !isChromium && safariVersion < 17;

    const installBtn = el(
      "button",
      {
        id: "btn-install",
        class: "rail-btn-labeled",
        onclick: async () => {
          if (looksInstalled) {
            if (isChromeAndroid) {
              // On Android Chrome, navigating to scope triggers the intent if installed.
              // We set a flag to detect if it fails and just reloads the page.
              sessionStorage.setItem("pwa_open_attempt", "true");
              window.location.href = "/";
            } else {
              showOpenInstructions("open");
            }
          } else {
            if (isUnsupportedDesktop) {
              showOpenInstructions("unsupported");
              return;
            }
            
            if (isInstallable) {
              deferredInstallPrompt.prompt();
              const { outcome } = await deferredInstallPrompt.userChoice;
              if (outcome === "accepted") {
                state.triggerNotify();
              }
            } else {
              // Show instructions on how to manually install the app
              showOpenInstructions("install");
            }
          }
        },
      },
      [
        icon(looksInstalled ? "launch" : "install_desktop"),
        el("span", { class: "rail-btn-label" }, [
          looksInstalled ? t("Core.open") : t("Core.install"),
        ]),
      ],
    );
    actions.push(installBtn);
  }

  const logoSpan = el("span", { class: "logo" });
  logoSpan.innerHTML = `<span class="logo-icon">${LOGO_SVG}</span>`;

  const headerLeftContent: HTMLElement[] = [
    el(
      "button",
      {
        class: "btn-ghost icon-only",
        onclick: () => toggleSidebar(),
      },
      [logoSpan],
    ),
  ];

  const toolbarContainer = el(
    "div",
    { class: "rail-tools" },
    state.headerToolbar ? [state.headerToolbar] : [],
  );

  const isCalibrating = state.view === "project" && projectSettings.isCalibrating;
  const railContent = el("div", { class: "rail-content" }, [
    el("div", { class: "rail-top" }, headerLeftContent),
    el("div", { class: "rail-actions" }, actions),
    toolbarContainer,
  ]);
  const horizontal = isRailHorizontal();
  const header = el("header", {
    class: `app-rail ${isCalibrating ? "is-calibrating" : ""} ${horizontal ? "rail-horizontal" : ""}`,
    "data-view": state.view,
  }, [
    railContent,
    // Outside the actions, so an empty actions box hides and adds no space under the logo.
    fileInput,
  ]);
  trackRailHeight(header, horizontal);
  makeFloatingDraggable(header, {
    id: "app-rail",
    orientation: horizontal ? "horizontal" : "vertical",
    handleContainer: railContent,
    onHandleDoubleTap: state.view === "load" ? undefined : toggleRailOrientation,
  });

  return header;
}
