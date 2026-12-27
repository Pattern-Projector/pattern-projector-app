/**
 * Picking a pattern's sizes by their lines, for New size: a tap on a line picks every line drawn
 * like it as one size, or lets it go, and Use sizes keeps them. For a pattern without size layers,
 * when its sizes weren't found or were found wrong. A drag still pans.
 */
import { el, showToast } from "@/lib/dom";
import { t, tCount } from "@/lib/i18n";
import { renderButton } from "@/components/button";
import * as Engine from "./engine";
import { renderPickingToolbar } from "./join-toolbar";
import { lineSample } from "./line-sample";

interface PickActions {
  refresh: () => void;
  refreshCanvas: () => void;
}

/** The line styles picked, one for each size; null when not picking. */
let picked: string[] | null = null;
/** Lines highlighted to show sizes that weren't found; null when none are. */
let missed: paper.Item[] | null = null;
/** The highlights on the canvas, and the picks or lines they show. */
let marks: { of: readonly unknown[]; items: paper.Item[] } | null = null;

export function isPickingSizes(): boolean {
  return picked !== null;
}

/** Starts picking, with the sizes known so far picked. */
export function startPickingSizes(): void {
  Engine.deselectEverything();
  picked = Engine.knownStyleSizes();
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

function toggle(style: string): void {
  if (!picked) return;
  picked = picked.includes(style) ? picked.filter((s) => s !== style) : [...picked, style];
}

/** A tap while picking: the lines drawn like the one tapped are picked as a size, or let go. */
export function handlePickSizesTap(pt: paper.Point, tolerance: number): void {
  const line = Engine.findSizeLineAtPoint(pt, tolerance);
  const style = line && Engine.sizeStyleKeyOf(line);
  if (style) toggle(style);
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
  const lines = picked ? [...Engine.linesInStyles(picked).values()].flat() : missed!;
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
  Engine.pushHistory(t("Edit.historyPickSizes"));
  Engine.settings.styleSizes = styles;
  Engine.saveSettings();
  actions.refresh();
  actions.refreshCanvas();
  Engine.whenSizesFound((count) => {
    const found = count >= 2 ? Engine.styleSizes() : styles;
    const lost = Engine.linesInStyles(styles.filter((s) => !found.includes(s)));
    if (lost.size > 0) showMissedSizes([...lost.values()].flat());
    const said = lost.size > 0 ? t("Edit.sizesPickedSome").replace("{n}", String(count)).replace("{total}", String(count + lost.size)) : count >= 2 ? tCount("Edit.sizesPicked", count) : t("Edit.sizesPickedNone");
    showToast(said, lost.size > 0 ? 10000 : 6000);
    actions.refresh();
    actions.refreshCanvas();
  });
}

export function renderPickSizesToolbar(actions: PickActions): HTMLElement {
  const styles = picked ?? [];
  const done = () => {
    actions.refresh();
    actions.refreshCanvas();
  };
  const samples = [...Engine.linesInStyles(styles)].map(([style, lines]) => {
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
    hint: t("Blend.pickSizes"),
    extra: samples.length > 0 ? [el("div", { class: "edit-size-picks" }, samples)] : [],
    apply: { icon: "check", text: tCount("Edit.useSizes", styles.length), disabled: styles.length < 2, onclick: () => useSizes(actions) },
    onCancel: () => {
      cancelPickingSizes();
      done();
    },
  });
}
