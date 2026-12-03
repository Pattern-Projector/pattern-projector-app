import { el } from "@/lib/dom";
import { t } from "@/lib/i18n";
import { spinner } from "@/lib/icons";
import * as Engine from "@/views/project/engine";
import type { ProjectViewState } from "./types";

/** The loader over the project view while a pattern is being drawn, or opened for projecting. */
export function createProjectLoader(opts: {
  vs: ProjectViewState;
  gridOverlay: HTMLElement;
  isLoadingTexture: () => boolean;
  /** Draws the overlays (grid, wrong side) the loader was hiding, once it's gone. */
  redraw: () => void;
}) {
  const { vs, gridOverlay } = opts;
  const text = el("div", { class: "loading-text" });
  const element = el("div", { class: "full-page-loader", role: "status", "aria-live": "polite", style: "display: none;" }, [
    spinner({ class: "spinner", style: "font-size: 3rem;" }),
    text,
  ]);
  let transitioning = false;
  // The grid overlay is hidden behind the loader; it's drawn again once the loader goes.
  let gridHidden = false;

  const update = () => {
    const openingProjection = vs.pendingProjection || transitioning;
    const shouldShow =
      openingProjection ||
      (!Engine.settings.isCalibrating && (vs.renderingFile !== "" || opts.isLoadingTexture()));
    element.style.display = shouldShow ? "flex" : "none";
    text.textContent = openingProjection ? t("Project.openingPattern") : t("Common.loading");
    if (openingProjection) {
      gridOverlay.style.display = "none";
      gridHidden = true;
    } else if (gridHidden) {
      gridHidden = false;
      opts.redraw();
    }
  };

  return {
    element,
    update,
    /** The pattern's being opened for projecting. */
    beginTransition: () => { transitioning = true; update(); },
    endTransition: () => { transitioning = false; update(); },
  };
}
