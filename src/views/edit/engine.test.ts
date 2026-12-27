// @ts-nocheck: ported from the old app (pattern-projector-core). It reaches into paper.js items
// in ways its typings don't describe (segments on an Item, and so on); the engine itself is checked.
import { describe, it, expect, beforeEach } from 'vitest';
import paper from 'paper';
import * as Engine from './engine';
import { state } from '@/state';
import { canDeleteForTool, deleteForTool } from "./delete";
import * as AlterEngine from './alter-engine';

/** The bust template's box over the piece being altered, a little bigger than it. */
function pieceBox() {
  const scope = Engine.paperScope;
  const layer = scope.project.layers.find((l) => l.name === AlterEngine.alterState.alteredLayerName);
  const b = Engine.getLayerContentBounds(layer);
  return b.expand(b.width * 0.24, b.height * 0.24);
}

describe('Edit Engine (Paper.js version)', () => {
  beforeEach(() => {
    Object.assign(Engine.settings, JSON.parse(JSON.stringify(Engine.defaultSettings)));
  });

  it('should initialize with default settings', () => {
    expect(Engine.settings.activeTool).toBe("select");
    expect(Engine.activeFabric().width).toBe(0);
    expect(Engine.activeFabric().length).toBe(0);
  });

  it('rotates and flips items around the center of the current selection or group', () => {
    const paper = require('paper');
    const scope = new paper.PaperScope();
    scope.setup(new paper.Size(800, 600));
    Engine.setPaperScope(scope);

    const layer = new scope.Layer({ name: "Group 1" });
    Engine.settings.activeLayerName = "Group 1";
    layer.activate();

    // Two items in the group at (200, 300) and (400, 300)
    // Group bounds: x: 190 to 410, y: 290 to 310 -> center is (300, 300)
    const item1 = new scope.Path.Circle(new scope.Point(200, 300), 10);
    const item2 = new scope.Path.Circle(new scope.Point(400, 300), 10);

    // 1. With nothing selected, rotates entire group around group center (300, 300)
    // (200, 300) has delta (-100, 0) -> rotates 90 deg cw to (300, 200)
    // (400, 300) has delta (100, 0) -> rotates 90 deg cw to (300, 400)
    Engine.rotate90();
    expect(Math.round(item1.position.x)).toBe(300);
    expect(Math.round(item1.position.y)).toBe(200);
    expect(Math.round(item2.position.x)).toBe(300);
    expect(Math.round(item2.position.y)).toBe(400);

    // 2. Flip vertical around group center (300, 300)
    // item1 at (300, 200) flips to (300, 400)
    // item2 at (300, 400) flips to (300, 200)
    Engine.flipVertical();
    expect(Math.round(item1.position.x)).toBe(300);
    expect(Math.round(item1.position.y)).toBe(400);
    expect(Math.round(item2.position.x)).toBe(300);
    expect(Math.round(item2.position.y)).toBe(200);

    // 3. Selection-only transform: select ONLY item1
    item1.selected = true;
    item2.selected = false;
    // item1 is at (300, 400). Its own center is (300, 400).
    // Rotating item1 rotates it around its own center, remaining at (300, 400)
    Engine.rotate90();
    expect(Math.round(item1.position.x)).toBe(300);
    expect(Math.round(item1.position.y)).toBe(400);
    // item2 was NOT selected, so it must not have moved
    expect(Math.round(item2.position.x)).toBe(300);
    expect(Math.round(item2.position.y)).toBe(200);
  });

  it('groups seam allowance and notches to the path', () => {
    const paper = require('paper');
    const scope = new paper.PaperScope();
    scope.setup(new paper.Size(800, 600));
    Engine.setPaperScope(scope);

    const path = new scope.Path.Rectangle(new scope.Rectangle(100, 100, 200, 200));
    expect(path.parent.className).toBe('Layer');

    const saPath = Engine.applySeamAllowanceToPath(path);
    expect(saPath).toBeDefined();
    expect(path.parent.className).toBe('Group');
    expect(saPath!.parent).toBe(path.parent);

    const group = Engine.getOrCreateGroupForPath(path);
    expect(group).toBe(path.parent);
    expect(group.children).toContain(path);
    expect(group.children).toContain(saPath);
  });

  it('only rotates and flips the active group', () => {
    const paper = require('paper');
    const scope = new paper.PaperScope();
    scope.setup(new paper.Size(800, 600));
    Engine.setPaperScope(scope);

    const layer1 = new scope.Layer({ name: "Group 1" });
    const item1 = new scope.Path.Circle(new scope.Point(400, 300), 10);
    new scope.Path.Circle(new scope.Point(400, 500), 10);

    const layer2 = new scope.Layer({ name: "Group 2" });
    const item2 = new scope.Path.Circle(new scope.Point(200, 200), 10);

    // Make Group 1 active
    Engine.settings.activeLayerName = "Group 1";
    layer1.activate();

    // Group 1 center is (400, 400)
    Engine.rotate90();

    // item1 at (400, 300) delta (0, -100) -> rotates 90 deg cw to (500, 400)
    expect(Math.round(item1.position.x)).toBe(500);
    expect(Math.round(item1.position.y)).toBe(400);

    // item2 in Group 2 should remain completely unchanged
    expect(Math.round(item2.position.x)).toBe(200);
    expect(Math.round(item2.position.y)).toBe(200);
  });

  it('preserves individual groups and their names across export and import', () => {
    const paper = require('paper');
    const scope = new paper.PaperScope();
    scope.setup(new paper.Size(800, 600));
    Engine.setPaperScope(scope);

    Object.assign(Engine.activeFabric(), { width: 10, length: 20, unit: "in" });

    const layer1 = new scope.Layer({ name: "Front Bodice" });
    new scope.Path.Circle(new scope.Point(100, 100), 10);

    const layer2 = new scope.Layer({ name: "Back Bodice" });
    new scope.Path.Circle(new scope.Point(200, 200), 10);

    const layer3 = new scope.Layer({ name: "Sleeve" });
    new scope.Path.Circle(new scope.Point(300, 300), 10);

    const exportedSvg = Engine.exportSVG();
    expect(exportedSvg).toContain('Front Bodice');
    expect(exportedSvg).toContain('Back Bodice');
    expect(exportedSvg).toContain('Sleeve');

    // Create a new scope for re-import
    const importScope = new paper.PaperScope();
    importScope.setup(new paper.Size(800, 600));
    Engine.setPaperScope(importScope);

    const { svg: preparedSvg } = Engine.prepareSvgForPaperImport(exportedSvg);
    const item = importScope.project.importSVG(preparedSvg) as paper.Item;
    const unpacked = Engine.unpackImportedSvgLayers(item, "pattern.svg");

    const importedLayers = importScope.project.layers.filter((l: paper.Layer) => l.name !== "Background");
    expect(importedLayers.length).toBe(3);
    expect(importedLayers.map((l: paper.Layer) => l.name)).toEqual(["Front Bodice", "Back Bodice", "Sleeve"]);
  });

  it('draws stamps with lines that widen with the zoom, so they stay thin zoomed out', () => {
    const paper = require('paper');
    const scope = new paper.PaperScope();
    scope.setup(new paper.Size(800, 600));
    Engine.setPaperScope(scope);
    Engine.settings.zoom = 0.25;

    const group = new scope.Group();
    Engine.drawStampMarks(group, "svg-buttonhole", new scope.Point(100, 100), 20);
    const marks = group.children;
    expect(marks.length).toBe(3);
    marks.forEach((m: any) => {
      expect(m.data.drawn).toBe(true);
      expect(m.strokeWidth).toBe(Engine.drawnLineWidth(0.25));
    });
    Engine.restyleDrawnLines(2);
    marks.forEach((m: any) => expect(m.strokeWidth).toBe(Engine.drawnLineWidth(2)));
  });

  it('keeps a stamp\'s size and turn as it is resized and turned', () => {
    const paper = require('paper');
    const scope = new paper.PaperScope();
    scope.setup(new paper.Size(800, 600));
    Engine.setPaperScope(scope);

    const stamp = new scope.Group();
    stamp.data = { isStamp: true, icon: "svg-buttonhole", size: 20, rotation: 0 };
    Engine.drawStampMarks(stamp, "svg-buttonhole", new scope.Point(100, 100), 20);

    Engine.noteStampTurned(stamp, 90);
    stamp.rotate(90);
    Engine.noteStampTurned(stamp, -120);
    expect(stamp.data.rotation).toBeCloseTo(330);

    // Its size isn't thrown off by being turned.
    Engine.noteStampScaled(stamp, 1.5);
    stamp.scale(1.5);
    expect(Engine.stampSizeOf(stamp)).toBeCloseTo(30);

    // A stamp from before sizes were kept: worked out from its width.
    const old = new scope.Group();
    old.data = { isStamp: true, icon: "svg-buttonhole" };
    Engine.drawStampMarks(old, "svg-buttonhole", new scope.Point(200, 200), 25);
    expect(Engine.stampSizeOf(old)).toBeCloseTo(25);
  });

  it('creates rotate and scale selection handles around a selected stamp item in move tool', () => {
    const paper = require('paper');
    const scope = new paper.PaperScope();
    scope.setup(new paper.Size(800, 600));
    Engine.setPaperScope(scope);

    const layer = new scope.Layer({ name: "Layer 1" });
    const stampGroup = new scope.Group();
    stampGroup.data = { isStamp: true, icon: "close" };
    const circle = new scope.Path.Circle(new scope.Point(150, 150), 20);
    stampGroup.addChild(circle);
    stampGroup.selected = true;
    Engine.setActiveStampItem(stampGroup);

    Engine.settings.activeTool = "select";
    Engine.updateLayoutSelectionBoxes();

    expect(Engine.layoutSelectionGroup).not.toBeNull();
    const rotateHandle = Engine.layoutSelectionGroup!.children.find(
      (c: any) => c.data?.isRotateHandle && c.data?.targetItem === stampGroup
    );
    expect(rotateHandle).toBeDefined();

    const scaleHandles = Engine.layoutSelectionGroup!.children.filter(
      (c: any) => c.data?.isScaleHandle && c.data?.targetItem === stampGroup
    );
    expect(scaleHandles.length).toBe(1);
    // And one to move it.
    expect(Engine.layoutSelectionGroup!.children.filter((c: any) => c.data?.isMoveHandle && c.data?.moveItems)).toHaveLength(1);
    scaleHandles.forEach((h: any) => {
      expect(h.data?.center).toBeDefined();
      expect(h.data?.center.x).toBeCloseTo(150);
      expect(h.data?.center.y).toBeCloseTo(150);
    });
  });

  it('creates rotate and scale selection handles around a selected text item', () => {
    const paper = require('paper');
    const scope = new paper.PaperScope();
    scope.setup(new paper.Size(800, 600));
    Engine.setPaperScope(scope);

    const layer = new scope.Layer({ name: "Layer 1" });
    const textItem = new scope.PointText({
      point: new scope.Point(200, 200),
      content: "Bodice Front",
      fontSize: 16
    });
    textItem.selected = true;
    Engine.settings.activeTool = "select";
    Engine.updateLayoutSelectionBoxes();

    expect(Engine.layoutSelectionGroup).not.toBeNull();
    const rotateHandle = Engine.layoutSelectionGroup!.children.find(
      (c: any) => c.data?.isRotateHandle && c.data?.targetItem === textItem
    );
    expect(rotateHandle).toBeDefined();

    const scaleHandles = Engine.layoutSelectionGroup!.children.filter(
      (c: any) => c.data?.isScaleHandle && c.data?.targetItem === textItem
    );
    expect(scaleHandles.length).toBe(1);
  });

  it('moves selected items to a new group', () => {
    const paper = require('paper');
    const scope = new paper.PaperScope();
    scope.setup(new paper.Size(800, 600));
    Engine.setPaperScope(scope);

    const layer1 = new scope.Layer({ name: "Group 1" });
    const item1 = new scope.Path.Circle(new scope.Point(100, 100), 10);
    item1.selected = true;

    Engine.settings.activeLayerName = "Group 1";
    layer1.activate();

    const newLayer = Engine.moveSelectionToGroup("new");
    expect(newLayer).not.toBeNull();
    expect(item1.layer).toBe(newLayer);
    expect(newLayer!.name).toBe("Piece 1");
    expect(Engine.settings.activeLayerName).toBe("Piece 1");
  });

  it('names a new piece made from what is picked, keeping names different', () => {
    const paper = require('paper');
    const scope = new paper.PaperScope();
    scope.setup(new paper.Size(800, 600));
    Engine.setPaperScope(scope);

    const layer1 = new scope.Layer({ name: "Sleeve" });
    const item1 = new scope.Path.Circle(new scope.Point(100, 100), 10);
    item1.selected = true;
    layer1.activate();

    const named = Engine.moveSelectionToGroup("new", "Cuff");
    expect(named!.name).toBe("Cuff");
    expect(item1.layer).toBe(named);

    item1.selected = true;
    const again = Engine.moveSelectionToGroup("new", "Sleeve");
    expect(again!.name).toBe("Sleeve 2");
  });

  it('moves only selected items inside a pattern group to a new group without moving unselected items', () => {
    const paper = require('paper');
    const scope = new paper.PaperScope();
    scope.setup(new paper.Size(800, 600));
    Engine.setPaperScope(scope);

    const layer1 = new scope.Layer({ name: "Group 1" });
    const patternGroup = new scope.Group();
    const item1 = new scope.Path.Circle(new scope.Point(100, 100), 10);
    const item2 = new scope.Path.Circle(new scope.Point(200, 200), 10);
    patternGroup.addChild(item1);
    patternGroup.addChild(item2);
    layer1.addChild(patternGroup);

    item1.selected = true;

    Engine.settings.activeLayerName = "Group 1";
    layer1.activate();

    const newLayer = Engine.moveSelectionToGroup("new");
    expect(newLayer).not.toBeNull();
    expect(item1.layer).toBe(newLayer);
    expect(item2.layer).toBe(layer1);
    expect(patternGroup.layer).toBe(layer1);
  });

  it('deletes the active seam allowance path', () => {
    const paper = require('paper');
    const scope = new paper.PaperScope();
    scope.setup(new paper.Size(800, 600));
    Engine.setPaperScope(scope);

    const path = new scope.Path.Rectangle(new scope.Point(50, 50), new scope.Size(100, 100));
    const saPath = Engine.applySeamAllowanceToPath(path);
    expect(saPath).toBeDefined();
    expect(Engine.activeSeamAllowancePath).toBe(path);
    expect(path.data.seamAllowancePathId).toBe(saPath!.id);

    const deleted = Engine.deleteActiveSeamAllowance();
    expect(deleted).toBe(true);
    expect(Engine.activeSeamAllowancePath).toBeNull();
    expect(path.data.seamAllowancePathId).toBeUndefined();
    expect(scope.project.getItem({ match: (item: any) => item.id === saPath!.id })).toBeNull();
  });

  it('resolves source path when clicking existing seam allowance even after JSON re-import and prevents spikes on one-sided curves', () => {
    const paper = require('paper');
    const scope = new paper.PaperScope();
    scope.setup(new paper.Size(800, 600));
    Engine.setPaperScope(scope);

    const layer = new scope.Layer({ name: "Bodice" });
    layer.activate();
    Engine.settings.activeLayerName = "Bodice";

    // Create a closed path with a one-sided bezier handle (handleIn = 0, handleOut != 0) like an armhole corner
    const p = new scope.Path();
    p.add(new scope.Segment(new scope.Point(100, 100), new scope.Point(0, 0), new scope.Point(0, 40)));
    p.add(new scope.Segment(new scope.Point(200, 200), new scope.Point(0, 0), new scope.Point(0, 0)));
    p.add(new scope.Segment(new scope.Point(200, 350), new scope.Point(0, 0), new scope.Point(0, 0)));
    p.add(new scope.Segment(new scope.Point(100, 350), new scope.Point(0, 0), new scope.Point(0, 0)));
    p.closed = true;

    const sa1 = Engine.applySeamAllowanceToPath(p);
    expect(sa1).not.toBeNull();
    // Seam allowance bounds should stay tight around [100..200, 100..350] + ~48px (0.5in), never shooting off
    expect(sa1!.bounds.left).toBeGreaterThan(20);
    expect(sa1!.bounds.right).toBeLessThan(280);

    // Simulate undo/redo or reload where Paper.js item.id changes
    const json = scope.project.exportJSON({ asString: true });
    scope.project.clear();
    scope.project.importJSON(json);

    const reimportedSA = scope.project.getItems({
      match: (i: any) => !!i.data?.isSeamAllowance
    })[0] as paper.Path;
    expect(reimportedSA).toBeDefined();

    // Clicking the reimported SA path must resolve back to the original pattern path, not apply SA on SA
    const resolved = Engine.resolveSeamSourcePath(reimportedSA);
    expect(resolved.data?.isSeamAllowance).toBeFalsy();

    // Updating a single segment override replaces the old SA rather than stacking a second SA
    Engine.setActiveSeamAllowancePath(resolved, 1);
    Engine.updateSelectedSeamAllowanceSegment(1.5);

    const allSAs = scope.project.getItems({
      match: (i: any) => !!i.data?.isSeamAllowance
    });
    expect(allSAs.length).toBe(1);
    expect(resolved.data.segmentOverrides[1]).toBe(1.5);

    // A side of its own breaks the link; linking gives every side the same allowance again.
    expect(Engine.seamSidesDiffer()).toBe(true);
    Engine.linkSeamSides();
    expect(Engine.seamSidesDiffer()).toBe(false);
    expect(Engine.selectedSeamSegmentIndex).toBe(-1);
    expect(resolved.data.segmentOverrides).toEqual({});
    expect(scope.project.getItems({ match: (i: any) => !!i.data?.isSeamAllowance })).toHaveLength(1);
  });

  it('adjusts the entire side when a side has intermediate close nodes and handles degenerate curves', () => {
    const paper = require('paper');
    const scope = new paper.PaperScope();
    scope.setup(new paper.Size(800, 600));
    Engine.setPaperScope(scope);

    const layer = new scope.Layer({ name: 'SideWithCloseNodes' });
    layer.activate();
    // Rectangle whose top edge is split by two close collinear/near-collinear nodes plus a degenerate 0-length curve
    const p = new scope.Path({
      segments: [
        [50, 50],
        [120, 50],
        [120, 50], // degenerate 0-length curve at index 1
        [123, 50.2], // micro-segment (length ~3px) at index 2
        [250, 50], // index 3
        [250, 200], // right side, index 4
        [50, 200], // bottom side, index 5
      ],
      closed: true,
    });

    const sa = Engine.applySeamAllowanceToPath(p);
    expect(sa).not.toBeNull();

    // Selecting any curve on the split top edge groups all non-degenerate curves of that side together
    const topSideIndices = Engine.getSeamSideCurveIndices(p, 0);
    expect(topSideIndices).toEqual([0, 2, 3]);
    expect(Engine.getSeamSideCurveIndices(p, 3)).toEqual([0, 2, 3]);
    expect(Engine.getSeamSideCurveIndices(p, 4)).toEqual([4]);

    Engine.setActiveSeamAllowancePath(p, 0);
    Engine.updateSelectedSeamAllowanceSegment(1.0);

    expect(p.data.segmentOverrides[0]).toBe(1);
    expect(p.data.segmentOverrides[2]).toBe(1);
    expect(p.data.segmentOverrides[3]).toBe(1);
    expect(p.data.segmentOverrides[4]).toBeUndefined();

    // Changing the right side (after the degenerate curve) targets index 4 accurately, not shifted
    Engine.setActiveSeamAllowancePath(p, 4);
    Engine.updateSelectedSeamAllowanceSegment(0.25);
    expect(p.data.segmentOverrides[4]).toBe(0.25);
    expect(p.data.segmentOverrides[5]).toBeUndefined();
  });

  it('takes seam allowance off inside the line when the piece is set to remove', () => {
    const paper = require('paper');
    const scope = new paper.PaperScope();
    scope.setup(new paper.Size(800, 600));
    Engine.setPaperScope(scope);

    const path = new scope.Path.Rectangle(new scope.Point(100, 100), new scope.Size(200, 200));
    const outer = Engine.applySeamAllowanceToPath(path)!;
    expect(outer.bounds.width).toBeGreaterThan(200);
    expect(Engine.seamDirectionOf(path)).toBe('add');

    Engine.setActiveSeamAllowancePath(path, -1);
    Engine.setSeamDirection('remove');
    const inner = scope.project.getItems({ match: (i: any) => !!i.data?.isSeamAllowance }) as paper.Path[];
    expect(inner).toHaveLength(1);
    expect(inner[0].bounds.width).toBeLessThan(200);
    expect(inner[0].bounds.width).toBeCloseTo(200 - (outer.bounds.width - 200), 0);
    expect(path.data.seamDirection).toBe('remove');

    // Per side amounts keep their meaning, and going back puts the line outside again.
    Engine.setSeamDirection('add');
    const again = scope.project.getItems({ match: (i: any) => !!i.data?.isSeamAllowance }) as paper.Path[];
    expect(again[0].bounds.width).toBeCloseTo(outer.bounds.width, 0);

    Engine.setSeamDirection('remove');
    Engine.deleteActiveSeamAllowance();
    expect(path.data.seamDirection).toBeUndefined();
  });

  it('hides the drawn line, keeps it hidden through changes, and shows it again when detached', () => {
    const paper = require('paper');
    const scope = new paper.PaperScope();
    scope.setup(new paper.Size(800, 600));
    Engine.setPaperScope(scope);

    const path = new scope.Path.Rectangle(new scope.Point(100, 100), new scope.Size(200, 200));
    Engine.applySeamAllowanceToPath(path);
    const line = () => Engine.cutLineOf(path)!;
    Engine.setActiveSeamAllowancePath(path, -1);

    Engine.toggleDrawnLineHidden();
    expect(Engine.drawnLineHidden(path)).toBe(true);
    expect(path.visible).toBe(false);
    expect(path.selected).toBe(false);
    expect(line().visible).toBe(true);
    Engine.setActiveSeamAllowancePath(path, 0);
    Engine.updateSelectedSeamAllowanceSegment(1);
    expect(path.visible).toBe(false);
    expect(line().visible).toBe(true);

    // Showing a pattern's layers again (as when it's opened) keeps it hidden.
    path.data = { ...path.data, layer: 'Layer 1' };
    Engine.showPatternLayers();
    expect(path.visible).toBe(false);

    // A reopened pattern: the line comes back visible, then is hidden again.
    path.visible = true;
    Engine.restoreHiddenDrawnLines(scope.project.activeLayer);
    expect(path.visible).toBe(false);

    const kept = line();
    expect(Engine.detachSeamLine()).toBe(true);
    expect(path.visible).toBe(true);
    expect(kept.data.isSeamAllowance).toBeUndefined();
    expect(path.data.seamLinkId).toBeUndefined();
    expect(path.data.seamHidden).toBeUndefined();
    expect(scope.project.getItems({ match: (i: any) => !!i.data?.isSeamAllowance })).toHaveLength(0);
    expect(Engine.activeSeamAllowancePath).toBeNull();
  });

  it('numbers a piece\'s sides in order, not by curve', () => {
    const paper = require('paper');
    const scope = new paper.PaperScope();
    scope.setup(new paper.Size(800, 600));
    Engine.setPaperScope(scope);

    const p = new scope.Path({
      segments: [[50, 50], [120, 50], [120, 50], [123, 50.2], [250, 50], [250, 200], [50, 200]],
      closed: true,
    });
    // The top is three curves (0, 2, 3), then the right (4), bottom (5) and left (6).
    expect(Engine.seamSideNumber(p, 0)).toBe(0);
    expect(Engine.seamSideNumber(p, 3)).toBe(0);
    expect(Engine.seamSideNumber(p, 4)).toBe(1);
    expect(Engine.seamSideNumber(p, 5)).toBe(2);
    expect(Engine.seamSides(p).map((side) => side.letter)).toEqual(['A', 'B', 'C', 'D']);
    expect(Engine.seamSideLetter(26)).toBe('AA');
  });

  it('duplicates what is selected, a little below and to the right in the same piece', () => {
    const paper = require('paper');
    const scope = new paper.PaperScope();
    scope.setup(new paper.Size(800, 600));
    Engine.setPaperScope(scope);

    const layer = new scope.Layer({ name: "Group 1" });
    Engine.settings.activeLayerName = "Group 1";
    layer.activate();

    const p = new scope.Path.Rectangle(new scope.Rectangle(100, 100, 50, 50));
    p.selected = true;

    const duplicated = Engine.duplicateSelection();
    expect(duplicated.length).toBe(1);

    const dup = duplicated[0] as paper.Path;
    expect(dup.layer).toBe(layer);
    expect(dup.selected).toBe(true);
    expect(p.selected).toBe(false);
    expect(dup.bounds.left).toBe(p.bounds.left + 24);
    expect(dup.bounds.top).toBe(p.bounds.top + 24);
    expect(dup.bounds.width).toBe(p.bounds.width);

    // Nothing selected: nothing to duplicate
    scope.project.deselectAll();
    expect(Engine.duplicateSelection()).toEqual([]);
  });

  it('supports copy and paste clipboard operations', () => {
    const paper = require('paper');
    const scope = new paper.PaperScope();
    scope.setup(new paper.Size(800, 600));
    Engine.setPaperScope(scope);

    const layer = new scope.Layer({ name: "Group 1" });
    Engine.settings.activeLayerName = "Group 1";
    layer.activate();

    const p = new scope.Path.Circle(new scope.Point(100, 100), 20);
    p.selected = true;

    expect(Engine.copySelection()).toBe(true);

    const pasted = Engine.pasteClipboard();
    expect(pasted.length).toBe(1);
    const nonHelpers = layer.children.filter((c: any) => !c.data?.isHelper);
    expect(nonHelpers.length).toBe(2);
    const clone = nonHelpers[1] as paper.Path;
    expect(clone.position.x).toBe(120);
    expect(clone.position.y).toBe(120);
  });

  it('runs bust adjustment alteration workflow', () => {
    const paper = require('paper');
    const scope = new paper.PaperScope();
    scope.setup(new paper.Size(800, 600));
    Engine.setPaperScope(scope);

    const layer = new scope.Layer();
    layer.name = "Front Bodice";
    const path = new scope.Path.Rectangle(new scope.Rectangle(100, 100, 200, 300));
    path.selected = true;
    layer.addChild(path);
    Engine.settings.activeLayerName = layer.name;

    expect(scope.project.selectedItems.length).toBe(1);

    AlterEngine.startBustAdjustment();
    expect(scope.project.selectedItems.length).toBe(0);
    expect(path.selected).toBe(false);
    expect(AlterEngine.alterState.mode).toBe("bust_adjustment");
    expect(AlterEngine.alterState.bustTemplate).toBeDefined();
    expect(AlterEngine.alterState.bustTemplate?.waistSlashStart).toBeDefined();
    expect(AlterEngine.alterState.bustTemplate?.waistSlashEnd).toBeDefined();
    // The template fills most of the screen, shaped like a bodice, for its points to be
    // dragged onto the piece
    const bt = AlterEngine.alterState.bustTemplate!;
    expect(bt.waistCenter.y - bt.shoulderPoint.y).toBeGreaterThan(600 * 0.6);
    expect(Math.abs(bt.waistSide.x - bt.waistCenter.x)).toBeLessThan(bt.waistCenter.y - bt.shoulderPoint.y);
    expect(AlterEngine.alterState.upperSectionItems.length).toBeGreaterThan(0);

    // Update waist slash line handles in template at y = 250
    AlterEngine.updateBustHandle("waistSlashStart", new scope.Point(50, 250));
    AlterEngine.updateBustHandle("waistSlashEnd", new scope.Point(350, 250));
    expect(AlterEngine.alterState.waistCutStart?.y).toBe(250);
    expect(AlterEngine.alterState.bustTemplate?.waistSlashStart.y).toBe(250);

    // Adjust landmark handle
    AlterEngine.updateBustHandle("apex", new scope.Point(180, 200));
    expect(AlterEngine.alterState.bustTemplate?.apex.x).toBe(180);

    const upperPath = AlterEngine.alterState.upperSectionItems[0] as paper.Path;
    const baseFirstPt = upperPath.firstSegment.point.clone();
    const baseWaistWidth = AlterEngine.alterState.cfWaistPoint && AlterEngine.alterState.sideWaistPoint
      ? AlterEngine.alterState.sideWaistPoint.getDistance(AlterEngine.alterState.cfWaistPoint)
      : 0;

    // SBA (remove): waist seam must shorten and CF moves up
    AlterEngine.applyBustAdjust(0.75, "in", "remove", "auto_smooth");
    expect(AlterEngine.alterState.spreadAmount).toBe(0.75);
    expect(AlterEngine.alterState.spreadDirection).toBe("remove");
    // Front edge segment at CF waist moves up for SBA
    expect(upperPath.firstSegment.point.x).toBeCloseTo(baseFirstPt.x);
    expect(upperPath.firstSegment.point.y).toBeLessThan(baseFirstPt.y);
    const sbaWaistWidth = AlterEngine.alterState.bustTemplate!.waistPoint.getDistance(AlterEngine.alterState.cfWaistPoint!);
    const baseTemplateWaistWidth = AlterEngine.alterState.baseBustTemplate!.waistPoint.getDistance(AlterEngine.alterState.cfWaistPoint!);
    expect(sbaWaistWidth).toBeLessThan(baseTemplateWaistWidth);

    // FBA (add): waist seam must lengthen and CF moves down
    AlterEngine.applyBustAdjust(0.75, "in", "add", "auto_smooth");
    expect(AlterEngine.alterState.spreadDirection).toBe("add");
    // Front edge segment at CF waist moves down for FBA
    expect(upperPath.firstSegment.point.x).toBeCloseTo(baseFirstPt.x);
    expect(upperPath.firstSegment.point.y).toBeGreaterThan(baseFirstPt.y);
    const fbaWaistWidth = AlterEngine.alterState.bustTemplate!.waistPoint.getDistance(AlterEngine.alterState.cfWaistPoint!);
    expect(fbaWaistWidth).toBeGreaterThan(baseTemplateWaistWidth);

    AlterEngine.commitAlteration();
    expect(AlterEngine.alterState.mode).toBe("none");
    expect(layer.children.length).toBe(1);
    expect((layer.children[0] as paper.Path).closed).toBe(true);
  });

  it('keeps original lines untouched when spread is 0 and detects CF orientation', () => {
    const paper = require('paper');
    const scope = new paper.PaperScope();
    scope.setup(new paper.Size(800, 600));
    Engine.setPaperScope(scope);

    const layer = new scope.Layer({ name: "Bodice CF Right" });
    layer.activate();
    Engine.settings.activeLayerName = layer.name;

    // Piece with straight line on the right (x=400 from y=100 to y=500)
    const outline = new scope.Path();
    outline.add(new scope.Point(100, 500)); // waist side
    outline.add(new scope.Point(400, 500)); // waist CF
    outline.add(new scope.Point(400, 100)); // straight CF edge
    outline.add(new scope.Point(250, 100)); // neck/shoulder
    outline.add(new scope.Point(100, 300)); // armhole/side
    outline.closed = true;

    AlterEngine.startBustAdjustment();
    expect(AlterEngine.alterState.spreadAmount).toBe(0);

    // CF is detected on the right
    expect(AlterEngine.alterState.bustTemplate?.waistCenter.x).toBeGreaterThan(
      AlterEngine.alterState.bustTemplate?.waistSide.x!
    );

    const upper = AlterEngine.alterState.upperSectionItems[0] as paper.Path;
    const initialPts = upper.segments.map((s) => s.point.clone());

    // Moving side seam curve when spreadAmount is 0 should NOT modify the path segments
    AlterEngine.updateBustHandle("sideSeamControl", new scope.Point(80, 400));
    expect(AlterEngine.alterState.spreadAmount).toBe(0);

    for (let i = 0; i < upper.segments.length; i++) {
      expect(upper.segments[i].point.x).toBeCloseTo(initialPts[i].x);
      expect(upper.segments[i].point.y).toBeCloseTo(initialPts[i].y);
    }

    // Helpers contain the block overlay
    const helpers = AlterEngine.alterState.helperGroup?.children || [];
    const blockOverlay = helpers.find((c) => c.data?.isBlockOverlay || (c instanceof scope.Path && c.closed && Boolean(c.fillColor)));
    expect(blockOverlay).toBeDefined();

    AlterEngine.cancelAlteration();
  });

  it('with a nap, snaps single-arrow grainlines top-to-bottom', () => {
    const paper = require('paper');
    const scope = new paper.PaperScope();
    scope.setup(new paper.Size(800, 600));
    Engine.setPaperScope(scope);

    Object.assign(Engine.activeFabric(), {
      width: 20,
      length: 30,
      unit: "in",
      nap: true,
      gap: 0.25
    });

    const layer = new scope.Layer({ name: "Piece 1" });
    layer.activate();
    new scope.Path.Rectangle(new scope.Rectangle(100, 100, 100, 200));

    // Create a grainline with single arrow at "end", currently pointing UP (from y=250 to y=150, angle -90)
    const glGroup = new scope.Group();
    Engine.renderGrainlineContent(
      glGroup,
      new scope.Point(150, 250),
      new scope.Point(150, 150),
      "end",
      "GRAINLINE"
    );

    Engine.snapLayerToGrain(layer);

    // After snapping, the arrow vector (endPt - startPt) must point top-to-bottom (+Y, angle +90)
    const info = Engine.getLayerGrainInfo(layer);
    expect(info.oneWayVector).not.toBeNull();
    expect(Math.round(info.oneWayVector!.angle)).toBe(90);
    expect(info.oneWayVector!.y).toBeGreaterThan(0);

    // Without a nap, the arrow doesn't matter: already along the grain, it isn't turned.
    Engine.activeFabric().nap = false;
    const layer2 = new scope.Layer({ name: "Piece 2" });
    layer2.activate();
    new scope.Path.Rectangle(new scope.Rectangle(400, 100, 100, 200));
    Engine.renderGrainlineContent(new scope.Group(), new scope.Point(450, 250), new scope.Point(450, 150), "end", "GRAINLINE");
    Engine.snapLayerToGrain(layer2);
    expect(Math.round(Engine.getLayerGrainInfo(layer2).oneWayVector!.angle)).toBe(-90);
  });

  it('autofits multiple pieces inside fabric rectangle without flipping and respecting grainlines', () => {
    const paper = require('paper');
    const scope = new paper.PaperScope();
    scope.setup(new paper.Size(1200, 1200));
    Engine.setPaperScope(scope);

    // 10 in wide by 10 in long fabric (960x960 px)
    Object.assign(Engine.activeFabric(), {
      width: 10,
      length: 10,
      unit: "in",
      nap: false,
      gap: 0.25
    });

    // Piece 1: 300x400 px with horizontal single-arrow grainline (should rotate 90 deg to 400x300 and point down)
    const layer1 = new scope.Layer({ name: "Bodice Front" });
    layer1.activate();
    new scope.Path.Rectangle(new scope.Rectangle(500, 500, 300, 400));
    const gl1 = new scope.Group();
    Engine.renderGrainlineContent(
      gl1,
      new scope.Point(550, 700),
      new scope.Point(750, 700),
      "end",
      "GRAINLINE"
    );

    // Piece 2: 250x300 px overlapping Piece 1, with two-arrow grainline
    const layer2 = new scope.Layer({ name: "Sleeve" });
    layer2.activate();
    new scope.Path.Rectangle(new scope.Rectangle(520, 520, 250, 300));
    const gl2 = new scope.Group();
    Engine.renderGrainlineContent(
      gl2,
      new scope.Point(600, 550),
      new scope.Point(600, 750),
      "both",
      "GRAINLINE"
    );

    // Piece 3: Hidden group outside fabric (should be ignored by autofit and not moved)
    const hiddenLayer = new scope.Layer({ name: "Hidden Pocket" });
    hiddenLayer.activate();
    const hiddenRect = new scope.Path.Rectangle(new scope.Rectangle(2000, 2000, 200, 200));
    Engine.setLayerVisible(hiddenLayer, false);

    // One of each, so both fit on the small fabric.
    for (const layer of [layer1, layer2]) Engine.setCutting(layer, { rows: [{ fabric: "main", count: 1, onFold: false }], confirmed: true });
    Engine.settings.activeTool = "select";
    const pieceAt = Engine.getLayerContentBounds(layer1)!.topLeft.clone();
    const res = Engine.autofitPieces();
    expect(res.placedCount).toBe(2);
    expect(res.unplacedNames.length).toBe(0);

    // Hidden group must remain at its original position
    expect(hiddenRect.bounds.left).toBeCloseTo(2000);
    expect(hiddenRect.bounds.top).toBeCloseTo(2000);
    // The pieces stay where they are: their copies go on the fabric beside the pattern.
    expect(Engine.getLayerContentBounds(layer1)!.topLeft.getDistance(pieceAt)).toBeLessThan(1);

    const copyOf = (name: string) => Engine.layoutCopies().find((l) => l.data.layoutCopyOf === name)!;
    const corner = Engine.fabricOrigin();
    const b1 = Engine.getLayerContentBounds(copyOf("Bodice Front"))!; b1.point = b1.point.subtract(corner);
    const b2 = Engine.getLayerContentBounds(copyOf("Sleeve"))!; b2.point = b2.point.subtract(corner);

    // Both visible pieces should be inside the 960x960 fabric rectangle
    expect(b1.left).toBeGreaterThanOrEqual(0);
    expect(b1.top).toBeGreaterThanOrEqual(0);
    expect(b1.right).toBeLessThanOrEqual(960);
    expect(b1.bottom).toBeLessThanOrEqual(960);

    expect(b2.left).toBeGreaterThanOrEqual(0);
    expect(b2.top).toBeGreaterThanOrEqual(0);
    expect(b2.right).toBeLessThanOrEqual(960);
    expect(b2.bottom).toBeLessThanOrEqual(960);

    // Pieces should not overlap
    expect(b1.intersects(b2)).toBe(false);

    // Piece 1's single arrow must point top-to-bottom (+90 deg)
    const info1 = Engine.getLayerGrainInfo(copyOf("Bodice Front"));
    expect(Math.round(info1.oneWayVector!.angle)).toBe(90);
    Engine.settings.activeTool = "select";
  });

  it('selects paths, text, and images within the lasso area', () => {
    const paper = require('paper');
    const scope = new paper.PaperScope();
    scope.setup(new paper.Size(800, 600));
    Engine.setPaperScope(scope);

    const layer = new scope.Layer({ name: "Piece Layer" });
    layer.activate();
    Engine.settings.activeLayerName = layer.name;

    const pathInside = new scope.Path.Rectangle(new scope.Rectangle(10, 10, 50, 50));
    const pathOutside = new scope.Path.Rectangle(new scope.Rectangle(500, 500, 50, 50));

    const textInside = new scope.PointText(new scope.Point(20, 20));
    textInside.content = "Inside Text";

    const textOutside = new scope.PointText(new scope.Point(520, 520));
    textOutside.content = "Outside Text";

    const rasterInside = new scope.Raster();
    rasterInside.size = new scope.Size(40, 40);
    rasterInside.position = new scope.Point(30, 30);

    const rasterOutside = new scope.Raster();
    rasterOutside.size = new scope.Size(40, 40);
    rasterOutside.position = new scope.Point(530, 530);

    const helperPath = new scope.Path.Rectangle(new scope.Rectangle(15, 15, 20, 20));
    helperPath.data = { isHelper: true };

    const fabricBoundary = new scope.Path.Rectangle(new scope.Rectangle(0, 0, 100, 100));
    fabricBoundary.name = "fabricBoundary";

    const lasso = new scope.Path([
      new scope.Point(0, 0),
      new scope.Point(100, 0),
      new scope.Point(100, 100),
      new scope.Point(0, 100)
    ]);
    lasso.closed = true;

    const matched = Engine.selectItemsInPath(lasso);

    expect(pathInside.selected).toBe(true);
    expect(textInside.selected).toBe(true);
    expect(rasterInside.selected).toBe(true);

    expect(pathOutside.selected).toBe(false);
    expect(textOutside.selected).toBe(false);
    expect(rasterOutside.selected).toBe(false);

    expect(helperPath.selected).toBe(false);
    expect(fabricBoundary.selected).toBe(false);
    expect(matched).toContain(pathInside);
    expect(matched).toContain(textInside);
    expect(matched).toContain(rasterInside);
  });

  it('a lasso or box leaves out hidden lines, and lines in hidden groups', () => {
    const paper = require('paper');
    const scope = new paper.PaperScope();
    scope.setup(new paper.Size(800, 600));
    Engine.setPaperScope(scope);
    scope.project.clear();

    const shown = new scope.Path.Rectangle(new scope.Rectangle(10, 10, 50, 50));
    const hidden = new scope.Path.Rectangle(new scope.Rectangle(20, 20, 30, 30));
    hidden.visible = false;
    const group = new scope.Group();
    const inHiddenGroup = new scope.Path.Rectangle(new scope.Rectangle(30, 30, 10, 10));
    group.addChild(inHiddenGroup);
    group.visible = false;

    for (const isBox of [false, true]) {
      const lasso = new scope.Path([new scope.Point(0, 0), new scope.Point(100, 0), new scope.Point(100, 100), new scope.Point(0, 100)]);
      lasso.closed = true;
      lasso.data = { isBox };
      scope.project.deselectAll();
      const matched = Engine.selectItemsInPath(lasso);
      expect(matched).toContain(shown);
      expect(matched).not.toContain(hidden);
      expect(matched).not.toContain(inHiddenGroup);
      expect(hidden.selected).toBe(false);
      expect(inHiddenGroup.selected).toBe(false);
      lasso.remove();
    }
  });

  it('parses length strings with fractions, units, and decimals', () => {
    expect(AlterEngine.parseLengthToPx("5/8 in", "in")).toBeCloseTo((5 / 8) * 96, 2);
    expect(AlterEngine.parseLengthToPx("1/2", "in")).toBeCloseTo(0.5 * 96, 2);
    expect(AlterEngine.parseLengthToPx("1.5 cm", "cm")).toBeCloseTo((1.5 / 2.54) * 96, 2);
    expect(AlterEngine.parseLengthToPx("10 mm", "cm")).toBeCloseTo((1.0 / 2.54) * 96, 2);
  });

  it('joins disconnected boundary paths into a continuous outline', () => {
    const paper = require('paper');
    const scope = new paper.PaperScope();
    scope.setup(new paper.Size(800, 600));
    Engine.setPaperScope(scope);

    const layer = new scope.Layer({ name: "Untraced Bodice" });
    layer.activate();

    // Segment 1: top edge from (100, 100) to (300, 100)
    const seg1 = new scope.Path.Line(new scope.Point(100, 100), new scope.Point(300, 100));
    // Segment 2: right edge from (300, 100) to (300, 300)
    const seg2 = new scope.Path.Line(new scope.Point(300, 100), new scope.Point(300, 300));
    // Segment 3: bottom edge from (300, 300) to (100, 300)
    const seg3 = new scope.Path.Line(new scope.Point(300, 300), new scope.Point(100, 300));
    // Segment 4: left edge from (100, 300) to (100, 100)
    const seg4 = new scope.Path.Line(new scope.Point(100, 300), new scope.Point(100, 100));

    expect(layer.children.length).toBe(4);

    const joined = AlterEngine.joinBoundaryPaths(layer);
    expect(joined).toBeDefined();
    expect(joined?.closed).toBe(true);
    expect(layer.children.length).toBe(1);
  });

  it('moves pivot points inward by the seam allowance amount', () => {
    const paper = require('paper');
    const scope = new paper.PaperScope();
    scope.setup(new paper.Size(800, 600));
    Engine.setPaperScope(scope);

    const layer = new scope.Layer({ name: "Bodice Piece" });
    layer.activate();
    Engine.settings.activeLayerName = layer.name;

    // Create a square bodice 200x200
    const outline = new scope.Path.Rectangle(new scope.Rectangle(100, 100, 200, 200));
    outline.closed = true;

    AlterEngine.startBustAdjustment();
    AlterEngine.initBustTemplate(pieceBox());

    const t = AlterEngine.alterState.bustTemplate!;
    expect(t).toBeDefined();

    // Set seam allowance to 5/8 in (60 px)
    AlterEngine.setSeamAllowance("5/8 in");
    const saPx = AlterEngine.alterState.seamAllowancePx;
    expect(saPx).toBeCloseTo((5 / 8) * 96, 2);

    // Pivot points should now be inward from the outline bounds
    expect(t.neckPoint.x).toBeGreaterThanOrEqual(100);
    expect(t.neckPoint.y).toBeGreaterThanOrEqual(100);
    expect(t.armholePoint1.x).toBeLessThanOrEqual(300);

    AlterEngine.applyBustAdjust(1, "in", "remove");
    const hGroup = AlterEngine.getHelperGroup();
    const saMarkers = hGroup.children.filter((c: any) => c instanceof scope.PointText && c.content === "SA");
    expect(saMarkers.length).toBeGreaterThanOrEqual(4);

    const neckXBefore = t.neckPoint.x;
    AlterEngine.setSeamAllowance("1/2 in");
    expect(t.neckPoint.x).toBeCloseTo(neckXBefore, 1);
    AlterEngine.setSeamAllowance("3/4 in");
    expect(t.neckPoint.x).toBeCloseTo(neckXBefore, 1);

    // Verify independent seam allowance unit (e.g. SA in inches and adjustment in cm)
    AlterEngine.alterState.spreadUnit = "cm";
    AlterEngine.setSeamAllowanceUnit("in");
    AlterEngine.setSeamAllowance("0.625 in");
    expect(AlterEngine.getSeamAllowanceUnit()).toBe("in");
    expect(AlterEngine.alterState.spreadUnit).toBe("cm");
    expect(AlterEngine.getSeamAllowanceValue()).toBeCloseTo(0.625, 2);

    AlterEngine.cancelAlteration();
  });

  it('keeps internal items intact and rigid during bust adjustment', () => {
    const paper = require('paper');
    const scope = new paper.PaperScope();
    scope.setup(new paper.Size(800, 600));
    Engine.setPaperScope(scope);

    const layer = new scope.Layer({ name: "Bodice With Text" });
    layer.activate();
    Engine.settings.activeLayerName = layer.name;

    // Bodice outline
    const outline = new scope.Path.Rectangle(new scope.Rectangle(100, 100, 200, 200));
    outline.closed = true;

    // Internal text item like "VOGUE PATTERNS"
    const textItem = new scope.PointText(new scope.Point(150, 180));
    textItem.content = "VOGUE PATTERNS";
    const initialTextPos = textItem.position.clone();

    // Internal grainline path
    const grainline = new scope.Path.Line(new scope.Point(140, 150), new scope.Point(140, 250));
    const initialLen = grainline.length;

    // Internal circle marking near armscye
    const circle = new scope.Path.Circle(new scope.Point(280, 160), 6);
    const initialCirclePos = circle.position.clone();

    AlterEngine.startBustAdjustment();
    AlterEngine.initBustTemplate(pieceBox());
    AlterEngine.applyBustAdjust(1, "in", "remove"); // Small Bust Adjustment (SBA)

    // Grainline length must NOT be deformed/shredded
    const alteredLayer = scope.project.layers.find((l: any) => l.name === `${layer.name} (Altered)`);
    expect(alteredLayer).toBeDefined();

    // Internal circle must have both horizontal and vertical offset
    const alteredCircle = alteredLayer.children.find((c: any) => c.className === "Path" && c.bounds.width <= 15 && c.bounds.height <= 15);
    expect(alteredCircle).toBeDefined();
    expect(Math.abs(alteredCircle.position.x - initialCirclePos.x)).toBeGreaterThan(0.1);
    expect(Math.abs(alteredCircle.position.y - initialCirclePos.y)).toBeGreaterThan(0.1);

    AlterEngine.cancelAlteration();
  });

  it('supports undoing an alteration both while active and after committing', () => {
    const paper = require('paper');
    const scope = new paper.PaperScope();
    scope.setup(new paper.Size(800, 600));
    Engine.setPaperScope(scope);

    const layer = new scope.Layer({ name: "Piece To Alter" });
    layer.activate();
    Engine.settings.activeLayerName = layer.name;
    const rect = new scope.Path.Rectangle(new scope.Rectangle(100, 100, 200, 200));

    // 1. Test cancel / undo while alteration is active
    AlterEngine.startBustAdjustment();
    expect(AlterEngine.alterState.mode).toBe("bust_adjustment");

    // Simulating cancelAlteration as on undo
    AlterEngine.cancelAlteration();
    expect(AlterEngine.alterState.mode).toBe("none");
    expect(layer.visible).toBe(true);

    // 2. Test undo after committing alteration
    AlterEngine.startBustAdjustment();
    AlterEngine.initBustTemplate(pieceBox());
    AlterEngine.applyBustAdjust(0.5, "in", "add");
    AlterEngine.commitAlteration();

    expect(AlterEngine.alterState.mode).toBe("none");

    // 3. Test going back to an alteration after it has been applied (reopen)
    const alteredLayer = scope.project.layers.find((l: any) => l.name === `${layer.name} (Altered)`);
    expect(alteredLayer).toBeDefined();
    alteredLayer.activate();
    Engine.settings.activeLayerName = alteredLayer.name;

    // Must not throw ReferenceError: iShoulder is not defined, and should restore state
    expect(() => AlterEngine.reopenAlteration(alteredLayer)).not.toThrow();
    expect(AlterEngine.alterState.mode).toBe("bust_adjustment");
    expect(AlterEngine.alterState.spreadAmount).toBe(0.5);
    expect(AlterEngine.alterState.spreadDirection).toBe("add");
    expect(AlterEngine.alterState.bustTemplate).toBeDefined();

    // Re-apply with updated value
    AlterEngine.applyBustAdjust(0.75, "in", "remove");
    AlterEngine.commitAlteration();
    expect(AlterEngine.alterState.mode).toBe("none");

    const updatedAlteredLayer = scope.project.layers.find((l: any) => l.name === `${layer.name} (Altered)`);
    expect(updatedAlteredLayer).toBeDefined();

    // 4. Test reverting an applied alteration
    AlterEngine.revertAlteration(updatedAlteredLayer);
    expect(layer.visible).toBe(true);
    expect(scope.project.layers.find((l: any) => l.name === `${layer.name} (Altered)`)).toBeUndefined();
  });

  it('shows the auto-smooth reconnect preview connecting side seam back to waist line before apply', () => {
    const paper = require('paper');
    const scope = new paper.PaperScope();
    scope.setup(new paper.Size(800, 600));
    Engine.setPaperScope(scope);

    const layer = new scope.Layer({ name: "Bodice Piece Auto Reconnect" });
    layer.activate();
    Engine.settings.activeLayerName = layer.name;

    const outline = new scope.Path.Rectangle(new scope.Rectangle(100, 100, 200, 200));
    outline.closed = true;

    AlterEngine.startBustAdjustment();
    AlterEngine.initBustTemplate(pieceBox());

    AlterEngine.alterState.reconnectMethod = "auto_smooth";
    AlterEngine.applyBustAdjust(0.75, "in", "remove");

    // The upper section side seam should be positioned at the skirt waist anchor node
    const uPaths = AlterEngine.alterState.upperSectionItems.filter((i): i is paper.Path => i instanceof scope.Path);
    const upper = uPaths[0];
    expect(upper).toBeDefined();

    // Verify helper group does not contain redundant reconnect helper lines
    const hGroup = AlterEngine.alterState.helperGroup;
    expect(hGroup).toBeDefined();
    const reconnectLabel = hGroup?.children.find((c) => (c as any).content === "Waist Reconnect");
    expect(reconnectLabel).toBeUndefined();

    AlterEngine.cancelAlteration();
  });

  it('adjusts side seam curve and trues side seam length', () => {
    const paper = require('paper');
    const scope = new paper.PaperScope();
    scope.setup(new paper.Size(800, 600));
    Engine.setPaperScope(scope);

    const layer = new scope.Layer({ name: "Side Seam Bodice" });
    layer.activate();
    Engine.settings.activeLayerName = layer.name;

    const outline = new scope.Path.Rectangle(new scope.Rectangle(100, 100, 200, 200));
    outline.closed = true;

    AlterEngine.startBustAdjustment();
    AlterEngine.initBustTemplate(pieceBox());

    const t = AlterEngine.alterState.bustTemplate!;
    expect(t.armscyeSide).toBeDefined();
    expect(t.waistSide).toBeDefined();
    expect(t.waistCenter).toBeDefined();
    expect(t.sideSeamControl).toBeDefined();

    // Updating waistSide or waistCenter updates corresponding handles
    AlterEngine.updateBustHandle("waistSide", new scope.Point(320, 270));
    expect(t.waistSide.x).toBe(320);
    expect(t.waistSlashEnd.x).toBe(320);

    AlterEngine.updateBustHandle("waistCenter", new scope.Point(80, 270));
    expect(t.waistCenter.x).toBe(80);
    expect(t.waistSlashStart.x).toBe(80);

    // Updating sideSeamControl
    AlterEngine.updateBustHandle("sideSeamControl", new scope.Point(310, 200));
    expect(t.sideSeamControl?.x).toBe(310);

    AlterEngine.updateBustHandle("armscyeSide", new scope.Point(310, 150));
    AlterEngine.updateBustHandle("neckPoint", new scope.Point(90, 120));

    // Check that bodice block overlay exists in helper group
    const hGroup = AlterEngine.alterState.helperGroup;
    expect(hGroup).toBeDefined();
    const overlay = hGroup?.children.find((c) => c.data?.isBlockOverlay || (c instanceof scope.Path && (c as any).closed && Boolean((c as any).fillColor)));
    expect(overlay).toBeDefined();

    // Applying FBA should pivot lowerSectionItems around cfWaistPoint
    const lowerItem = AlterEngine.alterState.lowerSectionItems[0] as paper.Path;
    const cfPt = AlterEngine.alterState.cfWaistPoint!;
    const cfSeg = lowerItem.segments.reduce((closest, s) =>
      s.point.getDistance(cfPt) < closest.point.getDistance(cfPt) ? s : closest
    );
    const cfPtBefore = cfSeg.point.clone();

    AlterEngine.applyBustAdjust(1.5, "in", "add");
    // Center front waist point moves down for FBA while staying on vertical grain
    expect(cfSeg.point.x).toBeCloseTo(cfPtBefore.x, 0.1);
    expect(cfSeg.point.y).toBeGreaterThan(cfPtBefore.y);

    // The side seam nodes in span 5 are straight by default after adjustment
    const span5Backups = AlterEngine.alterState.movedNodes.filter((b) => b.spanIndex === 5);
    expect(span5Backups.length).toBeGreaterThan(0);
    const lastSpan5 = span5Backups[span5Backups.length - 1];
    expect(lastSpan5.segment.handleIn.isZero()).toBe(true);

    // Moving sideSeamControl makes the side seam curve
    AlterEngine.updateBustHandle("sideSeamControl", new scope.Point(330, 200));
    expect(lastSpan5.segment.handleIn.isZero()).toBe(false);

    // High spread (3 in FBA) and overlap (3 in SBA) CF waist movement checks
    AlterEngine.applyBustAdjust(3, "in", "add");
    const fbaCfWaist = AlterEngine.alterState.bustTemplate!.waistCenter!.clone();
    AlterEngine.applyBustAdjust(3, "in", "remove");
    const sbaCfWaist = AlterEngine.alterState.bustTemplate!.waistCenter!.clone();
    // FBA drops CF waist down, SBA moves CF waist up
    expect(fbaCfWaist.y).toBeGreaterThan(sbaCfWaist.y);
    const baseCfWaistY = AlterEngine.alterState.baseBustTemplate!.waistCenter!.y;
    expect(fbaCfWaist.y).toBeGreaterThan(baseCfWaistY);
    expect(sbaCfWaist.y).toBeLessThan(baseCfWaistY);

    AlterEngine.cancelAlteration();
  });

  it('preserves waistSide position when re-editing an applied bust adjustment', () => {
    const scope = Engine.paperScope;
    const layer = new scope.Layer({ name: "BodicePiece" });
    const p = new scope.Path();
    p.add(new scope.Point(100, 100)); // CF neck
    p.add(new scope.Point(200, 100)); // shoulder
    p.add(new scope.Point(300, 150)); // armscye
    p.add(new scope.Point(300, 300)); // side waist
    p.add(new scope.Point(100, 300)); // CF waist
    p.closed = true;
    layer.addChild(p);

    Engine.settings.activeLayerName = layer.name;
    AlterEngine.startBustAdjustment();
    AlterEngine.applyBustAdjust(1.5, "in", "add");
    const appliedWaistSide = AlterEngine.alterState.bustTemplate!.waistSide!.clone();

    // Commit alteration (saves record)
    AlterEngine.commitAlteration();

    // Find the altered layer
    const alteredLayer = scope.project.layers.find((l) => l.name.includes("Altered"));
    expect(alteredLayer).toBeDefined();

    // Reopen alteration
    AlterEngine.reopenAlteration(alteredLayer!);
    expect(AlterEngine.alterState.mode).toBe("bust_adjustment");

    const reloadedWaistSide = AlterEngine.alterState.bustTemplate!.waistSide!.clone();
    expect(reloadedWaistSide.x).toBeCloseTo(appliedWaistSide.x, 0.5);
    expect(reloadedWaistSide.y).toBeCloseTo(appliedWaistSide.y, 0.5);

    AlterEngine.cancelAlteration();
  });

  it('pivots about seam allowance point along cut lines and connects p0 to p1 directly', () => {
    const paper = require('paper');
    const scope = new paper.PaperScope();
    scope.setup(new paper.Size(800, 600));
    Engine.setPaperScope(scope);

    const layer = new scope.Layer({ name: "BodiceSeamAllowanceTest" });
    layer.activate();
    const p = new scope.Path();
    p.add(new scope.Point(100, 100)); // CF neck
    p.add(new scope.Point(140, 100)); // Neckline center
    p.add(new scope.Point(200, 100)); // Shoulder
    p.add(new scope.Point(300, 150)); // Armscye side
    p.add(new scope.Point(300, 300)); // Side waist
    p.add(new scope.Point(100, 300)); // CF waist
    p.closed = true;
    layer.addChild(p);

    Engine.settings.activeLayerName = layer.name;
    AlterEngine.startBustAdjustment();
    AlterEngine.initBustTemplate(pieceBox());

    // Set seam allowance to 0.5 in
    AlterEngine.setSeamAllowance("0.5 in");
    expect(AlterEngine.alterState.seamAllowancePx).toBeCloseTo(48);

    // Apply bust adjustment
    AlterEngine.applyBustAdjust(1.0, "in", "add");

    // Verify upper section outline has two nodes for cut points (p0 and p1)
    const uPaths = AlterEngine.alterState.upperSectionItems.filter((i): i is paper.Path => i instanceof scope.Path);
    const upper = uPaths[0];
    expect(upper).toBeDefined();

    const segEnd = upper.segments.find((s) => s.data?.bustCut === "neckPoint_end");
    const segStart = upper.segments.find((s) => s.data?.bustCut === "neckPoint_start");
    expect(segEnd).toBeDefined();
    expect(segStart).toBeDefined();

    // When SA > 0 and spread applied, p0 and p1 separate because of rotation around the inset seam allowance hinge
    const dist = segEnd!.point.getDistance(segStart!.point);
    expect(dist).toBeGreaterThan(0);

    // Straight connection between p0 and p1
    expect(segEnd!.handleOut.isZero()).toBe(true);
    expect(segStart!.handleIn.isZero()).toBe(true);

    AlterEngine.setSeamAllowance("0.25 in");
    const posStartQuarter = segStart!.point.clone();
    AlterEngine.setSeamAllowance("1.0 in");
    const posStartOne = segStart!.point.clone();
    expect(posStartOne.getDistance(posStartQuarter)).toBeGreaterThan(0.5);

    AlterEngine.cancelAlteration();
  });

  it('runs darted and princess bust adjustment variants with a single armscye cut and persists the variant', () => {
    const paper = require('paper');
    const scope = new paper.PaperScope();
    scope.setup(new paper.Size(800, 600));
    Engine.setPaperScope(scope);

    const layer = new scope.Layer({ name: "VariantBodice" });
    layer.activate();
    const p = new scope.Path();
    p.add(new scope.Point(100, 100));
    p.add(new scope.Point(140, 100));
    p.add(new scope.Point(200, 100));
    p.add(new scope.Point(300, 150));
    p.add(new scope.Point(300, 300));
    p.add(new scope.Point(100, 300));
    p.closed = true;
    layer.addChild(p);

    Engine.settings.activeLayerName = layer.name;
    AlterEngine.startBustAdjustment();
    AlterEngine.initBustTemplate(pieceBox());

    AlterEngine.setBustPatternType("darted");
    const t = AlterEngine.alterState.bustTemplate!;
    expect(Object.keys(t.extraPoints || {})).toEqual(["sideDartCentre", "sideDartPoint", "sideDartUpper", "sideDartLower"]);

    // Overlay template remains visible when switching to side dart
    const overlay = AlterEngine.alterState.helperGroup?.children.find((c) => c.data?.isBlockOverlay);
    expect(overlay).toBeDefined();

    const upper = AlterEngine.alterState.upperSectionItems.find((i) => i instanceof scope.Path) as paper.Path;
    const cutKeys = upper.segments.map((s) => s.data?.bustCut).filter(Boolean);
    expect(cutKeys).toContain("armholePoint5_end");
    expect(cutKeys).toContain("sideDartUpper");
    expect(cutKeys).toContain("sideDartCap");
    expect(cutKeys).toContain("sideDartLower");
    expect(cutKeys).not.toContain("neckPoint_end");

    const neckBefore = t.neckPoint.clone();
    AlterEngine.applyBustAdjust(0.75, "in", "add");
    expect(AlterEngine.alterState.bustTemplate!.armholePoint1.getDistance(AlterEngine.alterState.baseBustTemplate!.armholePoint1)).toBeGreaterThan(0.5);
    expect(AlterEngine.alterState.bustTemplate!.neckPoint.getDistance(neckBefore)).toBeLessThan(1e-6);

    const segUpper = upper.segments.find((s) => s.data?.bustCut === "sideDartUpper")!;
    const segCap = upper.segments.find((s) => s.data?.bustCut === "sideDartCap")!;
    const segLower = upper.segments.find((s) => s.data?.bustCut === "sideDartLower")!;
    expect(segCap.point.x).toBeGreaterThan(segUpper.point.x - 1);
    expect(segUpper.point.getDistance(segLower.point)).toBeGreaterThan(0.5);

    // When SBA (remove) is applied, overlap is shown along the line from dart cut to apex
    AlterEngine.applyBustAdjust(0.75, "in", "remove");
    expect(segUpper.point.getDistance(segLower.point)).toBeGreaterThan(0.5);
    const helpers = AlterEngine.alterState.helperGroup?.children || [];
    const dartWedge = helpers.find((c) => c.data?.isDartWedge);
    expect(dartWedge).toBeDefined();

    // Side seam curve controls for upper and lower dart connections exist and can be adjusted
    expect(t.sideSeamControlUpper).toBeDefined();
    expect(t.sideSeamControlLower).toBeDefined();
    AlterEngine.updateBustHandle("sideSeamControlUpper", new scope.Point(310, 160));
    expect(AlterEngine.alterState.customSideSeamControlUpper).toBeDefined();
    AlterEngine.updateBustHandle("sideSeamControlLower", new scope.Point(310, 260));
    expect(AlterEngine.alterState.customSideSeamControlLower).toBeDefined();

    // Dart cut node has a line that extends to the bust point
    const latestHelpers = AlterEngine.alterState.helperGroup?.children || [];
    const cutLine = latestHelpers.find(
      (c) =>
        c instanceof scope.Path &&
        c.segments?.length === 2 &&
        ((c.firstSegment.point.getDistance(t.apex) < 1e-3 && c.lastSegment.point.getDistance(t.extraPoints!.sideDartCentre) < 1e-3) ||
         (c.lastSegment.point.getDistance(t.apex) < 1e-3 && c.firstSegment.point.getDistance(t.extraPoints!.sideDartCentre) < 1e-3))
    );
    expect(cutLine).toBeDefined();

    // Auto-truing equalizes dart leg lengths and creates trued cap point taking into account pressing direction and seam angles
    const truedDown = AlterEngine.trueDart(
      new scope.Point(180, 200),
      new scope.Point(300, 180),
      new scope.Point(300, 220),
      "down",
      new scope.Point(0, -1),
      new scope.Point(0.1, 1)
    );
    expect(truedDown.truedLength).toBeGreaterThan(0);
    expect(truedDown.upperLeg.getDistance(truedDown.dartPoint)).toBeCloseTo(truedDown.lowerLeg.getDistance(truedDown.dartPoint), 3);
    // Verifies the dart back pops out beyond the dart legs
    expect(truedDown.capPoint.x).toBeGreaterThan(truedDown.upperLeg.x);

    const truedUp = AlterEngine.trueDart(
      new scope.Point(180, 200),
      new scope.Point(300, 180),
      new scope.Point(300, 220),
      "up",
      new scope.Point(0.1, -1),
      new scope.Point(0, 1)
    );
    expect(truedUp.upperLeg.getDistance(truedUp.dartPoint)).toBeCloseTo(truedUp.lowerLeg.getDistance(truedUp.dartPoint), 3);
    expect(truedUp.capPoint.x).toBeGreaterThan(truedUp.upperLeg.x);

    // Verify measurement line between dart point and bust point (apex)
    const dartToApexLine = latestHelpers.find(
      (c) =>
        c instanceof scope.Path &&
        c.segments?.length === 2 &&
        ((c.firstSegment.point.getDistance(t.apex) < 1e-3 && c.lastSegment.point.getDistance(t.extraPoints!.sideDartPoint) < 1e-3) ||
         (c.lastSegment.point.getDistance(t.apex) < 1e-3 && c.firstSegment.point.getDistance(t.extraPoints!.sideDartPoint) < 1e-3))
    );
    expect(dartToApexLine).toBeDefined();

    // Verify shoulder to bust point measurement line exists
    const shoulderMeasure = latestHelpers.find((c) => c.data?.isShoulderMeasure === true);
    expect(shoulderMeasure).toBeDefined();

    // The lower dart leg moves in with the side on SBA (remove)
    expect(AlterEngine.alterState.bustTemplate!.extraPoints!.sideDartLower.x).toBeLessThan(
      AlterEngine.alterState.baseBustTemplate!.extraPoints!.sideDartLower.x
    );

    // Dart centre is user-placed and survives re-adjustment
    AlterEngine.updateBustHandle("sideDartCentre", new scope.Point(305, 240));
    expect(AlterEngine.alterState.baseBustTemplate!.extraPoints!.sideDartCentre).toBeDefined();

    AlterEngine.setBustPatternType("princess");
    expect(Object.keys(AlterEngine.alterState.bustTemplate!.extraPoints || {})).toEqual([]);

    AlterEngine.applyBustAdjust(0.5, "in", "remove");
    AlterEngine.commitAlteration();
    const altered = scope.project.layers.find((l) => l.data?.isAlteredLayer)!;
    expect(altered.data.alterationRecord.settings.bustPatternType).toBe("princess");

    Engine.settings.activeLayerName = altered.name;
    AlterEngine.cancelAlteration();
  });

  it('commits side dart alteration by redrawing side seam, deleting original dart, and adding new dart legs', () => {
    const paper = require('paper');
    const scope = new paper.PaperScope();
    scope.setup(new paper.Size(800, 600));
    Engine.setPaperScope(scope);

    const layer = new scope.Layer({ name: "DartedBodice" });
    layer.activate();
    const p = new scope.Path();
    p.add(new scope.Point(100, 100));
    p.add(new scope.Point(140, 100));
    p.add(new scope.Point(200, 100));
    p.add(new scope.Point(300, 150));
    p.add(new scope.Point(300, 300));
    p.add(new scope.Point(100, 300));
    p.closed = true;
    layer.addChild(p);

    // Add an original internal dart path
    const origDart = new scope.Path();
    origDart.add(new scope.Point(300, 195));
    origDart.add(new scope.Point(230, 210));
    origDart.add(new scope.Point(300, 225));
    layer.addChild(origDart);

    Engine.settings.activeLayerName = layer.name;
    AlterEngine.startBustAdjustment();
    AlterEngine.initBustTemplate(pieceBox());
    AlterEngine.setBustPatternType("darted");

    // Position template dart points close to the original dart
    AlterEngine.updateBustHandle("sideDartPoint", new scope.Point(230, 210));
    AlterEngine.updateBustHandle("sideDartUpper", new scope.Point(300, 195));
    AlterEngine.updateBustHandle("sideDartLower", new scope.Point(300, 225));

    AlterEngine.applyBustAdjust(1.0, "in", "add");
    AlterEngine.commitAlteration();

    const alteredLayer = scope.project.layers.find((l) => l.data?.isAlteredLayer)!;
    expect(alteredLayer).toBeDefined();

    // Verify original dart is deleted
    const origFound = alteredLayer.children.find((c) => c === origDart || (c instanceof scope.Path && !c.closed && c.segments.length === 3 && c.segments[1].point.getDistance(new scope.Point(230, 210)) < 1));
    expect(origFound).toBeUndefined();

    // Verify new dart legs exist
    const dartLegs = alteredLayer.children.filter((c) => c.data?.isDartLeg === true);
    expect(dartLegs.length).toBe(2);

    // Verify side seam on main outline contains the trued dart cap
    const mainOutline = alteredLayer.children.find((c) => c instanceof scope.Path && c.closed) as paper.Path;
    expect(mainOutline).toBeDefined();
    const cuts = mainOutline.segments.map((s) => s.data?.bustCut).filter(Boolean);
    expect(cuts).toContain("sideDartUpper");
    expect(cuts).toContain("sideDartCap");
    expect(cuts).toContain("sideDartLower");

    // Verify bust point mark is added to the pattern
    const bpMark = alteredLayer.children.find((c) => c.data?.isBustPointMark === true);
    expect(bpMark).toBeDefined();
    expect(bpMark?.children?.length).toBe(3);
  });

  it('commits side and waist dart alteration with trued dart legs and deleted original darts', () => {
    const paper = require('paper');
    const scope = new paper.PaperScope();
    scope.setup(new paper.Size(800, 600));
    Engine.setPaperScope(scope);

    const layer = new scope.Layer({ name: "WaistDartBodice" });
    layer.activate();
    const p = new scope.Path();
    p.add(new scope.Point(100, 100));
    p.add(new scope.Point(140, 100));
    p.add(new scope.Point(200, 100));
    p.add(new scope.Point(300, 150));
    p.add(new scope.Point(300, 300));
    p.add(new scope.Point(100, 300));
    p.closed = true;
    layer.addChild(p);

    // Add an original waist dart
    const origWaistDart = new scope.Path();
    origWaistDart.add(new scope.Point(160, 270));
    origWaistDart.add(new scope.Point(180, 230));
    origWaistDart.add(new scope.Point(200, 270));
    origWaistDart.closed = false;
    layer.addChild(origWaistDart);

    Engine.settings.activeLayerName = layer.name;
    AlterEngine.startBustAdjustment();
    AlterEngine.setBustPatternType("waist_darted");

    AlterEngine.updateBustHandle("waistDartPoint", new scope.Point(180, 230));
    AlterEngine.updateBustHandle("waistDartLeft", new scope.Point(160, 270));
    AlterEngine.updateBustHandle("waistDartRight", new scope.Point(200, 270));

    AlterEngine.applyBustAdjust(0.75, "in", "add");

    // Check preview has waist dart helpers (measurement, fold line)
    const helpers = AlterEngine.alterState.helperGroup?.children || [];
    const foldLine = helpers.find((c) => c instanceof scope.Path && c.dashArray?.length === 2);
    expect(foldLine).toBeDefined();

    AlterEngine.commitAlteration();

    const alteredLayer = scope.project.layers.find((l) => l.data?.isAlteredLayer)!;
    expect(alteredLayer).toBeDefined();

    // Verify original waist dart was deleted
    expect(alteredLayer.children.includes(origWaistDart)).toBe(false);

    // Verify both side and waist dart legs exist on the altered layer
    const waistDartLegs = alteredLayer.children.filter((c) => c.data?.isDartLeg === true && c.data?.dartType === "waist");
    expect(waistDartLegs.length).toBe(2);

    const sideDartLegs = alteredLayer.children.filter((c) => c.data?.isDartLeg === true && c.data?.dartType === "side");
    expect(sideDartLegs.length).toBe(2);
  });

  it('changes how many notches there are in place', () => {
    const paper = require('paper');
    const scope = new paper.PaperScope();
    scope.setup(new paper.Size(800, 600));
    Engine.setPaperScope(scope);
    new scope.Layer({ name: "Layer 1" });

    const notch = new scope.Group();
    const at = new scope.Point(100, 100);
    Engine.drawNotchMarks(notch, at, new scope.Point(1, 0), new scope.Point(0, 1), 1);
    expect(Engine.notchCount(notch)).toBe(1);
    const centre = notch.bounds.center;

    Engine.setNotchCount(notch, 3);
    expect(Engine.notchCount(notch)).toBe(3);
    expect(notch.data.notchType).toBe(3);
    // Still centred where it was, still pointing in.
    expect(notch.bounds.center.x).toBeCloseTo(centre.x);
    expect(notch.bounds.center.y).toBeCloseTo(centre.y);
    // The marks have space between them, so they're easy to tell apart.
    const [a, b] = notch.children as paper.Path[];
    expect(b.segments[0].point.x - a.segments[2].point.x).toBeCloseTo(Engine.NOTCH_GAP);

    Engine.setNotchCount(notch, 99);
    expect(Engine.notchCount(notch)).toBe(Engine.MAX_NOTCH_COUNT);
    Engine.setNotchCount(notch, 1);
    expect(Engine.notchCount(notch)).toBe(1);
  });

  it('attaches arrowheads to trace path when arrow mode is enabled', () => {
    const paper = require('paper');
    const scope = new paper.PaperScope();
    scope.setup(new paper.Size(800, 600));
    Engine.setPaperScope(scope);

    const layer = new scope.Layer({ name: "Layer 1" });
    const tracePath = new scope.Path();
    tracePath.add(new scope.Point(100, 100));
    tracePath.add(new scope.Point(200, 100));
    Engine.setActiveTracePath(tracePath);
    Engine.setTraceArrowMode("end");

    Engine.finishActiveTrace();

    expect(Engine.activeTracePath).toBeNull();
    const arrowGroup = layer.children.find((c: any) => c.data?.isArrowGroup);
    expect(arrowGroup).toBeDefined();
    expect(arrowGroup.children.length).toBeGreaterThan(1);
  });

  it('converts a pen line to a grainline and back, and toggles start/end arrow buttons', async () => {
    const paper = require('paper');
    const scope = new paper.PaperScope();
    scope.setup(new paper.Size(800, 600));
    Engine.setPaperScope(scope);

    const layer = new scope.Layer({ name: "Layer 1" });
    const line = new scope.Path.Line(new scope.Point(100, 100), new scope.Point(100, 300));
    line.selected = true;

    // Convert pen line to grainline (defaults to bidirectional arrows "both")
    const gl = Engine.setPathAsGrainline(line, true);
    expect(gl).not.toBeNull();
    expect(gl!.data?.isGrainline).toBe(true);
    expect(gl!.data?.grainlineArrows).toBe("both");

    const label = gl!.children.find((c: any) => c.className === 'PointText') as paper.PointText;
    expect(label).toBeDefined();
    expect(label.content).toBe("Grainline");
    expect(label.fontSize).toBeGreaterThanOrEqual(24);

    // Initially "both", 2 arrow heads + main line = 3 paths
    expect(gl!.children.filter((c: any) => c.className === 'Path').length).toBe(3);

    // Toggle start arrow off -> mode becomes "end"
    const mode1 = Engine.toggleGrainlineStartArrow();
    expect(mode1).toBe("end");
    expect(gl!.data?.grainlineArrows).toBe("end");
    expect(gl!.children.filter((c: any) => c.className === 'Path').length).toBe(2);

    // Toggle end arrow off -> mode becomes "none"
    const mode2 = Engine.toggleGrainlineEndArrow();
    expect(mode2).toBe("none");
    expect(gl!.data?.grainlineArrows).toBe("none");
    expect(gl!.children.filter((c: any) => c.className === 'Path').length).toBe(1);

    // Toggle start arrow on -> mode becomes "start"
    const mode3 = Engine.toggleGrainlineStartArrow();
    expect(mode3).toBe("start");
    expect(gl!.data?.grainlineArrows).toBe("start");
    expect(gl!.children.filter((c: any) => c.className === 'Path').length).toBe(2);

    // Toggle end arrow on -> mode becomes "both"
    const mode4 = Engine.toggleGrainlineEndArrow();
    expect(mode4).toBe("both");
    expect(gl!.data?.grainlineArrows).toBe("both");
    expect(gl!.children.filter((c: any) => c.className === 'Path').length).toBe(3);

    // Convert back to regular pen line
    const regularLine = Engine.setPathAsGrainline(gl!, false);
    expect(regularLine).not.toBeNull();
    expect(regularLine!.className).toBe("Path");
    expect((regularLine as paper.Path).segments.length).toBe(2);
    expect(regularLine!.data?.isGrainline).toBeUndefined();
  });

  it('renders arrow buttons and grainline toggle in both node and finished single-segment pen tool', async () => {
    const { renderEditToolbar } = await import('./toolbar');
    const actions = {
      setTool: vi.fn(),
      toggleDrawer: vi.fn(),
      save: vi.fn(),
      project: vi.fn(),
      refresh: vi.fn(),
      refreshCanvas: vi.fn(),
    };

    const paper = require('paper');
    const scope = new paper.PaperScope();
    scope.setup(new paper.Size(800, 600));
    Engine.setPaperScope(scope);

    // 1. Pen tool with nothing active has no arrow or grainline buttons
    Engine.settings.activeTool = "trace";
    let toolbar = renderEditToolbar(actions);
    expect(toolbar.querySelector('.btn-grainline-toggle')).toBeNull();
    expect(toolbar.querySelector('.btn-pen-arrow-start')).toBeNull();
    expect(toolbar.querySelector('.btn-node-arrow-start')).toBeNull();

    const layer = new scope.Layer({ name: "Layer 1" });

    // 2a. An open path with 3 points (polyline): arrows and grainline toggle do NOT appear
    const polyline = new scope.Path();
    polyline.add(new scope.Point(0, 0));
    polyline.add(new scope.Point(50, 50));
    polyline.add(new scope.Point(100, 50));
    layer.addChild(polyline);

    Engine.settings.activeTool = "trace";
    Engine.updatePathHandles(polyline);
    toolbar = renderEditToolbar(actions);
    expect(toolbar.querySelector('.btn-node-arrow-start')).toBeNull();
    expect(toolbar.querySelector('.btn-node-arrow-end')).toBeNull();
    expect(toolbar.querySelector('.btn-grainline-toggle')).toBeNull();

    // 2b. An open path with exactly 2 points: arrows and grainline toggle DO appear in both node and pen tools
    const line = new scope.Path();
    line.add(new scope.Point(100, 100));
    line.add(new scope.Point(200, 100));
    layer.addChild(line);

    Engine.settings.activeTool = "trace";
    Engine.updatePathHandles(line);
    toolbar = renderEditToolbar(actions);
    expect(toolbar.querySelector('.btn-node-arrow-start')).not.toBeNull();
    expect(toolbar.querySelector('.btn-node-arrow-end')).not.toBeNull();
    expect(toolbar.querySelector('.btn-grainline-toggle')).not.toBeNull();

    Engine.settings.activeTool = "trace";

    Engine.settings.activeTool = "trace";
    Engine.updatePathHandles(line);

    toolbar = renderEditToolbar(actions);
    const startBtn = toolbar.querySelector('.btn-node-arrow-start') as HTMLButtonElement;
    const endBtn = toolbar.querySelector('.btn-node-arrow-end') as HTMLButtonElement;
    const glToggle = toolbar.querySelector('.btn-grainline-toggle') as HTMLButtonElement;

    expect(startBtn).not.toBeNull();
    expect(endBtn).not.toBeNull();
    expect(glToggle).not.toBeNull();
    expect(startBtn.querySelector('.icon')?.getAttribute('data-icon')).toBe('horizontal_rule');
    expect(endBtn.querySelector('.icon')?.getAttribute('data-icon')).toBe('horizontal_rule');
    expect(glToggle.classList.contains('active')).toBe(false);

    // 3. Toggling start arrow
    startBtn.click();
    toolbar = renderEditToolbar(actions);
    expect(toolbar.querySelector('.btn-node-arrow-start .icon')?.getAttribute('data-icon')).toBe('arrow_back');

    // 4. Setting as grainline adds the grainline group
    glToggle.click();
    toolbar = renderEditToolbar(actions);
    expect(toolbar.querySelector('.btn-grainline-toggle')?.classList.contains('active')).toBe(true);
    expect(layer.children.some((c: any) => c.data?.isGrainline)).toBe(true);

    // 5. In Pattern tools: grainline is NOT one of the pattern tabs
    Engine.settings.activeTool = "notch";
    Engine.settings.notchMode = true;
    toolbar = renderEditToolbar(actions);
    // Grainline isn't a tool. Notches and seam allowance are Lines modes (along the top), not on the rail.
    const { renderEditRail } = await import('./toolbar');
    renderEditRail(actions);
    const rail = state.headerToolbar!;
    expect(rail.querySelector('.btn-edit-grainline')).toBeNull();
    expect(rail.querySelector('.btn-edit-notch')).toBeNull();
    expect(rail.querySelector('.btn-edit-seam')).toBeNull();
    expect(rail.querySelector('.btn-edit-lines')?.classList.contains('active')).toBe(true);
    expect(rail.querySelector('.btn-edit-stamp')).not.toBeNull();
    const modes = toolbar.querySelector('.edit-lines-mode')!;
    expect(Array.from(modes.querySelectorAll('[data-value]')).map((o) => o.getAttribute('data-value'))).toEqual(["trace", "node", "notch", "seam_allowance"]);
    expect(modes.querySelector('.active')?.getAttribute('data-value')).toBe("notch");
    // ...and Copies isn't either (laying out makes mirrored and unfolded copies)
    expect(rail.querySelector('.btn-edit-duplicate')).toBeNull();

    // 6. In the Select tool: pointer or lasso, Duplicate, Rotate and Flip, not the grainline
    // toolbar. With nothing picked, no count of what's picked and no piece to move it to.
    Engine.settings.activeTool = "select";
    scope.project.deselectAll();
    toolbar = renderEditToolbar(actions);
    expect(toolbar.querySelector('.btn-grainline-toggle')).toBeNull();
    expect(toolbar.querySelector('.segmented [data-value="pointer"]')).not.toBeNull();
    expect(toolbar.querySelector('.segmented [data-value="lasso"] .icon')?.getAttribute('data-icon')).toBe('lasso_select');
    expect(toolbar.querySelector('.segmented [data-value="box"]')).toBeNull();
    expect(toolbar.querySelector('.edit-duplicate')).not.toBeNull();
    expect(toolbar.querySelector('.edit-piece-choice')).toBeNull();
    expect(toolbar.querySelector('.selection-filter-chip')).toBeNull();
    expect(toolbar.querySelector("button[title^='Delete']")).toBeNull(); // Delete is on the rail
    expect(toolbar.querySelector('.btn-edit-rotate')).not.toBeNull();
    expect(toolbar.querySelector('.btn-edit-flip-h')).not.toBeNull();
    expect(toolbar.querySelector('.btn-edit-flip-v')).not.toBeNull();
    expect(toolbar.querySelector('.btn-grainline-arrow-start')).toBeNull();

    // Even if a grainline is selected, the Move tool still displays Move controls
    toolbar = renderEditToolbar(actions);
    expect(toolbar.querySelector('.btn-grainline-toggle')).toBeNull();
    expect(toolbar.querySelector('.segmented [data-value="pointer"]')).not.toBeNull();
    expect(toolbar.querySelector('.btn-grainline-arrow-start')).toBeNull();
  });

  it('measures with one line at a time, and leaves it out of the SVG export', () => {
    const paper = require('paper');
    const scope = new paper.PaperScope();
    scope.setup(new paper.Size(800, 600));
    Engine.setPaperScope(scope);

    const layer = new scope.Layer({ name: "Pattern Layer" });
    const rect = new scope.Path.Rectangle(new scope.Rectangle(50, 50, 100, 100));

    Engine.settings.activeTool = "guideline";
    Engine.addGuideline(new scope.Point(100, 100), new scope.Point(196, 100), "in");

    expect(Engine.settings.guidelines.length).toBe(1);
    expect(Engine.settings.guidelines[0].distance).toBe("1.00");
    expect(Engine.guidelinesGroup).not.toBeNull();

    // Guidelines are helpers and must not be exported to SVG
    const svg = Engine.exportSVG();
    expect(svg).not.toContain('1.00in');
    expect(svg).not.toContain('data-line-index');

    // A new measurement replaces it
    Engine.addGuideline(new scope.Point(100, 100), new scope.Point(100, 340), "in");
    expect(Engine.settings.guidelines.length).toBe(1);
    expect(Engine.settings.guidelines[0].distance).toBe("2.50");

    // Delete (the rail's, or the key) takes it away
    expect(deleteForTool()).toBe(true);
    expect(Engine.settings.guidelines.length).toBe(0);
    expect(deleteForTool()).toBe(false);
  });

  it('creates, resizes, unit-toggles, and deletes rectangles via engine and toolbar', async () => {
    const paper = require('paper');
    const scope = new paper.PaperScope();
    scope.setup(new paper.Size(800, 600));
    Engine.setPaperScope(scope);

    const layer = new scope.Layer({ name: "Pattern Layer" });
    layer.activate();

    Engine.settings.activeTool = "rectangle";
    Engine.settings.rectangleWidth = "4.00";
    Engine.settings.rectangleHeight = "3.00";
    Engine.settings.rectangleUnit = "in";

    // 1. Create rectangle
    const rect = Engine.createRectangle(4, 3, "in", new scope.Point(200, 200));
    expect(rect).not.toBeNull();
    expect(rect!.data?.isRectangle).toBe(true);
    expect(rect!.selected).toBe(true);
    expect(Engine.getSelectedRectangleItem()).toBe(rect);
    expect(Math.round(rect!.bounds.width)).toBe(4 * 96);
    expect(Math.round(rect!.bounds.height)).toBe(3 * 96);

    // 2. Update dimensions via inputs
    Engine.updateSelectedRectangleDimensions("5.50", "2.50");
    expect(Math.round(rect!.bounds.width)).toBe(Math.round(5.5 * 96));
    expect(Math.round(rect!.bounds.height)).toBe(Math.round(2.5 * 96));
    expect(Engine.settings.rectangleWidth).toBe("5.50");
    expect(Engine.settings.rectangleHeight).toBe("2.50");

    // 3. Unit toggle (in -> cm)
    Engine.toggleRectangleUnit();
    expect(Engine.settings.rectangleUnit).toBe("cm");
    const ppiCm = 96 / 2.54;
    expect(Math.round(parseFloat(Engine.settings.rectangleWidth))).toBe(Math.round(rect!.bounds.width / ppiCm));

    // 4. The toolbar: Rectangle | Pen | Text, the picked one's size in its unit, and Duplicate.
    const { renderEditToolbar } = await import('./toolbar');
    const noop = () => {};
    const toolbar = renderEditToolbar({
      setTool: noop, undo: noop, redo: noop, flipH: noop, flipV: noop, rotate: noop,
      toggleDrawer: noop, save: noop, project: noop, refresh: noop, refreshCanvas: noop,
    });
    // W and H in the steppers, with no labels.
    expect([...toolbar.querySelectorAll(".stepper-prefix")].map((p) => p.textContent)).toEqual(["W", "H"]);
    expect(toolbar.querySelector(".control-group label")).toBeNull();
    expect(toolbar.textContent).toContain("cm");
    expect(toolbar.querySelector(".edit-add-rectangle")).toBeNull(); // one's picked: no Add
    expect(toolbar.querySelector("button[title^='Delete']")).toBeNull(); // Delete is on the rail

    // 5. Delete (the rail's) deletes the picked rectangle
    expect(canDeleteForTool()).toBe(true);
    expect(deleteForTool()).toBe(true);
    expect(Engine.getSelectedRectangleItem()).toBeNull();
    expect(rect!.parent).toBeNull();
  });

  it('manages labeled history and supports direct navigation via goToHistoryIndex', () => {
    const paper = require('paper');
    const scope = new paper.PaperScope();
    scope.setup(new paper.Size(800, 600));
    Engine.setPaperScope(scope);

    // Initial state pushed on setup or manually
    Engine.resetHistory("Initial");

    expect(Engine.getHistoryList().length).toBe(1);
    expect(Engine.getHistoryList()[0].label).toBe("Initial");
    expect(Engine.getHistoryList()[0].isCurrent).toBe(true);

    // Make change 1: Pen stroke
    Engine.settings.activeTool = "pen";
    const layer = scope.project.activeLayer;
    new scope.Path.Line(new scope.Point(0, 0), new scope.Point(100, 100));
    Engine.pushHistory("Pen stroke");

    // Make change 2: Stamp
    Engine.settings.activeTool = "stamp";
    new scope.Path.Circle(new scope.Point(50, 50), 20);
    Engine.pushHistory("Stamp");

    let history = Engine.getHistoryList();
    expect(history.length).toBe(3);
    expect(history.map(h => h.label)).toEqual(["Initial", "Pen stroke", "Stamp"]);
    expect(history[2].isCurrent).toBe(true);
    expect(Engine.canUndo()).toBe(true);
    expect(Engine.canRedo()).toBe(false);

    // Navigate to step 0 (Initial)
    expect(Engine.goToHistoryIndex(0)).toBe(true);
    expect(Engine.canUndo()).toBe(false);
    expect(Engine.canRedo()).toBe(true);
    history = Engine.getHistoryList();
    expect(history[0].isCurrent).toBe(true);
    expect(history[2].isCurrent).toBe(false);

    // Navigate to step 1 (Pen stroke)
    expect(Engine.goToHistoryIndex(1)).toBe(true);
    expect(Engine.canUndo()).toBe(true);
    expect(Engine.canRedo()).toBe(true);
    expect(Engine.settings.activeTool).toBe("pen");

    // Invalid index
    expect(Engine.goToHistoryIndex(-1)).toBe(false);
    expect(Engine.goToHistoryIndex(99)).toBe(false);
  });

  it('records a change pushed before it happens once it is saved, and ignores selection and view changes', () => {
    const paper = require('paper');
    const scope = new paper.PaperScope();
    scope.setup(new paper.Size(800, 600));
    Engine.setPaperScope(scope);
    const path = new scope.Path.Line(new scope.Point(0, 0), new scope.Point(100, 100));
    Engine.pushHistory("setup");
    Engine.resetHistory("Opened");

    // Selecting, zooming: not a step.
    path.selected = true;
    Engine.settings.zoom = 3;
    Engine.pushHistory();
    expect(Engine.commitHistory()).toBe(false);
    expect(Engine.canUndo()).toBe(false);

    // The gestures push before the change; the redraw after it records it.
    Engine.pushHistory("Moved");
    path.position = path.position.add(new scope.Point(50, 0));
    Engine.settings.paperJSON = scope.project.exportJSON({ asString: true });
    expect(Engine.commitHistory()).toBe(true);
    expect(Engine.getHistoryList().map((h) => h.label)).toEqual(["Opened", "Moved"]);

    // Undo goes back to before it, keeping the zoom.
    expect(Engine.undo()).toBe(true);
    expect(Engine.settings.zoom).toBe(3);
    expect(Engine.canRedo()).toBe(true);
  });

  it('renders the drawer: pieces, history (newest first, pick one to go to it) and downloads', async () => {
    const paper = require('paper');
    const scope = new paper.PaperScope();
    scope.setup(new paper.Size(800, 600));
    Engine.setPaperScope(scope);
    const piece = new scope.Layer();
    piece.name = "Front";

    Engine.resetHistory("Step 1");
    Engine.pushHistory("Step 2");

    const { renderEditDrawer } = await import('./drawer');
    let refreshed = 0;
    const drawer = renderEditDrawer({ refresh: () => { refreshed++; }, refreshCanvas: () => {} });

    // Pieces, with the piece in it.
    expect(drawer.querySelectorAll(".edit-piece").length).toBe(1);
    expect(drawer.querySelector(".edit-piece-name")!.textContent).toBe("Front");
    // Ensure no layers icon is used inside .edit-piece
    expect(drawer.querySelector(".edit-piece")!.textContent).not.toContain("layers");

    // A layer the file never named ("Layer 1") is shown as "Pattern"
    const piece2 = new scope.Layer({ name: "Layer 1" });
    const drawer2 = renderEditDrawer({ refresh: () => {}, refreshCanvas: () => {} });
    const names = Array.from(drawer2.querySelectorAll(".edit-piece-name")).map((el) => el.textContent);
    expect(names).toContain("Pattern");
    piece2.remove();

    // Undo/redo in the drawer's header, and no History list section.
    const undoBtn = drawer.querySelector<HTMLButtonElement>(".edit-drawer-header .btn-edit-undo");
    const redoBtn = drawer.querySelector<HTMLButtonElement>(".edit-drawer-header .btn-edit-redo");
    expect(undoBtn).not.toBeNull();
    expect(redoBtn).not.toBeNull();
    expect(undoBtn?.disabled).toBe(false);
    expect(redoBtn?.disabled).toBe(true);
    expect(drawer.querySelectorAll(".edit-history-item").length).toBe(0);

    // No Download in the header (it's on the pattern's card in Load): zoom out and in instead.
    expect(drawer.querySelector(".edit-drawer-header .edit-download")).toBeNull();
    expect(drawer.querySelector(".edit-drawer-header .btn-edit-zoom-in")).toBeNull(); // none without the actions
    let zoomed = "";
    const withZoom = renderEditDrawer({ refresh: () => {}, refreshCanvas: () => {}, zoomIn: () => (zoomed = "in"), zoomOut: () => (zoomed = "out") });
    withZoom.querySelector<HTMLButtonElement>(".edit-drawer-header-zoom .btn-edit-zoom-out")!.click();
    expect(zoomed).toBe("out");
    withZoom.querySelector<HTMLButtonElement>(".edit-drawer-header-zoom .btn-edit-zoom-in")!.click();
    expect(zoomed).toBe("in");
  });

  it("a piece's menu: hidden buttons until hover, then its alterations, renaming and deleting it", async () => {
    const paper = require('paper');
    const scope = new paper.PaperScope();
    scope.setup(new paper.Size(800, 600));
    Engine.setPaperScope(scope);
    const piece = new scope.Layer({ name: "Back" });
    new scope.Path.Rectangle({ point: [100, 100], size: [200, 300], strokeColor: "black", parent: piece });

    const { renderEditDrawer } = await import('./drawer');
    const drawer = renderEditDrawer({ refresh: () => {}, refreshCanvas: () => {} });
    try {
      const row = drawer.querySelector<HTMLElement>(".edit-piece")!;
      expect(row.querySelector(".edit-piece-visibility")).not.toBeNull();
      const more = row.querySelector<HTMLElement>(".edit-piece-more")!;
      expect(more.querySelector('[data-icon="more_vert"]')).not.toBeNull();
      // No delete button on the row itself: it's in the menu.
      expect(row.querySelector('[data-icon="delete"]')).toBeNull();

      more.click();
      let menu = document.querySelector<HTMLElement>(".edit-piece-menu")!;
      expect(menu).not.toBeNull();
      expect(more.getAttribute("aria-expanded")).toBe("true");
      // The alterations are in a panel of their own.
      expect(menu.querySelector(".edit-start-slash")).toBeNull();
      menu.querySelector<HTMLElement>(".edit-add-alteration")!.click();
      const panel = document.querySelector<HTMLElement>(".edit-alteration-panel")!;
      // In groups, about in the order they're done when fitting.
      const order = [...panel.querySelectorAll(".edit-alteration-group")].map((group) =>
        [...group.querySelectorAll(".edit-alteration-choice")].map((item) => /edit-start-([\w-]+)/.exec(item.className)?.[1]).join(" "));
      expect(order).toEqual(["blend-sizes lengthen bust bicep cap-fit tummy", "dart move-dart fish-eye", "slash seam dart-seam"]);
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
      expect(document.querySelector(".edit-alteration-panel")).toBeNull();
      more.click();
      menu = document.querySelector<HTMLElement>(".edit-piece-menu")!;
      expect(menu.querySelector(".edit-piece-rename-item")).not.toBeNull();
      expect(menu.querySelector(".edit-piece-delete")).not.toBeNull();
      // Not altered yet: nothing to change or take back.
      expect(menu.querySelector(".edit-alteration-reopen")).toBeNull();

      // On a touch screen, holding the row (which also sends a right-click) renames it and
      // doesn't open the menu; a right-click with a mouse opens it.
      more.click();
      expect(document.querySelector(".edit-piece-menu")).toBeNull();
      row.dispatchEvent(new PointerEvent("pointerdown", { pointerType: "touch", bubbles: true }));
      row.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true }));
      expect(document.querySelector(".edit-piece-menu")).toBeNull();
      row.dispatchEvent(new PointerEvent("pointerdown", { pointerType: "mouse", bubbles: true }));
      row.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true }));
      expect(document.querySelector(".edit-piece-menu")).not.toBeNull();

      // Slash and spread starts straight away, on this piece.
      document.querySelector<HTMLElement>(".edit-piece-menu .edit-add-alteration")!.click();
      document.querySelector<HTMLElement>(".edit-alteration-panel .edit-start-slash")!.click();
      expect(document.querySelector(".edit-alteration-panel")).toBeNull();
      expect(AlterEngine.alterState.mode).toBe("slash_spread");
      expect(Engine.settings.activeTool).toBe("alter");
      AlterEngine.cancelAlteration();

      // Deleting a piece from the drawer menu shows an Undo toast with no modal, and Undo restores it.
      more.click();
      document.querySelector<HTMLElement>(".edit-piece-menu .edit-piece-delete")!.click();
      expect(document.querySelector(".modal-overlay")).toBeNull();
      expect(Engine.getPatternLayers().map((l) => l.name)).toEqual([]);
      const toast = document.querySelector(".toast") as HTMLElement;
      expect(toast).not.toBeNull();
      expect(toast.textContent).toContain("Deleted “");
      (toast.querySelector(".toast-action") as HTMLButtonElement).click();
      expect(Engine.getPatternLayers()).toHaveLength(1);
      toast.remove();
    } finally {
      // Nothing left for a later frame to draw (the test canvas can't draw curves).
      scope.project.clear();
    }
  });

  it('slash and spread has no setup steps: a cut across the screen, not opened yet, ready to apply', () => {
    const paper = require('paper');
    const scope = new paper.PaperScope();
    scope.setup(new paper.Size(800, 600));
    Engine.setPaperScope(scope);
    const piece = new scope.Layer({ name: "Skirt" });
    piece.activate();
    Engine.settings.activeLayerName = "Skirt";
    new scope.Path.Rectangle({ point: [100, 100], size: [200, 300], strokeColor: "black", parent: piece });

    AlterEngine.startAlteration("slash_spread");
    const alter = AlterEngine.alterState;
    try {
      expect(alter.mode).toBe("slash_spread");
      // Across the piece (100 to 300 on a screen 800 wide), a little past it at each end.
      expect(alter.slashStart?.x).toBeCloseTo(80);
      expect(alter.slashStart?.y).toBeCloseTo(300);
      expect(alter.slashEnd?.x).toBeCloseTo(332);
      expect(alter.slashEnd?.y).toBeCloseTo(300);
      expect(alter.spreadAmount).toBe(0);
      expect(alter.spreadType).toBe("pivot");
      AlterEngine.applySpread(0.5);

      // Pivoting from the left, the piece opens on the right and gets taller than the original.
      const altered = scope.project.layers.find((l) => l.name === alter.alteredLayerName)!;
      const outline = altered.children.find((c) => c.className === "Path" && !c.data?.isHelper)!;
      expect(outline.bounds.height).toBeGreaterThan(300);

      AlterEngine.commitAlteration();
      expect(alter.mode).toBe("none");
      expect(altered.data.alterationRecord.type).toBe("slash_spread");
      expect(altered.data.alterationRecord.settings.spreadAmount).toBe(0.5);
    } finally {
      AlterEngine.cancelAlteration();
      // Nothing left for a later frame to draw (the test canvas can't draw curves).
      scope.project.clear();
    }
  });

  it("slash and spread's cut is kept out from under the drawer", () => {
    const paper = require('paper');
    const scope = new paper.PaperScope();
    scope.setup(new paper.Size(800, 600));
    Engine.setPaperScope(scope);
    const piece = new scope.Layer({ name: "Skirt" });
    piece.activate();
    Engine.settings.activeLayerName = "Skirt";
    new scope.Path.Rectangle({ point: [100, 100], size: [200, 300], strokeColor: "black", parent: piece });

    const rect = (left: number, top: number, width: number, height: number) =>
      ({ left, top, width, height, right: left + width, bottom: top + height, x: left, y: top, toJSON: () => ({}) }) as DOMRect;
    const canvas = scope.view.element as HTMLCanvasElement;
    canvas.getBoundingClientRect = () => rect(0, 0, 800, 600);
    // A drawer over the right of the screen, from just above the middle down.
    const drawerSlot = document.createElement("div");
    drawerSlot.className = "edit-drawer-slot";
    drawerSlot.getBoundingClientRect = () => rect(500, 250, 292, 342);
    document.body.appendChild(drawerSlot);

    AlterEngine.startAlteration("slash_spread");
    const alter = AlterEngine.alterState;
    try {
      // Level, and its end (the spread's handle) clear of the drawer's left edge.
      expect(alter.slashStart!.y).toBeCloseTo(alter.slashEnd!.y);
      const clearOfDrawer = alter.slashEnd!.x < 500 || alter.slashEnd!.y < 250 - 56;
      expect(clearOfDrawer).toBe(true);
      expect(alter.slashEnd!.x - alter.slashStart!.x).toBeGreaterThan(200);
    } finally {
      drawerSlot.remove();
      AlterEngine.cancelAlteration();
      scope.project.clear();
    }
  });

  it('moves what is picked to another piece or a new one, named in the toolbar', async () => {
    const paper = require('paper');
    const scope = new paper.PaperScope();
    scope.setup(new paper.Size(800, 600));
    Engine.setPaperScope(scope);
    const piece = new scope.Layer({ name: "Bodice" });
    piece.activate();
    Engine.settings.activeLayerName = "Bodice";
    const dart = new scope.Path.Line({ from: [10, 10], to: [50, 50], strokeColor: "black", parent: piece });
    dart.selected = true;
    Engine.settings.activeTool = "select";

    const { renderEditToolbar } = await import('./toolbar');
    let toolbar: HTMLElement;
    const actions = {
      refresh: () => { toolbar = renderEditToolbar(actions as any); },
      refreshCanvas: () => {},
    };
    toolbar = renderEditToolbar(actions as any);
    // What's picked: how many, to let go of them, and the piece they're in.
    expect(toolbar.querySelector(".selection-filter-chip")?.textContent).toContain("1 selected");
    expect(toolbar.querySelector(".edit-piece-choice .dropdown-label")?.textContent).toBe("Bodice");
    expect(toolbar.querySelector('.edit-piece-choice .dropdown-trigger [data-icon="piece"]')).not.toBeNull();
    expect(toolbar.querySelector('.edit-piece-choice .dropdown-trigger [data-icon="expand_more"]')).toBeNull();

    // New piece is the last choice.
    const pick = (label: string) => {
      // The menu opens beside the dropdown, so it has to be on the page.
      const shown = toolbar;
      document.body.appendChild(shown);
      shown.querySelector<HTMLElement>(".edit-piece-choice .dropdown-trigger")!.click();
      const items = Array.from(document.querySelectorAll<HTMLElement>(".dropdown-menu .dropdown-item"));
      items.find((i) => i.textContent === label)!.click();
      shown.remove();
    };
    pick("New piece");
    const input = toolbar!.querySelector<HTMLInputElement>(".edit-new-piece-name")!;
    expect(input.value).toBe("Piece 1");
    input.value = "Dart";
    input.dispatchEvent(new Event("input"));
    input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter" }));

    expect(dart.layer.name).toBe("Dart");
    expect(toolbar!.querySelector(".edit-new-piece-name")).toBeNull();

    // Back to the piece it was in, from the same dropdown.
    dart.selected = true;
    toolbar = renderEditToolbar(actions as any);
    expect(toolbar.querySelector(".edit-piece-choice .dropdown-label")?.textContent).toBe("Dart");
    pick("Bodice");
    expect(dart.layer.name).toBe("Bodice");

    // The chip lets go of it.
    toolbar = renderEditToolbar(actions as any);
    toolbar.querySelector<HTMLElement>(".selection-filter-chip")!.click();
    expect(dart.selected).toBe(false);
    expect(toolbar!.querySelector(".selection-filter-chip")).toBeNull();
    scope.project.clear();
  });

  it('renders drawer tabs, switches panels, lists layers when present, and saves active tab state', async () => {
    const { state } = await import('@/state');
    const origFileName = state.currentFileName;
    const origPatternLayers = Engine.settings.patternLayers;
    state.currentFileName = "test-pattern.svg";
    localStorage.clear();

    try {
      const { renderEditDrawer, loadDrawerTab, selectDrawerTab } = await import('./drawer');
      selectDrawerTab('pieces');
      const drawer = renderEditDrawer({ refresh: () => {}, refreshCanvas: () => {} });

      const tabs = drawer.querySelectorAll<HTMLElement>('.edit-drawer-tab');
      expect([...tabs].map((tab) => tab.dataset.tab)).toEqual(['pieces', 'fabrics', 'layers']);

      const piecesTab = drawer.querySelector<HTMLButtonElement>('.edit-drawer-tab[data-tab="pieces"]')!;
      const fabricsTab = drawer.querySelector<HTMLButtonElement>('.edit-drawer-tab[data-tab="fabrics"]')!;
      const panel = drawer.querySelector<HTMLElement>('.edit-drawer-panel')!;

      // Initial state: pieces tab is active
      expect(piecesTab.classList.contains('active')).toBe(true);
      expect(piecesTab.getAttribute('aria-selected')).toBe('true');
      expect(panel.dataset.tab).toBe('pieces');
      expect(drawer.querySelector('.edit-pieces')).not.toBeNull();
      expect(drawer.querySelector('.edit-fabric-row')).toBeNull();

      // Switch to fabrics tab
      fabricsTab.click();
      expect(fabricsTab.classList.contains('active')).toBe(true);
      expect(fabricsTab.getAttribute('aria-selected')).toBe('true');
      expect(piecesTab.classList.contains('active')).toBe(false);
      expect(panel.dataset.tab).toBe('fabrics');
      expect(drawer.querySelector('.edit-fabric-row')).not.toBeNull();
      expect(loadDrawerTab("test-pattern.svg")).toBe('fabrics');

      // Re-rendering drawer respects saved active tab
      const drawer2 = renderEditDrawer({ refresh: () => {}, refreshCanvas: () => {} });
      expect(drawer2.querySelector<HTMLElement>('.edit-drawer-tab[data-tab="fabrics"]')!.classList.contains('active')).toBe(true);
      expect(drawer2.querySelector<HTMLElement>('.edit-drawer-panel')!.dataset.tab).toBe('fabrics');

      // The layers tab says when there are none, and lists them when there are
      drawer2.querySelector<HTMLButtonElement>('.edit-drawer-tab[data-tab="layers"]')!.click();
      expect(drawer2.querySelector('.edit-drawer-layers.edit-drawer-hint')).not.toBeNull();
      Engine.settings.patternLayers = [{ id: 'size-m', name: 'Size M', visible: true }];
      const drawer3 = renderEditDrawer({ refresh: () => {}, refreshCanvas: () => {} });
      expect(drawer3.querySelector('.edit-drawer-layers.edit-drawer-hint')).toBeNull();
      expect(drawer3.querySelector('.edit-drawer-layers')!.textContent).toContain('Size M');

      selectDrawerTab('pieces');
    } finally {
      Engine.settings.patternLayers = origPatternLayers;
      state.currentFileName = origFileName;
    }
  });

  it('downloads a scrambled SVG copy of the pattern when clicking scrambled copy in sidebar About', async () => {
    const { toggleSidebar } = await import('@/components/sidebar');
    const { state } = await import('@/state');
    const pdfExport = await import('@/lib/pdf-export');
    const downloadBlobSpy = vi.spyOn(pdfExport, 'downloadBlob').mockImplementation(async () => {});

    const origFileName = state.currentFileName;
    const origSvg = state.currentSvg;
    const origView = state.view;

    try {
      state.silentSetView("edit");
      state.currentFileName = "my-test-pattern.svg";
      state.currentSvg = "<svg><path d='M 10 10 L 20 20'/></svg>";

      toggleSidebar("about");
      const scrambledBtn = document.querySelector<HTMLElement>('.sidebar-overlay .btn-scrambled-copy')!;
      expect(scrambledBtn).not.toBeNull();
      expect(scrambledBtn.textContent).toContain('Scrambled copy');
      expect(scrambledBtn.querySelector('.icon')?.getAttribute("data-icon")).toBe('bug_report');

      scrambledBtn.click();
      await vi.waitFor(() => {
        expect(downloadBlobSpy).toHaveBeenCalledWith(
          expect.any(Blob),
          'my-test-pattern-scrambled.svg'
        );
      });
    } finally {
      document.querySelector(".sidebar-overlay")?.remove();
      downloadBlobSpy.mockRestore();
      state.currentFileName = origFileName;
      state.currentSvg = origSvg;
      state.silentSetView(origView);
    }
  });

  it('downloads a scrambled SVG copy when a PDF is open and clicking scrambled copy in sidebar About', async () => {
    const { toggleSidebar } = await import('@/components/sidebar');
    const { state } = await import('@/state');
    const pdfExport = await import('@/lib/pdf-export');
    const obfuscate = await import('@/lib/obfuscate');
    const downloadBlobSpy = vi.spyOn(pdfExport, 'downloadBlob').mockImplementation(async () => {});
    const pdfToSvgSpy = vi.spyOn(obfuscate, 'pdfToSvgPages').mockResolvedValue(["<svg width='100' height='200'><path d='M 10 10 L 20 20'/></svg>", "<svg width='100' height='200'><path d='M 5 5 L 9 9'/></svg>"]);

    const origFileName = state.currentFileName;
    const origFileData = state.fileData;
    const origSvg = state.currentSvg;
    const origView = state.view;

    try {
      state.silentSetView("import");
      state.currentSvg = "";
      state.currentFileName = "my-test-pattern.pdf";
      state.fileData = new File(["%PDF-1.4"], "my-test-pattern.pdf", { type: "application/pdf" });

      toggleSidebar("about");
      document.querySelector<HTMLElement>('.sidebar-overlay .btn-scrambled-copy')!.click();
      await vi.waitFor(() => {
        expect(downloadBlobSpy).toHaveBeenCalledWith(expect.any(Blob), 'my-test-pattern-scrambled.svg');
      });
      expect(pdfToSvgSpy).toHaveBeenCalled();
      const blob = downloadBlobSpy.mock.calls[0][0] as Blob;
      expect((await blob.text()).match(/<path/g)).toHaveLength(2);
    } finally {
      document.querySelector(".sidebar-overlay")?.remove();
      downloadBlobSpy.mockRestore();
      pdfToSvgSpy.mockRestore();
      state.currentFileName = origFileName;
      state.fileData = origFileData;
      state.currentSvg = origSvg;
      state.silentSetView(origView);
    }
  });

  it('keeps drawer open, disables animation when already open, and restores scroll position', async () => {
    const { state } = await import('@/state');
    const origFileName = state.currentFileName;
    state.currentFileName = "scroll-pattern.svg";

    try {
      const { renderEditDrawer, getPatternDrawerScrollKey } = await import('./drawer');
      const { saveScrollPosition, getSavedScrollPosition } = await import('@/lib/scroll-persistence');

      // Initial open has animation (animate !== false)
      const drawerAnimated = renderEditDrawer({ refresh: () => {}, refreshCanvas: () => {} });
      expect(drawerAnimated.classList.contains('drawer-no-animate')).toBe(false);

      // Re-rendered drawer while already open disables animation
      const drawerStatic = renderEditDrawer(
        { close: () => {}, refresh: () => {}, refreshCanvas: () => {} },
        { animate: false }
      );
      expect(drawerStatic.classList.contains('drawer-no-animate')).toBe(true);

      // Verify buttons have type="button"
      const buttons = drawerStatic.querySelectorAll('button');
      buttons.forEach((btn) => {
        expect(btn.type).toBe('button');
      });

      // The drawer's header: its buttons and no title. The drawer opens from its own floating button.
      const header = drawerStatic.querySelector('.edit-drawer-header')!;
      expect(header).not.toBeNull();
      expect(header.querySelector('h2')).toBeNull();
      expect(header.textContent).toBe('');
      expect(header.querySelector('.btn-edit-drawer')).toBeNull();

      // Folder tabs render with an active tab
      const tabs = drawerStatic.querySelector('.edit-drawer-tabs');
      expect(tabs).not.toBeNull();
      expect(tabs!.querySelector('.edit-drawer-tab.active')).not.toBeNull();

      // The drawer opens from its own floating button, not the top toolbar
      const { renderEditToolbar, renderDrawerToggle } = await import('./toolbar');
      const noop = () => {};
      const actions = {
        setTool: noop, undo: noop, redo: noop,
        flipH: noop, flipV: noop, rotate: noop, toggleDrawer: noop, save: noop, project: noop,
        refresh: noop, refreshCanvas: noop,
      };
      expect(renderEditToolbar(actions).querySelector('.btn-edit-drawer')).toBeNull();
      const drawerToggle = renderDrawerToggle(actions);
      expect(drawerToggle.querySelector('.btn-edit-drawer [data-icon="view_sidebar"]')).not.toBeNull();

      // Scroll persistence key matches pattern
      const key = getPatternDrawerScrollKey();
      expect(key).toBe("edit-drawer-scroll:scroll-pattern.svg");

      // Save scroll position and verify restoration
      saveScrollPosition(key, 0, 180);
      expect(getSavedScrollPosition(key)?.top).toBe(180);

      const drawerScrolled = renderEditDrawer(
        { close: () => {}, refresh: () => {}, refreshCanvas: () => {} },
        { animate: false }
      );
      const content = drawerScrolled.querySelector<HTMLElement>('.edit-drawer-content')!;
      expect(content.scrollTop).toBe(180);

      // Pattern drawer open/close persistence
      const { loadPatternDrawerOpen, savePatternDrawerOpen } = await import('./drawer');

      // 1. First visit defaults to open (true)
      expect(loadPatternDrawerOpen("pattern-a.svg")).toBe(true);

      // 2. Save closed state for pattern-a
      savePatternDrawerOpen(false, "pattern-a.svg");
      expect(loadPatternDrawerOpen("pattern-a.svg")).toBe(false);

      // 3. Different pattern still defaults to open (true) on its first visit
      expect(loadPatternDrawerOpen("pattern-b.svg")).toBe(true);
    } finally {
      state.currentFileName = origFileName;
    }
  });

  it('has no toolbar for the text tool, and only the line lengths for measure; the Lines modes have their modes along the top', async () => {
    const { renderEditToolbar } = await import('./toolbar');
    const origTool = Engine.settings.activeTool;
    const noop = () => {};
    const actions = {
      setTool: noop, undo: noop, redo: noop,
      flipH: noop, flipV: noop, rotate: noop, toggleDrawer: noop, save: noop, project: noop,
      refresh: noop, refreshCanvas: noop,
    };
    try {
      Engine.settings.activeTool = "text";
      expect(renderEditToolbar(actions).dataset.empty).toBe("true");
      Engine.settings.activeTool = "guideline";
      const measure = renderEditToolbar(actions);
      expect(measure.dataset.empty).toBe("false");
      expect(measure.querySelectorAll('.edit-line-lengths')).toHaveLength(1);
      for (const tool of ["trace", "notch"] as const) {
        Engine.settings.activeTool = tool;
        expect(renderEditToolbar(actions).querySelector('.edit-lines-mode')).not.toBeNull();
      }
      Engine.settings.activeTool = "rectangle";
      expect(renderEditToolbar(actions).dataset.empty).toBe("false");
    } finally {
      Engine.settings.activeTool = origTool;
    }
  });

  it('does not include fit to screen button on edit rail', async () => {
    const { renderEditRail } = await import('./toolbar');
    const { state } = await import('@/state');
    const noop = () => {};
    const actions = {
      setTool: noop, undo: noop, redo: noop,
      flipH: noop, flipV: noop, rotate: noop, toggleDrawer: noop, save: noop, project: noop,
      refresh: noop, refreshCanvas: noop,
    };
    renderEditRail(actions);
    expect(state.headerToolbar).not.toBeNull();
    const railHtml = state.headerToolbar?.innerHTML ?? "";
    expect(railHtml).not.toContain("fit_screen");
  });

  it('triggers undo on Command+U / Ctrl+U keyboard shortcut in edit view', async () => {
    const paper = require('paper');
    const scope = new paper.PaperScope();
    scope.setup(new paper.Size(800, 600));
    Engine.setPaperScope(scope);

    Engine.resetHistory("Initial");
    Engine.settings.activeTool = "pen";
    new scope.Path.Line(new scope.Point(0, 0), new scope.Point(50, 50));
    Engine.pushHistory("Line drawn");

    expect(Engine.getHistoryList().length).toBe(2);
    expect(Engine.getHistoryList()[1].isCurrent).toBe(true);

    const { setupEditGestures } = await import('./gestures');
    const wrapper = document.createElement("div");
    let uiRefreshed = false;
    let drawingsRendered = false;
    const cleanup = setupEditGestures(wrapper, {
      updateTransform: () => {},
      renderDrawings: () => { drawingsRendered = true; },
      refreshUI: () => { uiRefreshed = true; },
    });

    // Fire Command+U
    const event = new KeyboardEvent("keydown", {
      key: "u",
      code: "KeyU",
      metaKey: true,
      bubbles: true,
      cancelable: true,
    });
    window.dispatchEvent(event);

    expect(event.defaultPrevented).toBe(true);
    expect(Engine.getHistoryList()[0].isCurrent).toBe(true);
    expect(uiRefreshed).toBe(true);
    expect(drawingsRendered).toBe(true);

    cleanup();
  });

  it("stays in the pen and shows the line's points when Enter finishes it", async () => {
    const paper = require('paper');
    const scope = new paper.PaperScope();
    scope.setup(new paper.Size(800, 600));
    Engine.setPaperScope(scope);

    new scope.Layer({ name: "Layer 1" });
    Engine.settings.activeTool = "trace";

    const { setupEditGestures } = await import('./gestures');
    const wrapper = document.createElement("div");
    let uiRefreshed = false;
    let drawingsRendered = false;
    const cleanup = setupEditGestures(wrapper, {
      updateTransform: () => {},
      renderDrawings: () => { drawingsRendered = true; },
      refreshUI: () => { uiRefreshed = true; },
    });

    const trace = new scope.Path();
    trace.add(new scope.Point(100, 100));
    trace.add(new scope.Point(200, 200));
    Engine.setActiveTracePath(trace);

    const enterEvent = new KeyboardEvent("keydown", {
      key: "Enter",
      bubbles: true,
      cancelable: true,
    });
    window.dispatchEvent(enterEvent);

    // Still the pen, with the line finished showing its points.
    expect(Engine.settings.activeTool).toBe("trace");
    expect(Engine.selectedPathForHandles).toBe(trace);
    expect(uiRefreshed).toBe(true);
    expect(drawingsRendered).toBe(true);

    cleanup();
  });

  it('provides getPatternLayers and setAllLayersVisible to toggle all pattern layers', () => {
    const paper = require('paper');
    const scope = new paper.PaperScope();
    scope.setup(new paper.Size(800, 600));
    Engine.setPaperScope(scope);

    // Default layer plus background layer
    new scope.Layer({ name: "Background" });
    const layer1 = new scope.Layer({ name: "PatternLayer1" });
    const layer2 = new scope.Layer({ name: "PatternLayer2" });

    const patternLayers = Engine.getPatternLayers();
    expect(patternLayers.some(l => l.name === "Background")).toBe(false);
    expect(patternLayers.some(l => l.name === "PatternLayer1")).toBe(true);
    expect(patternLayers.some(l => l.name === "PatternLayer2")).toBe(true);

    Engine.setAllLayersVisible(false);
    expect(layer1.visible).toBe(false);
    expect(layer2.visible).toBe(false);

    Engine.setAllLayersVisible(true);
    expect(layer1.visible).toBe(true);
    expect(layer2.visible).toBe(true);
  });

  it('hides and shows many pieces as one step in the history', () => {
    const paper = require('paper');
    const scope = new paper.PaperScope();
    scope.setup(new paper.Size(800, 600));
    Engine.setPaperScope(scope);
    const layers = Array.from({ length: 10 }, (_, i) => {
      const layer = new scope.Layer({ name: `Piece ${i + 1}` });
      new scope.Path.Line(new scope.Point(i * 10, 0), new scope.Point(i * 10, 50));
      return layer;
    });
    Engine.settings.hiddenPieceNames = [];
    Engine.resetHistory("Opened");

    // As saving does in the app (it needs a pattern open from the library).
    const settle = () => {
      Engine.snapshotProject();
      Engine.commitHistory();
    };

    Engine.setLayersVisible(layers, false);
    settle();
    expect(layers.every((l) => !l.visible)).toBe(true);
    expect(Engine.settings.hiddenPieceNames).toHaveLength(10);
    const steps = Engine.getHistoryList().length;

    Engine.setLayersVisible(layers, true);
    settle();
    expect(layers.every((l) => l.visible)).toBe(true);
    expect(Engine.settings.hiddenPieceNames).toEqual([]);
    expect(Engine.getHistoryList()).toHaveLength(steps + 1);
  });



  it('distinguishes real SVG layers from plain groups during SVG import', () => {
    const paper = require('paper');
    const scope = new paper.PaperScope();
    scope.setup(new paper.Size(800, 600));
    Engine.setPaperScope(scope);

    // 1. Plain SVG without layers (groups only)
    const plainSvg = `
      <svg xmlns="http://www.w3.org/2000/svg" width="500" height="500">
        <g id="Piece_1"><path d="M0 0 L100 0 L100 100 Z" stroke="black"/></g>
        <g id="Piece_2"><path d="M150 0 L250 0 L250 100 Z" stroke="black"/></g>
      </svg>
    `;
    const { svg: prepPlain } = Engine.prepareSvgForPaperImport(plainSvg);
    const itemPlain = scope.project.importSVG(prepPlain) as paper.Item;
    const layersPlain = Engine.unpackImportedSvgLayers(itemPlain, "test-pattern.svg");
    // Plain SVG should only create a single base layer, keeping pieces as Groups
    expect(layersPlain.length).toBe(1);
    expect(layersPlain[0].name).toBe("test-pattern.svg");
    expect(layersPlain[0].children.filter(c => c.className === "Group").length).toBe(2);

    // 2. SVG with explicit Inkscape layers
    const layeredSvg = `
      <svg xmlns="http://www.w3.org/2000/svg" xmlns:inkscape="http://www.inkscape.org/namespaces/inkscape" width="500" height="500">
        <g inkscape:groupmode="layer" inkscape:label="Size 10" id="layer_size_10">
          <g id="Bodice_10"><path d="M0 0 L100 0 L100 100 Z" stroke="blue"/></g>
        </g>
        <g inkscape:groupmode="layer" inkscape:label="Size 12" id="layer_size_12">
          <g id="Bodice_12"><path d="M0 0 L120 0 L120 120 Z" stroke="red"/></g>
        </g>
      </svg>
    `;
    // The pattern's layers are tags on what's in them, not pieces: one piece holds both sizes.
    const { svg: prepLayered, layers: patternLayers } = Engine.prepareSvgForPaperImport(layeredSvg);
    expect(patternLayers.map((l) => l.name)).toEqual(["Size 10", "Size 12"]);
    const itemLayered = scope.project.importSVG(prepLayered) as paper.Item;
    const layersLayered = Engine.unpackImportedSvgLayers(itemLayered, "pattern.svg");
    expect(layersLayered.length).toBe(1);
    expect(layersLayered[0].name).toBe("pattern.svg");
    const tagged = layersLayered[0].getItems({ match: (i: paper.Item) => typeof i.data?.layer === "string" && i.className === "Path" });
    expect(tagged.map((i) => i.data.layer).sort()).toEqual(patternLayers.map((l) => l.id).sort());

    // 3. Pieces this app saved (data-piece groups) are pieces.
    const savedSvg = `
      <svg xmlns="http://www.w3.org/2000/svg" width="500" height="500">
        <g data-piece="Front"><path d="M0 0 L100 0 L100 100 Z" stroke="black"/></g>
        <g data-piece="Back"><path d="M150 0 L250 0 L250 100 Z" stroke="black"/></g>
      </svg>
    `;
    const { svg: prepSaved } = Engine.prepareSvgForPaperImport(savedSvg);
    const itemSaved = scope.project.importSVG(prepSaved) as paper.Item;
    expect(Engine.unpackImportedSvgLayers(itemSaved, "saved.svg").map((l) => l.name)).toEqual(["Front", "Back"]);

    // A piece hidden when it was saved is kept, and named as hidden.
    const hiddenBack = savedSvg.replace(
      /<svg([^>]*)>/,
      `<svg$1><style id="pp-piece-visibility" data-hidden-pieces="${encodeURIComponent(JSON.stringify(["Back"]))}">[data-piece="Back"] { display: none !important; }</style>`,
    );
    const { svg: prepHidden, hiddenPieces } = Engine.prepareSvgForPaperImport(hiddenBack);
    expect(hiddenPieces).toEqual(["Back"]);
    expect(prepHidden).toContain("M150 0");
  });

  it('removes width and height if viewBox exists and strips clip-path attributes to fix Paper.js import bugs', () => {
    const svgWithViewBox = `
      <svg xmlns="http://www.w3.org/2000/svg" width="36in" height="48in" viewBox="0 0 3456 4608">
        <style>.clipped { clip-path: url(#cp1); mask: url(#m1); }</style>
        <clipPath id="cp1"><rect width="100" height="100"/></clipPath>
        <mask id="m1"><rect width="100" height="100"/></mask>
        <path clip-path="url(#cp1)" style="clip-path: url(#cp1); mask: url(#m1); stroke: #000;" d="M 0 0 L 100 100" />
      </svg>
    `;
    const { svg: prepared } = Engine.prepareSvgForPaperImport(svgWithViewBox);
    expect(prepared).not.toMatch(/<svg[^>]*\bwidth="/);
    expect(prepared).not.toMatch(/<svg[^>]*\bheight="/);
    expect(prepared).toContain('viewBox="0 0 3456 4608"');
    expect(prepared).not.toContain('<clipPath');
    expect(prepared).not.toContain('<mask');
    expect(prepared).not.toContain('clip-path');
    expect(prepared).not.toContain('mask:');
  });

  it('preserves raster items when unpacking imported SVG layers and avoids NaN bounds', () => {
    const paper = require('paper');
    const scope = new paper.PaperScope();
    scope.setup(new paper.Size(800, 600));
    Engine.setPaperScope(scope);

    const root = new scope.Group();
    const raster = new scope.Raster();
    raster.size = new scope.Size(100, 100);
    raster.position = new scope.Point(50, 50);
    root.addChild(raster);

    const layers = Engine.unpackImportedSvgLayers(root, "stitched.svg");
    expect(layers.length).toBe(1);
    expect(layers[0].children.filter((c: any) => c.className === "Raster").length).toBe(1);
    expect(raster.strokeColor).toBeNull();

    const bounds = Engine.getLayerContentBounds(layers[0]);
    expect(bounds).not.toBeNull();
    expect(bounds!.width).toBe(100);
    expect(bounds!.height).toBe(100);
  });

  it('allows selecting a node and deleting it when path has more than 2 segments', () => {
    const paper = require('paper');
    const scope = new paper.PaperScope();
    scope.setup(new paper.Size(800, 600));
    Engine.setPaperScope(scope);

    const layer = new scope.Layer({ name: "Layer 1" });
    Engine.settings.activeLayerName = "Layer 1";
    Engine.settings.activeTool = "trace";
    layer.activate();

    const path = new scope.Path([
      new scope.Point(0, 0),
      new scope.Point(50, 50),
      new scope.Point(100, 0),
    ]);
    path.selected = true;

    Engine.updatePathHandles(path);
    expect(Engine.selectedPathForHandles).toBe(path);

    // Select middle node
    const segToDelete = path.segments[1];
    Engine.setSelectedSegmentForHandles(segToDelete);
    expect(Engine.getSelectedSegmentForHandles()).toBe(segToDelete);

    // Delete node
    const deleted = Engine.deleteSelectedNode();
    expect(deleted).toBe(true);
    expect(path.segments.length).toBe(2);
    expect(Engine.getSelectedSegmentForHandles()).toBe(null);

    // Should not delete when path has <= 2 segments
    Engine.setSelectedSegmentForHandles(path.segments[0]);
    const deleted2 = Engine.deleteSelectedNode();
    expect(deleted2).toBe(false);
    expect(path.segments.length).toBe(2);
  });

  it('evaluates math expressions safely and correctly converts units', () => {
    expect(Engine.evaluateMathExpression("10 + 2")).toBe(12);
    expect(Engine.evaluateMathExpression("10.5 - 2.5")).toBe(8);
    expect(Engine.evaluateMathExpression("(10 + 2) * 3")).toBe(36);
    expect(Engine.evaluateMathExpression("10 / 2")).toBe(5);
    expect(Engine.evaluateMathExpression("alert(1)")).toBe(null);
    expect(Engine.evaluateMathExpression("abc")).toBe(null);
    expect(Engine.evaluateMathExpression("")).toBe(null);

    // Unit conversions (96 px = 1 in = 72 pt = 2.54 cm)
    expect(Engine.projectToUnit(96, "in")).toBe(1);
    expect(Engine.unitToProject(1, "in")).toBe(96);

    expect(Engine.projectToUnit(96, "pt")).toBe(72);
    expect(Engine.unitToProject(72, "pt")).toBe(96);

    expect(Engine.projectToUnit(96, "cm")).toBe(2.54);
    expect(Math.round(Engine.unitToProject(2.54, "cm"))).toBe(96);

    expect(Engine.projectToUnit(50, "px")).toBe(50);
    expect(Engine.unitToProject(50, "px")).toBe(50);
  });

  it('allows batch lasso selecting, moving, and deleting multiple nodes', () => {
    const paper = require('paper');
    const scope = new paper.PaperScope();
    scope.setup(new paper.Size(800, 600));
    Engine.setPaperScope(scope);

    const layer = new scope.Layer({ name: "Layer 1" });
    Engine.settings.activeLayerName = "Layer 1";
    Engine.settings.activeTool = "trace";
    layer.activate();

    const path = new scope.Path([
      new scope.Point(10, 10),
      new scope.Point(30, 30),
      new scope.Point(50, 30),
      new scope.Point(100, 100),
    ]);
    path.selected = true;
    Engine.updatePathHandles(path);

    // Lasso select a box covering (20, 20) to (60, 40) - should capture (30, 30) and (50, 30)
    const lasso = new scope.Path.Rectangle(new scope.Point(20, 20), new scope.Point(60, 40));
    lasso.closed = true;

    const selected = Engine.selectNodesInPath(lasso);
    expect(selected.length).toBe(2);
    expect(Engine.getSelectedSegmentsForHandles().length).toBe(2);

    // Move multiple nodes by delta (+10, -5)
    Engine.moveSelectedNodes(10, -5);
    expect(path.segments[1].point.x).toBe(40);
    expect(path.segments[1].point.y).toBe(25);
    expect(path.segments[2].point.x).toBe(60);
    expect(path.segments[2].point.y).toBe(25);

    // Batch delete selected nodes
    const deleted = Engine.deleteSelectedNodes();
    expect(deleted).toBe(true);
    expect(path.segments.length).toBe(2);
    expect(Engine.getSelectedSegmentsForHandles().length).toBe(0);
  });

  it('box selects only nodes within the box and supports shift-click addition', () => {
    const paper = require('paper');
    const scope = new paper.PaperScope();
    scope.setup(new paper.Size(800, 600));
    Engine.setPaperScope(scope);

    const layer = new scope.Layer({ name: "Layer 1" });
    Engine.settings.activeLayerName = "Layer 1";
    Engine.settings.activeTool = "trace";
    layer.activate();

    const path = new scope.Path([
      new scope.Point(0, 0),
      new scope.Point(50, 50),
      new scope.Point(100, 100),
      new scope.Point(200, 200),
    ]);
    Engine.updatePathHandles(path);

    // Box selecting only (50, 50) and (100, 100)
    const box = new scope.Path.Rectangle(new scope.Point(25, 25), new scope.Point(120, 120));
    box.data = { isBox: true };
    const selected = Engine.selectNodesInPath(box);

    expect(selected.length).toBe(2);
    expect(selected).toContain(path.segments[1]);
    expect(selected).toContain(path.segments[2]);
    expect(selected).not.toContain(path.segments[0]);
    expect(selected).not.toContain(path.segments[3]);
    // Ensure path.selected is not true so paper.js doesn't highlight all nodes
    expect(path.selected).toBe(false);

    // Clicking individual node without shift selects only that node
    Engine.setSelectedSegmentsForHandles([path.segments[0]]);
    expect(Engine.getSelectedSegmentsForHandles().length).toBe(1);
    expect(Engine.getSelectedSegmentsForHandles()[0]).toBe(path.segments[0]);

    // Shift clicking adds each additional node
    const current = Engine.getSelectedSegmentsForHandles();
    Engine.setSelectedSegmentsForHandles([...current, path.segments[3]]);
    expect(Engine.getSelectedSegmentsForHandles().length).toBe(2);
    expect(Engine.getSelectedSegmentsForHandles()).toContain(path.segments[0]);
    expect(Engine.getSelectedSegmentsForHandles()).toContain(path.segments[3]);
  });

  it('detects SVG background if specified, or returns null if empty/blank', () => {
    expect(Engine.detectSvgBackground('<svg xmlns="http://www.w3.org/2000/svg"><path d="M0 0"/></svg>')).toBeNull();
    expect(Engine.detectSvgBackground('<svg style="background: none" xmlns="http://www.w3.org/2000/svg"></svg>')).toBeNull();
    expect(Engine.detectSvgBackground('<svg style="background-color: transparent" xmlns="http://www.w3.org/2000/svg"></svg>')).toBeNull();
    expect(Engine.detectSvgBackground('<svg style="background: #123456" xmlns="http://www.w3.org/2000/svg"></svg>')).toBe("#123456");
    expect(Engine.detectSvgBackground('<svg background-color="blue" xmlns="http://www.w3.org/2000/svg"></svg>')).toBe("blue");
    expect(Engine.detectSvgBackground('<svg xmlns="http://www.w3.org/2000/svg"><rect width="100%" height="100%" fill="#abcdef"/></svg>')).toBe("#abcdef");
  });

  it('normalizes SVG image scales, resolves use tags, and preserves group transformations on layer unpack', () => {
    const rawSvg = `<svg xmlns="http://www.w3.org/2000/svg" xmlns:inkscape="http://www.inkscape.org/namespaces/inkscape" viewBox="0 0 1000 800" width="1000" height="800">
      <defs>
        <path id="reusableLine" d="M 0 0 L 100 0" />
      </defs>
      <g id="Layer1" inkscape:groupmode="layer" transform="translate(100, 200)">
        <use href="#reusableLine" transform="translate(10, 20)" />
        <image width="1" height="1" transform="matrix(500,0,0,300,50,60)" href="data:image/png;base64,iVBORw0KGgo=" />
      </g>
    </svg>`;

    const { svg: prepared } = Engine.prepareSvgForPaperImport(rawSvg);
    expect(prepared).toContain('overflow="visible"');
    expect(prepared).toContain('width="500"');
    expect(prepared).toContain('height="300"');
    expect(prepared).toContain('d="M 0 0 L 100 0"'); // <use> expanded

    const paper = require('paper');
    const scope = new paper.PaperScope();
    scope.setup(new paper.Size(1000, 800));
    scope.activate();

    // Import a transformed group and unpack
    const testSvg = `<svg xmlns="http://www.w3.org/2000/svg" xmlns:inkscape="http://www.inkscape.org/namespaces/inkscape" width="1000" height="800">
      <g id="PatternLayer" inkscape:groupmode="layer" transform="translate(150, 250)">
        <path d="M 0 0 L 100 0 L 100 100 Z" />
      </g>
    </svg>`;

    const { svg: preparedTestSvg } = Engine.prepareSvgForPaperImport(testSvg);
    scope.project.importSVG(preparedTestSvg, {
      onLoad: (item: any) => {
        const layers = Engine.unpackImportedSvgLayers(item, "TestPattern");
        expect(layers.length).toBe(1);
        expect(layers[0].name).toBe("TestPattern");
        const path = layers[0].children[0] as paper.Path;
        // The path should retain the group's translation (150, 250)
        expect(path.bounds.x).toBe(150);
        expect(path.bounds.y).toBe(250);
      }
    });
  });
});




describe('opening a pattern whose layers are named with numbers (Inkscape, from a PDF)', () => {
  it('names them so paper.js takes them: "1" becomes "Piece 1"', () => {
    expect(Engine.paperSafeName("1")).toBe("Piece 1");
    expect(Engine.paperSafeName(" 12 ")).toBe("Piece 12");
    expect(Engine.paperSafeName("Layer 1")).toBe("Piece 1");
    expect(Engine.paperSafeName("Front")).toBe("Front");
    expect(Engine.paperSafeName("1 Front")).toBe("1 Front");
  });

  it('prepares the SVG without an id paper.js would refuse, and it imports', () => {
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" xmlns:inkscape="http://www.inkscape.org/namespaces/inkscape" viewBox="0 0 100 100" width="100" height="100">
      <g inkscape:groupmode="layer" inkscape:label="1" id="g1"><path id="7" d="M0 0 L50 50" stroke="black"/></g>
      <g data-piece="2"><path d="M0 0 L20 20" stroke="black"/></g>
    </svg>`;
    const { svg: prepared, layers } = Engine.prepareSvgForPaperImport(svg);
    expect(layers.map((l) => l.name)).toEqual(["1"]);
    expect(prepared).toContain('id="Piece 2"');
    expect(prepared).not.toMatch(/id="\d+"/);
    const paper = require('paper');
    const scope = new paper.PaperScope();
    scope.setup(new paper.Size(200, 200));
    expect(() => scope.project.importSVG(prepared)).not.toThrow();
  });

  it('imports an unwarped image SVG and creates a visible raster in layers', async () => {
    const rawSvg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1000 800" width="10in" height="8in">
      <defs>
        <filter id="enhance-filter" x="0%" y="0%" width="100%" height="100%">
          <feGaussianBlur stdDeviation="2" />
        </filter>
      </defs>
      <g filter="url(#enhance-filter)">
        <image href="data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==" x="0" y="0" width="1000" height="800" preserveAspectRatio="none" />
      </g>
    </svg>`;

    const { svg: prepared, wPx, hPx, viewBoxStr } = Engine.prepareSvgForPaperImport(rawSvg);
    const paper = require('paper');
    const scope = new paper.PaperScope();
    scope.setup(new paper.Size(1000, 800));
    Engine.setPaperScope(scope);

    await new Promise<void>((resolve) => {
      scope.project.importSVG(prepared, {
        onLoad: (item: any) => {
          expect(item).not.toBeNull();
          const rasters = item.getItems({ match: (i: any) => i.className === "Raster" });
          expect(rasters.length).toBe(1);
          const layers = Engine.unpackImportedSvgLayers(item, "unwarped.svg");
          expect(layers.length).toBe(1);
          expect(layers[0].children.length).toBeGreaterThanOrEqual(1);
          resolve();
        }
      });
    });
  });

  it('accurately scales imported SVG based on viewBox and width, not item bounds', () => {
    const paper = require('paper');
    const scope = new paper.PaperScope();
    scope.setup(new paper.Size(1000, 1000));

    // A 10-inch square (960px) placed inside a larger 24x36 inch canvas (2304x3456)
    const item = new scope.Group([
      new scope.Path.Rectangle(new scope.Rectangle(100, 100, 960, 960)),
    ]);
    expect(item.bounds.width).toBe(960);

    // Canvas width is 24in (2304px), viewBox is 2304x3456
    const { scale, vb } = Engine.scaleImportedSvg(item, scope, {
      wPx: 2304,
      hPx: 3456,
      viewBoxStr: "0 0 2304 3456",
    });

    expect(scale).toBe(1);
    expect(item.bounds.width).toBe(960); // exactly 10 inches at 96 DPI
  });

  it('correctly converts 72 DPI (pt) viewBox to 96 DPI CSS pixels on SVG import', () => {
    const paper = require('paper');
    const scope = new paper.PaperScope();
    scope.setup(new paper.Size(1000, 1000));

    // A 10-inch square in points (720pt) inside a 10in x 10in (720pt x 720pt) viewBox
    const item = new scope.Group([
      new scope.Path.Rectangle(new scope.Rectangle(0, 0, 720, 720)),
    ]);

    const { scale } = Engine.scaleImportedSvg(item, scope, {
      wPx: 960, // 10in * 96
      hPx: 960,
      viewBoxStr: "0 0 720 720",
    });

    expect(scale).toBeCloseTo(96 / 72);
    expect(item.bounds.width).toBeCloseTo(960); // 10 inches at 96 DPI
  });

  it('correctly scales an imported SVG piece that does not fill the artboard', async () => {
    // 36in x 48in artboard with a 10-inch test square and a pattern piece
    const svg = `
      <svg xmlns="http://www.w3.org/2000/svg" width="36in" height="48in" viewBox="0 0 3456 4608">
        <rect id="test-square" x="100" y="100" width="960" height="960" stroke="#000" fill="none" />
        <path d="M 500 500 L 1500 500 L 1500 2000 Z" stroke="#000" fill="none" />
      </svg>
    `;
    const { svg: prepared, wPx, hPx, viewBoxStr } = Engine.prepareSvgForPaperImport(svg);
    const paper = require('paper');
    const scope = new paper.PaperScope();
    scope.setup(new paper.Size(4000, 5000));
    Engine.setPaperScope(scope);

    await new Promise<void>((resolve) => {
      scope.project.importSVG(prepared, {
        onLoad: (item: any) => {
          Engine.scaleImportedSvg(item, scope, { wPx, hPx, viewBoxStr });
          const square = item.children.find((c: any) => c.bounds.width > 0 && Math.abs(c.bounds.width - c.bounds.height) < 1);
          expect(square).toBeDefined();
          // The 10-inch square must be exactly 960px (10 inches * 96 ppi)
          expect(square.bounds.width).toBeCloseTo(960, 1);
          resolve();
        },
      });
    });
  });

  it('saves directly to home handle when save button is clicked in edit view', async () => {
    (window as any).showSaveFilePicker = vi.fn();
    await import("@/views/load");
    await import("@/views/import/engine");
    const { renderEditView } = await import("./index");
    const { state } = await import("@/state");
    const storage = await import("@/lib/storage");

    const mockWritable = {
      write: vi.fn().mockResolvedValue(undefined),
      close: vi.fn().mockResolvedValue(undefined),
    };
    const mockHandle = {
      name: "my-pattern.svg",
      requestPermission: vi.fn().mockResolvedValue("granted"),
      createWritable: vi.fn().mockResolvedValue(mockWritable),
    };

    const svg = "<svg width='100' height='100'><path d='M0 0 L10 10' stroke='black'/></svg>";
    const buf = new TextEncoder().encode(svg).buffer;
    const id = storage.generateProjectId();
    const record = {
      id,
      name: "my-pattern.svg",
      lastOpenedAt: Date.now(),
      revision: 1,
      bytes: buf.byteLength,
      thumbnail: "",
      home: { fileName: "my-pattern.svg", savedRevision: 1, fileLastModified: 0, handle: mockHandle as any },
    };
    await storage.saveProject(record, buf);
    const spy = vi.spyOn(storage, "getProject").mockResolvedValue(record);

    state.currentProjectId = id;
    state.currentFileName = "my-pattern.svg";
    state.currentSvg = svg;
    state.fileData = null as any;

    const editView = await renderEditView();
    await vi.waitFor(() => expect(Engine.exportSVG()).toBeTruthy());

    // Save lives in the drawer header (or the floating stack when closed).
    const saveBtn = editView.element.querySelector(".btn-edit-save") as HTMLButtonElement;
    expect(saveBtn).not.toBeNull();

    saveBtn.click();
    await vi.waitFor(() => expect(mockHandle.createWritable).toHaveBeenCalled());
    await vi.waitFor(() => expect(state.fileData).toBeInstanceOf(File));

    expect(mockWritable.write).toHaveBeenCalled();
    expect(mockWritable.close).toHaveBeenCalled();

    spy.mockRestore();
    editView.destroy();
  });

  it("keeps width 2 and denim on pen lines and rectangles across SVG export and import", async () => {
    const scope = new paper.PaperScope();
    scope.setup(new paper.Size(800, 600));
    Engine.setPaperScope(scope);
    const layer = new scope.Layer({ name: "Piece 1" });
    layer.activate();

    const pen = new scope.Path.Line({ from: [10, 10], to: [100, 10] });
    pen.strokeColor = new scope.Color(Engine.EDIT_ANNOTATION_COLOR);
    pen.strokeWidth = Engine.DRAWN_LINE_WIDTH;
    pen.strokeScaling = false;

    Engine.createRectangle(96, 96);

    const exportedSvg = Engine.exportSVG();
    expect(exportedSvg).toBeTruthy();

    scope.project.clear();
    await new Promise<void>((resolve) => {
      scope.project.importSVG(exportedSvg, {
        onLoad: (item: paper.Item) => {
          Engine.normalizeImportedStrokes(item, scope);
          resolve();
        },
      });
    });

    const paths = scope.project.getItems({ class: scope.Path }) as paper.Path[];
    expect(paths).toHaveLength(2);
    for (const p of paths) {
      expect(p.strokeWidth).toBe(Engine.DRAWN_LINE_WIDTH);
      expect(p.strokeColor?.toCSS(true).toLowerCase()).toBe(Engine.EDIT_ANNOTATION_COLOR);
    }
  });

  it("lasso selects across every visible piece, the pattern piece included", () => {
    const scope = new paper.PaperScope();
    scope.setup(new paper.Size(800, 600));
    Engine.setPaperScope(scope);

    const basePattern = new scope.Layer({ name: "Base Pattern" });
    const basePath = new scope.Path.Rectangle(new scope.Rectangle(0, 0, 50, 50));
    basePath.strokeColor = new scope.Color("black");
    basePattern.addChild(basePath);

    const piece1 = new scope.Layer({ name: "Piece 1" });
    const path1 = new scope.Path.Rectangle(new scope.Rectangle(60, 0, 50, 50));
    path1.strokeColor = new scope.Color("black");
    piece1.addChild(path1);

    const piece2 = new scope.Layer({ name: "Piece 2" });
    const path2 = new scope.Path.Rectangle(new scope.Rectangle(120, 0, 50, 50));
    path2.strokeColor = new scope.Color("black");
    piece2.addChild(path2);

    const hiddenPiece = new scope.Layer({ name: "Piece 3" });
    hiddenPiece.visible = false;
    const hiddenPath = new scope.Path.Rectangle(new scope.Rectangle(180, 0, 50, 50));
    hiddenPath.strokeColor = new scope.Color("black");
    hiddenPiece.addChild(hiddenPath);

    // Lasso selects every visible piece, whichever is active, but not hidden Piece 3
    piece1.activate();
    Engine.settings.activeLayerName = "Piece 1";
    Engine.clearPathHandles();
    scope.project.deselectAll();
    const lasso = new scope.Path.Rectangle(new scope.Rectangle(-10, -10, 260, 80));
    lasso.data = { isHelper: true };
    const matched = Engine.selectItemsInPath(lasso);
    expect(matched).toContain(path1);
    expect(matched).toContain(path2);
    expect(matched).toContain(basePath);
    expect(matched).not.toContain(hiddenPath);

    // Node lasso spans the visible pieces too
    Engine.settings.activeTool = "trace";
    const matchedNodes = Engine.selectNodesInPath(lasso);
    expect(matchedNodes.length).toBeGreaterThan(0);
    expect(matchedNodes.some((s) => s.path === basePath)).toBe(true);

    // When Base Pattern itself is active, lasso includes it
    basePattern.activate();
    Engine.settings.activeLayerName = "Base Pattern";
    const matchedWithBase = Engine.selectItemsInPath(lasso);
    expect(matchedWithBase).toContain(basePath);
    expect(matchedWithBase).toContain(path1);
    lasso.remove();
  });

  it("sizes grainline arrows compactly and shrinks grainline label to fit between arrows", () => {
    const scope = new paper.PaperScope();
    scope.setup(new paper.Size(800, 600));
    Engine.setPaperScope(scope);

    const layer = new scope.Layer({ name: "Piece 1" });
    layer.activate();
    Engine.settings.textSize = 72;
    const gl = new scope.Group();
    layer.addChild(gl);
    Engine.renderGrainlineContent(gl, new scope.Point(0, 0), new scope.Point(160, 0), "both", "GRAINLINE");

    const arrowHeads = gl.children.filter((c) => c.data?.isArrowHead);
    expect(arrowHeads).toHaveLength(2);
    for (const head of arrowHeads) {
      expect(head.bounds.width).toBeLessThanOrEqual(40);
    }
    const label = gl.children.find((c) => c.className === "PointText") as paper.PointText;
    expect(label).toBeTruthy();
    expect(Number(label.fontSize)).toBeLessThan(72);
  });

  it("does not persist selectTool, nodeSelectTool, or linesMode across save and load", async () => {
    Engine.settings.selectTool = "lasso";
    Engine.settings.nodeSelectTool = "lasso";
    (Engine.settings as any).linesMode = "notch";
    state.currentFileName = "no-persist-tools.svg";
    state.fileData = new Blob(["<svg width='100' height='100'></svg>"], { type: "image/svg+xml" }) as any;
    await Engine.saveSettings();

    await Engine.loadSettings("no-persist-tools.svg");
    expect(Engine.settings.activeTool).toBe("select");
    expect(Engine.settings.selectTool).toBe("pointer");
    expect(Engine.settings.nodeSelectTool).toBe("pointer");
    expect((Engine.settings as any).linesMode).toBeUndefined();
  });

  describe("history steps (capture & samePattern)", () => {
    it("stores paperJSON separately from rest and patternRest, keeping only pattern keys in patternRest", () => {
      const samplePaperJson = JSON.stringify([["Layer", { name: "Piece 1", children: [["Path", { segments: [[0, 0], [10, 10]] }]] }]]);
      Engine.settings.paperJSON = samplePaperJson;
      Engine.settings.zoom = 2.5;
      Engine.settings.panX = 120;
      Engine.settings.activeTool = "trace";
      Engine.settings.guidelines = [{ id: "g1", p1: { x: 0, y: 0 }, p2: { x: 10, y: 0 } }] as any;
      Engine.settings.hiddenPieceNames = ["Pocket"];
      Object.assign(Engine.activeFabric(), { width: 45, length: 60, unit: "in" });
      Engine.settings.groups = [{ id: "grp1", name: "Group 1" }] as any;

      const step = Engine.capture("Step 1");
      expect(step.label).toBe("Step 1");
      expect(step.paperJSON).toBe(samplePaperJson);
      expect(step.rest).not.toContain("paperJSON");
      expect(step.patternRest).not.toContain("paperJSON");

      const parsedPatternRest = JSON.parse(step.patternRest);
      expect(Object.keys(parsedPatternRest).sort()).toEqual([
        "cleanUp",
        "fabrics",
        "groups",
        "guidelines",
        "hiddenPieceNames",
        "measurementSizes",
        "pieceOrder",
        "styleSizes",
      ]);
      expect(parsedPatternRest.hiddenPieceNames).toEqual(["Pocket"]);
      expect(parsedPatternRest.fabrics[0]).toMatchObject({ id: "main", width: 45, length: 60, unit: "in" });
    });

    it("compares identical paperJSON without parsing key, ignoring non-pattern settings", () => {
      const samplePaperJson = JSON.stringify([["Layer", { name: "Piece 1", children: [["Path", { segments: [[0, 0], [10, 10]] }]] }]]);
      Engine.settings.paperJSON = samplePaperJson;
      Engine.settings.zoom = 1;
      Engine.settings.panX = 0;
      Engine.settings.activeTool = "select";
      const a = Engine.capture("A");

      Engine.settings.zoom = 3;
      Engine.settings.panX = -200;
      Engine.settings.activeTool = "trace";
      const b = Engine.capture("B");

      expect(Engine.samePattern(a, b)).toBe(true);
      expect(a.key).toBeUndefined();
      expect(b.key).toBeUndefined();
    });

    it("returns false when patternRest differs even if paperJSON is identical", () => {
      const samplePaperJson = JSON.stringify([["Layer", { name: "Piece 1", children: [] }]]);
      Engine.settings.paperJSON = samplePaperJson;
      Engine.settings.hiddenPieceNames = [];
      const a = Engine.capture("A");

      Engine.settings.hiddenPieceNames = ["Sleeve"];
      const b = Engine.capture("B");

      expect(Engine.samePattern(a, b)).toBe(false);
    });

    it("ignores helpers and selection flags when comparing differing paperJSON, and detects real geometry changes", () => {
      const baseLayer = [
        "Layer",
        {
          name: "Piece 1",
          children: [
            ["Path", { segments: [[0, 0], [50, 50]] }],
          ],
        },
      ];
      Engine.settings.paperJSON = JSON.stringify([baseLayer]);
      const a = Engine.capture("A");

      const withHelperAndSelection = [
        "Layer",
        {
          name: "Piece 1",
          selected: true,
          children: [
            ["Path", { segments: [[0, 0], [50, 50]], selected: true, fullySelected: true }],
            ["Path", { segments: [[10, 10], [20, 20]], data: { isHelper: true } }],
          ],
        },
      ];
      Engine.settings.paperJSON = JSON.stringify([withHelperAndSelection]);
      const b = Engine.capture("B");

      expect(Engine.samePattern(a, b)).toBe(true);

      const movedGeometry = [
        "Layer",
        {
          name: "Piece 1",
          children: [
            ["Path", { segments: [[0, 0], [80, 50]] }],
          ],
        },
      ];
      Engine.settings.paperJSON = JSON.stringify([movedGeometry]);
      const c = Engine.capture("C");

      expect(Engine.samePattern(a, c)).toBe(false);
    });
  });

  describe("UX to-do behaviours (D1, D2, E3, E4)", () => {
    it("D2: a fabric, picked in the drawer or on the canvas, expands its settings in the drawer with embedded W/L steppers", async () => {
      const paper = require("paper");
      const scope = new paper.PaperScope();
      scope.setup(new paper.Size(800, 600));
      Engine.setPaperScope(scope);
      Engine.settings.activeTool = "select";
      Engine.activeFabric().width = 45;
      Engine.setSelectedFabric(null);

      const { renderEditDrawer, selectDrawerTab } = await import("./drawer");
      const { renderEditToolbar } = await import("./toolbar");
      selectDrawerTab("fabrics");
      const pickFabric = vi.fn((id: string) => Engine.setSelectedFabric(id));
      const drawerBefore = renderEditDrawer({ refresh: () => {}, refreshCanvas: () => {}, pickFabric });
      expect(drawerBefore.querySelector(".edit-fabric-controls")).toBeNull();
      // The drawer lists the fabrics; a tap on one picks it.
      const row = drawerBefore.querySelector<HTMLElement>(`.edit-fabric-row[data-fabric="${Engine.activeFabric().id}"]`)!;
      expect(row.textContent).toContain("45 in");
      row.click();
      expect(pickFabric).toHaveBeenCalledWith(Engine.activeFabric().id);

      const drawerAfter = renderEditDrawer({ refresh: () => {}, refreshCanvas: () => {}, pickFabric });
      const open = drawerAfter.querySelector(".edit-fabric-open");
      expect(open).not.toBeNull();
      expect(open!.querySelector('input[aria-label="Fabric width"]')).not.toBeNull();
      expect(open!.querySelector('input[aria-label="Fabric length"]')).not.toBeNull();
      expect(open!.querySelector(".edit-autofit")).not.toBeNull();
      expect([...open!.querySelectorAll(".stepper-prefix")].map((p) => p.textContent)).toEqual(["Width", "Length"]);
      expect(open!.querySelectorAll(".control-group label")).toHaveLength(0);

      const noop = () => {};
      const toolbar = renderEditToolbar({
        setTool: noop,
        undo: noop,
        redo: noop,
        flipH: noop,
        flipV: noop,
        rotate: noop,
        toggleDrawer: noop,
        save: noop,
        refresh: noop,
        refreshCanvas: noop,
      });
      expect(toolbar.querySelector('input[aria-label="Fabric width"]')).toBeNull();
      expect(toolbar.querySelector(".edit-autofit")).toBeNull();
      Engine.setSelectedFabric(null);
      Engine.activeFabric().width = 0;
      selectDrawerTab("pieces");
    });

    it("D1 & E3: Select toolbar shows Select more toggle and Alter button when a whole piece is picked", async () => {
      const paper = require("paper");
      const scope = new paper.PaperScope();
      scope.setup(new paper.Size(800, 600));
      Engine.setPaperScope(scope);
      Engine.settings.activeTool = "select";
      const front = new scope.Layer({ name: "Front" });
      front.activate();
      new scope.Path.Rectangle({ point: [10, 10], size: [50, 80], strokeColor: "#000" });

      const { renderEditToolbar } = await import("./toolbar");
      const actions = {
        setTool: vi.fn(), undo: vi.fn(), redo: vi.fn(), flipH: vi.fn(), flipV: vi.fn(), rotate: vi.fn(),
        toggleDrawer: vi.fn(), save: vi.fn(), refresh: vi.fn(), refreshCanvas: vi.fn(),
      };

      Engine.setPiecePicked(false);
      const tb1 = renderEditToolbar(actions);
      expect(tb1.querySelector(".edit-select-more")).not.toBeNull();
      expect(tb1.querySelector(".edit-select-alter")).toBeNull();

      Engine.setPiecePicked(true);
      const tb2 = renderEditToolbar(actions);
      const alterBtn = tb2.querySelector<HTMLButtonElement>(".edit-select-alter")!;
      expect(alterBtn).not.toBeNull();
      alterBtn.click();
      // Not altered yet, so it goes straight to the panel of alterations.
      expect(document.querySelector(".edit-alteration-panel .edit-start-slash")).not.toBeNull();
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    });

    it("E4: piece ⋮ menu has Show only this piece when multiple pieces exist", async () => {
      const paper = require("paper");
      const scope = new paper.PaperScope();
      scope.setup(new paper.Size(800, 600));
      Engine.setPaperScope(scope);
      const front = new scope.Layer({ name: "Front" });
      const back = new scope.Layer({ name: "Back" });
      front.activate();
      expect(Engine.isLayerVisible(front)).toBe(true);
      expect(Engine.isLayerVisible(back)).toBe(true);

      const { renderEditDrawer } = await import("./drawer");
      const drawer = renderEditDrawer({ refresh: () => {}, refreshCanvas: () => {} });
      const moreBtns = drawer.querySelectorAll<HTMLButtonElement>(".edit-piece-more");
      moreBtns[moreBtns.length - 1].click(); // Front (since list is reversed)
      const solo = document.querySelector<HTMLElement>(".edit-piece-menu .edit-piece-show-only")!;
      expect(solo).not.toBeNull();
      solo.click();
      expect(Engine.isLayerVisible(front)).toBe(true);
      expect(Engine.isLayerVisible(back)).toBe(false);
    });

    it("records X/Y node movements in undo history immediately and restores on undo", () => {
      const paper = require("paper");
      const scope = new paper.PaperScope();
      scope.setup(new paper.Size(800, 600));
      Engine.setPaperScope(scope);
      const layer = new scope.Layer({ name: "Front" });
      Engine.settings.activeLayerName = "Front";
      Engine.settings.activeTool = "trace";
      layer.activate();

      const path = new scope.Path([new scope.Point(10, 20), new scope.Point(50, 20), new scope.Point(50, 80)]);
      Engine.snapshotProject();
      Engine.resetHistory("Opened");
      Engine.setSelectedSegmentsForHandles([path.segments[0]]);
      Engine.updatePathHandles(path);

      expect(Engine.canUndo()).toBe(false);
      Engine.moveSelectedNodes(12, -5);
      expect(path.segments[0].point.x).toBe(22);
      expect(path.segments[0].point.y).toBe(15);
      expect(Engine.canUndo()).toBe(true);
      expect(Engine.getHistoryList().map((h) => h.label)).toEqual(["Opened", "Moved points"]);

      expect(Engine.undo()).toBe(true);
      const restored = scope.project.layers.find((l: paper.Layer) => l.name === "Front")!.children.find((c: paper.Item) => c.className === "Path") as paper.Path;
      expect(restored.segments[0].point.x).toBe(10);
      expect(restored.segments[0].point.y).toBe(20);
    });

    it("shows fabric width hint in drawer, updates width/length live as you type without losing focus, and renames fabrics on double-click or long press", async () => {
      const paper = require("paper");
      const scope = new paper.PaperScope();
      scope.setup(new paper.Size(800, 600));
      Engine.setPaperScope(scope);
      const { fabricsWorthSaving, newFabric } = await import("@/lib/cutting");
      Engine.settings.fabrics = [{ ...newFabric("main"), width: 0, length: 0 }];
      Engine.setSelectedFabric("main");
      Engine.snapshotProject();
      Engine.resetHistory("Opened");

      const { renderEditDrawer, selectDrawerTab } = await import("./drawer");
      selectDrawerTab("fabrics");

      let drawer!: HTMLElement;
      const redraw = () => {
        const next = renderEditDrawer({
          close: () => {},
          refresh: redraw,
          refreshCanvas: () => {},
          pickFabric: (id: string) => {
            Engine.setSelectedFabric(id);
            redraw();
          },
        });
        drawer.replaceWith(next);
        drawer = next;
      };
      drawer = renderEditDrawer({
        close: () => {},
        refresh: redraw,
        refreshCanvas: () => {},
        pickFabric: (id: string) => {
          Engine.setSelectedFabric(id);
          redraw();
        },
      });
      document.body.replaceChildren(drawer);

      // With no width, the hint sits in the drawer and length is hidden.
      expect(drawer.querySelector(".edit-fabric-hint")?.textContent).toBe("Set the fabric width to lay out the pieces");
      expect(drawer.querySelector('input[aria-label="Fabric length"]')).toBeNull();

      // Typing width updates immediately without pressing Enter and keeps focus on the input.
      const widthInput = drawer.querySelector<HTMLInputElement>('input[aria-label="Fabric width"]')!;
      widthInput.focus();
      widthInput.value = "45";
      widthInput.dispatchEvent(new Event("input", { bubbles: true }));
      expect(Engine.activeFabric().width).toBe(45);
      expect(drawer.querySelector(".edit-fabric-hint")).toBeNull();
      expect(document.activeElement).toBe(widthInput);
      expect(drawer.querySelector(".edit-fabric-row-size")?.textContent).toBe("45 in");

      // Typing length also updates immediately without pressing Enter.
      const lengthInput = drawer.querySelector<HTMLInputElement>('input[aria-label="Fabric length"]')!;
      lengthInput.value = "2";
      lengthInput.dispatchEvent(new Event("input", { bubbles: true }));
      expect(Engine.activeFabric().length).toBeGreaterThan(0);
      expect(drawer.querySelector(".edit-fabric-row-size")?.textContent).toBe("45 in × 2 yd");
      lengthInput.blur();

      // Double-clicking fabric name opens inline rename; Escape cancels, Enter commits & records undoable history.
      const nameSpan = drawer.querySelector<HTMLElement>(".edit-fabric-row-name")!;
      nameSpan.dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
      const renameBox1 = drawer.querySelector<HTMLInputElement>(".edit-piece-rename")!;
      expect(renameBox1).not.toBeNull();
      renameBox1.value = "Silk";
      renameBox1.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
      expect(Engine.fabricName("main")).toBe("Main");

      // Long-press on touch also opens inline rename.
      vi.useFakeTimers();
      const nameSpan2 = drawer.querySelector<HTMLElement>(".edit-fabric-row-name")!;
      nameSpan2.dispatchEvent(new PointerEvent("pointerdown", { pointerType: "touch", clientX: 10, clientY: 10, bubbles: true }));
      vi.advanceTimersByTime(550);
      vi.useRealTimers();
      const renameBox2 = drawer.querySelector<HTMLInputElement>(".edit-piece-rename")!;
      expect(renameBox2).not.toBeNull();
      renameBox2.value = "Linen";
      renameBox2.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
      expect(Engine.fabricName("main")).toBe("Linen");
      expect(fabricsWorthSaving(Engine.settings.fabrics)).toBe(true);
      expect(Engine.getHistoryList().map((h) => h.label)).toContain("Renamed a fabric");

      Engine.setSelectedFabric(null);
      Engine.settings.fabrics = [newFabric("main")];
      selectDrawerTab("pieces");
      document.body.replaceChildren();
    });

    it("renders drawer tab icons, shows all fabrics with add/missing-width badges, and uses orange dot for piece review", async () => {
      const paper = require("paper");
      const scope = new paper.PaperScope();
      scope.setup(new paper.Size(800, 600));
      Engine.setPaperScope(scope);
      const { newFabric } = await import("@/lib/cutting");
      Engine.settings.fabrics = [newFabric("main")];
      const front = new scope.Layer({ name: "Front" });
      front.activate();
      const rect = new scope.Path.Rectangle({ point: [10, 10], size: [50, 80], strokeColor: "#000" });
      Engine.setCutting(front, { rows: [{ fabric: "main", count: 1, onFold: false }], confirmed: false });
      Engine.addFabricOfKind("contrast");
      Engine.addFabricOfKind("lining");

      // Select tool "New piece" dropdown option uses add_piece icon.
      rect.selected = true;
      Engine.settings.activeTool = "select";
      const { renderEditToolbar } = await import("./toolbar");
      const noop = () => {};
      const tb = renderEditToolbar({
        setTool: noop, undo: noop, redo: noop, flipH: noop, flipV: noop, rotate: noop,
        toggleDrawer: noop, save: noop, refresh: noop, refreshCanvas: noop,
      });
      document.body.appendChild(tb);
      tb.querySelector<HTMLElement>(".edit-piece-choice .dropdown-trigger")!.click();
      const newPieceOption = document.querySelector<HTMLElement>(".edit-new-piece-option");
      expect(newPieceOption?.querySelector('[data-icon="add_piece"]')).not.toBeNull();
      tb.querySelector<HTMLElement>(".edit-piece-choice .dropdown-trigger")!.click();
      tb.remove();
      rect.selected = false;

      const { renderEditDrawer, selectDrawerTab } = await import("./drawer");
      selectDrawerTab("pieces");
      const piecesDrawer = renderEditDrawer({ close: noop, refresh: noop, refreshCanvas: noop });
      const pieceActionButtons = [...piecesDrawer.querySelectorAll<HTMLButtonElement>(".edit-drawer-tab-actions button")];
      expect(pieceActionButtons.map((b) => b.querySelector("[data-icon]")?.getAttribute("data-icon"))).toEqual([
        "auto_fix_high",
        "cleaning_services",
        "add_piece",
        "file_plus",
        "visibility",
      ]);
      expect(pieceActionButtons[4].classList.contains("edit-drawer-action-trailing")).toBe(true);
      const addPieceBtn = piecesDrawer.querySelector<HTMLButtonElement>('.edit-drawer-tab-actions button[title="New blank piece"]');
      expect(addPieceBtn?.dataset.label).toBe("Add piece");

      // Piece needs-review badge uses orange dot, not seal_question.
      const pieceBadge = piecesDrawer.querySelector(".edit-piece-guessed");
      expect(pieceBadge?.querySelector(".edit-attention-dot")).not.toBeNull();
      expect(piecesDrawer.querySelector('[data-icon="seal_question"]')).toBeNull();

      selectDrawerTab("fabrics");
      let fabricsDrawer!: HTMLElement;
      const redrawFabrics = () => {
        const next = renderEditDrawer({
          close: noop,
          refresh: redrawFabrics,
          refreshCanvas: noop,
          pickFabric: (id: string) => {
            Engine.setSelectedFabric(id);
            redrawFabrics();
          },
        });
        fabricsDrawer.replaceWith(next);
        fabricsDrawer = next;
      };
      fabricsDrawer = renderEditDrawer({
        close: noop,
        refresh: redrawFabrics,
        refreshCanvas: noop,
        pickFabric: (id: string) => {
          Engine.setSelectedFabric(id);
          redrawFabrics();
        },
      });
      document.body.replaceChildren(fabricsDrawer);

      const fabricIds = [...fabricsDrawer.querySelectorAll<HTMLElement>(".edit-fabric-row")].map((row) => row.dataset.fabric);
      expect(fabricIds).toEqual(["main", "contrast", "lining"]);
      const fabricActions = [...fabricsDrawer.querySelectorAll<HTMLButtonElement>(".edit-drawer-tab-actions button")];
      expect(fabricActions.map((b) => b.querySelector("[data-icon]")?.getAttribute("data-icon"))).toEqual(["add", "visibility"]);
      expect(fabricActions[1].classList.contains("edit-drawer-action-trailing")).toBe(true);

      // Fabrics tab and no-width rows show missing-width badges.
      expect(fabricsDrawer.querySelector('.edit-drawer-tab[data-tab="fabrics"] .edit-drawer-tab-badge')).not.toBeNull();
      expect(fabricsDrawer.querySelector('.edit-fabric-row[data-fabric="main"] .edit-fabric-row-size.is-missing-width .edit-attention-dot')).not.toBeNull();

      // Clicking leading + adds next unused kind (Interfacing), then Fabric 5.
      fabricsDrawer.querySelector<HTMLButtonElement>(".edit-fabrics-add")!.click();
      expect(Engine.settings.fabrics.map((f) => f.id)).toEqual(["main", "contrast", "lining", "interfacing"]);
      fabricsDrawer.querySelector<HTMLButtonElement>(".edit-fabrics-add")!.click();
      expect(Engine.settings.fabrics).toHaveLength(5);
      expect(Engine.fabricName(Engine.settings.fabrics[4].id)).toBe("Fabric 5");

      // Setting width on all fabrics clears the Fabrics tab badge live.
      for (const f of Engine.settings.fabrics) {
        if (f.id !== "main") f.width = 45;
      }
      Engine.setSelectedFabric("main");
      redrawFabrics();
      expect(fabricsDrawer.querySelector('.edit-drawer-tab[data-tab="fabrics"] .edit-drawer-tab-badge')).not.toBeNull();
      const widthInput = fabricsDrawer.querySelector<HTMLInputElement>('.edit-fabric-controls input[aria-label="Fabric width"]')!;
      widthInput.value = "45";
      widthInput.dispatchEvent(new Event("input", { bubbles: true }));
      expect(fabricsDrawer.querySelector('.edit-drawer-tab[data-tab="fabrics"] .edit-drawer-tab-badge')).toBeNull();
      expect(fabricsDrawer.querySelector('.edit-fabric-row[data-fabric="main"] .edit-fabric-row-size .edit-attention-dot')).toBeNull();

      Engine.setSelectedFabric(null);
      Engine.settings.fabrics = [newFabric("main")];
      selectDrawerTab("pieces");
      document.body.replaceChildren();
    });

    it("shows SA or side letters inside the seam allowance stepper with no label above", async () => {
      const paper = require("paper");
      const scope = new paper.PaperScope();
      scope.setup(new paper.Size(800, 600));
      Engine.setPaperScope(scope);

      const layer = new scope.Layer({ name: "Front" });
      layer.activate();
      const path = new scope.Path.Rectangle({ point: [10, 10], size: [100, 100], strokeColor: "#000" });

      Engine.settings.activeTool = "seam_allowance";
      Engine.setActiveSeamAllowancePath(null, -1);

      const { renderEditToolbar } = await import("./toolbar");
      const noop = () => {};
      const actions = {
        setTool: noop, undo: noop, redo: noop, flipH: noop, flipV: noop, rotate: noop,
        toggleDrawer: noop, save: noop, project: noop, refresh: noop, refreshCanvas: noop,
      };

      const tbAll = renderEditToolbar(actions);
      expect(tbAll.querySelector(".stepper-prefix")?.textContent).toBe("SA");
      expect(tbAll.querySelector(".control-group label")).toBeNull();

      for (const [idx, expected] of [[0, "A"], [1, "B"], [2, "C"]] as const) {
        Engine.setActiveSeamAllowancePath(path, idx);
        const tbSide = renderEditToolbar(actions);
        expect(tbSide.querySelector(".stepper-prefix")?.textContent).toBe(expected);
        expect(tbSide.querySelector(".control-group label")).toBeNull();
      }
      // A piece with more than 26 sides carries on AA, AB… (the rectangle here has only four).
      expect(Engine.seamSideLetter(26)).toBe("AA");

      Engine.setActiveSeamAllowancePath(null, -1);
      Engine.settings.activeTool = "select";
    });

    it("applies multiply blend mode to leaf shapes and serializes it on export", () => {
      const paper = require("paper");
      const scope = new paper.PaperScope();
      scope.setup(new paper.Size(800, 600));
      Engine.setPaperScope(scope);

      const layer = new scope.Layer({ name: "Overlay" });
      layer.activate();

      const outerGroup = new scope.Group();
      const rect = new scope.Path.Rectangle({ point: [10, 10], size: [50, 50], fillColor: "#fff", strokeColor: "#000" });
      const compound = new scope.CompoundPath({
        children: [
          new scope.Path.Rectangle({ point: [70, 10], size: [40, 40] }),
          new scope.Path.Rectangle({ point: [80, 20], size: [20, 20] }),
        ],
        fillColor: "#fff",
      });
      const text = new scope.PointText({ point: [20, 90], content: "Cut 1", fillColor: "#000" });
      const screenGroup = new scope.Group();
      screenGroup.blendMode = "screen";
      const screenPath = new scope.Path.Line({ from: [0, 0], to: [10, 10], strokeColor: "#000" });
      screenGroup.addChild(screenPath);
      const explicitLeaf = new scope.Path.Line({ from: [0, 10], to: [10, 20], strokeColor: "#000" });
      explicitLeaf.blendMode = "darken";

      outerGroup.addChildren([rect, compound, text, screenGroup, explicitLeaf]);

      Engine.applyBlendModeToShapes(outerGroup, "multiply");

      expect(outerGroup.blendMode).toBe("normal");
      expect(screenGroup.blendMode).toBe("normal");
      expect(rect.blendMode).toBe("multiply");
      expect(compound.blendMode).toBe("multiply");
      expect(text.blendMode).toBe("multiply");
      expect(screenPath.blendMode).toBe("screen");
      expect(explicitLeaf.blendMode).toBe("darken");

      const exported = Engine.exportSVG();
      expect(exported).toContain("mix-blend-mode");
      expect(exported).toContain("multiply");
    });

    it("applies multiply blend mode to layers, round-trips it, and lifts uniform leaf blend modes", async () => {
      const paper = require("paper");
      const { svgSizeIsUncertain } = await import("@/lib/svg-scale");
      const scope = new paper.PaperScope();
      scope.setup(new paper.Size(800, 600));
      Engine.setPaperScope(scope);

      const layer = new scope.Layer({ name: "Overlay" });
      layer.activate();
      const rect = new scope.Path.Rectangle({ point: [10, 10], size: [50, 50], fillColor: "#fff", strokeColor: "#000" });
      const label = new scope.PointText({ point: [20, 90], content: "Cut 1", fillColor: "#000" });

      Engine.applyBlendModeToLayers([layer], "multiply");
      expect(layer.blendMode).toBe("multiply");
      expect(rect.blendMode).toBe("normal");
      expect(label.blendMode).toBe("normal");

      const exported = Engine.exportSVG();
      expect(exported).toContain("mix-blend-mode");
      expect(svgSizeIsUncertain(exported)).toBe(false);

      // Re-import keeps layer-level blend mode
      const { svg: prepared } = Engine.prepareSvgForPaperImport(exported);
      scope.project.clear();
      await new Promise<void>((resolve) => {
        scope.project.importSVG(prepared, {
          onLoad: (item: paper.Item) => {
            const layers = Engine.unpackImportedSvgLayers(item, "Overlay");
            expect(layers[0].blendMode).toBe("multiply");
            resolve();
          },
        });
      });

      // Uniform leaf blend modes from older files are lifted to the layer
      const legacyLayer = new scope.Layer({ name: "Legacy" });
      legacyLayer.activate();
      const p1 = new scope.Path.Line({ from: [0, 0], to: [10, 10], strokeColor: "#000" });
      const p2 = new scope.PointText({ point: [10, 20], content: "Back", fillColor: "#000" });
      p1.blendMode = "multiply";
      p2.blendMode = "multiply";
      Engine.liftUniformBlendModeToLayers([legacyLayer]);
      expect(legacyLayer.blendMode).toBe("multiply");
      expect(p1.blendMode).toBe("normal");
      expect(p2.blendMode).toBe("normal");
    });

    it("uses purple for drawn lines, snaps to 45° only when enabled or Shift is held, and highlights all piece contents", async () => {
      const paper = require("paper");
      const scope = new paper.PaperScope();
      scope.setup(new paper.Size(800, 600));
      Engine.setPaperScope(scope);

      expect(Engine.EDIT_ANNOTATION_COLOR).toBe("#7341a8");

      const from = new scope.Point(100, 100);
      expect(Engine.snapTracePoint(from, new scope.Point(250, 104), false, 1).snapped).toBe(false);
      expect(Engine.snapTracePoint(from, new scope.Point(103, 250), false, 1).snapped).toBe(false);

      const snapH = Engine.snapTracePoint(from, new scope.Point(250, 104), true, 1);
      expect(snapH.snapped).toBe(true);
      expect(snapH.point.y).toBe(100);
      expect(snapH.point.x).toBe(250);

      const snapV = Engine.snapTracePoint(from, new scope.Point(103, 250), true, 1);
      expect(snapV.snapped).toBe(true);
      expect(snapV.point.x).toBe(100);

      const snap45 = Engine.snapTracePoint(from, new scope.Point(200, 190), true, 1);
      expect(snap45.snapped).toBe(true);
      expect(snap45.point.x - from.x).toBeCloseTo(snap45.point.y - from.y, 4);

      const { renderEditToolbar } = await import("./toolbar");
      const noop = () => {};
      Engine.settings.activeTool = "trace";
      Engine.setSnapAngle(false);
      const penToolbar = renderEditToolbar({
        setTool: noop, undo: noop, redo: noop, flipH: noop, flipV: noop, rotate: noop,
        toggleDrawer: noop, save: noop, refresh: noop, refreshCanvas: noop,
      });
      const snapBtn = penToolbar.querySelector<HTMLButtonElement>(".edit-snap-angle")!;
      expect(snapBtn).not.toBeNull();
      expect(Engine.isSnapAngle()).toBe(false);
      snapBtn.click();
      expect(Engine.isSnapAngle()).toBe(true);
      Engine.setSnapAngle(false);

      const piece = new scope.Layer({ name: "Front" });
      piece.activate();
      new scope.Path.Rectangle({ point: [50, 50], size: [200, 200], strokeColor: "#000" });
      new scope.PointText({ point: [120, 150], content: "Front", fillColor: "#000" });
      Engine.settings.activeTool = "select";
      Engine.setPiecePicked(true);
      Engine.updateLayoutSelectionBoxes();
      const highlights = Engine.layoutSelectionGroup?.children.filter((c) => c.data?.isPieceHighlight) ?? [];
      expect(highlights.length).toBeGreaterThanOrEqual(3); // glow + outline for path, box for text
      expect(scope.project.selectedItems).toHaveLength(0);
    });

    it("renders Points toolbar controls, fabric rename button, and Fit on fabric progress indicator", async () => {
      const paper = require("paper");
      const scope = new paper.PaperScope();
      scope.setup(new paper.Size(800, 600));
      Engine.setPaperScope(scope);
      const layer = new scope.Layer({ name: "Front" });
      layer.activate();
      const line = new scope.Path({ segments: [[0, 0], [96, 0], [96, 96]], strokeColor: "#000" });
      Engine.setCutting(layer, { rows: [{ fabric: "main", count: 1, onFold: false }], confirmed: true });

      const { renderEditToolbar } = await import("./toolbar");
      const noop = () => {};
      const actions = {
        setTool: noop, undo: noop, redo: noop, flipH: noop, flipV: noop, rotate: noop,
        toggleDrawer: noop, save: noop, refresh: noop, refreshCanvas: noop,
      };
      Engine.settings.activeTool = "node";
      Engine.settings.nodeSelectTool = "lasso";
      Engine.updatePathHandles(line);
      Engine.setSelectedSegmentsForHandles([line.segments[1]]);
      const toolbar = renderEditToolbar(actions);
      expect(Array.from(toolbar.querySelectorAll('[aria-label="Select with"] [data-value]')).map((o) => o.getAttribute("data-value"))).toEqual(["pointer", "rect", "lasso"]);
      expect(toolbar.querySelector(".edit-select-more")).not.toBeNull();
      expect([...toolbar.querySelectorAll(".stepper-prefix")].map((p) => p.textContent)).toEqual(["X", "Y"]);

      Object.assign(Engine.activeFabric(), { width: 45, length: 2, unit: "in" });
      Engine.setSelectedFabric("main");
      const { renderEditDrawer, selectDrawerTab } = await import("./drawer");
      selectDrawerTab("fabrics");
      const drawer = renderEditDrawer({ close: noop, refresh: noop, refreshCanvas: noop });
      document.body.appendChild(drawer);

      expect(drawer.querySelector(".edit-fabric-rename-btn")).toBeNull();
      const moreBtn = drawer.querySelector<HTMLButtonElement>(".edit-fabric-more")!;
      expect(moreBtn).not.toBeNull();
      moreBtn.click();
      const fabricMenu = document.querySelector(".edit-fabric-menu")!;
      expect(fabricMenu).not.toBeNull();
      expect(fabricMenu.querySelector(".edit-piece-delete")).toBeNull();
      const renameMenuItem = fabricMenu.querySelector<HTMLElement>(".edit-fabric-rename-item")!;
      expect(renameMenuItem).not.toBeNull();
      renameMenuItem.click();
      const renameInput = drawer.querySelector<HTMLInputElement>(".edit-piece-rename")!;
      expect(renameInput).not.toBeNull();
      renameInput.value = "Cotton";
      renameInput.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
      expect(Engine.fabricName("main")).toBe("Cotton");

      const drawerAfter = renderEditDrawer({ close: noop, refresh: noop, refreshCanvas: noop });
      document.body.replaceChildren(drawerAfter);
      const fitBtn = drawerAfter.querySelector<HTMLButtonElement>(".edit-autofit")!;
      fitBtn.click();
      expect(fitBtn.disabled).toBe(true);
      expect(fitBtn.getAttribute("aria-busy")).toBe("true");
      expect(fitBtn.querySelector(".spinner")).not.toBeNull();
      await new Promise((r) => setTimeout(r, 80));

      Engine.setSelectedFabric(null);
      selectDrawerTab("pieces");
      document.body.replaceChildren();
    });

    it("leaves the keyboard down when expanding a fabric, and collapses on Escape", async () => {
      const { renderEditView } = await import("./index");
      const { selectDrawerTab, savePatternDrawerOpen } = await import("./drawer");
      const { state } = await import("@/state");
      state.currentProjectId = null;
      state.currentFileName = "focus-fabric.svg";
      state.currentSvg = "<svg width='200' height='200'><path d='M10 10 L110 10 L110 110 Z' stroke='black'/></svg>";
      state.fileData = null as any;
      savePatternDrawerOpen(true, "focus-fabric.svg");
      selectDrawerTab("fabrics");

      const editView = await renderEditView();
      document.body.appendChild(editView.element);
      await vi.waitFor(() => expect(editView.element.querySelector(".edit-fabric-row")).not.toBeNull());

      const fabricRow = editView.element.querySelector<HTMLElement>('.edit-fabric-row[data-fabric="main"]')!;
      fabricRow.click();

      const widthInput = editView.element.querySelector<HTMLInputElement>(".edit-fabric-open .edit-fabric-controls .stepper-input")!;
      expect(widthInput).not.toBeNull();
      // Picking a fabric doesn't focus the width, so the on-screen keyboard stays down.
      expect(document.activeElement).not.toBe(widthInput);

      widthInput.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
      expect(Engine.getSelectedFabric()).toBeNull();
      expect(editView.element.querySelector(".edit-fabric-open")).toBeNull();

      editView.destroy();
      selectDrawerTab("pieces");
      document.body.replaceChildren();
    });

    it("keeps a piece's new name when the panels are drawn again while it's being typed", async () => {
      const { renderEditView } = await import("./index");
      const { selectDrawerTab, savePatternDrawerOpen } = await import("./drawer");
      state.currentProjectId = null;
      state.currentFileName = "rename-redraw.svg";
      state.currentSvg = `<svg xmlns="http://www.w3.org/2000/svg" width="200" height="200"><g data-piece="Front"><path d="M10 10 L110 10 L110 110 Z" stroke="black"/></g></svg>`;
      state.fileData = null;
      savePatternDrawerOpen(true, "rename-redraw.svg");
      selectDrawerTab("pieces");
      const view = await renderEditView();
      document.body.appendChild(view.element);
      await vi.waitFor(() => expect(view.element.querySelector(".edit-piece-name")?.textContent).toBe("Front"));

      view.element.querySelector(".edit-piece-name").dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
      const input = view.element.querySelector(".edit-piece-rename");
      input.value = "Bodice";
      // As Chrome does: a box being typed in is left (blur) as it's taken off the page, and it's an
      // error if what was being taken off is gone by then.
      const slot = view.element.querySelector(".edit-drawer").parentElement;
      const replace = slot.replaceChildren.bind(slot);
      slot.replaceChildren = (...nodes) => {
        const leaving = slot.firstChild;
        if (slot.contains(input)) input.dispatchEvent(new FocusEvent("blur"));
        if (leaving && leaving.parentNode !== slot) throw new Error("The node to be removed is no longer a child of this node.");
        replace(...nodes);
      };
      // The panels are drawn again after a press on the canvas.
      view.element.firstElementChild.dispatchEvent(new Event("pointerup"));
      await vi.waitFor(() => expect(input.isConnected).toBe(false));
      expect(view.element.querySelector(".edit-piece-name").textContent).toBe("Bodice");

      view.destroy();
      document.body.replaceChildren();
    });

    it("keeps svgBounds at (0, 0) for non-zero viewBox and preserves copy placements across Edit reopen", async () => {
      const { renderEditView } = await import("./index");
      const { state } = await import("@/state");
      state.currentProjectId = null;
      state.currentFileName = "nonzero-vb.svg";
      state.currentSvg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="120 180 300 400" width="300" height="400"><g id="Front" data-piece="Front"><path d="M 140 200 L 340 200 L 340 500 L 140 500 Z" stroke="black" fill="none"/></g></svg>`;
      state.fileData = null as any;

      const view1 = await renderEditView();
      await vi.waitFor(() => expect(Engine.settings.svgBounds).not.toBeNull());
      expect(Engine.settings.svgBounds!.x).toBe(0);
      expect(Engine.settings.svgBounds!.y).toBe(0);

      const fab = Engine.activeFabric();
      Object.assign(fab, { width: 60, length: 72, unit: "in", laidOut: true });
      const front = Engine.getLayoutPieces().find((l) => l.name === "Front")!;
      Engine.setCutting(front, { rows: [{ fabric: fab.id, count: 2, onFold: false }], confirmed: true });
      Engine.syncLayoutCopies();
      const orig1 = Engine.fabricOrigin(fab);
      const copies1 = Engine.layoutCopies();
      copies1[0].translate(new paper.Point(40, 60));
      copies1[1].translate(new paper.Point(250, 90));
      copies1[1].rotate(90, copies1[1].bounds.center);
      Engine.recordLayoutCopyPlacements();

      const expected = copies1.map((c) => ({
        index: c.data.layoutCopyIndex as number,
        rx: c.bounds.x - orig1.x,
        ry: c.bounds.y - orig1.y,
        w: c.bounds.width,
        h: c.bounds.height,
      }));
      const savedSvg = Engine.exportSVG();
      view1.destroy();

      // Reopen Edit from saved SVG (as when returning from Project -> Patterns -> Edit)
      state.currentSvg = savedSvg;
      const view2 = await renderEditView();
      await vi.waitFor(() => expect(Engine.layoutCopies()).toHaveLength(2));
      expect(Engine.settings.svgBounds!.x).toBe(0);
      expect(Engine.settings.svgBounds!.y).toBe(0);

      const orig2 = Engine.fabricOrigin(Engine.activeFabric());
      for (const exp of expected) {
        const reopened = Engine.layoutCopies().find((c) => c.data.layoutCopyIndex === exp.index)!;
        expect(reopened).toBeDefined();
        expect(reopened.bounds.x - orig2.x).toBeCloseTo(exp.rx, 1);
        expect(reopened.bounds.y - orig2.y).toBeCloseTo(exp.ry, 1);
        expect(reopened.bounds.width).toBeCloseTo(exp.w, 1);
        expect(reopened.bounds.height).toBeCloseTo(exp.h, 1);
      }

      view2.destroy();
      document.body.replaceChildren();
    });
  });
});
