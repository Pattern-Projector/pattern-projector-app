import { renderButton } from "@/components/button";
import { renderSegmentedControl } from "@/components/segmented-control";
import { renderStepper } from "@/components/stepper";
import { el } from "@/lib/dom";
import { icon } from "@/lib/icons";
import { t } from "@/lib/i18n";
import { setupWorkspaceGestures } from "@/lib/workspace";
import { setSvgPerInch, svgSizeInInches, type PerInchGuess } from "@/lib/svg-scale";
import "@/components/svg-scale-modal.css";

type GridUnit = "in" | "cm";

/** Every this many grid squares there's a heavier line, to count by. */
const MAJOR_EVERY = 5;

/** The pattern's size at so many units per inch, in the grid's unit. */
function sizeText(svg: string, perInch: number, unit: GridUnit): string {
  const size = svgSizeInInches(svg, perInch);
  if (!size) return "";
  const show = (inches: number) => String(+(unit === "cm" ? inches * 2.54 : inches).toFixed(1));
  return t("SvgScale.size").replace("{w}", show(size.w)).replace("{h}", show(size.h)).replace("{unit}", unit);
}

/** Pixels to an inch on screen at 100%. */
const CSS_PX_PER_INCH = 96;
/** The room left round the pattern when it's fitted to the screen. */
const FIT_MARGIN = 48;
/** Where the grid starts, from the top left of the screen: the pattern's top left corner starts here. */
const ORIGIN = { x: 80, y: 88 };
/** The sizes nearly every file is at. Others are typed in. */
const DPI_CHOICES = [72, 96, 300];
const MIN_ZOOM = 0.05;
const MAX_ZOOM = 20;

/**
 * Asks how big an SVG pattern is when the file doesn't say, as units per inch. The pattern is
 * drawn over a grid to check against. The grid stays still and has a mark where it starts: drag the
 * pattern so the corner of its test square is on the mark, and changing the size then grows or
 * shrinks the pattern from there, so a square of the right size fills the grid squares. Pinch or
 * scroll to zoom (the grid zooms with it). The panel can be dragged out of the way. Pressing
 * Escape keeps the suggested size.
 */
export function askSvgPerInch(svg: string, guess: PerInchGuess): Promise<number> {
  return new Promise((resolve) => {
    let perInch = guess.perInch;
    let settled = false;
    let previewUrl = "";

    // ---- The workspace: the grid, which stays still, and the pattern on it. ----
    const view = { panX: ORIGIN.x, panY: ORIGIN.y, zoomScale: 1, isPanning: false };
    // The grid's unit is only for looking: it doesn't change the size the file is saved at.
    let unit: GridUnit = "in";
    const gridUnitPx = () => (unit === "cm" ? CSS_PX_PER_INCH / 2.54 : CSS_PX_PER_INCH);

    const picture = el("img", { class: "svg-scale-picture", alt: "", draggable: "false" }) as HTMLImageElement;
    const mark = el("div", { class: "svg-scale-origin", "aria-hidden": "true" });
    mark.style.left = `${ORIGIN.x}px`;
    mark.style.top = `${ORIGIN.y}px`;
    const stage = el("div", { class: "svg-scale-stage" }, [picture, mark]);
    stage.style.setProperty("--origin-x", `${ORIGIN.x}px`);
    stage.style.setProperty("--origin-y", `${ORIGIN.y}px`);
    const overlay = el("div", { class: "svg-scale-overlay" }, [stage]);

    const updateTransform = () => {
      picture.style.transform = `translate(${view.panX}px, ${view.panY}px) scale(${view.zoomScale})`;
      const cell = gridUnitPx() * view.zoomScale;
      stage.style.setProperty("--grid-cell", `${cell}px`);
      stage.style.setProperty("--grid-major", `${cell * MAJOR_EVERY}px`);
    };

    /** The whole pattern, from the mark, as big as the screen allows (but no bigger than true size). */
    const place = () => {
      const size = svgSizeInInches(svg, perInch);
      const box = stage.getBoundingClientRect();
      if (!size || box.width === 0) return;
      const zoom = Math.min(
        (box.width - ORIGIN.x - FIT_MARGIN) / (size.w * CSS_PX_PER_INCH),
        (box.height - ORIGIN.y - FIT_MARGIN) / (size.h * CSS_PX_PER_INCH),
        1,
      );
      view.zoomScale = Math.max(zoom, MIN_ZOOM);
      view.panX = ORIGIN.x;
      view.panY = ORIGIN.y;
      updateTransform();
    };

    /** Zooms from the mark, so the grid stays still and the pattern keeps its place on it. */
    const zoomBy = (factor: number) => {
      const next = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, view.zoomScale * factor));
      const ratio = next / view.zoomScale;
      view.panX = ORIGIN.x + ratio * (view.panX - ORIGIN.x);
      view.panY = ORIGIN.y + ratio * (view.panY - ORIGIN.y);
      view.zoomScale = next;
      updateTransform();
    };

    /** Draws the pattern at the size picked. Whatever is on the mark stays on it. */
    const showAt = (next: number) => {
      const before = svgSizeInInches(svg, perInch);
      const size = svgSizeInInches(svg, next);
      if (before && size) {
        const grow = (axis: "w" | "h") => size[axis] / before[axis];
        view.panX = ORIGIN.x + (view.panX - ORIGIN.x) * grow("w");
        view.panY = ORIGIN.y + (view.panY - ORIGIN.y) * grow("h");
      }
      perInch = next;
      if (previewUrl) URL.revokeObjectURL(previewUrl);
      previewUrl = URL.createObjectURL(new Blob([setSvgPerInch(svg, perInch)], { type: "image/svg+xml" }));
      picture.src = previewUrl;
      if (size) {
        picture.style.width = `${size.w * CSS_PX_PER_INCH}px`;
        picture.style.height = `${size.h * CSS_PX_PER_INCH}px`;
      }
      updateTransform();
      sizeLine.textContent = sizeText(svg, perInch, unit);
    };

    const gestureDeps = { workspace: stage, getState: () => view, updateTransform, minZoom: MIN_ZOOM, maxZoom: MAX_ZOOM };
    const stopGestures = setupWorkspaceGestures(gestureDeps, {
      // A drag moves the pattern only. The wheel and a pinch zoom, about the mark.
      onWheel: (e) => {
        const lines = e.deltaMode === 1 ? 16 : 1;
        zoomBy(Math.exp((-e.deltaY * lines) * (e.ctrlKey ? 0.01 : 0.0015)));
        return false;
      },
      onZoom: (factor) => {
        zoomBy(factor);
        return false;
      },
    });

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
      if (e.key === "Escape") finish(guess.perInch);
    };
    document.addEventListener("keydown", onKeyDown);

    // ---- The panel, which can be moved out of the way. ----
    const inChoices = (n: number) => DPI_CHOICES.includes(n);
    const group = renderSegmentedControl<string>({
      options: DPI_CHOICES.map((n) => ({
        value: String(n),
        text: String(n),
        label: t("SvgScale.dpi").replace("{n}", String(n)),
      })),
      value: inChoices(perInch) ? String(perInch) : null,
      onChange: (value) => {
        stepper.setValue(Number(value));
        showAt(Number(value));
      },
      ariaLabel: t("SvgScale.dpiUnit"),
      isolate: true,
    });
    const stepper = renderStepper(
      perInch,
      1,
      9600,
      (n) => {
        if (!(n > 0)) return;
        group.setValue(inChoices(n) ? String(n) : null);
        showAt(n);
      },
      1,
    ) as unknown as HTMLElement & { setValue: (n: number) => void };

    const sizeLine = el("span", { class: "svg-scale-size", "aria-live": "polite" });
    const unitControl = renderSegmentedControl<GridUnit>({
      options: [
        { value: "in", label: t("Core.unitIn"), text: "in" },
        { value: "cm", label: t("Core.unitCm"), text: "cm" },
      ],
      value: unit,
      onChange: (next) => {
        unit = next;
        sizeLine.textContent = sizeText(svg, perInch, unit);
        updateTransform();
      },
      ariaLabel: t("SvgScale.gridUnit"),
      isolate: true,
    });

    const done = renderButton({
      variant: "done",
      icon: "check",
      iconOnly: true,
      className: "svg-scale-done",
      title: t("Common.done"),
      ariaLabel: t("Common.done"),
      onclick: () => finish(perInch),
    });
    // Pressing it isn't the start of dragging the panel by its heading.
    done.addEventListener("pointerdown", (e) => e.stopPropagation());

    const handle = el("div", { class: "svg-scale-handle" }, [
      icon("drag_handle"),
      el("h2", {}, [t("SvgScale.title")]),
      sizeLine,
      done,
    ]);
    const panel = el("div", { class: "svg-scale-panel" }, [
      handle,
      el("p", {}, [t("SvgScale.body")]),
      el("div", { class: "svg-scale-dpi" }, [el("span", { class: "svg-scale-dpi-label" }, [t("SvgScale.dpiUnit")]), group, stepper]),
      el("div", { class: "svg-scale-unit" }, [
        el("span", { class: "svg-scale-dpi-label" }, [t("SvgScale.gridUnit")]),
        unitControl,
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
    place();
  });
}
