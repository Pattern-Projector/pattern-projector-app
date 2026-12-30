/** Choosing cut lines: a tap on the pattern picks a line to cut on, Draw a line puts one across the piece to shape, Swap side keeps the other part, Keep as another piece starts another version, and Apply offers to match another piece. */
import { el, showToast } from "@/lib/dom";
import { t } from "@/lib/i18n";
import * as AlterEngine from "@/views/edit/alter-engine";
import * as Engine from "@/views/edit/engine";
import { setOpenCuttingPiece } from "@/views/edit/cutting";
import { withShortcut } from "@/lib/shortcuts";
import { iconButton, textButton } from "@/views/edit/toolbar-buttons";
import { panDrag } from "@/views/edit/gestures/tools/pan";
import { handleTolerance } from "@/views/edit/gestures/hit-test";
import type { EditActions } from "@/views/edit/toolbar";
import type { AlterationUi } from "./index";
import { shapePress } from "./add-seam";

/** What's still to do: pick a line, or pick it on the sizes it wasn't found on. */
function notes(): string[] {
  if (AlterEngine.isMatchTied()) return [t("CutLines.tied")];
  if (AlterEngine.isKeptWhole()) return [t("CutLines.pickOrWhole")];
  if (!AlterEngine.hasCutLinePicked()) return [t(AlterEngine.foundCutLines() ? "CutLines.pick" : "CutLines.noneFound")];
  const without = AlterEngine.sizesNotCut();
  return without.length > 0 ? [t("CutLines.notFound").replace("{sizes}", without.join(", "))] : [];
}

type Redraw = Pick<EditActions, "refresh" | "refreshCanvas" | "centreRect">;

/** A piece that was cut (its name), and the lines it was cut on. */
interface CutPiece {
  piece: string;
  made: ReturnType<typeof AlterEngine.cutsMade>;
}

/** The piece being matched, and the one it's matched to: that one's other matches are offered next. */
let matching: { name: string; to: CutPiece } | null = null;

/** Starts Choose cut lines on a piece from a message, with its panel open and the piece in the middle of the screen: it can be far from what was being looked at. */
function openCutLines(name: string, actions: Redraw, to?: CutPiece) {
  if (AlterEngine.startCutLines(name, to?.made)) {
    matching = to ? { name, to } : null;
    Engine.setPendingHistoryLabel(t("CutLines.name"));
    setOpenCuttingPiece(name);
  }
  actions.refresh();
  actions.refreshCanvas();
  const piece = AlterEngine.layerNamed(AlterEngine.alterState.alteredLayerName);
  const bounds = piece && Engine.getLayerContentBounds(piece);
  if (bounds) actions.centreRect?.(bounds);
}

/**
 * After a pattern is split, says once which pieces have other lines to cut on, by their labels. The
 * pieces are looked at one at a time, so the app isn't held up. Nothing's said if they've changed by then.
 */
export async function hintCutLines(pieces: readonly paper.Layer[], actions: Redraw): Promise<void> {
  const isSame = () => AlterEngine.alterState.mode === "none" && pieces.every((p) => p.project === Engine.paperScope?.project && p.isInserted());
  const names: string[] = [];
  for (const piece of pieces) {
    await new Promise((done) => setTimeout(done));
    if (!isSame()) return;
    if (!piece.data?.isLeftovers && AlterEngine.hasLabelledCutLine(piece)) names.push(piece.name);
  }
  const [first] = names;
  if (!first) return;
  const said = names.length === 1 ? t("CutLines.hint") : t("CutLines.hintMore").replace("{count}", String(names.length - 1));
  showToast(said.replace("{piece}", first), { durationMs: 10000, action: { label: t("CutLines.name"), onClick: () => openCutLines(first, actions) } });
}

/** Applies it, then offers the lines that match on a piece it's sewn to. */
async function applyCutLines(actions: EditActions) {
  if (AlterEngine.isKeptWhole()) {
    // The copy is whole already: there's nothing to do to it.
    AlterEngine.cancelAlteration();
    return;
  }
  const made = AlterEngine.cutsMade();
  // A piece with other alterations goes by the name it has with them.
  const { originalLayerName, stepPieceName } = AlterEngine.alterState;
  const first = matching && [originalLayerName, stepPieceName].includes(matching.name) ? matching.to : null;
  matching = null;
  AlterEngine.commitAlteration();
  const piece = Engine.getActiveLayer();
  if (AlterEngine.alterState.mode !== "none" || !piece) return;
  // A front's facing and its back both match the front, but not each other.
  let other: string | null = null;
  let to: CutPiece = { piece: piece.name, made };
  for (const cut of [...(first ? [first] : []), to]) {
    const layer = AlterEngine.layerNamed(cut.piece);
    other = layer ? await AlterEngine.pieceToMatch(layer, cut.made) : null;
    to = cut;
    if (other || AlterEngine.alterState.mode !== "none") break;
  }
  const name = other;
  if (!name) return;
  showToast(t("CutLines.matches").replace("{piece}", name), {
    durationMs: 10000,
    action: {
      label: t("CutLines.match"),
      onClick: () => openCutLines(name, actions, to),
    },
  });
}

export const cutLinesUi: AlterationUi = {
  label: () => t("CutLines.name"),
  menu: () => [{ group: "cuts", icon: "cut_lines", label: t("CutLines.name"), className: "edit-start-cut-lines" }],
  controls: (actions) => [
    textButton({
      text: t("CutLines.draw"),
      title: t("CutLines.drawTitle"),
      className: "edit-cut-lines-draw",
      onclick: () => {
        AlterEngine.drawCutLine();
        actions.refresh();
        actions.refreshCanvas();
      },
    }),
    ...(AlterEngine.isShapingCutLine()
      ? [
          iconButton({
            icon: "delete",
            title: withShortcut(t("CutLines.deleteDrawn"), "delete"),
            label: t("Common.delete"),
            className: "edit-cut-lines-delete",
            onclick: () => {
              AlterEngine.deleteFromCutLine();
              actions.refresh();
              actions.refreshCanvas();
            },
          }),
        ]
      : []),
    textButton({
      text: t("CutLines.swapSide"),
      title: t("CutLines.swapSideTitle"),
      className: "edit-cut-lines-swap",
      disabled: !AlterEngine.hasCutLinePicked(),
      onclick: () => {
        AlterEngine.swapCutSide();
        actions.refresh();
        actions.refreshCanvas();
      },
    }),
    textButton({
      text: t("CutLines.keep"),
      title: t("CutLines.keepTitle"),
      className: "edit-cut-lines-keep",
      disabled: !AlterEngine.hasCutLinePicked(),
      onclick: () => {
        const made = AlterEngine.keepAsAnotherPiece();
        Engine.setPendingHistoryLabel(t("CutLines.name"));
        if (made) {
          AlterEngine.allowWholePiece();
          setOpenCuttingPiece(made.next);
          showToast(t("CutLines.kept").replace("{piece}", made.kept).replace("{next}", made.next));
        }
        actions.refresh();
        actions.refreshCanvas();
      },
    }),
    ...notes().map((text) => el("span", { class: "edit-blend-problem" }, [text])),
  ],
  apply: (actions) => void applyCutLines(actions),
  press: (ctx, e, at, isSecondTap) =>
    (AlterEngine.isShapingCutLine() ? shapePress(ctx, e, at, isSecondTap) : undefined) ??
    panDrag(ctx, e, (pt) => {
      if (AlterEngine.pickCutLine(pt, handleTolerance(e))) ctx.redraw();
    }),
};
