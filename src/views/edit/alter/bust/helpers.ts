import * as Engine from "@/views/edit/engine";
import { workedFrom } from "./own-dart";
import { BustTemplate } from "../types";
import { alterState, clearHelpers, getHelperGroup } from "../state";
import { renderOriginalGhost } from "../utils";
import { layerNamed, outlineOf } from "../dart-geometry";
import { heldOutline } from "../held-piece";
import { armholeTurn, isOnOutline, SHUT, turnToMove } from "./in-parts";
import { throughToCentre, waistDartLegs, waistSwing } from "./waist-swing";
import { bustFrame, getBustVariant, hasBustCut, isPrincess, trueDart, trueWaistDart } from "./variants";
import { computeWaistPointFromCf } from "./init";
import { t as i18n } from "@/lib/i18n";
import { addHaloText, addHingeMarker, addSpreadWedge, GUIDE_BLUE, guideTint, insetHinge, LABEL_INK } from "../draw";
import { drawTemplateButtons } from "../template-buttons";
import { princessShape } from "./princess-template";

/** The altered piece's cutting line, running from the waist at the centre front. */
function bodiceOutline(): paper.Path | null {
  if (isPrincess(alterState.bustPatternType)) return null;
  const layer = layerNamed(alterState.alteredLayerName);
  // With no amount yet the piece is as it was, however its marks are dragged.
  const isAsItWas = Math.abs(alterState.spreadAmount) < 1e-4;
  const line = layer && (isAsItWas ? heldOutline(layer, outlineOf) : outlineOf(layer));
  const outline = line?.clone({ insert: false }) as paper.Path | undefined;
  const centre = alterState.bustTemplate?.waistCenter;
  if (outline?.closed && centre) outline.splitAt(outline.getNearestLocation(centre));
  return outline ?? null;
}

/** The bust template's area on the canvas (a princess seam's side front), or null when it isn't shown. */
export function bustTemplateArea(): paper.Path | null {
  const scope = Engine.paperScope;
  const t = alterState.bustTemplate;
  if (!scope || alterState.mode !== "bust_adjustment" || !t) return null;
  const variant = getBustVariant(alterState.bustPatternType);
  if (isPrincess(variant.id)) return princessShape("side");
  const overlay = alterState.helperGroup?.children.find((c) => c.data?.isBlockOverlay);
  if (overlay && overlay.className === "Path") return overlay as paper.Path;
  const pts = [
    t.waistCenter || t.waistSlashStart,
    t.waistSide || t.waistSlashEnd,
    t.armscyeSide || t.armholePoint1,
    t.armholePoint5,
    t.shoulderPoint,
    t.neckPoint,
    t.cfNeck,
  ].filter((p): p is paper.Point => Boolean(p));
  if (pts.length < 3) return null;
  return new scope.Path({ segments: pts, closed: true, insert: false });
}

/**
 * The piece's outline from the neck at centre front, over the shoulder, to `armhole`: the top of
 * the template once both are on the piece. Null until they are.
 */
function pieceTop(cfNeck: paper.Point, armhole: paper.Point, cfDown: paper.Point): paper.Segment[] | null {
  const scope = Engine.paperScope!;
  const outline = bodiceOutline();
  if (!outline || !isOnOutline(outline, cfNeck) || !isOnOutline(outline, armhole)) return null;
  const path = outline.clone({ insert: false }) as paper.Path;
  const nodeAt = (pt: paper.Point) => {
    const loc = path.getNearestLocation(pt);
    // divideAt gives nothing where there's already a node.
    return path.divideAt(loc) ?? [loc.curve.segment1, loc.curve.segment2].sort((a, b) => a.point.getDistance(loc.point) - b.point.getDistance(loc.point))[0];
  };
  const start = nodeAt(cfNeck);
  const end = nodeAt(armhole);
  // The second node can move the first one along.
  const from = start.index;
  const to = end.index;
  if (from === to) return null;
  const n = path.segments.length;
  const walk = (step: 1 | -1): paper.Segment[] | null => {
    const run: paper.Segment[] = [];
    for (let i = from; ; i += step) {
      if (!path.closed && (i < 0 || i >= n)) return null;
      const seg = path.segments[(i + n) % n];
      run.push(step === 1 ? new scope.Segment(seg.point, seg.handleIn, seg.handleOut) : new scope.Segment(seg.point, seg.handleOut, seg.handleIn));
      if ((i + n) % n === to) return run;
    }
  };
  // Round a closed outline there are two ways: the one over the top.
  const height = (run: paper.Segment[]) => {
    const along = new scope.Path({ segments: run, insert: false });
    return along.getPointAt(along.length / 2).dot(cfDown);
  };
  const runs = [walk(1), walk(-1)].filter((run): run is paper.Segment[] => Boolean(run));
  if (runs.length === 0) return null;
  const top = runs.reduce((a, b) => (height(b) < height(a) ? b : a));
  top[0].handleIn = new scope.Point(0, 0);
  top[top.length - 1].handleOut = new scope.Point(0, 0);
  return top;
}

/** A straight line in the helper group, as the bust template's guides draw them. */
function helperLine(
  scope: typeof paper,
  hGroup: paper.Group,
  from: paper.Point,
  to: paper.Point,
  style: { color: string; width: number; dash?: number[]; data?: Record<string, unknown> },
) {
  const line = new scope.Path.Line(from, to);
  line.strokeColor = new scope.Color(style.color);
  line.strokeWidth = style.width;
  if (style.dash) line.dashArray = style.dash;
  line.strokeScaling = false;
  line.data = style.data ?? { isHelper: true };
  hGroup.addChild(line);
  return line;
}

/** Shades what opens and what overlaps when a front with only a waist dart is cut and moved by hand: what it's spread by, and the side taken in. */
function addWaistSwing(group: paper.Group, base: BustTemplate, hinge: paper.Point, amount: number) {
  const turn = turnToMove(base.apex, [hinge], bustFrame(base).uSide.multiply(amount));
  const swing = waistSwing(base, hinge, turn, amount);
  const legs = waistDartLegs(base);
  if (!swing || !legs) return;
  const { waistCenter, apex } = base;
  const { out, drop, seam, widen, pivot, sideCut } = swing;
  // At the waist it goes only as far as the dart changes.
  const withSide = (pt: paper.Point) => pt.rotate(swing.waistTurn ?? turn, hinge);
  const withCentre = (pt: paper.Point) => pt.add(out).add(drop);
  const [cut, middle, bust] = [throughToCentre(base), legs[0].add(legs[1]).multiply(0.5), withCentre(apex)];
  const isRemove = amount < 0;
  const shade = (corners: paper.Point[], overlaps: boolean, labelled = false) => {
    const wedge = addSpreadWedge(group, corners, overlaps, labelled);
    // A spread is white elsewhere, which wouldn't show on the paper.
    if (!overlaps) wedge.fillColor = guideTint(0.15);
  };
  shade([hinge, apex, cut, cut.add(drop), withCentre(cut), bust], isRemove);
  shade([cut.add(drop), withCentre(cut), withCentre(waistCenter), waistCenter.add(drop)], isRemove, true);
  shade([bust, withSide(middle), withCentre(middle)], isRemove);
  // The side's taken in where the rest is spread, and the other way round.
  shade([pivot.rotate(turn, hinge).add(widen), withSide(sideCut), seam.transform(sideCut)], !isRemove);
}

export function drawBustTemplateHelpers(activeTemplate?: BustTemplate) {
  if (!Engine.paperScope || !Engine.paperScope.project || !alterState.bustTemplate) return;
  const scope = Engine.paperScope;
  const zoom = Engine.settings?.zoom || 1;
  const t = activeTemplate || alterState.bustTemplate;

  clearHelpers();
  const hGroup = getHelperGroup();
  renderOriginalGhost();

  const blue = GUIDE_BLUE;

  const addLine = (pA: paper.Point, pB: paper.Point, col: string | paper.Color = blue, dash: number[] = [4, 4]) => {
    const l = new scope.Path.Line(pA, pB);
    l.strokeColor = typeof col === "string" ? new scope.Color(col) : col;
    l.dashArray = dash;
    l.strokeWidth = 1.2;
    l.strokeScaling = false;
    l.data = { isHelper: true };
    hGroup.addChild(l);
    return l;
  };

  const wCenter = t.waistCenter || t.waistSlashStart;
  const wSide = t.waistSide || t.waistSlashEnd;

  // The centre front line (`cfNeck -> waistCenter`) sets the orientation frame, independent of waist slope.
  const { cfNeck, cfDown: cfVec, uSide } = bustFrame(t);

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

  const variant = getBustVariant(alterState.bustPatternType);
  const pieceOutline = bodiceOutline();
  const isAdjusted = alterState.spreadAmount > 0;
  const isRemove = alterState.spreadDirection === "remove";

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
    col = blue,
    dash: number[] = [4, 4],
    showInfo = true,
    tParam = 0.5,
    label: (len: number) => string = formatLength
  ) => {
    const line = addLine(p1, p2, col, dash);
    if (!showInfo) return line;

    const vec = p2.subtract(p1);
    const len = vec.length;
    if (len < 5) return line;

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

    addHaloText(hGroup, labelPt, label(len), 9);

    return line;
  };

  const extras = t.extraPoints || {};
  const hasSideDart = Boolean(extras.sideDartUpper && extras.sideDartLower);

  const defaultSideSeamCtrl = armscyePt.add(wSide).multiply(0.5);
  const sideSeamCtrl = t.sideSeamControl || defaultSideSeamCtrl;

  /** The template's outline, shaded, under its guides. */
  const addOverlay = (overlay: paper.Path) => {
    overlay.fillColor = guideTint(0.38);
    overlay.strokeColor = new scope.Color(blue);
    overlay.strokeWidth = 1.2;
    overlay.dashArray = [4, 4];
    overlay.strokeScaling = false;
    hGroup.addChild(overlay);
  };

  // A princess seam's side front has no neckline or shoulder: its centre edge is the panel seam,
  // from the armhole corner, curving out over the bust, to the waist.
  const princess = isPrincess(variant.id);
  let panelSeam: paper.Path | null = null;
  if (princess) {
    const bulge = t.apex.subtract(uSide.multiply(wSide.subtract(wCenter).length * 0.22));
    panelSeam = new scope.Path({ segments: [wCenter, bulge, t.armholePoint5], insert: false });
    panelSeam.smooth({ type: "catmull-rom", factor: 0.5 });
    // It meets the armhole going up and leaning a little to the side.
    panelSeam.lastSegment.handleIn = cfVec.multiply(0.87).subtract(uSide.multiply(0.5)).multiply(bulge.getDistance(t.armholePoint5) * 0.35);
  }

  if (!isAdjusted && panelSeam) {
    const templateOverlay = panelSeam.clone({ insert: false }) as paper.Path;
    templateOverlay.data = { isHelper: true, isBlockOverlay: true };
    // The armhole leaves the corner going down and a little out, and scoops round into the
    // underarm level.
    const armDrop = t.armholePoint5.getDistance(armscyePt);
    templateOverlay.lastSegment.handleOut = cfVec.multiply(0.87).add(uSide.multiply(0.5)).multiply(armDrop * 0.4);
    templateOverlay.add(new scope.Segment(armscyePt, uSide.multiply(-armDrop * 0.45), new scope.Point(0, 0)));
    templateOverlay.lineTo(wSide);
    templateOverlay.closed = true;
    addOverlay(templateOverlay);
  } else if (!isAdjusted) {
    const shoulderDir = uSide.add(cfVec.multiply(0.38)).normalize();
    // Where the armhole is about level, on its way down from the shoulder to its middle.
    const downArmhole = t.armholePoint5.subtract(t.shoulderPoint);
    const upperArmhole = t.shoulderPoint.add(uSide.multiply(downArmhole.dot(uSide) * 0.87)).add(cfVec.multiply(downArmhole.dot(cfVec) * 0.51));
    const upperSideDist = upperArmhole.subtract(t.shoulderPoint).dot(uSide);
    const armLen = Math.max(
      t.shoulderPoint.getDistance(upperArmhole) * 0.75,
      (upperSideDist + Math.max(20 / zoom, t.shoulderPoint.getDistance(upperArmhole) * 0.12)) / Math.max(0.1, shoulderDir.dot(uSide))
    );
    // The neck point (high point of the shoulder): along the shoulder line, about as far in from
    // its middle as the neckline's landmark is.
    const neckEndLen = Math.max(t.shoulderPoint.subtract(t.neckPoint).dot(shoulderDir) * 1.05, 8 / zoom);
    const hpsPt = t.shoulderPoint.subtract(shoulderDir.multiply(neckEndLen));
    const shoulderArmholePt = t.shoulderPoint.add(shoulderDir.multiply(armLen));

    const templateOverlay = new scope.Path();
    templateOverlay.data = { isHelper: true, isBlockOverlay: true };
    templateOverlay.add(cfNeck);

    // The neckline leaves the centre front square to it and meets the shoulder going up.
    const neckCurve = new scope.Path([cfNeck, t.neckPoint, hpsPt]);
    neckCurve.smooth({ type: "catmull-rom", factor: 0.5 });
    if (neckCurve.firstSegment) {
      neckCurve.firstSegment.handleOut = uSide.multiply(cfNeck.getDistance(t.neckPoint) * 0.35);
    }
    if (neckCurve.lastSegment) {
      neckCurve.lastSegment.handleIn = cfVec.multiply(hpsPt.getDistance(t.neckPoint) * 0.45);
    }
    for (let i = 1; i < neckCurve.segments.length; i++) {
      templateOverlay.segments.push(neckCurve.segments[i].clone());
    }
    neckCurve.remove();

    templateOverlay.lineTo(t.shoulderPoint);
    templateOverlay.lineTo(shoulderArmholePt);

    // The armhole leaves the shoulder square to it, and curves out to meet the side seam level.
    const armholeCurve = new scope.Path([shoulderArmholePt, upperArmhole, t.armholePoint5, armscyePt]);
    armholeCurve.smooth({ type: "catmull-rom", factor: 0.5 });
    let offShoulder = new scope.Point(-shoulderDir.y, shoulderDir.x);
    if (offShoulder.dot(cfVec) < 0) offShoulder = offShoulder.multiply(-1);
    armholeCurve.firstSegment.handleOut = offShoulder.multiply(shoulderArmholePt.getDistance(upperArmhole) * 0.4);
    armholeCurve.lastSegment.handleIn = uSide.multiply(-t.armholePoint5.getDistance(armscyePt) * 0.5);
    for (let i = 1; i < armholeCurve.segments.length; i++) {
      templateOverlay.segments.push(armholeCurve.segments[i].clone());
    }
    // With no shoulder node, nothing puts the template's shoulder on the piece's: once the neck
    // and armhole are on it, the top follows the piece's outline between them.
    const top = hasBustCut(variant, "shoulderPoint") ? null : pieceTop(cfNeck, t.armholePoint5, cfVec);
    if (top) {
      // From the armhole point down, it's still the template's.
      const underarm = armholeCurve.segments[armholeCurve.segments.length - 1].clone();
      top[top.length - 1].handleOut = armholeCurve.segments[armholeCurve.segments.length - 2].handleOut;
      templateOverlay.segments = [...top, underarm];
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

    addOverlay(templateOverlay);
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
        addLine(armscyePt, upperCtrl, guideTint(0.4), [2, 2]);
        addLine(uLeg, upperCtrl, guideTint(0.4), [2, 2]);
      } else {
        upperLine.lineTo(uLeg);
      }
      upperLine.strokeColor = new scope.Color(blue);
      upperLine.strokeWidth = 1.2;
      upperLine.dashArray = [4, 4];
      upperLine.strokeScaling = false;
      upperLine.data = { isHelper: true };
      hGroup.addChild(upperLine);

      const lowerLine = new scope.Path();
      lowerLine.add(lLeg);
      if (alterState.customSideSeamControlLower) {
        lowerLine.quadraticCurveTo(lowerCtrl, wSide);
        addLine(lLeg, lowerCtrl, guideTint(0.4), [2, 2]);
        addLine(wSide, lowerCtrl, guideTint(0.4), [2, 2]);
      } else {
        lowerLine.lineTo(wSide);
      }
      lowerLine.strokeColor = new scope.Color(blue);
      lowerLine.strokeWidth = 1.2;
      lowerLine.dashArray = [4, 4];
      lowerLine.strokeScaling = false;
      lowerLine.data = { isHelper: true };
      hGroup.addChild(lowerLine);
    } else {
      // With no dart the seam curves out over the bust: the piece's own edge shows it, until it's shaped toward the mark.
      const shaped = alterState.customSideSeamControl;
      const curves = variant.id === "dartless" && alterState.spreadAmount > 0;
      if (shaped || curves) {
        addLine(armscyePt, sideSeamCtrl, guideTint(0.4), [2, 2]);
        addLine(wSide, sideSeamCtrl, guideTint(0.4), [2, 2]);
      }
      const sideSeamLine = new scope.Path({ segments: [armscyePt], visible: !!shaped || !curves });
      if (shaped) sideSeamLine.quadraticCurveTo(sideSeamCtrl, wSide);
      else sideSeamLine.lineTo(wSide);
      sideSeamLine.strokeColor = new scope.Color(blue);
      sideSeamLine.strokeWidth = 1.2;
      sideSeamLine.dashArray = [4, 4];
      sideSeamLine.strokeScaling = false;
      sideSeamLine.data = { isHelper: true };
      hGroup.addChild(sideSeamLine);
    }
  }

  // The waist is labelled with its sewn length: less the side seam's allowance and the dart.
  const { waistDartLeft, waistDartRight } = extras;
  const dartWidth = waistDartLeft && waistDartRight ? waistDartLeft.getDistance(waistDartRight) : 0;
  const sideAllowance = alterState.seamAllowancePx;
  const without = [...(sideAllowance > 0 ? ["-SA"] : []), ...(dartWidth > 0.5 ? [i18n("Bust.lessDart")] : [])];
  // Along the waist to each of the dart's legs: it isn't always straight across there.
  const sewn = dartWidth > 0 ? Math.min(
    wCenter.getDistance(waistDartLeft) + waistDartRight.getDistance(wSide),
    wCenter.getDistance(waistDartRight) + waistDartLeft.getDistance(wSide),
  ) : wCenter.getDistance(wSide);
  const waistLabel = () => {
    const length = formatLength(Math.max(0, sewn - sideAllowance));
    return i18n("Bust.waistLength").replace("{length}", length) + (without.length ? ` (${without.join(", ")})` : "");
  };
  addLineWithInfo(wCenter, wSide, blue, [4, 4], true, 0.5, waistLabel);

  if (panelSeam) {
    // The panel seam, as the centre front is on the others.
    panelSeam.strokeColor = new scope.Color(blue);
    panelSeam.strokeWidth = 1.5;
    panelSeam.dashArray = [8, 4];
    panelSeam.strokeScaling = false;
    panelSeam.data = { isHelper: true };
    hGroup.addChild(panelSeam);
  } else {
    helperLine(scope, hGroup, cfNeck, wCenter, { color: blue, width: 1.5, dash: [8, 4] });
  }

  const cfLen = cfVec.length;
  let cfApexPt: paper.Point;
  if (cfLen > 0.001) {
    const uCf = cfVec.normalize();
    const proj = t.apex.subtract(cfNeck).dot(uCf);
    cfApexPt = cfNeck.add(uCf.multiply(proj));
  } else {
    cfApexPt = new scope.Point(wCenter.x, t.apex.y);
  }
  // A princess seam's level line goes from the bust point to the panel seam.
  if (panelSeam) {
    const reach = wSide.subtract(wCenter).length * 2;
    const ray = new scope.Path.Line({ from: t.apex, to: t.apex.subtract(uSide.multiply(reach)), insert: false });
    const hit = panelSeam.getIntersections(ray)[0];
    if (hit) cfApexPt = hit.point.clone();
  }

  addLineWithInfo(t.apex, cfApexPt, blue, [3, 3], true);
  // A princess seam's Line 1 carries on to the side seam: it's cut from there to the bust point.
  if (panelSeam) {
    const along = wSide.subtract(armscyePt);
    const denom = uSide.x * along.y - uSide.y * along.x;
    if (Math.abs(denom) > 1e-6) {
      const diff = armscyePt.subtract(t.apex);
      const k = (diff.x * along.y - diff.y * along.x) / denom;
      const r = (diff.x * uSide.y - diff.y * uSide.x) / denom;
      if (k > 0 && r >= 0 && r <= 1) addLineWithInfo(t.apex, t.apex.add(uSide.multiply(k)), blue, [4, 4], true);
    }
  }

  const sqSize = 6 / zoom;
  const dirToApex = t.apex.subtract(cfApexPt).normalize(sqSize);
  const dirAlongCf = (wCenter.subtract(cfApexPt).dot(cfVec) >= 0 ? cfVec : cfVec.multiply(-1)).normalize(sqSize);
  const sqCorner = cfApexPt.add(dirToApex).add(dirAlongCf);
  const rightAnglePath = new scope.Path([
    cfApexPt.add(dirToApex),
    sqCorner,
    cfApexPt.add(dirAlongCf)
  ]);
  rightAnglePath.strokeColor = new scope.Color(blue);
  rightAnglePath.strokeWidth = 1;
  rightAnglePath.strokeScaling = false;
  rightAnglePath.data = { isHelper: true };
  hGroup.addChild(rightAnglePath);

  if (hasBustCut(variant, "shoulderPoint")) addLineWithInfo(t.apex, t.shoulderPoint, blue, [4, 4], true, isAdjusted ? 0.65 : 0.5);
  if (hasBustCut(variant, "neckPoint")) addLineWithInfo(t.apex, t.neckPoint, blue, [4, 4], true, isAdjusted ? 0.65 : 0.5);

  addLineWithInfo(t.apex, t.armholePoint5, blue, [4, 4], true, isAdjusted ? 0.65 : 0.5);

  const saPx = alterState.seamAllowancePx;

  // Shoulder to bust point measurement line (a princess side front has no shoulder)
  if (pieceOutline && t.neckPoint && t.shoulderPoint) {
    const outline = pieceOutline;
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

    helperLine(scope, hGroup, bestShoulderPt, t.apex, { color: LABEL_INK, width: 1.5, dash: [5, 3], data: { isHelper: true, isShoulderMeasure: true } });

    if (saPx > 0 && totalDist > saPx) {
      const dirDown = t.apex.subtract(bestShoulderPt).normalize();
      const saPt = bestShoulderPt.add(dirDown.multiply(saPx));
      const perpTick = new scope.Point(-dirDown.y, dirDown.x).normalize(6 / zoom);
      helperLine(scope, hGroup, saPt.subtract(perpTick), saPt.add(perpTick), { color: LABEL_INK, width: 1.5 });
    }

    const shDot = new scope.Path.Circle(bestShoulderPt, 3.5 / zoom);
    shDot.strokeColor = new scope.Color(LABEL_INK);
    shDot.strokeWidth = 1.5;
    shDot.strokeScaling = false;
    shDot.data = { isHelper: true };
    hGroup.addChild(shDot);

    const midPt = bestShoulderPt.add(t.apex).multiply(0.5);
    const labelPos = midPt.add(new scope.Point(10 / zoom, 0));
    const labelText = `Shoulder: ${formatLength(measuredDistPx)}${saPx > 0 ? " (-SA)" : ""}`;

    addHaloText(hGroup, labelPos, labelText, 9, LABEL_INK, "left");
  }
  const getHingeInfo = (pt: paper.Point, targetPt: paper.Point) => {
    let edgePt = pt.clone();
    if (pieceOutline) {
      const loc = pieceOutline.getNearestLocation(pt);
      if (loc && loc.point.getDistance(pt) < 80) {
        edgePt = loc.point.clone();
      }
    }
    return { edgePt, hingePt: insetHinge(edgePt, targetPt, saPx) };
  };

  const { edgePt: edgeNeck, hingePt: neckHinge } = getHingeInfo(t.neckPoint, t.apex);
  const { edgePt: edgeShoulder, hingePt: shoulderHinge } = getHingeInfo(t.shoulderPoint, t.apex);
  const { edgePt: edgeArm5, hingePt: arm5Hinge } = getHingeInfo(t.armholePoint5, t.apex);

  if (saPx > 0) {
    if (hasBustCut(variant, "neckPoint")) addHingeMarker(hGroup, neckHinge, edgeNeck, t.apex);
    if (hasBustCut(variant, "shoulderPoint")) addHingeMarker(hGroup, shoulderHinge, edgeShoulder, t.apex);
    addHingeMarker(hGroup, arm5Hinge, edgeArm5, t.apex);
  }

  if (isAdjusted && alterState.baseBustTemplate) {
    const baseT = workedFrom(alterState.baseBustTemplate);

    if (hasBustCut(variant, "neckPoint") && baseT.apex.getDistance(t.apex) > 1) {
      addSpreadWedge(hGroup, [neckHinge, baseT.apex, t.apex], isRemove, false);
    }

    if (hasBustCut(variant, "shoulderPoint") && baseT.apex.getDistance(t.apex) > 1) {
      addSpreadWedge(hGroup, [shoulderHinge, baseT.apex, t.apex], isRemove, false);
    }

    if (baseT.apex.getDistance(t.apex) > 0.5) {
      addSpreadWedge(hGroup, [arm5Hinge, baseT.apex, t.apex], isRemove, false).data = { isHelper: true, isArmscyeWedge: true };
    }

    const amountPx = alterState.spreadUnit === "cm" ? (alterState.spreadAmount / 2.54) * 96 : alterState.spreadAmount * 96;
    const { uSide: waistDir } = bustFrame(baseT);
    const out = waistDir.multiply(isRemove ? -amountPx : amountPx);
    const armHinge = insetHinge(baseT.armholePoint5, baseT.apex, saPx);
    const turned = armholeTurn(baseT, t, armHinge);
    const [upperLeg, lowerLeg] = [t.extraPoints?.sideDartUpper, t.extraPoints?.sideDartLower];
    const baseLegs = [baseT.extraPoints?.sideDartUpper, baseT.extraPoints?.sideDartLower].map((pt) => pt?.subtract(baseT.apex));
    /** A shut dart's width as an angle at the bust point: its two sides overlap by that and no more. */
    const shutBy = upperLeg && lowerLeg && baseLegs[0] && baseLegs[1] && upperLeg.getDistance(lowerLeg) < SHUT ? baseLegs[0].getDirectedAngle(baseLegs[1]) : null;
    const cfShift = wCenter.subtract(baseT.waistCenter || baseT.waistSlashStart);

    for (const def of variant.extras) {
      if (def.key !== "sideDartCentre" && def.key !== "sideSeamCut") continue;
      const basePt = baseT.extraPoints?.[def.key];
      if (!basePt || def.rides !== "side") continue;
      const lowerDartPt = basePt.add(out).add(cfShift);
      const upperDartPt = shutBy === null ? basePt.rotate(turned, armHinge) : lowerDartPt.rotate(shutBy, t.apex);

      if (upperDartPt.getDistance(lowerDartPt) > 0.5) {
        addSpreadWedge(hGroup, [t.apex, upperDartPt, lowerDartPt], isRemove, false).data = { isHelper: true, isDartWedge: true };
      }
    }

    if (variant.rigidSide) addWaistSwing(hGroup, baseT, armHinge, isRemove ? -amountPx : amountPx);
    const cfApex = baseT.apex.add(cfShift);
    if (!variant.rigidSide && (baseT.waistPoint.getDistance(t.waistPoint) > 1 || baseT.apex.getDistance(t.apex) > 1)) {
      const cfWaist = baseT.waistPoint.add(cfShift);
      addSpreadWedge(hGroup, [baseT.apex, t.apex, t.waistPoint, cfWaist], isRemove);
    }

    if (!variant.rigidSide && cfShift.length > 0.5) {
      // Level with the bust point as it was.
      const moved = t.apex.subtract(baseT.apex);
      const cfBust = cfApexPt.subtract(moved.subtract(waistDir.multiply(moved.dot(waistDir))));
      addSpreadWedge(hGroup, [
        cfBust,
        baseT.apex,
        cfApex,
        cfBust.add(cfShift),
      ], isRemove, false);
    }
  }

  const addHandle = (
    pt: paper.Point,
    name: string,
    labelText: string,
    col = blue,
    radius = 6.5,
    offset = new scope.Point(0, -14 / zoom)
  ) => {
    const r = radius / zoom;
    const c = new scope.Path.Circle(pt, r);
    c.strokeColor = new scope.Color(col);
    c.strokeWidth = 2;
    c.strokeScaling = false;
    // Clear, so the lines under it show; nearly invisible, not none, so the inside can be picked up.
    c.fillColor = new scope.Color(1, 1, 1, 0.01);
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
      label.fillColor = new scope.Color(LABEL_INK);
      label.fontSize = 10 / zoom;
      label.fontFamily = "'Atkinson Hyperlegible Next Variable', 'Atkinson Hyperlegible Next', sans-serif";
      label.fontWeight = "bold";
      label.justification = "center";
      label.data = { isHelper: true };
      hGroup.addChild(label);
    }

    return c;
  };

  addHandle(t.apex, "apex", i18n("Bust.marks.apex"), blue, 8.5, new scope.Point(0, -14 / zoom));
  if (!princess) addHandle(cfNeck, "cfNeck", i18n("Bust.marks.cfNeck"), blue, 6.5, new scope.Point(0, -14 / zoom));
  if (hasBustCut(variant, "shoulderPoint")) addHandle(t.shoulderPoint, "shoulderPoint", i18n("Bust.marks.shoulderPoint"), blue, 6.5, new scope.Point(0, -14 / zoom));
  if (hasBustCut(variant, "neckPoint")) addHandle(t.neckPoint, "neckPoint", i18n("Bust.marks.neckPoint"), blue, 6.5, new scope.Point(0, -14 / zoom));
  addHandle(t.armholePoint5, "armholePoint5", variant.id === "dartless" ? i18n("Bust.marks.armscyeCentre") : i18n("Bust.marks.armholePoint5"), blue, 6.5, new scope.Point(0, -14 / zoom));

  // Measurement between dart point and bust point
  if (extras.sideDartPoint && t.apex && t.apex.getDistance(extras.sideDartPoint) > 5) {
    addLineWithInfo(t.apex, extras.sideDartPoint, blue, [3, 3], true, 0.5);
  }
  if (extras.waistDartPoint && t.apex && t.apex.getDistance(extras.waistDartPoint) > 5) {
    addLineWithInfo(t.apex, extras.waistDartPoint, blue, [3, 3], true, 0.5);
  }

  // Draw side dart legs & auto-trued cap if present
  if (extras.sideDartPoint && extras.sideDartUpper && extras.sideDartLower && extras.sideDartUpper.getDistance(extras.sideDartLower) > SHUT) {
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

      helperLine(scope, hGroup, trued.upperLeg, trued.capPoint, { color: LABEL_INK, width: 1.5 });

      helperLine(scope, hGroup, trued.capPoint, trued.lowerLeg, { color: LABEL_INK, width: 1.5 });

      helperLine(scope, hGroup, dPt, trued.capPoint, { color: blue, width: 1, dash: [2, 2] });

      const capMark = new scope.Path.RegularPolygon(trued.capPoint, 4, 4 / zoom);
      capMark.fillColor = new scope.Color(LABEL_INK);
      capMark.strokeColor = new scope.Color("#ffffff");
      capMark.strokeWidth = 1;
      capMark.strokeScaling = false;
      capMark.data = { isHelper: true };
      hGroup.addChild(capMark);
    }

    helperLine(scope, hGroup, dPt, uLeg, { color: blue, width: 1.5 });

    helperLine(scope, hGroup, dPt, lLeg, { color: blue, width: 1.5 });
  }

  // Draw waist dart legs & truing if present
  if (extras.waistDartPoint && extras.waistDartLeft && extras.waistDartRight) {
    const dPt = extras.waistDartPoint;
    let lLeg = extras.waistDartLeft;
    let rLeg = extras.waistDartRight;

    if (alterState.autoTrueDart) {
      const truedW = trueWaistDart(dPt, lLeg, rLeg, wCenter, wSide);
      lLeg = truedW.leftLeg;
      rLeg = truedW.rightLeg;

      helperLine(scope, hGroup, truedW.leftLeg, truedW.capPoint, { color: LABEL_INK, width: 1.5 });

      helperLine(scope, hGroup, truedW.capPoint, truedW.rightLeg, { color: LABEL_INK, width: 1.5 });

      helperLine(scope, hGroup, dPt, truedW.capPoint, { color: blue, width: 1, dash: [2, 2] });

      const capMark = new scope.Path.RegularPolygon(truedW.capPoint, 4, 4 / zoom);
      capMark.fillColor = new scope.Color(LABEL_INK);
      capMark.strokeColor = new scope.Color("#ffffff");
      capMark.strokeWidth = 1;
      capMark.strokeScaling = false;
      capMark.data = { isHelper: true };
      hGroup.addChild(capMark);
    }

    helperLine(scope, hGroup, dPt, lLeg, { color: blue, width: 1.5 });

    helperLine(scope, hGroup, dPt, rLeg, { color: blue, width: 1.5 });
  }

  for (const def of variant.extras) {
    const pt = t.extraPoints?.[def.key];
    if (!pt) continue;
    if (def.key === "sideDartCentre" || def.key === "sideSeamCut") {
      addLineWithInfo(pt, t.apex, blue, [4, 4], false);
    } else if (def.rides !== "side" && def.rides !== "waist" && def.rides !== "centreline" && def.rides !== "centreline_waist") {
      addLineWithInfo(pt, t.apex, blue, [6, 3], false);
    }
    const r = def.key.toLowerCase().includes("point") ? 6 : 5;
    const offset = def.key.startsWith("waistDart")
      ? new scope.Point(0, pt.y >= t.apex.y ? 20 / zoom : -14 / zoom)
      : new scope.Point(0, -14 / zoom);
    addHandle(pt, def.key, i18n(`Bust.marks.${def.key}`), blue, r, offset);
  }

  addHandle(armscyePt, "armscyeSide", i18n("Bust.marks.armscyeSide"), blue, 6.5, new scope.Point(0, -14 / zoom));
  if (isAdjusted) {
    if (hasSideDart && extras.sideDartUpper && extras.sideDartLower) {
      const uLeg = extras.sideDartUpper;
      const lLeg = extras.sideDartLower;
      const upperCtrl = t.sideSeamControlUpper || armscyePt.add(uLeg).multiply(0.5);
      const lowerCtrl = t.sideSeamControlLower || lLeg.add(wSide).multiply(0.5);
      addHandle(upperCtrl, "sideSeamControlUpper", i18n("Bust.marks.sideSeamControl"), blue, 5.5, new scope.Point(0, -14 / zoom));
      addHandle(lowerCtrl, "sideSeamControlLower", i18n("Bust.marks.sideSeamControl"), blue, 5.5, new scope.Point(0, -14 / zoom));
    } else if (!variant.rigidSide) {
      addHandle(sideSeamCtrl, "sideSeamControl", i18n("Bust.marks.sideSeamControl"), blue, 5.5, new scope.Point(0, -14 / zoom));
    }
  }
  addHandle(wSide, "waistSide", i18n("Bust.marks.waistSide"), blue, 6.5, new scope.Point(0, -14 / zoom));
  addHandle(wCenter, "waistCenter", i18n(princess ? "Bust.marks.waistPanel" : "Bust.marks.waistCenter"), blue, 6.5, new scope.Point(0, -14 / zoom));

  // Move, Turn and the two Flips, above the template while it's being put on the piece.
  if (!isAdjusted && !princess) {
    const area = bustTemplateArea();
    if (area) drawTemplateButtons(hGroup, area.bounds);
  }

  const textItems = hGroup.children.filter((c): c is paper.PointText => c instanceof scope.PointText);
  for (const item of textItems) {
    item.bringToFront();
  }
}

/** The box the bust marks' places are measured in: the piece as it was before the adjustment. */
export function bustLandmarkBounds(): paper.Rectangle | null {
  const scope = Engine.paperScope;
  if (!scope) return null;
  const alteredLayer = alterState.alteredLayerName
    ? scope.project?.layers.find((l) => l.name === alterState.alteredLayerName)
    : null;
  const layer = alteredLayer || scope.project?.activeLayer;
  const origLayer = alterState.originalLayerName
    ? scope.project?.layers.find((l) => l.name === alterState.originalLayerName)
    : null;
  const bounds = origLayer?.bounds || layer?.bounds;
  if (!bounds || bounds.width <= 0 || bounds.height <= 0) return null;
  return bounds;
}

/**
 * Where the bust template's marks are, and its settings: logged after each drag, and read by the
 * store screenshots (marketing/shots) to set up the same adjustment again.
 */
function getBustLandmarkLocations() {
  const t = alterState.bustTemplate;
  const bounds = bustLandmarkBounds();
  if (!t || !bounds) return null;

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
    cfNeck: calcRel(t.cfNeck),
    neckPoint: calcRel(t.neckPoint),
    shoulderPoint: calcRel(t.shoulderPoint),
    armholePoint5: calcRel(t.armholePoint5),
    armscyeSide: calcRel(t.armscyeSide || t.armholePoint1),
    waistSide: calcRel(t.waistSide || t.waistSlashEnd),
    waistCenter: calcRel(t.waistCenter || t.waistSlashStart),
    sideSeamControl: t.sideSeamControl ? calcRel(t.sideSeamControl) : null,
    sideSeamControlUpper: t.sideSeamControlUpper ? calcRel(t.sideSeamControlUpper) : null,
    sideSeamControlLower: t.sideSeamControlLower ? calcRel(t.sideSeamControlLower) : null,
    // A variant's own marks (the darts' legs and points).
    ...Object.fromEntries(Object.entries(t.extraPoints ?? {}).map(([key, pt]) => [key, calcRel(pt)])),
    variant: alterState.bustPatternType,
    amount: alterState.spreadAmount,
    unit: alterState.spreadUnit,
    direction: alterState.spreadDirection,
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
