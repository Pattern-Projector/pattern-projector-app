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
  onToggleAll?: (targetVisible: boolean) => void,
  options: { showToggleAll?: boolean } = {},
) {
  const getUniqueLayers = () => {
    const raw = getLayers();
    const seen = new Set<string>();
    return raw.filter((l) => {
      const key = (l.name || l.id || "").toString().trim().toLowerCase();
      if (!key || seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  };

  const sharedList = createSharedList<Layer>({
    getItems: getUniqueLayers,
    onItemChange: onLayerChange,
    onToggleAll,
    showToggleAll: options.showToggleAll,
    renderItem: (l: Layer, list: HTMLElement, updateList: () => void) => {
      const isVisible = l.visible !== false;
      const chip = el("button", { 
        class: `layer-chip ${isVisible ? "active" : ""}`, 
        onclick: (e: MouseEvent) => { 
          e.stopPropagation();
          const target = !isVisible;
          l.visible = target;
          getLayers().forEach((other) => {
            if (other.name === l.name) {
              other.visible = target;
            }
          });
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
