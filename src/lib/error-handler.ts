import { state } from "@/state";
import { el } from "@/lib/dom";
import { t } from "@/lib/i18n";
import { createModal, alert as showAlert } from "@/components/modal";
import { scrambleSvg } from "@/lib/obfuscate";
import { downloadBlob } from "@/lib/pdf-export";

export function handleGlobalError(error: any) {
  if (!error) return;
  const errorDetails = [
    error?.message,
    error?.stack,
    error?.name,
    error?.reason?.message,
    error?.reason?.stack,
    error?.error?.message,
    error?.error?.stack,
    typeof error === "string" ? error : "",
    String(error)
  ].filter(Boolean).join(" ");

  if (
    errorDetails.includes("ResizeObserver") ||
    errorDetails.includes("Script error") ||
    errorDetails.includes("viewportDominantIFrame")
  ) {
    return;
  }

  console.error("Global Error Caught:", error);

  const stackTrace = error instanceof Error && error.stack ? error.stack : "";

  const title = t("Core.errorModalTitle") || "An unexpected error occurred";

  const errorMessage = error?.message || (error instanceof Error ? error.message : String(error));
  const messageStr = `${errorMessage}\n\n${stackTrace}\n\nBrowser: ${navigator.userAgent}`;

  const copyIconSpan = el("span", { class: "material-symbols-rounded" }, ["content_copy"]);

  const copyBtn = el("button", {
    class: "btn-ghost icon-only",
    title: t("Core.copyError") || "Copy Error",
    "aria-label": t("Core.copyError") || "Copy Error",
    style: "position: absolute; top: 8px; right: 8px;",
    onclick: async () => {
      try {
        await navigator.clipboard.writeText(messageStr);
        copyIconSpan.textContent = "check";
        setTimeout(() => { copyIconSpan.textContent = "content_copy"; }, 2000);
      } catch (err) {
        console.error("Failed to copy", err);
      }
    }
  }, [copyIconSpan]);

  const textAreaContainer = el("div", {
    style: "position: relative; width: 100%; margin-top: 10px;"
  }, [
    el("textarea", {
      class: "technical-input",
      readonly: "true",
      style: "width: 100%; height: 150px; resize: vertical; font-family: monospace; font-size: 12px; white-space: pre; padding-right: 40px;",
    }, [messageStr]),
    copyBtn
  ]);

  const bodyContent = [
    el("p", {}, [t("Core.errorModalDescription") || "Something went wrong! Please help fix it by copying the error below and attaching a scrambled pattern to a GitHub issue. Alternatively, you can email them to courtney@patternprojector.com."]),
    textAreaContainer
  ];

  const actions = [
    el("button", {
      class: "btn-ghost",
      onclick: () => {
        modal.close();
      }
    }, [t("General.close") || "Close"]),
    el("button", {
      class: "btn-primary",
      onclick: () => {
        window.open("https://github.com/Pattern-Projector/pattern-projector-app/issues/new", "_blank");
      }
    }, [t("Core.reportIssue") || "Report Issue"])
  ];

  if (state.fileData || state.currentFileName || state.currentSvg) {
    actions.splice(1, 0, el("button", {
      class: "btn-primary",
      style: "margin-right: 10px;",
      onclick: async () => {
        await downloadScrambledPattern();
      }
    }, [t("Core.downloadScrambled") || t("Core.downloadObfuscated") || "Save Scrambled Pattern"]));
  }

  const modal = createModal({
    title,
    body: bodyContent,
    actions,
  });
}

export async function downloadScrambledPattern() {
  let blob = state.fileData;
  if (!blob && state.currentFileName) {
    try {
        const { getAllRecentFiles, getFileById } = await import("@/lib/storage");
        const files = await getAllRecentFiles();
        const matched = files.find(f => f.name === state.currentFileName);
        if (matched) {
          const file = await getFileById(matched.id);
          if (file) {
            blob = file.data;
          }
        }
    } catch (e) {
        console.error("Failed to fetch recent file", e);
    }
  }

  if (!blob && !state.currentSvg) {
    showAlert(t("Core.emptyHint") || "No pattern open");
    return;
  }

  const fileType = blob?.type;
  const fileName = (blob as any)?.name || state.currentFileName || "pattern";

  if (fileType === "application/pdf") {
    if (state.currentSvg) {
      const scrambled = scrambleSvg(state.currentSvg);
      const newBlob = new Blob([scrambled], { type: "image/svg+xml" });
      downloadBlob(newBlob, `scrambled-${fileName.replace(/\.[^/.]+$/, "")}.svg`);
    } else {
      if (blob) {
         try {
           const { withDocument } = await import("@/worker/pdf-engine");
           const arrayBuffer = await blob.arrayBuffer();
           const svgString = await withDocument(arrayBuffer, "pdf", (doc) => doc.renderSvg(0, { enabledLayers: null }));
           const scrambled = scrambleSvg(svgString);
           const newBlob = new Blob([scrambled], { type: "image/svg+xml" });
           downloadBlob(newBlob, `scrambled-${fileName.replace(/\.[^/.]+$/, "")}.svg`);
         } catch (e) {
           console.error("Failed to parse PDF for obfuscation", e);
           downloadBlob(blob, `scrambled-${fileName.replace(/\.[^/.]+$/, "")}.pdf`);
         }
      }
    }
  } else if (fileType === "image/svg+xml" || fileName.endsWith(".svg")) {
    if (blob) {
        const text = await blob.text();
        const scrambled = scrambleSvg(text);
        const newBlob = new Blob([scrambled], { type: "image/svg+xml" });
        downloadBlob(newBlob, `scrambled-${fileName.replace(/\.[^/.]+$/, "")}.svg`);
    } else if (state.currentSvg) {
        const scrambled = scrambleSvg(state.currentSvg);
        const newBlob = new Blob([scrambled], { type: "image/svg+xml" });
        downloadBlob(newBlob, `scrambled-${fileName.replace(/\.[^/.]+$/, "")}.svg`);
    }
  } else {
    if (blob) {
        downloadBlob(blob, `scrambled-${fileName.replace(/\.[^/.]+$/, "")}.bin`);
    }
  }
}

export const downloadObfuscatedPattern = downloadScrambledPattern;
