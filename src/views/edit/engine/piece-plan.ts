/**
 * Working out a pattern's pieces from its lines and text, as plain data: no Paper.js and no
 * strings to translate, so it can run in a worker and leave the page free.
 */
import {
  assignItemsToPieces,
  DEFAULT_PIECE_OPTIONS,
  detectPieces,
  guessCutStyles,
  scalePieceOptions,
  type DetectedPiece,
  type PieceItem,
  type PieceOptions,
  type StyleInfo,
} from "@/lib/pattern-geometry/pieces";
import {
  findContainingPieceId,
  findGrainlineCandidates,
  guessNameStyle,
  pickGrainline,
  pickPieceName,
  type DetectedGrainline,
  type GrainlineChoices,
  type PatternTextItem,
} from "@/lib/pattern-geometry/annotations";
import { parseCutInfo, type CutInfo } from "@/lib/pattern-geometry/cut-notes";
import type { Loop, OpenChain } from "@/lib/pattern-geometry/loops";
import type { Stroke } from "@/lib/pattern-geometry/types";

export interface StrokeStyleSummary {
  key: string;
  color: string;
  strokeWidth: number;
  dashArray: number[];
  dashed: boolean;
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
  /** All Paper.js item IDs assigned to this piece (outlines + interior contents). */
  itemIds: number[];
  /** Paper.js item IDs that form the piece outlines. */
  outlineItemIds: number[];
  grainline: DetectedGrainline | null;
  /** Straight lines inside the piece that could be its grainline, best first. */
  grainlineCandidates: DetectedGrainline[];
  cutInfo: CutInfo | null;
}

export interface PieceDetectionPlan {
  pieces: DetectedPiecePlan[];
  leftoverItemIds: number[];
  openChains: OpenChain[];
  strokeStyles: StrokeStyleSummary[];
  textStyles: TextStyleSummary[];
  selectedCutStyleKeys: string[];
  selectedNameStyleKey: string | null;
  ignoreNestedPieces: boolean;
  /** Lines the person chose as grainlines or removed; kept when the plan is worked out again. */
  grainlineChoices: GrainlineChoices;
  confidence: number;
}

const NO_GRAINLINE_CHOICES: GrainlineChoices = { chosen: [], removed: [] };

/** Scale from 72pt defaults to 96 PPI CSS pixels used in the edit view. */
const PX_SCALE = 96 / 72;
const EDIT_PIECE_OPTIONS: PieceOptions = scalePieceOptions(DEFAULT_PIECE_OPTIONS, PX_SCALE);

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
): PieceDetectionPlan {
  const autoNameStyle =
    selectedNameStyleKey === undefined ? guessNameStyle(scene.texts, detectedPieces) : selectedNameStyleKey;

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

  // Names as printed; the edit view makes them safe and different from each other.
  const pieces: DetectedPiecePlan[] = detectedPieces.map((p, idx) => {
    const pTexts = textsByPiece.get(p.id) || [];

    const grainlineCandidates = findGrainlineCandidates(p, scene.strokes, pTexts, allOutlineStrokeIds);
    const grainline = pickGrainline(grainlineCandidates, grainlineChoices);
    const cutInfo = parseCutInfo(pTexts);

    return {
      id: p.id,
      name: pickPieceName(pTexts, autoNameStyle, idx, piecePrefix),
      enabled: true,
      boundary: p.boundary,
      outlines: p.outlines,
      parentId: p.parentId,
      itemIds: [...(itemsByPiece.get(p.id) || [])],
      outlineItemIds: [...(outlinesByPiece.get(p.id) || [])],
      grainline,
      grainlineCandidates,
      cutInfo,
    };
  });

  return {
    pieces,
    leftoverItemIds,
    openChains,
    strokeStyles: scene.strokeStyles,
    textStyles: scene.textStyles,
    selectedCutStyleKeys,
    selectedNameStyleKey: autoNameStyle,
    ignoreNestedPieces,
    grainlineChoices,
    confidence,
  };
}

/** The pattern's lines and text, as plain data. */
export interface PieceScene {
  strokes: Stroke[];
  texts: PatternTextItem[];
  pieceItems: PieceItem[];
  strokeStyles: StrokeStyleSummary[];
  textStyles: TextStyleSummary[];
}

export interface PiecePlanRequest {
  scene: PieceScene;
  /** The cut lines' styles; guessed when left out. */
  cutStyleKeys?: string[];
  nameStyleKey?: string | null;
  ignoreNestedPieces?: boolean;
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

/** Finds the pieces, and works out their names, contents and grainlines. */
export function computePiecePlan(req: PiecePlanRequest): PiecePlanResult {
  const { scene } = req;
  const styleInfos: StyleInfo[] = scene.strokeStyles.map((s) => ({ key: s.key, dashed: s.dashed }));

  let cutStyleKeys = req.cutStyleKeys;
  let confidence = 1;
  if (!cutStyleKeys) {
    const guess = guessCutStyles(scene.strokes, styleInfos, EDIT_PIECE_OPTIONS);
    cutStyleKeys = guess.styleKeys;
    confidence = guess.confidence;
  }

  const ignoreNestedPieces = req.ignoreNestedPieces ?? false;
  const { pieces: rawPieces, openChains } = detectPieces(scene.strokes, cutStyleKeys, EDIT_PIECE_OPTIONS);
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
  );
  return { plan, count: detected.length };
}
