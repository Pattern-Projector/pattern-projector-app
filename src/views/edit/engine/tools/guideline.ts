import { paperScope, settings, EDIT_ANNOTATION_COLOR } from "../state";
import { pushHistory } from "../history";

interface GuidelineHooks {
  saveSettings?: () => void;
}

let guidelineHooks: GuidelineHooks = {};

export function setGuidelineHooks(hooks: GuidelineHooks) {
  guidelineHooks = { ...guidelineHooks, ...hooks };
}

export let guidelinesGroup: paper.Group | null = null;
let liveGuidelineGroup: paper.Group | null = null;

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
  line.strokeWidth = 1.5;
  line.dashArray = [5, 4];
  line.strokeScaling = false;
  line.data = { isHelper: true };
  liveGuidelineGroup.addChild(line);

  // End handles on live preview
  const h0 = new paperScope.Path.Circle(startPt, 5 / zoom);
  h0.fillColor = new paperScope.Color('#ffffff');
  h0.strokeColor = new paperScope.Color('#2563eb');
  h0.strokeWidth = 1.5;
  h0.strokeScaling = false;
  h0.data = { isHelper: true };
  liveGuidelineGroup.addChild(h0);

  const h1 = new paperScope.Path.Circle(endPt, 5 / zoom);
  h1.fillColor = new paperScope.Color('#ffffff');
  h1.strokeColor = new paperScope.Color('#2563eb');
  h1.strokeWidth = 1.5;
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

  settings.guidelines.forEach((gl) => {
    const p0 = new paperScope!.Point(gl.points[0].x, gl.points[0].y);
    const p1 = new paperScope!.Point(gl.points[1].x, gl.points[1].y);
    if (p0.getDistance(p1) === 0) return;

    const strokeCol = EDIT_ANNOTATION_COLOR;
    const ppi = gl.unit === "in" ? 96 : 96 / 2.54;
    const dist = (p0.getDistance(p1) / ppi).toFixed(2);
    gl.distance = dist;

    const dx = p1.x - p0.x;
    const dy = p1.y - p0.y;
    let a = (Math.atan2(-dy, dx) * 180) / Math.PI;
    if (a < 0) a += 360;
    if (a === 360) a = 0;
    const angle = Math.round(a);

    // Visible guideline
    const mainLine = new paperScope!.Path.Line(p0, p1);
    mainLine.strokeColor = new paperScope!.Color(strokeCol);
    mainLine.strokeWidth = 1.5;
    mainLine.dashArray = [6, 4];
    mainLine.strokeScaling = false;
    mainLine.data = { isHelper: true };
    guidelinesGroup!.addChild(mainLine);

    // Its ends
    const h0 = new paperScope!.Path.Circle(p0, 5 / zoom);
    h0.fillColor = new paperScope!.Color('#ffffff');
    h0.strokeColor = new paperScope!.Color(strokeCol);
    h0.strokeWidth = 1.5;
    h0.strokeScaling = false;
    h0.data = { isHelper: true };
    guidelinesGroup!.addChild(h0);

    const h1 = new paperScope!.Path.Circle(p1, 5 / zoom);
    h1.fillColor = new paperScope!.Color('#ffffff');
    h1.strokeColor = new paperScope!.Color(strokeCol);
    h1.strokeWidth = 1.5;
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
    head.strokeWidth = 1.5;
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

/** Measure: a new measurement replaces the last one, so there's only ever one to see. */
export function addGuideline(startPt: paper.Point, endPt: paper.Point, unit: "in" | "cm" = "in") {
  pushHistory();
  const ppi = unit === "in" ? 96 : 96 / 2.54;
  const dist = (startPt.getDistance(endPt) / ppi).toFixed(2);
  settings.guidelines = [{
    points: [
      { x: startPt.x, y: startPt.y },
      { x: endPt.x, y: endPt.y }
    ],
    distance: dist,
    unit,
    arrowEndIndex: 1
  }];
  guidelineHooks.saveSettings?.();
  updateGuidelinesOverlay();
}

/** Takes the measurement away. */
export function clearMeasurement() {
  if (settings.guidelines.length === 0) return;
  pushHistory();
  settings.guidelines = [];
  guidelineHooks.saveSettings?.();
  updateGuidelinesOverlay();
}
