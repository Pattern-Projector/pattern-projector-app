/**
 * The fabrics on the canvas: each one a page beside the pattern, with its name, size and how much
 * of it the layout uses in a tab above it, its fold when it's folded, which way its grain (and
 * nap) runs, and how much more it needs when the pieces go past its end.
 */
import { t } from "@/lib/i18n";
import type { Fabric } from "@/lib/cutting";
import * as Engine from "./engine";

const EDGE = "rgba(38, 102, 217, 0.75)";
const INK = "rgba(38, 89, 179, 0.9)";

/** The tab's text: on the canvas, off the page, so in the theme's text colour (light on dark). */
export function tabInkColour(): string {
  return getComputedStyle(document.documentElement).getPropertyValue("--text-main").trim() || INK;
}
const MORE = "rgba(217, 115, 26, 0.8)";

interface Page {
  fabric: Fabric;
  rect: paper.Rectangle;
  /** How much the layout uses, when it all fits ("1/8 yd used, 1 7/8 yd left"). */
  used: string;
  /** How long the fabric would need to be for the pieces past its end, and how much more that is. */
  needed: { px: number; more: number };
}

function pages(): Page[] {
  return Engine.fabricPages().map(({ fabric, rect }) => {
    const summary = Engine.getLayoutSummary(fabric);
    const fits = summary && !(summary.moreLength > 0);
    return {
      fabric,
      rect,
      used: fits
        ? t("Edit.fabricUsed")
            .replace("{used}", Engine.formatFabricLength(summary.usedLength, "up", fabric))
            .replace("{left}", Engine.formatFabricLength(summary.leftLength, "down", fabric))
        : "",
      needed: { px: summary?.neededPx ?? 0, more: summary?.moreLength ?? 0 },
    };
  });
}

/** The fabric's size as typed: 60 in × 3 yd (just the width while it has no length). */
export function sizeText(fabric: Fabric): string {
  const units = Engine.getFabricUnits(fabric);
  const part = (value: number, unit: typeof units.width) => `${Engine.formatFabricSize(Engine.toFabricUnit(value, unit), unit)} ${unit}`;
  return fabric.length > 0 ? `${part(fabric.width, units.width)} × ${part(fabric.length, units.length)}` : part(fabric.width, units.width);
}

/** What the pages are drawn from: when it's the same, they needn't be drawn again. */
export function fabricPagesKey(zoom: number): string {
  const picked = Engine.getSelectedFabric()?.id ?? null;
  return JSON.stringify([zoom, picked, Engine.settings.svgBackgroundColor, tabInkColour(), pages().map((p) => [p.fabric.id, Engine.fabricName(p.fabric.id), sizeText(p.fabric), p.rect.x, p.rect.y, p.rect.width, p.rect.height, !!p.fabric.folded, !!p.fabric.nap, p.used, p.needed.px])]);
}

/** Draws every fabric's page into `group`, sized for `zoom` (text and marks stay the same size on screen). */
export function drawFabricPages(group: paper.Group, zoom: number) {
  group.removeChildren();
  const scope = Engine.paperScope;
  if (!scope) return;
  const all = pages();
  const picked = Engine.getSelectedFabric()?.id ?? null;
  const tabInk = tabInkColour();
  const add = <T extends paper.Item>(item: T, data: Record<string, unknown> = {}): T => {
    item.data = { isHelper: true, ...data };
    group.addChild(item);
    return item;
  };
  for (const { fabric, rect, used, needed } of all) {
    // The fabric picked: a thicker edge, and a little more colour.
    const chosen = fabric.id === picked;
    // The pattern's background under it, as under the pattern: its lines show whatever the theme.
    const ground = Engine.settings.svgBackgroundColor || "#ffffff";
    add(new scope.Path.Rectangle({ rectangle: rect, fillColor: ground }));
    if (needed.more > 0) add(new scope.Path.Rectangle({ point: rect.bottomLeft, size: [rect.width, Math.max(1, needed.px - rect.height)], fillColor: ground }));
    add(new scope.Path.Rectangle({
      rectangle: rect,
      fillColor: chosen ? "rgba(51, 128, 230, 0.14)" : "rgba(51, 128, 230, 0.08)",
      strokeColor: EDGE,
      strokeWidth: chosen ? 4 : 2,
      strokeScaling: false,
    }), { fabricPage: fabric.id });

    // The more fabric the pieces past the end need, dashed, with how much.
    if (needed.more > 0) {
      add(new scope.Path.Rectangle({
        point: rect.bottomLeft,
        size: [rect.width, Math.max(1, needed.px - rect.height)],
        fillColor: "rgba(217, 115, 26, 0.08)",
        strokeColor: MORE,
        strokeWidth: 2,
        dashArray: [10, 6],
        strokeScaling: false,
      }));
      add(new scope.PointText({
        point: rect.bottomRight.add([-8 / zoom, 18 / zoom]),
        content: t("Edit.fabricMoreLabel").replace("{more}", Engine.formatFabricLength(needed.more, "up", fabric)),
        fillColor: "rgba(179, 89, 13, 0.95)",
        fontSize: 12 / zoom,
        fontWeight: "600",
        fontFamily: "sans-serif",
        justification: "right",
      }));
    }

    if (fabric.folded) {
      add(new scope.Path.Line({
        from: rect.topLeft,
        to: rect.bottomLeft,
        strokeColor: INK,
        strokeWidth: 5,
        dashArray: [12, 8],
        strokeScaling: false,
      }));
      add(new scope.PointText({
        point: rect.leftCenter.add([8 / zoom, 0]),
        content: t("Edit.fabricFold"),
        fillColor: INK,
        fontSize: 12 / zoom,
        fontWeight: "600",
        fontFamily: "sans-serif",
      }));
    }

    // The grain, down the fabric: an arrow both ways, or one way with a nap.
    const pad = 16 / zoom;
    const from = rect.topRight.add([-pad, pad]);
    const to = from.add([0, 36 / zoom]);
    const head = 6 / zoom;
    const arrow = (tip: paper.Point, dir: number) =>
      add(new scope.Path({ segments: [tip.add([-head, -head * dir]), tip, tip.add([head, -head * dir])], strokeColor: INK, strokeWidth: 2, strokeScaling: false }));
    add(new scope.Path.Line({ from, to, strokeColor: INK, strokeWidth: 2, strokeScaling: false }));
    arrow(to, 1);
    if (!fabric.nap) arrow(from, -1);

    // The tab above it: its name, its size, and how much is used.
    const name = add(new scope.PointText({
      point: rect.topLeft.add([0, -8 / zoom]),
      content: Engine.fabricName(fabric.id),
      fillColor: tabInk,
      fontSize: 14 / zoom,
      fontWeight: "bold",
      fontFamily: "sans-serif",
    }));
    add(new scope.PointText({
      point: new scope.Point(name.bounds.right + 10 / zoom, rect.top - 8 / zoom),
      content: [sizeText(fabric), used].filter(Boolean).join("  ·  "),
      fillColor: tabInk,
      fontSize: 12 / zoom,
      fontFamily: "sans-serif",
    }));
  }
}
