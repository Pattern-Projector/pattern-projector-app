import { t } from "@/lib/i18n";
import { el } from "@/lib/dom";
import { state } from "@/state";
import { createModal } from "@/components/modal";
import { renderDropdown } from "@/components/dropdown";
import type { PdfExportOptions, PdfPageSize, PdfTilingStyle, PdfOrientation } from "@/lib/pdf-export";

export type ExportFormat = "pdf" | "svg";

export interface ExportModalOptions {
  formats: ExportFormat[];
  defaultFormat?: ExportFormat;
  defaultNameSuffix?: string;
  extraFields?: {
    stitch?: boolean;
    loadAfterExport?: boolean;
    pdfOptions?: PdfExportOptions;
  };
  onExport: (format: ExportFormat, fileName: string, extraData: { stitch: boolean, loadAfterExport: boolean, pdfOptions?: PdfExportOptions }) => void;
}

export function showExportModal(options: ExportModalOptions) {
  const baseName = state.currentFileName.replace(/\.[^/.]+$/, "");
  let exportName = baseName + (options.defaultNameSuffix || "-export");
  let localFormat = options.defaultFormat || options.formats[0];
  
  let localStitch = options.extraFields?.stitch ?? false;
  let loadAfterExport = options.extraFields?.loadAfterExport ?? false;

  let localPageSize: PdfPageSize = options.extraFields?.pdfOptions?.pageSize || "a4";
  let localTilingStyle: PdfTilingStyle = options.extraFields?.pdfOptions?.tilingStyle || "trimless";
  let localOrientation: PdfOrientation = options.extraFields?.pdfOptions?.orientation || "portrait";

  const container = el("div", { style: "display: flex; flex-direction: column; gap: 1.5rem;" });
  let modal: { close: () => void };

  const renderContent = () => {
    const children: HTMLElement[] = [
      el("div", { class: "control-group" }, [
        el("label", {}, ["Filename"]),
        el("input", {
          type: "text",
          value: exportName,
          class: "technical-input",
          style: "width: 100%;",
          oninput: (e: any) => (exportName = e.target.value),
        }),
      ]),
      options.formats.length > 1 
        ? el("div", { class: "control-group" }, [
            el("label", {}, ["Format"]),
            renderDropdown(
              options.formats.map(f => ({ value: f, label: f.toUpperCase() })),
              localFormat,
              (val) => {
                localFormat = val as any;
                renderContent();
              },
            ),
          ])
        : el("div", { class: "control-group" }, [
            el("label", {}, ["Format"]),
            el("span", { style: "color: var(--text-muted); font-size: 0.875rem;" }, [localFormat.toUpperCase()])
          ])
    ];

    if (localFormat === "pdf") {
      children.push(
        el("div", { class: "control-group" }, [
          el("label", {}, ["Page Size"]),
          renderDropdown(
            [
              { value: "a4", label: "A4 (210 × 297 mm)" },
              { value: "letter", label: "US Letter (8.5 × 11 in)" },
              { value: "a0", label: "A0 (841 × 1189 mm)" },
              { value: "all", label: "Continuous / Untiled" },
            ],
            localPageSize,
            (val) => {
              localPageSize = val as any;
              renderContent();
            }
          )
        ])
      );

      if (localPageSize !== "all") {
        children.push(
          el("div", { style: "display: flex; gap: 1rem;" }, [
            el("div", { class: "control-group", style: "flex: 1;" }, [
              el("label", {}, ["Assembly Style"]),
              renderDropdown(
                [
                  { value: "trimless", label: "Trimless (Overlap)" },
                  { value: "trim", label: "Trim (Cut Margins)" },
                ],
                localTilingStyle,
                (val) => {
                  localTilingStyle = val as any;
                  renderContent();
                }
              )
            ]),
            el("div", { class: "control-group", style: "flex: 1;" }, [
              el("label", {}, ["Orientation"]),
              renderDropdown(
                [
                  { value: "portrait", label: "Portrait" },
                  { value: "landscape", label: "Landscape" },
                ],
                localOrientation,
                (val) => {
                  localOrientation = val as any;
                  renderContent();
                }
              )
            ])
          ])
        );
      }
    }

    if (options.extraFields?.stitch !== undefined) {
      children.push(
        el("label", { class: "checkbox-label" }, [
          el("input", {
            type: "checkbox",
            checked: localStitch,
            onchange: (e: any) => (localStitch = e.target.checked),
          }),
          t("SaveMenu.exportStitches") || "Export Stitches",
        ])
      );
    }

    children.push(
      el("label", { class: "checkbox-label" }, [
        el("input", {
          type: "checkbox",
          checked: loadAfterExport,
          onchange: (e: any) => (loadAfterExport = e.target.checked),
        }),
        "Load after export",
      ])
    );

    container.replaceChildren(...children);
  };

  renderContent();
  
  modal = createModal({
    title: t("SaveMenu.save") || "Export",
    body: container,
    actions: [
      el("button", { class: "btn-ghost", onclick: () => modal.close() }, [
        t("General.close") || "Close",
      ]),
      el(
        "button",
        {
          class: "btn-primary",
          onclick: () => {
            options.onExport(localFormat, exportName, {
              stitch: localStitch,
              loadAfterExport: loadAfterExport,
              pdfOptions: localFormat === "pdf" ? {
                pageSize: localPageSize,
                tilingStyle: localTilingStyle,
                orientation: localOrientation
              } : undefined
            });
            modal.close();
          },
        },
        [t("SaveMenu.save") || "Export"],
      ),
    ]
  });
}
