/**
 * What the drawer shows of a piece's alterations, in the panel under it: its slash and spread
 * steps, each to change and the last one to delete, or its bust adjustment or added seam.
 */
import { el } from "@/lib/dom";
import { t } from "@/lib/i18n";
import { renderButton } from "@/components/button";
import * as Engine from "@/views/edit/engine";
import * as AlterEngine from "@/views/edit/alter-engine";
import type { SlashStep } from "@/views/edit/alter/types";

/**
 * The pieces the drawer lists: the pieces that can be laid out (not those put away, see
 * putAwayPieceNames), and while an alteration is made, not the piece being altered, which its
 * copy stands in for.
 */
export function listedPieces(): paper.Layer[] {
  const alter = AlterEngine.alterState;
  const altering = alter.mode === "none" ? [] : [alter.originalLayerName, alter.stepPieceName];
  return Engine.getLayoutPieces().filter((layer) => !altering.includes(layer.name));
}

/** A piece's name in the list: while one of its steps is changed, its copy goes by the piece's name. */
export function shownPieceName(layer: paper.Layer): string {
  const alter = AlterEngine.alterState;
  return alter.stepPieceName && layer.name === alter.alteredLayerName ? alter.stepPieceName : layer.name;
}

function stepName(step: SlashStep): string {
  const kind = AlterEngine.stepKind(step);
  return kind === "lengthen" ? t("Edit.lengthen") : kind === "shorten" ? t("Edit.shorten") : t("Edit.slashSpread");
}

function stepAmount(step: Pick<SlashStep, "spreadAmount" | "spreadUnit">): string {
  return `${AlterEngine.formatFractionOrDecimal(step.spreadAmount, step.spreadUnit, 16)} ${step.spreadUnit}`;
}

/**
 * Shows the open step's amount in the drawer as it's typed in the toolbar, without drawing the
 * drawer again under the field being typed in.
 */
export function showOpenStepAmount() {
  const amount = document.querySelector(".edit-alter-step.is-editing .edit-alter-step-amount");
  if (amount) amount.textContent = stepAmount(AlterEngine.alterState);
}

/** The step being changed, as it stands. */
function currentStep(): SlashStep {
  const alter = AlterEngine.alterState;
  return {
    type: "slash_spread",
    originalLayerName: alter.stepOriginalName,
    spreadAmount: alter.spreadAmount,
    spreadUnit: alter.spreadUnit,
    spreadDirection: alter.spreadDirection,
    spreadType: alter.spreadType,
    slashMethod: alter.slashMethod,
    slashStart: alter.slashStart ? { x: alter.slashStart.x, y: alter.slashStart.y } : null,
    slashEnd: alter.slashEnd ? { x: alter.slashEnd.x, y: alter.slashEnd.y } : null,
    lengthen: alter.lengthen,
  };
}

/** One line of the list: a name and an amount, to select; and an × to delete it, if it can be. */
function alterationRow(o: {
  name: string;
  amount: string;
  editing: boolean;
  disabled: boolean;
  onSelect: () => void;
  onDelete: (() => void) | null;
}): HTMLElement {
  const select = () => {
    if (!o.disabled) o.onSelect();
  };
  return el("div", {
    class: `edit-alter-step ${o.editing ? "is-editing" : ""}`.trim(),
    role: "button",
    tabindex: o.disabled ? "-1" : "0",
    "aria-current": o.editing ? "step" : "false",
    ...(o.disabled ? { "aria-disabled": "true" } : {}),
    onclick: select,
    onkeydown: (e: KeyboardEvent) => {
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        select();
      }
    },
  }, [
    el("span", { class: "edit-alter-step-text" }, [
      el("span", { class: "edit-alter-step-name" }, [o.name]),
      el("span", { class: "edit-alter-step-amount" }, [o.amount]),
    ]),
    ...(o.onDelete
      ? [renderButton({
          variant: "ghost",
          iconOnly: true,
          className: "edit-alter-step-delete",
          icon: "close",
          title: t("Common.delete"),
          label: "",
          ariaLabel: t("Common.delete"),
          onclick: (e: Event) => {
            e.stopPropagation();
            o.onDelete?.();
          },
        })]
      : []),
  ]);
}

/** A bust adjustment or an added seam: one alteration, changed or taken off as a whole. */
function otherAlterationName(layer: paper.Layer): string | null {
  const type = layer.data?.alterationRecord?.type;
  return type === "bust_adjustment" ? t("Edit.bustAdjustment") : type === "add_seam" ? t("Edit.addSeam") : null;
}

/**
 * A piece's alterations, under it in the drawer: its slash and spread steps (each to change, the
 * last to delete), or its bust adjustment or added seam; then Add alteration, and a hint. While a
 * slash and spread is made on the piece, the step being made is in the list.
 */
export function renderAlterations(
  layer: paper.Layer,
  actions: { refresh: () => void; refreshCanvas: () => void },
  addMenu: (button: HTMLElement) => void,
): HTMLElement | null {
  const alter = AlterEngine.alterState;
  const altering = alter.mode !== "none" && layer.name === alter.alteredLayerName;
  // Another piece is being altered: this one's alterations wait.
  if (alter.mode !== "none" && !altering) return null;
  const slashOpen = altering && alter.mode === "slash_spread";
  const steps = slashOpen ? [...alter.stepsBefore, currentStep(), ...alter.stepsAfter] : AlterEngine.alterationSteps(layer);
  const editingAt = slashOpen ? alter.stepsBefore.length : -1;
  const redraw = () => {
    actions.refresh();
    actions.refreshCanvas();
  };
  // The piece the steps belong to: while one is open, the list is the copy's, standing in for it.
  const pieceName = shownPieceName(layer);
  const change = (index: number) => {
    if (index === editingAt) return;
    // The step that's open is applied first, so what was done to it isn't lost.
    if (slashOpen && alter.spreadAmount > 0) AlterEngine.commitAlteration();
    const piece = Engine.paperScope?.project.layers.find((l) => l.name === pieceName) ?? layer;
    AlterEngine.changeSlashStep(piece, index);
    Engine.setPendingHistoryLabel(t("Edit.changedAlteration"));
    redraw();
  };

  const rows = steps.map((step, index) => alterationRow({
    name: stepName(step),
    amount: stepAmount(step),
    editing: index === editingAt,
    // A new step being made isn't one of the piece's yet: it can't be gone back to.
    disabled: slashOpen && !alter.stepPieceName,
    onSelect: () => change(index),
    onDelete: !slashOpen && index === steps.length - 1
      ? () => {
          Engine.setPendingHistoryLabel(t(steps.length > 1 ? "Edit.deletedAlterationStep" : "Edit.revertedAlteration"));
          AlterEngine.deleteAlterationStep(layer, index);
          redraw();
        }
      : null,
  }));

  const other = !altering && steps.length === 0 ? otherAlterationName(layer) : null;
  if (other) {
    const record = layer.data?.alterationRecord;
    rows.push(alterationRow({
      name: other,
      amount: typeof record?.spreadAmount === "number" ? stepAmount(record) : "",
      editing: false,
      disabled: false,
      onSelect: () => {
        layer.activate();
        Engine.settings.activeLayerName = layer.name;
        AlterEngine.reopenAlteration(layer);
        Engine.setPendingHistoryLabel(t("Edit.changedAlteration"));
        redraw();
      },
      onDelete: () => {
        Engine.setPendingHistoryLabel(t("Edit.revertedAlteration"));
        AlterEngine.revertAlteration(layer);
        redraw();
      },
    }));
  }

  // Why only the last step has an ×.
  const hint = !slashOpen && steps.length > 1 ? t("Edit.lastStepHint") : null;

  const add = renderButton({
    variant: "ghost",
    icon: "add",
    text: t("Edit.addAlteration"),
    className: "edit-cutting-add edit-alter-step-add",
    disabled: altering,
    onclick: (e: Event) => {
      e.stopPropagation();
      addMenu(e.currentTarget as HTMLElement);
    },
  });
  return el("div", { class: "edit-alter-steps" }, [
    ...rows,
    el("div", { class: "edit-alter-step-actions" }, [add]),
    ...(hint ? [el("p", { class: "edit-drawer-note edit-alter-hint" }, [hint])] : []),
  ]);
}
