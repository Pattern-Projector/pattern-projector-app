/**
 * A dart. Adding or deepening: a new one, or one on the pattern made deeper or shallower, how much, keeping the seam's length, and which
 * way it's pressed. Moving: a dart that's on the pattern or a wedge, how much of the dart (or the wedge's depth, where there's none), how far the dart's point is from the apex, and which way it's pressed. A fish-eye:
 * how wide, the piece across the seam to carry it onto, and which way it's pressed there.
 */
import { t } from "@/lib/i18n";
import * as AlterEngine from "@/views/edit/alter-engine";
import type { DartSettings } from "@/views/edit/alter-engine";
import { anchoredPopover } from "@/components/anchored-popover";
import { renderDropdown } from "@/components/dropdown";
import { renderSegmentedControl } from "@/components/segmented-control";
import { renderStepper } from "@/components/stepper";
import { openMenuPopover } from "@/views/edit/menu-popover";
import { textButton } from "@/views/edit/toolbar-buttons";
import type { EditActions } from "@/views/edit/toolbar";
import type { AlterationUi } from "./index";
import { alterAmount, showIfReady, sizesNote, toggleAmountUnit } from "./controls";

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

const moreMenu = anchoredPopover();

/** What's changed less often: which way a dart's pressed, and, when adding or deepening one, keeping the seam's length. */
function moreButton(actions: EditActions, redraw: () => void): HTMLElement {
  const adding = AlterEngine.dartKind() === "add";
  const keeps = adding && AlterEngine.dartKeepsSeamLength();
  const button = textButton({
    icon: "more_horiz",
    text: t("Common.more"),
    // Lit when it's on, so it isn't forgotten there.
    active: keeps,
    className: "edit-alter-more",
    onclick: () => openMenuPopover(moreMenu, button, t("Common.more"), "edit-piece-menu", [
      ...(adding
        ? [
            {
              label: t("Dart.keepLength"),
              title: t("Dart.keepLengthTitle"),
              className: "edit-dart-keep-length",
              checked: keeps,
              run: () => {
                AlterEngine.setDartKeepsSeamLength(!keeps);
                redraw();
              },
            },
          ]
        : []),
      {
        label: t("Dart.pressOtherWay"),
        title: t("Dart.pressOtherWayTitle"),
        className: "edit-dart-press",
        checked: AlterEngine.dartPress() === 1,
        run: () => {
          AlterEngine.pressDartOtherWay();
          actions.refreshCanvas();
        },
      },
    ]),
  });
  button.setAttribute("aria-haspopup", "menu");
  button.setAttribute("aria-expanded", "false");
  return button;
}

/** Whether a dart that's on the pattern is moved, or a wedge folded out of the seam. */
function moveChoice(redraw: () => void): HTMLElement {
  const choice = renderDropdown(
    [
      { value: "dart", label: t("Dart.source") },
      { value: "wedge", label: t("Dart.wedge") },
    ],
    AlterEngine.moveSourceIsDart() ? "dart" : "wedge",
    (v) => {
      AlterEngine.setMoveOnPattern(v === "dart");
      redraw();
    },
  );
  choice.classList.add("edit-dart-move-which");
  choice.setAttribute("title", t("Dart.moveWhich"));
  return choice;
}

/** How much of the dart moves, in percent: none leaves it where it is, and less than all of it splits it in two. */
function partStepper(actions: EditActions, showSetBack: () => void) {
  const stepper = renderStepper(
    Math.round(AlterEngine.movePart() * 100),
    0,
    100,
    (val) => {
      AlterEngine.setMovePart(val / 100);
      // How far the point is from the apex is the new dart's once there is one.
      showSetBack();
      showIfReady();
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

/** How far the dart's point is from the apex (the new dart's, once there is one), with the book's set-back for each cup size in its title. */
function setBackStepper(actions: EditActions, apply: () => void, redraw: () => void, sharedUnit: boolean) {
  // In the amount's unit, so one dropdown covers both. The set-back itself is kept in inches.
  const unit = AlterEngine.alterState.spreadUnit === "cm" ? "cm" : "in";
  const perInch = unit === "cm" ? 2.54 : 1;
  const format = (v: number) => AlterEngine.formatFractionOrDecimal(v, unit, 16);
  const cups = Object.entries(AlterEngine.CUP_SET_BACK)
    .map(([cup, inches]) => `${cup} ${format(Number((inches * perInch).toFixed(1 + (unit === "in" ? 2 : 0))))}`)
    .join(", ");
  const title = t("Dart.setBackTitle").replace("{cups}", cups);
  const distance = () => Number((AlterEngine.moveSetBack() * perInch).toFixed(2));
  const stepper = renderStepper(
    distance(),
    0,
    6 * perInch,
    (val) => {
      AlterEngine.setMoveSetBack(val / perInch);
      showIfReady();
      actions.refreshCanvas();
    },
    unit === "cm" ? 0.5 : 0.25,
    false,
    format,
    { prefix: t("Dart.setBack"), ...(sharedUnit ? {} : { unit, onToggleUnit: () => toggleAmountUnit(apply, redraw) }) },
  );
  stepper.querySelector("input")?.setAttribute("aria-label", title);
  stepper.querySelector(".stepper-prefix")?.setAttribute("title", title);
  const input = stepper.querySelector("input");
  input?.setAttribute("title", title);
  /** Brings the field up to date where it stands: drawing the toolbar again would lose a press on Apply right after typing. */
  const show = () => {
    if (input) input.value = format(distance());
  };
  return { stepper, show };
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

export const dartUi: AlterationUi = {
  label: () => t("Edit.dart"),
  menu: () => [
    { group: "darts", icon: "add_dart", label: t("Dart.addOrDeepen"), className: "edit-start-dart" },
    { group: "darts", icon: "move_dart", label: t("Dart.move"), className: "edit-start-move-dart", preset: "move" },
    { group: "darts", icon: "fish_eye_dart", label: t("Dart.fishEye"), className: "edit-start-fish-eye", preset: "fishEye" },
  ],
  stepName: (settings) => {
    const { kind, ...rest } = settings as DartSettings;
    return kind === "move" ? t("part" in rest && rest.part === 0 ? "Dart.lengthChanged" : "Dart.moved") : kind === "fishEye" ? t("Dart.fishEye") : t("Edit.dart");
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
      // The wedge and the set-back are in the one unit, which is on the wedge's amount when there is one.
      const wedge = !AlterEngine.moveSourceIsDart();
      const setBack = setBackStepper(actions, apply, redraw, wedge);
      return [
        moveChoice(redraw),
        // How much of the dart to move, or how deep a wedge to fold out.
        wedge ? alterAmount(apply, redraw) : partStepper(actions, setBack.show),
        setBack.stepper,
        moreButton(actions, redraw),
        ...sizesNote(),
      ];
    }
    const alter = AlterEngine.alterState;
    return [
      // Deeper and shallower are for a dart that's on the pattern.
      renderSegmentedControl<"new" | "add" | "remove">({
        options: [
          { value: "new", text: t("Dart.newShort"), label: t("Dart.new") },
          { value: "add", text: t("Dart.deeperShort"), label: t("Dart.deeper") },
          { value: "remove", text: t("Dart.shallowerShort"), label: t("Dart.shallower") },
        ],
        value: !AlterEngine.dartIsOnPattern() ? "new" : alter.spreadDirection === "remove" ? "remove" : "add",
        onChange: (v) => {
          alter.spreadDirection = v === "remove" ? "remove" : "add";
          AlterEngine.setDartOnPattern(v !== "new");
          redraw();
        },
        ariaLabel: t("Dart.which"),
        className: "edit-dart-which",
      }),
      alterAmount(apply, redraw),
      moreButton(actions, redraw),
      ...sizesNote(),
    ];
  },
};
