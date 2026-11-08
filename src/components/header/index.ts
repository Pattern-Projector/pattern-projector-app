import { state } from "@/state";
import { deferredInstallPrompt, wasInstalled } from "@/main";
import { handleFileSelection } from "@/lib/file-utils";
import { t } from "@/lib/i18n";
import { el, isStandalonePWA } from "@/lib/dom";
import { renderViewSelector } from "@/components/view-selector";
import { invalidateLoadViewCache } from "@/views/load";
import { toggleSidebar } from "@/components/sidebar";
import { showOpenInstructions } from "@/components/install-prompt";
import { STORAGE_KEYS } from "@/lib/storage-keys";
import { createScrollFade } from "@/components/toolbar/scroll-fade";
import { makeFloatingDraggable } from "@/components/toolbar/floating-drag";
import { attachScrollPersistence } from "@/lib/scroll-persistence";
import { settings as projectSettings } from "@/views/project/engine";
import { LOGO_SVG } from "@/components/icons";
import "@/components/header/index.css";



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

  const actions: HTMLElement[] = [fileInput];

  if (state.headerActions) {
    actions.push(...state.headerActions);
  }

  const hasFile = state.currentFileName !== "";
  const fileName = state.currentFileName.toLowerCase();
  const isPDF = fileName.endsWith(".pdf");
  const isSVG = fileName.endsWith(".svg");
  const isImage = /\.(jpg|jpeg|png|webp)$/i.test(fileName);

  const isChromium = /Chrome|Edg/.test(navigator.userAgent);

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
        el("span", { class: "material-symbols-rounded" }, [
          looksInstalled ? "launch" : "install_desktop",
        ]),
        el("span", { class: "rail-btn-label" }, [
          looksInstalled ? "Open" : "Install",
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
  const header = el("header", { class: `app-rail ${isCalibrating ? "is-calibrating" : ""}`, "data-view": state.view }, [
    railContent,
  ]);
  makeFloatingDraggable(header, {
    id: "app-rail",
    orientation: "vertical",
    handleContainer: railContent,
  });

  return header;
}
