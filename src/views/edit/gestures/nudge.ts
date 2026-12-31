/** Moving what's picked: which items that is, and the arrow keys. */
import * as Engine from "@/views/edit/engine";
import { nudgeTarget } from "../pen-nudge";

/** The lines and texts picked, each once: a group that's picked, not its lines too. */
export function topPickedItems(): paper.Item[] {
  const picked = Engine.paperScope?.project?.selectedItems.filter(
    (item) => item.name !== "fabricBoundary" && !item.data?.isHelper,
  ) ?? [];
  // A group reads as selected when only a line inside it is, so ask whether it was picked itself.
  const pickedSet = new Set(picked);
  const tops = new Set<paper.Item>();
  for (const item of picked) {
    let top = item;
    for (let p = item.parent; p && p.className !== "Layer" && p.className !== "Project"; p = p.parent) if (pickedSet.has(p)) top = p;
    tops.add(top);
  }
  return [...tops];
}

/**
 * The arrow keys: what's picked moves a step that way, the same in any tool. A point (the one
 * the loupe's on, or the points picked on a line), the copies picked on the fabrics, the piece
 * picked, or the lines and texts picked. A step is a pixel on screen, as with the loupe's arrows,
 * and 10 with Shift, so it's finer the further in it's zoomed. Holding a key down is one step in
 * the history.
 */
export function nudgeSelection(id: "nudgeSelection" | "nudgeSelectionLarge", key: string, held: boolean): boolean {
  const scope = Engine.paperScope;
  if (!scope?.project) return false;
  const step = (id === "nudgeSelectionLarge" ? 10 : 1) / (Engine.settings.zoom || 1);
  const dir = ({ ArrowUp: [0, -1], ArrowDown: [0, 1], ArrowLeft: [-1, 0], ArrowRight: [1, 0] } as Record<string, number[]>)[key];
  if (!dir) return false;
  const d = new scope.Point(dir[0] * step, dir[1] * step);
  const done = () => {
    Engine.updatePathHandles();
    Engine.updateLayoutSelectionBoxes();
    Engine.saveSettings();
    return true;
  };

  const target = nudgeTarget();
  if (target) {
    target.move(d, !held);
    return done();
  }
  // Several points and waypoints picked on the line whose points are shown.
  const path = Engine.selectedPathForHandles;
  const points = Engine.getSelectedSegmentsForHandles();
  if (path && Engine.selectedNodeCount() > 0) {
    if (!held) Engine.pushHistory();
    const kept = Engine.holdWaypoints(path);
    const shift = (p: paper.Point) => path.globalToLocal(path.localToGlobal(p).add(d));
    for (const seg of points) seg.point = shift(seg.point);
    kept.refit(shift);
    return done();
  }
  // Copies picked on the fabrics: the pieces they're of stay where they are.
  const copies = Engine.settings.activeTool === "select" ? Engine.getSelectedCopies() : [];
  if (copies.length > 0) {
    if (!held) Engine.pushHistory();
    copies.forEach((copy) => Engine.translateLayerItems(copy, d));
    Engine.recordLayoutCopyPlacements();
    return done();
  }
  // The piece picked, whole.
  if (Engine.isPiecePicked()) {
    const layers = Engine.getSelectedLayers();
    if (layers.length === 0) return false;
    if (!held) Engine.pushHistory();
    layers.forEach((layer) => Engine.translateLayerItems(layer, d));
    return done();
  }
  // The lines and texts picked.
  const tops = topPickedItems();
  if (tops.length === 0) return false;
  if (!held) Engine.pushHistory();
  tops.forEach((item) => {
    item.position = item.position.add(d);
    Engine.syncGrainlineDataInItem(item);
  });
  return done();
}
