import * as Engine from "@/views/edit/engine";
import { showToast } from "@/lib/dom";
import { renameOpenCuttingPiece } from "@/views/edit/cutting";
import { t } from "@/lib/i18n";
import { AlterMode } from "./types";
import { alterState, clearHelpers } from "./state";
import { bustFrame, initBustTemplate, rememberBustTemplateSize, refreshBustWorkflow, ensureBustExtras, getBustVariant, setBustSeamAllowance, setBustSeamAllowanceUnit, trueDart, trueWaistDart, outlineHasWaistDart } from "./bust";
import { cloneBustTemplate, isPrincess } from "./bust/variants";
import { resetPlacedBustHandles } from "./bust/adjust";
import { princessMarksPlaced } from "./bust/princess-template";
import { defaultSlashLine, levelToGrain, performSlash, spreadGrain, useGrain } from "./slash-spread";
import { commitAddSeam, loadSeamPoints, startAddSeam } from "./add-seam";
import { choosePrincessCentreFront } from "./centre-front";
import { alteredName, withoutAltered } from "./utils";
import { alterationSteps, clearStepState, confirmedGrainline, finishSlashStep, originalOf, removeSlashStep, replaySlashStep } from "./steps";
import { BustTemplate, SlashStep } from "./types";

type XY = { x: number; y: number };

function serializeBustTemplate(t: BustTemplate): Record<string, any> {
  const out: Record<string, any> = {};
  for (const [k, v] of Object.entries(t)) {
    if (k === "extraPoints") {
      out.extraPoints = Object.fromEntries(
        Object.entries(v as Record<string, paper.Point>).map(([ek, ev]) => [ek, { x: ev.x, y: ev.y } as XY])
      );
    } else if (v) {
      out[k] = { x: (v as paper.Point).x, y: (v as paper.Point).y } as XY;
    }
  }
  return out;
}

/**
 * Starts altering a copy of `base`, the piece as it is now: every other piece is put away, the
 * piece is hidden under its copy, and the copy is named for `nameFrom`.
 */
function openWorkingCopy(base: paper.Layer, nameFrom: string): paper.Layer {
  const scope = Engine.paperScope!;
  alterState.hiddenPieceNames = [];

  // Deselect any selected items so alteration starts with clean unselected pieces
  scope.project.deselectAll();
  Engine.clearPathHandles();
  Engine.updateLayoutSelectionBoxes();
  Engine.setActiveGrainlineItem(null);
  Engine.setActiveStampItem(null);
  Engine.setActiveSeamAllowancePath(null, -1);

  // Hide all other layers
  for (const layer of scope.project.layers) {
    if (layer.name !== "Background" && layer !== base && layer.visible) {
      layer.visible = false;
      alterState.hiddenPieceNames.push(layer.name);
    }
  }

  // A copy to alter, named for the piece (and no other piece's name).
  const working = new scope.Layer();
  working.name = alteredName(nameFrom);
  for (const item of base.children) {
    if (!item.data?.isHelper && !item.data?.isBustPointMark && item.name !== "fabricBoundary") {
      const cloned = item.clone({ insert: false, deep: true });
      cloned.selected = false;
      working.addChild(cloned);
    }
  }

  // Hide the piece itself so only the copy is visible
  base.visible = false;
  alterState.originalLayerName = base.name;
  alterState.alteredLayerName = working.name;
  Engine.settings.activeLayerName = working.name;
  return working;
}

/** `lengthen` starts a slash and spread as a level cut spread evenly: a piece made longer or shorter. */
export function startAlteration(mode: AlterMode, preset?: "lengthen") {
  cancelAlteration();
  if (!Engine.paperScope || !Engine.paperScope.project) return;

  const activeLayer = Engine.getActiveLayer();
  if (!activeLayer || activeLayer.name === "Background") return;

  // A bust adjustment is opened again, not started over. (Slash and spread adds a step, and a
  // piece made by adding a seam can have another seam added.)
  if (mode === "bust_adjustment" && activeLayer.data?.alterationRecord?.type === mode) {
    reopenAlteration(activeLayer);
    return;
  }

  Engine.pushHistory();

  alterState.mode = mode;
  clearStepState();
  const steps = mode === "slash_spread" ? alterationSteps(activeLayer) : [];
  if (steps.length > 0) {
    // Another step on the piece: it takes the piece's place when it's done.
    alterState.stepPieceName = activeLayer.name;
    alterState.stepsBefore = steps;
    alterState.stepOriginalName = originalOf(activeLayer);
  }
  const alteredLayer = openWorkingCopy(activeLayer, steps.length > 0 ? withoutAltered(activeLayer.name) : activeLayer.name);

  if (mode === "slash_spread") {
    // No setup steps: a cut is placed straight away, not opened yet, with its ends to drag.
    Engine.settings.activeTool = "alter";
    alterState.spreadAmount = 0;
    alterState.spreadDirection = "add";
    alterState.spreadType = preset ? "parallel" : "pivot";
    alterState.lengthen = preset === "lengthen";
    alterState.slashMethod = "move_nodes";
    useGrain(alteredLayer, true);
    const line = defaultSlashLine(Engine.getLayerContentBounds(alteredLayer));
    // A lengthen starts square to the grainline.
    if (line) {
      const square = preset ? levelToGrain(line) : line;
      performSlash(square.start, square.end);
    }
  } else if (mode === "add_seam") {
    Engine.settings.activeTool = "alter";
    startAddSeam();
  } else if (mode === "bust_adjustment") {
    alterState.bustPatternType = "dartless";
    alterState.bustEndsAtWaist = false;
    alterState.bustStep = "adjust";
    alterState.waistCutStart = null;
    alterState.waistCutEnd = null;
    alterState.bustTemplate = null;
    alterState.baseBustTemplate = null;
    alterState.reconnectMethod = "auto_smooth";
    alterState.upperSectionItems = [];
    alterState.lowerSectionItems = [];
    alterState.spreadAmount = 0;
    alterState.spreadUnit = "in";
    alterState.bustSeamAllowanceUnit = "in";
    alterState.spreadDirection = "add";
    alterState.customSideSeamControl = null;
    alterState.customSideSeamControlUpper = null;
    alterState.customSideSeamControlLower = null;
    Engine.settings.activeTool = "alter";
    initBustTemplate();
  }
}

export function startBustAdjustment() {
  startAlteration("bust_adjustment");
}

/**
 * Does `fn` (a save) with the pattern as it was before the alteration being made, if there is one:
 * the copy being altered, and the piece before a step being changed, taken out, and the pieces
 * put away while altering shown. A save then keeps the piece and its steps, not a half-made copy.
 */
function withoutOpenAlteration<T>(fn: () => T): T {
  const project = Engine.paperScope?.project;
  if (alterState.mode === "none" || !project) return fn();
  const working = new Set([alterState.alteredLayerName, alterState.cfAlteredLayerName]);
  const taken = project.layers
    .filter((l) => working.has(l.name) || l.data?.isStepBase)
    .map((layer) => ({ layer, index: layer.index }));
  const back = [...alterState.hiddenPieceNames, alterState.stepPieceName ?? alterState.originalLayerName]
    .map((name) => project.layers.find((l) => l.name === name && !l.data?.isStepBase))
    .filter((l): l is paper.Layer => !!l && !l.visible);
  const active = Engine.settings.activeLayerName;
  const piece = alterState.stepPieceName ?? alterState.originalLayerName;
  for (const { layer } of taken) layer.remove();
  for (const layer of back) layer.visible = true;
  if (piece && project.layers.some((l) => l.name === piece)) Engine.settings.activeLayerName = piece;
  try {
    return fn();
  } finally {
    Engine.settings.activeLayerName = active;
    for (const layer of back) layer.visible = false;
    for (const { layer, index } of taken) project.insertLayer(Math.min(index, project.layers.length), layer);
  }
}
Engine.setIOHooks({ aroundExport: withoutOpenAlteration });

export function cancelAlteration() {
  if (alterState.mode === "none") return;

  clearHelpers();

  if (Engine.paperScope && Engine.paperScope.project) {
    for (const name of [alterState.alteredLayerName, alterState.cfAlteredLayerName]) {
      if (name) Engine.paperScope.project.layers.find((l) => l.name === name)?.remove();
    }

    if (alterState.originalLayerName) {
      const layers = Engine.paperScope.project.layers;
      const origLayer = layers.find((l) => l.name === alterState.originalLayerName);
      // A piece having a step changed comes back as it was; the piece before the step, made to
      // change it, goes.
      const piece = alterState.stepPieceName ? layers.find((l) => l.name === alterState.stepPieceName) : null;
      if (origLayer?.data?.isStepBase) origLayer.remove();
      const back = piece ?? (origLayer?.project ? origLayer : null);
      if (back) {
        back.visible = true;
        Engine.settings.activeLayerName = back.name;
      }
    }

    for (const name of alterState.hiddenPieceNames) {
      const layer = Engine.paperScope.project.layers.find((l) => l.name === name);
      if (layer) layer.visible = true;
    }
  }

  alterState.mode = "none";
  clearStepState();
  alterState.slashStart = null;
  alterState.slashEnd = null;
  alterState.originalLayerName = null;
  alterState.alteredLayerName = null;
  alterState.hiddenPieceNames = [];
  alterState.splitSideA = [];
  alterState.splitSideB = [];
  alterState.movedNodes = [];
  alterState.internalItemBackups = [];
  alterState.currentSpreadAngle = 0;
  alterState.currentSpreadTranslation = null;

  alterState.bustStep = "select_type";
  alterState.bustEndsAtWaist = false;
  alterState.waistCutStart = null;
  alterState.waistCutEnd = null;
  alterState.bustTemplate = null;
  alterState.baseBustTemplate = null;
  resetPlacedBustHandles();
  alterState.upperSectionItems = [];
  alterState.lowerSectionItems = [];
  alterState.seamPoints = [];
  alterState.selectedSeamPoint = null;
  clearCentreFrontState();

  Engine.settings.activeTool = "select";
}

function clearCentreFrontState() {
  alterState.princessOverlapPx = 0;
  alterState.cfOriginalLayerName = null;
  alterState.cfAlteredLayerName = null;
  alterState.cfSeamWaist = null;
  alterState.cfSeamTop = null;
}

export function commitAlteration() {
  if (alterState.mode === "none") return;
  // Adding a seam makes two pieces, and only when the seam crosses the piece.
  const addingSeam = alterState.mode === "add_seam";
  if (addingSeam && !commitAddSeam()) return;

  clearHelpers();

  if (Engine.paperScope && Engine.paperScope.project) {
    for (const name of alterState.hiddenPieceNames) {
      const layer = Engine.paperScope.project.layers.find((l) => l.name === name);
      if (layer) layer.visible = true;
    }

    if (alterState.alteredLayerName) {
      let alteredLayer = Engine.paperScope.project.layers.find(
        (l) => l.name === alterState.alteredLayerName
      );
      if (alteredLayer) {
        alteredLayer.visible = true;
        Engine.settings.activeLayerName = alteredLayer.name;
      }
      if (alteredLayer && !addingSeam) {
        alteredLayer = finishSlashStep(alteredLayer, {
          type: "slash_spread",
          originalLayerName: alterState.originalLayerName,
          spreadAmount: alterState.spreadAmount,
          spreadUnit: alterState.spreadUnit,
          spreadDirection: alterState.spreadDirection,
          spreadType: alterState.spreadType,
          slashMethod: alterState.slashMethod,
          slashStart: alterState.slashStart ? { x: alterState.slashStart.x, y: alterState.slashStart.y } : null,
          slashEnd: alterState.slashEnd ? { x: alterState.slashEnd.x, y: alterState.slashEnd.y } : null,
          seamAllowanceStr: alterState.bustSeamAllowanceStr,
          seamAllowanceUnit: alterState.bustSeamAllowanceUnit,
          grainAngle: spreadGrain(),
          lengthen: alterState.lengthen,
        });
        Engine.settings.activeLayerName = alteredLayer.name;
        // The line picked as the grainline while altering is the piece's grainline now.
        const picked = alterState.grainLine;
        const scope = Engine.paperScope;
        if (picked && scope) Engine.setGrainlineAt(alteredLayer, new scope.Point(picked.a.x, picked.a.y), new scope.Point(picked.b.x, picked.b.y));
        renameOpenCuttingPiece(alterState.originalLayerName ?? "", alteredLayer.name);
      }
    }
  }

  Engine.pushHistory();
  Engine.saveSettings();

  alterState.mode = "none";
  clearStepState();
  alterState.slashStart = null;
  alterState.slashEnd = null;
  alterState.originalLayerName = null;
  alterState.alteredLayerName = null;
  alterState.hiddenPieceNames = [];
  alterState.splitSideA = [];
  alterState.splitSideB = [];
  alterState.movedNodes = [];
  alterState.currentSpreadAngle = 0;
  alterState.currentSpreadTranslation = null;
  alterState.seamPoints = [];
  alterState.selectedSeamPoint = null;

  Engine.settings.activeTool = "select";
}

/**
 * The pieces an alteration made: the one given, and the other half of an added seam, or the
 * other piece of a princess seam's bust adjustment.
 */
function alteredPieces(layer: paper.Layer): paper.Layer[] {
  if (!Engine.paperScope) return [layer];
  const record = layer.data?.alterationRecord;
  const layers = Engine.paperScope.project.layers;
  if (record?.partOf) {
    const main = layers.find((l) => l.name === record.partOf);
    return main ? alteredPieces(main) : [layer];
  }
  if (record?.centreFront) return [layer, ...layers.filter((l) => l.data?.alterationRecord?.partOf === layer.name)];
  const parts: string[] | undefined = record?.parts;
  if (!parts) return [layer];
  return layers.filter((l) => l === layer || (parts.includes(l.name) && l.data?.alterationRecord?.originalLayerName === record.originalLayerName));
}

export function commitBustAlteration() {
  if (alterState.mode !== "bust_adjustment") return;
  rememberBustTemplateSize();
  clearHelpers();

  const scope = Engine.paperScope;
  if (scope && scope.project) {
    for (const item of alterState.lowerSectionItems) {
      item.opacity = 1;
      if (item instanceof scope.Path) {
        item.dashArray = Array.isArray(item.data?.bustOrigDash) ? [...(item.data.bustOrigDash as number[])] : [];
      }
    }

    const cleanupBustTempData = (path: paper.Path) => {
      if (!path.data) return;
      delete path.data.bustOutlineIdx;
      delete path.data.bustOrigDash;
      delete path.data.bustSideDartBase;
      delete path.data.isWaistHem;
    };

    const reconnectPair = (upper: paper.Path, lower: paper.Path, sideWaistPt: paper.Point) => {
      const uLastDist = upper.lastSegment.point.getDistance(sideWaistPt);
      const uFirstDist = upper.firstSegment.point.getDistance(sideWaistPt);
      if (uLastDist >= uFirstDist) {
        upper.reverse();
      }

      const lLastDist = lower.lastSegment.point.getDistance(sideWaistPt);
      const lFirstDist = lower.firstSegment.point.getDistance(sideWaistPt);
      if (lLastDist < lFirstDist) {
        lower.reverse();
      }

      const lSidePt = lower.firstSegment.point.clone();
      const startIdx = upper.lastSegment.point.getDistance(lSidePt) < 8 ? 1 : 0;
      for (let i = startIdx; i < lower.segments.length; i++) {
        upper.add(lower.segments[i].clone());
      }
      if (upper.lastSegment.point.getDistance(upper.firstSegment.point) < 8) {
        upper.removeSegment(upper.segments.length - 1);
      }
      upper.closed = true;
      lower.remove();
      cleanupBustTempData(upper);
    };

    if (alterState.reconnectMethod === "auto_smooth") {
      const uPaths = alterState.upperSectionItems.filter((i): i is paper.Path => i instanceof scope.Path);
      const lPaths = alterState.lowerSectionItems.filter((i): i is paper.Path => i instanceof scope.Path);
      const sideWaistPt = alterState.bustTemplate?.waistSide || alterState.sideWaistPoint || (uPaths[0]?.bounds.bottomRight ?? new scope.Point(0, 0));

      const taggedUppers = uPaths.filter((p) => typeof p.data?.bustOutlineIdx === "number");
      if (taggedUppers.length > 0) {
        for (const upper of taggedUppers) {
          const idx = upper.data.bustOutlineIdx as number;
          const lower = lPaths.find((p) => p.data?.bustOutlineIdx === idx);
          if (lower && upper.segments.length > 1 && lower.segments.length > 1) {
            reconnectPair(upper, lower, sideWaistPt);
          } else {
            cleanupBustTempData(upper);
          }
        }
      } else {
        const upper = uPaths.sort((a, b) => b.segments.length - a.segments.length)[0];
        const lower = lPaths.sort((a, b) => b.segments.length - a.segments.length)[0];
        if (upper && lower && upper.segments.length > 1 && lower.segments.length > 1) {
          reconnectPair(upper, lower, sideWaistPt);
        }
      }
    } else {
      const alteredLayer = alterState.alteredLayerName
        ? scope.project.layers.find((l) => l.name === alterState.alteredLayerName)
        : scope.project.activeLayer;

      if (alteredLayer) {
        for (const upper of alterState.upperSectionItems) {
          if (upper instanceof scope.Path) {
            for (const lower of alterState.lowerSectionItems) {
              if (lower instanceof scope.Path) {
                const pairs = [
                  { p1: upper.firstSegment?.point, p2: lower.firstSegment?.point },
                  { p1: upper.firstSegment?.point, p2: lower.lastSegment?.point },
                  { p1: upper.lastSegment?.point, p2: lower.firstSegment?.point },
                  { p1: upper.lastSegment?.point, p2: lower.lastSegment?.point },
                ];
                for (const pair of pairs) {
                  if (pair.p1 && pair.p2) {
                    const dist = pair.p1.getDistance(pair.p2);
                    if (dist > 1 && dist < 50) {
                      const bridge = new scope.Path.Line(pair.p1, pair.p2);
                      bridge.strokeColor = upper.strokeColor || new scope.Color("#000000");
                      bridge.strokeWidth = upper.strokeWidth || 1;
                      bridge.strokeScaling = false;
                      alteredLayer.addChild(bridge);
                    }
                  }
                }
              }
            }
          }
        }
      }
    }

    const variant = getBustVariant(alterState.bustPatternType);
    const hasSideDart = variant.extras.some((e) => e.key === "sideDartCentre");
    const ep = alterState.bustTemplate?.extraPoints;
    if (hasSideDart && ep?.sideDartPoint && ep?.sideDartUpper && ep?.sideDartLower) {
      const t = alterState.bustTemplate;
      const upperCtrl = t?.sideSeamControlUpper;
      const lowerCtrl = t?.sideSeamControlLower;
      const armPt = t?.armscyeSide || t?.armholePoint1;
      const wSide = t?.waistSide;
      const upperSeamDir = upperCtrl
        ? upperCtrl.subtract(ep.sideDartUpper)
        : (armPt ? armPt.subtract(ep.sideDartUpper) : undefined);
      const lowerSeamDir = lowerCtrl
        ? lowerCtrl.subtract(ep.sideDartLower)
        : (wSide ? wSide.subtract(ep.sideDartLower) : undefined);
      const pressDir = alterState.spreadDirection === "remove" ? "down" : "up";
      const trued = trueDart(
        ep.sideDartPoint,
        ep.sideDartUpper,
        ep.sideDartLower,
        pressDir,
        upperSeamDir,
        lowerSeamDir
      );
      const alteredLayer = alterState.alteredLayerName
        ? scope.project.layers.find((l) => l.name === alterState.alteredLayerName)
        : scope.project.activeLayer;

      if (alteredLayer) {
        const baseT = alterState.baseBustTemplate;
        const bPt = baseT?.extraPoints?.sideDartPoint;
        const bU = baseT?.extraPoints?.sideDartUpper;
        const bL = baseT?.extraPoints?.sideDartLower;
        if (bPt && (bU || bL)) {
          const toRemove = alteredLayer.children.filter((ch) => {
            if (!(ch instanceof scope.Path) || ch.closed) return false;
            return ch.segments.some((s) => s.point.getDistance(bPt) < 30) &&
              ch.segments.some((s) => (bU && s.point.getDistance(bU) < 30) || (bL && s.point.getDistance(bL) < 30));
          });
          for (const rem of toRemove) rem.remove();
        }

        const strokeColor = new scope.Color("#000000");
        const leg1 = new scope.Path.Line(trued.dartPoint, trued.upperLeg);
        leg1.strokeColor = strokeColor;
        leg1.strokeWidth = 1;
        leg1.strokeScaling = false;
        leg1.data = { isDartLeg: true, dartType: "side", leg: "upper" };
        alteredLayer.addChild(leg1);

        const leg2 = new scope.Path.Line(trued.dartPoint, trued.lowerLeg);
        leg2.strokeColor = strokeColor;
        leg2.strokeWidth = 1;
        leg2.strokeScaling = false;
        leg2.data = { isDartLeg: true, dartType: "side", leg: "lower" };
        alteredLayer.addChild(leg2);
      }
    }

    const hasWaistDart = variant.extras.some((e) => e.key === "waistDartCentre");
    if (hasWaistDart && ep?.waistDartPoint && ep?.waistDartLeft && ep?.waistDartRight) {
      const t = alterState.bustTemplate;
      const wCenter = t?.waistCenter || t?.waistSlashStart || ep.waistDartLeft;
      const wSide = t?.waistSide || t?.waistSlashEnd || ep.waistDartRight;
      const truedW = trueWaistDart(
        ep.waistDartPoint,
        ep.waistDartLeft,
        ep.waistDartRight,
        wCenter,
        wSide
      );
      const alteredLayer = alterState.alteredLayerName
        ? scope.project.layers.find((l) => l.name === alterState.alteredLayerName)
        : scope.project.activeLayer;

      // The pattern's own dart lines were taken off when the piece was cut at the waist. A dart
      // that's a notch in the outline is already there, moved with the adjustment.
      const outlines = alteredLayer?.getItems({
        match: (i: paper.Item) => i instanceof scope.Path && !i.data?.isHelper && !i.data?.isDartLeg,
      }) as paper.Path[] | undefined;
      if (alteredLayer && !(outlines && outlineHasWaistDart(outlines.filter((p) => p.closed || p.segments.length > 3), truedW.dartPoint))) {
        const strokeColor = new scope.Color("#000000");
        const wLeg1 = new scope.Path.Line(truedW.dartPoint, truedW.leftLeg);
        wLeg1.strokeColor = strokeColor;
        wLeg1.strokeWidth = 1;
        wLeg1.strokeScaling = false;
        wLeg1.data = { isDartLeg: true, dartType: "waist", leg: "left" };
        alteredLayer.addChild(wLeg1);

        const wLeg2 = new scope.Path.Line(truedW.dartPoint, truedW.rightLeg);
        wLeg2.strokeColor = strokeColor;
        wLeg2.strokeWidth = 1;
        wLeg2.strokeScaling = false;
        wLeg2.data = { isDartLeg: true, dartType: "waist", leg: "right" };
        alteredLayer.addChild(wLeg2);
      }
    }

    for (const name of alterState.hiddenPieceNames) {
      const layer = scope.project.layers.find((l) => l.name === name);
      if (layer) layer.visible = layer.name !== alterState.cfOriginalLayerName;
    }

    // A princess seam's centre front: altered with the side front, and taken back or changed with it.
    const centreFront = scope.project.layers.find((l) => l.name === alterState.cfAlteredLayerName);
    const princess = isPrincess(alterState.bustPatternType) && centreFront && alterState.cfSeamWaist && alterState.cfSeamTop;
    if (centreFront) {
      centreFront.visible = true;
      centreFront.data = {
        ...(centreFront.data || {}),
        isAlteredLayer: true,
        alterationRecord: { type: "bust_adjustment", originalLayerName: alterState.cfOriginalLayerName, partOf: alterState.alteredLayerName },
      };
    }

    if (alterState.alteredLayerName) {
      const alteredLayer = scope.project.layers.find((l) => l.name === alterState.alteredLayerName);
      if (alteredLayer) {
        if (alterState.bustTemplate?.apex) {
          const oldMarks = alteredLayer.children.filter((ch) => ch.data?.isBustPointMark);
          for (const old of oldMarks) old.remove();

          const bp = alterState.bustTemplate.apex;
          const uPath = alterState.upperSectionItems.find((i): i is paper.Path => i instanceof scope.Path);
          const strokeColor = uPath?.strokeColor ? uPath.strokeColor.clone() : new scope.Color("#000000");
          const radius = 6;
          const arm = 10;

          const circle = new scope.Path.Circle(bp, radius);
          circle.strokeColor = strokeColor;
          circle.strokeWidth = 1;
          circle.strokeScaling = false;

          const hLine = new scope.Path.Line(
            new scope.Point(bp.x - arm, bp.y),
            new scope.Point(bp.x + arm, bp.y)
          );
          hLine.strokeColor = strokeColor;
          hLine.strokeWidth = 1;
          hLine.strokeScaling = false;

          const vLine = new scope.Path.Line(
            new scope.Point(bp.x, bp.y - arm),
            new scope.Point(bp.x, bp.y + arm)
          );
          vLine.strokeColor = strokeColor;
          vLine.strokeWidth = 1;
          vLine.strokeScaling = false;

          const bpGroup = new scope.Group([circle, hLine, vLine]);
          bpGroup.data = { isBustPointMark: true };
          alteredLayer.addChild(bpGroup);
        }

        alteredLayer.visible = true;
        Engine.settings.activeLayerName = alteredLayer.name;
        alteredLayer.data = {
          ...(alteredLayer.data || {}),
          isAlteredLayer: true,
          alterationRecord: {
            type: "bust_adjustment",
            originalLayerName: alterState.originalLayerName,
            spreadAmount: alterState.spreadAmount,
            spreadUnit: alterState.spreadUnit,
            spreadDirection: alterState.spreadDirection,
            reconnectMethod: alterState.reconnectMethod,
            bustSeamAllowanceStr: alterState.bustSeamAllowanceStr,
            bustSeamAllowancePx: alterState.bustSeamAllowancePx,
            bustSeamAllowanceUnit: alterState.bustSeamAllowanceUnit,
            waistCutStart: alterState.baseBustTemplate?.waistCenter ? { x: alterState.baseBustTemplate.waistCenter.x, y: alterState.baseBustTemplate.waistCenter.y } : (alterState.waistCutStart ? { x: alterState.waistCutStart.x, y: alterState.waistCutStart.y } : null),
            waistCutEnd: alterState.baseBustTemplate?.waistSide ? { x: alterState.baseBustTemplate.waistSide.x, y: alterState.baseBustTemplate.waistSide.y } : (alterState.waistCutEnd ? { x: alterState.waistCutEnd.x, y: alterState.waistCutEnd.y } : null),
            bustPatternType: alterState.bustPatternType,
            bustEndsAtWaist: alterState.bustEndsAtWaist,
            baseBustTemplate: alterState.baseBustTemplate ? serializeBustTemplate(alterState.baseBustTemplate) : null,
            bustTemplate: alterState.bustTemplate ? serializeBustTemplate(alterState.bustTemplate) : null,
            princessOverlapPx: alterState.princessOverlapPx,
            centreFront: princess
              ? {
                  originalLayerName: alterState.cfOriginalLayerName,
                  seamWaist: { x: alterState.cfSeamWaist!.x, y: alterState.cfSeamWaist!.y },
                  seamTop: { x: alterState.cfSeamTop!.x, y: alterState.cfSeamTop!.y },
                }
              : undefined,
          },
        };
      }
    }
  }

  Engine.pushHistory();
  Engine.saveSettings();

  alterState.mode = "none";
  alterState.bustStep = "select_type";
  alterState.bustEndsAtWaist = false;
  alterState.waistCutStart = null;
  alterState.waistCutEnd = null;
  alterState.bustTemplate = null;
  alterState.baseBustTemplate = null;
  resetPlacedBustHandles();
  alterState.upperSectionItems = [];
  alterState.lowerSectionItems = [];
  alterState.originalLayerName = null;
  alterState.alteredLayerName = null;
  alterState.hiddenPieceNames = [];
  alterState.movedNodes = [];
  alterState.internalItemBackups = [];
  alterState.lowerItemBackups = [];
  clearCentreFrontState();

  Engine.settings.activeTool = "select";
}

export function revertAlteration(targetLayer?: paper.Layer) {
  if (!Engine.paperScope || !Engine.paperScope.project) return;
  const scope = Engine.paperScope;
  const layer = targetLayer || Engine.getActiveLayer();
  if (!layer) return;

  const pieces = alteredPieces(layer);
  const originals = pieces
    .map((piece) => piece.data?.alterationRecord?.originalLayerName || withoutAltered(piece.name))
    .map((name) => scope.project.layers.find((l) => l.name === name))
    .filter((l): l is paper.Layer => !!l);
  if (originals.length === 0) {
    // A pattern saved before originals were kept: the alteration can't be taken back, so the
    // piece is left as it is, no longer altered, and can be altered again.
    for (const piece of pieces) {
      piece.data = Engine.withoutAlteration(piece.data);
    }
    showToast(t("Edit.alterationKept"));
    Engine.pushHistory();
    Engine.saveSettings();
    return;
  }
  for (const original of originals) Engine.setLayerVisible(original, true);
  Engine.settings.activeLayerName = originals[0].name;
  for (const piece of pieces) piece.remove();
  Engine.pushHistory();
  Engine.saveSettings();
}

export function reopenAlteration(targetLayer?: paper.Layer) {
  cancelAlteration();
  if (!Engine.paperScope || !Engine.paperScope.project) return;
  const scope = Engine.paperScope;

  let layer = targetLayer || Engine.getActiveLayer();
  if (!layer) return;
  // A princess seam's centre front is changed with its side front.
  const partOf = layer.data?.alterationRecord?.partOf;
  if (partOf) layer = scope.project.layers.find((l) => l.name === partOf) ?? layer;

  // A slash and spread piece changes its last step.
  const steps = alterationSteps(layer);
  if (steps.length > 0) {
    changeSlashStep(layer, steps.length - 1);
    return;
  }

  const record = layer.data?.alterationRecord;
  const origName = record?.originalLayerName || withoutAltered(layer.name);
  const origLayer = scope.project.layers.find((l) => l.name === origName && l !== layer);

  if (!origLayer) return;

  Engine.pushHistory();

  for (const piece of alteredPieces(layer)) piece.remove();
  openWorkingCopy(origLayer, origName);
  Engine.settings.activeTool = "alter";

  const mode = record?.type || "bust_adjustment";
  alterState.mode = mode;

  if (mode === "bust_adjustment") {
    alterState.bustPatternType = record?.bustPatternType ?? "dartless";
    alterState.bustEndsAtWaist = Boolean(record?.bustEndsAtWaist);
    alterState.bustStep = "adjust";
    alterState.spreadAmount = record?.spreadAmount ?? 0;
    alterState.spreadUnit = record?.spreadUnit ?? "in";
    alterState.spreadDirection = record?.spreadDirection ?? "add";
    alterState.reconnectMethod = record?.reconnectMethod ?? "auto_smooth";
    alterState.bustSeamAllowanceStr = record?.bustSeamAllowanceStr ?? "5/8 in";
    alterState.bustSeamAllowancePx = record?.bustSeamAllowancePx ?? (5 / 8) * 96;
    alterState.bustSeamAllowanceUnit = record?.bustSeamAllowanceUnit ?? "in";
    alterState.princessOverlapPx = record?.princessOverlapPx ?? 0;

    if (record?.waistCutStart && record?.waistCutEnd) {
      alterState.waistCutStart = new scope.Point(record.waistCutStart.x, record.waistCutStart.y);
      alterState.waistCutEnd = new scope.Point(record.waistCutEnd.x, record.waistCutEnd.y);
    }

    const templateSource = record?.baseBustTemplate || record?.bustTemplate;
    if (templateSource) {
      const bt = templateSource;
      const p = (ptObj: { x: number; y: number } | null | undefined) =>
        ptObj ? new scope.Point(ptObj.x, ptObj.y) : null;
      const parsedBaseNoCf = {
        apex: p(bt.apex)!,
        waistPoint: p(bt.waistPoint)!,
        armscyeSide: p(bt.armscyeSide) || p(bt.armholePoint1)!,
        armholePoint1: p(bt.armholePoint1)!,
        shoulderPoint: p(bt.shoulderPoint)!,
        neckPoint: p(bt.neckPoint)!,
        armholePoint4: p(bt.armholePoint4)!,
        armholePoint5: p(bt.armholePoint5)!,
        waistSide: p(bt.waistSide) || p(bt.waistSlashEnd)!,
        waistCenter: p(bt.waistCenter) || p(bt.waistSlashStart)!,
        waistSlashStart: p(bt.waistSlashStart)!,
        waistSlashEnd: p(bt.waistSlashEnd)!,
        sideSeamControl: p(bt.sideSeamControl) || p(bt.waistSide)!,
        sideSeamControlUpper: p(bt.sideSeamControlUpper),
        sideSeamControlLower: p(bt.sideSeamControlLower),
      };
      const parsedBase = {
        ...parsedBaseNoCf,
        cfNeck: p(bt.cfNeck) ?? bustFrame(parsedBaseNoCf as BustTemplate).cfNeck,
      };
      const base = cloneBustTemplate({
        ...parsedBase,
        sideSeamControlUpper: parsedBase.sideSeamControlUpper ?? undefined,
        sideSeamControlLower: parsedBase.sideSeamControlLower ?? undefined,
      });
      if (!base.sideSeamControl) base.sideSeamControl = parsedBase.armscyeSide.add(parsedBase.waistSide).multiply(0.5);
      alterState.baseBustTemplate = base;
      alterState.bustTemplate = cloneBustTemplate(base);
      // It was put on the piece before: changing style keeps it there.
      alterState.bustTemplateMoved = true;
      const parseExtras = () =>
        Object.fromEntries(
          Object.entries((bt.extraPoints || {}) as Record<string, { x: number; y: number }>).map(([k, v]) => [k, new scope.Point(v.x, v.y)])
        );
      alterState.baseBustTemplate.extraPoints = parseExtras();
      alterState.bustTemplate.extraPoints = parseExtras();
      const variant = getBustVariant(alterState.bustPatternType);
      ensureBustExtras(variant, alterState.baseBustTemplate);
      ensureBustExtras(variant, alterState.bustTemplate);
      alterState.waistCutStart = parsedBase.waistCenter.clone();
      alterState.waistCutEnd = parsedBase.waistSide.clone();
      const cf = record?.centreFront;
      const cfLayer = cf && scope.project.layers.find((l) => l.name === cf.originalLayerName);
      if (cfLayer) {
        choosePrincessCentreFront(cfLayer, { waist: new scope.Point(cf.seamWaist.x, cf.seamWaist.y), top: new scope.Point(cf.seamTop.x, cf.seamTop.y) });
      }
      if (isPrincess(alterState.bustPatternType)) princessMarksPlaced();
      refreshBustWorkflow();
    } else {
      initBustTemplate();
    }
  } else if (mode === "add_seam") {
    if (record?.seamAllowanceStr) {
      setBustSeamAllowanceUnit(record.seamAllowanceUnit === "cm" ? "cm" : "in");
      setBustSeamAllowance(record.seamAllowanceStr);
    }
    startAddSeam(loadSeamPoints(record?.seamPoints));
  }
}

/**
 * Changes one step of a slash and spread piece. The piece is put back as it was before that
 * step (the original with the steps before it done again), and the step is opened on it; the
 * steps after it are done again on the result when it's finished.
 */
export function changeSlashStep(target: paper.Layer, index: number) {
  // Picked from the step list while another step is open: the list is the copy's, standing in for the piece.
  const pieceName = alterState.stepPieceName && target.name === alterState.alteredLayerName ? alterState.stepPieceName : target.name;
  cancelAlteration();
  const scope = Engine.paperScope;
  if (!scope?.project) return;
  const piece = scope.project.layers.find((l) => l.name === pieceName) ?? target;
  const steps = alterationSteps(piece);
  const step = steps[index];
  const original = scope.project.layers.find((l) => l.name === originalOf(piece) && l !== piece);
  if (!step) return;
  if (!original) {
    showToast(t("Edit.alterationOriginalMissing"));
    return;
  }

  Engine.pushHistory();

  let base = original;
  for (const earlier of steps.slice(0, index)) {
    const next = replaySlashStep(base.name, earlier);
    if (!next) continue;
    if (base !== original) base.remove();
    base = next;
  }
  if (base !== original) base.data = { ...(base.data || {}), isStepBase: true };

  clearStepState();
  alterState.mode = "slash_spread";
  alterState.stepPieceName = piece.name;
  alterState.stepsBefore = steps.slice(0, index);
  alterState.stepsAfter = steps.slice(index + 1);
  alterState.stepOriginalName = original.name;
  const working = openWorkingCopy(base, withoutAltered(piece.name));
  Engine.settings.activeTool = "alter";
  useGrain(working, step.grainAngle != null);
  // A grainline set on the piece stays the grainline: the working copy is made from the piece as it was.
  const chosen = confirmedGrainline(piece);
  if (chosen) {
    alterState.grainLine = { a: { x: chosen.a.x, y: chosen.a.y }, b: { x: chosen.b.x, y: chosen.b.y } };
    alterState.grainAngle = step.grainAngle ?? ((chosen.b.subtract(chosen.a).angle % 180) + 180) % 180;
    alterState.alongGrain = step.grainAngle != null;
  }

  const slash: SlashStep = step;
  alterState.spreadAmount = slash.spreadAmount;
  alterState.spreadUnit = slash.spreadUnit;
  alterState.spreadDirection = slash.spreadDirection;
  alterState.spreadType = slash.spreadType;
  alterState.slashMethod = slash.slashMethod;
  alterState.lengthen = !!slash.lengthen;
  if (slash.seamAllowanceStr) {
    setBustSeamAllowanceUnit(slash.seamAllowanceUnit === "cm" ? "cm" : "in");
    setBustSeamAllowance(slash.seamAllowanceStr);
  }
  if (slash.slashStart && slash.slashEnd) {
    performSlash(new scope.Point(slash.slashStart.x, slash.slashStart.y), new scope.Point(slash.slashEnd.x, slash.slashEnd.y));
  } else {
    // A step kept without its cut: a new one, to place again.
    const line = defaultSlashLine(Engine.getLayerContentBounds(working));
    if (line) performSlash(line.start, line.end);
  }
}

/**
 * Takes the last step off a slash and spread piece; with only the one, it's undone. An earlier
 * step can't be taken off, so the steps after it are still as they were made.
 */
export function deleteAlterationStep(piece: paper.Layer, index: number) {
  cancelAlteration();
  if (index !== alterationSteps(piece).length - 1) return;
  if (alterationSteps(piece).length < 2) {
    revertAlteration(piece);
    return;
  }
  if (removeSlashStep(piece, index)) {
    Engine.pushHistory();
    Engine.saveSettings();
  }
}
