import { el } from "@/lib/dom";

import "./index.css";

export function renderWarningBanner(message: string, show: boolean, onEditScale: () => void) {
  // Use a long string to ensure it wraps/repeats
  const repeatText = Array(20).fill(message).join(" • ");

  return el("div", { class: "warning-banner-container", style: `display: ${show ? 'block' : 'none'};` }, [
    // Top
    el("div", { class: "warning-text warning-top" }, [repeatText]),
    // Bottom
    el("div", { class: "warning-text warning-bottom" }, [repeatText]),
    // Left
    el("div", { class: "warning-text warning-left" }, [repeatText]),
    // Right
    el("div", { class: "warning-text warning-right" }, [repeatText]),
  ]);
}
