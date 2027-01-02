import { describe, it, expect, beforeEach, afterEach } from "vitest";
import paper from "paper";
import * as Engine from "../engine";
import * as AlterEngine from "../alter-engine";
import { renderAlterations } from "../drawer-alterations";
import type { FishEyeDartSettings } from "./types";

/** A dress back 10" wide (96 to the inch), its waist seam along the top at y = 100, from x = 100 to 1060. */
describe("A fish-eye dart", () => {
  let scope: paper.PaperScope;
  const alter = AlterEngine.alterState;
  const P = (x: number, y: number) => new paper.Point(x, y);
  const working = () => scope.project.layers.find((l) => l.name === alter.alteredLayerName)!;
  const outline = () =>
    (working().getItems({ match: (i: paper.Item) => i.className === "Path" && (i as paper.Path).closed && !i.data?.isHelper && !i.data?.isDartLegs }) as paper.Path[]).sort(
      (a, b) => b.bounds.area - a.bounds.area
    )[0];
  const marked = () => working().getItems({ match: (i: paper.Item) => !!i.data?.isDartLegs }) as paper.Path[];
  const def = () => AlterEngine.openDefinition()!;

  /** A fish-eye from (580, top) to (580, 500), 1" wide. */
  function fishEye(top: number) {
    const piece = new scope.Layer({ name: "Dress back" });
    piece.activate();
    new scope.Path({ segments: [[100, 100], [1060, 100], [1060, 1060], [100, 1060]], closed: true, strokeColor: "black", parent: piece });
    Engine.settings.activeLayerName = "Dress back";
    AlterEngine.startAlteration("dart", "fishEye");
    def().moveHandle!("end0", P(580, top));
    def().moveHandle!("end1", P(580, 500));
    alter.spreadAmount = 1;
    AlterEngine.refreshAlteration();
  }

  beforeEach(() => {
    Object.assign(Engine.settings, JSON.parse(JSON.stringify(Engine.defaultSettings)));
    scope = new paper.PaperScope();
    scope.setup(new paper.Size(800, 600));
    Engine.setPaperScope(scope);
    AlterEngine.setSeamAllowanceUnit("in");
    AlterEngine.setSeamAllowance("0");
  });

  afterEach(() => {
    AlterEngine.cancelAlteration();
    scope.project.clear();
  });

  it("starts up and down the middle of the piece, and isn't made until it has a width", () => {
    const piece = new scope.Layer({ name: "Dress back" });
    piece.activate();
    new scope.Path({ segments: [[100, 100], [1060, 100], [1060, 1060], [100, 1060]], closed: true, strokeColor: "black", parent: piece });
    Engine.settings.activeLayerName = "Dress back";
    AlterEngine.startAlteration("dart", "fishEye");
    expect(AlterEngine.dartKind()).toBe("fishEye");
    const handles = Object.fromEntries(def().handles!().map((h) => [h.key, h.point.round()]));
    expect(handles).toEqual({ end0: P(580, 340), end1: P(580, 820) });
    expect(AlterEngine.isAlterationReady()).toBe(false);
  });

  it("is a diamond inside the piece, as wide as asked in the middle, with a handle there for its width", () => {
    fishEye(200);
    expect(AlterEngine.isAlterationReady()).toBe(true);
    const [diamond] = marked();
    expect(diamond.closed).toBe(true);
    expect(diamond.segments.map((s) => s.point.round())).toEqual([P(580, 200), P(532, 350), P(580, 500), P(628, 350)]);
    // The cutting line isn't changed.
    expect(outline().segments).toHaveLength(4);
    def().moveHandle!("width", P(580 + 72, 350));
    expect(alter.spreadAmount).toBeCloseTo(1.5);
  });

  it("is a dart from the waist seam where it crosses it, with its legs where the diamond meets the seam and a cap", () => {
    fishEye(40);
    expect(AlterEngine.isAlterationReady()).toBe(true);
    const [legs] = marked();
    expect(legs.closed).toBe(false);
    const [a, tip, b] = legs.segments.map((s) => s.point);
    expect(tip.round()).toEqual(P(580, 500));
    // The diamond's sides cross the waist 12.5 either side of the middle (they run from 48 out at y = 270 to 0 at y = 40).
    expect(a.y).toBeCloseTo(100);
    expect(b.y).toBeCloseTo(100);
    expect(Math.abs(a.x - 580)).toBeCloseTo(48 * (60 / 230), 6);
    expect(Math.abs(b.x - 580)).toBeCloseTo(48 * (60 / 230), 6);
    // The cap stands out of the waist between them, a little: the dart is narrow for its length.
    expect(outline().segments.some((s) => s.point.y < 99.9 && Math.abs(s.point.x - 580) < 1)).toBe(true);
  });

  it("can't be made with both ends off the piece, or running off its side", () => {
    fishEye(40);
    def().moveHandle!("end1", P(580, 60));
    expect(AlterEngine.isAlterationReady()).toBe(false);
    def().moveHandle!("end0", P(1040, 200));
    def().moveHandle!("end1", P(1040, 500));
    expect(AlterEngine.isAlterationReady()).toBe(false);
  });

  it("is saved as a fish-eye, and opens again as one", () => {
    fishEye(200);
    AlterEngine.commitAlteration();
    const piece = scope.project.layers.find((l) => l.name === "Dress back (Altered)")!;
    const saved = AlterEngine.settingsOf(AlterEngine.alterationSteps(piece)[0]) as FishEyeDartSettings;
    expect(saved).toMatchObject({ kind: "fishEye", ends: [{ x: 580, y: 200 }, { x: 580, y: 500 }], width: 1 });
    AlterEngine.changeStep(piece, 0);
    expect(AlterEngine.dartKind()).toBe("fishEye");
    expect(marked()[0].closed).toBe(true);
  });

  describe("across a seam on both pieces", () => {
    const named = (name: string | null) => scope.project.layers.find((l) => l.name === name)!;
    const legsOn = (layer: paper.Layer) =>
      (layer.getItems({ match: (i: paper.Item) => !!i.data?.isDartLegs }) as paper.Path[])[0].segments.map((s) => s.point);
    const edge = (layer: paper.Layer) =>
      layer.getItems({ match: (i: paper.Item) => i.className === "Path" && (i as paper.Path).closed && !i.data?.isDartLegs })[0] as paper.Path;

    /** A bodice back, its waist along the bottom at y = 1000 from x = 100 to 1060, and a skirt whose waist is at the top. */
    function pieces(skirtWaist: number[][] = [[2000, 300], [2960, 300]], dartAt = 340) {
      const bodice = new scope.Layer({ name: "Bodice", data: { cutInfo: { quantity: 2 } } });
      new scope.Path({ segments: [[100, 100], [1060, 100], [1060, 1000], [100, 1000]], closed: true, strokeColor: "black", parent: bodice });
      const skirt = new scope.Layer({ name: "Skirt", data: { cutInfo: { quantity: 1 } } });
      new scope.Path({ segments: [...skirtWaist, [2960, 1800], [2000, 1800]], closed: true, strokeColor: "black", parent: skirt });
      bodice.activate();
      Engine.settings.activeLayerName = "Bodice";
      AlterEngine.startAlteration("dart", "fishEye");
      // Widest at the waist: 400 up into the bodice, 400 down into the skirt.
      def().moveHandle!("end0", P(dartAt, 600));
      def().moveHandle!("end1", P(dartAt, 1400));
      alter.spreadAmount = 1;
      AlterEngine.refreshAlteration();
      return { bodice, skirt };
    }

    it("makes a dart on each, as wide at the seam and as far along it, each with its own point and cap", () => {
      const { skirt } = pieces();
      expect(AlterEngine.fishEyeOtherPieces().map((l) => l.name)).toEqual(["Skirt"]);
      AlterEngine.setFishEyeOtherPiece(skirt);
      expect(AlterEngine.isAlterationReady()).toBe(true);
      const upper = legsOn(working());
      const lower = legsOn(named(alter.cfAlteredLayerName));
      expect(upper[0].getDistance(upper[2])).toBeCloseTo(96);
      expect(lower[0].getDistance(lower[2])).toBeCloseTo(96);
      // 240 along the waist from its left end on both.
      expect(lower[0].add(lower[2]).divide(2).round()).toEqual(P(2240, 300));
      expect(lower[1].round()).toEqual(P(2240, 700));
      // Each cutting line stands out between the legs, and no farther off the seam than the dart's shape needs.
      expect(edge(working()).bounds.bottom).toBeGreaterThan(1000);
      expect(edge(named(alter.cfAlteredLayerName)).bounds.top).toBeLessThan(300);
    });

    it("points to where the other piece is chosen once it crosses the seam, until one is", () => {
      const { skirt } = pieces();
      const hints = () => alter.helperGroup!.children.some((c) => c.className === "PointText" && (c as paper.PointText).content.includes("Rest goes on"));
      expect(AlterEngine.fishEyeCrosses()).toBe(true);
      expect(hints()).toBe(true);
      AlterEngine.setFishEyeOtherPiece(skirt);
      expect(AlterEngine.fishEyeCrosses()).toBe(true);
      expect(hints()).toBe(false);
      AlterEngine.setFishEyeOtherPiece(null);
      const [end] = (def().current() as FishEyeDartSettings).ends;
      def().moveHandle!("end1", P(end.x, 900));
      expect(AlterEngine.fishEyeCrosses()).toBe(false);
      expect(hints()).toBe(false);
    });

    it("presses both darts the same way, and slants the same way", () => {
      const { skirt } = pieces();
      AlterEngine.setFishEyeOtherPiece(skirt);
      // Slanted: the skirt's end is 80 to the right of the bodice's.
      def().moveHandle!("end0", P(300, 600));
      def().moveHandle!("end1", P(380, 1400));
      const [l, tip, r] = legsOn(named(alter.cfAlteredLayerName));
      expect(tip.x - (l.x + r.x) / 2).toBeCloseTo(40, 0);
      // How far the cap's point is from the dart's: it depends on the leg it's pressed toward.
      const reach = (layer: paper.Layer) => {
        const [a, t, b] = legsOn(layer);
        const cap = edge(layer).segments.map((s) => s.point).find((p) => Math.abs(p.x - (a.x + b.x) / 2) < 20 && p.getDistance(a) > 1 && p.getDistance(b) > 1)!;
        return cap.getDistance(t);
      };
      const before = [reach(working()), reach(named(alter.cfAlteredLayerName))];
      // Turned half round, a slanted diamond is the same, so the skirt's dart pressed left is the bodice's
      // pressed right. Pressed to opposite sides, the two would be the same instead.
      expect(Math.abs(before[0] - before[1])).toBeGreaterThan(1);
      AlterEngine.pressDartOtherWay();
      const after = [reach(working()), reach(named(alter.cfAlteredLayerName))];
      expect(after[0]).toBeCloseTo(before[1], 1);
      expect(after[1]).toBeCloseTo(before[0], 1);
    });

    it("keeps the legs as far apart on a curved, turned waist, where it's dragged to", () => {
      const { skirt } = pieces();
      const outline = edge(skirt);
      outline.segments[0].handleOut = P(300, 80);
      outline.segments[1].handleIn = P(-300, 80);
      outline.rotate(20);
      AlterEngine.setFishEyeOtherPiece(skirt);
      const to = outline.curves[0].getPointAtTime(0.6);
      def().moveHandle!("other", to);
      expect(AlterEngine.isAlterationReady()).toBe(true);
      const [a, tip, b] = legsOn(named(alter.cfAlteredLayerName));
      expect(a.getDistance(b)).toBeCloseTo(96, 1);
      expect(outline.getNearestPoint(a).getDistance(a)).toBeLessThan(0.1);
      expect(outline.getNearestPoint(b).getDistance(b)).toBeLessThan(0.1);
      expect(tip.getDistance(a.add(b).divide(2))).toBeCloseTo(400, 0);
      expect(outline.contains(tip)).toBe(true);
    });

    it("is made on this piece only when it doesn't cross the seam, or doesn't fit on the other piece", () => {
      const { skirt } = pieces();
      const said = () => alter.helperGroup!.children.some((c) => c.className === "PointText" && (c as paper.PointText).content.includes("only on this piece"));
      AlterEngine.setFishEyeOtherPiece(skirt);
      def().moveHandle!("other", P(2010, 300));
      expect(AlterEngine.isAlterationReady()).toBe(true);
      expect(legsOn(working())).toHaveLength(3);
      expect(said()).toBe(true);
      def().moveHandle!("other", P(2400, 300));
      expect(AlterEngine.isAlterationReady()).toBe(true);
      expect(said()).toBe(false);
      def().moveHandle!("end1", P(340, 900));
      expect(AlterEngine.isAlterationReady()).toBe(true);
      expect(said()).toBe(true);
      // The piece it isn't on is left as it was.
      AlterEngine.commitAlteration();
      expect(named("Bodice (Altered)")).toBeTruthy();
      expect(scope.project.layers.some((l) => l.name === "Skirt (Altered)")).toBe(false);
      expect(named("Skirt").visible).toBe(true);
    });

    it("is changed from either piece, undone on both, and cancelled on both", () => {
      const { bodice, skirt } = pieces();
      AlterEngine.setFishEyeOtherPiece(skirt);
      def().moveHandle!("other", P(2400, 300));
      AlterEngine.commitAlteration();
      const [upper, lower] = [named("Bodice (Altered)"), named("Skirt (Altered)")];
      expect([bodice.visible, skirt.visible, upper.visible, lower.visible]).toEqual([false, false, true, true]);
      const { other } = upper.data.alterationRecord.settings;
      expect(other.originalLayerName).toBe("Skirt");
      expect(other.at.x).toBeCloseTo(2400);
      expect(other.at.y).toBeCloseTo(300);
      expect(lower.data.alterationRecord.partOf).toBe("Bodice (Altered)");
      expect([upper.data.cutInfo.quantity, lower.data.cutInfo.quantity]).toEqual([2, 1]);

      AlterEngine.reopenAlteration(lower);
      expect(AlterEngine.dartKind()).toBe("fishEye");
      expect(AlterEngine.fishEyeOtherPiece()).toBe("Skirt");
      expect(legsOn(named(alter.cfAlteredLayerName))[1].round()).toEqual(P(2400, 700));
      AlterEngine.commitAlteration({ again: true });
      AlterEngine.revertAlteration(named("Skirt (Altered)"));
      expect(scope.project.layers.map((l) => l.name).sort()).toEqual(["Bodice", "Skirt"]);
      expect(bodice.visible && skirt.visible).toBe(true);

      Engine.settings.activeLayerName = "Bodice";
      AlterEngine.startAlteration("dart", "fishEye");
      AlterEngine.setFishEyeOtherPiece(skirt);
      AlterEngine.cancelAlteration();
      expect(scope.project.layers.map((l) => l.name).sort()).toEqual(["Bodice", "Skirt"]);
      expect(bodice.visible && skirt.visible).toBe(true);
    });

    it("stays on both pieces when it's opened again and cancelled, or saved while it's open", () => {
      const { skirt } = pieces();
      AlterEngine.setFishEyeOtherPiece(skirt);
      AlterEngine.commitAlteration();
      // As in a pattern saved and opened again, where the pieces put away are listed as hidden.
      Engine.settings.hiddenPieceNames = ["Bodice", "Skirt"];
      const state = () => scope.project.layers.map((l) => [l.name, l.visible, l.bounds.toString()]);
      const before = state();
      const saved = Engine.exportSVG();

      AlterEngine.reopenAlteration(named("Skirt (Altered)"));
      alter.spreadAmount = 2;
      AlterEngine.refreshAlteration();
      const open = state();
      expect(Engine.exportSVG()).toBe(saved);
      // The save leaves it open as it was.
      expect(state()).toEqual(open);
      AlterEngine.setFishEyeOtherPiece(null);
      AlterEngine.cancelAlteration();

      expect(state()).toEqual(before);
      expect(Engine.settings.hiddenPieceNames).toEqual(["Bodice", "Skirt"]);
      expect(Engine.settings.activeLayerName).toBe("Bodice (Altered)");
      expect(legsOn(named("Skirt (Altered)"))).toHaveLength(3);
    });

    it("can be carried onto the other piece later, and taken off it again", () => {
      const { skirt } = pieces();
      AlterEngine.commitAlteration();
      AlterEngine.changeStep(named("Bodice (Altered)"), 0);
      AlterEngine.setFishEyeOtherPiece(skirt);
      AlterEngine.commitAlteration();
      expect(scope.project.layers.filter((l) => l.visible).map((l) => l.name).sort()).toEqual(["Bodice (Altered)", "Skirt (Altered)"]);
      expect(scope.project.layers).toHaveLength(4);

      // As in a pattern saved and opened again, where the pieces put away are listed as hidden.
      Engine.settings.hiddenPieceNames = ["Bodice", "Skirt"];
      AlterEngine.reopenAlteration(named("Bodice (Altered)"));
      AlterEngine.setFishEyeOtherPiece(null);
      AlterEngine.commitAlteration();
      expect(Engine.isLayerVisible(skirt)).toBe(true);
      expect(scope.project.layers.filter((l) => l.visible).map((l) => l.name).sort()).toEqual(["Bodice (Altered)", "Skirt"]);
      expect(AlterEngine.alterationSteps(named("Bodice (Altered)"))).toHaveLength(1);
    });

    it("keeps the earlier alterations in the piece's list", () => {
      const { skirt } = pieces();
      AlterEngine.cancelAlteration();
      Engine.settings.activeLayerName = "Bodice";
      AlterEngine.startAlteration("dart", "fishEye");
      alter.spreadAmount = 0.5;
      AlterEngine.refreshAlteration();
      AlterEngine.commitAlteration();
      AlterEngine.startAlteration("dart", "fishEye");
      def().moveHandle!("end0", P(340, 600));
      def().moveHandle!("end1", P(340, 1400));
      alter.spreadAmount = 1;
      AlterEngine.setFishEyeOtherPiece(skirt);
      const rows = () => {
        const layer = named(alter.mode === "none" ? "Bodice (Altered 2)" : alter.alteredLayerName);
        const panel = renderAlterations(layer, { refresh: () => {}, refreshCanvas: () => {} }, () => {}, () => {})!;
        return [...panel.querySelectorAll(".edit-alter-step")].map((r) => [r.querySelector(".edit-alter-step-amount")!.textContent, r.getAttribute("aria-disabled")]);
      };
      expect(rows().map(([amount]) => amount)).toEqual(["1/2 in", "1 in"]);
      AlterEngine.commitAlteration();
      expect(rows()).toEqual([["1/2 in", "true"], ["1 in", null]]);
    });

    it("goes on a skirt that's been altered, which comes back as it was when it's undone", () => {
      const { skirt } = pieces();
      AlterEngine.cancelAlteration();
      Engine.settings.activeLayerName = "Skirt";
      AlterEngine.startAlteration("dart", "fishEye");
      alter.spreadAmount = 0.5;
      AlterEngine.refreshAlteration();
      AlterEngine.commitAlteration();
      Engine.settings.activeLayerName = "Bodice";
      AlterEngine.startAlteration("dart", "fishEye");
      def().moveHandle!("end0", P(340, 600));
      def().moveHandle!("end1", P(340, 1400));
      alter.spreadAmount = 1;
      AlterEngine.setFishEyeOtherPiece(named("Skirt (Altered)"));
      AlterEngine.commitAlteration();
      expect(Engine.getLayoutPieces().map((l) => l.name).sort()).toEqual(["Bodice (Altered)", "Skirt (Altered 2)"]);
      AlterEngine.revertAlteration(named("Bodice (Altered)"));
      expect(Engine.getLayoutPieces().map((l) => l.name).sort()).toEqual(["Bodice", "Skirt (Altered)"]);
      expect(AlterEngine.alterationSteps(named("Skirt (Altered)"))).toHaveLength(1);
      expect(skirt.visible).toBe(false);
    });
  });
});
