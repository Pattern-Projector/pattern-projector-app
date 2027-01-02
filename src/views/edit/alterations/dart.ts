/**
 * The dart tools. Adding one: how deep, keeping the seam's length, and which way it's pressed. Changing one that's on the
 * pattern: how much deeper or shallower, how far its point is from the apex, how much of it moves, and the shape of its legs. Moving a wedge: its
 * depth, and how far the new dart's point is from the apex. A fish-eye: how wide, the piece across the seam to carry it onto,
 * and which way it's pressed there.
 */
import { el } from "@/lib/dom";
import { t } from "@/lib/i18n";
import * as AlterEngine from "@/views/edit/alter-engine";
import type { ChangeDartSettings, DartSettings, MoveDartSettings } from "@/views/edit/alter-engine";
import { anchoredPopover } from "@/components/anchored-popover";
import { renderDropdown } from "@/components/dropdown";
import { renderSegmentedControl } from "@/components/segmented-control";
import { renderStepper } from "@/components/stepper";
import { openMenuPopover } from "@/views/edit/menu-popover";
import { textButton } from "@/views/edit/toolbar-buttons";
import type { EditActions } from "@/views/edit/toolbar";
import type { AlterationUi } from "./index";
import { alterAmount, alterDirection, showIfReady, sizesNote, toggleAmountUnit } from "./controls";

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

/** Narrower than this, a dart's depth isn't in the toolbar until it's asked for from More. */
const NARROW = 720;
/** It's been asked for. */
let showsDepth = false;

/** Whether the depth's in the toolbar when changing a dart: where there's room, once it's asked for, or while there's one set. */
const hasDepth = () => window.innerWidth >= NARROW || showsDepth || AlterEngine.alterState.spreadAmount > 0;

/** What's changed less often: which way a dart's pressed, and, when adding or changing one, keeping the seam's length, the shape of its legs and, on a narrow screen, its depth. */
function moreButton(actions: EditActions, redraw: () => void): HTMLElement {
  const kind = AlterEngine.dartKind();
  const keeps = kind !== "move" && AlterEngine.dartKeepsSeamLength();
  const button = textButton({
    icon: "more_horiz",
    text: t("Common.more"),
    // Lit when one's on, so it isn't forgotten there.
    active: keeps || AlterEngine.dartIsPressedOver(),
    className: "edit-alter-more",
    onclick: () => openMenuPopover(moreMenu, button, t("Common.more"), "edit-piece-menu", [
      ...(kind === "change" && window.innerWidth < NARROW
        ? [
            {
              label: t("Dart.depth"),
              title: t("Dart.depthTitle"),
              className: "edit-dart-depth",
              checked: hasDepth(),
              run: () => {
                showsDepth = !hasDepth();
                // Put away, it's back to as deep as it was.
                if (!showsDepth) AlterEngine.alterState.spreadAmount = 0;
                AlterEngine.refreshAlteration();
                redraw();
              },
            },
          ]
        : []),
      ...(kind === "change"
        ? [
            {
              label: t("Dart.contour"),
              title: t("Dart.contourTitle"),
              className: "edit-dart-contour-item",
              checked: AlterEngine.showsDartContour(),
              run: () => {
                AlterEngine.showDartContour(!AlterEngine.showsDartContour());
                redraw();
              },
            },
          ]
        : []),
      ...(kind !== "move"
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
        checked: AlterEngine.dartIsPressedOver(),
        run: () => {
          AlterEngine.pressDartOtherWay();
          redraw();
        },
      },
    ]),
  });
  button.setAttribute("aria-haspopup", "menu");
  button.setAttribute("aria-expanded", "false");
  return button;
}

/** How much wider or narrower a dart starts when its contour's chosen, in inches and in cm. A dart has less room to be narrower. */
const CONTOUR_START = { fitted: { in: 1 / 4, cm: 0.5 }, looser: { in: 1 / 8, cm: 0.3 } };

/** The shape of the dart's legs, and unless they're straight, how much they curve. In the unit that's in the toolbar already. */
function contourControls(actions: EditActions, redraw: () => void): HTMLElement[] {
  const unit = AlterEngine.alterState.spreadUnit === "cm" ? "cm" : "in";
  const perInch = unit === "cm" ? 2.54 : 1;
  const inches = AlterEngine.dartContour();
  const shape = AlterEngine.contourShape(inches);
  const sign = shape === "looser" ? -1 : 1;
  const choice = renderSegmentedControl<ReturnType<typeof AlterEngine.contourShape>>({
    options: [
      { value: "straight", text: t("Dart.straight"), label: t("Dart.straightTitle") },
      { value: "fitted", text: t("Dart.fitted"), label: t("Dart.fittedTitle") },
      { value: "looser", text: t("Dart.looser"), label: t("Dart.looserTitle") },
    ],
    value: shape,
    onChange: (to) => {
      const amount = to === "straight" ? 0 : Math.abs(AlterEngine.dartContour()) || CONTOUR_START[to][unit] / perInch;
      AlterEngine.setDartContour(to === "looser" ? -amount : amount);
      redraw();
    },
    ariaLabel: t("Dart.contour"),
    className: "edit-dart-contour",
  });
  if (shape === "straight") return [choice];
  const stepper = renderStepper(
    Number((Math.abs(inches) * perInch).toFixed(3)),
    0,
    3 * perInch,
    (val) => {
      AlterEngine.setDartContour((sign * val) / perInch);
      showIfReady();
      actions.refreshCanvas();
    },
    unit === "cm" ? 0.25 : 0.125,
    false,
    (v) => AlterEngine.formatFractionOrDecimal(v, unit, 16),
    { title: t("Dart.contourAmount") },
  );
  stepper.querySelector("input")?.setAttribute("aria-label", t("Dart.contourAmount"));
  return [choice, stepper];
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
  return [el("label", { class: "edit-dart-other" }, [t("Dart.otherPiece"), choice])];
}

/** A step's name when none of the dart moved: for the one thing that was changed, or that it was changed. */
function changeName(s: ChangeDartSettings | MoveDartSettings): string {
  const [deeper, keepsOrPressed] = s.kind === "change" ? [s.depth > 0, s.ownPress !== undefined] : [false, false];
  const shaped = s.kind === "change" && s.contour !== undefined;
  if ([deeper, s.setsOwnPoint, shaped].filter(Boolean).length > 1) return t("Dart.changed");
  return t(shaped ? "Dart.contourChanged" : deeper ? "Dart.depthChanged" : s.setsOwnPoint ? "Dart.lengthChanged" : keepsOrPressed ? "Dart.changed" : "Dart.change");
}

export const dartUi: AlterationUi = {
  label: () => t("Edit.dart"),
  menu: () => [
    { group: "darts", icon: "add_dart", label: t("Dart.add"), className: "edit-start-dart" },
    { group: "darts", icon: "change_dart", label: t("Dart.change"), className: "edit-start-change-dart", preset: "change" },
    { group: "darts", icon: "move_dart", label: t("Dart.moveWedge"), className: "edit-start-move-wedge", preset: "move" },
    { group: "darts", icon: "fish_eye_dart", label: t("Dart.fishEye"), className: "edit-start-fish-eye", preset: "fishEye" },
  ],
  stepName: (settings) => {
    const s = settings as DartSettings;
    if (s.kind === "fishEye") return t("Dart.fishEye");
    if (s.kind === "move" || s.kind === "change") return s.part === 0 ? changeName(s) : t("Dart.moved");
    return t("Edit.dart");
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
    if (AlterEngine.dartKind() === "fishEye") {
      const width = alterAmount(apply, redraw);
      const other = otherPieceChoice(redraw);
      // Once it crosses the seam, the piece to carry it onto comes first, where it's in view on a phone.
      return [...(AlterEngine.fishEyeCrosses() ? [...other, width] : [width, ...other]), pressButton(actions), ...sizesNote()];
    }
    const more = moreButton(actions, redraw);
    if (AlterEngine.dartKind() === "change") {
      const depth = hasDepth();
      const setBack = setBackStepper(actions, apply, redraw, depth);
      return [
        // In the one unit, which is on the depth when it's there.
        ...(depth
          ? [
              alterDirection({ text: t("Dart.deeperShort"), label: t("Dart.deeper") }, { text: t("Dart.shallowerShort"), label: t("Dart.shallower") }, () => {
                apply();
                redraw();
              }),
              alterAmount(apply, redraw),
            ]
          : []),
        // How much moves comes first, where it's in view on a phone.
        partStepper(actions, setBack.show),
        setBack.stepper,
        ...(AlterEngine.showsDartContour() ? contourControls(actions, redraw) : []),
        more,
        ...sizesNote(),
      ];
    }
    // The wedge and the set-back are in the one unit, which is on the wedge's amount.
    if (AlterEngine.dartKind() === "move") return [alterAmount(apply, redraw), setBackStepper(actions, apply, redraw, true).stepper, more, ...sizesNote()];
    return [alterAmount(apply, redraw), more, ...sizesNote()];
  },
};
