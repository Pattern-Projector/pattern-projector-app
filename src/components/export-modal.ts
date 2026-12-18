import { t } from "@/lib/i18n";
import { el } from "@/lib/dom";
import { state } from "@/state";
import { createModal } from "@/components/modal";
import { renderButton } from "@/components/button";
import { renderDropdown } from "@/components/dropdown";
import { renderInput } from "@/components/input";
import type { PdfExportOptions, PdfPageSize, PdfTilingStyle, PdfOrientation } from "@/lib/pdf-export";

type ExportFormat = "pdf" | "svg";

interface ExportModalOptions {
  formats: ExportFormat[];
  defaultFormat?: ExportFormat;
  defaultNameSuffix?: string;
  /** The name the file is given before its suffix: the open pattern's when left out. */
  baseName?: string;
  /** Whether to offer loading the exported file as a new pattern. Shown when left out. */
  offerLoadAfter?: boolean;
  extraFields?: {
    stitch?: boolean;
    loadAfterExport?: boolean;
    pdfOptions?: PdfExportOptions;
  };
  onExport: (format: ExportFormat, fileName: string, extraData: { stitch: boolean, loadAfterExport: boolean, pdfOptions?: PdfExportOptions }) => void;
}

export function showExportModal(options: ExportModalOptions) {
  const baseName = options.baseName ?? state.currentFileName.replace(/\.[^/.]+$/, "");
  let exportName = baseName + (options.defaultNameSuffix ?? "-export");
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
        el("label", {}, [t("Export.filename")]),
        renderInput({
          type: "text",
          value: exportName,
          style: "width: 100%;",
          oninput: (e: any) => (exportName = e.target.value),
        }),
      ]),
      options.formats.length > 1 
        ? el("div", { class: "control-group" }, [
            el("label", {}, [t("Export.format")]),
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
            el("label", {}, [t("Export.format")]),
            el("span", { style: "color: var(--text-muted); font-size: 0.875rem;" }, [localFormat.toUpperCase()])
          ])
    ];

    if (localFormat === "pdf") {
      children.push(
        el("div", { class: "control-group" }, [
          el("label", {}, [t("Export.pageSize")]),
          renderDropdown(
            [
              { value: "a4", label: t("Export.a4") },
              { value: "letter", label: t("Export.letter") },
              { value: "a0", label: t("Export.a0") },
              { value: "all", label: t("Export.continuous") },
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
              el("label", {}, [t("Export.assemblyStyle")]),
              renderDropdown(
                [
                  { value: "trimless", label: t("Export.trimless") },
                  { value: "trim", label: t("Export.trim") },
                ],
                localTilingStyle,
                (val) => {
                  localTilingStyle = val as any;
                  renderContent();
                }
              )
            ]),
            el("div", { class: "control-group", style: "flex: 1;" }, [
              el("label", {}, [t("Export.orientation")]),
              renderDropdown(
                [
                  { value: "portrait", label: t("Export.portrait") },
                  { value: "landscape", label: t("Export.landscape") },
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
          t("SaveMenu.exportStitches"),
        ])
      );
    }

    if (options.offerLoadAfter !== false) children.push(
      el("label", { class: "checkbox-label" }, [
        el("input", {
          type: "checkbox",
          checked: loadAfterExport,
          onchange: (e: any) => (loadAfterExport = e.target.checked),
        }),
        t("Export.loadAfter"),
      ])
    );

    container.replaceChildren(...children);
  };

  renderContent();
  
  modal = createModal({
    title: t("SaveMenu.save"),
    body: container,
    actions: [
      renderButton({
        variant: "ghost",
        text: t("Common.close"),
        onclick: () => modal.close(),
      }),
      renderButton({
        variant: "primary",
        text: t("SaveMenu.save"),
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
      }),
    ]
  });
}
