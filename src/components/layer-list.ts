import { el } from "@/lib/dom";
import { createSharedList } from "./shared-list";

export interface Layer {
  id: string | number;
  name: string;
  visible?: boolean;
  bookmarked?: boolean;
}

export function createLayerList(
  getLayers: () => Layer[],
  onLayerChange: () => void,
  onToggleAll?: (targetVisible: boolean) => void
) {
  const sharedList = createSharedList<Layer>({
    getItems: getLayers,
    onItemChange: onLayerChange,
    onToggleAll,
    renderItem: (l: Layer, list: HTMLElement, updateList: () => void) => {
      const isVisible = l.visible !== false;
      const chip = el("button", { 
        class: `layer-chip ${isVisible ? "active" : ""}`, 
        onclick: (e: MouseEvent) => { 
          e.stopPropagation();
          l.visible = !isVisible; 
          updateList(); 
          onLayerChange(); 
        } 
      }, [l.name]);
      
      chip.dataset.layerId = l.id != null ? l.id.toString() : "";
      list.appendChild(chip);
    }
  });

  return sharedList;
}
