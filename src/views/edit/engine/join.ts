/**
 * Joining pieces after a split: a piece that came out as two (a cut line and its stitching line, a
 * strip of seam allowance beside a piece) put back together as one.
 */
import { t } from "@/lib/i18n";
import { bboxOf, polygonArea } from "@/lib/pattern-geometry/polygon";
import type { Loop } from "@/lib/pattern-geometry/loops";
import { findStitchLine } from "./piece-plan";
import { getPieceOutlines } from "./layout";
import { isLayoutCopy, paperScope, settings } from "./state";
import { pushHistory } from "./history";
import { dropOrphanedOriginals, dropPieceLayers, showPatternLayers, withoutAlteration } from "./layers";
import { adoptPrintedSeamAllowance } from "./seam";

/** Whether a piece can be joined to others: not one with an alteration on it, which couldn't be taken back after. */
export function canJoinPiece(layer: paper.Layer): boolean {
  return !layer.data?.isAlteredLayer && !layer.data?.alterationRecord && !isLayoutCopy(layer);
}

/** A piece's largest outline drawn as one path, with no seam allowance yet. */
function mainOutline(layer: paper.Layer): paper.Path | null {
  const paths = getPieceOutlines(layer, (item) => !!item.data?.isSeamAllowance || !!item.data?.seamLinkId)
    .map(({ item }) => item)
    .filter((item): item is paper.Path => item?.className === "Path");
  return paths.sort((a, b) => Math.abs(b.area) - Math.abs(a.area))[0] ?? null;
}

/** An outline as points on the pattern, to compare with another. */
function loopOf(path: paper.Path): Loop {
  const count = 200;
  const points = Array.from({ length: count }, (_, i) => {
    const p = path.localToGlobal(path.getPointAt((path.length * i) / count));
    return { x: p.x, y: p.y };
  });
  return { points, strokeIds: [], styleKeys: [], bridgedGaps: [], area: polygonArea(points), bbox: bboxOf(points) };
}

/**
 * Makes the pieces one piece: everything in the others moves into the first, which keeps its
 * name, cutting and place. An outline inside another, a seam allowance apart, makes the outer one
 * its seam allowance (see adoptPrintedSeamAllowance). One step in the history.
 */
export function joinPieceLayers(layers: readonly paper.Layer[]): paper.Layer | null {
  // The joined piece isn't altered: the pieces its parts were altered from go.
  return dropOrphanedOriginals(() => joinLayers(layers));
}

function joinLayers(layers: readonly paper.Layer[]): paper.Layer | null {
  const [target, ...others] = layers;
  if (!paperScope || !target || others.length === 0) return null;
  pushHistory(t("Edit.historyJoinPieces"));
  const hadSeamAllowance = paperScope.project.getItems({ match: (i: paper.Item) => !!i.data?.isSeamAllowance }).length > 0;
  const outlines = layers.map(mainOutline).filter((p): p is paper.Path => !!p);

  for (const other of others) {
    // The joined piece has one name: the others' own labels go.
    for (const label of other.getItems({ match: (i: paper.Item) => !!i.data?.isPieceLabel })) label.remove();
    for (const child of [...other.children]) {
      if (child.data?.isHelper) continue;
      if (!other.matrix.isIdentity()) child.transform(other.matrix);
      if (!target.matrix.isIdentity()) child.transform(target.matrix.inverted());
      target.addChild(child);
    }
    other.remove();
  }

  const loops = outlines.map(loopOf);
  const outer = loops.reduce((a, b) => (b.area > a.area ? b : a), loops[0]);
  for (let i = 0; i < loops.length; i++) {
    if (loops[i] === outer || findStitchLine([outer, loops[i]]) !== loops[i]) continue;
    adoptPrintedSeamAllowance(outlines[i], outlines[loops.indexOf(outer)], !hadSeamAllowance);
    break;
  }

  // The joined piece is a piece of its own: an alteration on the first can't be changed or taken
  // back without losing what was joined to it.
  target.data = withoutAlteration(target.data);

  const gone = new Set(others.map((l) => l.name));
  settings.hiddenPieceNames = (settings.hiddenPieceNames || []).filter((n) => !gone.has(n));
  dropPieceLayers(gone);
  showPatternLayers();
  target.activate();
  settings.activeLayerName = target.name;
  return target;
}
