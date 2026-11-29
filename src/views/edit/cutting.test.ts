import { describe, it, expect, beforeEach, vi } from "vitest";
import paper from "paper";
import * as Engine from "./engine";
import {
  cancelPickingLine,
  cutLabelText,
  getCutLabel,
  getOpenCuttingPiece,
  getPickingLine,
  handleCuttingLinePickTap,
  handleCuttingTap,
  hitCuttingPill,
  isPickingLine,
  openCuttingAt,
  renderCuttingChoices,
  renderCuttingEditor,
  setCuttingFromTyped,
  setCuttingOpener,
  setOpenCuttingPiece,
  setPickingLine,
  syncCutLabels,
} from "./cutting";

describe("Edit View: a piece's cutting", () => {
  let scope: paper.PaperScope;
  const redraw = { refresh: vi.fn(), refreshCanvas: vi.fn() };

  beforeEach(() => {
    Object.assign(Engine.settings, JSON.parse(JSON.stringify(Engine.defaultSettings)));
    scope = new paper.PaperScope();
    scope.setup(new paper.Size(2000, 1500));
    Engine.setPaperScope(scope);
    scope.project.clear();
    setOpenCuttingPiece(null);
    setCuttingOpener(null);
    redraw.refresh.mockClear();
    redraw.refreshCanvas.mockClear();
  });

  function addPiece(name: string, x: number, cutInfo?: object) {
    const layer = new scope.Layer({ name });
    if (cutInfo) layer.data = { cutInfo };
    new scope.Path.Rectangle({ from: [x, 100], to: [x + 200, 500], strokeColor: "#000" });
    const grain = new scope.Group({ data: { isGrainline: true, grainlineArrows: "both" } });
    grain.addChild(new scope.Path.Line({ from: [x + 100, 120], to: [x + 100, 480], strokeColor: "#000" }));
    return layer;
  }
  const editor = (piece: paper.Layer) => {
    const el = renderCuttingEditor(piece, redraw);
    document.body.replaceChildren(el);
    return el;
  };

  it("doesn't count Leftovers or Markings as pieces to cut", () => {
    const leftovers = new scope.Layer({ name: "Leftovers" });
    const marks = new scope.Layer({ name: "Markings", data: { isMarkings: true } });
    for (const l of [leftovers, marks]) {
      expect(Engine.isCutPiece(l)).toBe(false);
      expect(Engine.getCutting(l)).toEqual({ rows: [], confirmed: true });
    }
    // Even if something was kept for it before
    Engine.setCutting(leftovers, { rows: [{ fabric: "main", count: 1, onFold: false }], confirmed: true });
    expect(Engine.getCutting(leftovers).rows).toEqual([]);
  });

  it("opens for any piece, whatever the tool, and marks cutting as opened", () => {
    const front = addPiece("Front", 100, { count: 2, raw: "Cut 2" });
    expect(Engine.getCutting(front).confirmed).toBe(false);
    Engine.settings.activeTool = "select";
    openCuttingAt("Front");
    expect(getOpenCuttingPiece()?.name).toBe("Front");
    expect(Engine.getCutting(front).confirmed).toBe(true);
    Engine.settings.activeTool = "trace";
    expect(getOpenCuttingPiece()?.name).toBe("Front");
    Engine.settings.activeTool = "select";
  });

  it("changes the count and the fold, adds a fabric and takes a row away; each change is the person's", () => {
    const sleeve = addPiece("Sleeve", 100, { count: 2, raw: "Cut 2" });
    Engine.settings.activeTool = "select";
    expect(editor(sleeve).querySelector(".edit-cutting-source")).toBeNull();
    const type = (input: HTMLInputElement, value: string) => {
      input.value = value;
      input.dispatchEvent(new Event("input"));
      input.dispatchEvent(new Event("change"));
    };
    // One count, cut as mirrored pairs.
    expect(editor(sleeve).querySelector(".edit-cutting-way-menu .dropdown-label")?.textContent).toBe("Mirrored");
    type(editor(sleeve).querySelector<HTMLInputElement>(".edit-cutting-count input")!, "3");
    expect(Engine.getCutting(sleeve).rows[0]).toEqual({ fabric: "main", count: 3, onFold: false });
    expect(Engine.getCutting(sleeve).confirmed).toBe(true);
    // All the same way: the label says so; the row keeps it short.
    const pick = (label: string) => {
      editor(sleeve).querySelector<HTMLElement>(".edit-cutting-way-menu .dropdown-trigger")!.click();
      [...document.querySelectorAll<HTMLElement>(".dropdown-item")].find((i) => i.textContent === label)!.click();
    };
    pick("All the same way");
    expect(Engine.getCutting(sleeve).rows[0]).toMatchObject({ count: 3, mirrored: 0 });
    expect(cutLabelText(sleeve)).toBe("Cut 3, same way");
    // Choose each: how many the right way up and how many turned over.
    pick("Choose each");
    type(editor(sleeve).querySelectorAll<HTMLInputElement>(".edit-cutting-count input")[1], "1");
    expect(Engine.getCutting(sleeve).rows[0]).toMatchObject({ count: 4, mirrored: 1 });
    expect(editor(sleeve).querySelector(".edit-cutting-way-menu.is-unusual .dropdown-label")?.textContent).toBe("Choose each");
    // Fold is controlled by the Fold line chip instead of a separate Cut on fold button.
    expect(editor(sleeve).querySelector(".edit-cutting-piece-fold")).toBeNull();
    setOpenCuttingPiece("Sleeve");
    editor(sleeve).querySelector<HTMLButtonElement>(".edit-cutting-line-chip.is-fold .edit-cutting-line-trigger")!.click();
    expect(getPickingLine()).toBe("fold");
    expect(editor(sleeve).querySelector(".edit-cutting-pick-fold")).not.toBeNull();
    handleCuttingLinePickTap(new scope.Point(100, 300), 1, () => {});
    expect(Engine.getCutting(sleeve).rows[0].onFold).toBe(true);
    expect(Engine.isFoldPicked(sleeve)).toBe(true);
    expect(editor(sleeve).querySelectorAll(".edit-cutting-count")).toHaveLength(1);
    expect(editor(sleeve).querySelector(".edit-cutting-line-chip.is-fold .edit-cutting-line-status")?.textContent).toBe("Left");

    // Clearing the fold line turns cut-on-fold off.
    editor(sleeve).querySelector<HTMLButtonElement>(".edit-cutting-line-clear")!.click();
    expect(Engine.getCutting(sleeve).rows[0].onFold).toBe(false);
    expect(Engine.isFoldPicked(sleeve)).toBe(false);
    expect(editor(sleeve).querySelector(".edit-cutting-line-chip.is-fold .edit-cutting-line-status")?.textContent).toBe("None");

    // Put back on fold, then add a second fabric and remove both rows.
    editor(sleeve).querySelector<HTMLButtonElement>(".edit-cutting-line-chip.is-fold .edit-cutting-line-trigger")!.click();
    handleCuttingLinePickTap(new scope.Point(100, 300), 1, () => {});
    editor(sleeve).querySelector<HTMLButtonElement>(".edit-cutting-add")!.click();
    expect(Engine.getCutting(sleeve).rows.map((r) => r.fabric)).toEqual(["main", "contrast"]);
    expect(Engine.settings.fabrics.map((f) => f.id)).toContain("contrast");
    editor(sleeve).querySelector<HTMLButtonElement>(".edit-cutting-remove")!.click();
    editor(sleeve).querySelector<HTMLButtonElement>(".edit-cutting-remove")!.click();
    expect(Engine.getCutting(sleeve).rows).toHaveLength(0);
    expect(editor(sleeve).querySelector(".edit-cutting-left-out")).not.toBeNull();
    expect(editor(sleeve).querySelector(".edit-cutting-line-chip.is-fold")).toBeNull();
  });

  it("checks a guessed piece when its cutting is opened, with no Looks right button", () => {
    const front = addPiece("Front", 100, { count: 1, onFold: true, raw: "Cut 1 on fold" });
    Engine.settings.activeTool = "select";
    expect(Engine.getCutting(front).confirmed).toBe(false);
    openCuttingAt("Front");
    expect(Engine.getCutting(front)).toMatchObject({ confirmed: true, rows: [{ fabric: "main", count: 1, onFold: true }] });
    // The guessed fold is kept as the fold
    expect(Engine.isFoldPicked(front)).toBe(true);
    expect(getOpenCuttingPiece()).toBe(front);
    expect(editor(front).querySelector(".edit-cutting-confirm")).toBeNull();
  });

  it("shows the fabric's name in its menu", () => {
    const sleeve = addPiece("Sleeve", 100, { count: 2, raw: "" });
    const menu = editor(sleeve).querySelector(".edit-cutting-fabric")!;
    expect(menu.querySelector(".dropdown-label")?.textContent).toBe("Main");
  });

  it("makes a tapped side of the open piece the fold and a line inside it the grainline", () => {
    const front = addPiece("Front", 100, { count: 1, onFold: true, raw: "" });
    new scope.Path.Line({ from: [150, 300], to: [250, 300], strokeColor: "#000", parent: front });
    Engine.settings.activeTool = "select";
    const onChange = vi.fn();
    // Nothing open: taps aren't for lines
    expect(handleCuttingTap(new scope.Point(300, 300), 1, onChange)).toBe(false);
    setOpenCuttingPiece("Front");
    expect(handleCuttingTap(new scope.Point(300, 300), 1, onChange)).toBe(true);
    expect(Math.round(Engine.getFoldEdge(front)!.a.x)).toBe(300);
    expect(Engine.isFoldPicked(front)).toBe(true);
    expect(handleCuttingTap(new scope.Point(200, 301), 1, onChange)).toBe(true);
    const grain = Engine.getGrainline(front)!;
    expect(Math.round(grain.a.y)).toBe(300);
    expect(grain.guessed).toBe(false);
    expect(handleCuttingTap(new scope.Point(900, 900), 1, onChange)).toBe(false);
  });

  it("takes the outline's sides as the fold only while something is cut on the fold", () => {
    const sleeve = addPiece("Sleeve", 100, { count: 2, raw: "" });
    expect(Engine.findLineAt(sleeve, new scope.Point(300, 300), 10)).toBeNull();
  });

  it("draws the open piece's lines as helpers, and not twice", () => {
    addPiece("Front", 100, { count: 1, onFold: true, raw: "" });
    Engine.settings.activeTool = "select";
    setOpenCuttingPiece("Front");
    const count = () => scope.project.getItems({ match: (i: paper.Item) => !!i.data?.isCuttingChoice }).length;
    renderCuttingChoices();
    // On top of the piece, in its layer: a photo or white page in the piece can't hide them.
    const front = Engine.getLayoutPieces().find((l) => l.name === "Front")!;
    const group = front.lastChild;
    expect(group?.data?.isCuttingChoices).toBe(true);
    expect(group?.data?.isHelper).toBe(true);
    const n = count();
    expect(n).toBeGreaterThan(0);
    renderCuttingChoices();
    expect(count()).toBe(n);
    setOpenCuttingPiece(null);
    renderCuttingChoices();
    expect(count()).toBe(0);
  });

  it("marks the selected fold line with a Fold badge and bracket, and omits it when not on fold", () => {
    const front = addPiece("Front", 100, { count: 1, onFold: true, raw: "" });
    Engine.settings.activeTool = "select";
    setOpenCuttingPiece("Front");
    renderCuttingChoices();
    const foldLabel = scope.project.getItem({ match: (i: paper.Item) => !!i.data?.isFoldLabel }) as paper.PointText | null;
    expect(foldLabel).not.toBeNull();
    expect(foldLabel!.content).toBe("Fold");
    const withFoldCount = scope.project.getItems({ match: (i: paper.Item) => !!i.data?.isCuttingChoice }).length;
    expect(withFoldCount).toBeGreaterThan(5);

    Engine.setCutting(front, { rows: [{ fabric: "main", count: 2, onFold: false }], confirmed: true });
    renderCuttingChoices();
    expect(scope.project.getItem({ match: (i: paper.Item) => !!i.data?.isFoldLabel })).toBeNull();

    setOpenCuttingPiece(null);
    renderCuttingChoices();
    expect(scope.project.getItems({ match: (i: paper.Item) => !!i.data?.isCuttingChoice })).toHaveLength(0);
  });

  it("shows grainline and fold line chips side-by-side above fabric rows with live status", () => {
    const sleeve = new scope.Layer({ name: "Sleeve" });
    new scope.Path.Rectangle({ from: [100, 100], to: [300, 500], strokeColor: "#000", parent: sleeve });

    // Missing grainline: .edit-cutting-lines comes before .edit-cutting-row.
    let root = editor(sleeve);
    expect(root.firstElementChild?.classList.contains("edit-cutting-lines")).toBe(true);
    let grainChip = root.querySelector(".edit-cutting-line-chip.is-grain")!;
    const foldChip = root.querySelector(".edit-cutting-line-chip.is-fold")!;
    expect(grainChip.parentElement?.classList.contains("edit-cutting-lines-row")).toBe(true);
    expect(foldChip.parentElement).toBe(grainChip.parentElement);
    expect(grainChip.classList.contains("is-missing")).toBe(true);
    expect(grainChip.querySelector(".edit-cutting-line-status")?.textContent).toBe("Not set");

    // Vertical
    Engine.setGrainlineAt(sleeve, new scope.Point(200, 120), new scope.Point(200, 480));
    root = editor(sleeve);
    grainChip = root.querySelector(".edit-cutting-line-chip.is-grain")!;
    expect(grainChip.classList.contains("is-missing")).toBe(false);
    expect(grainChip.querySelector(".edit-cutting-line-status")?.textContent).toBe("Vertical");

    // Horizontal
    Engine.setGrainlineAt(sleeve, new scope.Point(120, 300), new scope.Point(280, 300));
    expect(editor(sleeve).querySelector(".edit-cutting-line-chip.is-grain .edit-cutting-line-status")?.textContent).toBe("Horizontal");

    // Angled (45°)
    Engine.setGrainlineAt(sleeve, new scope.Point(120, 120), new scope.Point(280, 280));
    expect(editor(sleeve).querySelector(".edit-cutting-line-chip.is-grain .edit-cutting-line-status")?.textContent).toBe("45°");
  });

  it("shows the fold line chip with None when off fold, and the edge label when on fold", () => {
    const front = addPiece("Front", 100, { count: 2, onFold: false, raw: "" });
    const offChip = editor(front).querySelector(".edit-cutting-line-chip.is-fold")!;
    expect(offChip.classList.contains("is-none")).toBe(true);
    expect(offChip.querySelector(".edit-cutting-line-status")?.textContent).toBe("None");
    expect(offChip.querySelector(".edit-cutting-line-clear")).toBeNull();

    Engine.setCutting(front, { rows: [{ fabric: "main", count: 1, onFold: true }], confirmed: true });
    expect(editor(front).querySelector(".edit-cutting-line-chip.is-fold .edit-cutting-line-status")?.textContent).toBe("Not set");

    Engine.setFoldEdgeAt(front, new scope.Point(100, 300), 10);
    const onChip = editor(front).querySelector(".edit-cutting-line-chip.is-fold")!;
    expect(onChip.classList.contains("is-none")).toBe(false);
    expect(onChip.querySelector(".edit-cutting-line-status")?.textContent).toBe("Left");
    expect(onChip.querySelector(".edit-cutting-line-clear")).not.toBeNull();

    Engine.setFoldEdgeAt(front, new scope.Point(300, 300), 10);
    expect(editor(front).querySelector(".edit-cutting-line-chip.is-fold .edit-cutting-line-status")?.textContent).toBe("Right");

    Engine.setFoldEdgeAt(front, new scope.Point(200, 100), 10);
    expect(editor(front).querySelector(".edit-cutting-line-chip.is-fold .edit-cutting-line-status")?.textContent).toBe("Top");

    Engine.setFoldEdgeAt(front, new scope.Point(200, 500), 10);
    expect(editor(front).querySelector(".edit-cutting-line-chip.is-fold .edit-cutting-line-status")?.textContent).toBe("Bottom");
  });

  it("enters grainline pick mode from the chip on a non-fold piece and exits after picking", () => {
    const sleeve = addPiece("Sleeve", 100, { count: 2, onFold: false, raw: "" });
    new scope.Path.Line({ from: [120, 300], to: [280, 300], strokeColor: "#000", parent: sleeve });
    setOpenCuttingPiece("Sleeve");

    const trigger = editor(sleeve).querySelector<HTMLButtonElement>(".edit-cutting-line-chip.is-grain .edit-cutting-line-trigger")!;
    trigger.click();
    expect(getPickingLine()).toBe("grain");
    expect(isPickingLine()).toBe(true);
    const updatedTrigger = editor(sleeve).querySelector<HTMLButtonElement>(".edit-cutting-line-chip.is-grain .edit-cutting-line-trigger")!;
    expect(updatedTrigger.getAttribute("aria-pressed")).toBe("true");
    expect(editor(sleeve).querySelector(".edit-cutting-pick-grain")?.textContent).toBe("Tap a line inside the piece.");

    const onChange = vi.fn();
    handleCuttingLinePickTap(new scope.Point(200, 300), 1, onChange);
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(getPickingLine()).toBeNull();
    expect(Engine.getGrainline(sleeve)!.a.y).toBe(300);
    expect(getOpenCuttingPiece()).toBe(sleeve);
  });

  it("preserves the original pattern line when replacing a Split-detected grainline", () => {
    const piece = new scope.Layer({ name: "Front" });
    new scope.Path.Rectangle({ from: [100, 100], to: [300, 500], strokeColor: "#000", parent: piece });
    const splitGl = new scope.Group({
      data: {
        isGrainline: true,
        madeBySplit: true,
        grainlineArrows: "both",
        startPt: new scope.Point(120, 300),
        endPt: new scope.Point(280, 300),
      },
      parent: piece,
    });
    const originalLine = new scope.Path.Line({ from: [120, 300], to: [280, 300], strokeColor: "#000", parent: splitGl });
    new scope.Path.Line({ from: [120, 300], to: [130, 300], strokeColor: "#000", data: { splitGuide: true }, parent: splitGl });
    new scope.Path.Line({ from: [200, 120], to: [200, 480], strokeColor: "#000", parent: piece });

    Engine.setGrainlineAt(piece, new scope.Point(200, 120), new scope.Point(200, 480));
    expect(originalLine.parent).toBe(piece);
    expect(splitGl.parent).toBeNull();
    expect(piece.getItems({ match: (i: paper.Item) => !!i.data?.splitGuide })).toHaveLength(0);
    expect(Engine.getGrainline(piece)!.a.x).toBe(200);
  });

  it("renders Grainline and Fold pills, highlights candidates only while picking, and detects pill taps", () => {
    const front = addPiece("Front", 100, { count: 1, onFold: true, raw: "" });
    new scope.Path.Line({ from: [120, 300], to: [280, 300], strokeColor: "#000", parent: front });
    setOpenCuttingPiece("Front");

    renderCuttingChoices();
    const baselineChoices = scope.project.getItems({ match: (i: paper.Item) => !!i.data?.isCuttingChoice }).length;
    const grainLabel = scope.project.getItem({ match: (i: paper.Item) => !!i.data?.isGrainLabel }) as paper.PointText | null;
    const foldLabel = scope.project.getItem({ match: (i: paper.Item) => !!i.data?.isFoldLabel }) as paper.PointText | null;
    expect(grainLabel?.content).toBe("Grainline");
    expect(foldLabel?.content).toBe("Fold");
    expect(hitCuttingPill(grainLabel!.position, 1)).toBe("grain");
    expect(hitCuttingPill(foldLabel!.position, 1)).toBe("fold");
    expect(hitCuttingPill(new scope.Point(1000, 1000), 1)).toBeNull();

    // Picking grainline adds interior candidate highlights without fold outline candidates.
    setPickingLine("grain");
    renderCuttingChoices();
    const grainPickingChoices = scope.project.getItems({ match: (i: paper.Item) => !!i.data?.isCuttingChoice }).length;
    expect(grainPickingChoices).toBeGreaterThan(baselineChoices);

    expect(cancelPickingLine()).toBe(true);
    expect(cancelPickingLine()).toBe(false);
    expect(getPickingLine()).toBeNull();

    // Picking fold highlights outline candidates even when not on fold yet.
    addPiece("Sleeve", 500, { count: 2, onFold: false, raw: "" });
    setOpenCuttingPiece("Sleeve");
    renderCuttingChoices();
    const offFoldChoices = scope.project.getItems({ match: (i: paper.Item) => !!i.data?.isCuttingChoice }).length;
    setPickingLine("fold");
    renderCuttingChoices();
    const foldPickingChoices = scope.project.getItems({ match: (i: paper.Item) => !!i.data?.isCuttingChoice }).length;
    expect(foldPickingChoices).toBeGreaterThan(offFoldChoices);
  });

  it("does not stamp a PointText label inside the grainline when picking with setGrainlineAt", () => {
    const sleeve = new scope.Layer({ name: "Sleeve" });
    new scope.Path.Rectangle({ from: [100, 100], to: [300, 500], strokeColor: "#000", parent: sleeve });
    Engine.setGrainlineAt(sleeve, new scope.Point(200, 120), new scope.Point(200, 480));
    const group = sleeve.getItem({ match: (i: paper.Item) => !!i.data?.isGrainline }) as paper.Group;
    expect(group.getItems({ match: (i: paper.Item) => i.className === "PointText" })).toHaveLength(0);
  });

  it("hides a grainline's PointText label while the piece is open so only the pill shows, without persisting the hide", () => {
    const piece = new scope.Layer({ name: "Front" });
    new scope.Path.Rectangle({ from: [100, 100], to: [300, 500], strokeColor: "#000", parent: piece });
    const glGroup = new scope.Group({ parent: piece });
    Engine.renderGrainlineContent(glGroup, new scope.Point(200, 120), new scope.Point(200, 480), "both", "Grainline");
    const glText = glGroup.getItem({ match: (i: paper.Item) => i.className === "PointText" }) as paper.PointText;
    expect(glText.visible).toBe(true);

    setOpenCuttingPiece("Front");
    renderCuttingChoices();
    expect(glText.visible).toBe(false);
    expect(glText.data?.hiddenByCuttingPill).toBe(true);
    expect(scope.project.getItem({ match: (i: paper.Item) => !!i.data?.isGrainLabel })).not.toBeNull();

    // Snapshot does not persist the temporary hide.
    Engine.snapshotProject();
    expect(Engine.settings.paperJSON).not.toContain("hiddenByCuttingPill");
    expect(glText.visible).toBe(false);

    // Closing the piece restores the grainline's PointText label.
    setOpenCuttingPiece(null);
    renderCuttingChoices();
    expect(glText.visible).toBe(true);
    expect(glText.data?.hiddenByCuttingPill).toBeUndefined();
  });
});

describe("Edit View: a traced piece's label says how to cut it", () => {
  let scope: paper.PaperScope;
  const redraw = { refresh: vi.fn(), refreshCanvas: vi.fn() };

  beforeEach(() => {
    Object.assign(Engine.settings, JSON.parse(JSON.stringify(Engine.defaultSettings)));
    scope = new paper.PaperScope();
    scope.setup(new paper.Size(2000, 1500));
    Engine.setPaperScope(scope);
    scope.project.clear();
    Engine.resetHistory("Opened");
  });

  function tracePiece(name: string, traced = true) {
    const layer = new scope.Layer({ name, data: traced ? { traced: true } : {} });
    new scope.Path.Rectangle({ from: [100, 100], to: [400, 600], strokeColor: "#000" });
    Engine.ensurePieceLabel(layer, new scope.Point(250, 350));
    return layer;
  }

  it("starts as a guess of Cut 2, muted, under the name", () => {
    const piece = tracePiece("Piece 1");
    syncCutLabels();
    const cut = getCutLabel(piece)!;
    const name = Engine.getPieceLabel(piece)!;
    expect(cut.content).toBe("Cut 2");
    expect(cut.opacity).toBeLessThan(1);
    expect(cut.position.y).toBeGreaterThan(name.position.y);
    expect(Math.abs(cut.position.x - name.position.x)).toBeLessThan(1);
  });

  it("follows the name when it moves", () => {
    const piece = tracePiece("Piece 1");
    syncCutLabels();
    Engine.getPieceLabel(piece)!.translate(new scope.Point(50, 80));
    syncCutLabels();
    const name = Engine.getPieceLabel(piece)!;
    const cut = getCutLabel(piece)!;
    expect(Math.abs(cut.position.x - name.position.x)).toBeLessThan(1);
    expect(cut.position.y).toBeGreaterThan(name.position.y);
  });

  it("isn't on pieces that weren't traced", () => {
    const piece = tracePiece("Front", false);
    syncCutLabels();
    expect(getCutLabel(piece)).toBeNull();
  });

  it("reads what's typed like a printed note, and then it's the person's", () => {
    const piece = tracePiece("Piece 1");
    expect(setCuttingFromTyped(piece, "1 on fold", redraw)).toBe(true);
    expect(Engine.getCutting(piece)).toMatchObject({ confirmed: true, rows: [{ fabric: "main", count: 1, onFold: true }] });
    syncCutLabels();
    expect(getCutLabel(piece)!.content).toBe("Cut 1 on fold");
    expect(getCutLabel(piece)!.opacity).toBe(1);

    expect(setCuttingFromTyped(piece, "4", redraw)).toBe(true);
    expect(cutLabelText(piece)).toBe("Cut 4");

    expect(setCuttingFromTyped(piece, "Cut 2 main, cut 2 interfacing", redraw)).toBe(true);
    expect(cutLabelText(piece)).toBe("Cut 2 Main · 2 Interfacing");
  });

  it("changes nothing when what's typed can't be read", () => {
    const piece = tracePiece("Piece 1");
    expect(setCuttingFromTyped(piece, "hello", redraw)).toBe(false);
    expect(Engine.getCutting(piece)).toMatchObject({ confirmed: false, rows: [{ count: 2 }] });
  });

  it("asks for the fold side when it's put on the fold", () => {
    const piece = tracePiece("Piece 1");
    Engine.settings.activeTool = "trace";
    setCuttingFromTyped(piece, "1 on fold", redraw);
    expect(isPickingLine()).toBe(true);
    expect(getPickingLine()).toBe("fold");
    // A tap away stops picking without closing the piece's cutting.
    handleCuttingLinePickTap(new scope.Point(1500, 1200), 1, () => {});
    expect(isPickingLine()).toBe(false);
    expect(getOpenCuttingPiece()).toBe(piece);
  });
});
