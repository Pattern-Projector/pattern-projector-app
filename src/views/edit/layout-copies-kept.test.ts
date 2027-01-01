/** The copies on the fabrics are kept while their piece stays as it is: whatever's done, they're as they'd be made afresh. */
import { beforeEach, describe, expect, it } from "vitest";
import paper from "paper";
import { state } from "@/state";
import * as Engine from "./engine";
import { random } from "./engine/pattern-edits.testing";

let scope: paper.PaperScope;

beforeEach(() => {
  // Nothing's recorded for a pattern without a name.
  state.currentFileName = "test.svg";
  Object.assign(Engine.settings, JSON.parse(JSON.stringify(Engine.defaultSettings)));
  Engine.settings.fabrics.forEach((f) => Object.assign(f, { width: 60, unit: "in" }));
  scope = new paper.PaperScope();
  scope.setup(new paper.Size(2000, 1500));
  Engine.setPaperScope(scope);
  scope.project.clear();
  addPiece("Front", 0, { rows: [{ fabric: "main", count: 1, onFold: true }], confirmed: true });
  addPiece("Back", 500, { rows: [{ fabric: "main", count: 2, onFold: false }], confirmed: true });
  addPiece("Sleeve", 1000, { rows: [{ fabric: "main", count: 2, onFold: false }], confirmed: true });
  scope.project.layers[0].activate();
  Engine.resetHistory();
  Engine.autofitPieces();
  commit();
});

/** A piece that isn't the same turned over, with a line on a layer and one put in a group. */
function addPiece(name: string, x: number, cutting: object) {
  new scope.Layer({ name, data: { cutting } });
  new scope.Path({ segments: [[x, 0], [x + 300, 40], [x + 260, 500], [x, 500]], closed: true, strokeColor: "#000000" });
  new scope.Path.Line({ from: [x + 50, 100], to: [x + 200, 130], strokeColor: "#ff0000", data: { layer: "marks" } });
  new scope.Group([new scope.Path.Circle({ center: [x + 80, 200], radius: 8, strokeColor: "#0000ff" })]);
}

/** Records what's been done as a step, as the app does after each gesture. */
function commit() {
  Engine.saveSettings();
  Engine.commitHistory();
}

const piece = (name: string) => scope.project.layers.find((l) => l.name === name)!;
const copiesOf = (name: string) => Engine.layoutCopies().filter((c) => c.data.layoutCopyOf === name);

/** The copies in order, and how much fabric they use, as text: to a thousandth, as moving them along can be off by less. */
function shown(): string {
  const describeItem = (i: paper.Item): unknown => [
    i.className,
    i.visible,
    i.data,
    i.strokeColor?.toCSS(true),
    i.children?.map(describeItem) ?? (i as paper.Path).segments?.map((s) => [s.point.x, s.point.y, s.handleIn.x, s.handleIn.y, s.handleOut.x, s.handleOut.y]),
  ];
  const round = (_: string, v: unknown) => (typeof v === "number" ? Math.round(v * 1000) / 1000 + 0 : v);
  return JSON.stringify([Engine.layoutCopies().map(describeItem), Engine.getLayoutSummary()], round, 1);
}

/** The same with every copy made again from its piece. */
function afresh(): string {
  Engine.layoutCopiesGroup()!.removeChildren();
  Engine.syncLayoutCopies();
  return shown();
}

describe("the copies kept on the fabrics", () => {
  it("only makes a changed piece's copies again", () => {
    const [front, back, sleeve] = ["Front", "Back", "Sleeve"].map(copiesOf);
    const version = Engine.layoutCopiesVersion();
    Engine.syncLayoutCopies();
    expect(Engine.layoutCopiesVersion()).toBe(version);
    (piece("Back").children[0] as paper.Path).segments[1].point.x += 20;
    commit();
    expect(copiesOf("Front")).toEqual(front);
    expect(copiesOf("Sleeve")).toEqual(sleeve);
    expect(copiesOf("Back")).toHaveLength(2);
    expect(copiesOf("Back").some((c) => back.includes(c))).toBe(false);
    expect(Engine.layoutCopiesVersion()).toBeGreaterThan(version);
    Engine.undo();
    expect(copiesOf("Front")).toEqual(front);
  });

  it("leaves the copies shown as they are when saving", () => {
    const before = Engine.layoutCopies();
    const order = Engine.layoutCopiesGroup()!.parent.children.slice();
    const saved = Engine.exportSVG();
    expect(saved).toContain("<use");
    expect(Engine.layoutCopies()).toEqual(before);
    expect(Engine.layoutCopiesGroup()!.parent.children).toEqual(order);
    expect(Engine.exportSVG()).toBe(saved);
  });

  it("keeps how much fabric's used right when a copy's moved, and when the fabric's moved along", () => {
    const used = Engine.getLayoutSummary()!.usedLength;
    for (const copy of Engine.layoutCopies()) copy.translate(new scope.Point(0, 96));
    expect(Engine.getLayoutSummary()!.usedLength).toBeCloseTo(used + 1, 3);
    Engine.pushHistory();
    const corner = Engine.fabricOrigin().x;
    piece("Front").addChild(new scope.Path.Line({ from: [1300, 0], to: [1900, 50], strokeColor: "#000000", insert: false }));
    commit();
    expect(Engine.fabricOrigin().x).toBeGreaterThan(corner);
    expect(shown()).toBe(afresh());
  });

  it("doesn't take the copies for lines of the pattern when telling its sizes apart", () => {
    const line = piece("Front").children[1];
    Engine.syncLayoutCopies();
    const copied = copiesOf("Front")[0].children[1];
    const layerOf = new Map([["red", "size-1"]]);
    Engine.settings.patternLayers = [{ id: "size-1", name: "1", visible: true }];
    Engine.putOnLayers(layerOf, (i) => (i.strokeColor?.toCSS(true) === "#ff0000" ? "red" : null));
    expect(line.data.layer).toBe("size-1");
    expect(copied.data.layer).toBe("marks");
  });

  it.each([1, 2, 3, 4, 5, 6])("are as they'd be made afresh after anything's changed (%i)", (seed) => {
    const rnd = random(seed);
    const pick = <T,>(list: readonly T[]) => list[Math.floor(rnd() * list.length)];
    const pieces = () => Engine.getLayoutPieces();
    const path = () => pick(pieces()).children.find((c) => c.className === "Path") as paper.Path;
    const edits: (() => void)[] = [
      () => void path().segments[pick([0, 1, 2, 3])]?.point.set(path().segments[0].point.add([rnd() * 300, rnd() * 300])),
      () => pick(pieces()).addChild(new scope.Path.Rectangle({ point: [rnd() * 1800, rnd() * 900], size: [30, 40], strokeColor: "#00ff00", insert: false })),
      () => void (path().strokeColor = new scope.Color(pick(["#123456", "#654321"]))),
      () => void (path().data = { ...path().data, note: rnd() }),
      () => pick(pieces()).translate(new scope.Point(rnd() * 50, rnd() * 50)),
      () => pick(Engine.layoutCopies())?.translate(new scope.Point(rnd() * 40, rnd() * 40)),
      () => pick(Engine.layoutCopies())?.rotate(90),
      () => Engine.setCutChoice(pick(pieces()), pick(["one", "pair", "fold", "skip"])),
      () => Engine.setFabricFolded(Engine.activeFabric(), !Engine.activeFabric().folded),
      () => {
        Engine.settings.patternLayers = [{ id: "marks", name: "Marks", visible: rnd() < 0.5 }];
        Engine.showPatternLayers();
      },
      () => void Engine.undo(),
      () => void Engine.redo(),
      () => void Engine.exportSVG(),
    ];
    for (let n = 0; n < 25; n++) {
      const edit = pick(edits);
      Engine.pushHistory();
      edit();
      commit();
      Engine.syncLayoutCopies();
      const kept = shown();
      expect(kept, `after ${n + 1}: ${edit}`).toBe(afresh());
    }
  });
});
