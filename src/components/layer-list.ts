import { el } from "@/lib/dom";
import { createSharedList } from "./shared-list";

export interface Layer {
  id: string | number;
  name: string;
  visible?: boolean;
  bookmarked?: boolean;
}

/** The layers without repeats: layers with the same name (or id, with no name) count as one. */
export function uniqueLayers<T extends Layer>(layers: T[]): T[] {
  const seen = new Set<string>();
  return layers.filter((l) => {
    const key = (l.name || l.id || "").toString().trim().toLowerCase();
    if (!key || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

export function createLayerList(
  getLayers: () => Layer[],
  onLayerChange: () => void,
  onToggleAll?: (targetVisible: boolean) => void,
  options: { showToggleAll?: boolean } = {},
) {
  const sharedList = createSharedList<Layer>({
    getItems: () => uniqueLayers(getLayers()),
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
