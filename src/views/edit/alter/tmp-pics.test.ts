/** Temporary: draws every line of the real fronts before (grey) and after a both darts adjustment. */
import fs from "node:fs";
import paper from "paper";
import { it } from "vitest";
import * as Engine from "@/views/edit/engine";
import * as AlterEngine from "@/views/edit/alter";
import { openCorpusSvg } from "../engine/corpus-open.testing";
import { outlineOf } from "./dart-geometry";

type Front = { file: string; piece: string; marks: Record<string, [number, number]> };
const fronts: Front[] = JSON.parse(fs.readFileSync(process.env.FR!, "utf8"));
const only = fronts.filter((_, i) => String(i) === process.env.N);
it.each(only)("$file $piece", ({ file, piece, marks }) => {
  const scope = openCorpusSvg(file);
  const plan = Engine.runPieceDetection();
  if (plan.pieces.length > 1) Engine.applyPieceDetectionPlan(plan);
  const layer = scope.project.layers.find((l) => l.name?.startsWith(piece))!;
  const { left, top, width, height } = outlineOf(layer)!.bounds;
  const paths = (l: paper.Layer, c: (p: paper.Path) => string, w: number) =>
    (l.getItems({ match: (i: paper.Item) => i.className === "Path" && !i.data?.isHelper }) as paper.Path[]).map((p) => `<path d="${p.pathData}" fill="none" stroke="${c(p)}" stroke-width="${w}"/>`).join("");
  const before = paths(layer, () => "#ccc", 3);
  for (const [style, ends] of (process.env.STYLES ?? "waist_darted:false,waist_darted:true").split(",").map((s) => s.split(":"))) for (const [direction, by] of [["add", 2], ["remove", 1]] as const) {
    Engine.settings.activeLayerName = layer.name;
    AlterEngine.startBustAdjustment();
    AlterEngine.setBustPatternType(style as "waist_darted");
    AlterEngine.setBustEndsAtWaist(ends === "true");
    for (const [key, [x, y]] of Object.entries(marks)) AlterEngine.updateBustHandle(key, new paper.Point(left + x * width, top + y * height));
    AlterEngine.settleBustMarks();
    AlterEngine.applyBustAdjust(by, "in", direction);
    const name = AlterEngine.alterState.alteredLayerName!;
    AlterEngine.commitAlteration();
    const made = scope.project.layers.find((l) => l.name === name)!;
    const cut = outlineOf(made)!;
    const m = 60;
    const b = cut.bounds.unite(new paper.Rectangle(left, top, width, height)).expand(m * 2);
    const hits = made.getItems({ match: (i: paper.Item) => i.className === "Path" && (i as paper.Path).length > 1000 }).flatMap((p) => (p as paper.Path).getIntersections(p as paper.Path, (c: paper.CurveLocation) => c.isCrossing()));
    fs.mkdirSync(process.env.OUT!, { recursive: true });
    fs.writeFileSync(`${process.env.OUT}/${process.env.N}-${style}-${ends}-${direction}.svg`,
      `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${b.x} ${b.y} ${b.width} ${b.height}">${before}${paths(made, (p) => (p === cut ? "#06c" : p.data?.isDartLeg ? "#090" : "#333"), 4)}${hits.map((h) => `<circle cx="${h.point.x}" cy="${h.point.y}" r="20" fill="none" stroke="red" stroke-width="6"/>`).join("")}</svg>`);
    made.remove();
    layer.visible = true;
  }
}, 100000);
