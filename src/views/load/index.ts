import { state, type ViewResult } from "@/state";
import {
  getAllRecentFiles,
  getFileById,
  deleteFileFromIDB,
  isIndexedDBDisabled,
  type RecentFile,
} from "@/lib/storage";
import { handleFileSelection, isViewSupported } from "@/lib/file-utils";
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

/**
 * Helper to render a card in the grid.
 */
function renderCard(file: Omit<RecentFile, "data"> | "open") {
  if (file === "open") {
    return el(
      "div",
      {
        class: "recent-card open-card",
        onclick: async () => {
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
                await handleFileSelection(file, () => state.triggerNotify());
                return;
              }
            } catch (err: any) {
              if (err.name === "AbortError") return;
            }
          }
          document.getElementById("header-file-input")?.click();
        },
      },
      [
        el("div", { class: "name-area" }, [
          el("span", { class: "name" }, [t("Core.viewImport") || "Import"]),
        ]),
        el("div", { class: "date-area" }, [
          el("span", { class: "date" }, [t("Core.fileTypes")]),
        ]),
        el("div", { class: "thumbnail" }, [
          el(
            "span",
            {
              class: "material-symbols-rounded",
              style: "font-size: 3rem; color: var(--primary-contrast);",
            },
            ["add_circle"],
          ),
        ]),
      ],
    );
  }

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

  const isPDF = file.name.toLowerCase().endsWith(".pdf");
  const deleteBtn = isSelected
    ? el(
        "button",
        {
          class: "btn-delete-card",
          title: t("Core.deletePattern"),
          onclick: async (e: Event) => {
            e.stopPropagation();
            if (await confirm(t("Core.confirmDelete") || "Are you sure you want to delete this pattern?")) {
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
      )
    : "";

  const buttons = isSelected
    ? el("div", { class: "button-overlay selected-overlay" }, [
        el("div", { class: "button-group" }, [

          isViewSupported("project", file.name, file.mimeType)
            ? el(
                "button",
                { class: "btn-ghost", onclick: () => {
                  Engine.settings.isCalibrating = true;
                  state.view = "project";
                }, "aria-label": "Start Projecting" },
                [t("Core.startProjecting") || "Start Projecting"],
              )
            : null,
          isViewSupported("import", file.name, file.mimeType)
            ? el(
                "button",
                { class: "btn-ghost", onclick: () => (state.view = "import") },
                [t("Core.viewImport") || "Import"],
              )
            : null,
        ]),
      ])
    : "";

  const loadingOverlay = isFetching 
    ? el("div", { 
        style: "position: absolute; inset: 0; display: grid; place-content: center; background: var(--bg-header); opacity: 0.7; z-index: 100; border-radius: inherit; animation: pulse 1.5s infinite ease-in-out;"
      }, [
        el("span", { class: "material-symbols-rounded spinning", style: "font-size: 4rem; color: var(--primary-contrast);" }, ["progress_activity"])
      ])
    : "";

  return el(
    "div",
    {
      class: `recent-card ${isSelected ? "active-card" : ""} ${isFetching ? "loading-card" : ""}`,
      "data-id": file.id,
      onclick: async () => {
        if (isSelected) return; // Already active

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

        // Update state atomically to prevent global flashing
        state.fileData = fullFile.data;
        state.currentFileName = fullFile.name;
        state.thumbnail = fullFile.thumbnail || "";
        loadingRecentId = null;

        const fileToProcess = new File([fullFile.data], fullFile.name, {
          type: fullFile.mimeType,
          lastModified: new Date(fullFile.lastOpened).getTime(),
        });

        handleFileSelection(
          fileToProcess, 
          () => {
            // Note: we don't invalidate cache here to preserve order as requested
            state.triggerNotify();
          },
          false // Do not automatically switch views when selecting from recent cards
        );
      },
    },
    [
      loadingOverlay,
      el("div", { class: "name-area" }, [
        el("span", { class: "name" }, [file.name]),
        deleteBtn,
      ]),
      el(
        "div",
        { class: "thumbnail" },
        [cardThumb, buttons].filter(Boolean) as (Node | string)[], // Filter out nulls from buttons array
      ),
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
    const allRecents = (await getAllRecentFiles()).filter(f => f.mimeType === "image/svg+xml" || f.name.toLowerCase().endsWith(".svg"));
    isRecentCacheStale = false;
    cachedRecentFiles = allRecents.slice(0, 11);
    state.triggerNotify();
  } finally {
    isFetchingRecents = false;
  }
}

export function renderLoadView(): ViewResult {
  let isRestoringScroll = true;
  let isDestroyed = false;

  const onScroll = (e: Event) => {
    if (isDestroyed || isRestoringScroll) return;
    lastScrollTop = (e.target as HTMLElement).scrollTop;
  };

  const viewLoad = el(
    "div",
    {
      class: "view-load",
      ondragover: (e: DragEvent) => e.preventDefault(),
      ondrop: (e: DragEvent) => e.preventDefault(),
      ondragenter: (e: DragEvent) => {
        e.preventDefault();
        viewLoad.classList.add("drag-active");
      },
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
      ["upload_file"],
    ),
    el("h2", { style: "margin: 0;" }, [t("Core.dropToOpen")]),
    el("p", {}, [t("Core.fileTypes")]),
  ]);
  dropOverlay.ondragover = (e: DragEvent) => e.preventDefault();
  dropOverlay.ondragenter = (e: DragEvent) => e.preventDefault();
  dropOverlay.ondragleave = (e) => {
    e.preventDefault();
    viewLoad.classList.remove("drag-active");
  };
  dropOverlay.ondrop = async (e: DragEvent) => {
    e.preventDefault();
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
    const file = e.dataTransfer?.files[0];
    if (file) {
      await handleFileSelection(file, () => state.triggerNotify());
    }
  };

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
    const nodes = [renderCard("open")];

    // Show a loading spot for new patterns being imported
    const isNewFileLoading = state.isLoading && !state.currentFileName;
    if (isNewFileLoading) {
      nodes.push(el("div", { class: "recent-card skeleton", style: "display: grid; place-items: center;" }, [
        el("span", { class: "material-symbols-rounded spinning", style: "font-size: 4rem; color: var(--primary-contrast);" }, [
          "progress_activity"
        ])
      ]));
    }

    // Fill the rest with existing patterns, ensuring we don't exceed 12 total spots
    const filesToRender = isNewFileLoading ? files.slice(0, 10) : files;
    nodes.push(...filesToRender.map((f) => renderCard(f)));

    return el("div", { id: "recent-list", class: "recent-grid" }, nodes);
  };

  if (cachedRecentFiles) {
    const isNewFileLoading = state.isLoading && !state.currentFileName;
    const isEmpty = cachedRecentFiles.length === 0 && !isNewFileLoading;
    if (isEmpty) {
      recentGridContainer.classList.add("empty-recent");
    }
    recentGridContainer.appendChild(buildGrid(cachedRecentFiles));
    if (isRecentCacheStale && !isFetchingRecents) loadRecentsLazy();
  } else {
    const skeletonGrid = el("div", { class: "recent-grid" }, [
      renderCard("open"),
      ...Array.from({ length: 11 }).map(() =>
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
