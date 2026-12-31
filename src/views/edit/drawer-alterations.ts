/**
 * What the drawer shows of a piece's alterations, in the panel under it: its slash and spread
 * steps, each to change and the last one to delete, or its other alteration.
 */
import { el } from "@/lib/dom";
import { t } from "@/lib/i18n";
import { renderButton } from "@/components/button";
import * as Engine from "@/views/edit/engine";
import * as AlterEngine from "@/views/edit/alter-engine";
import type { SavedAlteration } from "@/views/edit/alter/types";
import { alterationUi } from "@/views/edit/alterations";

/**
 * The pieces the drawer lists: the pieces that can be laid out (not those put away, see
 * putAwayPieceNames), and while an alteration is made, not the piece being altered (or the other
 * piece altered with it), which its copy stands in for. In the order they're listed.
 */
export function listedPieces(): paper.Layer[] {
  const alter = AlterEngine.alterState;
  const altering = alter.mode === "none" ? [] : [alter.originalLayerName, alter.stepPieceName, alter.cfOriginalLayerName];
  return Engine.inPieceOrder(Engine.getLayoutPieces().filter((layer) => !altering.includes(layer.name)));
}

/** A piece's name in the list: while one of its steps is changed, its copy goes by the piece's name. */
export function shownPieceName(layer: paper.Layer): string {
  const alter = AlterEngine.alterState;
  return alter.stepPieceName && layer.name === alter.alteredLayerName ? alter.stepPieceName : layer.name;
}

/** A step's name in the list: its alteration's, or what it was started as (a lengthen, say). */
function stepName(step: SavedAlteration): string {
  const ui = alterationUi(step.type);
  const settings = AlterEngine.settingsOf(step);
  return settings != null && ui.stepName ? ui.stepName(settings) : ui.label();
}

/** How much, beside a step's name. */
function stepAmount(step: SavedAlteration): string {
  const settings = AlterEngine.settingsOf(step);
  const summary = AlterEngine.alterationDef(step.type).summary;
  return settings != null && summary ? summary(settings) : "";
}

/** The step being made or changed, as it stands. */
function currentStep(): SavedAlteration | null {
  const alter = AlterEngine.alterState;
  const def = AlterEngine.openDefinition();
  if (!def || !AlterEngine.isRegistered(alter.mode)) return null;
  return { type: alter.mode, v: def.version, originalLayerName: alter.stepOriginalName, settings: def.current() };
}

/**
 * Shows the open step's amount in the drawer as it's typed in the toolbar, without drawing the
 * drawer again under the field being typed in.
 */
export function showOpenStepAmount() {
  const amount = document.querySelector(".edit-alter-step.is-editing .edit-alter-step-amount");
  const step = currentStep();
  if (amount && step) amount.textContent = stepAmount(step);
}

/** One line of the list: a name and an amount, to select; a button to repeat it on another piece, and an × to delete it, if it can be. */
function alterationRow(o: {
  name: string;
  amount: string;
  editing: boolean;
  disabled: boolean;
  onSelect: () => void;
  onDelete: (() => void) | null;
  onRepeat?: ((button: HTMLElement) => void) | null;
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
      // Not on a button in the row: that's pressed instead.
      if (e.target === e.currentTarget && (e.key === "Enter" || e.key === " ")) {
        e.preventDefault();
        select();
      }
    },
  }, [
    el("span", { class: "edit-alter-step-text" }, [
      el("span", { class: "edit-alter-step-name" }, [o.name]),
      el("span", { class: "edit-alter-step-amount" }, [o.amount]),
    ]),
    ...(o.onRepeat
      ? [renderButton({
          variant: "ghost",
          iconOnly: true,
          className: "edit-alter-step-repeat",
          icon: "repeat_piece",
          title: t("Edit.repeatStep"),
          label: "",
          ariaLabel: t("Edit.repeatStep"),
          onclick: (e: Event) => {
            e.stopPropagation();
            o.onRepeat?.(e.currentTarget as HTMLElement);
          },
        })]
      : []),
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

/** An alteration that isn't a step (adding a seam, or a bust adjustment): changed or taken off as a whole. Its name and how much. */
function otherAlteration(layer: paper.Layer): { name: string; amount: string } | null {
  const record = layer.data?.alterationRecord;
  return AlterEngine.isRegistered(record?.type) ? { name: stepName(record), amount: stepAmount(record) } : null;
}

/**
 * The alterations a piece has been through, first to last, including those of the pieces it was
 * made from: one that alters two pieces, or splits one, starts a list of its own.
 */
function history(layer: paper.Layer | null | undefined): SavedAlteration[] {
  if (!layer) return [];
  const record = layer.data?.alterationRecord;
  const steps = AlterEngine.alterationSteps(layer);
  const own = steps.length > 0 ? steps : AlterEngine.isRegistered(record?.type) ? [record as SavedAlteration] : [];
  return [...history(layerNamed(Engine.alterationOriginalName(layer))), ...own];
}

function layerNamed(name: string | null): paper.Layer | undefined {
  return Engine.paperScope?.project.layers.find((l) => l.name === name);
}

/**
 * A piece's alterations, under it in the drawer: its slash and spread steps (each to change, the
 * last to delete), or its bust adjustment or added seam, after any made before it (listed, but
 * not to be changed from here); then Add alteration, and a hint. While a
 * slash and spread is made on the piece, the step being made is in the list. `repeatMenu` opens the
 * list of pieces a step can be repeated on.
 */
export function renderAlterations(
  layer: paper.Layer,
  actions: { refresh: () => void; refreshCanvas: () => void },
  addMenu: (button: HTMLElement) => void,
  repeatMenu: (button: HTMLElement, index: number) => void,
): HTMLElement | null {
  const alter = AlterEngine.alterState;
  const altering = alter.mode !== "none" && layer.name === alter.alteredLayerName;
  // Another piece is being altered: this one's alterations wait.
  if (alter.mode !== "none" && !altering) return null;
  const open = altering ? currentStep() : null;
  const stepOpen = !!open && AlterEngine.isStepAlteration(open.type);
  const steps = stepOpen ? [...alter.stepsBefore, open!, ...alter.stepsAfter] : AlterEngine.alterationSteps(layer);
  const editingAt = stepOpen ? alter.stepsBefore.length : -1;
  const redraw = () => {
    actions.refresh();
    actions.refreshCanvas();
  };
  // The piece the steps belong to: while one is open, the list is the copy's, standing in for it.
  const pieceName = shownPieceName(layer);
  const change = (index: number) => {
    if (index === editingAt) return;
    // The step that's open is applied first, so what was done to it isn't lost.
    if (stepOpen && AlterEngine.isAlterationReady()) AlterEngine.commitAlteration();
    const piece = Engine.paperScope?.project.layers.find((l) => l.name === pieceName) ?? layer;
    AlterEngine.changeStep(piece, index);
    Engine.setPendingHistoryLabel(t("Edit.changedAlteration"));
    redraw();
  };

  const canRepeatHere = !altering && AlterEngine.repeatPieces(layer).length > 0;
  const rows = steps.map((step, index) => alterationRow({
    name: stepName(step),
    amount: stepAmount(step),
    editing: index === editingAt,
    // A new step being made isn't one of the piece's yet: it can't be gone back to.
    disabled: stepOpen && !alter.stepPieceName,
    onSelect: () => change(index),
    onDelete: !stepOpen && index === steps.length - 1
      ? () => {
          Engine.setPendingHistoryLabel(t(steps.length > 1 ? "Edit.deletedAlterationStep" : "Edit.revertedAlteration"));
          AlterEngine.deleteAlterationStep(layer, index);
          redraw();
        }
      : null,
    onRepeat: canRepeatHere && AlterEngine.canRepeat(step) ? (button) => repeatMenu(button, index) : null,
  }));

  const other = !altering && steps.length === 0 ? otherAlteration(layer) : null;
  if (other) {
    rows.push(alterationRow({
      name: other.name,
      amount: other.amount,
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

  // The piece as it was before all of these, to compare with.
  const original = altering ? (alter.stepOriginalName ?? alter.originalLayerName) : Engine.alterationOriginalName(layer);
  const hasOriginal = !!original && !!layerNamed(original);

  const earlier = history(layerNamed(original));
  rows.unshift(...earlier.map((step) => alterationRow({
    name: stepName(step),
    amount: stepAmount(step),
    editing: false,
    disabled: true,
    onSelect: () => {},
    onDelete: null,
  })));

  // Why some can't be changed, or only the last step has an ×.
  const hint = stepOpen ? null : earlier.length > 0 ? t("Edit.earlierStepsHint") : steps.length > 1 ? t("Edit.lastStepHint") : null;
  const showing = hasOriginal && AlterEngine.isOriginalShown(original!);
  const compare = rows.length > 0 && hasOriginal
    ? renderButton({
        variant: "ghost",
        icon: showing ? "visibility" : "visibility_off",
        text: t("Edit.showOriginal"),
        active: showing,
        className: "edit-alter-show-original",
        onclick: (e: Event) => {
          e.stopPropagation();
          AlterEngine.setOriginalShown(showing ? null : original);
          redraw();
        },
      })
    : null;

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
    ...(compare ? [compare] : []),
    ...rows,
    el("div", { class: "edit-alter-step-actions" }, [add]),
    ...(hint ? [el("p", { class: "edit-drawer-note edit-alter-hint" }, [hint])] : []),
  ]);
}
