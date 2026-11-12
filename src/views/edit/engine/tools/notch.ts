import { paperScope, settings } from "../state";

/** The notch picked with the notch tool, so Delete can take it away. */
let activeNotch: paper.Item | null = null;
/** A ring round the picked notch: notches are small, so the selection alone is hard to see. */
let notchRing: paper.Path | null = null;

/** The notch an item is part of (a notch is a group of one or more marks), or null. */
export function notchOf(item: paper.Item | null): paper.Item | null {
  let curr: paper.Item | null = item;
  let found: paper.Item | null = null;
  while (curr && curr.className !== "Layer") {
    if (curr.data?.isNotch) found = curr;
    curr = curr.parent;
  }
  return found;
}

export function setActiveNotch(notch: paper.Item | null) {
  if (activeNotch && activeNotch !== notch) activeNotch.selected = false;
  activeNotch = notch;
  if (notch) notch.selected = true;
  updateNotchRing();
}

export function getActiveNotch(): paper.Item | null {
  if (activeNotch && activeNotch.selected && activeNotch.project === paperScope?.project) return activeNotch;
  return null;
}

/** Draws the ring round the picked notch while the notch tool is on (on each redraw). */
export function updateNotchRing() {
  notchRing?.remove();
  notchRing = null;
  const notch = settings.activeTool === "notch" ? getActiveNotch() : null;
  if (!notch || !paperScope) return;
  const zoom = paperScope.view.zoom || settings.zoom || 1;
  const radius = Math.max(notch.bounds.width, notch.bounds.height) / 2 + 6 / zoom;
  notchRing = new paperScope.Path.Circle(notch.bounds.center, radius);
  notchRing.strokeColor = new paperScope.Color("#2563eb");
  notchRing.strokeWidth = 2;
  notchRing.strokeScaling = false;
  notchRing.data = { isHelper: true };
}
