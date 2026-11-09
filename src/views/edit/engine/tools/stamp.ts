import { paperScope } from "../state";

interface StampHooks {
  saveSettings?: () => void;
}

let stampHooks: StampHooks = {};

export function setStampHooks(hooks: StampHooks) {
  stampHooks = { ...stampHooks, ...hooks };
}

let activeStampItem: paper.Item | null = null;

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

