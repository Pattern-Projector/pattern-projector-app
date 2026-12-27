import { parseSvgLengthToPixels } from "@/lib/unit-utils";
import { readPages, showAllPages } from "@/lib/svg-pages";
import { applyLayerVisibility, isSetAsideLayer, mayHaveLayers, readLayers, readPieceLayers, readPieces, type PatternLayer, type PieceLayers } from "@/lib/pattern-layers";
import { mayHaveMarkings, readMarkingsFromSvgEl, tagSvgForEditing, type MarkingsData } from "./edits";

/** A pattern's size in pixels, from its width and height, or its viewBox when they're missing. */
export function svgSize(svgEl: SVGSVGElement): { width: number; height: number } {
  const vb = svgEl.viewBox.baseVal;
  return {
    width: parseSvgLengthToPixels(svgEl.getAttribute("width"), vb.width || 1000),
    height: parseSvgLengthToPixels(svgEl.getAttribute("height"), vb.height || 800),
  };
}

/**
 * A pattern with pages (fabrics laid out beside it, see svg-pages.ts) is placed with all of them,
 * the pattern where it always was (its viewBox is only the pattern's page): one is shown at a time,
 * picked in Show (see shownPage in rendering.ts).
 */
function withAllPages(text: string): string {
  if (!/<view[\s>]/.test(text)) return text;
  const doc = new DOMParser().parseFromString(text, "image/svg+xml");
  const svg = doc.documentElement;
  if (svg.localName !== "svg" || !readPages(svg).length) return text;
  showAllPages(svg);
  return new XMLSerializer().serializeToString(svg);
}

interface PlacedPattern {
  /** The text the page shows, kept to draw the pattern again. */
  finalText: string;
  dimensions: { width: number; height: number } | null;
  layers: PatternLayer[];
  pieces: PatternLayer[];
  /** The layers each piece shows for itself. */
  pieceLayers: PieceLayers;
  /** What was drawn on it in Project, taken out of the pattern to be drawn over it. */
  markings: MarkingsData | null;
}

const MARKINGS = 'g[data-piece="Markings"], g#Markings, .drafting-annotations';

/**
 * Puts a pattern's SVG on the page and reads what Project needs from it: its size, layers, pieces
 * and markings. Layers are tagged and markings taken out on the page, so the SVG is read once.
 * Reading a big one into a document of its own first took seconds on a slow device. It's read a
 * second time only when it has never been tagged for editing, and then by the faster HTML reader.
 */
export function placePatternSvg(text: string, host: HTMLElement, unit: "in" | "cm"): PlacedPattern {
  text = withAllPages(text);
  const asPage = (svg: string) => svg.replace(/<svg\s/, '<svg class="pattern-page" ');

  if (!mayHaveLayers(text) && !mayHaveMarkings(text)) {
    const finalText = tagSvgForEditing(asPage(text));
    host.innerHTML = finalText;
    const shown = host.querySelector("svg");
    return {
      finalText,
      dimensions: shown ? svgSize(shown) : null,
      layers: [],
      pieces: shown ? readPieces(shown) : [],
      pieceLayers: {},
      markings: null,
    };
  }

  host.innerHTML = text;
  const shown = host.querySelector("svg");
  if (!shown) {
    const finalText = tagSvgForEditing(asPage(text));
    host.innerHTML = finalText;
    return { finalText, dimensions: null, layers: [], pieces: [], pieceLayers: {}, markings: null };
  }

  const dimensions = svgSize(shown);
  const markings = readMarkingsFromSvgEl(shown, unit, { totalW: dimensions.width, totalH: dimensions.height });
  let hadMarkings = false;
  if (markings) {
    shown.querySelectorAll(MARKINGS).forEach((el) => {
      hadMarkings = true;
      el.remove();
    });
  }
  const layers = readLayers(shown);
  // Old outlines kept to compare in the edit view, and an unfinished clean-up's new ones: never projected.
  const setAside = layers.filter((l) => l.visible && isSetAsideLayer(l.id));
  if (setAside.length > 0) {
    setAside.forEach((l) => (l.visible = false));
    applyLayerVisibility(shown, layers);
  }
  const pieces = readPieces(shown);

  // Written out again only when something on it changed; then tagged, as text, so the tags are
  // the same as they've always been (they're worked out from how the text is written).
  const changed = layers.length > 0 || hadMarkings;
  const untagged = asPage(changed ? new XMLSerializer().serializeToString(shown) : text);
  const finalText = tagSvgForEditing(untagged);
  if (finalText === untagged) {
    shown.setAttribute("class", "pattern-page");
  } else {
    host.innerHTML = finalText;
  }
  return { finalText, dimensions, layers, pieces, pieceLayers: readPieceLayers(shown), markings };
}
