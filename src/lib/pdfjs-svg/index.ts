// Copied from pattern-svg-converter (src/pdfjs-svg). Change it there, test it against the
// corpus with `npm run compare`, then copy it here.
/**
 * PDF page → SVG on top of pdf.js (Apache-2.0), following MuPDF's SVG conventions.
 *
 * Takes pdf.js objects (PDFDocumentProxy / PDFPageProxy) and imports nothing from pdf.js at
 * runtime, so the app keeps loading pdf.js its own way (worker, font and wasm URLs). Use it with
 * the pdfjs-dist version in PDFJS_VERSION: the operator ids in ops.ts are copied from it.
 */
import { SvgGraphics, loadDependencies, type LayerInfo, type RenderStats } from "./svg-graphics.js";
import { PDFJS_VERSION } from "./ops.js";

export { PDFJS_VERSION };
export type { RenderStats };

/** The subset of pdf.js's PDFDocumentProxy this module uses. */
export interface PdfjsDocument {
  numPages: number;
  getPage(pageNumber: number): Promise<PdfjsPage>;
  getOptionalContentConfig(params?: { intent?: string }): Promise<any>;
}

/** The subset of pdf.js's PDFPageProxy this module uses. */
export interface PdfjsPage {
  /** The page's /Rotate. */
  rotate: number;
  getViewport(params: { scale: number; rotation?: number }): { width: number; height: number; transform: number[] };
  getOperatorList(params?: { intent?: string; annotationMode?: number }): Promise<{ fnArray: number[]; argsArray: any[] }>;
  objs: any;
  commonObjs: any;
}

export interface Layer {
  /** Index used in `enabledLayers`. Numbered the way MuPDF numbers layers (see layerIds). */
  index: number;
  /** pdf.js id of the optional content group. */
  id: string;
  name: string;
  /** Shown by default (the PDF's /D configuration). */
  visible: boolean;
}

/**
 * The optional content groups in layer-index order, with their names.
 *
 * The app's layer indices come from MuPDF (countLayers/getLayerName/setLayerVisible), so this
 * numbers them the same way. MuPDF orders layers by descending object number, regardless of
 * the order of /OCProperties /OCGs or /D /Order (checked on the corpus and on copies of a
 * pattern with /OCGs and /Order rearranged). pdf.js ids are "<num>R" or "<num>R<gen>".
 */
function layerIds(config: Iterable<[string, { name: string | null; visible?: boolean }]>): { id: string; name: string; visible: boolean }[] {
  const all = [...config].map(([id, group], i) => ({ id, name: group.name ?? "", visible: group.visible !== false, i }));
  const num = (id: string) => {
    const m = id.match(/^(\d+)R(\d*)$/);
    return m ? Number(m[1]) : -1;
  };
  all.sort((a, b) => num(b.id) - num(a.id) || a.i - b.i);
  return all.map(({ id, name, visible }) => ({ id, name, visible }));
}

/** The PDF's layers (optional content groups), numbered as MuPDF numbers them. */
export async function getLayers(doc: PdfjsDocument): Promise<Layer[]> {
  const config = await doc.getOptionalContentConfig({ intent: "display" });
  return layerIds(config).map(({ id, name, visible }, index) => ({ index, id, name, visible }));
}

export interface PageToSvgOptions {
  /** Indices (see getLayers) of the layers to show; others are left out. Null: the PDF's defaults. */
  enabledLayers?: number[] | null;
  /**
   * Extra clockwise rotation in degrees (0, 90, 180, 270) on top of the page's /Rotate. The SVG's
   * width/height swap for 90 and 270, as MuPDF's output does when given the rotated matrix.
   */
  rotation?: number;
}

/** Page size in PDF points, after /Rotate and /UserUnit, as the SVG's width/height. */
export function pageSize(page: PdfjsPage): { width: number; height: number } {
  const vp = page.getViewport({ scale: 1 });
  return { width: vp.width, height: vp.height };
}

/** Converts one page to an SVG document string. */
export async function pageToSvg(
  doc: PdfjsDocument,
  page: PdfjsPage,
  options: PageToSvgOptions = {}
): Promise<{ svg: string; stats: RenderStats }> {
  const extra = (((options.rotation ?? 0) % 360) + 360) % 360;
  const viewport = page.getViewport({ scale: 1, rotation: (page.rotate + extra) % 360 });
  const config = await doc.getOptionalContentConfig({ intent: "display" });
  const ordered = layerIds(config);
  const names = new Map(ordered.map(({ id, name }) => [id, name] as [string, string]));
  const ids = ordered.map(({ id }) => id);
  if (options.enabledLayers != null) {
    const on = new Set(options.enabledLayers);
    // preserveRB=false: radio-button groups must not switch other layers back on or off.
    ids.forEach((id, i) => config.setVisibility(id, on.has(i), false));
  }
  const layers: LayerInfo | null = ids.length ? { names, isVisible: (props) => config.isVisible(props) } : null;

  const opList = await page.getOperatorList({ intent: "display" });
  await loadDependencies(opList, page.objs, page.commonObjs);
  return SvgGraphics.render(opList, {
    width: viewport.width,
    height: viewport.height,
    transform: viewport.transform as [number, number, number, number, number, number],
    objs: page.objs,
    commonObjs: page.commonObjs,
    layers,
  });
}
