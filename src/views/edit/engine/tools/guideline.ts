import paper from "paper";
import { paperScope, settings, EDIT_ANNOTATION_COLOR } from "../state";
import { pushHistory } from "../history";

export interface GuidelineHooks {
  saveSettings?: () => void;
}

let guidelineHooks: GuidelineHooks = {};

export function setGuidelineHooks(hooks: GuidelineHooks) {
  guidelineHooks = { ...guidelineHooks, ...hooks };
}

export let guidelinesGroup: paper.Group | null = null;
export let liveGuidelineGroup: paper.Group | null = null;

export function clearGuidelinesOverlay() {
  if (guidelinesGroup) {
    guidelinesGroup.remove();
    guidelinesGroup = null;
  }
  clearLiveGuidelinePreview();
}

export function clearLiveGuidelinePreview() {
  if (liveGuidelineGroup) {
    liveGuidelineGroup.remove();
    liveGuidelineGroup = null;
  }
}

export function renderLiveGuidelinePreview(startPt: paper.Point, endPt: paper.Point) {
  clearLiveGuidelinePreview();
  if (!paperScope || !paperScope.project) return;
  liveGuidelineGroup = new paperScope.Group();
  liveGuidelineGroup.data = { isHelper: true };

  const zoom = paperScope.view.zoom || settings.zoom || 1;
  const line = new paperScope.Path.Line(startPt, endPt);
  line.strokeColor = new paperScope.Color('#2563eb');
  line.strokeWidth = 2 / zoom;
  line.dashArray = [5 / zoom, 4 / zoom];
  line.strokeScaling = false;
  line.data = { isHelper: true };
  liveGuidelineGroup.addChild(line);

  // End handles on live preview
  const h0 = new paperScope.Path.Circle(startPt, 5 / zoom);
  h0.fillColor = new paperScope.Color('#ffffff');
  h0.strokeColor = new paperScope.Color('#2563eb');
  h0.strokeWidth = 2 / zoom;
  h0.strokeScaling = false;
  h0.data = { isHelper: true };
  liveGuidelineGroup.addChild(h0);

  const h1 = new paperScope.Path.Circle(endPt, 5 / zoom);
  h1.fillColor = new paperScope.Color('#ffffff');
  h1.strokeColor = new paperScope.Color('#2563eb');
  h1.strokeWidth = 2 / zoom;
  h1.strokeScaling = false;
  h1.data = { isHelper: true };
  liveGuidelineGroup.addChild(h1);

  const unit = settings.fabricDimensions.unit || "in";
  const ppi = unit === "in" ? 96 : 96 / 2.54;
  const dist = (startPt.getDistance(endPt) / ppi).toFixed(2);
  const dir = endPt.subtract(startPt);
  let a = (Math.atan2(-dir.y, dir.x) * 180) / Math.PI;
  if (a < 0) a += 360;
  if (a === 360) a = 0;
  const angle = Math.round(a);

  const mid = startPt.add(endPt).divide(2);
  const text = new paperScope.PointText({
    point: mid.add(new paperScope.Point(0, -12 / zoom)),
    content: `${dist}${unit} ${angle}°`,
    fillColor: new paperScope.Color('#2563eb'),
    fontSize: 12 / zoom,
    fontFamily: 'sans-serif',
    justification: 'center'
  });
  text.data = { isHelper: true };
  liveGuidelineGroup.addChild(text);

  const topLayer = paperScope.project.layers[paperScope.project.layers.length - 1];
  if (topLayer) topLayer.addChild(liveGuidelineGroup);
  liveGuidelineGroup.bringToFront();
}

export function updateGuidelinesOverlay() {
  if (!paperScope || !paperScope.project) return;
  if (guidelinesGroup) {
    guidelinesGroup.remove();
    guidelinesGroup = null;
  }
  if (settings.activeTool !== "guideline" && settings.activeTool !== "measure" && settings.guidelines.length === 0) return;

  guidelinesGroup = new paperScope.Group();
  guidelinesGroup.data = { isHelper: true };
  const zoom = paperScope.view.zoom || settings.zoom || 1;

  settings.guidelines.forEach((gl, idx) => {
    const isSelected = idx === settings.selectedGuidelineIndex && (settings.activeTool === "guideline" || settings.activeTool === "measure");
    const p0 = new paperScope!.Point(gl.points[0].x, gl.points[0].y);
    const p1 = new paperScope!.Point(gl.points[1].x, gl.points[1].y);
    if (p0.getDistance(p1) === 0) return;

    const strokeCol = isSelected ? '#2563eb' : EDIT_ANNOTATION_COLOR;
    const ppi = gl.unit === "in" ? 96 : 96 / 2.54;
    const dist = (p0.getDistance(p1) / ppi).toFixed(2);
    gl.distance = dist;

    const dx = p1.x - p0.x;
    const dy = p1.y - p0.y;
    let a = (Math.atan2(-dy, dx) * 180) / Math.PI;
    if (a < 0) a += 360;
    if (a === 360) a = 0;
    const angle = Math.round(a);

    // Hit-target line
    const hitLine = new paperScope!.Path.Line(p0, p1);
    hitLine.strokeColor = new paperScope!.Color(0, 0, 0, 0.001);
    hitLine.strokeWidth = 28 / zoom;
    hitLine.data = { isGuidelineLine: true, lineIndex: idx, isHelper: true };
    guidelinesGroup!.addChild(hitLine);

    // Visible guideline
    const mainLine = new paperScope!.Path.Line(p0, p1);
    mainLine.strokeColor = new paperScope!.Color(strokeCol);
    mainLine.strokeWidth = 2 / zoom;
    mainLine.dashArray = [6 / zoom, 4 / zoom];
    mainLine.strokeScaling = false;
    mainLine.data = { isHelper: true };
    guidelinesGroup!.addChild(mainLine);

    // End handles
    const h0Hit = new paperScope!.Path.Circle(p0, 16 / zoom);
    h0Hit.fillColor = new paperScope!.Color(0, 0, 0, 0.001);
    h0Hit.data = { isGuidelineHandle: true, lineIndex: idx, handleIndex: 0, isHelper: true };
    guidelinesGroup!.addChild(h0Hit);

    const h0 = new paperScope!.Path.Circle(p0, 5 / zoom);
    h0.fillColor = new paperScope!.Color('#ffffff');
    h0.strokeColor = new paperScope!.Color(strokeCol);
    h0.strokeWidth = 2 / zoom;
    h0.strokeScaling = false;
    h0.data = { isHelper: true };
    guidelinesGroup!.addChild(h0);

    const h1Hit = new paperScope!.Path.Circle(p1, 16 / zoom);
    h1Hit.fillColor = new paperScope!.Color(0, 0, 0, 0.001);
    h1Hit.data = { isGuidelineHandle: true, lineIndex: idx, handleIndex: 1, isHelper: true };
    guidelinesGroup!.addChild(h1Hit);

    const h1 = new paperScope!.Path.Circle(p1, 5 / zoom);
    h1.fillColor = new paperScope!.Color('#ffffff');
    h1.strokeColor = new paperScope!.Color(strokeCol);
    h1.strokeWidth = 2 / zoom;
    h1.strokeScaling = false;
    h1.data = { isHelper: true };
    guidelinesGroup!.addChild(h1);

    const dir = p1.subtract(p0).normalize();
    const arrowLen = 14 / zoom;
    const arrowAngle = 25;
    const arrowPt = gl.arrowEndIndex === 1 ? p1 : p0;
    const arrowDir = gl.arrowEndIndex === 1 ? dir : dir.multiply(-1);

    const left = arrowDir.rotate(180 - arrowAngle).multiply(arrowLen);
    const right = arrowDir.rotate(180 + arrowAngle).multiply(arrowLen);
    const head = new paperScope!.Path([arrowPt.add(left), arrowPt, arrowPt.add(right)]);
    head.strokeColor = new paperScope!.Color(strokeCol);
    head.strokeWidth = 2 / zoom;
    head.strokeScaling = false;
    head.data = { isHelper: true };
    guidelinesGroup!.addChild(head);

    // Label with unit & angle
    const mid = p0.add(p1).divide(2);
    const label = new paperScope!.PointText({
      point: mid.add(new paperScope!.Point(0, -10 / zoom)),
      content: `${dist}${gl.unit} ${angle}°`,
      fillColor: new paperScope!.Color(strokeCol),
      fontSize: 12 / zoom,
      fontFamily: 'sans-serif',
      justification: 'center'
    });
    label.data = { isHelper: true };
    guidelinesGroup!.addChild(label);
  });

  const topLayer = paperScope.project.layers[paperScope.project.layers.length - 1];
  if (topLayer) topLayer.addChild(guidelinesGroup);
  guidelinesGroup.bringToFront();
}

export function addGuideline(startPt: paper.Point, endPt: paper.Point, unit: "in" | "cm" = "in") {
  pushHistory();
  const ppi = unit === "in" ? 96 : 96 / 2.54;
  const dist = (startPt.getDistance(endPt) / ppi).toFixed(2);
  settings.guidelines.push({
    points: [
      { x: startPt.x, y: startPt.y },
      { x: endPt.x, y: endPt.y }
    ],
    distance: dist,
    unit,
    arrowEndIndex: 1
  });
  settings.selectedGuidelineIndex = settings.guidelines.length - 1;
  guidelineHooks.saveSettings?.();
  updateGuidelinesOverlay();
}

export function deleteSelectedGuideline() {
  if (settings.selectedGuidelineIndex >= 0 && settings.selectedGuidelineIndex < settings.guidelines.length) {
    pushHistory();
    settings.guidelines.splice(settings.selectedGuidelineIndex, 1);
    settings.selectedGuidelineIndex = -1;
    guidelineHooks.saveSettings?.();
    updateGuidelinesOverlay();
  }
}

export function updateSelectedGuidelineDistance(val: number | string) {
  const idx = settings.selectedGuidelineIndex;
  if (idx < 0 || idx >= settings.guidelines.length || !paperScope) return;
  const num = typeof val === "string" ? parseFloat(val) : val;
  if (isNaN(num) || num <= 0) return;
  const gl = settings.guidelines[idx];
  const p0 = new paperScope.Point(gl.points[0].x, gl.points[0].y);
  const p1 = new paperScope.Point(gl.points[1].x, gl.points[1].y);
  const dir = p1.subtract(p0).normalize();
  const ppi = gl.unit === "in" ? 96 : 96 / 2.54;
  const newP1 = p0.add(dir.multiply(num * ppi));
  gl.points[1] = { x: newP1.x, y: newP1.y };
  gl.distance = num.toString();
  guidelineHooks.saveSettings?.();
  updateGuidelinesOverlay();
}

export function updateSelectedGuidelineAngle(angleDeg: number) {
  const idx = settings.selectedGuidelineIndex;
  if (idx < 0 || idx >= settings.guidelines.length || !paperScope) return;
  const gl = settings.guidelines[idx];
  const p0 = new paperScope.Point(gl.points[0].x, gl.points[0].y);
  const p1 = new paperScope.Point(gl.points[1].x, gl.points[1].y);
  const len = p0.getDistance(p1);
  const rad = (-angleDeg * Math.PI) / 180;
  const newP1 = p0.add(new paperScope.Point(Math.cos(rad) * len, Math.sin(rad) * len));
  gl.points[1] = { x: newP1.x, y: newP1.y };
  guidelineHooks.saveSettings?.();
  updateGuidelinesOverlay();
}

export function flipSelectedGuidelineArrow() {
  const idx = settings.selectedGuidelineIndex;
  if (idx < 0 || idx >= settings.guidelines.length) return;
  settings.guidelines[idx].arrowEndIndex = settings.guidelines[idx].arrowEndIndex === 1 ? 0 : 1;
  guidelineHooks.saveSettings?.();
}
