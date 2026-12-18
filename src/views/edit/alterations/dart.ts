/**
 * A dart. Adding or deepening: deeper or shallower, how much, keeping the seam's length, and which
 * way it's pressed. Moving: how much of the dart (or the wedge's depth, where there's none), which part turns,
 * how far the new dart's point is set back from the apex, and which way it's pressed. A fish-eye:
 * how wide, the piece across the seam to carry it onto, and which way it's pressed there.
 */
import { el } from "@/lib/dom";
import { t } from "@/lib/i18n";
import * as AlterEngine from "@/views/edit/alter-engine";
import type { DartSettings } from "@/views/edit/alter-engine";
import { renderDropdown } from "@/components/dropdown";
import { renderStepper } from "@/components/stepper";
import { textButton } from "@/views/edit/toolbar-buttons";
import type { EditActions } from "@/views/edit/toolbar";
import type { AlterationUi } from "./index";
import { alterAmount, alterDirection } from "./controls";

function pressButton(actions: EditActions) {
  return textButton({
    text: t("Dart.pressOtherWay"),
    title: t("Dart.pressOtherWayTitle"),
    className: "edit-dart-press",
    onclick: () => {
      AlterEngine.pressDartOtherWay();
      actions.refreshCanvas();
    },
  });
}

/** How much of the dart moves, in percent: less than all of it splits it in two. */
function partStepper(actions: EditActions) {
  const stepper = renderStepper(
    Math.round(AlterEngine.movePart() * 100),
    5,
    100,
    (val) => {
      AlterEngine.setMovePart(val / 100);
      actions.refreshCanvas();
    },
    5,
    false,
    (v) => String(Math.round(v)),
    { unit: "%", prefix: t("Dart.part"), title: t("Dart.partTitle") },
  );
  stepper.querySelector("input")?.setAttribute("aria-label", t("Dart.partTitle"));
  return stepper;
}

/** How far the new dart's point is from the apex, with the book's set-back for each cup size in its title. */
function setBackStepper(actions: EditActions) {
  const cups = Object.entries(AlterEngine.CUP_SET_BACK)
    .map(([cup, inches]) => `${cup} ${AlterEngine.formatFractionOrDecimal(inches, "in", 16)}`)
    .join(", ");
  const stepper = renderStepper(
    AlterEngine.moveSetBack(),
    0,
    6,
    (val) => {
      AlterEngine.setMoveSetBack(val);
      actions.refreshCanvas();
    },
    0.25,
    false,
    (v) => AlterEngine.formatFractionOrDecimal(v, "in", 16),
    { unit: "in", prefix: t("Dart.setBack"), title: t("Dart.setBackTitle").replace("{cups}", cups) },
  );
  stepper.querySelector("input")?.setAttribute("aria-label", t("Dart.setBackTitle").replace("{cups}", cups));
  return stepper;
}

/** The piece across the seam from a fish-eye, to carry it onto. Not there when there's no piece it could be. */
function otherPieceChoice(redraw: () => void): HTMLElement[] {
  const pieces = AlterEngine.fishEyeOtherPieces();
  const chosen = AlterEngine.fishEyeOtherPiece();
  if (pieces.length === 0 && !chosen) return [];
  const names = [...new Set([...(chosen ? [chosen] : []), ...pieces.map((l) => l.name)])];
  const choice = renderDropdown(
    [{ value: "", label: t("Dart.onePiece") }, ...names.map((name) => ({ value: name, label: name }))],
    chosen ?? "",
    (name) => {
      AlterEngine.setFishEyeOtherPiece(AlterEngine.layerNamed(name));
      redraw();
    },
  );
  choice.classList.add("edit-dart-other-piece");
  choice.setAttribute("title", t("Dart.otherPieceTitle"));
  return [choice];
}

/** On a piece with several sizes: that the dart's on the largest, and how to have it in another. */
function sizesNote(): HTMLElement[] {
  return AlterEngine.dartOnLargestSize() ? [el("span", { class: "edit-blend-problem edit-dart-sizes-note" }, [t("Dart.largestSize")])] : [];
}

export const dartUi: AlterationUi = {
  label: () => t("Edit.dart"),
  menu: () => [
    { icon: "dart", label: t("Dart.addOrDeepen"), className: "edit-start-dart" },
    { icon: "dart", label: t("Dart.move"), className: "edit-start-move-dart", preset: "move" },
    { icon: "fish_eye_dart", label: t("Dart.fishEye"), className: "edit-start-fish-eye", preset: "fishEye" },
  ],
  stepName: (settings) => {
    const kind = (settings as DartSettings).kind;
    return kind === "move" ? t("Dart.moved") : kind === "fishEye" ? t("Dart.fishEye") : t("Edit.dart");
  },
  controls: (actions) => {
    const redraw = () => {
      actions.refresh();
      actions.refreshCanvas();
    };
    const apply = () => {
      AlterEngine.refreshAlteration();
      actions.refreshCanvas();
    };
    if (AlterEngine.dartKind() === "fishEye") return [alterAmount(apply, redraw), ...otherPieceChoice(redraw), pressButton(actions), ...sizesNote()];
    if (AlterEngine.dartKind() === "move") {
      return [
        // How much of the dart to move, or, where there's none, the wedge to fold out.
        AlterEngine.moveSourceIsDart() ? partStepper(actions) : alterAmount(apply, redraw),
        textButton({
          text: t("Edit.swapSide"),
          title: t("Dart.swapSideTitle"),
          active: AlterEngine.moveSwapped(),
          className: "edit-dart-swap-side",
          onclick: () => {
            AlterEngine.swapMoveSide();
            redraw();
          },
        }),
        setBackStepper(actions),
        pressButton(actions),
        ...sizesNote(),
      ];
    }
    return [
      alterDirection(
        { text: t("Dart.deeperShort"), label: t("Dart.deeper") },
        { text: t("Dart.shallowerShort"), label: t("Dart.shallower") },
        () => {
          apply();
          actions.refresh();
        },
      ),
      alterAmount(apply, redraw),
      textButton({
        text: t("Dart.keepLength"),
        title: t("Dart.keepLengthTitle"),
        active: AlterEngine.dartKeepsSeamLength(),
        className: "edit-dart-keep-length",
        onclick: () => {
          AlterEngine.setDartKeepsSeamLength(!AlterEngine.dartKeepsSeamLength());
          redraw();
        },
      }),
      pressButton(actions),
      ...sizesNote(),
    ];
  },
};
