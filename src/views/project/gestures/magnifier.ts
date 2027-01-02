import * as Engine from "@/views/project/engine";
import type { ProjectInteractionContext } from "../interaction";
import { fitLoupeSize, getLensPosition, getMagnifierPosition, loupeSize, TOUCH_MAGNIFY_SIZE, type MagnifierCallout, type MagnifierKind } from "@/lib/magnifier";
import { setMagnifierView } from "../rendering";

/** Whether the magnifier marks its middle with a crosshair: with the guideline tool open. */
export function magnifierCrosshairWanted(s: Pick<Engine.ProjectSettings, "showGuideline">): boolean {
  return !!s.showGuideline;
}

/**
 * Which magnifier to show: the magnify tool looks through a lens over the pointer; the guideline
 * tool, and any touch (where a finger would hide a lens), use the loupe beside it.
 */
export function projectMagnifierKind(isMagnifying: boolean, isTouch: boolean): MagnifierKind {
  return isMagnifying && !isTouch ? "lens" : "loupe";
}

/** Where the loupe goes: trailing the pointer, or beside it without a callout to keep track. */
function placeLoupe(callout: MagnifierCallout | undefined, x: number, y: number, pointerType: string | undefined, size: number, element?: HTMLElement) {
  return callout
    ? callout.place(x, y, size, { pointerType, element })
    : getMagnifierPosition({ cursorX: x, cursorY: y, magWidth: size, magHeight: size });
}

/**
 * The magnifier's shape while the magnify tool is on: all of it but where it lies over the tool's
 * button, so the button that turns it off still shows, and the rest of the rail stays hidden.
 * Null when it isn't over the button. Everything's in screen pixels; `radius` is the button's corners.
 */
export function clipAroundButton(
  mag: { left: number; top: number; size: number },
  button: { left: number; top: number; right: number; bottom: number },
  radius: number,
): string | null {
  const left = button.left - mag.left, top = button.top - mag.top;
  const right = button.right - mag.left, bottom = button.bottom - mag.top;
  const width = right - left, height = bottom - top;
  if (width <= 0 || height <= 0) return null;
  // The magnifier's a circle: it's over the button once the button's nearest point is inside it.
  const half = mag.size / 2;
  const nearest = (from: number, to: number) => Math.max(from, Math.min(to, half));
  if (Math.hypot(nearest(left, right) - half, nearest(top, bottom) - half) >= half) return null;
  const r = Math.min(radius, width / 2, height / 2);
  const corner = (dx: number, dy: number) => `a${r} ${r} 0 0 1 ${dx} ${dy}`;
  const hole = `M${left + r} ${top}H${right - r}${corner(r, r)}V${bottom - r}${corner(-r, r)}H${left + r}${corner(-r, -r)}V${top + r}${corner(r, -r)}Z`;
  return `path(evenodd, "M0 0H${mag.size}V${mag.size}H0Z${hole}")`;
}

/**
 * Leaves the Magnify button showing through the magnifier, where it would cover it, and brings the
 * cursor back (the magnify tool hides it) to aim for the button with.
 */
function keepMagnifyButtonInView(workspace: HTMLElement, magnifier: HTMLElement, pos: { left: number; top: number }, size: number) {
  const button = document.querySelector<HTMLElement>(".app-rail .btn-magnify");
  const clip = button && Engine.settings.isMagnifying
    ? clipAroundButton({ ...pos, size }, button.getBoundingClientRect(), parseFloat(getComputedStyle(button).borderTopLeftRadius) || 0)
    : null;
  magnifier.style.clipPath = clip ?? "";
  workspace.classList.toggle("over-magnify-button", !!clip);
}

export function updateProjectMagnifier(
  ctx: ProjectInteractionContext,
  clientX: number,
  clientY: number,
  pointerType?: string
) {
  const { elements, state: vs, callbacks } = ctx;
  const { workspace, magnifier, magContent, crosshair } = elements;
  const { getStitchedDimensions } = callbacks;
  const s = Engine.settings;

  const showGuidelineMagnifier = s.showGuideline && (s.isWaitingToDrawNewLine || vs.isDrawingNewLine || vs.dragLineIndex >= 0);
  const shouldShowMagnifier = (s.isMagnifying || showGuidelineMagnifier) && !s.isZoomedOut;
  if (shouldShowMagnifier) {
    const isTouch = (pointerType === "touch" || pointerType === "pen") || (pointerType !== "mouse" && Engine.isTouchScreenDevice());
    const kind = projectMagnifierKind(s.isMagnifying, isTouch);
    const magSize = kind === "lens" ? 400
      : s.isMagnifying ? fitLoupeSize(TOUCH_MAGNIFY_SIZE)
      : loupeSize(isTouch ? "touch" : "mouse");
    const magHalf = magSize / 2;

    magnifier.style.display = "block";
    magnifier.style.width = `${magSize}px`;
    magnifier.style.height = `${magSize}px`;
    magContent.style.display = "block";

    const patternLayer = workspace.querySelector(".pattern-layer") as HTMLElement | null;
    if (patternLayer) {
      if (!magContent.firstChild && patternLayer.firstChild) {
        magContent.innerHTML = patternLayer.innerHTML;
      }
      const themeFilter = patternLayer.style.getPropertyValue("--theme-filter");
      if (themeFilter && magContent.style.getPropertyValue("--theme-filter") !== themeFilter) {
        magContent.style.setProperty("--theme-filter", themeFilter);
      }
      const lineWeight = patternLayer.style.getPropertyValue("--line-weight");
      if (lineWeight && magContent.style.getPropertyValue("--line-weight") !== lineWeight) {
        magContent.style.setProperty("--line-weight", lineWeight);
      }
    }

    const { totalW, totalH } = getStitchedDimensions();
    const patternW_px = totalW * Engine.PDF_TO_CSS_UNITS;
    const patternH_px = totalH * Engine.PDF_TO_CSS_UNITS;
    magContent.style.width = `${patternW_px}px`;
    magContent.style.height = `${patternH_px}px`;
    const rect = workspace.getBoundingClientRect();
    setMagnifierView(magContent, s, totalW, totalH, { x: clientX - rect.left, y: clientY - rect.top }, magHalf);
    const magPos = kind === "lens"
      ? getLensPosition(clientX, clientY, magSize)
      : placeLoupe(elements.callout, clientX, clientY, isTouch ? "touch" : "mouse", magSize, magnifier);
    magnifier.style.left = `${magPos.left}px`;
    magnifier.style.top = `${magPos.top}px`;
    keepMagnifyButtonInView(workspace, magnifier, magPos, magSize);
    magnifier.classList.toggle("magnifier-lens", kind === "lens");
    if (kind === "lens") {
      crosshair.style.display = "none";
      elements.callout?.hide();
    } else {
      // The magnify tool is for looking, not placing: no crosshair.
      crosshair.style.display = s.isMagnifying ? "none" : "block";
      elements.callout?.update(clientX, clientY, magPos.left, magPos.top, magSize, 4);
    }
  } else {
    magnifier.style.display = "none";
    magnifier.classList.remove("magnifier-lens");
    elements.callout?.hide();
  }
}

/** The magnifier as the gestures use it: following the pointer, put away, or fixed on a spot. */
export function createMagnifierControls(ctx: ProjectInteractionContext) {
  const { elements, callbacks } = ctx;
  const { workspace, magnifier, magContent } = elements;

  /** Where the pointer last was, so the magnifier can follow the pattern as it scrolls under it. */
  let lastPointer: { x: number; y: number; type?: string } | null = null;

  /** Follows the pointer to (clientX, clientY), showing what's under it. */
  const follow = (clientX: number, clientY: number, pointerType?: string) => {
    lastPointer = { x: clientX, y: clientY, type: pointerType };
    updateProjectMagnifier(ctx, clientX, clientY, pointerType);
  };

  /** After a scroll moves the pattern, show what's now under the pointer. */
  const refreshAfterScroll = () => {
    if (lastPointer && magnifier.style.display === "block") {
      updateProjectMagnifier(ctx, lastPointer.x, lastPointer.y, lastPointer.type);
    }
  };

  const hide = () => {
    magnifier.style.display = "none";
    magnifier.classList.remove("magnifier-lens");
    elements.callout?.hide();
  };

  /** The loupe, `size` across at `pos`, looking at (x, y) on screen. */
  const showLoupe = (x: number, y: number, size: number, pos: { left: number; top: number }) => {
    const { totalW, totalH } = callbacks.getStitchedDimensions();
    magnifier.style.display = "block";
    magnifier.classList.remove("magnifier-lens");
    elements.crosshair.style.display = "block";
    magnifier.style.width = `${size}px`;
    magnifier.style.height = `${size}px`;
    magnifier.style.left = `${pos.left}px`;
    magnifier.style.top = `${pos.top}px`;
    magnifier.style.clipPath = "";
    magContent.style.width = `${totalW * Engine.PDF_TO_CSS_UNITS}px`;
    magContent.style.height = `${totalH * Engine.PDF_TO_CSS_UNITS}px`;
    const rect = workspace.getBoundingClientRect();
    setMagnifierView(magContent, Engine.settings, totalW, totalH, { x: x - rect.left, y: y - rect.top }, size / 2);
    elements.callout?.update(x, y, pos.left, pos.top, size, 4);
  };

  /** The small magnifier beside the pointer while placing or moving a point. */
  const showLoupeAt = (e: PointerEvent) => {
    const size = loupeSize(e.pointerType, Engine.settings.draftingMode === "line");
    showLoupe(e.clientX, e.clientY, size, placeLoupe(elements.callout, e.clientX, e.clientY, e.pointerType, size, elements.magnifier));
  };

  return { follow, refreshAfterScroll, hide, showLoupe, showLoupeAt };
}
