import type { Fabric } from "@/lib/cutting";
import type { CleanUpDraft } from "@/lib/clean-up-draft";
import type { PatternLayer } from "@/lib/pattern-layers";
import type { MeasurementSizes } from "@/lib/pattern-geometry/sizes";
import type { EditGuideline, GrainlineArrowMode } from "@/views/edit/engine/state";

const PATTERN_BLOCK_NS = "https://patternprojector.com/ns/1";
export const PATTERN_BLOCK_VERSION = 1;
const LEGACY_LAYOUT_METADATA_ID = "pattern-projector-layout";

interface PatternBlockEdit {
  fabrics?: Fabric[];
  /** The one fabric older patterns kept (read into Main, no longer written). */
  fabricDimensions?: Partial<Fabric> & { directional?: boolean };
  hiddenPieceNames?: string[];
  /** The pieces' names in the order they're listed, the top one first. */
  pieceOrder?: string[];
  activeLayerName?: string;
  svgBackgroundColor?: string | null;
  guidelines?: EditGuideline[];
  seamAllowanceDistance?: string;
  seamAllowanceUnit?: "in" | "cm";
  rectangleWidth?: string;
  rectangleHeight?: string;
  rectangleUnit?: "in" | "cm";
  textSize?: number;
  notchType?: number;
  grainlineArrows?: GrainlineArrowMode;
  traceArrowMode?: "none" | "start" | "end" | "both";
  /** Its curves drawn in tiny pieces were fitted again when it was brought in (so they aren't again). */
  curvesRefitted?: boolean;
}

interface PatternBlockProject {
  lines?: unknown[];
  lineWeight?: number;
  /** Where pieces have been moved to, by name (see piece-moves.ts). */
  pieceMoves?: unknown;
  /** Legacy fields kept optional for reading older SVGs; new saves use the Markings piece. */
  rectangles?: unknown[];
  draftingLines?: unknown[];
  draftingTexts?: unknown[];
}

interface PatternBlock {
  version: number;
  id?: string;
  revision?: number;
  layers?: PatternLayer[];
  /** The size picked for each body measurement (bust, waist, hip), for blending between sizes. */
  measurementSizes?: MeasurementSizes;
  /** The line styles picked as a size each, in a pattern whose sizes aren't in layers and couldn't be found. */
  styleSizes?: string[];
  /** An unfinished clean-up of the outlines (see clean-up-draft.ts). */
  cleanUp?: CleanUpDraft;
  lineStyles?: unknown[];
  edit?: PatternBlockEdit;
  project?: PatternBlockProject;
  [extra: string]: unknown;
}

function escapeXmlText(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

function unescapeXmlText(s: string): string {
  return s.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");
}

const BLOCK_OPEN = "<pp:pattern";
const BLOCK_CLOSE = "</pp:pattern>";
const METADATA_OPEN = "<metadata>";
const METADATA_CLOSE = "</metadata>";

function asBlock(parsed: unknown): PatternBlock | null {
  return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? (parsed as PatternBlock) : null;
}

/** Where the block sits in the SVG text (with its metadata wrapper, when it has one). */
function findBlock(svg: string): { start: number; end: number; json: string } | null {
  const open = svg.indexOf(BLOCK_OPEN);
  if (open < 0) return null;
  const openEnd = svg.indexOf(">", open);
  const close = openEnd < 0 ? -1 : svg.indexOf(BLOCK_CLOSE, openEnd);
  if (close < 0) return null;
  let start = open;
  let end = close + BLOCK_CLOSE.length;
  const before = svg.slice(Math.max(0, open - 64), open);
  const wrapper = before.lastIndexOf(METADATA_OPEN);
  if (wrapper >= 0 && before.slice(wrapper + METADATA_OPEN.length).trim() === "") {
    const after = svg.slice(end, end + 64);
    const wrapperEnd = after.indexOf(METADATA_CLOSE);
    if (wrapperEnd >= 0 && after.slice(0, wrapperEnd).trim() === "") {
      start = open - before.length + wrapper;
      end = end + wrapperEnd + METADATA_CLOSE.length;
    }
  }
  return { start, end, json: svg.slice(openEnd + 1, close) };
}

/** The block as another editor may have rewritten it (CDATA, other entities): parsed as XML. */
function readBlockAsXml(svg: string): PatternBlock | null {
  if (typeof DOMParser === "undefined") return null;
  try {
    const doc = new DOMParser().parseFromString(svg, "image/svg+xml");
    const text = doc.getElementsByTagNameNS(PATTERN_BLOCK_NS, "pattern")[0]?.textContent;
    return text ? asBlock(JSON.parse(text)) : null;
  } catch {
    return null;
  }
}

const LEGACY_LAYOUT_PATTERN = new RegExp(
  `<metadata\\b[^>]*id=["']${LEGACY_LAYOUT_METADATA_ID}["'][^>]*>([\\s\\S]*?)<\\/metadata>`,
  "i",
);

/**
 * The pattern's settings saved in an SVG, or null. It works on the text, so it's quick on a big
 * pattern (it runs on every save) and needs no paper.js.
 */
export function readPatternBlock(svg: string): PatternBlock | null {
  if (!svg || typeof svg !== "string") return null;

  const found = findBlock(svg);
  if (found) {
    try {
      const parsed = asBlock(JSON.parse(unescapeXmlText(found.json)));
      if (parsed) return parsed;
    } catch {
      // Another editor rewrote it: read it as XML below.
    }
    return readBlockAsXml(svg);
  }

  // A pattern saved before the block: only its fabric was kept.
  if (svg.includes(LEGACY_LAYOUT_METADATA_ID)) {
    const legacy = svg.match(LEGACY_LAYOUT_PATTERN);
    if (legacy?.[1]) {
      try {
        const parsed = JSON.parse(unescapeXmlText(legacy[1]));
        if (parsed && typeof parsed.fabric === "object") {
          return { version: PATTERN_BLOCK_VERSION, edit: { fabricDimensions: parsed.fabric } };
        }
      } catch {
        return null;
      }
    }
  }
  return null;
}

/**
 * Writes the pattern's settings into an SVG, in place of the ones it had. Fields this version
 * doesn't know (from a newer one) are kept.
 */
export function writePatternBlock(
  svg: string,
  updater: Partial<PatternBlock> | ((existing: PatternBlock | null) => PatternBlock),
): string {
  if (!svg || !/<svg\b/i.test(svg)) return svg;
  const existing = readPatternBlock(svg);
  let next: PatternBlock;
  if (typeof updater === "function") {
    next = updater(existing);
  } else {
    next = {
      ...(existing ?? {}),
      ...updater,
      edit: updater.edit ? { ...(existing?.edit ?? {}), ...updater.edit } : existing?.edit,
      project: updater.project ? { ...(existing?.project ?? {}), ...updater.project } : existing?.project,
      version:
        existing && typeof existing.version === "number" && existing.version > PATTERN_BLOCK_VERSION
          ? existing.version
          : PATTERN_BLOCK_VERSION,
    };
  }

  let cleaned = svg;
  for (let found = findBlock(cleaned); found; found = findBlock(cleaned)) {
    cleaned = cleaned.slice(0, found.start) + cleaned.slice(found.end);
  }
  if (cleaned.includes(LEGACY_LAYOUT_METADATA_ID)) {
    cleaned = cleaned.replace(new RegExp(LEGACY_LAYOUT_PATTERN.source, "gi"), "");
  }

  const json = escapeXmlText(JSON.stringify(next));
  const block = `${METADATA_OPEN}${BLOCK_OPEN} xmlns:pp="${PATTERN_BLOCK_NS}">${json}${BLOCK_CLOSE}${METADATA_CLOSE}`;
  return cleaned.replace(/(<svg\b[^>]*>)/i, `$1${block}`);
}
