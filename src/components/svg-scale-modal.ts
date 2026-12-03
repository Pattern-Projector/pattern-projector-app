import { renderButton } from "@/components/button";
import { renderInput } from "@/components/input";
import { el } from "@/lib/dom";
import { icon } from "@/lib/icons";
import { t } from "@/lib/i18n";
import { findShortcut, withShortcut } from "@/lib/shortcuts";
import { setupWorkspaceGestures, applyWorkspaceZoom } from "@/lib/workspace";
import { state } from "@/state";
import { COMMON_PER_INCH, setSvgPerInch, svgSizeInInches, type PerInchGuess } from "@/lib/svg-scale";
import "@/components/svg-scale-modal.css";

/** The pattern's size at so many units per inch, in the person's units. */
function sizeLabel(svg: string, perInch: number): string {
  const size = svgSizeInInches(svg, perInch);
  if (!size) return "";
  const cm = state.unit === "cm";
  const show = (inches: number) => String(+(cm ? inches * 2.54 : inches).toFixed(1));
  return t(cm ? "SvgScale.sizeCm" : "SvgScale.sizeIn").replace("{w}", show(size.w)).replace("{h}", show(size.h));
}

/** Why an option might be right, shown under its size. */
function optionNote(perInch: number, guess: PerInchGuess): string {
  if (perInch === guess.perInch && guess.reason !== "standard") return t(`SvgScale.reason.${guess.reason}`);
  return t(perInch === 96 ? "SvgScale.reason.standard" : "SvgScale.reason.usual72");
}

/** Pixels to an inch on screen at 100%. */
const CSS_PX_PER_INCH = 96;
/** The room left round the pattern when it's fitted to the screen. */
const FIT_MARGIN = 48;

/**
 * Asks how big an SVG pattern is when the file doesn't say, as units per inch. The pattern is
 * drawn over a grid at each size, to check against, like the calibration grid in photo import:
 * drag to move it and pinch or scroll to zoom. The panel can be dragged out of the way.
 * Pressing Escape keeps the suggested size.
 */
export function askSvgPerInch(svg: string, guess: PerInchGuess): Promise<number> {
  return new Promise((resolve) => {
    let perInch = guess.perInch;
    let settled = false;
    let previewUrl = "";

    // ---- The workspace: the grid, and the pattern on it. ----
    const view = { panX: 0, panY: 0, zoomScale: 1, isPanning: false };
    const gridUnitPx = state.unit === "cm" ? CSS_PX_PER_INCH / 2.54 : CSS_PX_PER_INCH;

    const picture = el("img", { class: "svg-scale-picture", alt: "", draggable: "false" }) as HTMLImageElement;
    const stage = el("div", { class: "svg-scale-stage" }, [picture]);
    const overlay = el("div", { class: "svg-scale-overlay" }, [stage]);

    const updateTransform = () => {
      picture.style.transform = `translate(${view.panX}px, ${view.panY}px) scale(${view.zoomScale})`;
      const cell = gridUnitPx * view.zoomScale;
      stage.style.setProperty("--grid-cell", `${cell}px`);
      stage.style.setProperty("--grid-x", `${view.panX}px`);
      stage.style.setProperty("--grid-y", `${view.panY}px`);
    };

    /** The pattern at this size, in the whole of the stage. */
    const fit = () => {
      const size = svgSizeInInches(svg, perInch);
      const box = stage.getBoundingClientRect();
      if (!size || box.width === 0) return;
      const w = size.w * CSS_PX_PER_INCH;
      const h = size.h * CSS_PX_PER_INCH;
      const zoom = Math.min((box.width - FIT_MARGIN * 2) / w, (box.height - FIT_MARGIN * 2) / h, 1);
      view.zoomScale = Math.max(zoom, 0.05);
      view.panX = (box.width - w * view.zoomScale) / 2;
      view.panY = (box.height - h * view.zoomScale) / 2;
      updateTransform();
    };

    /** Draws the pattern at the size picked. It keeps its place on screen by its top left corner. */
    const showAt = (next: number) => {
      perInch = next;
      const size = svgSizeInInches(svg, perInch);
      if (previewUrl) URL.revokeObjectURL(previewUrl);
      previewUrl = URL.createObjectURL(new Blob([setSvgPerInch(svg, perInch)], { type: "image/svg+xml" }));
      picture.src = previewUrl;
      if (size) {
        picture.style.width = `${size.w * CSS_PX_PER_INCH}px`;
        picture.style.height = `${size.h * CSS_PX_PER_INCH}px`;
      }
      options.forEach((btn) => {
        const on = Number(btn.getAttribute("data-per-inch")) === perInch;
        btn.classList.toggle("ui-btn--primary", on);
        btn.classList.toggle("ui-btn--ghost", !on);
        btn.setAttribute("aria-pressed", String(on));
      });
    };

    const gestureDeps = { workspace: stage, getState: () => view, updateTransform };
    const stopGestures = setupWorkspaceGestures(gestureDeps);
    const zoomAtCenter = (factor: number) => {
      const box = stage.getBoundingClientRect();
      applyWorkspaceZoom(gestureDeps, factor, box.width / 2, box.height / 2);
    };

    const finish = (value: number) => {
      if (settled) return;
      settled = true;
      stopGestures();
      document.removeEventListener("keydown", onKeyDown);
      if (previewUrl) URL.revokeObjectURL(previewUrl);
      overlay.remove();
      resolve(value);
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        finish(guess.perInch);
        return;
      }
      if ((e.target as HTMLElement | null)?.tagName === "INPUT") return;
      const shortcut = findShortcut(e, "import");
      if (shortcut === "zoomIn") zoomAtCenter(1.25);
      else if (shortcut === "zoomOut") zoomAtCenter(0.8);
      else if (shortcut === "fit") fit();
      else return;
      e.preventDefault();
    };
    document.addEventListener("keydown", onKeyDown);

    // ---- The panel, which can be moved out of the way. ----
    const options = COMMON_PER_INCH.map((n) => {
      const btn = renderButton({
        variant: "ghost",
        className: "svg-scale-option",
        onclick: () => {
          otherInput.value = "";
          showAt(n);
        },
      });
      btn.setAttribute("data-per-inch", String(n));
      btn.append(
        el("strong", {}, [sizeLabel(svg, n)]),
        el("span", { class: "svg-scale-note" }, [t("SvgScale.dpi").replace("{n}", String(n)) + " · " + optionNote(n, guess)]),
      );
      return btn;
    });

    const otherInput = renderInput({
      type: "number",
      min: "1",
      step: "any",
      inputmode: "decimal",
      ariaLabel: t("SvgScale.otherDpi"),
      oninput: () => {
        const n = parseFloat(otherInput.value);
        if (n > 0 && Number.isFinite(n)) showAt(n);
      },
      onkeydown: (e: KeyboardEvent) => {
        if (e.key === "Enter") finish(perInch);
      },
    });

    const handle = el("div", { class: "svg-scale-handle" }, [
      icon("drag_handle"),
      el("h2", {}, [t("SvgScale.title")]),
    ]);
    const panel = el("div", { class: "svg-scale-panel" }, [
      handle,
      el("p", {}, [t("SvgScale.body")]),
      el("div", { class: "svg-scale-options" }, options),
      el("label", { class: "svg-scale-other" }, [el("span", {}, [t("SvgScale.otherDpi")]), otherInput]),
      el("div", { class: "svg-scale-actions" }, [
        el("div", { class: "svg-scale-zoom" }, [
          renderButton({ variant: "ghost", iconOnly: true, icon: "zoom_out", title: t("Header.zoomOut"), ariaLabel: t("Header.zoomOut"), onclick: () => zoomAtCenter(0.8) }),
          renderButton({ variant: "ghost", iconOnly: true, icon: "zoom_in", title: withShortcut(t("Shortcuts.zoomIn"), "zoomIn"), ariaLabel: t("Shortcuts.zoomIn"), onclick: () => zoomAtCenter(1.25) }),
          renderButton({ variant: "ghost", iconOnly: true, icon: "fit_screen", title: withShortcut(t("Shortcuts.fit"), "fit"), ariaLabel: t("Shortcuts.fit"), onclick: fit }),
        ]),
        renderButton({ variant: "primary", text: t("SvgScale.use"), onclick: () => finish(perInch) }),
      ]),
    ]);
    overlay.append(panel);

    // Drag the panel by its heading, and keep it on screen.
    handle.addEventListener("pointerdown", (e) => {
      const from = { x: e.clientX, y: e.clientY, left: panel.offsetLeft, top: panel.offsetTop };
      handle.setPointerCapture(e.pointerId);
      handle.classList.add("is-dragging");
      const move = (ev: PointerEvent) => {
        const left = Math.min(Math.max(0, from.left + ev.clientX - from.x), window.innerWidth - panel.offsetWidth);
        const top = Math.min(Math.max(0, from.top + ev.clientY - from.y), window.innerHeight - handle.offsetHeight);
        panel.style.left = `${left}px`;
        panel.style.top = `${top}px`;
      };
      const end = () => {
        handle.classList.remove("is-dragging");
        handle.removeEventListener("pointermove", move);
        handle.removeEventListener("pointerup", end);
        handle.removeEventListener("pointercancel", end);
      };
      handle.addEventListener("pointermove", move);
      handle.addEventListener("pointerup", end);
      handle.addEventListener("pointercancel", end);
    });

    document.body.appendChild(overlay);
    panel.style.left = `${Math.max(8, window.innerWidth - panel.offsetWidth - 16)}px`;
    panel.style.top = "16px";
    showAt(perInch);
    fit();
  });
}
