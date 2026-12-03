/**
 * The handles on the bust template's points, with their labels, and the Move, Turn and Flip
 * buttons above it.
 */
import * as Engine from "@/views/edit/engine";
import {  } from "../state";
import type { BustHelperCtx } from "./helpers-context";
import { hasBustCut } from "./variants";
import { clearViewArea } from "../utils";
import { t as i18n } from "@/lib/i18n";
import { bustTemplateArea } from "./helpers-context";

/** The handles on the cut points, and on the bust point and centre front. */
export function drawCutHandles(c: BustHelperCtx) {
  const { scope, zoom, t, blue, cfNeck, variant, isPrincess, addHandle } = c;
  addHandle(t.apex, "apex", i18n("Bust.marks.apex"), blue, 8.5, new scope.Point(0, -14 / zoom));
  if (!isPrincess) addHandle(cfNeck, "cfNeck", i18n("Bust.marks.cfNeck"), blue, 6.5, new scope.Point(0, -14 / zoom));
  if (hasBustCut(variant, "shoulderPoint")) addHandle(t.shoulderPoint, "shoulderPoint", i18n("Bust.marks.shoulderPoint"), blue, 6.5, new scope.Point(0, -14 / zoom));
  if (hasBustCut(variant, "neckPoint")) addHandle(t.neckPoint, "neckPoint", i18n("Bust.marks.neckPoint"), blue, 6.5, new scope.Point(0, -14 / zoom));
  if (hasBustCut(variant, "armholePoint4")) addHandle(t.armholePoint4, "armholePoint4", i18n("Bust.marks.armholePoint4"), blue, 6.5, new scope.Point(0, -14 / zoom));
  addHandle(t.armholePoint5, "armholePoint5", variant.id === "dartless" ? i18n("Bust.marks.armscyeCentre") : i18n("Bust.marks.armholePoint5"), blue, 6.5, new scope.Point(0, -14 / zoom));
}

/** The handles on the rest: dart and extra points, the armhole and side seam, and the waist. */
export function drawOuterHandles(c: BustHelperCtx) {
  const { scope, zoom, t, blue, wCenter, wSide, armscyePt, isAdjusted, variant, extras, hasSideDart, sideSeamCtrl, isPrincess, addLineWithInfo, addHandle } = c;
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
  addHandle(wCenter, "waistCenter", i18n(isPrincess ? "Bust.marks.waistPanel" : "Bust.marks.waistCenter"), blue, 6.5, new scope.Point(0, -14 / zoom));
}

/** Move, Turn and Flip, above the template while it's being put on the piece. */
export function drawMoveTurnFlip(c: BustHelperCtx) {
  const { scope, zoom, hGroup, isAdjusted, isPrincess } = c;
  if (!isAdjusted && !isPrincess) {
    const area = bustTemplateArea();
    if (area) {
      const box = area.bounds;
      const { r, y: above, spacing } = Engine.topButtonRow(box, zoom);
      // Above the template, or just under the toolbar when its top is under it or off screen.
      const clear = clearViewArea() ?? box;
      const step = spacing * 2;
      const y = Math.max(above, clear.top + r + 4 / zoom);
      const x = Math.min(Math.max(box.center.x, clear.left + step + r), clear.right - step - r);
      Engine.drawMoveButton(hGroup, new scope.Point(x - step, y), zoom, { isHelper: true, isBustMove: true });
      Engine.drawTurnButton(hGroup, new scope.Point(x, y), zoom, { isHelper: true, isBustTurn: true });
      Engine.drawFlipButton(hGroup, new scope.Point(x + step, y), zoom, { isHelper: true, isBustFlip: true });
    }
  }
}
