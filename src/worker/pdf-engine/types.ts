import type { Layer } from "@/lib/pdf-utils";
import type { PageOutline } from "@/lib/auto-stitch";

/**
 * A document opened by a PDF engine: what the worker needs from a PDF (or image) to import,
 * project and export it. Pages are 0-based.
 */
export interface EngineDocument {
  readonly pageCount: number;
  /** Page size in PDF points (1/72 in), after the page's own /Rotate. */
  pageSize(pageIndex: number): Promise<{ width: number; height: number }>;
  /** Layers, merged by name, numbered as MuPDF numbered them (see src/lib/pdfjs-svg getLayers). */
  layers(): Promise<Layer[]>;
  /**
   * The page as SVG in MuPDF's conventions: unitless PDF points, origin 0,0, text as <text>,
   * layers as Inkscape layer groups. `rotation` is an extra clockwise rotation (0/90/180/270);
   * `enabledLayers` null shows the PDF's default layers.
   */
  renderSvg(pageIndex: number, options: { enabledLayers: number[] | null; rotation?: number }): Promise<string>;
  /** What auto stitch reads from a page: where its lines run off it, and its text. */
  outline(pageIndex: number): Promise<PageOutline>;
  close(): void;
}

export interface PdfEngine {
  readonly name: string;
  /** `format` as the worker detects it: "pdf", "png", "jpeg", "gif", "webp" (or a MIME type). */
  open(buffer: ArrayBuffer | Uint8Array, format: string): Promise<EngineDocument>;
}
