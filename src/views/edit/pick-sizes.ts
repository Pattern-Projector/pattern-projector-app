/**
 * Picking a pattern's sizes by their lines, for New size: a tap on a line picks every line drawn
 * like it as one size, or lets it go, and Use sizes keeps them. For a pattern without size layers,
 * when its sizes weren't found or were found wrong. Once the sizes have layers, it's the ones that
 * were missed that are picked, and Add gives them layers too. A drag still pans.
 *
 * Two sizes drawn the same are picked as one. A tap on the other one's line, across from the first on
 * the same piece, tells them apart everywhere (see `splitSizeStyle`).
 */
import { el, showToast } from "@/lib/dom";
import { t, tCount } from "@/lib/i18n";
import { renderButton } from "@/components/button";
import * as Engine from "./engine";
import { renderPickingToolbar } from "./join-toolbar";
import { lineSample } from "./line-sample";
import { sayNoSizes } from "./no-sizes";

interface PickActions {
  refresh: () => void;
  refreshCanvas: () => void;
}

/** The line styles picked, one for each size; null when not picking. */
let picked: string[] | null = null;
/** The lines told apart by hand from others drawn like them, and the line last tapped to pick each style. */
let splits: Engine.SplitLines = new Map();
let tapped = new Map<string, paper.Item>();
/** Whether they're sizes that were missed, to add to those with layers. */
let isAdding = false;
/** Lines highlighted to show sizes that weren't found; null when none are. */
let missed: paper.Item[] | null = null;
/** The highlights on the canvas, and the picks or lines they show. */
let marks: { of: readonly unknown[]; items: paper.Item[] } | null = null;

export function isPickingSizes(): boolean {
  return picked !== null;
}

/** Starts picking, with the sizes known so far picked, or the ones missed when the sizes have layers. */
export function startPickingSizes(): void {
  Engine.deselectEverything();
  isAdding = Engine.canAddMissedSizes();
  picked = isAdding ? [] : Engine.knownStyleSizes();
  splits = isAdding ? new Map() : Engine.splitLines();
  tapped = new Map();
  missed = null;
}

/** Highlights the lines of sizes that weren't found, until a tap or another tool. */
export function showMissedSizes(lines: paper.Item[]): void {
  missed = lines;
}

export const isShowingMissedSizes = (): boolean => missed !== null;

/** Stops without changing the sizes (Cancel, Escape, another tool), if picking or showing sizes that weren't found. */
export function cancelPickingSizes(): boolean {
  if (!picked && !missed) return false;
  picked = null;
  missed = null;
  return true;
}

const stylesNow = () => (isAdding ? Engine.leftOverStyles() : Engine.sizeStyles(splits));
const linesPicked = (styles: readonly string[]) => Engine.linesInStyles(styles, stylesNow());

function toggle(style: string, line?: paper.Item): void {
  if (!picked) return;
  const before = tapped.get(style);
  tapped.delete(style);
  if (!picked.includes(style)) {
    picked = [...picked, style];
    if (line) tapped.set(style, line);
    return;
  }
  // Another line drawn like the one picked can be another size.
  const split = !isAdding && line && before && before !== line && before.isInserted() ? Engine.splitSizeStyle(before, line, splits) : null;
  if (!split) {
    picked = picked.filter((s) => s !== style);
    splits = Engine.withoutUnpicked(splits, picked);
    return;
  }
  splits = split.splits;
  picked = [...picked, split.style];
  tapped.set(style, before!).set(split.style, line!);
  showToast(t("Edit.sizesToldApart"), 6000);
}

/** A tap while picking: the lines drawn like the one tapped are picked as a size, or let go. */
export function handlePickSizesTap(pt: paper.Point, tolerance: number, cleanUp?: () => void): void {
  const line = Engine.findSizeLineAtPoint(pt, tolerance);
  const style = line && stylesNow()(line);
  if (style) toggle(style, line);
  // A line of a size there is can't be another's.
  else if (line) showToast(t("Edit.sizeHasLayer"));
  else if (Engine.isFilledDashAt(pt, tolerance, Engine.gradablePieces().filter((l) => l.visible))) {
    showToast(t("Edit.filledDashCleanUp"), { durationMs: 8000, ...(cleanUp ? { action: { label: t("Edit.cleanUpOffer"), onClick: cleanUp } } : {}) });
  }
}

/** The lines of the sizes picked, or of those that weren't found, with a wide band of colour under each. */
export function renderSizePicks(): void {
  const scope = Engine.paperScope;
  // Drawn already, and not taken away since (by Undo): a pattern can have thousands of lines.
  if (!scope || (marks && marks.of === (picked ?? missed) && marks.items.every((i) => i.isInserted()))) return;
  marks?.items.forEach((i) => i.remove());
  marks = null;
  const of = picked ?? missed;
  if (!of) return;
  const lines = picked ? [...linesPicked(picked).values()].flat() : missed!;
  const items: paper.Item[] = [];
  for (const line of lines) {
    if (!line.visible || !line.isInserted()) continue;
    const band = line.clone({ insert: false });
    band.data = { isHelper: true, isSizePick: true };
    band.selected = false;
    band.fillColor = null;
    band.strokeColor = new scope.Color(Engine.EDIT_ANNOTATION_COLOR);
    band.dashArray = [];
    band.opacity = 0.45;
    band.strokeWidth = 8;
    band.strokeScaling = false;
    band.insertBelow(line);
    items.push(band);
  }
  marks = { of, items };
}

/** Keeps the sizes picked, and says how many were found from them once that's worked out. */
function useSizes(actions: PickActions): void {
  if (!picked || picked.length < 2) return;
  const styles = picked;
  picked = null;
  Engine.pushHistory();
  Engine.keepSplitLines(splits);
  Engine.settings.styleSizes = styles;
  Engine.saveSettings();
  actions.refresh();
  actions.refreshCanvas();
  Engine.whenSizesFound((count) => {
    const found = count >= 2 ? Engine.styleSizes() : styles;
    const lost = Engine.linesInStyles(styles.filter((s) => !found.includes(s)));
    if (lost.size > 0) showMissedSizes([...lost.values()].flat());
    const said = lost.size > 0 ? t("Edit.sizesPickedSome").replace("{n}", String(count)).replace("{total}", String(count + lost.size)) : tCount("Edit.sizesPicked", count);
    if (count < 2 && lost.size === 0) sayNoSizes();
    else showToast(said, lost.size > 0 ? 10000 : 6000);
    actions.refresh();
    actions.refreshCanvas();
  });
}

/** Adds the missed sizes picked to the others, and says where they went. */
function addSizes(actions: PickActions): void {
  if (!picked || picked.length === 0) return;
  const styles = picked;
  // Nothing to undo when none can be: the lines stay picked, to try others.
  if (Engine.placeMissedSizes(styles).every((s) => s.place === null)) {
    showToast(t("Edit.missedSizeNoPlace"), 6000);
    return;
  }
  picked = null;
  Engine.pushHistory();
  const { added, renumbered, notPlaced } = Engine.addMissedSizes(styles);
  Engine.syncLayoutCopies();
  Engine.saveSettings();
  if (notPlaced.length > 0) showMissedSizes(notPlaced);
  showToast([
    t("Edit.missedSizesAdded").replace("{sizes}", added.join(", ")),
    ...(renumbered ? [t("Edit.sizesRenumbered")] : []),
    ...(notPlaced.length > 0 ? [t("Edit.missedSizesNotPlaced")] : []),
  ].join(" "), 8000);
  actions.refresh();
  actions.refreshCanvas();
}

export function renderPickSizesToolbar(actions: PickActions): HTMLElement {
  const styles = picked ?? [];
  const done = () => {
    actions.refresh();
    actions.refreshCanvas();
  };
  const samples = [...linesPicked(styles)].map(([style, lines]) => {
    // The longest line shows all of its dashes: a corner piece has only some.
    const longest = lines.reduce((a, b) => (((b as paper.Path).length ?? 0) > ((a as paper.Path).length ?? 0) ? b : a));
    const { look, color } = Engine.lineLookOf(longest);
    return renderButton({
      variant: "ghost",
      iconOnly: true,
      className: "edit-size-pick",
      icon: () => lineSample(look, color),
      label: "",
      title: t("Edit.unpickSize"),
      ariaLabel: t("Edit.unpickSize"),
      onclick: () => {
        toggle(style);
        done();
      },
    });
  });
  return renderPickingToolbar({
    name: "edit-pick-sizes",
    hint: t(isAdding ? "Edit.pickMissedSizes" : "Edit.pickSizes"),
    extra: samples.length > 0 ? [el("div", { class: "edit-size-picks" }, samples)] : [],
    apply: isAdding
      ? { icon: "add", text: styles.length > 0 ? tCount("Edit.addSizes", styles.length) : t("Edit.addMissedSize"), disabled: styles.length === 0, onclick: () => addSizes(actions) }
      : { icon: "check", text: tCount("Edit.useSizes", styles.length), disabled: styles.length < 2, onclick: () => useSizes(actions) },
    onCancel: () => {
      cancelPickingSizes();
      done();
    },
  });
}
