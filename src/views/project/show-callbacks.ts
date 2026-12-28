import * as Engine from "@/views/project/engine";
import * as PrepEngine from "@/views/import/engine";
import { state } from "@/state";
import { uniqueLayers } from "@/components/layer-list";
import { applyLayerVisibility, applyPieceVisibility, isSetAsideLayer, setHiddenInSvgText, type PatternLayer } from "@/lib/pattern-layers";
import { guessSizes } from "@/lib/pattern-geometry/sizes";
import { createLayerChoices } from "@/lib/layer-choices";
import { patternPages, shownPage, updateTransform } from "./rendering";
import {
  applyPieceMoves,
  canUndoPieces,
  forgetPieceBounds,
  forgetPieceReach,
  forgetPieceHistory,
  holdPieces,
  pieceNamed,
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
  const shownLayers = (): PatternLayer[] => (PrepEngine.cachedPrepData?.layers || []).filter((l) => !isSetAsideLayer(l.id));

  /** Whether there's anything for the Show toolbar: layers, pieces from the edit view, or pages (fabrics laid out). */
  const hasShowList = () =>
    shownLayers().length > 0 || (PrepEngine.cachedPrepData?.pieces?.length || 0) > 0 ||
    patternPages(patternLayer).length > 1;

  const patternPieces = () => PrepEngine.cachedPrepData?.pieces || [];
  /** Pieces in the order the edit view lists them. Ones it doesn't have go first, like new pieces there. */
  const listed = (pieces: PatternLayer[]) => {
    const order = PrepEngine.cachedPrepData?.pieceOrder;
    return order ? [...pieces].sort((a, b) => order.indexOf(a.name) - order.indexOf(b.name)) : pieces;
  };

  const pieceLayers = () => PrepEngine.cachedPrepData?.pieceLayers ?? {};
  /** The pieces with a part on a layer, for the SVG they were looked for in. */
  let onLayers: { svg: Element; names: Set<string> } | null = null;
  const piecesOnLayers = () => {
    const svg = patternLayer.querySelector("svg");
    if (!svg || patternPieces().length === 0) return [];
    if (onLayers?.svg !== svg) {
      const parts = Array.from(svg.querySelectorAll("g[data-layer] > g[data-piece]")).filter((g) => !isSetAsideLayer(g.parentElement!.getAttribute("data-layer")));
      onLayers = { svg, names: new Set(parts.map((g) => g.getAttribute("data-piece")!)) };
    }
    const { names } = onLayers;
    return patternPieces().filter((p) => names.has(p.id));
  };
  const choices = createLayerChoices({
    layers: shownLayers,
    pieces: () => piecesOnLayers().map((p) => p.id),
    pieceLayers,
    setPieceLayers: (next) => {
      if (PrepEngine.cachedPrepData) PrepEngine.cachedPrepData.pieceLayers = next;
    },
  });
  const setLayersShown = (layers: PatternLayer[], visible: boolean) => choices.setShown(layers.map((l) => l.id), visible);
  /** The sizes with a layer's name, and the other sizes. Null if it isn't a size. */
  const sizesFor = (name: string) => {
    const all = shownLayers();
    const ids = new Set(guessSizes(all).map((s) => s.id));
    const sizes = all.filter((l) => ids.has(l.id));
    const these = sizes.filter((l) => l.name === name);
    return these.length > 0 ? { these, others: sizes.filter((l) => l.name !== name) } : null;
  };
  /** Shown or hidden layers and pieces: on the pattern, its copies, and in its text (so the edit view sees them). */
  const afterShowChange = () => {
    // The magnifier and mirrored copies are rebuilt from the pattern layer.
    copies.forEach((c) => (c.innerHTML = ""));
    webglRenderer.invalidateTexture();
    if (state.currentSvg) {
      state.currentSvg = setHiddenInSvgText(state.currentSvg, "layer", PrepEngine.cachedPrepData?.layers || [], pieceLayers());
      state.currentSvg = setHiddenInSvgText(state.currentSvg, "piece", patternPieces());
    }
  };
  /** Shows the layers as they're now chosen, on the pattern. */
  const showLayers = () => {
    const layers = PrepEngine.cachedPrepData?.layers || [];
    applyLayerVisibility(patternLayer, layers, pieceLayers());
    forgetPieceBounds();
    afterShowChange();
    PrepEngine.debouncedPersist();
  };
  const onLayerChange = () => {
    showLayers();
    // The menu says which pieces differ, and how.
    if (piecesOnLayers().length > 0) ctx.refreshView();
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

  /** A piece picked on the pattern is picked in the menu beside the layers too, if it's in there. */
  const piecePicked = (name: string) => {
    const piece = pieceNamed(name);
    if (piece === choices.piece() || !piecesOnLayers().some((p) => p.id === piece)) return;
    choices.pick(piece);
    ctx.refreshView();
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
      getItems: () => uniqueLayers(choices.items()),
      setVisible: (layer: { name: string }, visible: boolean) => setLayersShown(shownLayers().filter((l) => l.name === layer.name), visible),
      /** Holding a size shows it in place of the other sizes. Notches, text and the rest stay as they are. */
      showOnly: {
        // The only size showing can be held too, and stays: a hold never hides it.
        can: ({ name }: { name: string }) => !!sizesFor(name)?.others.length,
        show: ({ name }: { name: string }) => {
          const sizes = sizesFor(name);
          if (!sizes) return;
          setLayersShown(sizes.these, true);
          setLayersShown(sizes.others, false);
          showLayers();
        },
        done: () => ctx.refreshView(),
      },
      onChange: onLayerChange,
      onToggleAll: (targetVisible: boolean) => {
        setLayersShown(shownLayers(), targetVisible);
        onLayerChange();
      },
      onPiece: {
        getPieces: () => listed(piecesOnLayers()).map((p) => ({ name: p.id, own: choices.own(p.id) })),
        current: choices.piece,
        pick: (piece: string | null) => {
          choices.pick(piece);
          ctx.refreshView();
        },
        match: () => {
          choices.match();
          onLayerChange();
        },
      },
    },
    pieces: {
      getItems: () => listed(patternPieces()),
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

  return { hasShowList, callbacks, piecesMoved, piecesChanged, piecePicked, undoPieces };
}
