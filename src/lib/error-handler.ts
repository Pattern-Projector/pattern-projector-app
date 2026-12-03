import { state } from "@/state";
import { el } from "@/lib/dom";
import { t, tNode } from "@/lib/i18n";
import { createModal, alert as showAlert } from "@/components/modal";
import { renderButton } from "@/components/button";
import { pdfToSvgPages, scrambleSvg, scrambleSvgPages } from "@/lib/obfuscate";
import { downloadBlob } from "@/lib/pdf-export";
import { icon, setIcon } from "@/lib/icons";
import "@/lib/error-handler.css";

const ISSUES_URL = "https://github.com/Pattern-Projector/pattern-projector-app/issues/new";
const EMAIL = "courtney@patternprojector.com";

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

  const title = t("Core.errorModalTitle");

  const errorMessage = error?.message || (error instanceof Error ? error.message : String(error));
  const messageStr = `${errorMessage}\n\n${stackTrace}\n\nBrowser: ${navigator.userAgent}`;

  const copyIconSpan = icon("content_copy");

  const copyBtn = renderButton({
    variant: "ghost",
    iconOnly: true,
    className: "error-copy-btn",
    icon: copyIconSpan,
    title: t("Core.copyError"),
    ariaLabel: t("Core.copyError"),
    onclick: async () => {
      try {
        await navigator.clipboard.writeText(messageStr);
        setIcon(copyIconSpan, "check");
        setTimeout(() => setIcon(copyIconSpan, "content_copy"), 2000);
      } catch (err) {
        console.error("Failed to copy", err);
      }
    },
  });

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
    el("p", {}, tNode("Core.errorModalDescription", {
      github: (text) => el("a", { href: ISSUES_URL, target: "_blank", rel: "noopener" }, [text]),
      email: (text) => el("a", { href: `mailto:${EMAIL}` }, [text]),
    })),
    textAreaContainer
  ];

  const actions = [
    renderButton({
      variant: "ghost",
      text: t("Common.close"),
      onclick: () => {
        modal.close();
      },
    }),
    renderButton({
      variant: "primary",
      text: t("Core.reportIssue"),
      onclick: () => {
        window.open(ISSUES_URL, "_blank");
      },
    }),
  ];

  if (state.fileData || state.currentFileName || state.currentSvg) {
    actions.splice(1, 0, renderButton({
      variant: "primary",
      text: t("Core.downloadScrambled"),
      onclick: async () => {
        await downloadScrambledPattern();
      },
    }));
  }

  const modal = createModal({
    title,
    body: bodyContent,
    actions,
    className: "error-modal",
  });
}

async function downloadScrambledPattern() {
  let blob = state.fileData;
  if (!blob && state.currentProjectId) {
    try {
      const { getProjectWithContent } = await import("@/lib/storage");
      const found = await getProjectWithContent(state.currentProjectId);
      if (found) {
        blob = new File([found.data], found.record.name, {
          type: "image/svg+xml",
          lastModified: found.record.lastOpenedAt,
        });
      }
    } catch (e) {
      console.error("Failed to fetch recent file", e);
    }
  }

  if (!blob && !state.currentSvg) {
    showAlert(t("Core.emptyHint"));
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
           const scrambled = scrambleSvgPages(await pdfToSvgPages(blob));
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

