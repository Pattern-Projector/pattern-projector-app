import * as Engine from "@/views/project/engine";
import * as PrepEngine from "@/views/import/engine";
import { state } from "@/state";
import { uniqueLayers } from "@/components/layer-list";
import { applyLayerVisibility, applyPieceVisibility, setHiddenInSvgText } from "@/lib/pattern-layers";
import { patternPages, shownPage, updateTransform } from "./rendering";
import type { WebGLPatternRenderer } from "./webgl-renderer";
import type { ProjectContext } from "./types";

/**
 * The Show toolbar's lists: the pattern's layers, its pieces (once pieced out in the edit
 * view) and its pages (fabrics laid out), and what happens when they're shown or hidden.
 */
export function createShowCallbacks(opts: {
  ctx: ProjectContext;
  patternLayer: HTMLElement;
  webglRenderer: WebGLPatternRenderer;
  /** The pattern's copies, rebuilt from it when something's shown or hidden (the magnifier's, and the mirrored one). */
  copies: HTMLElement[];
}) {
  const { ctx, patternLayer, webglRenderer, copies } = opts;

  /** Whether there's anything for the Show toolbar: layers, pieces from the edit view, or pages (fabrics laid out). */
  const hasShowList = () =>
    (PrepEngine.cachedPrepData?.layers?.length || 0) > 0 || (PrepEngine.cachedPrepData?.pieces?.length || 0) > 0 ||
    patternPages(patternLayer).length > 1;

  const patternPieces = () => PrepEngine.cachedPrepData?.pieces || [];
  /** Shown or hidden layers and pieces: on the pattern, its copies, and in its text (so the edit view sees them). */
  const afterShowChange = () => {
    // The magnifier and mirrored copies are rebuilt from the pattern layer.
    copies.forEach((c) => (c.innerHTML = ""));
    webglRenderer.invalidateTexture();
    if (state.currentSvg) {
      state.currentSvg = setHiddenInSvgText(state.currentSvg, "layer", PrepEngine.cachedPrepData?.layers || []);
      state.currentSvg = setHiddenInSvgText(state.currentSvg, "piece", patternPieces());
    }
  };
  const onLayerChange = () => {
    const layers = PrepEngine.cachedPrepData?.layers || [];
    applyLayerVisibility(patternLayer, layers);
    afterShowChange();
    PrepEngine.debouncedPersist();
  };
  const onPieceChange = () => {
    applyPieceVisibility(patternLayer, patternPieces());
    afterShowChange();
  };

  const callbacks = {
    layers: {
      getItems: () => uniqueLayers(PrepEngine.cachedPrepData?.layers || []),
      onChange: onLayerChange,
      onToggleAll: (targetVisible: boolean) => {
        (PrepEngine.cachedPrepData?.layers || []).forEach((l) => (l.visible = targetVisible));
        onLayerChange();
      },
    },
    pieces: {
      getItems: patternPieces,
      onChange: onPieceChange,
      onToggleAll: (targetVisible: boolean) => {
        patternPieces().forEach((p) => (p.visible = targetVisible));
        onPieceChange();
      },
    },
    pages: {
      getPages: () => patternPages(patternLayer),
      current: () => shownPage(patternLayer, Engine.settings.page)?.id ?? null,
      // Shown at true size, its middle in the middle of the mat (the view centres on the page shown).
      pick: (id: string) => {
        Object.assign(Engine.settings, { page: id, zoom: 1, panX: 0, panY: 0 });
        Engine.saveSettings();
        updateTransform(ctx);
        ctx.refreshView();
      },
    },
    refresh: () => ctx.refreshView(),
  };

  return { hasShowList, callbacks };
}
