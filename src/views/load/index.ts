import { state, type ViewResult } from "@/state";
import {
  getAllRecentFiles,
  getFileById,
  deleteFileFromIDB,
  isIndexedDBDisabled,
  type RecentFile,
} from "@/lib/storage";
import { handleFileSelection, isViewSupported, isRasterImageName } from "@/lib/file-utils";
import { t } from "@/lib/i18n";
import { el } from "@/lib/dom";
import { confirm } from "@/components/modal";
import { STORAGE_KEYS } from "@/lib/storage-keys";
import * as Engine from "@/views/project/engine";
import "@/views/load/style.css";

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

export async function handleOpenFile() {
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
            description: "Pattern Files",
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
 */
function renderAddPatternCard(hero: boolean) {
  return el("button", {
    type: "button",
    class: `recent-card open-card add-pattern-card ${hero ? "is-hero" : ""}`,
    "aria-label": t("Core.newPattern") || "New Pattern",
    onclick: () => handleOpenFile(),
  }, [
    el("div", { class: "thumbnail open-card-thumb" }, [
      el("div", { class: "open-card-icon-badge" }, [
        el("span", { class: "material-symbols-rounded add-pattern-apparel" }, ["apparel"]),
        el("span", { class: "material-symbols-rounded add-pattern-plus" }, ["add"]),
      ]),
    ]),
    el("div", { class: "name-area open-card-footer" }, [
      el("div", { class: "open-card-text" }, [
        el("span", { class: "open-card-title" }, [t("Core.newPattern") || "New Pattern"]),
        el("span", { class: "open-card-subtitle" }, [t("Core.dropOrBrowse") || "Drop here or browse files"]),
        el("span", { class: "open-card-filetypes" }, [t("Core.fileTypesList") || "PDF, SVG, JPEG, PNG"]),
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
  const cardThumb = el("div", { class: "thumbnail" });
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

  const deleteBtn = el(
    "button",
    {
      class: "btn-delete-card",
      title: t("Core.deletePattern"),
      onclick: async (e: Event) => {
        e.stopPropagation();
        if (await confirm(t("Core.confirmDelete").replace("{name}", formatPatternName(file.name)), undefined, {
          confirmLabel: t("Core.delete") || "Delete",
          danger: true,
        })) {
          await deleteFileFromIDB(file.id);
          if (state.currentFileName === file.name) {
            state.currentFileName = "";
            state.fileData = null as any;
            state.thumbnail = "";
          }
          invalidateLoadViewCache();
          state.triggerNotify();
        }
      },
    },
    [el("span", { class: "material-symbols-rounded" }, ["delete"])],
  );

  const loadingOverlay = isFetching 
    ? el("div", { 
        style: "position: absolute; inset: 0; display: grid; place-content: center; background: var(--bg-header); opacity: 0.7; z-index: 100; border-radius: inherit; animation: pulse 1.5s infinite ease-in-out;"
      }, [
        el("span", { class: "material-symbols-rounded spinning", style: "font-size: 4rem; color: var(--primary-contrast);" }, ["progress_activity"])
      ])
    : "";

  const canEdit = isViewSupported("edit", file.name, file.mimeType);

  const editBtn = el(
    "button",
    {
      type: "button",
      class: `btn-ghost card-action-btn card-btn-edit ${!canEdit ? "disabled" : ""}`,
      disabled: !canEdit,
      title: canEdit ? (t("Core.navEdit") || "Edit") : (t("Core.noFileTooltip").replace("{fileTypes}", "SVG")),
      onclick: (e: Event) => {
        e.stopPropagation();
        const currentViewLoad = document.querySelector(".view-load");
        if (currentViewLoad) {
          lastScrollTop = currentViewLoad.scrollTop;
        }
        state.view = "edit";
      },
    },
    [
      el("span", { class: "material-symbols-rounded" }, ["edit"]),
      el("span", { class: "card-action-label" }, [t("Core.navEdit") || "Edit"]),
    ],
  );

  const projectBtn = el(
    "button",
    {
      type: "button",
      class: "btn-primary card-action-btn card-btn-project",
      title: t("Header.project") || "Project",
      onclick: (e: Event) => {
        e.stopPropagation();
        const currentViewLoad = document.querySelector(".view-load");
        if (currentViewLoad) {
          lastScrollTop = currentViewLoad.scrollTop;
        }
        Engine.settings.isCalibrating = true;
        state.view = isRasterImageName(file.name) ? "import" : "project";
      },
    },
    [
      el("span", { class: "material-symbols-rounded" }, ["videocam"]),
      el("span", { class: "card-action-label" }, [t("Header.project") || "Project"]),
    ],
  );

  const cardActions = isSelected
    ? el("div", { class: "card-actions" }, [editBtn, projectBtn])
    : "";

  return el(
    "div",
    {
      class: `recent-card ${isSelected ? "active-card" : ""} ${isFetching ? "loading-card" : ""}`,
      "data-id": file.id,
      onclick: async () => {
        if (isSelected) {
          return;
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
          return;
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
      },
    },
    [
      loadingOverlay,
      el("div", { class: "thumbnail" }, [cardThumb, cardActions].filter(Boolean) as Node[]),
      el("div", { class: "name-area" }, [
        el("span", { class: "name", title: file.name }, [formatPatternName(file.name)]),
        deleteBtn,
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
    cachedRecentFiles = allRecents.slice(0, 12);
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
    const item = e.dataTransfer?.items?.[0];
    if (item && "getAsFileSystemHandle" in item) {
      try {
        const handle = await (item as any).getAsFileSystemHandle();
        if (handle && handle.kind === "file") {
          state.fileHandle = handle as FileSystemFileHandle;
        }
      } catch (err) {}
    }
    const file = e.dataTransfer?.files?.[0];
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
      class: "view-load",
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
    el(
      "span",
      {
        class: "material-symbols-rounded",
        style: "font-size: 4rem; margin-bottom: 1rem;",
      },
      ["folder_open"],
    ),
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

  isIndexedDBDisabled().then(disabled => {
    let dismissed = false;
    try { dismissed = !!localStorage.getItem(STORAGE_KEYS.IDB_WARNING_DISMISSED); } catch(e) {}
    if (disabled && !dismissed) {
      const warning = el("div", {
        style: "background: var(--bg-panel); color: var(--text-color); border: 2px solid var(--primary-contrast); padding: 1rem; border-radius: 8px; margin: 1rem; margin-bottom: 0; display: flex; justify-content: space-between; align-items: center; gap: 1rem;"
      }, [
        el("span", {}, [t("Core.idbWarning") || "Calibration and settings will not be saved because IndexedDB is disabled in your browser."]),
        el("button", { 
          class: "btn-ghost",
          style: "white-space: nowrap;",
          onclick: () => {
            try { localStorage.setItem(STORAGE_KEYS.IDB_WARNING_DISMISSED, "true"); } catch (e) {}
            warning.remove();
          } 
        }, [t("General.close") || "Close"])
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
        el("span", { class: "material-symbols-rounded spinning", style: "font-size: 4rem; color: var(--primary-contrast);" }, [
          "progress_activity"
        ])
      ]));
    }

    // Fill the rest with existing patterns, ensuring we don't exceed 12 total spots
    const filesToRender = isNewFileLoading ? files.slice(0, 11) : files.slice(0, 12);
    nodes.push(...filesToRender.map((f) => renderCard(f)));
    // "Add pattern" always comes first.
    nodes.unshift(renderAddPatternCard(false));

    return el("div", { id: "recent-list", class: "recent-grid" }, nodes);
  };

  if (cachedRecentFiles) {
    const isNewFileLoading = state.isLoading && !state.currentFileName;
    const isEmpty = cachedRecentFiles.length === 0 && !isNewFileLoading;
    if (isEmpty) {
      recentGridContainer.classList.add("empty-recent");
      recentGridContainer.appendChild(renderAddPatternCard(true));
    } else {
      recentGridContainer.classList.remove("empty-recent");
      recentGridContainer.appendChild(buildGrid(cachedRecentFiles));
    }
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

  viewLoad.append(recentGridContainer, dropOverlay);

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
