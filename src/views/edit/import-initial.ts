/**
 * Bringing a pattern's SVG into the edit view the first time it's edited.
 */
import * as Engine from "@/views/edit/engine";
import { t } from "@/lib/i18n";

/** Brings in the pattern's SVG the first time it's edited. */
export async function importInitialSvg(
  svg: string,
  name: string,
  o: {
    /** An image in the pattern has loaded, and the pattern may need drawing again. */
    onRasterLoad: () => void;
    /** The pattern is in, with its history started. */
    onOpened: () => void;
  },
): Promise<void> {
  const scope = Engine.paperScope;
  if (!scope?.project) return;
  // A pattern saved with its layout: the fabric it was laid out on.
  const saved = Engine.readLayoutMetadata(svg);
  if (saved) Engine.settings.fabrics = saved.fabrics;
  const { svg: prepared, wPx, hPx, viewBoxStr, layers, hiddenPieces } = Engine.prepareSvgForPaperImport(svg, [], { cleanUp: true });
  Engine.settings.patternLayers = layers;
  const detectedBg = Engine.detectSvgBackground(svg);
  Engine.settings.svgBackgroundColor = detectedBg || "#ffffff";
  const { inlineStyles } = await import("@/worker/svg-processor");
  const finalSvg = inlineStyles(prepared);
  await new Promise<void>((resolve) => {
    scope.project.importSVG(finalSvg, {
      onLoad: async (item: paper.Item) => {
        if (!item) return resolve();

        const rasters = await Engine.waitForImportedRasters(item);
        const { scale, vb } = Engine.scaleImportedSvg(item, scope, { wPx, hPx, viewBoxStr });
        item.name = name;
        if (vb && vb.length >= 4 && vb[2] > 0 && vb[3] > 0) {
          const sc = isFinite(scale) && scale > 0 ? scale : 1;
          Engine.settings.svgBounds = {
            x: 0,
            y: 0,
            width: vb[2] * sc,
            height: vb[3] * sc,
          };
        } else if (wPx && hPx) {
          Engine.settings.svgBounds = {
            x: 0,
            y: 0,
            width: wPx,
            height: hPx,
          };
        } else if (item.bounds.width > 0 && item.bounds.height > 0) {
          Engine.settings.svgBounds = {
            x: item.bounds.x,
            y: item.bounds.y,
            width: item.bounds.width,
            height: item.bounds.height,
          };
        }
        Engine.normalizeImportedStrokes(item, scope);
        Engine.restoreHiddenDrawnLines(item);
        // Laid out before the fabric was a page of its own: the pieces go back to where the
        // copies' places were measured from.
        const fabricCorner = Engine.takeLayoutFromImport(item);
        if (fabricCorner) {
          item.translate(fabricCorner.multiply(-1));
          if (Engine.settings.svgBounds) {
            Engine.settings.svgBounds.x -= fabricCorner.x;
            Engine.settings.svgBounds.y -= fabricCorner.y;
          }
        }
        Engine.settings.hiddenPieceNames = hiddenPieces;
        Engine.unpackImportedSvgLayers(item, name);
        // The copies on the fabrics, where the file has them.
        Engine.takeImportedPlacements();
        Engine.getPatternLayers().forEach((l) => (l.visible = Engine.isLayerVisible(l)));
        Engine.showPatternLayers();
        unclipPieces();

        rasters.forEach((r) => {
          r.on("load", () => {
            o.onRasterLoad();
          });
        });

        // The copies on its fabrics.
        Engine.syncLayoutCopies();
        // Saved first: the history starts from the pattern as it is (saveSettings keeps it in the settings).
        Engine.saveSettings();
        Engine.resetHistory(t("Edit.historyOpened"));
        o.onOpened();
        resolve();
      },
      onError: (err: unknown) => {
        console.error("Couldn't open the pattern for editing", err);
        resolve();
      },
    });
  });
}

/**
 * The SVG's page is a clipping mask round everything in it: anything drawn off the page would
 * be cut off (and the page's edge isn't the pattern's). The pieces aren't clipped.
 */
export function unclipPieces() {
  if (!Engine.paperScope?.project) return;
  Engine.paperScope.project.getItems({ match: (i: paper.Item) => !!i.clipMask }).forEach((c: paper.Item) => {
    c.clipMask = false;
    if (c.parent && "clipped" in c.parent) {
      (c.parent as paper.Group).clipped = false;
    }
    c.remove();
  });
  Engine.paperScope.project.getItems({
    match: (i: paper.Item) => (i.className === "Group" || i.className === "Layer") && (i as paper.Group).clipped,
  }).forEach((g) => {
    (g as paper.Group).clipped = false;
  });
}
