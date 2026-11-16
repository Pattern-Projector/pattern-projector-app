
export type AlterMode = "none" | "slash_spread" | "bust_adjustment" | "add_seam";
export type SpreadType = "pivot" | "parallel";
export type SpreadUnit = "in" | "cm";
export type SpreadDirection = "add" | "remove";
export type SlashMethod = "move_nodes" | "cut";
export type BustPatternType = "dartless" | "darted" | "waist_darted" | "princess" | "princess_shoulder";
export type BustStep = "select_type" | "cut_waist" | "template" | "adjust";
export type ReconnectMethod = "auto_smooth" | "bridge_segment";

export interface BustTemplate {
  apex: paper.Point;
  waistPoint: paper.Point;
  armscyeSide: paper.Point;
  armholePoint1: paper.Point;
  shoulderPoint: paper.Point;
  neckPoint: paper.Point;
  armholePoint4: paper.Point;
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

export interface AlterNodeBackup {
  segment: paper.Segment;
  point: paper.Point;
  handleIn: paper.Point;
  handleOut: paper.Point;
  spanIndex?: number;
}

export interface InternalItemBackup {
  item: paper.Item;
  basePosition: paper.Point;
  relX: number;
}

export interface AlterState {
  mode: AlterMode;
  spreadType: SpreadType;
  spreadAmount: number;
  spreadUnit: SpreadUnit;
  spreadDirection: SpreadDirection;
  slashMethod: SlashMethod;

  // Active items and transforms
  originalLayerName: string | null;
  alteredLayerName: string | null;
  hiddenPieceNames: string[];
  slashStart: paper.Point | null;
  slashEnd: paper.Point | null;
  splitSideA: paper.Item[];
  splitSideB: paper.Item[];
  movedNodes: AlterNodeBackup[];
  internalItemBackups: InternalItemBackup[];
  lowerItemBackups: Array<{
    item: paper.Item;
    basePosition: paper.Point;
    segments?: Array<{ point: paper.Point; handleIn: paper.Point; handleOut: paper.Point }> | null;
  }>;
  currentSpreadAngle: number;
  currentSpreadTranslation: paper.Point | null;
  /** What the slash's far side was last turned about, to turn it back. */
  currentSpreadPivot?: paper.Point | null;

  // Bust adjustment state
  bustPatternType: BustPatternType;
  bustStep: BustStep;
  waistCutStart: paper.Point | null;
  waistCutEnd: paper.Point | null;
  reconnectMethod: ReconnectMethod;
  bustTemplate: BustTemplate | null;
  baseBustTemplate: BustTemplate | null;
  upperSectionItems: paper.Item[];
  lowerSectionItems: paper.Item[];
  cfWaistPoint: paper.Point | null;
  sideWaistPoint: paper.Point | null;
  bustSeamAllowanceStr: string;
  bustSeamAllowancePx: number;
  bustSeamAllowanceUnit: SpreadUnit;
  /** A point of the bust template has been moved (so changing style keeps where it is). */
  bustTemplateMoved: boolean;
  /** Whether the bust template itself is tapped/selected (to show Rotate and Flip by it). */
  templateSelected: boolean;
  /**
   * A princess seam's centre front, altered with the side front: the piece, its copy being
   * altered, and its panel seam's ends.
   */
  cfOriginalLayerName: string | null;
  cfAlteredLayerName: string | null;
  cfSeamWaist: paper.Point | null;
  cfSeamTop: paper.Point | null;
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
