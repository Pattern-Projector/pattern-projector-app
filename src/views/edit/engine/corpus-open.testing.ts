import fs from "node:fs";
import paper from "paper";
import { inlineStyles } from "@/worker/svg-processor";
import { normalizeImportedStrokes, prepareSvgForPaperImport, scaleImportedSvg, unpackImportedSvgLayers } from "./io";
import { defaultSettings, setPaperScope, settings } from "./state";

/** Opens an SVG in corpus/ as the edit view does when one is added: for the evals. */
export function openCorpusSvg(file: string): paper.PaperScope {
  Object.assign(settings, JSON.parse(JSON.stringify(defaultSettings)));
  const scope = new paper.PaperScope();
  scope.setup(new paper.Size(1000, 1000));
  setPaperScope(scope);
  const { svg, wPx, hPx, viewBoxStr, layers } = prepareSvgForPaperImport(fs.readFileSync(`corpus/${file}`, "utf8"), [], { cleanUp: true });
  settings.patternLayers = layers;
  const item = scope.project.importSVG(new DOMParser().parseFromString(inlineStyles(svg), "image/svg+xml").documentElement as unknown as SVGElement, { expandShapes: false });
  scaleImportedSvg(item, scope, { wPx, hPx, viewBoxStr });
  normalizeImportedStrokes(item, scope);
  unpackImportedSvgLayers(item, file);
  return scope;
}
