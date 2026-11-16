import { state, type ViewResult } from "@/state";
import {
  listProjects,
  getProjectWithContent,
  updateProject,
  isIndexedDBDisabled,
  MAX_RECENT_FILES,
  type ProjectRecord,
} from "@/lib/storage";
import { confirmRemoveProject, getRuntimeSaveState, isFileSystemAccessSupported } from "@/lib/save";
import { getProjectSaveStatus } from "@/lib/save-status";
import { renderSaveStatus } from "@/components/save-status";
import { isNativePlatform } from "@/lib/native-file-picker";
import { handleFileSelection, isViewSupported } from "@/lib/file-utils";
import { t, tCount } from "@/lib/i18n";
import { el, isStandalonePWA } from "@/lib/dom";
import { STORAGE_KEYS } from "@/lib/storage-keys";
import "@/views/load/style.css";
import { icon, setIcon, spinner } from "@/lib/icons";
import { renderLibraryActions } from "@/components/header";
import { toggleSidebar } from "@/components/sidebar";
import { LOGO_SVG } from "@/components/icons";
import { openPatternMode } from "@/lib/navigation";
import { renderSvgThumbnail } from "@/lib/thumbnail";

let cachedRecentFiles: ProjectRecord[] | null = null;
let isRecentCacheStale = true;
let isFetchingRecents = false;
let loadingRecentId: string | null = null;
let lastScrollTop = 0;

export function invalidateLoadViewCache() {
  isRecentCacheStale = true;
}

export function formatPatternName(fileName: string): string {
  const withoutExt = fileName.replace(/\.[^/.]+$/, "");
  const withSpaces = withoutExt.replace(/[-_.]+/g, " ").replace(/\s+/g, " ").trim();
  return withSpaces || withoutExt;
}

async function handleOpenFile() {
  const { isNativePlatform, NativeFilePicker, base64ToFile } = await import("@/lib/native-file-picker");
  if (isNativePlatform()) {
    try {
      const result = await NativeFilePicker.open();
      if (result && result.data) {
        const file = base64ToFile(result.data, result.name, result.mimeType);
        await handleFileSelection(
          file,
          () => {
            invalidateLoadViewCache();
            if (state.view === "load") state.triggerNotify();
          },
          true,
          { nativeRef: result.ref },
        );
        return;
      }
    } catch (err: any) {
      if (err?.message?.includes("cancel") || err === "User cancelled file selection") {
        return;
      }
      console.warn("Native file picker failed, falling back:", err);
    }
  }

  if (typeof window !== "undefined" && "showOpenFilePicker" in window) {
    try {
      const [handle] = await (window as any).showOpenFilePicker({
        types: [
          {
            description: t("Files.patternFiles"),
            accept: {
              "image/svg+xml": [".svg"],
              "application/pdf": [".pdf"],
              "image/*": [".jpg", ".jpeg", ".png", ".webp"]
            }
          }
        ]
      });
      if (handle) {
        const file = await handle.getFile();
        await handleFileSelection(
          file,
          () => {
            invalidateLoadViewCache();
            if (state.view === "load") state.triggerNotify();
          },
          true,
          { handle },
        );
        return;
      }
    } catch (err: any) {
      if (err.name === "AbortError") return;
    }
  }
  document.getElementById("header-file-input")?.click();
}

/**
 * The first card in the grid: add a pattern, by tapping it (the file picker) or by dropping a
 * file anywhere on the page. With no patterns yet it's the only card, larger and centred.
 * The drop hint is hidden on touch-only screens, where there's nothing to drop.
 */
function renderAddPatternCard(hero: boolean) {
  const hintText = t("Core.fileTypes");

  return el("button", {
    type: "button",
    class: `recent-card open-card add-pattern-card ${hero ? "is-hero" : ""}`,
    "aria-label": t("Core.addPattern"),
    onclick: () => handleOpenFile(),
  }, [
    el("div", { class: "thumbnail open-card-thumb" }, [
      el("div", { class: "open-card-icon-badge" }, [
        icon("apparel"),
        icon("add", { class: "add-pattern-plus" }),
      ]),
    ]),
    el("div", { class: "name-area open-card-footer" }, [
      el("div", { class: "open-card-text" }, [
        el("span", { class: "open-card-title" }, [t("Core.addPattern")]),
        el("span", { class: "open-card-subtitle open-card-drop-hint" }, [t("Core.dropHint")]),
        el(
          "span",
          {
            class: "open-card-filetypes",
          },
          [hintText],
        ),
      ]),
    ]),
  ]);
}

/**
 * Helper to render a card in the grid.
 */
function renderCard(file: ProjectRecord) {

  const isSelected = file.id === state.currentProjectId;
  const isFetching = loadingRecentId === file.id;
  const cardThumb = el("div", { class: "thumbnail-preview" });

  if (file.thumbnail && !isFetching) {
    cardThumb.appendChild(thumbnailImage(file));
  } else {
    cardThumb.textContent = file.name.split(".").pop()?.toUpperCase() || "???";
  }

  const canEdit = isViewSupported("edit", file.name, "image/svg+xml");

  const selectCard = async (): Promise<boolean> => {
    if (isSelected) {
      return true;
    }

    const currentViewLoad = document.querySelector(".view-load");
    if (currentViewLoad) {
      lastScrollTop = currentViewLoad.scrollTop;
    }

    loadingRecentId = file.id;
    state.triggerNotify();

    const loaded = await getProjectWithContent(file.id);
    if (!loaded) {
      loadingRecentId = null;
      state.triggerNotify();
      return false;
    }

    const fileToProcess = new File([loaded.data], loaded.record.name, {
      type: "image/svg+xml",
      lastModified: loaded.record.lastOpenedAt,
    });

    await handleFileSelection(
      fileToProcess, 
      () => {
        state.triggerNotify();
      },
      false,
      { projectId: loaded.record.id },
    );
    loadingRecentId = null;
    state.triggerNotify();
    return true;
  };

  const handleEdit = async (e: Event) => {
    e.stopPropagation();
    if (!canEdit) return;
    const currentViewLoad = document.querySelector(".view-load");
    if (currentViewLoad) {
      lastScrollTop = currentViewLoad.scrollTop;
    }
    if (!isSelected) {
      const ok = await selectCard();
      if (!ok) return;
    }
    void openPatternMode("edit");
  };

  const handleProject = async (e: Event) => {
    e.stopPropagation();
    const currentViewLoad = document.querySelector(".view-load");
    if (currentViewLoad) {
      lastScrollTop = currentViewLoad.scrollTop;
    }
    if (!isSelected) {
      const ok = await selectCard();
      if (!ok) return;
    }
    void openPatternMode("project");
  };

  // Takes the pattern off the active projects. Its settings stay, and the file on disk isn't touched.
  const removeIcon = icon("close");
  const finishLabel = el("span", { class: "btn-remove-label", "aria-hidden": "true" }, [
    t("Core.doneExclaim"),
  ]);
  let isRemoving = false;
  let cardEl: HTMLElement;

  const handleRemove = async (e: Event) => {
    e.stopPropagation();
    if (isRemoving) return;
    isRemoving = true;

    const removed = await confirmRemoveProject(file);
    if (!removed) {
      isRemoving = false;
      return;
    }

    setIcon(removeIcon, "check");
    removeBtn.classList.add("is-finished");

    if (state.currentProjectId === file.id) {
      state.currentProjectId = null;
      state.currentFileName = "";
      state.fileData = null as any;
      state.thumbnail = "";
    }
    invalidateLoadViewCache();

    const prefersReducedMotion =
      typeof window !== "undefined" &&
      window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    if (!prefersReducedMotion) {
      await new Promise((r) => setTimeout(r, 350));
      cardEl.classList.add("is-finishing");
      await new Promise((r) => setTimeout(r, 240));
    }
    state.triggerNotify();
  };

  const removeBtn = el(
    "button",
    {
      type: "button",
      class: "btn-ghost icon-only btn-remove-card",
      title: t("Core.finishAndRemove"),
      "aria-label": t("Core.finishAndRemove"),
      onclick: handleRemove,
    },
    [removeIcon, finishLabel],
  );

  const loadingOverlay = isFetching 
    ? el("div", { 
        style: "position: absolute; inset: 0; display: grid; place-content: center; background: var(--bg-header); opacity: 0.7; z-index: 100; border-radius: inherit; animation: pulse 1.5s infinite ease-in-out;"
      }, [
        spinner({ style: "font-size: 4rem;" })
      ])
    : "";

  const editBtn = el(
    "button",
    {
      type: "button",
      class: `btn-ghost card-action-btn card-btn-edit ${!canEdit ? "disabled" : ""}`,
      disabled: !canEdit,
      onclick: handleEdit,
    },
    [
      icon("edit"),
      el("span", { class: "card-action-label" }, [t("Core.navEdit")]),
    ],
  );

  const projectBtn = el(
    "button",
    {
      type: "button",
      class: "btn-primary card-action-btn card-btn-project",
      onclick: handleProject,
    },
    [
      icon("videocam"),
      el("span", { class: "card-action-label" }, [t("Header.project")]),
    ],
  );

  // With a mouse they show on hover (and with a keyboard on focus).
  const cardActions = el("div", { class: "card-actions" }, [editBtn, projectBtn]);

  const rt = getRuntimeSaveState(file.id);
  const cardStatus = getProjectSaveStatus({
    record: file,
    permission: rt.permission,
    isSaving: rt.isSaving,
    workingCopyFailed: rt.workingCopyFailed,
    homeWriteFailed: rt.homeWriteFailed,
    fileChangedOutside: rt.fileChangedOutside,
    supportsFilePicker: isFileSystemAccessSupported() && (typeof navigator === "undefined" || !navigator.webdriver),
  });
  // Nothing on a pattern that's in a file: only the ones that would be lost say so.
  const isInFile = cardStatus.kind === "saved" || cardStatus.kind === "copy-downloaded" || cardStatus.kind === "saving";
  const cardBadge = isInFile ? null : renderSaveStatus({ status: cardStatus, variant: "badge" });

  cardEl = el(
    "div",
    {
      class: `recent-card ${isFetching ? "loading-card" : ""}`,
      "data-id": file.id,
      tabindex: "0",
      role: "button",
      "aria-label": `${t("Core.navProjection")} ${formatPatternName(file.name)}`,
      // Tapping a pattern projects it. With a mouse, Edit and Project show on hover; on a touch
      // screen Edit is a tap away on the rail's Edit | Project toggle.
      onclick: (e: Event) => handleProject(e),
      onkeydown: (e: KeyboardEvent) => {
        if (e.target === e.currentTarget && (e.key === "Enter" || e.key === " ")) {
          e.preventDefault();
          handleProject(e);
        }
      },
    },
    [
      loadingOverlay,
      el("div", { class: "thumbnail" }, [cardThumb, cardActions]),
      el("div", { class: "name-area" }, [
        el("div", { class: "name-stack" }, [
          el("span", { class: "name", title: file.name }, [formatPatternName(file.name)]),
          cardBadge,
        ]),
        removeBtn,
      ]),
    ].filter(Boolean) as (Node | string)[],
  );

  return cardEl;
}

/** The card's preview picture. One kept as SVG text (before previews were pictures) still shows. */
function thumbnailImage(file: ProjectRecord): HTMLImageElement {
  const img = document.createElement("img");
  img.src = file.thumbnail.includes("<svg")
    ? `data:image/svg+xml;utf8,${encodeURIComponent(file.thumbnail)}`
    : file.thumbnail;
  img.alt = file.name;
  return img;
}

/** Previews tried this visit (by pattern and revision), so one that can't be drawn isn't retried. */
const triedThumbnails = new Set<string>();
let isDrawingThumbnails = false;

/**
 * Draws the previews that are missing or behind their pattern, one at a time, and puts each on
 * its card as it's ready. Saving doesn't draw them: a big pattern takes a moment.
 */
export async function drawStaleThumbnails(projects: ProjectRecord[]) {
  if (isDrawingThumbnails) return;
  isDrawingThumbnails = true;
  try {
    for (const project of projects) {
      const upToDate = project.thumbnail.startsWith("data:") && project.thumbnailRevision === project.revision;
      const tried = `${project.id}:${project.revision}`;
      if (upToDate || triedThumbnails.has(tried)) continue;
      triedThumbnails.add(tried);
      const loaded = await getProjectWithContent(project.id);
      if (!loaded) continue;
      const thumbnail = await renderSvgThumbnail(new TextDecoder().decode(loaded.data));
      if (!thumbnail) continue;
      const thumbnailRevision = loaded.record.revision;
      await updateProject(project.id, { thumbnail, thumbnailRevision });
      project.thumbnail = thumbnail;
      project.thumbnailRevision = thumbnailRevision;
      document
        .querySelector(`.recent-card[data-id="${project.id}"] .thumbnail-preview`)
        ?.replaceChildren(thumbnailImage(project));
    }
  } catch (err) {
    console.warn("Couldn't draw a pattern's preview", err);
  } finally {
    isDrawingThumbnails = false;
  }
}

/**
 * Background task to fetch and build the recent projects grid.
 */
async function loadRecentsLazy() {
  if (isFetchingRecents || state.isLoading) return;
  isFetchingRecents = true;

  try {
    const allRecents = await listProjects();
    isRecentCacheStale = false;
    cachedRecentFiles = allRecents.slice(0, MAX_RECENT_FILES);
    state.triggerNotify();
    void drawStaleThumbnails(cachedRecentFiles);
  } finally {
    isFetchingRecents = false;
  }
}

function ensureRecolorFilter() {
  if (typeof document === "undefined" || document.getElementById("recolor-green")) return;
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("style", "visibility: hidden; position: absolute; width: 0; height: 0; pointer-events: none;");
  svg.setAttribute("aria-hidden", "true");
  svg.innerHTML = `<defs><filter id="recolor-green" color-interpolation-filters="sRGB"><feColorMatrix type="matrix" values="0 0 0 0 0 -0.2126 -0.7152 -0.0722 0 1 0 0 0 0 0 0 0 0 1 0" /></filter></defs>`;
  document.body.appendChild(svg);
}

export function renderLoadView(): ViewResult {
  ensureRecolorFilter();
  let isRestoringScroll = true;
  let isDestroyed = false;
  let dragCounter = 0;

  const onScroll = (e: Event) => {
    if (isDestroyed || isRestoringScroll) return;
    lastScrollTop = (e.target as HTMLElement).scrollTop;
  };

  const handleDrop = async (e: DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    dragCounter = 0;
    viewLoad.classList.remove("drag-active");
    // Take everything from the drop before the first await: the browser empties it after that.
    const file = e.dataTransfer?.files?.[0];
    const item = e.dataTransfer?.items?.[0];
    const handlePromise: Promise<FileSystemHandle | null> | null =
      item && "getAsFileSystemHandle" in item ? (item as any).getAsFileSystemHandle() : null;
    let droppedHandle: FileSystemFileHandle | undefined;
    if (handlePromise) {
      try {
        const handle = await handlePromise;
        if (handle && handle.kind === "file") {
          droppedHandle = handle as FileSystemFileHandle;
        }
      } catch (err) {}
    }
    if (file) {
      invalidateLoadViewCache();
      await handleFileSelection(
        file,
        () => {
          invalidateLoadViewCache();
          if (state.view === "load") state.triggerNotify();
        },
        true,
        { handle: droppedHandle },
      );
    }
  };

  const viewLoad = el(
    "div",
    {
      class: "view-load woven",
      ondragover: (e: DragEvent) => {
        e.preventDefault();
        if (e.dataTransfer) {
          e.dataTransfer.dropEffect = "copy";
        }
      },
      ondragenter: (e: DragEvent) => {
        e.preventDefault();
        dragCounter++;
        viewLoad.classList.add("drag-active");
      },
      ondragleave: (e: DragEvent) => {
        e.preventDefault();
        dragCounter = Math.max(0, dragCounter - 1);
        if (dragCounter === 0 || (e.relatedTarget && !viewLoad.contains(e.relatedTarget as Node))) {
          dragCounter = 0;
          viewLoad.classList.remove("drag-active");
        }
      },
      ondrop: handleDrop,
    },
    [],
  );
  viewLoad.addEventListener("scroll", onScroll, { passive: true });

  // Declare dropOverlay at the top to avoid ReferenceErrors
  const dropOverlay = el("div", { class: "drop-overlay" }, [
    icon("folder_open", { style: "font-size: 4rem; margin-bottom: 1rem;" }),
    el("h2", { style: "margin: 0;" }, [t("Core.dropToOpen")]),
    el("p", {}, [t("Core.fileTypes")]),
  ]);
  dropOverlay.ondragover = (e: DragEvent) => {
    e.preventDefault();
    if (e.dataTransfer) {
      e.dataTransfer.dropEffect = "copy";
    }
  };
  dropOverlay.ondrop = handleDrop;

  const recentGridContainer = el("div", { class: "recent-projects" });
  // The title shows once there are patterns (with none, the big Add card says it all).
  let showHeading = true;

  isIndexedDBDisabled().then(disabled => {
    let dismissed = false;
    try { dismissed = !!localStorage.getItem(STORAGE_KEYS.IDB_WARNING_DISMISSED); } catch(e) {}
    if (disabled && !dismissed) {
      const warning = el("div", {
        class: "idb-warning"
      }, [
        el("span", {}, [t("Core.idbWarning")]),
        el("button", { 
          class: "btn-ghost",
          style: "white-space: nowrap;",
          onclick: () => {
            try { localStorage.setItem(STORAGE_KEYS.IDB_WARNING_DISMISSED, "true"); } catch (e) {}
            warning.remove();
          } 
        }, [t("Common.close")])
      ]);
      viewLoad.prepend(warning);
    }
  });

  const buildGrid = (files: ProjectRecord[]) => {
    const nodes: HTMLElement[] = [];

    // Show a loading spot for new patterns being opened
    const isNewFileLoading = state.isLoading && !state.currentFileName;
    if (isNewFileLoading) {
      nodes.push(el("div", { class: "recent-card skeleton", style: "display: grid; place-items: center;" }, [
        spinner({ style: "font-size: 4rem;" })
      ]));
    }

    // Fill the rest with existing patterns, ensuring we don't exceed 12 total spots (1 Add card + 11 recent patterns)
    const filesToRender = isNewFileLoading
      ? files.slice(0, MAX_RECENT_FILES - 1)
      : files.slice(0, MAX_RECENT_FILES);
    nodes.push(...filesToRender.map((f) => renderCard(f)));
    // "Add pattern" always comes first.
    nodes.unshift(renderAddPatternCard(false));

    return el("div", { id: "recent-list", class: "recent-grid" }, nodes);
  };

  // A quiet line saying what the cards are: recent patterns, kept on this device for a while.
  // Once closed, it stays closed.
  const isSafariTab =
    typeof navigator !== "undefined" &&
    /Safari/.test(navigator.userAgent) &&
    !/Chrome|Chromium|Edg|Firefox|FxiOS|CriOS/.test(navigator.userAgent) &&
    !isStandalonePWA() &&
    !isNativePlatform();

  let recentNoteHidden = false;
  try { recentNoteHidden = !!localStorage.getItem(STORAGE_KEYS.RECENT_NOTE_DISMISSED); } catch (e) {}
  const renderRecentHeading = () => {
    const title = el("h2", { class: "recent-title" }, [t("Core.recentTitle")]);
    const safariLine = isSafariTab
      ? el("p", { class: "safari-tab-warning" }, [t("Files.safariTabWarning")])
      : null;
    if (recentNoteHidden) {
      return el("div", { class: "recent-heading" }, [title, safariLine].filter(Boolean) as HTMLElement[]);
    }
    const note = el("div", { class: "recent-note" }, [
      el("p", { class: "recent-heading-text" }, [tCount("Core.recentNote", MAX_RECENT_FILES)]),
      el(
        "button",
        {
          type: "button",
          class: "btn-ghost icon-only recent-heading-close",
          "aria-label": t("Common.close"),
          onclick: () => {
            try { localStorage.setItem(STORAGE_KEYS.RECENT_NOTE_DISMISSED, "true"); } catch (e) {}
            recentNoteHidden = true;
            note.remove();
          },
        },
        [icon("close")],
      ),
    ]);
    return el("div", { class: "recent-heading" }, [title, safariLine, note].filter(Boolean) as HTMLElement[]);
  };

  if (cachedRecentFiles) {
    const isNewFileLoading = state.isLoading && !state.currentFileName;
    const isEmpty = cachedRecentFiles.length === 0 && !isNewFileLoading;
    if (isEmpty) {
      recentGridContainer.classList.add("empty-recent");
      recentGridContainer.appendChild(renderAddPatternCard(true));
    } else {
      recentGridContainer.classList.remove("empty-recent");
      recentGridContainer.append(buildGrid(cachedRecentFiles));
    }
    showHeading = !isEmpty;
    if (isRecentCacheStale && !isFetchingRecents) loadRecentsLazy();
  } else {
    const skeletonGrid = el("div", { class: "recent-grid" }, [
      ...Array.from({ length: 12 }).map(() =>
        el("div", { class: "recent-card skeleton" }),
      ),
    ]);
    recentGridContainer.appendChild(skeletonGrid);
    loadRecentsLazy();
  }

  // The library's header (it has no rail): the menu (the app's logo, as on the rail), the title,
  // then Tidy up and Install.
  const logo = el("span", { class: "logo" });
  logo.innerHTML = `<span class="logo-icon">${LOGO_SVG}</span>`;
  const menuBtn = el("button", {
    type: "button",
    class: "btn-ghost icon-only btn-menu library-menu",
    title: t("Core.menu"),
    "aria-label": t("Core.menu"),
    onclick: () => toggleSidebar(),
  }, [logo]);
  const libraryHeader = el("header", { class: "library-header" }, [
    menuBtn,
    showHeading ? renderRecentHeading() : el("div", { class: "library-header-spacer" }),
    el("div", { class: "library-header-actions" }, renderLibraryActions()),
  ]);

  // The privacy policy, always in reach (also under About).
  const footer = el("footer", { class: "library-footer" }, [
    el("a", { href: "https://app.patternprojector.com/privacy", target: "_blank", rel: "noopener noreferrer" }, [t("Core.privacyPolicy")]),
  ]);

  viewLoad.append(libraryHeader, recentGridContainer, footer, dropOverlay);

  const scrollRaf = requestAnimationFrame(() => {
    if (!isDestroyed) {
      viewLoad.scrollTop = lastScrollTop;
      requestAnimationFrame(() => {
        isRestoringScroll = false;
      });
    }
  });

  return {
    element: viewLoad,
    destroy: () => {
      isDestroyed = true;
      viewLoad.removeEventListener("scroll", onScroll);
      cancelAnimationFrame(scrollRaf);
    },
  };
}
