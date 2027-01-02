import "@/style.css";
import { state, type ViewResult } from "@/state";
import { renderLoadView } from "@/views/load";
import { renderImportView } from "@/views/import";
import { renderHeader } from "@/components/header";
import { handleFileSelection, isRasterImageName } from "@/lib/file-utils";
import { drainInbox, runOneOffCleanStart } from "@/lib/storage";
import { renderProjectView } from "@/views/project";
import { showAutoFullScreenModal } from "@/views/project/modals";
import { showTestingNoticeOnce } from "@/components/testing-notice";
import { STORAGE_KEYS } from "@/lib/storage-keys";
import { initTooltip } from "@/components/tooltip";
import { installShortcutSheetKey } from "@/components/shortcut-sheet";
import * as ProjectEngine from "@/views/project/engine";
import { handleGlobalError } from "@/lib/error-handler";
import { openLinkedPattern } from "@/lib/open-link";
import { initOpenedFiles } from "@/lib/opened-files";
import { el, isNativeApp, isStandalonePWA, showToast, isFullscreen, canUseFullscreen, requestFullscreen } from "@/lib/dom";
import { getProjectorLaunch } from "@/lib/extend/protocol";
import { resumeExtend, listenForNativeDisplay } from "@/lib/extend/controller";
import { t } from "@/lib/i18n";
import { spinner } from "@/lib/icons";
import { afterPaint } from "@/lib/opening";
import { applyTheme } from "@/lib/theme";
import { installState } from "@/lib/install-state";
import { installPressMenus } from "@/lib/press-menus";
import { installFocusKeeper } from "@/lib/focus";

// Menus open on press and choose on release.
installPressMenus();
installFocusKeeper();

// Prevent iOS Safari pinch-to-zoom gestures
document.addEventListener("gesturestart", (e) => e.preventDefault());
document.addEventListener("gesturechange", (e) => e.preventDefault());
document.addEventListener("gestureend", (e) => e.preventDefault());
document.addEventListener(
  "touchmove",
  (e) => {
    if (e.touches.length > 1) {
      e.preventDefault();
    }
  },
  { passive: false }
);

/** Browser and extension noise that isn't the app's fault and shouldn't show an error. */
function isHarmlessBrowserError(details: string): boolean {
  return ["ResizeObserver", "Script error", "viewportDominantIFrame"].some((s) => details.includes(s));
}

// After a new version goes live, a page that was already open still asks for the old version's
// files when it opens a view for the first time (photo import, edit). Those files are gone, so
// reload once to get the new version instead of showing an error.
let reloadingForUpdate = false;
window.addEventListener("vite:preloadError", (event) => {
  const lastReload = Number(sessionStorage.getItem(STORAGE_KEYS.RELOADED_FOR_UPDATE) || 0);
  // Reloaded a moment ago and still missing: it's not an old page, so show the error.
  if (Date.now() - lastReload < 30_000) return;
  sessionStorage.setItem(STORAGE_KEYS.RELOADED_FOR_UPDATE, String(Date.now()));
  reloadingForUpdate = true;
  event.preventDefault();
  window.location.reload();
});

window.addEventListener("error", (event: any) => {
  if (reloadingForUpdate) return;
  const details = [
    event?.message,
    event?.error?.message,
    event?.error?.stack,
    event?.filename,
    String(event?.error),
    String(event)
  ].filter(Boolean).join(" ");

  if (isHarmlessBrowserError(details)) {
    event.stopImmediatePropagation?.();
    event.preventDefault?.();
    return;
  }
  if (!event.error && (!event.message || event.message.includes("Script error"))) {
    return;
  }
  handleGlobalError(event.error || new Error(event.message));
});

window.addEventListener("unhandledrejection", (event: any) => {
  if (reloadingForUpdate) {
    event.preventDefault?.();
    return;
  }
  const details = [
    event?.reason?.message,
    event?.reason?.stack,
    String(event?.reason),
    String(event)
  ].filter(Boolean).join(" ");

  if (isHarmlessBrowserError(details)) {
    event.stopImmediatePropagation?.();
    event.preventDefault?.();
    return;
  }
  handleGlobalError(event.reason);
});


window.addEventListener("beforeinstallprompt", (e) => {
  e.preventDefault();
  installState.prompt = e;
  localStorage.removeItem(STORAGE_KEYS.PWA_INSTALLED);
  state.notifyChrome(); // Re-render header to show install button
});

(window as any).state = state;

window.addEventListener("appinstalled", () => {
  installState.prompt = null;
  localStorage.setItem(STORAGE_KEYS.PWA_INSTALLED, "true");
  state.notifyChrome(); // Re-render header to update or hide button
});

// The native apps bundle every file, so they don't need the offline service worker (and its
// "ready to be used offline" toast is a web-app tell that app reviewers notice).
const nativeApp = isNativeApp();
if (nativeApp) initOpenedFiles();

if ("serviceWorker" in navigator && import.meta.env.PROD && !nativeApp) {
  window.addEventListener("DOMContentLoaded", () => {
    navigator.serviceWorker
      .register("/sw.js")
      .then((registration) => {
        
        registration.addEventListener("updatefound", () => {
          const newWorker = registration.installing;
          if (!newWorker) return;
          newWorker.addEventListener("statechange", () => {
            if (newWorker.state === "installed" && !navigator.serviceWorker.controller) {
              if (navigator.webdriver && !window.location.search.includes("test-toast=true")) return;
              
              showToast(t("Core.offlineReady"));
            }
          });
        });
      })
      .catch((error) => {
        console.error("Service Worker registration failed:", error);
      });
  });
}

async function bootstrap() {
  const appRoot = document.getElementById("app");
  if (!appRoot) return;

  if (sessionStorage.getItem(STORAGE_KEYS.PWA_OPEN_ATTEMPT) === "true") {
    sessionStorage.removeItem(STORAGE_KEYS.PWA_OPEN_ATTEMPT);
    // If the browser tab reloaded instead of opening the standalone app, the intent failed.
    const isStandalone = isStandalonePWA();

    if (!isStandalone) {
      localStorage.removeItem(STORAGE_KEYS.PWA_INSTALLED);
    }
  }

  if ("getInstalledRelatedApps" in navigator) {
    (navigator as any).getInstalledRelatedApps().then((relatedApps: any[]) => {
      if (Array.isArray(relatedApps) && relatedApps.length === 0) {
        if (localStorage.getItem(STORAGE_KEYS.PWA_INSTALLED)) {
          localStorage.removeItem(STORAGE_KEYS.PWA_INSTALLED);
          state.notifyChrome();
        }
      }
    }).catch(() => {});
  }

  applyTheme();

  document.documentElement.dataset.showLabels = state.showButtonLabels ? "true" : "false";

  initTooltip();
  installShortcutSheetKey(() =>
    state.view === "import" ? "import" : state.view === "edit" ? "edit" : state.view === "project" && ProjectEngine.settings.isCalibrating ? "calibrate" : "project"
  );

  // The app always starts in the library, so the current history entry is the library, even
  // after a reload in another view.
  history.replaceState({ view: state.view }, "", "");

  const headerContainer = document.createElement("div");
  headerContainer.id = "header-container";

  const viewContainer = document.createElement("div");
  viewContainer.id = "view-container";

  // Atomic update of app structure to prevent duplication if bootstrap runs multiple times
  appRoot.replaceChildren(headerContainer, viewContainer);

  let activeViewDestroy: (() => void) | null = null;
  let currentActiveView: string = state.view;
  let routeToken = 0;
  let inFlightAsyncRoute: Promise<void> | null = null;

  /** Covers the view while the app goes between editing and projecting, or opens a pattern for
   * editing, which can take a while on a phone. */
  let switchLoader: HTMLElement | null = null;
  const showSwitchLoader = () => {
    switchLoader = el("div", { class: "full-page-loader", role: "status", "aria-live": "polite" }, [
      spinner({ class: "spinner", style: "font-size: 3rem;" }),
      el("div", { class: "loading-text" }, [t("Common.loading")]),
    ]);
    viewContainer.append(switchLoader);
  };
  const hideSwitchLoader = () => {
    switchLoader?.remove();
    switchLoader = null;
  };

  const routeNow = async () => {
    const token = ++routeToken;
    if (inFlightAsyncRoute) {
      await inFlightAsyncRoute;
      if (token !== routeToken) return;
    }
    const enteringProject = state.view === "project" && currentActiveView !== "project";
    // Opening a pattern for editing too: bringing a big one in holds the page up a while, and
    // without the loader the last view just sits there.
    const switchingModes =
      (state.view === "project" && currentActiveView === "edit") ||
      (state.view === "edit" && currentActiveView !== "edit");
    currentActiveView = state.view;

    // The loader is drawn before the old view is taken down and the new one built, so it turns
    // while the page is busy. The new view replaces it when it's ready.
    if (switchingModes) {
      showSwitchLoader();
      await afterPaint();
      if (token !== routeToken) return;
    }

    if (enteringProject && state.autoFullScreen && canUseFullscreen() && !isFullscreen()) {
      requestFullscreen();
      showAutoFullScreenModal();
    }

    // Destroy the previous view before rendering the new one
    if (activeViewDestroy) {
      activeViewDestroy();
      activeViewDestroy = null;
    }

    // Clean up any stray loupes or callouts from previous views
    document.querySelectorAll(".loupe-container, .magnifier-callout").forEach((el) => el.remove());

    state.headerToolbar = null;
    state.headerActions = null;
    headerContainer.classList.remove("idle-hidden");
    document.documentElement.classList.remove("project-idle");

    // Only the edit view and the photo import load anything first. The rest are drawn at once,
    // so two redraws in a row can't overlap and have the older one clear what the newer one set.
    const isAsyncRoute =
      (state.view === "import" && isRasterImageName(state.currentFileName)) ||
      state.view === "edit";

    let viewResult: HTMLElement | ViewResult;

    if (isAsyncRoute) {
      const targetView = state.view;
      const runAsync = (async (): Promise<HTMLElement | ViewResult | null> => {
        if (targetView === "import") {
          // A photo has its own import (Calibrate, Enhance); PDFs the usual one.
          const { renderImageImportView } = await import("@/views/import/image");
          if (token !== routeToken) return null;
          return renderImageImportView();
        }
        // Give the browser a moment to free the last view's memory and show the loader, so a
        // phone isn't holding both views at once while paper.js loads.
        await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
        if (token !== routeToken) return null;
        // paper.js is only loaded for editing.
        const { renderEditView } = await import("@/views/edit");
        if (token !== routeToken) return null;
        return await renderEditView();
      })();
      const tracked = runAsync.then(() => undefined, () => undefined);
      inFlightAsyncRoute = tracked;
      try {
        const result = await runAsync;
        if (!result || token !== routeToken) {
          if (result && typeof result === "object" && "destroy" in result) {
            result.destroy();
          }
          return;
        }
        viewResult = result;
      } finally {
        if (inFlightAsyncRoute === tracked) inFlightAsyncRoute = null;
      }
    } else {
      switch (state.view) {
        case "load":
          viewResult = renderLoadView();
          break;
        case "import":
          viewResult = renderImportView();
          break;
        case "project":
          viewResult = renderProjectView();
          break;
        default:
          viewResult = renderLoadView();
      }
    }

    // Extract element and destroy from ViewResult, or treat as plain element
    let viewNode: HTMLElement;
    if (viewResult && typeof viewResult === "object" && "destroy" in viewResult) {
      viewNode = viewResult.element;
      activeViewDestroy = viewResult.destroy;
    } else {
      viewNode = viewResult as HTMLElement;
    }

    // The view's colours change with the new view, not while it's loading (see style.css).
    headerContainer.dataset.view = state.view;
    appRoot.dataset.view = state.view;

    // replaceChildren is an atomic way to update content and prevent layout flickering.
    headerContainer.replaceChildren(renderHeader());

    // Clearing and updating in one step prevents footers or views from stacking if route() overlaps
    viewContainer.replaceChildren(viewNode);
    switchLoader = null;
  };

  const route = async () => {
    try {
      await routeNow();
    } catch (e) {
      // The loader mustn't stay up for good if the view can't be drawn.
      hideSwitchLoader();
      throw e;
    }
  };

  window.addEventListener("popstate", (event) => {
    const targetView = (event.state && event.state.view) || "load";
    state.silentSetView(targetView);
  });

  state.onViewChange(() => {
    route();
  });

  state.onChromeChange(() => {
    headerContainer.replaceChildren(renderHeader());
  });

  await runOneOffCleanStart();

  // Initial Route
  route();

  const urlParams = new URLSearchParams(window.location.search);
  const shareId = urlParams.get("shareId");
  const inboxItems = await drainInbox();
  if (inboxItems.length > 0) {
    for (const item of inboxItems) {
      const f = new File([item.data], item.name, { type: item.type, lastModified: item.receivedAt });
      await handleFileSelection(f, () => state.triggerNotify());
    }
  }
  if (shareId) {
    window.history.replaceState({}, "", "/");
  }
  await openLinkedPattern();
}

// Start the app, or (in extended mode) the projector window it opened.
const projectorLaunch = getProjectorLaunch(window.location.search);
if (projectorLaunch) {
  import("@/views/projector").then(({ startProjectorWindow }) => startProjectorWindow(projectorLaunch.sessionId, { native: projectorLaunch.native }));
} else {
  bootstrap().then(showTestingNoticeOnce);
  resumeExtend();
  // In the iOS and Android apps, the app opens the projector when a display is plugged in.
  listenForNativeDisplay();
}
