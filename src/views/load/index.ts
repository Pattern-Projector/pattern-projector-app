import { state, type ViewResult } from "@/state";
import {
  getAllRecentFiles,
  getFileById,
  removeFileFromIDB,
  isIndexedDBDisabled,
  MAX_RECENT_FILES,
  type RecentFile,
} from "@/lib/storage";
import { handleFileSelection, isViewSupported, isRasterImageName } from "@/lib/file-utils";
import { t, tCount } from "@/lib/i18n";
import { el } from "@/lib/dom";
import { STORAGE_KEYS } from "@/lib/storage-keys";
import "@/views/load/style.css";
import { icon, spinner } from "@/lib/icons";
import { renderLibraryActions } from "@/components/header";
import { toggleSidebar } from "@/components/sidebar";
import { LOGO_SVG } from "@/components/icons";
import { openPatternMode } from "@/lib/navigation";

let cachedRecentFiles: Omit<RecentFile, "data">[] | null = null;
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
      const result = await NativeFilePicker.pickFile();
      if (result && result.data) {
        const file = base64ToFile(result.data, result.name, result.mimeType);
        await handleFileSelection(file, () => {
          invalidateLoadViewCache();
          state.triggerNotify();
        });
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
        state.fileHandle = handle;
        const file = await handle.getFile();
        await handleFileSelection(file, () => {
          invalidateLoadViewCache();
          state.triggerNotify();
        });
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
function renderAddPatternCard(hero: boolean, oldestPatternName?: string) {
  const hintText = oldestPatternName
    ? (t("Core.replacesOldest")).replace("{name}", oldestPatternName)
    : (t("Core.fileTypes"));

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
            class: `open-card-filetypes ${oldestPatternName ? "is-eviction-hint" : ""}`.trim(),
            title: oldestPatternName ? hintText : "",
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
function renderCard(file: Omit<RecentFile, "data">) {

  const isSelected = file.name === state.currentFileName;
  const isFetching = loadingRecentId === file.id;
  const cardThumb = el("div", { class: "thumbnail-preview" });
  const isImg =
    typeof file.mimeType === "string" &&
    file.mimeType.startsWith("image/") &&
    !file.mimeType.includes("svg");

  if (file.thumbnail && isImg && !isFetching) {
    const img = document.createElement("img");
    img.src = file.thumbnail;
    img.alt = file.name;
    cardThumb.appendChild(img);
  } else if (file.thumbnail) {
    const img = document.createElement("img");
    let svgThumbnail = file.thumbnail;
    
    // Inject vector styles for crisp, thicker lines without raster blurriness
    if (svgThumbnail.includes("<svg")) {
      svgThumbnail = svgThumbnail.replace(
        /<svg([^>]*)>/i,
        `<svg$1><style>path, line, polyline, polygon, rect, circle, ellipse { stroke-width: 2px !important; stroke: black !important; vector-effect: non-scaling-stroke !important; }</style>`
      );
    }
    
    img.src = `data:image/svg+xml;utf8,${encodeURIComponent(svgThumbnail)}`;
    img.alt = file.name;
    cardThumb.appendChild(img);
  } else {
    cardThumb.textContent = file.name.split(".").pop()?.toUpperCase() || "???";
  }

  const canEdit = isViewSupported("edit", file.name, file.mimeType);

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

    const fullFile = await getFileById(file.id);
    if (!fullFile || !fullFile.data) {
      loadingRecentId = null;
      state.triggerNotify();
      return false;
    }

    if (fullFile.handle) {
      state.fileHandle = fullFile.handle;
    }

    if ((fullFile.name.endsWith(".svg") || fullFile.mimeType.includes("svg")) && fullFile.thumbnail && fullFile.thumbnail.includes("<svg")) {
      state.currentSvg = fullFile.thumbnail;
    }

    // Update state atomically to prevent global flashing
    state.fileData = fullFile.data;
    state.currentFileName = fullFile.name;
    state.thumbnail = fullFile.thumbnail || "";

    const fileToProcess = fullFile.data instanceof File
      ? fullFile.data
      : new File([fullFile.data], fullFile.name, {
          type: fullFile.mimeType,
          lastModified: new Date(fullFile.lastOpened).getTime(),
        });

    await handleFileSelection(
      fileToProcess, 
      () => {
        state.triggerNotify();
      },
      false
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
  const handleRemove = async (e: Event) => {
    e.stopPropagation();
    await removeFileFromIDB(file.id);
    if (state.currentFileName === file.name) {
      state.currentFileName = "";
      state.fileData = null as any;
      state.thumbnail = "";
    }
    invalidateLoadViewCache();
    state.triggerNotify();
  };

  const removeBtn = el(
    "button",
    {
      type: "button",
      class: "btn-ghost icon-only btn-remove-card",
      title: t("Common.remove"),
      "aria-label": t("Common.remove"),
      onclick: handleRemove,
    },
    [icon("close")],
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

  return el(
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
        el("span", { class: "name", title: file.name }, [formatPatternName(file.name)]),
        removeBtn,
      ]),
    ].filter(Boolean) as (Node | string)[],
  );
}

/**
 * Background task to fetch and build the recent projects grid.
 */
async function loadRecentsLazy() {
  if (isFetchingRecents || state.isLoading) return;
  isFetchingRecents = true;

  try {
    // Patterns (SVG), and photos (they open in their import, to calibrate).
    const allRecents = (await getAllRecentFiles()).filter(f => f.mimeType === "image/svg+xml" || f.name.toLowerCase().endsWith(".svg") || isRasterImageName(f.name));
    isRecentCacheStale = false;
    cachedRecentFiles = allRecents.slice(0, MAX_RECENT_FILES);
    state.triggerNotify();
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
    if (handlePromise) {
      try {
        const handle = await handlePromise;
        if (handle && handle.kind === "file") {
          state.fileHandle = handle as FileSystemFileHandle;
        }
      } catch (err) {}
    }
    if (file) {
      invalidateLoadViewCache();
      await handleFileSelection(file, () => {
        invalidateLoadViewCache();
        state.triggerNotify();
      });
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

  const buildGrid = (files: Omit<RecentFile, "data">[]) => {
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
    const oldestPatternName =
      files.length >= MAX_RECENT_FILES
        ? formatPatternName(files[MAX_RECENT_FILES - 1].name)
        : undefined;
    // "Add pattern" always comes first.
    nodes.unshift(renderAddPatternCard(false, oldestPatternName));

    return el("div", { id: "recent-list", class: "recent-grid" }, nodes);
  };

  // A quiet line saying what the cards are: recent patterns, kept on this device for a while.
  // Once closed, it stays closed.
  let recentNoteHidden = false;
  try { recentNoteHidden = !!localStorage.getItem(STORAGE_KEYS.RECENT_NOTE_DISMISSED); } catch (e) {}
  const renderRecentHeading = () => {
    const title = el("h2", { class: "recent-title" }, [t("Core.recentTitle")]);
    if (recentNoteHidden) return el("div", { class: "recent-heading" }, [title]);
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
    return el("div", { class: "recent-heading" }, [title, note]);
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
