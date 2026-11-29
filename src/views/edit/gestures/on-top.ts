import * as Engine from "@/views/edit/engine";

/**
 * Puts a helper that follows the pointer at the very top, with the pen's points. There it's
 * drawn apart from the pattern, which isn't drawn again each time it moves (see pan-snapshot).
 */
export function putOnTop<T extends paper.Item>(item: T): T {
  const top = Engine.getTopVisibleLayer();
  if (top && top.visible && item !== top.lastChild) {
    if (item.parent !== top) top.addChild(item);
    else item.bringToFront();
  }
  return item;
}
