/**
 * The bust template's shaded outline, and the side seam once the pattern is adjusted.
 */
import * as Engine from "@/views/edit/engine";
import { alterState } from "../state";
import type { BustHelperCtx } from "./helpers-context";
import { hasBustCut } from "./variants";
import { guideTint } from "../draw";
import { getUpperMainOutline } from "../utils";
import { isOnOutline } from "./cut";

/**
 * The piece's outline from the neck at centre front, over the shoulder, to `armhole`: the top of
 * the template once both are on the piece. Null until they are.
 */
function pieceTop(cfNeck: paper.Point, armhole: paper.Point, cfDown: paper.Point): paper.Segment[] | null {
  const scope = Engine.paperScope!;
  const outline = getUpperMainOutline();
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

/** A princess seam's side front has no neckline or shoulder: its centre edge is the panel seam,
 * from the armhole corner, curving out over the bust, to the waist. */
export function buildPanelSeam(c: BustHelperCtx): paper.Path | null {
  const { scope, t, wCenter, wSide, cfVec, uSide, isPrincess } = c;
  if (!isPrincess) return null;
  let panelSeam: paper.Path | null = null;
    const bulge = t.apex.subtract(uSide.multiply(wSide.subtract(wCenter).length * 0.22));
    panelSeam = new scope.Path({ segments: [wCenter, bulge, t.armholePoint5], insert: false });
    panelSeam.smooth({ type: "catmull-rom", factor: 0.5 });
    // It meets the armhole going up and leaning a little to the side.
    panelSeam.lastSegment.handleIn = cfVec.multiply(0.87).subtract(uSide.multiply(0.5)).multiply(bulge.getDistance(t.armholePoint5) * 0.35);
  return panelSeam;
}

/** The template's outline, shaded, as it is before the pattern is adjusted. */
export function drawTemplateOverlay(c: BustHelperCtx, panelSeam: paper.Path | null) {
  const { scope, zoom, t, wCenter, wSide, cfNeck, cfVec, uSide, armscyePt, isAdjusted, variant, extras, addOverlay } = c;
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
    const arm4SideDist = t.armholePoint4.subtract(t.shoulderPoint).dot(uSide);
    const armLen = Math.max(
      t.shoulderPoint.getDistance(t.armholePoint4) * 0.75,
      (arm4SideDist + Math.max(20 / zoom, t.shoulderPoint.getDistance(t.armholePoint4) * 0.12)) / Math.max(0.1, shoulderDir.dot(uSide))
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
    const armholeCurve = new scope.Path([shoulderArmholePt, t.armholePoint4, t.armholePoint5, armscyePt]);
    armholeCurve.smooth({ type: "catmull-rom", factor: 0.5 });
    let offShoulder = new scope.Point(-shoulderDir.y, shoulderDir.x);
    if (offShoulder.dot(cfVec) < 0) offShoulder = offShoulder.multiply(-1);
    armholeCurve.firstSegment.handleOut = offShoulder.multiply(shoulderArmholePt.getDistance(t.armholePoint4) * 0.4);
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
}

/** The side seam of the adjusted pattern, with its control handles' guides. */
export function drawAdjustedSideSeam(c: BustHelperCtx) {
  const { scope, t, hGroup, blue, wSide, armscyePt, isAdjusted, extras, hasSideDart, sideSeamCtrl, addLine } = c;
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
      const sideSeamLine = new scope.Path();
      sideSeamLine.add(armscyePt);
      if (alterState.customSideSeamControl) {
        sideSeamLine.quadraticCurveTo(sideSeamCtrl, wSide);
        addLine(armscyePt, sideSeamCtrl, guideTint(0.4), [2, 2]);
        addLine(wSide, sideSeamCtrl, guideTint(0.4), [2, 2]);
      } else {
        sideSeamLine.lineTo(wSide);
      }
      sideSeamLine.strokeColor = new scope.Color(blue);
      sideSeamLine.strokeWidth = 1.2;
      sideSeamLine.dashArray = [4, 4];
      sideSeamLine.strokeScaling = false;
      sideSeamLine.data = { isHelper: true };
      hGroup.addChild(sideSeamLine);
    }
  }
}
