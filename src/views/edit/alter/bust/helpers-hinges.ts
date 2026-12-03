/**
 * Where the cuts start on the piece's edge (hinges), and the wedges that show how much each
 * moved once the pattern is adjusted.
 */
import { alterState } from "../state";
import type { BustHelperCtx } from "./helpers-context";
import { hasBustCut, bustFrame } from "./variants";
import { addHingeMarker, addSpreadWedge, insetHinge } from "../draw";
import type {  } from "../types";

/** The hinge of each cut, with the point on the edge it's measured from; marks them when there's a seam allowance. */
export function drawHinges(c: BustHelperCtx, slice4Start: paper.Point) {
  const { t, hGroup, upperPaths, variant, saPx } = c;
  const getHingeInfo = (pt: paper.Point, targetPt: paper.Point) => {
    let edgePt = pt.clone();
    if (upperPaths.length > 0) {
      const outline = upperPaths[0];
      const loc = outline.getNearestLocation(pt);
      if (loc && loc.point.getDistance(pt) < 80) {
        edgePt = loc.point.clone();
      }
    }
    return { edgePt, hingePt: insetHinge(edgePt, targetPt, saPx) };
  };

  const { edgePt: edgeNeck, hingePt: neckHinge } = getHingeInfo(t.neckPoint, t.apex);
  const { edgePt: edgeShoulder, hingePt: shoulderHinge } = getHingeInfo(t.shoulderPoint, t.apex);
  const { edgePt: edgeArm4, hingePt: arm4Hinge } = getHingeInfo(t.armholePoint4, slice4Start);
  const { edgePt: edgeArm5, hingePt: arm5Hinge } = getHingeInfo(t.armholePoint5, t.apex);

  if (saPx > 0) {
    if (hasBustCut(variant, "neckPoint")) addHingeMarker(hGroup, neckHinge, edgeNeck, t.apex);
    if (hasBustCut(variant, "shoulderPoint")) addHingeMarker(hGroup, shoulderHinge, edgeShoulder, t.apex);
    if (hasBustCut(variant, "armholePoint4")) addHingeMarker(hGroup, arm4Hinge, edgeArm4, slice4Start);
    addHingeMarker(hGroup, arm5Hinge, edgeArm5, t.apex);
  }

  return { neckHinge, shoulderHinge, arm4Hinge, arm5Hinge };
}

/** The wedges between the bust template before and after the adjustment. */
export function drawSpreadWedges(
  c: BustHelperCtx,
  hinges: ReturnType<typeof drawHinges>,
  cfApexPt: paper.Point,
  slice4Start: paper.Point,
) {
  const { t, hGroup, wCenter, isAdjusted, isRemove, variant } = c;
  const { neckHinge, shoulderHinge, arm4Hinge, arm5Hinge } = hinges;
  if (isAdjusted && alterState.baseBustTemplate) {
    const baseT = alterState.baseBustTemplate;

    if (hasBustCut(variant, "neckPoint") && baseT.apex.getDistance(t.apex) > 1) {
      addSpreadWedge(hGroup, [neckHinge, baseT.apex, t.apex], isRemove, false);
    }

    if (hasBustCut(variant, "shoulderPoint") && baseT.apex.getDistance(t.apex) > 1) {
      addSpreadWedge(hGroup, [shoulderHinge, baseT.apex, t.apex], isRemove, false);
    }

    const baseSlice4Start = baseT.apex.add(baseT.shoulderPoint).multiply(0.5);
    if (hasBustCut(variant, "armholePoint4") && baseSlice4Start.getDistance(slice4Start) > 0.5) {
      addSpreadWedge(hGroup, [arm4Hinge, baseSlice4Start, slice4Start], isRemove, false);
    }

    if (baseT.apex.getDistance(t.apex) > 0.5) {
      addSpreadWedge(hGroup, [arm5Hinge, baseT.apex, t.apex], isRemove, false).data = { isHelper: true, isArmscyeWedge: true };
    }

    const amountPx = alterState.spreadUnit === "cm" ? (alterState.spreadAmount / 2.54) * 96 : alterState.spreadAmount * 96;
    const sideWaistPtHelper = alterState.sideWaistPoint || baseT.waistSide || baseT.waistSlashEnd;
    const { uSide: waistDirHelper } = bustFrame(baseT);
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
        addSpreadWedge(hGroup, [t.apex, upperDartPt, lowerDartPt], isRemove, false).data = { isHelper: true, isDartWedge: true };
      }
    }

    const cfShift = wCenter.subtract(baseT.waistCenter || baseT.waistSlashStart);
    const cfApex = baseT.apex.add(cfShift);
    if (!variant.rigidSide && (baseT.waistPoint.getDistance(t.waistPoint) > 1 || baseT.apex.getDistance(t.apex) > 1)) {
      const cfWaist = baseT.waistPoint.add(cfShift);
      addSpreadWedge(hGroup, [baseT.apex, t.apex, t.waistPoint, cfWaist], isRemove);
    }

    if (cfShift.length > 0.5) {
      addSpreadWedge(hGroup, [
        cfApexPt,
        baseT.apex,
        cfApex,
        cfApexPt.add(cfShift),
      ], isRemove, false);
    }
  }
}
