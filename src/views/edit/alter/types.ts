
/** The alterations made from the registry (registry.ts), by the name saved with them. */
export type AlterationId = "slash_spread" | "add_seam" | "bust_adjustment" | "bicep_adjustment" | "tummy_adjustment" | "cap_fit" | "blend_sizes" | "dart" | "cut_lines";
export type AlterMode = "none" | AlterationId;
export type SpreadType = "pivot" | "parallel";
export type SpreadUnit = "in" | "cm";
export type SpreadDirection = "add" | "remove";
export type BustPatternType = "dartless" | "darted" | "waist_dart" | "waist_darted" | "princess" | "princess_shoulder";
export type BustStep = "select_type" | "cut_waist" | "template" | "adjust";

export interface BustTemplate {
  apex: paper.Point;
  cfNeck: paper.Point;
  waistPoint: paper.Point;
  armscyeSide: paper.Point;
  armholePoint1: paper.Point;
  shoulderPoint: paper.Point;
  neckPoint: paper.Point;
  armholePoint5: paper.Point;
  waistSide: paper.Point;
  waistCenter: paper.Point;
  waistSlashStart: paper.Point;
  waistSlashEnd: paper.Point;
  sideSeamControl: paper.Point;
  sideSeamControlUpper?: paper.Point;
  sideSeamControlLower?: paper.Point;
  /** Variant-specific user-placed points (dart centres, side seam cut), keyed by BustExtraDef.key */
  extraPoints?: Record<string, paper.Point>;
}

/** A point of the new seam's line, with its curve handles (relative to it, as on a segment). */
export interface SeamPoint {
  point: paper.Point;
  handleIn: paper.Point;
  handleOut: paper.Point;
  /** Added along the line: the line stays smooth through it as it's moved. */
  smooth?: boolean;
}

/** How one of the registry's alterations is kept on each piece it made (and, for a step, in the piece's steps). */
export interface SavedAlteration {
  type: AlterationId;
  /** The version of its settings. A record without one was saved before the registry. */
  v?: number;
  /** The piece it was made from, kept hidden, to undo it or change it. */
  originalLayerName: string | null;
  /** Every piece it made, when it made more than one. */
  parts?: string[];
  settings?: unknown;
}

/** A dart added or moved, as saved. */
export type DartSettings = AddDartSettings | MoveDartSettings | ChangeDartSettings | FishEyeDartSettings;

/** A dart added, or made deeper or shallower, as saved. */
export interface AddDartSettings {
  kind?: "add";
  /** Where it is on the seam, and its point. */
  seamAt: { x: number; y: number };
  point: { x: number; y: number };
  /** How much deeper (or, with direction "remove", shallower). */
  amount: number;
  unit: SpreadUnit;
  direction: SpreadDirection;
  /** Which leg it's pressed toward, in the order the cutting line runs. */
  press: 0 | 1;
  /** Keep seam length: the seam's lengthened by what the dart takes up, at its end `lengthenEnd` (0 before the dart, 1 after; unset, the end farther from it). */
  keepLength?: boolean;
  lengthenEnd?: 0 | 1;
  /**
   * The dart on the pattern that's made deeper or shallower, by its legs' ends (its tip is `point`), and
   * whether it's one the app found, to find again after an earlier step has changed. Null for a new
   * dart. Unset on ones saved before darts could be marked: the dart found near `seamAt`, or a new one.
   */
  marked?: { legs: [{ x: number; y: number }, { x: number; y: number }]; found: boolean } | null;
}

/** A dart moved, by turning part of the piece about the apex, as saved. */
export interface MoveDartSettings {
  kind: "move";
  /** The dart (or the middle of the wedge) that closes, on the cutting line. */
  source: { x: number; y: number };
  apex: { x: number; y: number };
  /** Where the new dart opens, on the cutting line. */
  target: { x: number; y: number };
  /**
   * The dart on the pattern that's moved, and whether it's one the app found, to find again after an
   * earlier step has changed. Null for a wedge. Unset on ones saved before darts could be marked here:
   * the dart found near `source`, or a wedge.
   */
  marked?: { tip: { x: number; y: number }; legs: [{ x: number; y: number }, { x: number; y: number }]; found: boolean } | null;
  /** The wedge's depth at the seam, where the source isn't a dart. */
  wedge: number;
  unit: SpreadUnit;
  /** How far the new dart's point is set back from the apex, in inches. */
  setBack: number;
  press: 0 | 1;
  /** How much of a drawn dart's angle moves, from 0 (it's only made longer or shorter) to 1; unset, the whole dart. */
  part?: number;
  /** The set-back is for what's left of the drawn dart too. */
  setsOwnPoint?: boolean;
  /** The bigger part turns, not the smaller. */
  swapSide?: boolean;
}

/** A dart on the pattern changed, as saved: made deeper or shallower, then longer or shorter, or moved. */
export interface ChangeDartSettings {
  kind: "change";
  /** The dart, and whether it's one the app found, to find again after an earlier step has changed. */
  marked: { tip: { x: number; y: number }; legs: [{ x: number; y: number }, { x: number; y: number }]; found: boolean };
  /** How much deeper (or, with direction "remove", shallower). */
  depth: number;
  direction: SpreadDirection;
  /** The leg the dart's pressed toward, in the order the cutting line runs. Unset, it's as it's drawn. */
  ownPress?: 0 | 1;
  /** Keep seam length, as when a dart's added. */
  keepLength?: boolean;
  lengthenEnd?: 0 | 1;
  /** How curved the legs are, in inches: how much wider the dart is where it's fullest (fitted), or with a minus, narrower (looser). Unset, as they're drawn. */
  contour?: number;
  /** How far from the point to the seam the legs are fullest, from 0 to 1. Unset, halfway. */
  contourAt?: number;
  /** Curved legs the pattern came with stay curved. Unset on steps from before there was contour, which drew them straight. */
  keepsShape?: boolean;
  apex: { x: number; y: number };
  /** Where the new dart opens, on the cutting line, once some of the dart moves. */
  target?: { x: number; y: number };
  /** How much of the dart moves, from 0 to 1. */
  part: number;
  /** How far the new dart's point is from the apex, in inches, and with setsOwnPoint, the dart on the pattern's too. */
  setBack: number;
  setsOwnPoint?: boolean;
  /** The leg the new dart's pressed toward. */
  press: 0 | 1;
  /** The bigger part turns, not the smaller. */
  swapSide?: boolean;
  unit: SpreadUnit;
}

/** A fish-eye dart, as saved. */
export interface FishEyeDartSettings {
  kind: "fishEye";
  ends: [{ x: number; y: number }, { x: number; y: number }];
  /** How wide it is in the middle. */
  width: number;
  unit: SpreadUnit;
  /** Where it crosses the cutting line, which leg it's pressed toward. */
  press: 0 | 1;
  /** In older ones, the piece across the seam, which has the rest of it: the piece as it was, and where the dart is on its cutting line. */
  other?: { originalLayerName: string; at: { x: number; y: number } };
}

/** A straight cut repeated: how many cuts there are, and how far apart, in pattern units. */
export interface SeveralCuts {
  cuts: number;
  apart: number;
}

/** A slash and spread (or a lengthen or shorten), as saved. */
export interface SlashSettings {
  spreadAmount: number;
  spreadUnit: SpreadUnit;
  spreadDirection: SpreadDirection;
  spreadType: SpreadType;
  slashStart: { x: number; y: number } | null;
  slashEnd: { x: number; y: number } | null;
  /** Where the cut bends, start to end: none for a straight cut (and in steps saved before cuts could bend), one for an L. */
  slashCorners?: { x: number; y: number }[];
  /** An L pivots at its corner, not where it starts on the edge. */
  pivotAtCorner?: boolean;
  /** A relief cut: from a point on the edge (where it hinges) to a point on the main cut. */
  relief?: { start: { x: number; y: number }; end: { x: number; y: number } };
  /** The other side of the cut moves: its right as drawn, or the outside of an L. */
  swapSide?: boolean;
  /** The cut repeated, sharing the amount. Unset for one cut. */
  several?: SeveralCuts;
  seamAllowanceStr?: string;
  seamAllowanceUnit?: SpreadUnit;
  /** An even spread moved along this line (the piece's grainline, in degrees), not straight out from the cut. */
  grainAngle?: number | null;
  /** Started as Lengthen or shorten. */
  lengthen?: boolean;
}

export interface AlterState {
  mode: AlterMode;
  spreadType: SpreadType;
  spreadAmount: number;
  spreadUnit: SpreadUnit;
  spreadDirection: SpreadDirection;

  // Active items and transforms
  originalLayerName: string | null;
  alteredLayerName: string | null;
  hiddenPieceNames: string[];
  slashStart: paper.Point | null;
  slashEnd: paper.Point | null;
  /** Where the cut bends, start to end: none for a straight cut, one for an L. */
  slashCorners: paper.Point[];
  /** An L pivots at its corner, not where it starts on the edge. Kept, but not used, while the cut's straight. */
  slashPivotAtCorner: boolean;
  /** A relief cut's end on the piece's edge, where it hinges, or null with none. */
  reliefStart: paper.Point | null;
  /** A relief cut's end on the main cut. */
  reliefEnd: paper.Point | null;
  /** The relief cut is on the side of the main cut that moves (or else on the side that stays). */
  reliefOnMoving: boolean;
  /** The other side of the cut moves from the one it would by how it's drawn. */
  slashSwapped: boolean;
  /** The cut repeated, sharing the amount (slash-several.ts), or null for one cut. */
  slashSeveral: SeveralCuts | null;
  /** The piece's grainline, as the angle of its line (0 to 180), if it has one. */
  grainAngle: number | null;
  /** The line picked as the grainline in this alteration, if one was; otherwise the piece's own. */
  grainLine: { a: { x: number; y: number }; b: { x: number; y: number } } | null;
  /** An even spread moves along the grainline, and the cut snaps square or level to it. */
  alongGrain: boolean;
  /** Waiting for the line to go by to be selected, since the piece's grainline isn't known. */
  pickingGrain: boolean;
  /** The slash and spread was started as Lengthen or shorten. */
  lengthen: boolean;
  currentSpreadAngle: number;
  currentSpreadTranslation: paper.Point | null;
  /** What the slash's far side was last turned about, to turn it back. */
  currentSpreadPivot?: paper.Point | null;

  /**
   * Changing or adding to a piece's steps: the piece they belong to (it's put
   * in place of the one being made), the steps before this one and the steps after it (done
   * again on the result), and the piece as it was before the first.
   */
  stepPieceName: string | null;
  stepsBefore: SavedAlteration[];
  stepsAfter: SavedAlteration[];
  stepOriginalName: string | null;

  // Bust adjustment state
  bustPatternType: BustPatternType;
  bustEndsAtWaist: boolean;
  bustStep: BustStep;
  waistCutStart: paper.Point | null;
  waistCutEnd: paper.Point | null;
  bustTemplate: BustTemplate | null;
  baseBustTemplate: BustTemplate | null;
  seamAllowanceStr: string;
  seamAllowancePx: number;
  seamAllowanceUnit: SpreadUnit;
  /** A point of the bust template has been moved (so changing style keeps where it is). */
  bustTemplateMoved: boolean;
  /**
   * The pieces an alteration made, taken out while it's opened again (first the piece it's kept
   * on), and where they were among the layers: cancelled, they go back. None for a new one, or a step.
   */
  reopenedPieces: { layer: paper.Layer; index: number }[];
  /**
   * The other piece, when two are altered together (other-piece.ts): the piece and its copy being
   * altered. A princess seam's centre front, with its panel seam's ends, or the piece across the
   * seam from a fish-eye dart.
   */
  cfOriginalLayerName: string | null;
  cfAlteredLayerName: string | null;
  cfSeamWaist: paper.Point | null;
  cfSeamTop: paper.Point | null;
  /** Which side of its panel seam the centre front's template is on (1 or -1). Null until it's placed, or worked out from the piece when opened again. */
  cfTemplateSide: number | null;
  /** A princess seam's small bust: how much shorter each stitched panel seam is made, by overlapping. */
  princessOverlapPx: number;

  // Adding a seam: its line, and the point of it picked (to delete)
  seamPoints: SeamPoint[];
  selectedSeamPoint: number | null;

  // Helper visuals
  customSideSeamControl: paper.Point | null;
  customSideSeamControlUpper?: paper.Point | null;
  customSideSeamControlLower?: paper.Point | null;
  autoTrueDart: boolean;
  helperGroup: paper.Group | null;
}
