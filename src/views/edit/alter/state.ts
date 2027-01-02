import * as Engine from "@/views/edit/engine";
import { AlterState } from "./types";
import { looksForLeftovers } from "./held-piece";

export const alterState: AlterState = {
  mode: "none",
  spreadType: "pivot",
  spreadAmount: 0,
  spreadUnit: "in",
  spreadDirection: "add",

  originalLayerName: null,
  alteredLayerName: null,
  hiddenPieceNames: [],
  slashStart: null,
  slashEnd: null,
  slashCorners: [],
  slashPivotAtCorner: false,
  reliefStart: null,
  reliefEnd: null,
  reliefOnMoving: true,
  slashSwapped: false,
  slashSeveral: null,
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
  bustTemplate: null,
  baseBustTemplate: null,
  seamAllowanceStr: "5/8 in",
  seamAllowancePx: (5 / 8) * 96,
  seamAllowanceUnit: "in",
  bustTemplateMoved: false,
  reopenedPieces: [],
  cfOriginalLayerName: null,
  cfAlteredLayerName: null,
  cfSeamWaist: null,
  cfSeamTop: null,
  cfTemplateSide: null,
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
  if (project && looksForLeftovers("ghosts")) {
    for (const item of project.getItems({ match: (i: paper.Item) => Boolean(i.data?.isOriginalGhost) })) {
      item.remove();
    }
  }
}
