/**
 * The darts on the bust template: the lines from the bust point to each dart's point, the legs,
 * and (when auto-truing is on) the cap that closes them.
 */
import { alterState } from "../state";
import { helperLine, type BustHelperCtx } from "./helpers-context";
import { trueDart, trueWaistDart } from "./variants";
import { LABEL_INK } from "../draw";

export function drawBustDarts(c: BustHelperCtx) {
  const { scope, zoom, t, hGroup, blue, wCenter, wSide, armscyePt, extras, addLineWithInfo } = c;
  // Measurement between dart point and bust point
  if (extras.sideDartPoint && t.apex && t.apex.getDistance(extras.sideDartPoint) > 5) {
    addLineWithInfo(t.apex, extras.sideDartPoint, blue, [3, 3], true, 0.5);
  }
  if (extras.waistDartPoint && t.apex && t.apex.getDistance(extras.waistDartPoint) > 5) {
    addLineWithInfo(t.apex, extras.waistDartPoint, blue, [3, 3], true, 0.5);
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

      helperLine(c, trued.upperLeg, trued.capPoint, { color: LABEL_INK, width: 1.5 });

      helperLine(c, trued.capPoint, trued.lowerLeg, { color: LABEL_INK, width: 1.5 });

      helperLine(c, dPt, trued.capPoint, { color: blue, width: 1, dash: [2, 2] });

      const capMark = new scope.Path.RegularPolygon(trued.capPoint, 4, 4 / zoom);
      capMark.fillColor = new scope.Color(LABEL_INK);
      capMark.strokeColor = new scope.Color("#ffffff");
      capMark.strokeWidth = 1;
      capMark.strokeScaling = false;
      capMark.data = { isHelper: true };
      hGroup.addChild(capMark);
    }

    helperLine(c, dPt, uLeg, { color: blue, width: 1.5 });

    helperLine(c, dPt, lLeg, { color: blue, width: 1.5 });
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

      helperLine(c, truedW.leftLeg, truedW.capPoint, { color: LABEL_INK, width: 1.5 });

      helperLine(c, truedW.capPoint, truedW.rightLeg, { color: LABEL_INK, width: 1.5 });

      helperLine(c, dPt, truedW.capPoint, { color: blue, width: 1, dash: [2, 2] });

      const capMark = new scope.Path.RegularPolygon(truedW.capPoint, 4, 4 / zoom);
      capMark.fillColor = new scope.Color(LABEL_INK);
      capMark.strokeColor = new scope.Color("#ffffff");
      capMark.strokeWidth = 1;
      capMark.strokeScaling = false;
      capMark.data = { isHelper: true };
      hGroup.addChild(capMark);
    }

    helperLine(c, dPt, lLeg, { color: blue, width: 1.5 });

    helperLine(c, dPt, rLeg, { color: blue, width: 1.5 });
  }
}
