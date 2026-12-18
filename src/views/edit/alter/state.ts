import * as Engine from "@/views/edit/engine";
import { AlterState } from "./types";

export const alterState: AlterState = {
  mode: "none",
  spreadType: "pivot",
  spreadAmount: 0,
  spreadUnit: "in",
  spreadDirection: "add",
  slashMethod: "move_nodes",

  originalLayerName: null,
  alteredLayerName: null,
  hiddenPieceNames: [],
  slashStart: null,
  slashEnd: null,
  slashCorners: [],
  reliefStart: null,
  reliefEnd: null,
  reliefNodes: [],
  reliefOnMoving: true,
  slashSwapped: false,
  slashSeveral: null,
  splitSideA: [],
  splitSideB: [],
  movedNodes: [],
  internalItemBackups: [],
  lowerItemBackups: [],
  grainAngle: null,
  grainLine: null,
  alongGrain: false,
  pickingGrain: false,
  lengthen: false,
  currentSpreadAngle: 0,
  currentSpreadTranslation: null,

  stepPieceName: null,
  stepsBefore: [],
  stepsAfter: [],
  stepOriginalName: null,

  bustPatternType: "dartless",
  bustEndsAtWaist: true,
  bustStep: "adjust",
  waistCutStart: null,
  waistCutEnd: null,
  reconnectMethod: "auto_smooth",
  bustTemplate: null,
  baseBustTemplate: null,
  upperSectionItems: [],
  lowerSectionItems: [],
  cfWaistPoint: null,
  sideWaistPoint: null,
  seamAllowanceStr: "5/8 in",
  seamAllowancePx: (5 / 8) * 96,
  seamAllowanceUnit: "in",
  bustTemplateMoved: false,
  reopenedPieces: [],
  cfOriginalLayerName: null,
  cfAlteredLayerName: null,
  cfSeamWaist: null,
  cfSeamTop: null,
  princessOverlapPx: 0,

  seamPoints: [],
  selectedSeamPoint: null,

  customSideSeamControl: null,
  customSideSeamControlUpper: null,
  customSideSeamControlLower: null,
  autoTrueDart: true,
  helperGroup: null,
};

export function getHelperGroup(): paper.Group {
  if (!alterState.helperGroup || !alterState.helperGroup.project) {
    if (Engine.paperScope && Engine.paperScope.project) {
      alterState.helperGroup = new Engine.paperScope.Group();
      alterState.helperGroup.data = { isHelper: true };
      const topLayer = Engine.paperScope.project.layers[Engine.paperScope.project.layers.length - 1];
      if (topLayer) {
        topLayer.addChild(alterState.helperGroup);
      }
    }
  }
  if (alterState.helperGroup && Engine.paperScope?.project) {
    const topLayer = Engine.paperScope.project.layers[Engine.paperScope.project.layers.length - 1];
    if (topLayer && alterState.helperGroup.layer !== topLayer) {
      topLayer.addChild(alterState.helperGroup);
    }
    alterState.helperGroup.bringToFront();
  }
  return alterState.helperGroup!;
}

export function clearHelpers() {
  if (alterState.helperGroup) {
    alterState.helperGroup.remove();
    alterState.helperGroup = null;
  }
  const project = Engine.paperScope?.project;
  if (project) {
    for (const item of project.getItems({ match: (i: paper.Item) => Boolean(i.data?.isOriginalGhost) })) {
      item.remove();
    }
  }
}
