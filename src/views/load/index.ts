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

function buildCurlyArrowPaths(x0: number, y0: number, x1: number, y1: number) {
  const dx = x1 - x0;
  const dy = y1 - y0;
  const L = Math.hypot(dx, dy) || 1;
  const ux = dx / L;
  const uy = dy / L;
  // Perpendicular vector pointing up-left when going up-right
  const nx = uy;
  const ny = -ux;

  const r = Math.min(60, Math.max(30, L * 0.2));
  const h = r * 1.35;

  const mx = x0 + dx * 0.48;
  const my = y0 + dy * 0.48;
  const pmx = mx + nx * r;
  const pmy = my + ny * r;

  const c1ax = x0 + dx * 0.42 - nx * (r * 0.35);
  const c1ay = y0 + dy * 0.22 - ny * (r * 0.35);
  const c1bx = pmx + ux * h;
  const c1by = pmy + uy * h;

  const c2ax = pmx - ux * h;
  const c2ay = pmy - uy * h;
  const c2bx = x1 - dx * 0.08;
  const c2by = y1 + Math.max(45, Math.abs(dy) * 0.38);

  const lineD = `M ${x0.toFixed(1)} ${y0.toFixed(1)} C ${c1ax.toFixed(1)} ${c1ay.toFixed(1)}, ${c1bx.toFixed(1)} ${c1by.toFixed(1)}, ${pmx.toFixed(1)} ${pmy.toFixed(1)} C ${c2ax.toFixed(1)} ${c2ay.toFixed(1)}, ${c2bx.toFixed(1)} ${c2by.toFixed(1)}, ${x1.toFixed(1)} ${y1.toFixed(1)}`;

  const angle = Math.atan2(y1 - c2by, x1 - c2bx);
  const headLen = 15;
  const spread = 2.55;
  const w1x = x1 + headLen * Math.cos(angle - spread);
  const w1y = y1 + headLen * Math.sin(angle - spread);
  const w2x = x1 + headLen * Math.cos(angle + spread);
  const w2y = y1 + headLen * Math.sin(angle + spread);
  const headD = `M ${w1x.toFixed(1)} ${w1y.toFixed(1)} L ${x1.toFixed(1)} ${y1.toFixed(1)} L ${w2x.toFixed(1)} ${w2y.toFixed(1)}`;

  return { lineD, headD };
}

function renderEmptyHeroCard() {
  const svgNS = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(svgNS, "svg");
  svg.setAttribute("class", "stitched-arrow-svg");
  svg.setAttribute("aria-hidden", "true");

  const linePath = document.createElementNS(svgNS, "path");
  linePath.setAttribute("class", "stitched-arrow-line");

  const headPath = document.createElementNS(svgNS, "path");
  headPath.setAttribute("class", "stitched-arrow-head");

  svg.append(linePath, headPath);

  // Set default path for initial render / JSDOM
  const initial = buildCurlyArrowPaths(320, 210, 520, 16);
  svg.setAttribute("viewBox", "0 0 600 400");
  linePath.setAttribute("d", initial.lineD);
  headPath.setAttribute("d", initial.headD);

  const contentEl = el(
    "div",
    {
      class: "empty-hero-content",
      onclick: handleOpenFile,
    },
    [
      el("p", { class: "empty-hero-description" }, [
        t("Core.emptyHeroDescription") ||
          "Drag and drop your PDF, SVG, JPEG, or PNG pattern anywhere, or click to browse files",
      ]),
      el(
        "ol",
        { class: "empty-hero-steps", onclick: (e: Event) => e.stopPropagation() },
        [
          ["folder_open", t("Core.stepOpen") || "Open a pattern"],
          ["square_foot", t("Core.stepCalibrate") || "Calibrate to your projector"],
          ["videocam", t("Core.stepProject") || "Project it onto your fabric"],
        ].map(([icon, text]) =>
          el("li", {}, [
            el("span", { class: "material-symbols-rounded" }, [icon]),
            el("span", {}, [text]),
          ]),
        ),
      ),
    ],
  );

  const container = el(
    "div",
    {
      class: "empty-hero-container",
    },
    [svg, contentEl],
  );

  const updateArrow = () => {
    const cRect = container.getBoundingClientRect();
    const dRect = contentEl.getBoundingClientRect();
    if (!cRect.width || !cRect.height) return;

    svg.setAttribute("viewBox", `0 0 ${cRect.width} ${cRect.height}`);

    const openBtn = document.getElementById("btn-open");
    const bRect = openBtn?.getBoundingClientRect();

    const x0 = dRect.width
      ? dRect.left - cRect.left + dRect.width * 0.55
      : cRect.width * 0.52;
    const y0 = dRect.height
      ? Math.max(60, dRect.top - cRect.top - 16)
      : cRect.height * 0.45;

    const x1 = bRect && bRect.width
      ? bRect.left - cRect.left + bRect.width * 0.5
      : cRect.width - 80;
    const y1 = 14;

    const { lineD, headD } = buildCurlyArrowPaths(x0, y0, x1, y1);
    linePath.setAttribute("d", lineD);
    headPath.setAttribute("d", headD);
  };

  requestAnimationFrame(updateArrow);
  if (typeof ResizeObserver !== "undefined") {
    const ro = new ResizeObserver(updateArrow);
    ro.observe(container);
  }

  return container;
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
  );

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
        const currentViewLoad = document.querySelector(".view-load");
        if (currentViewLoad) {
          lastScrollTop = currentViewLoad.scrollTop;
        }

        if (state.currentFileName === file.name && state.fileData) {
          Engine.settings.isCalibrating = true;
          state.view = "project";
          return;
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
        loadingRecentId = null;

        const fileToProcess = fullFile.data instanceof File
          ? fullFile.data
          : new File([fullFile.data], fullFile.name, {
              type: fullFile.mimeType,
              lastModified: new Date(fullFile.lastOpened).getTime(),
            });

        Engine.settings.isCalibrating = true;
        await handleFileSelection(
          fileToProcess, 
          () => {
            state.triggerNotify();
          },
          true
        );
        Engine.settings.isCalibrating = true;
        state.view = "project";
      },
    },
    [
      loadingOverlay,
      el("div", { class: "thumbnail" }, [cardThumb]),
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
    const allRecents = (await getAllRecentFiles()).filter(f => f.mimeType === "image/svg+xml" || f.name.toLowerCase().endsWith(".svg"));
    isRecentCacheStale = false;
    cachedRecentFiles = allRecents.slice(0, 12);
    state.triggerNotify();
  } finally {
    isFetchingRecents = false;
  }
}

export function renderLoadView(): ViewResult {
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

    return el("div", { id: "recent-list", class: "recent-grid" }, nodes);
  };

  if (cachedRecentFiles) {
    const isNewFileLoading = state.isLoading && !state.currentFileName;
    const isEmpty = cachedRecentFiles.length === 0 && !isNewFileLoading;
    if (isEmpty) {
      recentGridContainer.classList.add("empty-recent");
      recentGridContainer.appendChild(renderEmptyHeroCard());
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
