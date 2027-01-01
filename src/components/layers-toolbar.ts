import { el } from "@/lib/dom";
import { t } from "@/lib/i18n";
import { createLayerList, Layer, type ShowOnlyActions } from "@/components/layer-list";
import { renderSegmentedControl } from "@/components/segmented-control";
import { ProjectSettings } from "@/views/project/engine";
import { attachScrollPersistence } from "@/lib/scroll-persistence";
import { makeFloatingDraggable } from "@/components/toolbar/floating-drag";
import { renderButton } from "@/components/button";
import { renderPieceMenu, type LayerPieceActions } from "@/components/piece-menu";

type ShowList = "layers" | "pieces";

/** One list of chips: the pattern's layers, or its pieces. */
interface ShowListActions {
  getItems: () => Layer[];
  onChange: () => void;
  onToggleAll: (targetVisible: boolean) => void;
  setVisible?: (item: Layer, visible: boolean) => void;
  showOnly?: ShowOnlyActions;
}

/** The pages of a pattern with fabrics laid out beside it: one is shown at a time. */
interface ShowPageActions {
  getPages: () => { id: string; title: string }[];
  current: () => string | null;
  pick: (id: string) => void;
}

/** The lock on pieces: locked, they can't be moved by mistake. */
interface PieceLockActions {
  isUnlocked: () => boolean;
  toggle: () => void;
  canUndo: () => boolean;
  undo: () => void;
  canReset: () => boolean;
  reset: () => void;
}

interface LayersToolbarActions {
  layers: ShowListActions & { onPiece?: LayerPieceActions };
  pieces: ShowListActions & { lock?: PieceLockActions };
  pages?: ShowPageActions;
  /** Draws the toolbar again, after switching lists. */
  refresh: () => void;
}

// The list last shown, when the pattern has both.
let shown: ShowList = "layers";

/**
 * The project view's Show toolbar: which page is shown (the pattern, or a fabric laid out beside
 * it), then layers or pieces to show or hide (a choice when there are both).
 */
export function renderLayersToolbar(
  settings: ProjectSettings,
  actions: LayersToolbarActions
): HTMLElement {
  if (!settings.showLayers || settings.isCalibrating) {
    return el("div", { style: "display: none" });
  }

  const hasLayers = actions.layers.getItems().length > 0;
  const hasPieces = actions.pieces.getItems().length > 0;
  const current: ShowList = hasLayers && hasPieces ? shown : hasPieces ? "pieces" : "layers";
  const list = actions[current];
  const listComponent = createLayerList(list.getItems, list.onChange, list.onToggleAll, { setVisible: list.setVisible, showOnly: list.showOnly });
  const onPiece = current === "layers" && hasLayers ? actions.layers.onPiece : undefined;
  const pages = actions.pages?.getPages() ?? [];
  const page = actions.pages?.current() ?? null;

  // Nothing to choose from (no layers, no pieces, one page): no toolbar, rather than an empty one.
  if (!hasLayers && !hasPieces && pages.length <= 1) {
    return el("div", { style: "display: none" });
  }

  const toolbar = el("div", { class: "line-settings-toolbar layers-toolbar" }, [
    ...(pages.length > 1 && actions.pages
      ? [el("div", { class: "appearance-tabs-slot show-pages" }, [
          renderSegmentedControl<string>({
            // The pattern's page holds every piece, laid out or not; the others are named for their fabric.
            options: pages.map((p) => ({ value: p.id, label: p.id === "pattern" ? t("Project.allPieces") : p.title })),
            value: page ?? pages[0].id,
            onChange: (next) => actions.pages!.pick(next),
            ariaLabel: t("Edit.fabric"),
            labels: "always",
          }),
        ])]
      : []),
    ...(hasLayers && hasPieces
      ? [el("div", { class: "appearance-tabs-slot" }, [
          renderSegmentedControl<ShowList>({
            options: [
              { value: "layers", label: t("Core.layers") },
              { value: "pieces", label: t("Edit.pieces") },
            ],
            value: current,
            onChange: (next) => {
              shown = next;
              actions.refresh();
            },
            ariaLabel: t("Common.show"),
            labels: "always",
          }),
        ])]
      : []),
    ...(current === "pieces" && hasPieces && actions.pieces.lock ? pieceLockButtons(actions.pieces.lock) : []),
    ...(onPiece && onPiece.getPieces().length > 0 ? [renderPieceMenu(onPiece)] : []),
    ...(hasLayers || hasPieces ? [listComponent.container] : []),
  ]);

  makeFloatingDraggable(toolbar, { id: "project-toolbar", orientation: "horizontal", staysWhenShorter: true });
  attachScrollPersistence(toolbar, "layers-toolbar", "x");
  return toolbar;
}

function pieceLockButtons(lock: PieceLockActions): HTMLElement[] {
  const unlocked = lock.isUnlocked();
  const lockButton = renderButton({
    variant: "ghost",
    iconOnly: true,
    active: unlocked,
    icon: unlocked ? "lock_open" : "lock",
    title: unlocked ? t("Project.lockPieces") : t("Project.unlockPieces"),
    onclick: lock.toggle,
  });
  if (!unlocked) return [lockButton];
  return [
    lockButton,
    renderButton({ variant: "ghost", iconOnly: true, icon: "undo", title: t("Common.undo"), disabled: !lock.canUndo(), onclick: lock.undo }),
    renderButton({ variant: "ghost", iconOnly: true, icon: "reset", title: t("Common.reset"), disabled: !lock.canReset(), onclick: lock.reset }),
  ];
}
