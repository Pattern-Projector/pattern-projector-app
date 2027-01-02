import { describe, it, expect, beforeEach, afterEach } from "vitest";
import paper from "paper";
import * as Engine from "../engine";
import * as AlterEngine from "../alter-engine";

/** Marks to drag, and where to: near the piece's corners, then onto them. */
const MOVES: Record<string, [string, number, number][]> = {
  bicep_adjustment: [["cap", 300, 0], ["cap", 350, 100], ["left", 100, 400], ["right", 700, 300], ["right", 600, 400], ["hem", 350, 1600], ["hem", 340, 1600]],
  cap_fit: [["cap", 300, 0], ["cap", 350, 100], ["left", 100, 400], ["right", 700, 300], ["right", 600, 400], ["hem", 350, 1600], ["hem", 340, 1600]],
  tummy_adjustment: [["centreTop", 0, 0], ["centreTop", 180, 1600], ["sideTop", 520, 1600], ["centre", 120, 1000], ["centre", 152, 1000], ["side", 548, 1000]],
  dart: [["point", 350, 700], ["seam", 500, 1600], ["point", 300, 900]],
};

describe("dragging an alteration's marks", () => {
  let scope: paper.PaperScope;
  const alter = AlterEngine.alterState;
  const working = () => scope.project.layers.find((l) => l.name === alter.alteredLayerName)!;
  /** The altered piece as it is (not its guides), and what its marks and Apply say. */
  const result = () => ({
    lines: working().children.filter((c) => !c.data?.isHelper).map((c) => c.exportJSON({ precision: 3 })),
    handles: AlterEngine.openDefinition()!.handles!().map((h) => [h.key, h.point.round().toString()]),
    ready: AlterEngine.isAlterationReady(),
  });

  beforeEach(() => {
    Object.assign(Engine.settings, JSON.parse(JSON.stringify(Engine.defaultSettings)));
    scope = new paper.PaperScope();
    scope.setup(new paper.Size(800, 600));
    Engine.setPaperScope(scope);
    const piece = new scope.Layer({ name: "Sleeve" });
    const P = (x: number, y: number) => new scope.Point(x, y);
    const outline = new scope.Path({ closed: true, strokeColor: "#000000", parent: piece });
    outline.add(new scope.Segment(P(100, 400), P(0, 0), P(60, -10)));
    outline.add(new scope.Segment(P(350, 100), P(-120, 0), P(120, 0)));
    outline.add(new scope.Segment(P(600, 400), P(-60, -10), P(0, 0)));
    outline.add(P(520, 1600), P(180, 1600));
    Engine.settings.activeLayerName = "Sleeve";
  });

  afterEach(() => {
    AlterEngine.letGoOfPiece();
    AlterEngine.cancelAlteration();
    scope.project.clear();
  });

  /** Drags each mark, holding the piece while it moves or not, with the amount set from the start or not. */
  const dragAll = (id: AlterEngine.AlterationId, amount: number, hold: boolean) => {
    AlterEngine.startAlteration(id);
    alter.spreadAmount = amount;
    AlterEngine.refreshAlteration();
    const after = MOVES[id].map(([key, x, y]) => {
      if (hold) AlterEngine.holdPiece();
      // Twice, as a drag has many moves.
      for (const by of [3, 0]) AlterEngine.openDefinition()!.moveHandle!(key, new scope.Point(x + by, y));
      const now = result();
      AlterEngine.letGoOfPiece();
      return now;
    });
    AlterEngine.cancelAlteration();
    return after;
  };

  for (const id of Object.keys(MOVES) as AlterEngine.AlterationId[]) {
    it.each([0, 1])(`${id}: makes the same as working it all out for every move, at %s in`, (amount) => {
      const held = dragAll(id, amount, true);
      expect(held).toEqual(dragAll(id, amount, false));
    });
  }

  it("leaves the piece alone while the template's still being put on, and copies it afresh once let go", () => {
    AlterEngine.startAlteration("bicep_adjustment");
    const move = (x: number) => AlterEngine.openDefinition()!.moveHandle!("cap", new scope.Point(x, 0));
    AlterEngine.holdPiece();
    move(300);
    const line = working().children[0];
    move(310);
    expect(working().children[0]).toBe(line);
    AlterEngine.letGoOfPiece();
    move(320);
    expect(working().children[0]).not.toBe(line);
  });
});
