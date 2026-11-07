import paper from "paper";
import { paperScope } from "../state";
import { pushHistory } from "../history";

export interface StampHooks {
  saveSettings?: () => void;
}

let stampHooks: StampHooks = {};

export function setStampHooks(hooks: StampHooks) {
  stampHooks = { ...stampHooks, ...hooks };
}

export let activeStampItem: paper.Item | null = null;

export function setActiveStampItem(item: paper.Item | null) {
  activeStampItem = item;
}

export function getSelectedStampItem(): paper.Item | null {
  if (activeStampItem && activeStampItem.data?.isStamp && activeStampItem.selected && activeStampItem.project === paperScope?.project) {
    return activeStampItem;
  }
  if (paperScope) {
    for (const item of paperScope.project.selectedItems) {
      let curr: paper.Item | null = item;
      while (curr && !curr.data?.isStamp && curr.parent && curr.parent.className !== 'Layer') {
        curr = curr.parent;
      }
      if (curr && curr.data?.isStamp) {
        return curr;
      }
    }
  }
  return null;
}

export function rotateSelectedStamp(deg: number = 90) {
  const item = getSelectedStampItem();
  if (item) {
    pushHistory();
    item.rotate(deg, item.bounds.center);
    stampHooks.saveSettings?.();
  }
}
