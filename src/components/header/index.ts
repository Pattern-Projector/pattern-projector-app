import { state } from "@/state";
import { deferredInstallPrompt, wasInstalled } from "@/main";
import { handleFileSelection } from "@/lib/file-utils";
import { t } from "@/lib/i18n";
import { el, isStandalonePWA } from "@/lib/dom";
import { renderViewSelector } from "@/components/view-selector";
import { invalidateLoadViewCache, handleOpenFile } from "@/views/load";
import { toggleSidebar } from "@/components/sidebar";
import { showOpenInstructions } from "@/components/install-prompt";
import { STORAGE_KEYS } from "@/lib/storage-keys";
import { createScrollFade } from "@/components/toolbar/scroll-fade";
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

  if (state.view === "load") {
    const openBtn = el(
      "button",
      {
        id: "btn-open",
        class: "rail-btn-labeled rail-btn-primary",
        onclick: () => handleOpenFile(),
      },
      [
        el("span", { class: "material-symbols-rounded" }, ["folder_open"]),
        el("span", { class: "rail-btn-label" }, [t("Core.open") || "Open"]),
      ],
    );
    actions.push(openBtn);
  }
  
  if (
    state.view === "load" &&
    !isStandalone
  ) {
    const isInstallable = !!deferredInstallPrompt;
    const looksInstalled = isPwaInstalled && !isInstallable && !state.forceShowInstallButton;
    
    const isUnsupportedDesktop = !isMobile && !isChromium;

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
    // Install sits to the left of Open.
    const openIdx = actions.findIndex((a) => a.id === "btn-open");
    if (openIdx >= 0) actions.splice(openIdx, 0, installBtn);
    else actions.push(installBtn);
  }

  const headerLeftContent: HTMLElement[] = [
    el(
      "button",
      {
        class: "btn-ghost",
        onclick: () => toggleSidebar(),
      },
      [el("span", { class: "material-symbols-rounded" }, ["menu"])],
    ),
  ];

  if (state.view === "load") {
    const logoIcon = el("div", { class: "logo-icon" });
    logoIcon.innerHTML = LOGO_SVG;
    const appTitle = el("span", { class: "app-title" }, ["Pattern Projector"]);
    const brand = el("div", { class: "logo load-brand", id: "logo-home" }, [logoIcon, appTitle]);
    headerLeftContent.push(brand);
  }

  const toolbarContainer = el(
    "div",
    { class: "rail-tools" },
    state.headerToolbar ? [state.headerToolbar] : [],
  );
  createScrollFade(toolbarContainer, "y");
  attachScrollPersistence(toolbarContainer, "rail-tools", "both");

  const isCalibrating = state.view === "project" && projectSettings.isCalibrating;
  const header = el("header", { class: `app-rail ${isCalibrating ? "is-calibrating" : ""}`, "data-view": state.view }, [
    el("div", { class: "rail-content" }, [
      el("div", { class: "rail-top" }, headerLeftContent),
      el("div", { class: "rail-actions" }, actions),
      toolbarContainer,
    ]),
  ]);

  return header;
}
