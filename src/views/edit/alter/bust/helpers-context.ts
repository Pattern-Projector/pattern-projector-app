/**
 * What the bust template's guides share while they're drawn: the template with its derived
 * points, the group they're drawn in, and the builders for lines, labelled lines, the shaded
 * outline and the handles.
 */
import * as Engine from "@/views/edit/engine";
import type { BustTemplate } from "../types";
import { alterState, clearHelpers, getHelperGroup } from "../state";
import { renderOriginalGhost } from "../utils";
import { bustFrame, getBustVariant } from "./variants";
import { computeWaistPointFromCf } from "./init";
import { addHaloText, GUIDE_BLUE, guideTint, LABEL_INK } from "../draw";

/** A dashed or solid line in the helper group, as the bust template's guides use. */
export function helperLine(
  c: { scope: typeof paper; hGroup: paper.Group },
  from: paper.Point,
  to: paper.Point,
  style: { color: string; width: number; dash?: number[]; data?: Record<string, unknown> },
) {
  const line = new c.scope.Path.Line(from, to);
  line.strokeColor = new c.scope.Color(style.color);
  line.strokeWidth = style.width;
  if (style.dash) line.dashArray = style.dash;
  line.strokeScaling = false;
  line.data = style.data ?? { isHelper: true };
  c.hGroup.addChild(line);
  return line;
}

/** The bust template's area on the canvas (null when not a non-princess bust alteration). */
export function bustTemplateArea(): paper.Path | null {
  const scope = Engine.paperScope;
  const t = alterState.bustTemplate;
  if (!scope || alterState.mode !== "bust_adjustment" || !t) return null;
  const variant = getBustVariant(alterState.bustPatternType);
  if (variant.id === "princess" || variant.id === "princess_shoulder") return null;
  const overlay = alterState.helperGroup?.children.find((c) => c.data?.isBlockOverlay);
  if (overlay && overlay.className === "Path") return overlay as paper.Path;
  const pts = [
    t.waistCenter || t.waistSlashStart,
    t.waistSide || t.waistSlashEnd,
    t.armscyeSide || t.armholePoint1,
    t.armholePoint4,
    t.shoulderPoint,
    t.neckPoint,
    t.cfNeck,
  ].filter((p): p is paper.Point => Boolean(p));
  if (pts.length < 3) return null;
  return new scope.Path({ segments: pts, closed: true, insert: false });
}

export function createBustHelperContext(activeTemplate?: BustTemplate) {
  if (!Engine.paperScope || !Engine.paperScope.project || !alterState.bustTemplate) return null;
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
    col = blue,
    dash: number[] = [4, 4],
    showInfo = true,
    tParam = 0.5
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

    addHaloText(hGroup, labelPt, formatLength(len), 9);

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

  const isPrincess = variant.id === "princess" || variant.id === "princess_shoulder";

  const saPx = alterState.bustSeamAllowancePx;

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

  return {
    scope, zoom, t, hGroup, blue, wCenter, wSide, cfNeck, cfVec, uSide, armscyePt, upperPaths, isAdjusted, isRemove, variant, extras, hasSideDart, sideSeamCtrl, isPrincess, saPx, addLine, addLineWithInfo, addOverlay, addHandle, formatLength,
  };
}

export type BustHelperCtx = NonNullable<ReturnType<typeof createBustHelperContext>>;
