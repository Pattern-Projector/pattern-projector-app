import { state, type ViewResult } from "@/state";
import {
  listProjects,
  getProjectWithContent,
  updateProject,
  isIndexedDBDisabled,
  MAX_RECENT_FILES,
  type ProjectRecord,
} from "@/lib/storage";
import { confirmRemoveProject } from "@/lib/save";
import { isNativePlatform } from "@/lib/native-file-picker";
import { handleFileSelection } from "@/lib/file-utils";
import { afterPaint, formatPatternName, openingName, openingText, startOpening, stopOpening } from "@/lib/opening";
import { t, tCount } from "@/lib/i18n";
import { el, isStandalonePWA } from "@/lib/dom";
import { STORAGE_KEYS } from "@/lib/storage-keys";
import "@/views/load/style.css";
import { icon, patternEditIcon, spinner } from "@/lib/icons";
import { renderLibraryActions } from "@/components/header";
import { toggleSidebar } from "@/components/sidebar";
import { LOGO_SVG } from "@/components/icons";
import {
  openPatternMode,
  getPatternLastMode,
  setPatternLastMode,
  defaultOpenMode,
  setPendingImportTarget,
  type PatternMode,
} from "@/lib/navigation";
import { renderSvgThumbnail } from "@/lib/thumbnail";

let cachedRecentFiles: ProjectRecord[] | null = null;
let isRecentCacheStale = true;
let isFetchingRecents = false;
let loadingRecentId: string | null = null;
let lastScrollTop = 0;

export function invalidateLoadViewCache() {
  isRecentCacheStale = true;
}


async function openFileWithMode(
  file: File,
  targetMode: PatternMode,
  extra?: { handle?: FileSystemFileHandle; nativeRef?: string },
) {
  setPendingImportTarget(targetMode);
  startOpening(file.name);
  await afterPaint();
  try {
    await handleFileSelection(
      file,
      () => {
        invalidateLoadViewCache();
        if (state.view === "load") state.triggerNotify();
      },
      true,
      extra,
    );
  } finally {
    // An SVG goes straight to its mode and a PDF or photo to import, which clears the loader.
    // Still here: the file wasn't opened.
    if (state.view === "load") stopOpening();
  }
}

async function handleOpenFile(targetMode: PatternMode = "project") {
  const { isNativePlatform, NativeFilePicker, base64ToFile } = await import("@/lib/native-file-picker");
  if (isNativePlatform()) {
    // The picker reads the whole file before it hands it over, which takes a while on a slow
    // device: show the loader now, under the picker, so it's there the moment the picker closes.
    startOpening();
    try {
      const result = await NativeFilePicker.open();
      if (result && result.data) {
        startOpening(result.name);
        await afterPaint();
        const file = base64ToFile(result.data, result.name, result.mimeType);
        await openFileWithMode(file, targetMode, { nativeRef: result.ref });
        return;
      }
      stopOpening();
    } catch (err: any) {
      stopOpening();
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
              "image/*": [".jpg", ".jpeg", ".png"]
            }
          }
        ]
      });
      if (handle) {
        startOpening(handle.name);
        const file = await handle.getFile();
        await openFileWithMode(file, targetMode, { handle });
        return;
      }
    } catch (err: any) {
      stopOpening();
      if (err.name === "AbortError") return;
    }
  }
  setPendingImportTarget(targetMode);
  // On a phone or tablet, the file is copied out of Files before the page hears of it. Where the
  // page is told about a cancel, show the loader now; it goes again if the picker is cancelled.
  if (typeof HTMLInputElement !== "undefined" && "oncancel" in HTMLInputElement.prototype) startOpening();
  document.getElementById("header-file-input")?.click();
}

function readOpenCardMode(): PatternMode {
  try {
    return localStorage.getItem(STORAGE_KEYS.OPEN_CARD_MODE) === "edit" ? "edit" : "project";
  } catch {
    return "project";
  }
}

function saveOpenCardMode(mode: PatternMode) {
  try {
    localStorage.setItem(STORAGE_KEYS.OPEN_CARD_MODE, mode);
  } catch {}
}

function modeLabel(mode: PatternMode): string {
  return mode === "edit" ? t("Core.navEdit") : t("Header.project");
}

function modeIcon(mode: PatternMode): HTMLElement {
  return mode === "edit" ? patternEditIcon() : icon("videocam");
}

/**
 * The rail's Edit | Project switch, small enough for a card. Two tabs share one touch target:
 * tapping anywhere on the switch goes to the other mode, as it does on the rail.
 */
function createModeToggle(
  initial: PatternMode,
  onChange: (mode: PatternMode) => void,
  options: { labels: boolean; ariaLabel: string },
) {
  let current = initial;
  const tabs = {} as Record<PatternMode, HTMLElement>;

  function show(mode: PatternMode) {
    current = mode;
    for (const m of ["edit", "project"] as PatternMode[]) {
      tabs[m].classList.toggle("is-active", m === mode);
      tabs[m].setAttribute("aria-selected", String(m === mode));
    }
  }

  const flip = () => {
    const next: PatternMode = current === "edit" ? "project" : "edit";
    show(next);
    onChange(next);
  };

  const makeTab = (m: PatternMode) => {
    const tab = el(
      "button",
      {
        type: "button",
        role: "tab",
        class: `card-mode-tab is-${m}`,
        "data-mode": m,
        title: modeLabel(m),
        "aria-label": modeLabel(m),
        onclick: (e: Event) => {
          e.stopPropagation();
          flip();
        },
      },
      [modeIcon(m), ...(options.labels ? [el("span", { class: "card-mode-tab-label" }, [modeLabel(m)])] : [])],
    );
    tabs[m] = tab;
    return tab;
  };

  const element = el(
    "div",
    {
      class: "card-mode-toggle",
      role: "tablist",
      "aria-label": options.ariaLabel,
      onclick: flip,
    },
    [makeTab("edit"), makeTab("project")],
  );
  show(initial);
  return element;
}

/**
 * The first card in the grid. The rail's Edit | Project switch along its top says what the pattern
 * will open in; the body opens the file picker, or takes a dropped file, and opens it in that mode.
 */
function renderAddPatternCard(hero: boolean) {
  let mode = readOpenCardMode();

  const title = el("span", { class: "open-card-title" });
  const tagline = el("span", { class: "open-card-tagline" });
  const body = el(
    "button",
    {
      type: "button",
      class: "open-card-body",
      onclick: () => handleOpenFile(mode),
    },
    [
      el("div", { class: "open-card-icon-badge" }, [icon("apparel"), icon("add", { class: "add-pattern-plus" })]),
      el("div", { class: "open-card-text" }, [
        title,
        tagline,
        el("span", { class: "open-card-filetypes" }, [t("Core.fileTypes")]),
        el("span", { class: "open-card-subtitle open-card-drop-hint" }, [t("Core.dropHint")]),
      ]),
    ],
  );

  const tabBar = el("div", { class: "card-tabbar" }, [
    createModeToggle(
      mode,
      (m) => {
        mode = m;
        saveOpenCardMode(m);
        applyMode();
      },
      { labels: true, ariaLabel: t("Core.openIn") },
    ),
  ]);

  const card = el(
    "div",
    {
      class: `recent-card open-card add-pattern-card ${hero ? "is-hero" : ""}`,
      ondragover: (e: DragEvent) => {
        e.preventDefault();
        e.stopPropagation();
        if (e.dataTransfer) e.dataTransfer.dropEffect = "copy";
        (e.currentTarget as HTMLElement).classList.add("is-dragover");
      },
      ondragleave: (e: DragEvent) => {
        e.preventDefault();
        e.stopPropagation();
        (e.currentTarget as HTMLElement).classList.remove("is-dragover");
      },
      ondrop: async (e: DragEvent) => {
        e.preventDefault();
        e.stopPropagation();
        (e.currentTarget as HTMLElement).classList.remove("is-dragover");
        document.querySelector(".view-load")?.classList.remove("drag-active");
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
          } catch {}
        }
        if (file) {
          invalidateLoadViewCache();
          await openFileWithMode(file, mode, { handle: droppedHandle });
        }
      },
    },
    [tabBar, body],
  );

  function applyMode() {
    card.classList.toggle("is-mode-edit", mode === "edit");
    card.classList.toggle("is-mode-project", mode === "project");
    tagline.textContent = mode === "edit" ? t("Core.openEditTagline") : t("Core.openProjectTagline");
    title.textContent = mode === "edit" ? t("Core.editPattern") : t("Core.projectPattern");
    body.setAttribute("aria-label", title.textContent);
  }
  applyMode();

  return card;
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

  // The mode the card opens in: set by its switch, remembered per pattern.
  let currentMode = getPatternLastMode(file.id);

  const openInMode = async (mode: PatternMode) => {
    const currentViewLoad = document.querySelector(".view-load");
    if (currentViewLoad) {
      lastScrollTop = currentViewLoad.scrollTop;
    }
    if (!isSelected) {
      const ok = await selectCard();
      if (!ok) return;
    }
    void openPatternMode(mode);
  };

  // Closes the pattern tab. Its saved file on disk isn't touched.
  const removeIcon = icon("close");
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
      cardEl.classList.add("is-finishing");
      await new Promise((r) => setTimeout(r, 200));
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
    [removeIcon],
  );

  const loadingOverlay = isFetching 
    ? el("div", { 
        style: "position: absolute; inset: 0; display: grid; place-content: center; background: var(--bg-header); opacity: 0.7; z-index: 100; border-radius: inherit; animation: pulse 1.5s infinite ease-in-out;"
      }, [
        spinner({ style: "font-size: 4rem;" })
      ])
    : "";

  let menuEl: HTMLElement | null = null;
  const closeMenu = () => {
    if (menuEl) {
      menuEl.remove();
      menuEl = null;
      document.removeEventListener("click", closeMenu);
    }
  };

  const loadProjectSvg = async (): Promise<string | null> => {
    if (isSelected && state.currentSvg) return state.currentSvg;
    const loaded = await getProjectWithContent(file.id);
    if (!loaded) return null;
    return new TextDecoder().decode(loaded.data);
  };

  const menuBtn = el(
    "button",
    {
      type: "button",
      class: "btn-ghost icon-only btn-card-menu",
      title: t("Core.patternOptions"),
      "aria-label": t("Core.patternOptions"),
      onclick: (e: Event) => {
        e.stopPropagation();
        if (menuEl) {
          closeMenu();
          return;
        }
        // Close any other open card menu
        document.querySelectorAll(".card-menu-popover").forEach((n) => n.remove());
        menuEl = el("div", {
          class: "card-menu-popover",
          onclick: (ev: Event) => ev.stopPropagation(),
        }, [
          el("button", {
            type: "button",
            class: "card-menu-item",
            onclick: async () => {
              closeMenu();
              const svgText = await loadProjectSvg();
              if (!svgText) return;
              const blob = new Blob([svgText], { type: "image/svg+xml" });
              const url = URL.createObjectURL(blob);
              const a = document.createElement("a");
              a.href = url;
              a.download = file.name.toLowerCase().endsWith(".svg") ? file.name : `${formatPatternName(file.name)}.svg`;
              a.click();
              setTimeout(() => URL.revokeObjectURL(url), 1000);
            },
          }, [
            icon("download"),
            el("span", {}, [t("Common.download")]),
          ]),
          el("button", {
            type: "button",
            class: "card-menu-item",
            onclick: async () => {
              closeMenu();
              const svgText = await loadProjectSvg();
              if (!svgText) return;
              const { exportSvgContent } = await import("@/lib/pdf-export");
              await exportSvgContent(svgText, "pdf", formatPatternName(file.name));
            },
          }, [
            icon("print"),
            el("span", {}, [t("Common.print")]),
          ]),
        ]);
        cardEl.appendChild(menuEl);
        setTimeout(() => document.addEventListener("click", closeMenu, { once: true }), 0);
      },
    },
    [icon("more_horiz")],
  );

  const modeToggle = createModeToggle(
    currentMode,
    (m) => {
      // Like the rail: a tap opens the pattern in the other mode.
      currentMode = m;
      setPatternLastMode(file.id, m);
      cardEl.classList.toggle("is-mode-edit", m === "edit");
      cardEl.classList.toggle("is-mode-project", m === "project");
      void openInMode(m);
    },
    { labels: false, ariaLabel: t("Core.openIn") },
  );

  cardEl = el(
    "div",
    {
      class: `recent-card is-mode-${currentMode} ${isSelected ? "is-selected " : ""}${isFetching ? "loading-card" : ""}`,
      "data-id": file.id,
      tabindex: "0",
      role: "button",
      "aria-label": formatPatternName(file.name),
      onclick: () => {
        void openInMode(currentMode);
      },
      onkeydown: (e: KeyboardEvent) => {
        if (e.target === e.currentTarget && (e.key === "Enter" || e.key === " ")) {
          e.preventDefault();
          void openInMode(currentMode);
        }
      },
    },
    [
      loadingOverlay,
      el("div", { class: "card-tabbar" }, [
        modeToggle,
        el("span", { class: "name card-tabbar-title" }, [formatPatternName(file.name)]),
        menuBtn,
        removeBtn,
      ]),
      el("div", { class: "thumbnail" }, [cardThumb]),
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
      // Drawing a big pattern holds up the page: stop once the library isn't on screen, and
      // draw the rest the next time it is.
      if (state.view !== "load") break;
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
    // A pattern may have been opened meanwhile: redrawing would rebuild its view for nothing.
    // The list stays stale, so it's read again, and the previews drawn, when the library's back.
    if (state.view !== "load") return;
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
      await openFileWithMode(file, defaultOpenMode(file.name), {
        handle: droppedHandle,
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

  const buildGrid = (files: ProjectRecord[]) => {
    const nodes: HTMLElement[] = [];

    // The patterns, after the Open a pattern card: 12 spots in all.
    nodes.push(...files.slice(0, MAX_RECENT_FILES).map((f) => renderCard(f)));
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
    const isEmpty = cachedRecentFiles.length === 0;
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
  const libraryActions = el("div", { class: "library-header-actions" }, renderLibraryActions());
  const libraryHeader = el("header", { class: "library-header" }, [
    menuBtn,
    showHeading ? renderRecentHeading() : el("div", { class: "library-header-spacer" }),
    libraryActions,
  ]);
  // Install turns into Open once the app is installed, and shows when the browser offers it.
  const stopChromeUpdates = state.onChromeChange(() => {
    libraryActions.replaceChildren(...renderLibraryActions());
  });

  viewLoad.append(libraryHeader, recentGridContainer, dropOverlay);

  // A pattern on its way in: the whole library says so, from the tap until its view takes over.
  const opening = openingName();
  if (opening !== null) {
    viewLoad.append(el("div", { class: "full-page-loader load-opening", role: "status", "aria-live": "polite" }, [
      spinner({ class: "spinner" }),
      el("div", { class: "loading-text" }, [openingText(opening)]),
    ]));
  }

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
      stopChromeUpdates();
      viewLoad.removeEventListener("scroll", onScroll);
      cancelAnimationFrame(scrollRaf);
    },
  };
}
