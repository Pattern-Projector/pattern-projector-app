import paper from "paper";

export type AlterMode = "none" | "slash_spread" | "bust_adjustment";
export type SlashSpreadStep = "select" | "slash" | "spread";
export type SpreadType = "pivot" | "parallel";
export type SpreadUnit = "in" | "cm";
export type SpreadDirection = "add" | "remove";
export type SlashMethod = "move_nodes" | "cut";
export type BustPatternType = "dartless" | "darted" | "waist_darted" | "princess";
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
  slashSpreadStep: SlashSpreadStep;
  spreadType: SpreadType;
  spreadAmount: number;
  spreadUnit: SpreadUnit;
  spreadDirection: SpreadDirection;
  slashMethod: SlashMethod;

  // Active items and transforms
  originalLayerName: string | null;
  alteredLayerName: string | null;
  hiddenLayerNames: string[];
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

  // Bust adjustment state
  bustPatternType: BustPatternType;
  bustStep: BustStep;
  waistCutStart: paper.Point | null;
  waistCutEnd: paper.Point | null;
  reconnectMethod: ReconnectMethod;
  bustTemplate: BustTemplate | null;
  baseBustTemplate: BustTemplate | null;
  showOriginalPiece: boolean;
  upperSectionItems: paper.Item[];
  lowerSectionItems: paper.Item[];
  cfWaistPoint: paper.Point | null;
  sideWaistPoint: paper.Point | null;
  bustSeamAllowanceStr: string;
  bustSeamAllowancePx: number;
  bustSeamAllowanceUnit: SpreadUnit;

  // Helper visuals
  customSideSeamControl: paper.Point | null;
  customSideSeamControlUpper?: paper.Point | null;
  customSideSeamControlLower?: paper.Point | null;
  autoTrueDart: boolean;
  helperGroup: paper.Group | null;
}
