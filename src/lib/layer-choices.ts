import { t, tCount } from "@/lib/i18n";
import { isSetAsideLayer, type PatternLayer, type PieceLayers } from "@/lib/pattern-layers";
import { guessSizes, shortSizeName } from "@/lib/pattern-geometry/sizes";
import { isShownOnPiece, setPieceLayers, withoutPieceLayers } from "@/lib/piece-layers";

/** Where the layers and what each piece shows for itself are kept: Project and Edit each have their own. */
interface LayerChoicesSource {
  layers: () => PatternLayer[];
  /** The names of the pieces that can be picked: those with a part on a layer. */
  pieces: () => string[];
  pieceLayers: () => PieceLayers;
  setPieceLayers: (next: PieceLayers) => void;
}

/**
 * The piece picked in the menu beside the layers, and showing and hiding layers on it, or on the
 * whole pattern with none picked. It only changes what's chosen: the caller shows it on the pattern.
 */
export function createLayerChoices(source: LayerChoicesSource) {
  let picked: string | null = null;
  /** The piece picked, or null for all of them (or once it's gone). */
  const piece = () => (picked !== null && source.pieces().includes(picked) ? picked : null);

  return {
    piece,
    pick: (name: string | null) => {
      picked = name;
    },
    /** The layers as the piece picked shows them: copies, so the pattern's own aren't changed. Set-aside layers can't be shown on one piece. */
    items: (): PatternLayer[] => {
      const on = piece();
      const layers = source.layers();
      if (on === null) return layers;
      return layers.filter((l) => !isSetAsideLayer(l.id)).map((l) => ({ ...l, visible: isShownOnPiece(l, on, source.pieceLayers()) }));
    },
    setShown: (ids: readonly string[], visible: boolean) => {
      const on = piece();
      const layers = source.layers();
      if (on === null) {
        layers.filter((l) => ids.includes(l.id)).forEach((l) => (l.visible = visible));
        return;
      }
      source.setPieceLayers(setPieceLayers(source.pieceLayers(), { piece: on, ids, visible }, layers, guessSizes(layers).map((s) => s.id)));
    },
    /** The sizes with a layer's name, and the other sizes: holding one shows it in place of them. Null if it isn't a size. */
    sizesNamed: (name: string): { these: string[]; others: string[] } | null => {
      const layers = source.layers();
      const ids = new Set(guessSizes(layers).map((s) => s.id));
      const sizes = layers.filter((l) => ids.has(l.id));
      const these = sizes.filter((l) => l.name === name).map((l) => l.id);
      return these.length > 0 ? { these, others: sizes.filter((l) => l.name !== name).map((l) => l.id) } : null;
    },
    /** Makes the piece picked (or, with none, every piece) show the pattern's layers again. */
    match: () => {
      const on = piece();
      source.setPieceLayers(on === null ? {} : withoutPieceLayers(source.pieceLayers(), on));
    },
    /** What a piece shows for itself, in a word or two: its sizes, if they're its own. Null while it matches the pattern. */
    own: (name: string): string | null => {
      const own = source.pieceLayers()[name];
      if (!own) return null;
      const sizes = guessSizes(source.layers()).filter((s) => s.id in own);
      if (sizes.length === 0) return t("Project.pieceChanged");
      const shown = sizes.filter((s) => own[s.id]).map((s) => shortSizeName(s.name));
      if (shown.length === 0) return t("Project.noSizesShown");
      return shown.length > 3 ? tCount("Project.sizesShown", shown.length) : shown.join(", ");
    },
  };
}
