import { describe, it, expect, beforeEach } from "vitest";
import paper from "paper";
import * as Engine from "./engine";
import { cancelJoiningPieces, handleJoinPiecesTap, isJoiningPieces, isPickedToJoin, renderJoinChoices, renderJoinPiecesToolbar, startJoiningPieces } from "./join-pieces";

describe("Edit View: joining pieces from a piece's menu", () => {
  let scope: paper.PaperScope;
  const actions = { refresh: () => {}, refreshCanvas: () => {} };

  beforeEach(() => {
    cancelJoiningPieces();
    Object.assign(Engine.settings, JSON.parse(JSON.stringify(Engine.defaultSettings)));
    scope = new paper.PaperScope();
    scope.setup(new paper.Size(2000, 1500));
    Engine.setPaperScope(scope);
    scope.project.clear();
  });

  /** A back that was split into its cut line and its stitching line, and a sleeve. */
  function splitBack() {
    const back = new scope.Layer({ name: "Back" });
    const cut = new scope.Path.Rectangle({ from: [100, 100], to: [460, 560], strokeColor: "#111111", strokeWidth: 2 });
    const label = new scope.PointText({ point: [280, 300], content: "Back" });
    back.addChildren([cut, label]);
    const stitchLayer = new scope.Layer({ name: "Piece 2" });
    const stitch = new scope.Path.Rectangle({ from: [100, 160], to: [400, 500], strokeColor: "#111111", strokeWidth: 2 });
    const pieceLabel = new scope.PointText({ point: [250, 400], content: "Piece 2" });
    pieceLabel.data = { isPieceLabel: true };
    stitchLayer.addChildren([stitch, pieceLabel]);
    const sleeve = new scope.Layer({ name: "Sleeve" });
    sleeve.addChild(new scope.Path.Rectangle({ from: [700, 100], to: [900, 400], strokeColor: "#111111", strokeWidth: 2 }));
    back.activate();
    Engine.settings.activeLayerName = "Back";
    Engine.resetHistory("Opened");
    return { back, cut, label, stitchLayer, stitch, pieceLabel, sleeve };
  }

  it("joins the pieces tapped into the first, with the outer line as the inner one's seam allowance", () => {
    const { back, cut, label, stitchLayer, stitch, pieceLabel, sleeve } = splitBack();
    startJoiningPieces(back);
    expect(isJoiningPieces()).toBe(true);
    let toolbar = renderJoinPiecesToolbar(actions);
    expect((toolbar.querySelector(".edit-join-pieces-apply") as HTMLButtonElement).disabled).toBe(true);

    // A tap inside the stitching line picks that piece; a tap on the sleeve and again lets it go.
    expect(handleJoinPiecesTap(new scope.Point(250, 300), 1)).toBe(true);
    handleJoinPiecesTap(new scope.Point(800, 250), 1);
    handleJoinPiecesTap(new scope.Point(800, 250), 1);
    expect(isPickedToJoin(stitchLayer)).toBe(true);
    expect(isPickedToJoin(sleeve)).toBe(false);
    renderJoinChoices();
    expect(scope.project.getItems({ match: (i: paper.Item) => !!i.data?.isJoinChoice }).length).toBeGreaterThan(0);

    toolbar = renderJoinPiecesToolbar(actions);
    const join = toolbar.querySelector(".edit-join-pieces-apply") as HTMLButtonElement;
    expect(join.textContent).toContain("Join 2 pieces");
    join.click();

    expect(isJoiningPieces()).toBe(false);
    expect(scope.project.layers.map((l) => l.name)).toEqual(["Back", "Sleeve"]);
    expect(stitch.layer).toBe(back);
    expect(label.layer).toBe(back);
    // The stitching line's own name label goes: the piece is the Back.
    expect(pieceLabel.isInserted()).toBe(false);
    expect(cut.data.isSeamAllowance).toBe(true);
    expect(Engine.resolveSeamSourcePath(cut)).toBe(stitch);
    expect(Engine.settings.seamAllowanceDistance).toBe("0.625");
    expect(Engine.settings.activeLayerName).toBe("Back");

    // One step to undo.
    Engine.undo();
    expect(scope.project.layers.map((l) => l.name)).toEqual(["Back", "Piece 2", "Sleeve"]);
  });

  it("joins pieces side by side without making either a seam allowance", () => {
    const left = new scope.Layer({ name: "Left" });
    left.addChild(new scope.Path.Rectangle({ from: [100, 100], to: [400, 500], strokeColor: "#111111" }));
    const strip = new scope.Layer({ name: "Strip" });
    strip.addChild(new scope.Path.Rectangle({ from: [400, 100], to: [460, 500], strokeColor: "#111111" }));
    Engine.resetHistory("Opened");
    startJoiningPieces(left);
    handleJoinPiecesTap(new scope.Point(430, 300), 1);
    (renderJoinPiecesToolbar(actions).querySelector(".edit-join-pieces-apply") as HTMLButtonElement).click();
    expect(scope.project.layers.map((l) => l.name)).toEqual(["Left"]);
    expect(scope.project.getItems({ match: (i: paper.Item) => !!i.data?.isSeamAllowance })).toHaveLength(0);
  });

  it("doesn't pick a piece with an alteration on it", () => {
    const { back, stitchLayer } = splitBack();
    stitchLayer.data = { isAlteredLayer: true };
    expect(Engine.canJoinPiece(stitchLayer)).toBe(false);
    startJoiningPieces(back);
    handleJoinPiecesTap(new scope.Point(250, 300), 1);
    expect(isPickedToJoin(stitchLayer)).toBe(false);
  });

  it("stops without joining on Cancel", () => {
    const { back } = splitBack();
    startJoiningPieces(back);
    (renderJoinPiecesToolbar(actions).querySelector(".edit-join-pieces-cancel") as HTMLButtonElement).click();
    expect(isJoiningPieces()).toBe(false);
    expect(scope.project.layers).toHaveLength(3);
    expect(cancelJoiningPieces()).toBe(false);
  });
});
