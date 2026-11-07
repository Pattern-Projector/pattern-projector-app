/**
 * The edit view's own panel, in a drawer from the right (like the menu, from the left): the
 * pattern's pieces, the history, and downloading the edited pattern. The canvas stays usable
 * while it's open.
 */
import { el } from "@/lib/dom";
import { t } from "@/lib/i18n";
import { confirm } from "@/components/modal";
import { showExportModal } from "@/components/export-modal";
import * as Engine from "@/views/edit/engine";
import { renderStepper } from "@/components/stepper";
import { renderSegmentedControl } from "@/components/segmented-control";
import "@/components/stepper/index.css";

export interface DrawerActions {
  close: () => void;
  /** Redraws the drawer, rail and toolbar. */
  refresh: () => void;
  refreshCanvas: () => void;
  fit: () => void;
  /** Laying the pieces out on the fabric is a tool on the canvas. */
  layOut?: () => void;
}

function sectionTitle(text: string, extra: HTMLElement[] = []) {
  return el("div", { class: "edit-drawer-section-title" }, [
    el("span", { class: "menu-section-title" }, [text]),
    ...(extra.length ? [el("div", { class: "edit-drawer-section-actions" }, extra)] : []),
  ]);
}

function smallButton(icon: string, title: string, onclick: (e: Event) => void, extraClass = "") {
  return el("button", {
    class: `btn-ghost icon-only edit-row-btn ${extraClass}`.trim(),
    title,
    onclick: (e: Event) => {
      e.stopPropagation();
      onclick(e);
    },
  }, [el("span", { class: "material-symbols-rounded" }, [icon])]);
}

function pieceLayers(): paper.Layer[] {
  return Engine.paperScope?.project?.layers.filter((l) => l.name !== "Background") ?? [];
}

/** Pieces: each piece (a layer of the pattern) to pick, show or hide, rename and delete. */
function renderPieces(actions: DrawerActions): HTMLElement[] {
  const fileInput = el("input", { type: "file", accept: ".svg,image/svg+xml", style: "display: none" }) as HTMLInputElement;
  fileInput.onchange = async () => {
    const file = fileInput.files?.[0];
    fileInput.value = "";
    if (!file) return;
    try {
      await importSvgAsPiece(file);
      actions.refresh();
      actions.refreshCanvas();
      actions.fit();
    } catch (err) {
      console.error("Couldn't add the SVG", err);
    }
  };

  const addPiece = () => {
    if (!Engine.paperScope?.project) return;
    Engine.pushHistory(t("Edit.historyAddPiece"));
    const layer = new Engine.paperScope.Layer();
    layer.name = `${t("Edit.piece")} ${pieceLayers().length}`;
    layer.activate();
    Engine.settings.activeLayerName = layer.name;
    Engine.saveSettings();
    actions.refresh();
  };

  const layers = [...pieceLayers()].reverse(); // the top one first
  const active = Engine.getActiveLayer();
  const rows = layers.map((layer, i) => {
    const isActive = layer === active;
    const visible = Engine.isLayerVisible(layer);
    const name = layer.name || `${t("Edit.piece")} ${layers.length - i}`;
    const nameEl = el("span", { class: "edit-piece-name" }, [name]);

    const rename = () => {
      const input = el("input", { type: "text", class: "edit-piece-rename", value: name, "aria-label": t("Edit.rename") }) as HTMLInputElement;
      let done = false;
      const commit = (keep: boolean) => {
        if (done) return;
        done = true;
        const next = input.value.trim();
        if (keep && next && next !== layer.name) {
          Engine.pushHistory(t("Edit.historyRename"));
          const old = layer.name;
          layer.name = next;
          if (layer === Engine.getActiveLayer()) Engine.settings.activeLayerName = next;
          if (Engine.settings.hiddenLayerNames) {
            Engine.settings.hiddenLayerNames = Engine.settings.hiddenLayerNames.map((n) => (n === old ? next : n));
          }
          Engine.saveSettings();
        }
        actions.refresh();
      };
      input.onblur = () => commit(true);
      input.onkeydown = (e) => {
        e.stopPropagation();
        if (e.key === "Enter") commit(true);
        else if (e.key === "Escape") commit(false);
      };
      input.onclick = (e) => e.stopPropagation();
      nameEl.replaceWith(input);
      input.focus();
      input.select();
    };
    // Double-click, or press and hold on a touch screen, to rename.
    nameEl.ondblclick = (e) => {
      e.stopPropagation();
      rename();
    };
    let holdTimer: number | null = null;
    nameEl.onpointerdown = (e) => {
      if (e.pointerType !== "mouse") holdTimer = window.setTimeout(rename, 500);
    };
    nameEl.onpointerup = nameEl.onpointercancel = nameEl.onpointerleave = () => {
      if (holdTimer !== null) clearTimeout(holdTimer);
      holdTimer = null;
    };

    return el("div", {
      class: `menu-item edit-piece ${isActive ? "active" : ""} ${visible ? "" : "is-hidden"}`.trim(),
      role: "button",
      tabindex: "0",
      title: isActive ? t("Edit.activePiece") : t("Edit.pickPiece"),
      "aria-pressed": String(isActive),
      onclick: () => {
        if (layer === Engine.getActiveLayer()) return;
        layer.activate();
        Engine.settings.activeLayerName = layer.name;
        Engine.saveSettings();
        actions.refresh();
        actions.refreshCanvas();
      },
      onkeydown: (e: KeyboardEvent) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          (e.currentTarget as HTMLElement).click();
        } else if (e.key === "F2") {
          rename();
        }
      },
    }, [
      el("span", { class: "material-symbols-rounded" }, ["layers"]),
      nameEl,
      smallButton(visible ? "visibility" : "visibility_off", visible ? t("Edit.hidePiece") : t("Edit.showPiece"), () => {
        Engine.setLayerVisible(layer, !visible);
        actions.refresh();
        actions.refreshCanvas();
      }),
      smallButton("delete", t("Edit.deletePiece"), async () => {
        if (!(await confirm(t("Edit.confirmDeletePiece").replace("{name}", name)))) return;
        Engine.pushHistory(t("Edit.historyDeletePiece"));
        layer.remove();
        if (Engine.settings.activeLayerName === name) Engine.settings.activeLayerName = pieceLayers()[0]?.name;
        Engine.saveSettings();
        actions.refresh();
        actions.refreshCanvas();
      }, "danger"),
    ]);
  });

  return [
    sectionTitle(t("Edit.pieces"), [
      smallButton("add", t("Edit.addPiece"), addPiece),
      smallButton("upload_file", t("Edit.importSvg"), () => fileInput.click()),
    ]),
    el("div", { class: "edit-pieces" }, rows.length ? rows : [el("p", { class: "edit-drawer-empty" }, [t("Edit.noPieces")])]),
    fileInput,
  ];
}

/** History: every change, newest first; pick one to go back (or forward) to it. */
function renderHistory(actions: DrawerActions): HTMLElement[] {
  const entries = Engine.getHistoryList().slice().reverse();
  return [
    sectionTitle(t("Edit.history")),
    el("div", { class: "edit-history" }, entries.map((entry) =>
      el("button", {
        class: `menu-item edit-history-item ${entry.isCurrent ? "active" : ""}`.trim(),
        "aria-current": entry.isCurrent ? "step" : undefined,
        onclick: () => {
          if (Engine.goToHistoryIndex(entry.index)) {
            actions.refresh();
            actions.refreshCanvas();
          }
        },
      }, [el("span", { class: "material-symbols-rounded" }, [entry.isCurrent ? "check" : "history"]), entry.label]),
    )),
  ];
}

/**
 * Fabric: its size (none: no fabric shown), which way the grain runs and whether it has a nap,
 * and laying the pieces out on it.
 */
function renderFabric(actions: DrawerActions): HTMLElement[] {
  const fab = Engine.settings.fabricDimensions;
  const unit: "in" | "cm" = fab.unit === "cm" ? "cm" : "in";
  const change = (fn: () => void) => {
    Engine.pushHistory(t("Edit.historyFabric"));
    fn();
    Engine.saveSettings();
    actions.refresh();
    actions.refreshCanvas();
  };
  const toggleUnit = () =>
    change(() => {
      const next = unit === "in" ? "cm" : "in";
      const factor = next === "cm" ? 2.54 : 1 / 2.54;
      fab.width = Math.round(fab.width * factor * 10) / 10;
      fab.length = Math.round(fab.length * factor * 10) / 10;
      if (fab.gap !== undefined) fab.gap = Math.round(fab.gap * factor * 100) / 100;
      fab.unit = next;
    });
  const size = (which: "width" | "length") => {
    const stepper = renderStepper(fab[which] || 0, 0, null, (val) => change(() => {
      fab[which] = val;
    }), unit === "cm" ? 5 : 1, false, undefined, { unit, onToggleUnit: toggleUnit });
    stepper.querySelector("input")?.setAttribute("aria-label", which === "width" ? t("Edit.fabricWidth") : t("Edit.fabricLength"));
    return el("div", { class: "edit-drawer-field" }, [
      el("label", {}, [which === "width" ? t("Edit.fabricWidthLabel") : t("Edit.fabricLengthLabel")]),
      stepper,
    ]);
  };
  const hasFabric = fab.width > 0 && fab.length > 0;
  return [
    sectionTitle(t("Edit.fabric")),
    el("div", { class: "edit-drawer-fields" }, [size("width"), size("length")]),
    ...(hasFabric
      ? [
          el("div", { class: "edit-drawer-field" }, [
            el("label", {}, [t("Edit.crossGrain")]),
            renderSegmentedControl<"width" | "length">({
              options: [
                { value: "width", label: t("Edit.crossGrainWidth") },
                { value: "length", label: t("Edit.crossGrainLength") },
              ],
              value: fab.crossGrainAxis === "length" ? "length" : "width",
              onChange: (axis) => change(() => {
                fab.crossGrainAxis = axis;
              }),
              ariaLabel: t("Edit.crossGrain"),
              fill: true,
            }),
          ]),
          el("button", {
            class: `menu-item edit-fabric-nap ${fab.directional ? "active" : ""}`.trim(),
            "aria-pressed": String(!!fab.directional),
            title: t("Edit.napTitle"),
            onclick: () => change(() => {
              fab.directional = !fab.directional;
            }),
          }, [el("span", { class: "material-symbols-rounded" }, ["south"]), t("Edit.nap")]),
          el("button", {
            class: `menu-item edit-lay-out ${Engine.settings.activeTool === "layout" ? "active" : ""}`.trim(),
            onclick: () => actions.layOut?.(),
          }, [el("span", { class: "material-symbols-rounded" }, ["auto_awesome_mosaic"]), t("Edit.layOut")]),
        ]
      : [el("p", { class: "edit-drawer-empty" }, [t("Edit.noFabric")])]),
  ];
}

/** Download: the edited pattern as an SVG, or a PDF to print. */
function renderDownload(): HTMLElement[] {
  const download = (format: "svg" | "pdf") =>
    showExportModal({
      formats: ["svg", "pdf"],
      defaultFormat: format,
      defaultNameSuffix: "-edited",
      onExport: async (fmt, name, extra) => {
        const svg = Engine.exportSVG();
        const { exportSvgContent } = await import("@/lib/pdf-export");
        await exportSvgContent(svg, fmt, name, extra.loadAfterExport, extra.pdfOptions);
      },
    });
  return [
    sectionTitle(t("Edit.download")),
    el("button", { class: "menu-item", onclick: () => download("svg") }, [el("span", { class: "material-symbols-rounded" }, ["description"]), t("Edit.downloadSvg")]),
    el("button", { class: "menu-item", onclick: () => download("pdf") }, [el("span", { class: "material-symbols-rounded" }, ["picture_as_pdf"]), t("Edit.downloadPdf")]),
  ];
}

export function renderEditDrawer(actions: DrawerActions): HTMLElement {
  return el("aside", { class: "edit-drawer", "aria-label": t("Edit.pieces") }, [
    el("div", { class: "sidebar-header edit-drawer-header" }, [
      el("h2", {}, [t("Edit.pattern")]),
      el("button", { class: "btn-ghost icon-only edit-drawer-close", title: t("Edit.closeDrawer"), onclick: actions.close }, [
        el("span", { class: "material-symbols-rounded" }, ["close"]),
      ]),
    ]),
    el("div", { class: "sidebar-content edit-drawer-content" }, [
      ...renderPieces(actions),
      ...renderFabric(actions),
      ...renderHistory(actions),
      ...renderDownload(),
    ]),
  ]);
}

/** Adds an SVG file as a new piece, at its own size. */
async function importSvgAsPiece(file: File): Promise<void> {
  const scope = Engine.paperScope;
  if (!scope?.project) return;
  const svgText = await file.text();
  const { svg: prepared, wPx, hPx, viewBoxStr } = Engine.prepareSvgForPaperImport(svgText);
  const { inlineStyles } = await import("@/worker/svg-processor");
  const finalSvg = inlineStyles(prepared);
  Engine.pushHistory(t("Edit.historyImport"));
  const empty = scope.project.layers.find(
    (l) => l.name !== "Background" && l.children.filter((c) => c.name !== "fabricBoundary" && !c.data?.isHelper).length === 0,
  );
  const layer = empty || new scope.Layer();
  layer.name = file.name;
  layer.activate();
  await new Promise<void>((resolve, reject) => {
    scope.project.importSVG(finalSvg, {
      onLoad: (item: paper.Item) => {
        if (!item) return resolve();
        // Its own size: from its width and height, or (in points) its viewBox.
        const vb = viewBoxStr ? viewBoxStr.split(/\s+/).map(parseFloat) : null;
        const sx = wPx && item.bounds.width > 0 ? wPx / item.bounds.width : vb && vb[2] > 0 ? ((vb[2] / 72) * 96) / item.bounds.width : 1;
        const sy = hPx && item.bounds.height > 0 ? hPx / item.bounds.height : vb && vb[3] > 0 ? ((vb[3] / 72) * 96) / item.bounds.height : 1;
        const scale = Math.min(sx, sy);
        if (scale > 0 && Math.abs(scale - 1) > 0.001) item.scale(scale, new scope.Point(0, 0));
        // No clipping masks; outlines only.
        item.getItems({ match: (i: paper.Item) => i.clipMask }).forEach((c: paper.Item) => {
          if (c.parent) (c.parent as any).clipped = false;
          c.remove();
        });
        item.getItems({ match: () => true }).forEach((p: paper.Item) => {
          if (p.className === "Path" || p.className === "CompoundPath" || p.className === "Shape") {
            if (!p.strokeColor && !p.fillColor) {
              p.remove();
              return;
            }
            p.strokeScaling = false;
            if (p.strokeColor) p.strokeWidth = 1;
          }
        });
        const fab = Engine.settings.fabricDimensions;
        if (fab.width > 0 && fab.length > 0) item.position = new scope.Point((fab.width * 96) / 2, (fab.length * 96) / 2);
        Engine.unpackImportedSvgLayers(item, file.name);
        Engine.saveSettings();
        scope.view.update();
        resolve();
      },
      onError: (err: unknown) => reject(err),
    });
  });
}
