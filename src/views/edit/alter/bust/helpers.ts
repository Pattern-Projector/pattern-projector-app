import paper from "paper";
import * as Engine from "@/views/edit/engine";
import { BustTemplate } from "../types";
import { alterState, clearHelpers, getHelperGroup } from "../state";
import { formatFractionOrDecimal, renderOriginalGhost } from "../utils";
import { getBustVariant, hasBustCut, trueDart } from "./variants";
import { computeWaistPointFromCf } from "./init";
import { t as i18n } from "@/lib/i18n";

export function drawBustTemplateHelpers(activeTemplate?: BustTemplate) {
  if (!Engine.paperScope || !Engine.paperScope.project || !alterState.bustTemplate) return;
  const scope = Engine.paperScope;
  const zoom = Engine.settings?.zoom || 1;
  const t = activeTemplate || alterState.bustTemplate;

  clearHelpers();
  const hGroup = getHelperGroup();
  renderOriginalGhost();

  const purple = "#7e22ce";

  const addLine = (pA: paper.Point, pB: paper.Point, col = purple, dash: number[] = [4, 4]) => {
    const l = new scope.Path.Line(pA, pB);
    l.strokeColor = new scope.Color(col);
    l.dashArray = dash;
    l.strokeWidth = 1.2;
    l.strokeScaling = false;
    l.data = { isHelper: true };
    hGroup.addChild(l);
    return l;
  };

  const wCenter = t.waistCenter || t.waistSlashStart;
  const wSide = t.waistSide || t.waistSlashEnd;

  const cfNeckDrop = Math.max(28 / zoom, Math.abs(t.neckPoint.y - t.shoulderPoint.y) * 0.65 + Math.abs(t.apex.y - t.neckPoint.y) * 0.16);
  const cfNeckY = t.neckPoint.y + cfNeckDrop;
  const cfNeck = new scope.Point(wCenter.x, cfNeckY);

  const cfVec = wCenter.subtract(cfNeck).length > 1e-4 ? wCenter.subtract(cfNeck).normalize() : new scope.Point(0, 1);
  let uSide = new scope.Point(-cfVec.y, cfVec.x);
  if (uSide.dot(wSide.subtract(wCenter)) < 0) uSide = uSide.multiply(-1);

  const d5 = t.armholePoint5.subtract(wCenter).dot(uSide);
  const dW = wSide.subtract(wCenter).dot(uSide);
  const dArm = dW > d5 ? Math.min(dW, d5 + (dW - d5) * 0.65) : Math.max(d5 + 16 / zoom, dW);
  const cfProj5 = t.armholePoint5.subtract(cfNeck).dot(cfVec);
  const cfProjW = wSide.subtract(cfNeck).dot(cfVec);
  const cfProjArm = cfProjW > cfProj5 ? cfProj5 + (cfProjW - cfProj5) * 0.32 : cfProj5 + 20 / zoom;
  const fallbackArmscyePt = cfNeck.add(cfVec.multiply(cfProjArm)).add(uSide.multiply(dArm));
  const armscyePt = t.armscyeSide || t.armholePoint1 || fallbackArmscyePt;
  if (!t.armscyeSide) t.armscyeSide = armscyePt.clone();
  if (!t.armholePoint1) t.armholePoint1 = armscyePt.clone();
  if (!t.sideSeamControl) t.sideSeamControl = armscyePt.add(wSide).multiply(0.5);

  const upperPaths = alterState.upperSectionItems.filter((i): i is paper.Path => i instanceof scope.Path);
  const isAdjusted = alterState.spreadAmount > 0;
  const isRemove = alterState.spreadDirection === "remove";
  const variant = getBustVariant(alterState.bustPatternType);

  if (!isAdjusted) {
    t.waistPoint = computeWaistPointFromCf(t.apex, cfNeck, wCenter, wSide);
    if (alterState.baseBustTemplate) {
      alterState.baseBustTemplate.waistPoint = t.waistPoint.clone();
    }
  }

  const formatLength = (lenPx: number): string => {
    if (alterState.spreadUnit === "cm") {
      return `${((lenPx / 96) * 2.54).toFixed(1)} cm`;
    }
    return `${(lenPx / 96).toFixed(2)} in`;
  };

  const addLineWithInfo = (
    p1: paper.Point,
    p2: paper.Point,
    col = purple,
    dash: number[] = [4, 4],
    showInfo = true,
    tParam = 0.5
  ) => {
    const line = addLine(p1, p2, col, dash);
    if (!showInfo) return line;

    const vec = p2.subtract(p1);
    const len = vec.length;
    if (len < 5) return line;

    let ang = Math.abs(vec.angle);
    if (ang > 180) ang = 360 - ang;

    const pos = p1.multiply(1 - tParam).add(p2.multiply(tParam));
    let norm = new scope.Point(-vec.y, vec.x).normalize(10 / zoom);
    if (isAdjusted && alterState.baseBustTemplate) {
      const baseApex = alterState.baseBustTemplate.apex;
      const t1 = pos.add(norm);
      const t2 = pos.subtract(norm);
      if (t1.getDistance(baseApex) < t2.getDistance(baseApex)) {
        norm = norm.multiply(-1);
      }
    }
    const labelPt = pos.add(norm);

    const textContent = `${formatLength(len)} • ${ang.toFixed(1)}°`;

    const halo = new scope.PointText(labelPt);
    halo.content = textContent;
    halo.strokeColor = new scope.Color("#ffffff");
    halo.strokeWidth = 3 / zoom;
    halo.fillColor = new scope.Color("#ffffff");
    halo.fontSize = 9 / zoom;
    halo.fontFamily = "'Atkinson Hyperlegible Next Variable', 'Atkinson Hyperlegible Next', sans-serif";
    halo.fontWeight = "bold";
    halo.justification = "center";
    halo.data = { isHelper: true };
    hGroup.addChild(halo);

    const txt = new scope.PointText(labelPt);
    txt.content = textContent;
    txt.fillColor = new scope.Color("#4c1d95");
    txt.fontSize = 9 / zoom;
    txt.fontFamily = "'Atkinson Hyperlegible Next Variable', 'Atkinson Hyperlegible Next', sans-serif";
    txt.fontWeight = "bold";
    txt.justification = "center";
    txt.data = { isHelper: true };
    hGroup.addChild(txt);

    return line;
  };

  const extras = t.extraPoints || {};
  const hasSideDart = Boolean(extras.sideDartUpper && extras.sideDartLower);

  const defaultSideSeamCtrl = armscyePt.add(wSide).multiply(0.5);
  const sideSeamCtrl = t.sideSeamControl || defaultSideSeamCtrl;

  if (!isAdjusted) {
    const shoulderDir = uSide.add(cfVec.multiply(0.38)).normalize();
    const arm4SideDist = t.armholePoint4.subtract(t.shoulderPoint).dot(uSide);
    const armLen = Math.max(
      t.shoulderPoint.getDistance(t.armholePoint4) * 0.75,
      (arm4SideDist + Math.max(20 / zoom, t.shoulderPoint.getDistance(t.armholePoint4) * 0.12)) / Math.max(0.1, shoulderDir.dot(uSide))
    );
    const neckEndLen = Math.max(
      t.shoulderPoint.getDistance(t.neckPoint) * 0.85,
      t.shoulderPoint.subtract(t.neckPoint).dot(shoulderDir.multiply(-1)) + 16 / zoom
    );
    const hpsPt = t.shoulderPoint.subtract(shoulderDir.multiply(neckEndLen));
    const shoulderArmholePt = t.shoulderPoint.add(shoulderDir.multiply(armLen));

    const templateOverlay = new scope.Path();
    templateOverlay.data = { isHelper: true, isBlockOverlay: true };
    templateOverlay.add(cfNeck);

    const neckCurve = new scope.Path([cfNeck, t.neckPoint, hpsPt]);
    neckCurve.smooth({ type: "catmull-rom", factor: 0.5 });
    if (neckCurve.firstSegment) {
      neckCurve.firstSegment.handleOut = uSide.multiply(cfNeck.getDistance(t.neckPoint) * 0.35);
    }
    for (let i = 1; i < neckCurve.segments.length; i++) {
      templateOverlay.segments.push(neckCurve.segments[i].clone());
    }
    neckCurve.remove();

    templateOverlay.lineTo(t.shoulderPoint);
    templateOverlay.lineTo(shoulderArmholePt);

    const armLowerVec = armscyePt.subtract(t.armholePoint5);
    const armScoopMid = t.armholePoint5.add(armscyePt).multiply(0.5);
    let perpInward = new scope.Point(-armLowerVec.y, armLowerVec.x);
    if (perpInward.dot(t.apex.subtract(armScoopMid)) < 0) {
      perpInward = perpInward.multiply(-1);
    }
    const scoopOffset = Math.max(16 / zoom, armLowerVec.length * 0.35);
    const armScoopPt = armScoopMid.add(perpInward.normalize(scoopOffset));

    const armholeCurve = new scope.Path([shoulderArmholePt, t.armholePoint4, t.armholePoint5, armScoopPt, armscyePt]);
    armholeCurve.smooth({ type: "catmull-rom", factor: 0.5 });
    for (let i = 1; i < armholeCurve.segments.length; i++) {
      templateOverlay.segments.push(armholeCurve.segments[i].clone());
    }
    armholeCurve.remove();

    if (extras.sideDartUpper && extras.sideDartPoint && extras.sideDartLower) {
      templateOverlay.lineTo(extras.sideDartUpper);
      templateOverlay.lineTo(extras.sideDartPoint);
      templateOverlay.lineTo(extras.sideDartLower);
    }
    templateOverlay.lineTo(wSide);

    if (extras.waistDartRight && extras.waistDartPoint && extras.waistDartLeft) {
      templateOverlay.lineTo(extras.waistDartRight);
      templateOverlay.lineTo(extras.waistDartPoint);
      templateOverlay.lineTo(extras.waistDartLeft);
    }

    templateOverlay.lineTo(wCenter);
    templateOverlay.lineTo(cfNeck);
    templateOverlay.closed = true;

    templateOverlay.fillColor = new scope.Color("rgba(126, 34, 206, 0.38)");
    templateOverlay.strokeColor = new scope.Color(purple);
    templateOverlay.strokeWidth = 1.2;
    templateOverlay.dashArray = [4, 4];
    templateOverlay.strokeScaling = false;
    hGroup.addChild(templateOverlay);
  }

  if (isAdjusted) {
    if (hasSideDart && extras.sideDartUpper && extras.sideDartLower) {
      const uLeg = extras.sideDartUpper;
      const lLeg = extras.sideDartLower;

      const upperCtrl = t.sideSeamControlUpper || armscyePt.add(uLeg).multiply(0.5);
      const lowerCtrl = t.sideSeamControlLower || lLeg.add(wSide).multiply(0.5);

      const upperLine = new scope.Path();
      upperLine.add(armscyePt);
      if (alterState.customSideSeamControlUpper) {
        upperLine.quadraticCurveTo(upperCtrl, uLeg);
        addLine(armscyePt, upperCtrl, "rgba(126, 34, 206, 0.4)", [2, 2]);
        addLine(uLeg, upperCtrl, "rgba(126, 34, 206, 0.4)", [2, 2]);
      } else {
        upperLine.lineTo(uLeg);
      }
      upperLine.strokeColor = new scope.Color(purple);
      upperLine.strokeWidth = 1.2;
      upperLine.dashArray = [4, 4];
      upperLine.strokeScaling = false;
      upperLine.data = { isHelper: true };
      hGroup.addChild(upperLine);

      const lowerLine = new scope.Path();
      lowerLine.add(lLeg);
      if (alterState.customSideSeamControlLower) {
        lowerLine.quadraticCurveTo(lowerCtrl, wSide);
        addLine(lLeg, lowerCtrl, "rgba(126, 34, 206, 0.4)", [2, 2]);
        addLine(wSide, lowerCtrl, "rgba(126, 34, 206, 0.4)", [2, 2]);
      } else {
        lowerLine.lineTo(wSide);
      }
      lowerLine.strokeColor = new scope.Color(purple);
      lowerLine.strokeWidth = 1.2;
      lowerLine.dashArray = [4, 4];
      lowerLine.strokeScaling = false;
      lowerLine.data = { isHelper: true };
      hGroup.addChild(lowerLine);
    } else {
      const sideSeamLine = new scope.Path();
      sideSeamLine.add(armscyePt);
      if (alterState.customSideSeamControl) {
        sideSeamLine.quadraticCurveTo(sideSeamCtrl, wSide);
        addLine(armscyePt, sideSeamCtrl, "rgba(126, 34, 206, 0.4)", [2, 2]);
        addLine(wSide, sideSeamCtrl, "rgba(126, 34, 206, 0.4)", [2, 2]);
      } else {
        sideSeamLine.lineTo(wSide);
      }
      sideSeamLine.strokeColor = new scope.Color(purple);
      sideSeamLine.strokeWidth = 1.2;
      sideSeamLine.dashArray = [4, 4];
      sideSeamLine.strokeScaling = false;
      sideSeamLine.data = { isHelper: true };
      hGroup.addChild(sideSeamLine);
    }
  }

  addLineWithInfo(wCenter, wSide, purple, [4, 4], true);

  const cfLine = new scope.Path.Line(cfNeck, wCenter);
  cfLine.strokeColor = new scope.Color(purple);
  cfLine.strokeWidth = 1.5;
  cfLine.dashArray = [8, 4];
  cfLine.strokeScaling = false;
  cfLine.data = { isHelper: true };
  hGroup.addChild(cfLine);

  const cfLen = cfVec.length;
  let cfApexPt: paper.Point;
  if (cfLen > 0.001) {
    const uCf = cfVec.normalize();
    const proj = t.apex.subtract(cfNeck).dot(uCf);
    cfApexPt = cfNeck.add(uCf.multiply(proj));
  } else {
    cfApexPt = new scope.Point(wCenter.x, t.apex.y);
  }

  addLineWithInfo(t.apex, cfApexPt, purple, [3, 3], true);

  const sqSize = 6 / zoom;
  const dirToApex = t.apex.subtract(cfApexPt).normalize(sqSize);
  const dirAlongCf = (cfApexPt.y < wCenter.y ? wCenter.subtract(cfNeck) : cfNeck.subtract(wCenter)).normalize(sqSize);
  const sqCorner = cfApexPt.add(dirToApex).add(dirAlongCf);
  const rightAnglePath = new scope.Path([
    cfApexPt.add(dirToApex),
    sqCorner,
    cfApexPt.add(dirAlongCf)
  ]);
  rightAnglePath.strokeColor = new scope.Color(purple);
  rightAnglePath.strokeWidth = 1;
  rightAnglePath.strokeScaling = false;
  rightAnglePath.data = { isHelper: true };
  hGroup.addChild(rightAnglePath);

  addLineWithInfo(t.apex, t.waistPoint, purple, [4, 4], true, isAdjusted ? 0.75 : 0.5);
  if (hasBustCut(variant, "shoulderPoint")) addLineWithInfo(t.apex, t.shoulderPoint, purple, [4, 4], true, isAdjusted ? 0.65 : 0.5);
  if (hasBustCut(variant, "neckPoint")) addLineWithInfo(t.apex, t.neckPoint, purple, [4, 4], true, isAdjusted ? 0.65 : 0.5);

  const slice4Start = t.apex.add(t.shoulderPoint).multiply(0.5);
  if (hasBustCut(variant, "armholePoint4")) addLineWithInfo(slice4Start, t.armholePoint4, purple, [4, 4], true, isAdjusted ? 0.65 : 0.5);

  addLineWithInfo(t.apex, t.armholePoint5, purple, [4, 4], true, isAdjusted ? 0.65 : 0.5);

  const saPx = alterState.bustSeamAllowancePx;

  // Shoulder to bust point measurement line
  if (upperPaths.length > 0 && t.neckPoint && t.shoulderPoint) {
    const outline = upperPaths[0];
    const ray = new scope.Path.Line(
      new scope.Point(t.apex.x, t.apex.y),
      new scope.Point(t.apex.x, outline.bounds.top - 100)
    );
    const ixs = outline.getIntersections(ray);
    ray.remove();

    let straightUpPt: paper.Point | null = null;
    const aboveIxs = ixs.filter((ix) => ix.point.y < t.apex.y);
    if (aboveIxs.length > 0) {
      aboveIxs.sort((a, b) => a.point.y - b.point.y);
      straightUpPt = aboveIxs[0].point.clone();
    }

    let bestShoulderPt = straightUpPt || t.shoulderPoint.clone();

    const locNeck = outline.getNearestLocation(t.neckPoint);
    const locSh = outline.getNearestLocation(t.shoulderPoint);

    if (locNeck && locSh) {
      const minOffset = Math.min(locNeck.offset, locSh.offset);
      const maxOffset = Math.max(locNeck.offset, locSh.offset);
      const span = maxOffset - minOffset;
      const numSamples = 30;
      for (let i = 0; i <= numSamples; i++) {
        const off = minOffset + (span * i) / numSamples;
        const pt = outline.getPointAt(off);
        if (!pt || pt.y >= t.apex.y) continue;
        const minX = Math.min(t.apex.x, t.shoulderPoint.x, t.neckPoint.x);
        const maxX = Math.max(t.apex.x, t.shoulderPoint.x, t.neckPoint.x);
        if (pt.x >= minX - 5 && pt.x <= maxX + 5) {
          if (pt.y < bestShoulderPt.y) {
            bestShoulderPt = pt.clone();
          }
        }
      }
    }

    const totalDist = bestShoulderPt.getDistance(t.apex);
    const measuredDistPx = Math.max(0, totalDist - saPx);

    const shoulderLine = new scope.Path.Line(bestShoulderPt, t.apex);
    shoulderLine.strokeColor = new scope.Color("#4c1d95");
    shoulderLine.strokeWidth = 1.5;
    shoulderLine.dashArray = [5, 3];
    shoulderLine.strokeScaling = false;
    shoulderLine.data = { isHelper: true, isShoulderMeasure: true };
    hGroup.addChild(shoulderLine);

    if (saPx > 0 && totalDist > saPx) {
      const dirDown = t.apex.subtract(bestShoulderPt).normalize();
      const saPt = bestShoulderPt.add(dirDown.multiply(saPx));
      const perpTick = new scope.Point(-dirDown.y, dirDown.x).normalize(6 / zoom);
      const saTick = new scope.Path.Line(saPt.subtract(perpTick), saPt.add(perpTick));
      saTick.strokeColor = new scope.Color("#4c1d95");
      saTick.strokeWidth = 1.5;
      saTick.strokeScaling = false;
      saTick.data = { isHelper: true };
      hGroup.addChild(saTick);
    }

    const shDot = new scope.Path.Circle(bestShoulderPt, 3.5 / zoom);
    shDot.strokeColor = new scope.Color("#4c1d95");
    shDot.strokeWidth = 1.5;
    shDot.strokeScaling = false;
    shDot.data = { isHelper: true };
    hGroup.addChild(shDot);

    const midPt = bestShoulderPt.add(t.apex).multiply(0.5);
    const labelPos = midPt.add(new scope.Point(10 / zoom, 0));
    const labelText = `Shoulder: ${formatLength(measuredDistPx)}${saPx > 0 ? " (-SA)" : ""}`;

    const halo = new scope.PointText(labelPos);
    halo.content = labelText;
    halo.strokeColor = new scope.Color("#ffffff");
    halo.strokeWidth = 3 / zoom;
    halo.fillColor = new scope.Color("#ffffff");
    halo.fontSize = 9 / zoom;
    halo.fontFamily = "'Atkinson Hyperlegible Next Variable', 'Atkinson Hyperlegible Next', sans-serif";
    halo.fontWeight = "bold";
    halo.justification = "left";
    halo.data = { isHelper: true };
    hGroup.addChild(halo);

    const txt = new scope.PointText(labelPos);
    txt.content = labelText;
    txt.fillColor = new scope.Color("#4c1d95");
    txt.fontSize = 9 / zoom;
    txt.fontFamily = "'Atkinson Hyperlegible Next Variable', 'Atkinson Hyperlegible Next', sans-serif";
    txt.fontWeight = "bold";
    txt.justification = "left";
    txt.data = { isHelper: true };
    hGroup.addChild(txt);
  }
  const getHingeInfo = (pt: paper.Point, targetPt: paper.Point) => {
    let edgePt = pt.clone();
    if (upperPaths.length > 0) {
      const outline = upperPaths[0];
      const loc = outline.getNearestLocation(pt);
      if (loc && loc.point.getDistance(pt) < 80) {
        edgePt = loc.point.clone();
      }
    }
    if (saPx <= 0) {
      return { edgePt, hingePt: edgePt.clone() };
    }
    const dir = targetPt.subtract(edgePt);
    const len = dir.length;
    if (len < 1e-3) {
      return { edgePt, hingePt: edgePt.clone() };
    }
    const inset = Math.min(saPx, len * 0.7);
    const hingePt = edgePt.add(dir.normalize(inset));
    return { edgePt, hingePt };
  };

  const { edgePt: edgeNeck, hingePt: neckHinge } = getHingeInfo(t.neckPoint, t.apex);
  const { edgePt: edgeShoulder, hingePt: shoulderHinge } = getHingeInfo(t.shoulderPoint, t.apex);
  const { edgePt: edgeArm4, hingePt: arm4Hinge } = getHingeInfo(t.armholePoint4, slice4Start);
  const { edgePt: edgeArm5, hingePt: arm5Hinge } = getHingeInfo(t.armholePoint5, t.apex);

  if (saPx > 0) {
    const addHingeMarker = (hingePt: paper.Point, edgePt: paper.Point, targetPt: paper.Point) => {
      const dir = targetPt.subtract(edgePt);
      if (dir.length < 1e-3) return;
      const norm = new scope.Point(-dir.y, dir.x).normalize(8 / zoom);
      const tick = new scope.Path.Line(hingePt.subtract(norm), hingePt.add(norm));
      tick.strokeColor = new scope.Color(purple);
      tick.strokeWidth = 1.5;
      tick.strokeScaling = false;
      tick.data = { isHelper: true };
      hGroup.addChild(tick);

      const dot = new scope.Path.Circle(hingePt, 3.5 / zoom);
      dot.strokeColor = new scope.Color(purple);
      dot.strokeWidth = 1.5;
      dot.strokeScaling = false;
      dot.data = { isHelper: true };
      hGroup.addChild(dot);

      const labelPt = hingePt.add(norm.multiply(1.5));
      const halo = new scope.PointText(labelPt);
      halo.content = "SA";
      halo.strokeColor = new scope.Color("#ffffff");
      halo.strokeWidth = 3 / zoom;
      halo.fillColor = new scope.Color("#ffffff");
      halo.fontSize = 8 / zoom;
      halo.fontFamily = "'Atkinson Hyperlegible Next Variable', 'Atkinson Hyperlegible Next', sans-serif";
      halo.fontWeight = "bold";
      halo.justification = "center";
      halo.data = { isHelper: true };
      hGroup.addChild(halo);

      const txt = new scope.PointText(labelPt);
      txt.content = "SA";
      txt.fillColor = new scope.Color("#4c1d95");
      txt.fontSize = 8 / zoom;
      txt.fontFamily = "'Atkinson Hyperlegible Next Variable', 'Atkinson Hyperlegible Next', sans-serif";
      txt.fontWeight = "bold";
      txt.justification = "center";
      txt.data = { isHelper: true };
      hGroup.addChild(txt);
    };

    if (hasBustCut(variant, "neckPoint")) addHingeMarker(neckHinge, edgeNeck, t.apex);
    if (hasBustCut(variant, "shoulderPoint")) addHingeMarker(shoulderHinge, edgeShoulder, t.apex);
    if (hasBustCut(variant, "armholePoint4")) addHingeMarker(arm4Hinge, edgeArm4, slice4Start);
    addHingeMarker(arm5Hinge, edgeArm5, t.apex);
  }

  if (isAdjusted && alterState.baseBustTemplate) {
    const baseT = alterState.baseBustTemplate;
    const wedgeColor = isRemove ? new scope.Color("rgba(109, 40, 217, 0.45)") : new scope.Color("#ffffff");

    if (hasBustCut(variant, "neckPoint") && baseT.apex.getDistance(t.apex) > 1) {
      const wedge3 = new scope.Path([neckHinge, baseT.apex, t.apex]);
      wedge3.closed = true;
      wedge3.fillColor = wedgeColor;
      wedge3.strokeColor = new scope.Color(purple);
      wedge3.strokeWidth = 1;
      wedge3.dashArray = [2, 2];
      wedge3.data = { isHelper: true };
      hGroup.addChild(wedge3);
    }

    if (hasBustCut(variant, "shoulderPoint") && baseT.apex.getDistance(t.apex) > 1) {
      const wedge2 = new scope.Path([shoulderHinge, baseT.apex, t.apex]);
      wedge2.closed = true;
      wedge2.fillColor = wedgeColor;
      wedge2.strokeColor = new scope.Color(purple);
      wedge2.strokeWidth = 1;
      wedge2.dashArray = [2, 2];
      wedge2.data = { isHelper: true };
      hGroup.addChild(wedge2);
    }

    const baseSlice4Start = baseT.apex.add(baseT.shoulderPoint).multiply(0.5);
    if (hasBustCut(variant, "armholePoint4") && baseSlice4Start.getDistance(slice4Start) > 0.5) {
      const wedge4 = new scope.Path([arm4Hinge, baseSlice4Start, slice4Start]);
      wedge4.closed = true;
      wedge4.fillColor = wedgeColor;
      wedge4.strokeColor = new scope.Color(purple);
      wedge4.strokeWidth = 1;
      wedge4.dashArray = [2, 2];
      wedge4.data = { isHelper: true };
      hGroup.addChild(wedge4);
    }

    if (baseT.apex.getDistance(t.apex) > 0.5) {
      const wedge5 = new scope.Path([arm5Hinge, baseT.apex, t.apex]);
      wedge5.closed = true;
      wedge5.fillColor = wedgeColor;
      wedge5.strokeColor = new scope.Color(purple);
      wedge5.strokeWidth = 1;
      wedge5.dashArray = [2, 2];
      wedge5.data = { isHelper: true, isArmscyeWedge: true };
      hGroup.addChild(wedge5);
    }

    const amountPx = alterState.spreadUnit === "cm" ? (alterState.spreadAmount / 2.54) * 96 : alterState.spreadAmount * 96;
    const isCfL = baseT.neckPoint.x <= baseT.armholePoint1.x;
    const cfWaistPtHelper = alterState.cfWaistPoint || (isCfL
      ? new paper.Point(baseT.neckPoint.x, baseT.waistPoint.y)
      : new paper.Point(baseT.neckPoint.x, baseT.waistPoint.y));
    const sideWaistPtHelper = alterState.sideWaistPoint || (isCfL
      ? new paper.Point(baseT.armholePoint1.x, baseT.waistPoint.y)
      : new paper.Point(baseT.armholePoint1.x, baseT.waistPoint.y));
    const waistVecHelper = sideWaistPtHelper.subtract(cfWaistPtHelper);
    const waistDirHelper = waistVecHelper.length > 1e-4 ? waistVecHelper.normalize() : new paper.Point(isCfL ? 1 : -1, 0);
    const waistDeltaHelper = isRemove ? waistDirHelper.multiply(-amountPx) : waistDirHelper.multiply(amountPx);
    const vHingeToWaistHelper = sideWaistPtHelper.subtract(baseT[variant.lengthRef]);
    const crossHelper = vHingeToWaistHelper.x * waistDeltaHelper.y - vHingeToWaistHelper.y * waistDeltaHelper.x;
    const rotSignHelper = crossHelper >= 0 ? 1 : -1;
    const armLengthHelper = Math.max(vHingeToWaistHelper.length, 50);
    const totalAngleDegHelper = (amountPx / armLengthHelper) * (180 / Math.PI) * rotSignHelper;

    for (const def of variant.extras) {
      if (def.key !== "sideDartCentre" && def.key !== "sideSeamCut") continue;
      const basePt = baseT.extraPoints?.[def.key];
      if (!basePt || def.rides !== "side") continue;
      const upperDartPt = basePt.rotate(totalAngleDegHelper, arm5Hinge);
      const sideShiftHelper = (t.waistSide || sideWaistPtHelper).subtract(baseT.waistSide || baseT.waistSlashEnd);
      const lowerDartPt = basePt.add(sideShiftHelper);

      if (upperDartPt.getDistance(lowerDartPt) > 0.5) {
        const dartWedge = new scope.Path([t.apex, upperDartPt, lowerDartPt]);
        dartWedge.closed = true;
        dartWedge.fillColor = wedgeColor;
        dartWedge.strokeColor = new scope.Color(purple);
        dartWedge.strokeWidth = 1;
        dartWedge.dashArray = [2, 2];
        dartWedge.data = { isHelper: true, isDartWedge: true };
        hGroup.addChild(dartWedge);
      }
    }

    const cfShift = wCenter.subtract(baseT.waistCenter || baseT.waistSlashStart);
    const cfApex = baseT.apex.add(cfShift);
    const cfWaist = baseT.waistPoint.add(cfShift);
    if (baseT.waistPoint.getDistance(t.waistPoint) > 1 || baseT.apex.getDistance(t.apex) > 1) {
      const waistSlice = new scope.Path([baseT.apex, t.apex, t.waistPoint, cfWaist]);
      waistSlice.closed = true;
      waistSlice.fillColor = wedgeColor;
      waistSlice.strokeColor = new scope.Color(purple);
      waistSlice.strokeWidth = 1;
      waistSlice.dashArray = [2, 2];
      waistSlice.data = { isHelper: true };
      hGroup.addChild(waistSlice);

      const formattedAmount = formatFractionOrDecimal(alterState.spreadAmount, alterState.spreadUnit);
      const overlapText = `${formattedAmount} ${alterState.spreadUnit} ${isRemove ? "Overlap" : "Spread"}`;
      const sliceLabel = new scope.PointText(waistSlice.bounds.center);
      sliceLabel.content = overlapText;
      sliceLabel.fillColor = isRemove ? new scope.Color("#ffffff") : new scope.Color(purple);
      sliceLabel.fontSize = 11 / zoom;
      sliceLabel.fontFamily = "'Atkinson Hyperlegible Next Variable', 'Atkinson Hyperlegible Next', sans-serif";
      sliceLabel.fontWeight = "bold";
      sliceLabel.justification = "center";
      if (waistSlice.bounds.height > waistSlice.bounds.width * 1.5) {
        sliceLabel.rotation = 90;
      }
      sliceLabel.data = { isHelper: true };
      hGroup.addChild(sliceLabel);
    }

    if (cfShift.length > 0.5) {
      const cfCutGap = new scope.Path([
        cfApexPt,
        baseT.apex,
        cfApex,
        cfApexPt.add(cfShift),
      ]);
      cfCutGap.closed = true;
      cfCutGap.fillColor = wedgeColor;
      cfCutGap.strokeColor = new scope.Color(purple);
      cfCutGap.strokeWidth = 1;
      cfCutGap.dashArray = [2, 2];
      cfCutGap.data = { isHelper: true };
      hGroup.addChild(cfCutGap);
    }
  }

  const addHandle = (
    pt: paper.Point,
    name: string,
    labelText: string,
    col = purple,
    radius = 6.5,
    offset = new scope.Point(0, -14 / zoom)
  ) => {
    const r = radius / zoom;
    const c = new scope.Path.Circle(pt, r);
    c.strokeColor = new scope.Color(col);
    c.strokeWidth = 2;
    c.strokeScaling = false;
    c.data = { isHelper: true, isBustHandle: name };
    hGroup.addChild(c);

    if (name === "apex") {
      const arm = 12 / zoom;
      const hHalo = new scope.Path.Line(
        new scope.Point(pt.x - arm, pt.y),
        new scope.Point(pt.x + arm, pt.y)
      );
      hHalo.strokeColor = new scope.Color("#ffffff");
      hHalo.strokeWidth = 4 / zoom;
      hHalo.strokeScaling = false;
      hHalo.data = { isHelper: true };
      hGroup.addChild(hHalo);

      const vHalo = new scope.Path.Line(
        new scope.Point(pt.x, pt.y - arm),
        new scope.Point(pt.x, pt.y + arm)
      );
      vHalo.strokeColor = new scope.Color("#ffffff");
      vHalo.strokeWidth = 4 / zoom;
      vHalo.strokeScaling = false;
      vHalo.data = { isHelper: true };
      hGroup.addChild(vHalo);

      c.bringToFront();

      const hLine = new scope.Path.Line(
        new scope.Point(pt.x - arm, pt.y),
        new scope.Point(pt.x + arm, pt.y)
      );
      hLine.strokeColor = new scope.Color(col);
      hLine.strokeWidth = 1.5;
      hLine.strokeScaling = false;
      hLine.data = { isHelper: true, isBustHandle: name };
      hGroup.addChild(hLine);

      const vLine = new scope.Path.Line(
        new scope.Point(pt.x, pt.y - arm),
        new scope.Point(pt.x, pt.y + arm)
      );
      vLine.strokeColor = new scope.Color(col);
      vLine.strokeWidth = 1.5;
      vLine.strokeScaling = false;
      vLine.data = { isHelper: true, isBustHandle: name };
      hGroup.addChild(vLine);
    }

    if (labelText) {
      const halo = new scope.PointText(pt.add(offset));
      halo.content = labelText;
      halo.strokeColor = new scope.Color("#ffffff");
      halo.strokeWidth = 3 / zoom;
      halo.fillColor = new scope.Color("#ffffff");
      halo.fontSize = 10 / zoom;
      halo.fontFamily = "'Atkinson Hyperlegible Next Variable', 'Atkinson Hyperlegible Next', sans-serif";
      halo.fontWeight = "bold";
      halo.justification = "center";
      halo.data = { isHelper: true };
      hGroup.addChild(halo);

      const label = new scope.PointText(pt.add(offset));
      label.content = labelText;
      label.fillColor = new scope.Color("#1e1b4b");
      label.fontSize = 10 / zoom;
      label.fontFamily = "'Atkinson Hyperlegible Next Variable', 'Atkinson Hyperlegible Next', sans-serif";
      label.fontWeight = "bold";
      label.justification = "center";
      label.data = { isHelper: true };
      hGroup.addChild(label);
    }

    return c;
  };

  addHandle(t.apex, "apex", i18n("Bust.marks.apex"), purple, 8.5, new scope.Point(0, -14 / zoom));
  if (hasBustCut(variant, "shoulderPoint")) addHandle(t.shoulderPoint, "shoulderPoint", i18n("Bust.marks.shoulderPoint"), purple, 6.5, new scope.Point(0, -14 / zoom));
  if (hasBustCut(variant, "neckPoint")) addHandle(t.neckPoint, "neckPoint", i18n("Bust.marks.neckPoint"), purple, 6.5, new scope.Point(0, -14 / zoom));
  if (hasBustCut(variant, "armholePoint4")) addHandle(t.armholePoint4, "armholePoint4", i18n("Bust.marks.armholePoint4"), purple, 6.5, new scope.Point(0, -14 / zoom));
  addHandle(t.armholePoint5, "armholePoint5", variant.id === "dartless" ? i18n("Bust.marks.armscyeCentre") : i18n("Bust.marks.armholePoint5"), purple, 6.5, new scope.Point(0, -14 / zoom));

  // Measurement between dart point and bust point
  if (extras.sideDartPoint && t.apex && t.apex.getDistance(extras.sideDartPoint) > 5) {
    addLineWithInfo(t.apex, extras.sideDartPoint, purple, [3, 3], true, 0.5);
  }
  if (extras.waistDartPoint && t.apex && t.apex.getDistance(extras.waistDartPoint) > 5) {
    addLineWithInfo(t.apex, extras.waistDartPoint, purple, [3, 3], true, 0.5);
  }

  // Draw side dart legs & auto-trued cap if present
  if (extras.sideDartPoint && extras.sideDartUpper && extras.sideDartLower) {
    const dPt = extras.sideDartPoint;
    let uLeg = extras.sideDartUpper;
    let lLeg = extras.sideDartLower;

    if (alterState.autoTrueDart) {
      const pressDir = alterState.spreadDirection === "remove" ? "down" : "up";
      const upperCtrl = t.sideSeamControlUpper;
      const lowerCtrl = t.sideSeamControlLower;
      const upperSeamDir = upperCtrl ? upperCtrl.subtract(uLeg) : armscyePt.subtract(uLeg);
      const lowerSeamDir = lowerCtrl ? lowerCtrl.subtract(lLeg) : wSide.subtract(lLeg);
      const trued = trueDart(dPt, uLeg, lLeg, pressDir, upperSeamDir, lowerSeamDir);
      uLeg = trued.upperLeg;
      lLeg = trued.lowerLeg;

      const cap1 = new scope.Path.Line(trued.upperLeg, trued.capPoint);
      cap1.strokeColor = new scope.Color("#4c1d95");
      cap1.strokeWidth = 1.5;
      cap1.strokeScaling = false;
      cap1.data = { isHelper: true };
      hGroup.addChild(cap1);

      const cap2 = new scope.Path.Line(trued.capPoint, trued.lowerLeg);
      cap2.strokeColor = new scope.Color("#4c1d95");
      cap2.strokeWidth = 1.5;
      cap2.strokeScaling = false;
      cap2.data = { isHelper: true };
      hGroup.addChild(cap2);

      const foldL = new scope.Path.Line(dPt, trued.capPoint);
      foldL.strokeColor = new scope.Color(purple);
      foldL.strokeWidth = 1;
      foldL.dashArray = [2, 2];
      foldL.strokeScaling = false;
      foldL.data = { isHelper: true };
      hGroup.addChild(foldL);

      const capMark = new scope.Path.RegularPolygon(trued.capPoint, 4, 4 / zoom);
      capMark.fillColor = new scope.Color("#4c1d95");
      capMark.strokeColor = new scope.Color("#ffffff");
      capMark.strokeWidth = 1;
      capMark.strokeScaling = false;
      capMark.data = { isHelper: true };
      hGroup.addChild(capMark);
    }

    const legU = new scope.Path.Line(dPt, uLeg);
    legU.strokeColor = new scope.Color(purple);
    legU.strokeWidth = 1.5;
    legU.strokeScaling = false;
    legU.data = { isHelper: true };
    hGroup.addChild(legU);

    const legL = new scope.Path.Line(dPt, lLeg);
    legL.strokeColor = new scope.Color(purple);
    legL.strokeWidth = 1.5;
    legL.strokeScaling = false;
    legL.data = { isHelper: true };
    hGroup.addChild(legL);
  }

  // Draw waist dart legs & truing if present
  if (extras.waistDartPoint && extras.waistDartLeft && extras.waistDartRight) {
    const dPt = extras.waistDartPoint;
    let lLeg = extras.waistDartLeft;
    let rLeg = extras.waistDartRight;

    if (alterState.autoTrueDart) {
      const truedW = trueDart(dPt, lLeg, rLeg);
      lLeg = truedW.upperLeg;
      rLeg = truedW.lowerLeg;

      const capW1 = new scope.Path.Line(truedW.upperLeg, truedW.capPoint);
      capW1.strokeColor = new scope.Color("#4c1d95");
      capW1.strokeWidth = 1.5;
      capW1.strokeScaling = false;
      capW1.data = { isHelper: true };
      hGroup.addChild(capW1);

      const capW2 = new scope.Path.Line(truedW.capPoint, truedW.lowerLeg);
      capW2.strokeColor = new scope.Color("#4c1d95");
      capW2.strokeWidth = 1.5;
      capW2.strokeScaling = false;
      capW2.data = { isHelper: true };
      hGroup.addChild(capW2);

      const foldL = new scope.Path.Line(dPt, truedW.capPoint);
      foldL.strokeColor = new scope.Color(purple);
      foldL.strokeWidth = 1;
      foldL.dashArray = [2, 2];
      foldL.strokeScaling = false;
      foldL.data = { isHelper: true };
      hGroup.addChild(foldL);

      const capMark = new scope.Path.RegularPolygon(truedW.capPoint, 4, 4 / zoom);
      capMark.fillColor = new scope.Color("#4c1d95");
      capMark.strokeColor = new scope.Color("#ffffff");
      capMark.strokeWidth = 1;
      capMark.strokeScaling = false;
      capMark.data = { isHelper: true };
      hGroup.addChild(capMark);
    }

    const wLeg1 = new scope.Path.Line(dPt, lLeg);
    wLeg1.strokeColor = new scope.Color(purple);
    wLeg1.strokeWidth = 1.5;
    wLeg1.strokeScaling = false;
    wLeg1.data = { isHelper: true };
    hGroup.addChild(wLeg1);

    const wLeg2 = new scope.Path.Line(dPt, rLeg);
    wLeg2.strokeColor = new scope.Color(purple);
    wLeg2.strokeWidth = 1.5;
    wLeg2.strokeScaling = false;
    wLeg2.data = { isHelper: true };
    hGroup.addChild(wLeg2);
  }

  for (const def of variant.extras) {
    const pt = t.extraPoints?.[def.key];
    if (!pt) continue;
    if (def.key === "sideDartCentre" || def.key === "waistDartCentre" || def.key === "sideSeamCut") {
      addLineWithInfo(pt, t.apex, purple, [4, 4], false);
    } else if (def.rides !== "side" && def.rides !== "waist" && def.rides !== "centreline" && def.rides !== "centreline_waist") {
      addLineWithInfo(pt, t.apex, purple, [6, 3], false);
    }
    const r = def.key.toLowerCase().includes("point") ? 6 : 5;
    addHandle(pt, def.key, i18n(`Bust.marks.${def.key}`), purple, r, new scope.Point(0, -14 / zoom));
  }

  addHandle(armscyePt, "armscyeSide", i18n("Bust.marks.armscyeSide"), purple, 6.5, new scope.Point(0, -14 / zoom));
  if (isAdjusted) {
    if (hasSideDart && extras.sideDartUpper && extras.sideDartLower) {
      const uLeg = extras.sideDartUpper;
      const lLeg = extras.sideDartLower;
      const upperCtrl = t.sideSeamControlUpper || armscyePt.add(uLeg).multiply(0.5);
      const lowerCtrl = t.sideSeamControlLower || lLeg.add(wSide).multiply(0.5);
      addHandle(upperCtrl, "sideSeamControlUpper", i18n("Bust.marks.sideSeamControl"), purple, 5.5, new scope.Point(0, -14 / zoom));
      addHandle(lowerCtrl, "sideSeamControlLower", i18n("Bust.marks.sideSeamControl"), purple, 5.5, new scope.Point(0, -14 / zoom));
    } else {
      addHandle(sideSeamCtrl, "sideSeamControl", i18n("Bust.marks.sideSeamControl"), purple, 5.5, new scope.Point(0, -14 / zoom));
    }
  }
  addHandle(wSide, "waistSide", i18n("Bust.marks.waistSide"), purple, 6.5, new scope.Point(0, -14 / zoom));
  addHandle(wCenter, "waistCenter", i18n("Bust.marks.waistCenter"), purple, 6.5, new scope.Point(0, -14 / zoom));

  const textItems = hGroup.children.filter((c): c is paper.PointText => c instanceof scope.PointText);
  for (const item of textItems) {
    item.bringToFront();
  }
}

function getBustLandmarkLocations() {
  const t = alterState.bustTemplate;
  if (!t || !Engine.paperScope) return null;

  const scope = Engine.paperScope;
  const alteredLayer = alterState.alteredLayerName
    ? scope.project?.layers.find((l) => l.name === alterState.alteredLayerName)
    : null;
  const layer = alteredLayer || scope.project?.activeLayer;
  const origLayer = alterState.originalLayerName
    ? scope.project?.layers.find((l) => l.name === alterState.originalLayerName)
    : null;
  const bounds = origLayer?.bounds || layer.bounds;
  if (!bounds || bounds.width <= 0 || bounds.height <= 0) return null;

  const w = bounds.width;
  const h = bounds.height;

  const calcRel = (pt: paper.Point | null | undefined) => {
    if (!pt) return null;
    return {
      x: Number(pt.x.toFixed(1)),
      y: Number(pt.y.toFixed(1)),
      relX: Number(((pt.x - bounds.left) / w).toFixed(3)),
      relY: Number(((pt.y - bounds.top) / h).toFixed(3)),
    };
  };

  return {
    bounds: {
      left: Number(bounds.left.toFixed(1)),
      top: Number(bounds.top.toFixed(1)),
      width: Number(w.toFixed(1)),
      height: Number(h.toFixed(1)),
    },
    apex: calcRel(t.apex),
    neckPoint: calcRel(t.neckPoint),
    shoulderPoint: calcRel(t.shoulderPoint),
    armholePoint4: calcRel(t.armholePoint4),
    armholePoint5: calcRel(t.armholePoint5),
    armscyeSide: calcRel(t.armscyeSide || t.armholePoint1),
    waistSide: calcRel(t.waistSide || t.waistSlashEnd),
    waistCenter: calcRel(t.waistCenter || t.waistSlashStart),
    sideSeamControl: t.sideSeamControl ? calcRel(t.sideSeamControl) : null,
    sideSeamControlUpper: t.sideSeamControlUpper ? calcRel(t.sideSeamControlUpper) : null,
    sideSeamControlLower: t.sideSeamControlLower ? calcRel(t.sideSeamControlLower) : null,
  };
}

export function logBustLandmarkLocations() {
  const locs = getBustLandmarkLocations();
  if (!locs) return;
  console.log("Bust Landmark Locations (Relative to Bodice Bounds):\n", JSON.stringify(locs, null, 2));
}

if (typeof window !== "undefined") {
  (window as any).getBustLandmarkLocations = getBustLandmarkLocations;
  (window as any).printBustLandmarks = logBustLandmarkLocations;
}
