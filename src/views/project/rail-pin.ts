/** How far a pinned toolbar keeps from the screen's edges (px). */
const EDGE_MARGIN = 8;
/** How much a pinned toolbar tucks under the rail, so their borders make one line (px). */
const OVERLAP = 2;

interface RailPin {
  /** The toolbar, or how to find it when it's drawn again on each change. */
  bar: HTMLElement | (() => HTMLElement);
  /** The rail button the toolbar belongs to. */
  button: string;
}

type RailSide = "left" | "right" | "top" | "bottom";

/** Only writes a style that changed, so watching for changes doesn't go round in circles. */
function setStyle(bar: HTMLElement, prop: "left" | "top" | "right" | "bottom" | "margin", value: string) {
  if (bar.style[prop] !== value) bar.style[prop] = value;
}

/** Puts a toolbar against the rail, level with its button, turned the same way as the rail. */
function place(pin: RailPin) {
  const bar = typeof pin.bar === "function" ? pin.bar() : pin.bar;
  if (!bar.isConnected) return;
  const rail = document.querySelector(".app-rail") as HTMLElement | null;
  const button = rail?.querySelector(pin.button) as HTMLElement | null;
  if (!rail || !button || bar.style.display === "none" || getComputedStyle(bar).display === "none") return;

  const upright = !rail.classList.contains("rail-horizontal");
  bar.classList.toggle("is-pinned-vertical", upright);

  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const railRect = rail.getBoundingClientRect();
  const btnRect = button.getBoundingClientRect();
  const parent = ((bar.offsetParent as HTMLElement | null) ?? document.documentElement).getBoundingClientRect();
  const { width, height } = bar.getBoundingClientRect();
  const clamp = (v: number, size: number, total: number) =>
    Math.max(EDGE_MARGIN, Math.min(total - EDGE_MARGIN - size, v));

  // On the side of the rail with more room.
  let left: number;
  let top: number;
  let railSide: RailSide;
  if (upright) {
    const toRight = railRect.left + railRect.width / 2 < vw / 2;
    railSide = toRight ? "left" : "right";
    left = toRight ? railRect.right - OVERLAP : railRect.left + OVERLAP - width;
    top = clamp(btnRect.top + btnRect.height / 2 - height / 2, height, vh);
  } else {
    const above = railRect.top + railRect.height / 2 > vh / 2;
    railSide = above ? "bottom" : "top";
    top = above ? railRect.top + OVERLAP - height : railRect.bottom - OVERLAP;
    left = clamp(btnRect.left + btnRect.width / 2 - width / 2, width, vw);
  }

  if (bar.dataset.railSide !== railSide) bar.dataset.railSide = railSide;
  setStyle(bar, "left", `${Math.round(left - parent.left)}px`);
  setStyle(bar, "top", `${Math.round(top - parent.top)}px`);
  setStyle(bar, "right", "auto");
  setStyle(bar, "bottom", "auto");
  setStyle(bar, "margin", "0px");
}

/**
 * Keeps toolbars pinned beside the rail, next to their tool's button. They follow the rail when
 * it's moved or turned. `place` puts them there again (after toolbars that are drawn on each
 * change are drawn); `stop` ends it.
 */
export function pinToRail(pins: RailPin[]): { place: () => void; stop: () => void } {
  const placeAll = () => pins.forEach(place);

  // The rail is rebuilt, moved and turned in the header; the toolbars made once show and hide by
  // their style.
  const observer = new MutationObserver(placeAll);
  const header = document.getElementById("header-container");
  if (header) {
    observer.observe(header, { subtree: true, childList: true, attributes: true, attributeFilter: ["style", "class"] });
  }
  pins.forEach(({ bar }) => {
    if (typeof bar !== "function") observer.observe(bar, { attributes: true, attributeFilter: ["style"] });
  });
  window.addEventListener("resize", placeAll);
  requestAnimationFrame(placeAll);

  return {
    place: placeAll,
    stop: () => {
      observer.disconnect();
      window.removeEventListener("resize", placeAll);
    },
  };
}
