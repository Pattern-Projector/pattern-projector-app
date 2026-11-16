import { el } from "@/lib/dom";
import { t } from "@/lib/i18n";
import { icon } from "@/lib/icons";
import type { SaveStatusResult } from "@/lib/save-status";
import "./save-status.css";

type SaveStatusAction = "allow" | "save-as" | "replace" | "save-copy" | "save" | "download";

interface RenderSaveStatusOptions {
  status: SaveStatusResult;
  variant?: "chip" | "badge";
  onAction?: (action: SaveStatusAction) => void;
}

function formatExportTime(ts?: number): string {
  if (!ts) return "";
  try {
    return new Date(ts).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  } catch {
    return "";
  }
}

function getSaveStatusPresentation(status: SaveStatusResult): {
  text: string;
  tone: "clean" | "neutral" | "warn" | "danger";
  actions: Array<{ id: SaveStatusAction; label: string }>;
} {
  const name = status.fileName;
  switch (status.kind) {
    case "saved":
      return {
        text: t("Files.statusSaved").replace("{name}", name),
        tone: "clean",
        actions: [],
      };
    case "saving":
      return {
        text: t("Common.saving"),
        tone: "neutral",
        actions: [],
      };
    case "needs-permission":
      return {
        text: t("Files.statusNeedsPermission").replace("{name}", name),
        tone: "warn",
        actions: [{ id: "allow", label: t("Files.statusAllowSaving") }],
      };
    case "file-unavailable":
      return {
        text: t("Files.statusFileUnavailable").replace("{name}", name),
        tone: "warn",
        actions: [{ id: "save-as", label: t("Files.statusSaveAs") }],
      };
    case "file-changed":
      return {
        text: t("Files.statusFileChanged").replace("{name}", name),
        tone: "warn",
        actions: [
          { id: "replace", label: t("Files.replaceIt") },
          { id: "save-copy", label: t("Files.saveAsCopy") },
        ],
      };
    case "not-in-file":
      return {
        text: t("Files.statusNotInFile"),
        tone: "neutral",
        actions: [
          status.supportsFilePicker
            ? { id: "save", label: t("Files.statusSaveToFile") }
            : { id: "download", label: t("Files.downloadCopy") },
        ],
      };
    case "copy-downloaded":
      return {
        text: t("Files.statusCopyDownloaded").replace("{time}", formatExportTime(status.exportedAt)).trim(),
        tone: "clean",
        actions: [{ id: "download", label: t("Files.statusDownloadAgain") }],
      };
    case "changes-since-download":
      return {
        text: t("Files.statusChangesSinceDownload"),
        tone: "warn",
        actions: [{ id: "download", label: t("Files.downloadCopy") }],
      };
    case "not-saved":
      return {
        text: t("Files.statusNotSaved"),
        tone: "danger",
        actions: [{ id: "download", label: t("Files.statusDownloadNow") }],
      };
  }
}

export function renderSaveStatus(options: RenderSaveStatusOptions): HTMLElement {
  const { status, variant = "chip", onAction } = options;
  const pres = getSaveStatusPresentation(status);
  const tone = pres.tone;
  const isDangerBanner = status.kind === "not-saved" && variant === "chip";

  const iconEl =
    status.kind === "saved" || status.kind === "copy-downloaded"
      ? icon("check")
      : status.kind === "not-saved"
        ? icon("info")
        : null;

  const textEl = el("span", { class: "save-status-text" }, [pres.text]);

  const actionNodes: HTMLElement[] = [];
  if (variant === "chip" && onAction) {
    pres.actions.forEach((act, idx) => {
      if (idx > 0) {
        actionNodes.push(el("span", { class: "save-status-sep", "aria-hidden": "true" }, ["·"]));
      }
      actionNodes.push(
        el(
          "button",
          {
            type: "button",
            class: "save-status-action",
            onclick: (e: Event) => {
              e.stopPropagation();
              onAction(act.id);
            },
          },
          [act.label],
        ),
      );
    });
  }

  return el(
    "div",
    {
      class: `save-status save-status--${variant} save-status--${tone} ${isDangerBanner ? "save-status--banner" : ""}`.trim(),
      "data-status": status.kind,
      role: status.kind === "not-saved" ? "alert" : "status",
    },
    [iconEl, textEl, ...actionNodes].filter(Boolean) as HTMLElement[],
  );
}
