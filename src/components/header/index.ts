import { state } from "@/state";
import { installState } from "@/lib/install-state";
import { el, isStandalonePWA } from "@/lib/dom";
import { invalidateLoadViewCache } from "@/views/load";
import { toggleSidebar } from "@/components/sidebar";
import { handleFileSelection } from "@/lib/file-utils";
import { afterPaint, startOpening, stopOpening } from "@/lib/opening";
import { showOpenInstructions } from "@/components/install-prompt";
import { STORAGE_KEYS } from "@/lib/storage-keys";
import { makeFloatingDraggable, forgetFloatingPosition } from "@/components/toolbar/floating-drag";
import { settings as projectSettings } from "@/views/project/engine";
import { LOGO_SVG } from "@/components/icons";
import { openPatternMode, type PatternMode } from "@/lib/navigation";
import "@/components/header/index.css";
import { t } from "@/lib/i18n";
import { icon, patternEditIcon } from "@/lib/icons";
import { renderButton, renderLinkButton } from "@/components/button";

/** Whether the rail is turned sideways. The load view keeps it upright: it's laid out around it. */
export function isRailHorizontal(): boolean {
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

/** The hidden file input the library's "Open a pattern" falls back to. */
function renderFileInput(): HTMLElement {
  return el("input", {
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
        startOpening(file.name);
        await afterPaint();
        const prevView = state.view;
        try {
          await handleFileSelection(file, () => {
            invalidateLoadViewCache();
            // Reset loading only when data is ready to prevent UI flickering
            if (state.currentFileName) {
              state.isLoading = false;
            }
            if (state.view === prevView) state.triggerNotify();
          });
        } finally {
          // Opened, the view changed and the loader went with it. Still here: it didn't open.
          if (state.view === prevView) stopOpening();
        }
      } else {
        state.isLoading = false;
        stopOpening();
        state.triggerNotify();
      }
      (e.target as HTMLInputElement).value = "";
    },
    oncancel: () => {
      state.isLoading = false;
      stopOpening();
      state.triggerNotify();
    },
  });
}

/**
 * The library's button beside the menu: Install or Open (the web app, outside the installed
 * app).
 */
/** The playlist of how-to videos on YouTube. */
const TUTORIALS_URL = "https://www.youtube.com/playlist?list=PLz35rzAwtPHC0IvLaBdWZWaYQxcr4sMlr";

export function renderLibraryActions(): HTMLElement[] {
  const isIOS = /iPad|iPhone|iPod/.test(navigator.userAgent);
  const isAndroid = /Android/.test(navigator.userAgent);
  const isMobile = isIOS || isAndroid;

  const isStandalone = isStandalonePWA();
    
  const isPwaInstalled = localStorage.getItem(STORAGE_KEYS.PWA_INSTALLED) === "true";
  const isChromeAndroid =
    /Chrome/.test(navigator.userAgent) && isAndroid;

  // How-to videos, for anyone new or stuck.
  const actions: HTMLElement[] = [
    renderLinkButton(TUTORIALS_URL, {
      variant: "action",
      className: "library-action library-tutorials",
      icon: "youtube",
      text: t("Core.aboutTutorials"),
      title: t("Core.tutorialsTitle"),
      // On a phone it's just the icon.
      ariaLabel: t("Core.aboutTutorials"),
    }),
  ];

  const isChromium = /Chrome|Edg/.test(navigator.userAgent);

  if (!isStandalone) {
    const isInstallable = !!installState.prompt;
    const looksInstalled = isPwaInstalled && !isInstallable && !state.forceShowInstallButton;
    
    // Safari 17+ on the Mac installs web apps too (File > Add to Dock).
    const safariVersion = /^((?!chrome|android).)*safari/i.test(navigator.userAgent)
      ? Number(/Version\/(\d+)/.exec(navigator.userAgent)?.[1] ?? 0)
      : 0;
    const isUnsupportedDesktop = !isMobile && !isChromium && safariVersion < 17;

    const installBtn = renderButton({
      id: "btn-install",
      variant: "action",
      className: "library-action",
      icon: looksInstalled ? "launch" : "install_desktop",
      text: looksInstalled ? t("Core.open") : t("Core.install"),
      onclick: async () => {
        if (looksInstalled) {
          if (isChromeAndroid) {
            // On Android Chrome, navigating to scope triggers the intent if installed.
            // We set a flag to detect if it fails and just reloads the page.
            sessionStorage.setItem(STORAGE_KEYS.PWA_OPEN_ATTEMPT, "true");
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
            installState.prompt.prompt();
            const { outcome } = await installState.prompt.userChoice;
            if (outcome === "accepted") {
              state.notifyChrome();
            }
          } else {
            // Show instructions on how to manually install the app
            showOpenInstructions("install");
          }
        }
      },
    });
    actions.push(installBtn);
  }

  return actions;
}

/** Shared logo/menu button used in both the app rail and the library header. */
export function renderMenuButton(className?: string): HTMLButtonElement {
  const logoSpan = el("span", { class: "logo" });
  logoSpan.innerHTML = `<span class="logo-icon">${LOGO_SVG}</span>`;
  return renderButton({
    variant: "menu",
    className,
    icon: logoSpan,
    title: t("Core.menu"),
    ariaLabel: t("Core.menu"),
    label: t("Core.alpha").replace("{version}", __APP_VERSION__),
    onclick: () => toggleSidebar(),
  });
}

export function renderHeader() {
  const fileInput = renderFileInput();
  // The library has no rail: its Settings button is in its own header.
  if (state.view === "load") return el("div", {}, [fileInput]);

  const actions: HTMLElement[] = state.headerActions ? [...state.headerActions] : [];

  const horizontal = isRailHorizontal();

  const headerLeftContent: HTMLElement[] = [renderMenuButton()];

  // Alter / Project folder tabs live under the logo on the rail in both Alter and Project views.
  // Since there are only two modes, tapping anywhere on the tab strip toggles to the other mode
  // for a full-width 44px+ touch target.
  if (state.view === "edit" || state.view === "project") {
    const otherMode: PatternMode = state.view === "edit" ? "project" : "edit";
    const toggleMode = () => void openPatternMode(otherMode, { replace: true });

    const makeTab = (mode: PatternMode, label: string, glyph: HTMLElement) => {
      const active = state.view === mode;
      return el(
        "button",
        {
          type: "button",
          role: "tab",
          class: `mode-tab ${active ? "active" : ""}`.trim(),
          "data-mode": mode,
          "aria-selected": String(active),
          title: label,
          "aria-label": label,
          onclick: (e: MouseEvent) => {
            e.stopPropagation();
            toggleMode();
          },
        },
        [glyph, el("span", { class: "mode-tab-label" }, [label])],
      );
    };

    headerLeftContent.push(
      el(
        "div",
        {
          class: "mode-tabs",
          role: "tablist",
          "aria-label": t("Core.menu"),
          onclick: toggleMode,
        },
        [
          makeTab("edit", t("Core.navEdit"), patternEditIcon()),
          makeTab("project", t("Core.navProjection"), icon("videocam")),
        ],
      ),
    );
  }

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
    onHandleDoubleTap: toggleRailOrientation,
    peekUnderDrawer: state.view === "edit",
    restoreTab: true,
  });

  return header;
}
