import * as Engine from "@/views/edit/engine";
import { AlterMode } from "./types";
import { alterState, clearHelpers } from "./state";
import { bustFrame, initBustTemplate, rememberBustTemplateSize, refreshBustWorkflow, ensureBustExtras, getBustVariant, setBustSeamAllowance, setBustSeamAllowanceUnit, trueDart, trueWaistDart, outlineHasWaistDart } from "./bust";
import { cloneBustTemplate, isPrincess } from "./bust/variants";
import { resetPlacedBustHandles } from "./bust/adjust";
import { princessMarksPlaced } from "./bust/princess-template";
import { applySpread, defaultSlashLine, performSlash } from "./slash-spread";
import { commitAddSeam, loadSeamPoints, startAddSeam } from "./add-seam";
import { choosePrincessCentreFront } from "./centre-front";
import { alteredName, withoutAltered } from "./utils";
import { BustTemplate } from "./types";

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

export function startAlteration(mode: AlterMode) {
  cancelAlteration();
  if (!Engine.paperScope || !Engine.paperScope.project) return;

  const activeLayer = Engine.getActiveLayer();
  if (!activeLayer || activeLayer.name === "Background" || Engine.isLayerLocked(activeLayer)) return;

  // A piece made by adding a seam can have another seam added.
  if (mode !== "add_seam" && activeLayer.data?.alterationRecord?.type === mode) {
    reopenAlteration(activeLayer);
    return;
  }

  Engine.pushHistory();

  alterState.mode = mode;
  alterState.originalLayerName = activeLayer.name;
  alterState.hiddenPieceNames = [];

  // Deselect any selected items so alteration starts with clean unselected pieces
  Engine.paperScope.project.deselectAll();
  Engine.clearPathHandles();
  Engine.updateLayoutSelectionBoxes();
  Engine.setActiveGrainlineItem(null);
  Engine.setActiveStampItem(null);
  Engine.setActiveSeamAllowancePath(null, -1);

  // Hide all other layers
  for (const layer of Engine.paperScope.project.layers) {
    if (layer.name !== "Background" && layer !== activeLayer && layer.visible) {
      layer.visible = false;
      alterState.hiddenPieceNames.push(layer.name);
    }
  }

  // A copy to alter, named for the piece (and no other piece's name).
  const alteredLayer = new Engine.paperScope.Layer();
  alteredLayer.name = alteredName(activeLayer.name);

  for (const item of activeLayer.children) {
    if (!item.data?.isHelper && !item.data?.isBustPointMark && item.name !== "fabricBoundary") {
      const cloned = item.clone({ insert: false, deep: true });
      cloned.selected = false;
      alteredLayer.addChild(cloned);
    }
  }

  // Hide the original layer so only the preview layer is visible
  activeLayer.visible = false;
  alterState.alteredLayerName = alteredLayer.name;
  Engine.settings.activeLayerName = alteredLayer.name;

  if (mode === "slash_spread") {
    // No steps: a cut is placed straight away, opened a little, with its ends to drag.
    Engine.settings.activeTool = "alter";
    alterState.spreadAmount = alterState.spreadUnit === "cm" ? 1 : 0.5;
    alterState.spreadDirection = "add";
    alterState.spreadType = "pivot";
    alterState.slashMethod = "move_nodes";
    const line = defaultSlashLine(Engine.getLayerContentBounds(alteredLayer));
    if (line) performSlash(line.start, line.end);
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

export function cancelAlteration() {
  if (alterState.mode === "none") return;

  clearHelpers();

  if (Engine.paperScope && Engine.paperScope.project) {
    for (const name of [alterState.alteredLayerName, alterState.cfAlteredLayerName]) {
      if (name) Engine.paperScope.project.layers.find((l) => l.name === name)?.remove();
    }

    if (alterState.originalLayerName) {
      const origLayer = Engine.paperScope.project.layers.find(
        (l) => l.name === alterState.originalLayerName
      );
      if (origLayer) {
        origLayer.visible = true;
        Engine.settings.activeLayerName = origLayer.name;
      }
    }

    for (const name of alterState.hiddenPieceNames) {
      const layer = Engine.paperScope.project.layers.find((l) => l.name === name);
      if (layer) layer.visible = true;
    }
  }

  alterState.mode = "none";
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
      const alteredLayer = Engine.paperScope.project.layers.find(
        (l) => l.name === alterState.alteredLayerName
      );
      if (alteredLayer) {
        alteredLayer.visible = true;
        Engine.settings.activeLayerName = alteredLayer.name;
      }
      if (alteredLayer && !addingSeam) {
        alteredLayer.data = {
          ...(alteredLayer.data || {}),
          isAlteredLayer: true,
          alterationRecord: {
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
          },
        };
      }
    }
  }

  Engine.pushHistory();
  Engine.saveSettings();

  alterState.mode = "none";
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
  if (originals.length === 0) return;
  for (const original of originals) original.visible = true;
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

  const record = layer.data?.alterationRecord;
  const origName = record?.originalLayerName || withoutAltered(layer.name);
  const origLayer = scope.project.layers.find((l) => l.name === origName && l !== layer);

  if (!origLayer) return;

  Engine.pushHistory();

  scope.project.deselectAll();
  Engine.clearPathHandles();
  Engine.updateLayoutSelectionBoxes();
  Engine.setActiveGrainlineItem(null);
  Engine.setActiveStampItem(null);
  Engine.setActiveSeamAllowancePath(null, -1);

  for (const piece of alteredPieces(layer)) piece.remove();

  alterState.hiddenPieceNames = [];
  for (const l of scope.project.layers) {
    if (l.name !== "Background" && l !== origLayer && l.visible) {
      l.visible = false;
      alterState.hiddenPieceNames.push(l.name);
    }
  }

  const alteredLayer = new scope.Layer();
  alteredLayer.name = alteredName(origName);
  for (const item of origLayer.children) {
    if (!item.data?.isHelper && !item.data?.isBustPointMark && item.name !== "fabricBoundary") {
      const cloned = item.clone({ insert: false, deep: true });
      cloned.selected = false;
      alteredLayer.addChild(cloned);
    }
  }
  origLayer.visible = false;

  alterState.originalLayerName = origName;
  alterState.alteredLayerName = alteredLayer.name;
  Engine.settings.activeLayerName = alteredLayer.name;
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
  } else if (mode === "slash_spread") {
    alterState.spreadAmount = record?.spreadAmount ?? 0;
    alterState.spreadUnit = record?.spreadUnit ?? "in";
    alterState.spreadDirection = record?.spreadDirection ?? "add";
    alterState.spreadType = record?.spreadType ?? "pivot";
    alterState.slashMethod = record?.slashMethod ?? "move_nodes";
    if (record?.seamAllowanceStr) {
      setBustSeamAllowanceUnit(record.seamAllowanceUnit === "cm" ? "cm" : "in");
      setBustSeamAllowance(record.seamAllowanceStr);
    }
    if (record?.slashStart && record?.slashEnd) {
      performSlash(
        new scope.Point(record.slashStart.x, record.slashStart.y),
        new scope.Point(record.slashEnd.x, record.slashEnd.y)
      );
      applySpread(alterState.spreadAmount);
    }
  }
}
