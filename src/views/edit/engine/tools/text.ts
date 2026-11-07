import paper from "paper";
import { paperScope } from "../state";

export function getSelectedTextItem(): paper.PointText | null {
  if (!paperScope || !paperScope.project) return null;
  for (const item of paperScope.project.selectedItems) {
    if (item.className === 'PointText' && !item.data?.isHelper) {
      return item as paper.PointText;
    }
  }
  return null;
}
