import { state, type ViewResult } from "@/state";
import {
  getAllRecentFiles,
  getFileById,
  deleteFileFromIDB,
  isIndexedDBDisabled,
  MAX_RECENT_FILES,
  type RecentFile,
} from "@/lib/storage";
import { handleFileSelection, isViewSupported, isRasterImageName } from "@/lib/file-utils";
import { t, tCount } from "@/lib/i18n";
import { el } from "@/lib/dom";
import { confirm } from "@/components/modal";
import { moreVertIcon } from "@/components/icons";
import { STORAGE_KEYS } from "@/lib/storage-keys";
import * as Engine from "@/views/project/engine";
import "@/views/load/style.css";
import { icon, spinner } from "@/lib/icons";
import { askToExtend } from "@/views/load/extend-prompt";
import { getDrift, nudgeDrift, keepDrift, tidyDrift } from "@/lib/card-drift";

let cachedRecentFiles: Omit<RecentFile, "data">[] | null = null;
let isRecentCacheStale = true;
let isFetchingRecents = false;
let loadingRecentId: string | null = null;
let lastScrollTop = 0;
let activeMoreMenuCleanup: (() => void) | null = null;

export function invalidateLoadViewCache() {
  isRecentCacheStale = true;
}

/**
 * The broom: straightens every card. The cards straighten where they are first, so they settle
 * with a spring, and the page is drawn again once they have.
 */
export function sweepCards() {
  tidyDrift();
  document.querySelectorAll<HTMLElement>(".recent-card").forEach((card) => {
    card.style.setProperty("--drift-tilt", "0deg");
    card.style.setProperty("--drift-x", "0px");
    card.style.setProperty("--drift-y", "0px");
  });
  document.querySelector(".btn-tidy")?.classList.add("sweeping");
  setTimeout(() => state.triggerNotify(), 500);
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
    : (t("Core.fileTypesList"));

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
    // Opening a pattern moves its card a little, like papers on a cutting table.
    nudgeDrift(file.id);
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
    state.view = "edit";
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
    const isPhoto = isRasterImageName(file.name);
    if (!isPhoto) await askToExtend();
    Engine.settings.isCalibrating = true;
    state.view = isPhoto ? "import" : "project";
  };

  const handleDelete = async (e: Event) => {
    e.stopPropagation();
    if (await confirm(t("Core.confirmDelete").replace("{name}", formatPatternName(file.name)), undefined, {
      confirmLabel: t("Core.delete"),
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
  };

  let isMoreOpen = false;
  const moreBtn = el(
    "button",
    {
      type: "button",
      class: "btn-more-card",
      title: t("Core.moreOptions"),
      "aria-label": t("Core.moreOptions"),
      "aria-haspopup": "menu",
      "aria-expanded": "false",
      onclick: (e: Event) => {
        e.stopPropagation();
        if (isMoreOpen) {
          activeMoreMenuCleanup?.();
          return;
        }
        activeMoreMenuCleanup?.();

        const closeMenu = () => {
          if (!isMoreOpen) return;
          isMoreOpen = false;
          moreBtn.classList.remove("active");
          moreBtn.setAttribute("aria-expanded", "false");
          menuNode.remove();
          document.removeEventListener("click", onOutsideClick);
          document.removeEventListener("keydown", onKeyDown);
          window.removeEventListener("resize", updatePosition);
          window.removeEventListener("scroll", updatePosition, true);
          if (activeMoreMenuCleanup === closeMenu) {
            activeMoreMenuCleanup = null;
          }
        };

        const menuNode = el("div", { class: "dropdown-menu card-more-menu", role: "menu" }, [
          el(
            "button",
            {
              type: "button",
              class: "dropdown-item card-menu-item card-menu-project",
              role: "menuitem",
              onclick: (ev: Event) => {
                closeMenu();
                handleProject(ev);
              },
            },
            [
              icon("videocam"),
              el("span", {}, [t("Header.project")]),
            ],
          ),
          el(
            "button",
            {
              type: "button",
              class: `dropdown-item card-menu-item card-menu-edit ${!canEdit ? "disabled" : ""}`,
              disabled: !canEdit,
              role: "menuitem",
                      onclick: (ev: Event) => {
                ev.stopPropagation();
                if (!canEdit) return;
                closeMenu();
                handleEdit(ev);
              },
            },
            [
              icon("edit"),
              el("span", {}, [t("Core.navEdit")]),
            ],
          ),
          el("div", { class: "card-menu-divider", role: "separator" }),
          el(
            "button",
            {
              type: "button",
              class: "dropdown-item card-menu-item card-menu-delete btn-delete-card",
              role: "menuitem",
              onclick: (ev: Event) => {
                closeMenu();
                handleDelete(ev);
              },
            },
            [
              icon("delete"),
              el("span", {}, [t("Core.delete")]),
            ],
          ),
        ]);

        const wasConnected = moreBtn.isConnected;
        const updatePosition = () => {
          if (wasConnected && !moreBtn.isConnected) {
            closeMenu();
            return;
          }
          const rect = moreBtn.getBoundingClientRect();
          const menuWidth = menuNode.offsetWidth || 168;
          const menuHeight = menuNode.offsetHeight || 160;
          const spaceBelow = window.innerHeight - rect.bottom;
          const spaceAbove = rect.top;

          if (spaceBelow < menuHeight + 12 && spaceAbove > spaceBelow) {
            menuNode.style.top = "auto";
            menuNode.style.bottom = `${window.innerHeight - rect.top + 6}px`;
          } else {
            menuNode.style.bottom = "auto";
            menuNode.style.top = `${rect.bottom + 6}px`;
          }

          const preferredLeft = rect.right - menuWidth;
          const clampedLeft = Math.max(8, Math.min(preferredLeft, window.innerWidth - menuWidth - 8));
          menuNode.style.left = `${clampedLeft}px`;
          menuNode.style.right = "auto";
        };

        const onOutsideClick = (ev: MouseEvent) => {
          if (!moreBtn.contains(ev.target as Node) && !menuNode.contains(ev.target as Node)) {
            closeMenu();
          }
        };

        const onKeyDown = (ev: KeyboardEvent) => {
          if (ev.key === "Escape") {
            closeMenu();
            moreBtn.focus();
          }
        };

        isMoreOpen = true;
        moreBtn.classList.add("active");
        moreBtn.setAttribute("aria-expanded", "true");
        activeMoreMenuCleanup = closeMenu;
        document.body.appendChild(menuNode);
        updatePosition();
        document.addEventListener("click", onOutsideClick);
        document.addEventListener("keydown", onKeyDown);
        window.addEventListener("resize", updatePosition);
        window.addEventListener("scroll", updatePosition, true);
      },
    },
    [moreVertIcon()],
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

  // Always there, so a mouse can reach them on hover; touch screens see them once the card is picked.
  const cardActions = el("div", { class: "card-actions" }, [editBtn, projectBtn]);

  const drift = getDrift(file.id);
  return el(
    "div",
    {
      class: `recent-card ${isSelected ? "active-card" : ""} ${isFetching ? "loading-card" : ""}`,
      "data-id": file.id,
      style: `--drift-tilt: ${drift.tilt}deg; --drift-x: ${drift.x}px; --drift-y: ${drift.y}px;`,
      tabindex: "0",
      role: "button",
      "aria-pressed": isSelected ? "true" : "false",
      onclick: () => {
        selectCard();
      },
      onkeydown: (e: KeyboardEvent) => {
        if (e.target === e.currentTarget && (e.key === "Enter" || e.key === " ")) {
          e.preventDefault();
          selectCard();
        }
      },
    },
    [
      loadingOverlay,
      el("div", { class: "thumbnail" }, [cardThumb, cardActions]),
      el("div", { class: "name-area" }, [
        el("span", { class: "name", title: file.name }, [formatPatternName(file.name)]),
        moreBtn,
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
    keepDrift(cachedRecentFiles.map((f) => f.id));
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
        }, [t("General.close")])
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
          title: t("Core.hideRecentNote"),
          "aria-label": t("Core.hideRecentNote"),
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
      recentGridContainer.append(renderRecentHeading(), buildGrid(cachedRecentFiles));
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
      activeMoreMenuCleanup?.();
      viewLoad.removeEventListener("scroll", onScroll);
      cancelAnimationFrame(scrollRaf);
    },
  };
}
