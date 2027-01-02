/**
 * Working out a pattern's pieces from its lines and text, as plain data: no Paper.js and no
 * strings to translate, so it can run in a worker and leave the page free.
 */
import {
  assignItemsToPieces,
  DEFAULT_PIECE_OPTIONS,
  detectPieces,
  detectPiecesByLayer,
  guessCutStyles,
  joinSizesOfOneLine,
  piecesInSizes,
  scalePieceOptions,
  type DetectedPiece,
  type PieceDetection,
  type PieceItem,
  type PieceOptions,
  type StyleInfo,
} from "@/lib/pattern-geometry/pieces";
import {
  findContainingPieceId,
  findGrainlineCandidates,
  findRepeatedWords,
  nameInStyle,
  nameLikeStyle,
  pickGrainline,
  pickPieceName,
  possibleNames,
  rankNameStyles,
  type DetectedGrainline,
  type GrainlineChoices,
  type NameStyle,
  type PatternTextItem,
} from "@/lib/pattern-geometry/annotations";
import { parseCutInfo, type CutInfo } from "@/lib/pattern-geometry/cut-notes";
import {
  DEFAULT_SEAM_ALLOWANCE_OPTIONS,
  isStitchLineOf,
  joinStitchLines,
  scaleSeamAllowanceOptions,
} from "@/lib/pattern-geometry/seam-allowance";
import { sizeOutlines } from "@/lib/pattern-geometry/size-outlines";
import type { Loop, OpenChain } from "@/lib/pattern-geometry/loops";
import type { Stroke } from "@/lib/pattern-geometry/types";
import { styleSizeOrder, type SizeOrderRequest } from "./size-order";

export interface StrokeStyleSummary {
  key: string;
  color: string;
  strokeWidth: number;
  dashArray: number[];
  dashed: boolean;
  /** How long one run of the dash pattern is (the longest of the style's lines), in the dashes' own units. */
  dashPeriod: number;
  count: number;
}

export interface TextStyleSummary {
  key: string;
  color: string;
  fontFamily: string;
  fontSize: number;
  sampleText: string;
  count: number;
}

export interface DetectedPiecePlan {
  id: string;
  name: string;
  enabled: boolean;
  boundary: Loop;
  outlines: Loop[];
  parentId?: string;
  /** The stitching line drawn inside the cut line (the boundary): the gap is the seam allowance. */
  stitchLine?: Loop;
  /** All Paper.js item IDs assigned to this piece (outlines + interior contents). */
  itemIds: number[];
  /** Paper.js item IDs that form the piece outlines. */
  outlineItemIds: number[];
  grainline: DetectedGrainline | null;
  /** Straight lines inside the piece that could be its grainline, best first. */
  grainlineCandidates: DetectedGrainline[];
  cutInfo: CutInfo | null;
  /** The text inside the piece, to name it from. */
  texts: PatternTextItem[];
}

/** The names the pieces would get from one text style. */
export interface NameSet {
  styleKey: string;
  /** The different names it gives, as printed. */
  names: string[];
  /** How many pieces have text in this style, or close to it. */
  count: number;
}

export interface PieceDetectionPlan {
  pieces: DetectedPiecePlan[];
  leftoverItemIds: number[];
  openChains: OpenChain[];
  strokeStyles: StrokeStyleSummary[];
  textStyles: TextStyleSummary[];
  selectedCutStyleKeys: string[];
  /** The text style the pieces are named from, or null when they're numbered. */
  selectedNameStyleKey: string | null;
  /** The names to choose from, best guess first. */
  nameSets: NameSet[];
  ignoreNestedPieces: boolean;
  /** A stitching line drawn inside a cut line is joined to it, as its seam allowance. */
  seamAllowanceLines: boolean;
  /** Lines the person chose as grainlines or removed; kept when the plan is worked out again. */
  grainlineChoices: GrainlineChoices;
  confidence: number;
}

const NO_GRAINLINE_CHOICES: GrainlineChoices = { chosen: [], removed: [] };

/** Scale from 72pt defaults to 96 PPI CSS pixels used in the edit view. */
export const PX_SCALE = 96 / 72;
export const EDIT_PIECE_OPTIONS: PieceOptions = scalePieceOptions(DEFAULT_PIECE_OPTIONS, PX_SCALE);
const EDIT_SEAM_OPTIONS = scaleSeamAllowanceOptions(DEFAULT_SEAM_ALLOWANCE_OPTIONS, PX_SCALE);

/** Of a piece's outlines, the stitching line inside its cut line, if one of them is. */
export function findStitchLine(outlines: readonly Loop[]): Loop | undefined {
  if (outlines.length !== 2) return undefined;
  const [outer, inner] = outlines[0].area >= outlines[1].area ? outlines : [outlines[1], outlines[0]];
  return isStitchLineOf(outer, inner, EDIT_SEAM_OPTIONS) ? inner : undefined;
}

/** More sets of names than this are too many to choose from. */
const MAX_NAME_SETS = 5;

/** The names a text style gives the pieces that have text in it, or close to it. */
function nameSetOf(textsByPiece: readonly PatternTextItem[][], style: NameStyle): NameSet {
  const repeated = findRepeatedWords(textsByPiece);
  const names = textsByPiece.flatMap((texts) => nameLikeStyle(texts, style, repeated) ?? []);
  // The names in the style itself come first, as they're what the set is.
  const own = textsByPiece.flatMap((texts) => nameInStyle(texts, style.key, repeated) ?? []);
  return { styleKey: style.key, names: [...new Set([...own, ...names])], count: names.length };
}

/** The sets of names to choose from, best guess first, leaving out any that say the same as a better one. */
function findNameSets(textsByPiece: readonly PatternTextItem[][], textStyles: readonly TextStyleSummary[]): NameSet[] {
  const seen = new Set<string>();
  const sets: NameSet[] = [];
  for (const styleKey of rankNameStyles(textsByPiece)) {
    const style = textStyles.find((s) => s.key === styleKey);
    if (!style) continue;
    const set = nameSetOf(textsByPiece, style);
    const says = set.names.join("\n").toLowerCase();
    if (seen.has(says)) continue;
    seen.add(says);
    sets.push(set);
    if (sets.length === MAX_NAME_SETS) break;
  }
  return sets;
}

/** The texts on one of the plan's pieces that could be its name, largest first. */
export function possiblePieceNames(plan: PieceDetectionPlan, piece: DetectedPiecePlan): string[] {
  return possibleNames(piece.texts, findRepeatedWords(plan.pieces.map((p) => p.texts)));
}

/**
 * Names the plan's pieces from a text style, or numbers them when it's null. A style that isn't one
 * of the sets to choose from is added to them.
 */
export function namePlanPieces(plan: PieceDetectionPlan, styleKey: string | null, piecePrefix: string): void {
  const textsByPiece = plan.pieces.map((p) => p.texts);
  const repeated = findRepeatedWords(textsByPiece);
  const style = plan.textStyles.find((s) => s.key === styleKey) ?? null;
  plan.selectedNameStyleKey = styleKey;
  plan.pieces.forEach((p, i) => (p.name = pickPieceName(p.texts, style, i, piecePrefix, repeated)));
  if (style && !plan.nameSets.some((s) => s.styleKey === styleKey)) plan.nameSets.push(nameSetOf(textsByPiece, style));
}

export function buildPlanFromPieces(
  scene: PieceScene,
  detectedPieces: DetectedPiece[],
  openChains: OpenChain[],
  selectedCutStyleKeys: string[],
  selectedNameStyleKey: string | null | undefined,
  confidence: number,
  ignoreNestedPieces = false,
  grainlineChoices: GrainlineChoices = NO_GRAINLINE_CHOICES,
  piecePrefix = "Piece",
  seamAllowanceLines = true,
): PieceDetectionPlan {
  // Outline stroke IDs belong directly to their piece
  const outlineStrokeToPiece = new Map<string, string>();
  const allOutlineStrokeIds = new Set<string>();
  for (const p of detectedPieces) {
    for (const loop of p.outlines) {
      for (const sid of loop.strokeIds) {
        allOutlineStrokeIds.add(sid);
        if (!outlineStrokeToPiece.has(sid)) {
          outlineStrokeToPiece.set(sid, p.id);
        }
      }
    }
  }

  const nonOutlineItems = scene.pieceItems.filter((it) => !allOutlineStrokeIds.has(it.id));
  const assigned = assignItemsToPieces(nonOutlineItems, detectedPieces);

  const itemsByPiece = new Map<string, Set<number>>();
  const outlinesByPiece = new Map<string, Set<number>>();
  for (const p of detectedPieces) {
    const itemSet = new Set<number>();
    const outlineSet = new Set<number>();
    for (const loop of p.outlines) {
      for (const sid of loop.strokeIds) {
        const numId = Number(sid);
        if (!isNaN(numId)) {
          itemSet.add(numId);
          outlineSet.add(numId);
        }
      }
    }
    itemsByPiece.set(p.id, itemSet);
    outlinesByPiece.set(p.id, outlineSet);
  }

  const leftoverItemIds: number[] = [];
  for (const [idStr, pieceId] of assigned) {
    const numId = Number(idStr);
    if (isNaN(numId)) continue;
    if (pieceId && itemsByPiece.has(pieceId)) {
      itemsByPiece.get(pieceId)!.add(numId);
    } else {
      leftoverItemIds.push(numId);
    }
  }

  // Group texts by piece for naming, cut info, and grainline detection
  const textsByPiece = new Map<string, PatternTextItem[]>();
  for (const txt of scene.texts) {
    const pid = assigned.get(txt.id) ?? findContainingPieceId(txt.point, detectedPieces);
    if (!pid) continue;
    const list = textsByPiece.get(pid);
    if (list) list.push(txt);
    else textsByPiece.set(pid, [txt]);
  }

  const pieces: DetectedPiecePlan[] = detectedPieces.map((p) => {
    const pTexts = textsByPiece.get(p.id) || [];

    const grainlineCandidates = findGrainlineCandidates(p, scene.strokes, pTexts, allOutlineStrokeIds);
    const grainline = pickGrainline(grainlineCandidates, grainlineChoices);
    const cutInfo = parseCutInfo(pTexts);

    return {
      id: p.id,
      name: "",
      enabled: true,
      boundary: p.boundary,
      outlines: p.outlines,
      parentId: p.parentId,
      stitchLine: p.stitchLine,
      itemIds: [...(itemsByPiece.get(p.id) || [])],
      outlineItemIds: [...(outlinesByPiece.get(p.id) || [])],
      grainline,
      grainlineCandidates,
      cutInfo,
      texts: pTexts,
    };
  });

  const nameSets = findNameSets(pieces.map((p) => p.texts), scene.textStyles);
  const plan: PieceDetectionPlan = {
    pieces,
    leftoverItemIds,
    openChains,
    strokeStyles: scene.strokeStyles,
    textStyles: scene.textStyles,
    selectedCutStyleKeys,
    selectedNameStyleKey: null,
    nameSets,
    ignoreNestedPieces,
    seamAllowanceLines,
    grainlineChoices,
    confidence,
  };
  // Names as printed; the edit view makes them safe and different from each other.
  namePlanPieces(plan, selectedNameStyleKey === undefined ? (nameSets[0]?.styleKey ?? null) : selectedNameStyleKey, piecePrefix);
  return plan;
}

/** The pattern's lines and text, as plain data. */
export interface PieceScene {
  strokes: Stroke[];
  texts: PatternTextItem[];
  pieceItems: PieceItem[];
  strokeStyles: StrokeStyleSummary[];
  textStyles: TextStyleSummary[];
  /** The pattern layers that are each a size. */
  sizeLayers: string[];
  /** The lines by what they're drawn like, dashes too, to tell sizes with no layers apart. Null when they have layers. */
  sizeOrder: SizeOrderRequest | null;
}

export interface PiecePlanRequest {
  scene: PieceScene;
  /** The cut lines' styles; guessed when left out. */
  cutStyleKeys?: string[];
  nameStyleKey?: string | null;
  ignoreNestedPieces?: boolean;
  /** Join stitching lines to their cut lines (on unless said otherwise). */
  seamAllowanceLines?: boolean;
  grainlineChoices?: GrainlineChoices;
  /** What a piece with no printed name is called, before its number. */
  piecePrefix: string;
  /** More pieces than this and the plan isn't worked out: only how many there are. */
  maxPieces?: number;
}

export interface PiecePlanResult {
  /** Null when there were more than `maxPieces`. */
  plan: PieceDetectionPlan | null;
  count: number;
}

/**
 * The pieces of a pattern whose sizes are told apart by their line styles, found as Clean up finds them: each size's
 * outlines on their own, closed with the lines all sizes share. Null when it has no sizes like that.
 */
function detectPiecesByStyleSizes({ strokes, sizeOrder }: PieceScene, byStyle: PieceDetection): PieceDetection | null {
  const sizes = sizeOrder ? styleSizeOrder(sizeOrder) : [];
  if (!sizeOrder || sizes.length < 2) return null;
  const lines = sizeOrder.pieces.flatMap((p) => p.strokes);
  // Back to the styles the lines are picked by here.
  const styleOf = new Map(strokes.map((s) => [s.id, s.styleKey]));
  const found = sizeOutlines(lines, sizes, EDIT_PIECE_OPTIONS).pieces.map(({ outlines }) => ({
    outlines: outlines.map(({ size, loop }) => ({ size, loop: { ...loop, styleKeys: [...new Set(loop.strokeIds.map((id) => styleOf.get(id)!))] } })),
  }));
  const isSize = new Set(sizes);
  return piecesInSizes(found, lines, new Set(lines.filter((s) => isSize.has(s.styleKey)).map((s) => s.id)), byStyle, EDIT_PIECE_OPTIONS);
}

/** Finds the pieces, and works out their names, contents and grainlines. */
export function computePiecePlan(req: PiecePlanRequest): PiecePlanResult {
  const { scene } = req;
  // Dashes are in the units the pattern was drawn in, which the lines here are scaled up from.
  const styleInfos: StyleInfo[] = scene.strokeStyles.map((s) => ({ key: s.key, dashed: s.dashed, dashPeriod: s.dashPeriod * PX_SCALE }));

  let cutStyleKeys = req.cutStyleKeys;
  let confidence = 1;
  if (!cutStyleKeys) {
    const guess = guessCutStyles(scene.strokes, styleInfos, EDIT_PIECE_OPTIONS);
    cutStyleKeys = guess.styleKeys;
    confidence = guess.confidence;
  }

  const ignoreNestedPieces = req.ignoreNestedPieces ?? false;
  const seamAllowanceLines = req.seamAllowanceLines ?? true;
  const byStyle = detectPieces(scene.strokes, cutStyleKeys, EDIT_PIECE_OPTIONS, styleInfos);
  // Lines chosen by hand are looked for by their style.
  const byLayer = req.cutStyleKeys ? null : (detectPiecesByLayer(scene.strokes, scene.sizeLayers, byStyle, EDIT_PIECE_OPTIONS) ?? detectPiecesByStyleSizes(scene, byStyle));
  const found = byLayer ?? { ...byStyle, pieces: joinSizesOfOneLine(byStyle.pieces, EDIT_PIECE_OPTIONS) };
  const rawPieces = seamAllowanceLines ? joinStitchLines(found.pieces, EDIT_SEAM_OPTIONS) : found.pieces;
  const openChains = found.openChains;
  const detected = ignoreNestedPieces ? rawPieces.filter((p) => !p.parentId) : rawPieces;
  if (req.maxPieces !== undefined && detected.length > req.maxPieces) {
    return { plan: null, count: detected.length };
  }
  const plan = buildPlanFromPieces(
    scene,
    detected,
    openChains,
    cutStyleKeys,
    req.nameStyleKey,
    confidence,
    ignoreNestedPieces,
    req.grainlineChoices,
    req.piecePrefix,
    seamAllowanceLines,
  );
  return { plan, count: detected.length };
}
