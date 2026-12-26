import * as Engine from "@/views/project/engine";
import * as PrepEngine from "@/views/import/engine";
import { state } from "@/state";
import { uniqueLayers } from "@/components/layer-list";
import { applyLayerVisibility, applyPieceVisibility, isSetAsideLayer, setHiddenInSvgText } from "@/lib/pattern-layers";
import { patternPages, shownPage, updateTransform } from "./rendering";
import {
  applyPieceMoves,
  canUndoPieces,
  forgetPieceBounds,
  forgetPieceReach,
  forgetPieceHistory,
  holdPieces,
  rememberPieceMoves,
  undoPieceMoves,
} from "./piece-moves";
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

  /** The pattern's layers that can be shown: not its old outlines or an unfinished clean-up's, which are never projected. */
  const shownLayers = () => (PrepEngine.cachedPrepData?.layers || []).filter((l) => !isSetAsideLayer(l.id));

  /** Whether there's anything for the Show toolbar: layers, pieces from the edit view, or pages (fabrics laid out). */
  const hasShowList = () =>
    shownLayers().length > 0 || (PrepEngine.cachedPrepData?.pieces?.length || 0) > 0 ||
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
    forgetPieceBounds();
    afterShowChange();
  };
  /**
   * Pieces have been moved, turned or flipped: the pattern and its copies follow. `live`: still
   * being dragged, so only the page is changed. Otherwise the GPU's picture is made again, and the
   * page shows the pattern until it's ready.
   */
  const piecesMoved = (live = false) => {
    applyPieceMoves(patternLayer);
    copies.forEach((c) => (c.innerHTML = ""));
    holdPieces(true);
    if (!live) {
      forgetPieceReach();
      webglRenderer.invalidateTexture();
    }
    updateTransform(ctx);
    if (live) return;
    const started = performance.now();
    const release = () => {
      if (webglRenderer.isSyncing() && performance.now() - started < 10000) {
        requestAnimationFrame(release);
        return;
      }
      holdPieces(false);
    };
    requestAnimationFrame(release);
  };

  /** A piece moved by hand: shown where it is, and the toolbar's Undo and Reset brought up to date once it's let go. */
  const piecesChanged = (live = false) => {
    piecesMoved(live);
    if (!live) ctx.refreshView();
  };

  /** Puts the pieces back as they were before the last change. */
  const undoPieces = (): boolean => {
    if (!Engine.settings.piecesUnlocked || !undoPieceMoves()) return false;
    Engine.saveSettings();
    piecesMoved();
    ctx.refreshView();
    return true;
  };

  const callbacks = {
    layers: {
      getItems: () => uniqueLayers(shownLayers()),
      onChange: onLayerChange,
      onToggleAll: (targetVisible: boolean) => {
        shownLayers().forEach((l) => (l.visible = targetVisible));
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
      /** The lock: pieces can only be moved while it's open. */
      lock: {
        isUnlocked: () => Engine.settings.piecesUnlocked,
        toggle: () => {
          const s = Engine.settings;
          s.piecesUnlocked = !s.piecesUnlocked;
          if (!s.piecesUnlocked) s.selectedPiece = null;
          forgetPieceHistory();
          ctx.refreshView();
        },
        canUndo: canUndoPieces,
        undo: undoPieces,
        canReset: () => Object.keys(Engine.settings.pieceMoves).length > 0,
        reset: () => {
          rememberPieceMoves();
          Engine.settings.pieceMoves = {};
          Engine.saveSettings();
          piecesMoved();
          ctx.refreshView();
        },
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

  return { hasShowList, callbacks, piecesMoved, piecesChanged, undoPieces };
}
