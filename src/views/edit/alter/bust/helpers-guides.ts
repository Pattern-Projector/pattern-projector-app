/**
 * The guide lines of the bust template: the waist, the centre front or panel seam, the bust
 * point's level lines, the cuts to the neck, shoulder and armhole, and the shoulder-to-bust
 * measurement.
 */
import {  } from "../state";
import { helperLine, type BustHelperCtx } from "./helpers-context";
import { hasBustCut } from "./variants";
import { addHaloText, LABEL_INK } from "../draw";

/** Draws the lines; returns the bust point's level on the centre front, and where the armhole cut starts. */
export function drawBustGuides(c: BustHelperCtx, panelSeam: paper.Path | null) {
  const { scope, zoom, t, hGroup, blue, wCenter, wSide, cfNeck, cfVec, uSide, armscyePt, isAdjusted, variant, addLineWithInfo } = c;
  addLineWithInfo(wCenter, wSide, blue, [4, 4], true);

  if (panelSeam) {
    // The panel seam, as the centre front is on the others.
    panelSeam.strokeColor = new scope.Color(blue);
    panelSeam.strokeWidth = 1.5;
    panelSeam.dashArray = [8, 4];
    panelSeam.strokeScaling = false;
    panelSeam.data = { isHelper: true };
    hGroup.addChild(panelSeam);
  } else {
    helperLine(c, cfNeck, wCenter, { color: blue, width: 1.5, dash: [8, 4] });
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

  const slice4Start = t.apex.add(t.shoulderPoint).multiply(0.5);
  if (hasBustCut(variant, "armholePoint4")) addLineWithInfo(slice4Start, t.armholePoint4, blue, [4, 4], true, isAdjusted ? 0.65 : 0.5);

  addLineWithInfo(t.apex, t.armholePoint5, blue, [4, 4], true, isAdjusted ? 0.65 : 0.5);

  return { cfApexPt, slice4Start };
}

/** The measurement from the shoulder to the bust point (a princess side front has no shoulder). */
export function drawShoulderMeasure(c: BustHelperCtx) {
  const { scope, zoom, t, hGroup, upperPaths, isPrincess, saPx, formatLength } = c;
  if (!isPrincess && upperPaths.length > 0 && t.neckPoint && t.shoulderPoint) {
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

    helperLine(c, bestShoulderPt, t.apex, { color: LABEL_INK, width: 1.5, dash: [5, 3], data: { isHelper: true, isShoulderMeasure: true } });

    if (saPx > 0 && totalDist > saPx) {
      const dirDown = t.apex.subtract(bestShoulderPt).normalize();
      const saPt = bestShoulderPt.add(dirDown.multiply(saPx));
      const perpTick = new scope.Point(-dirDown.y, dirDown.x).normalize(6 / zoom);
      helperLine(c, saPt.subtract(perpTick), saPt.add(perpTick), { color: LABEL_INK, width: 1.5 });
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
}
