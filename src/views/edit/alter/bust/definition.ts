/**
 * The bust adjustment as one of the registry's alterations: a template put on a bodice front,
 * and the front spread (or overlapped) about the bust point, in one of several styles
 * (variants.ts). For a princess seam the centre front is altered too, so it isn't a step.
 */
import * as Engine from "@/views/edit/engine";
import type { AlterationDef } from "../registry";
import type { BustTemplate } from "../types";
import { alterState, clearHelpers } from "../state";
import { formatFractionOrDecimal } from "../utils";
import { choosePrincessCentreFront } from "../centre-front";
import { bustFrame, cloneBustTemplate, ensureBustExtras, getBustVariant, isPrincess, trueDart, trueWaistDart } from "./variants";
import { outlineHasWaistDart } from "./cut";
import { flipBustTemplate, initBustTemplate, rememberBustTemplateSize, rotateBustTemplate, translateBustTemplate } from "./init";
import { applyBustAdjust, refreshBustWorkflow, resetPlacedBustHandles } from "./adjust";
import { bustTemplateArea, drawBustTemplateHelpers } from "./helpers";
import { princessMarksPlaced } from "./princess-template";

/** A bust adjustment's settings, as saved: the style, how much, and the template as placed. */
type BustSettings = Record<string, any>;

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


function clearCentreFrontState() {
  alterState.princessOverlapPx = 0;
  alterState.cfOriginalLayerName = null;
  alterState.cfAlteredLayerName = null;
  alterState.cfSeamWaist = null;
  alterState.cfSeamTop = null;
}

/** Starts a bust adjustment: the template on the piece, to place. */
function beginBust() {
  alterState.bustPatternType = "dartless";
  alterState.bustEndsAtWaist = true;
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
  alterState.seamAllowanceUnit = "in";
  alterState.spreadDirection = "add";
  alterState.customSideSeamControl = null;
  alterState.customSideSeamControlUpper = null;
  alterState.customSideSeamControlLower = null;
  Engine.settings.activeTool = "alter";
  initBustTemplate();
}

/** Opens a bust adjustment as it was saved. */
function restoreBust(record: BustSettings) {
  const scope = Engine.paperScope!;
  alterState.bustPatternType = record?.bustPatternType ?? "dartless";
  alterState.bustEndsAtWaist = Boolean(record?.bustEndsAtWaist);
  alterState.bustStep = "adjust";
  alterState.spreadAmount = record?.spreadAmount ?? 0;
  alterState.spreadUnit = record?.spreadUnit ?? "in";
  alterState.spreadDirection = record?.spreadDirection ?? "add";
  alterState.reconnectMethod = record?.reconnectMethod ?? "auto_smooth";
  alterState.seamAllowanceStr = record?.bustSeamAllowanceStr ?? "5/8 in";
  alterState.seamAllowancePx = record?.bustSeamAllowancePx ?? (5 / 8) * 96;
  alterState.seamAllowanceUnit = record?.bustSeamAllowanceUnit ?? "in";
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
}

/** Whether it alters a princess seam's centre front too. */
function withCentreFront(): boolean {
  return isPrincess(alterState.bustPatternType) && !!alterState.cfAlteredLayerName && !!alterState.cfSeamWaist && !!alterState.cfSeamTop;
}

/** It as it would be saved. */
function bustSettings(): BustSettings {
  return {
    spreadAmount: alterState.spreadAmount,
    spreadUnit: alterState.spreadUnit,
    spreadDirection: alterState.spreadDirection,
    reconnectMethod: alterState.reconnectMethod,
    bustSeamAllowanceStr: alterState.seamAllowanceStr,
    bustSeamAllowancePx: alterState.seamAllowancePx,
    bustSeamAllowanceUnit: alterState.seamAllowanceUnit,
    waistCutStart: alterState.baseBustTemplate?.waistCenter ? { x: alterState.baseBustTemplate.waistCenter.x, y: alterState.baseBustTemplate.waistCenter.y } : (alterState.waistCutStart ? { x: alterState.waistCutStart.x, y: alterState.waistCutStart.y } : null),
    waistCutEnd: alterState.baseBustTemplate?.waistSide ? { x: alterState.baseBustTemplate.waistSide.x, y: alterState.baseBustTemplate.waistSide.y } : (alterState.waistCutEnd ? { x: alterState.waistCutEnd.x, y: alterState.waistCutEnd.y } : null),
    bustPatternType: alterState.bustPatternType,
    bustEndsAtWaist: alterState.bustEndsAtWaist,
    baseBustTemplate: alterState.baseBustTemplate ? serializeBustTemplate(alterState.baseBustTemplate) : null,
    bustTemplate: alterState.bustTemplate ? serializeBustTemplate(alterState.bustTemplate) : null,
    princessOverlapPx: alterState.princessOverlapPx,
    centreFront: withCentreFront()
      ? {
          originalLayerName: alterState.cfOriginalLayerName,
          seamWaist: { x: alterState.cfSeamWaist!.x, y: alterState.cfSeamWaist!.y },
          seamTop: { x: alterState.cfSeamTop!.x, y: alterState.cfSeamTop!.y },
        }
      : undefined,
  };
}

/** Finishes it on the pieces: the side front, and for a princess seam the centre front. */
function finishBust(): paper.Layer[] | null {
  if (alterState.mode !== "bust_adjustment") return null;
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

    const centreFront = scope.project.layers.find((l) => l.name === alterState.cfAlteredLayerName);
    if (centreFront) centreFront.visible = true;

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
      }
    }
  }

  const layers = scope?.project.layers ?? [];
  const pieces = [alterState.alteredLayerName, alterState.cfAlteredLayerName]
    .map((name) => layers.find((l) => l.name === name))
    .filter((l): l is paper.Layer => !!l);
  return pieces.length > 0 ? pieces : null;
}

/** Works it out again as it's set now. */
function refreshBust() {
  if (Math.abs(alterState.spreadAmount) > 1e-4 || isPrincess(alterState.bustPatternType)) {
    applyBustAdjust(alterState.spreadAmount);
  } else {
    drawBustTemplateHelpers();
  }
}

function resetBust() {
  alterState.bustStep = "select_type";
  alterState.bustEndsAtWaist = true;
  alterState.waistCutStart = null;
  alterState.waistCutEnd = null;
  alterState.bustTemplate = null;
  alterState.baseBustTemplate = null;
  resetPlacedBustHandles();
  alterState.upperSectionItems = [];
  alterState.lowerSectionItems = [];
  alterState.lowerItemBackups = [];
  clearCentreFrontState();
}

export const bustAdjustment: AlterationDef<BustSettings> = {
  version: 1,
  // A step on the piece, after or before its others; but a princess seam's alters its centre front too.
  stepFor: (s) => !isPrincess(s.bustPatternType),
  start: (saved) => (saved ? restoreBust(saved) : beginBust()),
  // Saved before the registry: the same, beside the record's other fields.
  upgrade: (old) => {
    const settings = { ...old };
    for (const key of ["type", "originalLayerName", "partOf"]) delete settings[key];
    return settings;
  },
  refresh: refreshBust,
  isReady: () => !isPrincess(alterState.bustPatternType) || !!alterState.cfAlteredLayerName,
  current: bustSettings,
  finish() {
    const settings = bustSettings();
    const pieces = finishBust();
    return pieces ? { pieces, settings } : null;
  },
  finished(piece) {
    // The centre front is changed or taken back with the side front, and was made from its own piece.
    const layers = Engine.paperScope?.project.layers ?? [];
    const centreFront = layers.find((l) => l.name === alterState.cfAlteredLayerName);
    if (centreFront) {
      centreFront.data = { ...centreFront.data, alterationRecord: { ...centreFront.data.alterationRecord, originalLayerName: alterState.cfOriginalLayerName, partOf: piece.name } };
    }
    const cfOriginal = layers.find((l) => l.name === alterState.cfOriginalLayerName);
    if (cfOriginal) cfOriginal.visible = false;
  },
  reset: resetBust,
  template: {
    area: bustTemplateArea,
    move: (delta) => translateBustTemplate(delta, false),
    turn: (degrees, centre) => rotateBustTemplate(degrees, centre, false),
    flip: (upAndDown) => flipBustTemplate(upAndDown),
    settle: () => refreshBustWorkflow(),
  },
  // The template's marks and buttons stay the same size on screen while it's put on.
  drawGuides: () => {
    if (Math.abs(alterState.spreadAmount) < 1e-4 && !isPrincess(alterState.bustPatternType)) drawBustTemplateHelpers();
  },
  summary: (s) => (typeof s.spreadAmount === "number" ? `${formatFractionOrDecimal(s.spreadAmount, s.spreadUnit, 16)} ${s.spreadUnit}` : ""),
};
