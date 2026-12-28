import { el } from "@/lib/dom";
import { t } from "@/lib/i18n";
import { bindHold } from "@/lib/hold";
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

/** Showing one layer in place of the others like it (one size), by holding it. */
export interface ShowOnlyActions {
  /** Whether holding a layer would do that. */
  can: (layer: Layer) => boolean;
  /** Shows it in place of the others, on the pattern. */
  show: (layer: Layer) => void;
  /** The hold was let go: draws the list again. */
  done: () => void;
}

export function createLayerList(
  getLayers: () => Layer[],
  onLayerChange: () => void,
  onToggleAll?: (targetVisible: boolean) => void,
  options: {
    showToggleAll?: boolean;
    /** Shows or hides a layer, where that's more than setting it on the layers given (one piece's, say). */
    setVisible?: (layer: Layer, visible: boolean) => void;
    showOnly?: ShowOnlyActions;
  } = {},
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
          if (options.setVisible) {
            options.setVisible(l, target);
          } else {
            l.visible = target;
            getLayers().forEach((other) => {
              if (other.name === l.name) {
                other.visible = target;
              }
            });
          }
          updateList(); 
          onLayerChange(); 
        } 
      }, [l.name]);
      
      chip.dataset.layerId = l.id != null ? l.id.toString() : "";
      const { showOnly } = options;
      if (showOnly?.can(l)) {
        chip.title = isVisible ? t("Project.hideLayerOrShowOnly") : t("Project.showLayerOrShowOnly");
        bindHold(chip, { onHold: () => showOnly.show(l), onEnd: showOnly.done });
      }
      list.appendChild(chip);
    }
  });

  return sharedList;
}
