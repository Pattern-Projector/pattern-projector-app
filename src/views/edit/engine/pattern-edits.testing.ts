/** Patterns and edits made at random, for tests of what's kept of the pattern between changes. */
import paper from "paper";

/** Numbers from 0 to 1, the same each time for a seed. */
export function random(seed: number) {
  return () => {
    seed = (seed * 1664525 + 1013904223) % 4294967296;
    return seed / 4294967296;
  };
}

const hex = (rnd: () => number) => `#${Math.floor(rnd() * 0xffffff).toString(16).padStart(6, "0")}`;

/**
 * A pattern with what snapshots leave out mixed in: the background, a helper layer, helpers at the
 * top of a layer and deep in a piece, and (unless `noCopies`) a layer of layout copies, whose
 * helpers are kept.
 */
export function makePattern(scope: paper.PaperScope, noCopies = false) {
  const bg = new scope.Layer({ name: "Background", locked: true });
  bg.addChild(new scope.Group({ name: "fabricBoundary", data: { isHelper: true } }));
  const front = new scope.Layer({ name: "Front", data: { cutting: { rows: [{ count: 1 }] } } });
  const piece = new scope.Group({ data: { piece: "front" } });
  piece.addChild(new scope.Path.Rectangle({ point: [10, 10], size: [50, 80], strokeColor: "#000000", data: { styleGroupId: "a" } }));
  piece.addChild(new scope.Path.Line({ from: [10, 50], to: [60, 50], strokeColor: "#ff0000", dashArray: [4, 2] }));
  const inner = new scope.Group();
  inner.addChild(new scope.Path.Circle({ center: [30, 30], radius: 5, strokeColor: "#0000ff" }));
  inner.addChild(new scope.Path.Line({ from: [0, 0], to: [5, 5], strokeColor: "#00ff00", data: { isHelper: true } }));
  piece.addChild(inner);
  front.addChild(new scope.PointText({ point: [20, 120], content: "Front", fillColor: "#000000", fontSize: 12 }));
  front.addChild(new scope.Path.Line({ from: [0, 0], to: [100, 0], strokeColor: "#888888", data: { isHelper: true } }));
  const back = new scope.Layer({ name: "Back" });
  back.addChild(new scope.Path.Rectangle({ point: [200, 10], size: [60, 90], strokeColor: "#000000" }));
  back.addChild(new scope.Path({ segments: [[200, 150], [260, 170], [230, 200]], closed: true, strokeColor: "#000000", fillColor: "#eeeeee" }));
  const helpers = new scope.Layer({ name: "Overlay", data: { isHelper: true } });
  helpers.addChild(new scope.Path.Line({ from: [0, 0], to: [1, 1], strokeColor: "#000000" }));
  if (!noCopies) {
    const copies = new scope.Layer({ name: "copies", data: { isLayoutCopy: true } });
    copies.addChild(new scope.Path.Rectangle({ point: [400, 10], size: [10, 10], strokeColor: "#000000", data: { isLayoutCopy: true } }));
    copies.addChild(new scope.Path.Line({ from: [400, 0], to: [410, 0], strokeColor: "#000000", data: { isHelper: true } }));
  }
  front.activate();
}

/** Something done to the pattern at random, of all the kinds of change there are. */
export function makeEdit(scope: paper.PaperScope, rnd: () => number, n: number, { visibility = true, copies = true } = {}) {
  const project = scope.project;
  const pick = <T,>(list: T[]): T | undefined => list[Math.floor(rnd() * list.length)];
  const isHelper = (i: paper.Item) => !!i.data?.isHelper && !i.data?.isLayoutCopy;
  const layers = () => project.layers.filter((l) => l.name !== "Background" && !isHelper(l) && (copies || !l.data?.isLayoutCopy));
  const parts = () => layers().flatMap((l) => l.children.filter((c) => !isHelper(c)));
  const all = () => layers().flatMap((l) => l.getItems({ match: (i: paper.Item) => !isHelper(i) }));
  const paths = () => all().filter((i): i is paper.Path => i instanceof paper.Path && i.segments.length > 0);
  const groups = () => all().filter((i): i is paper.Group => i.className === "Group");
  const kinds: (() => void)[] = [
    () => pick(layers())?.insertChild(Math.floor(rnd() * 4), new scope.Path.Line({ from: [rnd() * 300, rnd() * 300], to: [rnd() * 300, rnd() * 300], strokeColor: hex(rnd), insert: false })),
    () => pick(groups())?.addChild(new scope.Path.Circle({ center: [rnd() * 300, rnd() * 300], radius: 3, strokeColor: hex(rnd), insert: false })),
    () => pick(parts())?.remove(),
    () => {
      const part = pick(parts());
      const to = pick(layers());
      if (part && to) to.insertChild(Math.floor(rnd() * (to.children.length + 1)), part);
    },
    () => {
      const a = pick(parts());
      const b = pick(parts());
      if (a && b && a !== b) a.insertBelow(b);
    },
    () => {
      const path = pick(paths());
      if (path) path.segments[0].point = path.segments[0].point.add(new scope.Point(rnd() * 10, rnd() * 10));
    },
    () => {
      const path = pick(paths());
      if (path) path.strokeColor = new scope.Color(hex(rnd));
    },
    () => {
      const item = pick(all());
      if (item) item.translate(new scope.Point(rnd() * 5, 0));
    },
    // data, which paper.js doesn't say has changed: in place, deep in it, and replaced.
    () => {
      const item = pick(all());
      if (item) item.data.n = n;
    },
    () => {
      const item = pick(all());
      if (item) {
        item.data.meta ??= { list: [] };
        item.data.meta.list.push(n);
      }
    },
    () => {
      const item = pick(all());
      if (item) item.data = { replaced: n };
    },
    () => {
      const layer = pick(layers());
      if (layer) layer.data.cutting = { rows: [{ count: n % 3 }] };
    },
    () => {
      const layer = pick(layers());
      if (layer) layer.name = `Piece ${n}`;
    },
    () => {
      if (!visibility) return;
      const layer = pick(layers());
      if (layer) layer.visible = !layer.visible;
    },
    () => {
      const item = pick(all());
      if (item) item.selected = !item.selected;
    },
    () => {
      const group = pick(groups());
      if (group) group.addChild(new scope.Path.Line({ from: [0, 0], to: [n, n], strokeColor: "#000000", data: { isHelper: true }, insert: false }));
    },
    () => {
      const helper = pick(project.getItems({ match: (i: paper.Item) => isHelper(i) && i.parent?.className === "Group" }));
      helper?.remove();
    },
    () => pick(layers())?.addChild(new scope.Path.Line({ from: [0, 0], to: [n, 1], strokeColor: "#000000", data: { isHelper: true }, insert: false })),
    () => {
      const text = pick(all().filter((i): i is paper.PointText => i instanceof paper.PointText));
      if (text) text.content = `Text ${n}`;
    },
    () => {
      const layer = new scope.Layer({ name: `Layer ${n}`, insert: false });
      project.insertLayer(1 + Math.floor(rnd() * project.layers.length), layer);
      layer.addChild(new scope.Path.Rectangle({ point: [rnd() * 100, rnd() * 100], size: [10, 10], strokeColor: "#000000", insert: false }));
    },
    () => {
      if (layers().length > 1) pick(layers())?.remove();
    },
  ];
  pick(kinds)!();
}
