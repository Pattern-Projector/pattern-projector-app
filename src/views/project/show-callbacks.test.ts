import { describe, it, expect, beforeEach, vi } from "vitest";
import * as PrepEngine from "@/views/import/engine";
import { state } from "@/state";
import { readHiddenInSvgText } from "@/lib/pattern-layers";
import { createShowCallbacks } from "./show-callbacks";
import { placePatternSvg } from "./place-pattern";
import { nameCopies, setPieceLayer } from "./piece-moves";
import type { ProjectContext } from "./types";
import type { WebGLPatternRenderer } from "./webgl-renderer";

const part = (piece: string, id: string) => `<g data-piece="${piece}" id="${id}"><path d="M0 0L9 9" stroke="#000"/></g>`;
const layer = (id: string, name: string, inside: string) => `<g inkscape:groupmode="layer" inkscape:label="${name}" data-layer="${id}">${inside}</g>`;
/** Two pieces with sizes 4 and 5 and their notches, one with no layers, and a sleeve on a fabric as older versions saved it. */
const PATTERN = `<svg xmlns="http://www.w3.org/2000/svg" xmlns:inkscape="http://www.inkscape.org/namespaces/inkscape" width="10in" height="10in" viewBox="0 0 960 960">
${part("Pocket", "pocket")}
${layer("s4", "Size 4", part("Sleeve", "sleeve4") + part("Skirt", "skirt4"))}
${layer("s5", "Size 5", part("Sleeve", "sleeve5") + part("Skirt", "skirt5"))}
${layer("n", "Notches", part("Sleeve", "sleeveN") + part("Skirt", "skirtN"))}
<g data-fabric="main"><g data-paper-data='{"isLayoutCopy":true,"layoutCopyOf":"Sleeve","layoutCopyIndex":0}'><use id="copy4" href="#sleeve4" data-layer="s4"/><use id="copy5" href="#sleeve5" data-layer="s5"/></g></g>
</svg>`;

describe("Showing layers on one piece in Project", () => {
  let host: HTMLElement;
  let refreshView: ReturnType<typeof vi.fn>;
  let piecePicked: ReturnType<typeof createShowCallbacks>["piecePicked"];
  let layers: ReturnType<typeof createShowCallbacks>["callbacks"]["layers"];
  let pieces: ReturnType<typeof createShowCallbacks>["callbacks"]["pieces"];

  /** Opens a pattern as the view does. */
  const open = (text: string) => {
    host = document.createElement("div");
    const placed = placePatternSvg(text, host, "in");
    nameCopies(host);
    state.currentSvg = text;
    PrepEngine.setCachedPrepData({
      fileName: "Dress.svg", pdfBuffer: null, layers: placed.layers, pieces: placed.pieces, pieceLayers: placed.pieceLayers,
      pageCount: 1, lineStyles: null, dimensions: placed.dimensions, svgs: [text], viewTransform: null,
    });
    refreshView = vi.fn();
    ({ callbacks: { layers, pieces }, piecePicked } = createShowCallbacks({
      ctx: { refreshView } as unknown as ProjectContext,
      patternLayer: host,
      webglRenderer: { invalidateTexture: vi.fn() } as unknown as WebGLPatternRenderer,
      copies: [],
    }));
  };
  const press = (name: string) => {
    const chip = layers.getItems().find((l) => l.name === name)!;
    layers.setVisible(chip, !chip.visible);
    layers.onChange();
  };
  const chips = () => layers.getItems().filter((l) => l.visible).map((l) => l.name);
  const own = () => Object.fromEntries(layers.onPiece.getPieces().map((p) => [p.name, p.own]));
  /** The parts and copies that show. */
  const showing = () => {
    const hides = host.querySelector("style#pp-layer-visibility")?.textContent?.split("{")[0];
    return Array.from(host.querySelectorAll("g[data-piece], use")).filter((e) => !hides || !e.closest(hides)).map((e) => e.id);
  };

  beforeEach(() => {
    open(PATTERN);
    press("Size 5");
  });

  it("lists the pieces in the edit view's order, with ones it doesn't have first", () => {
    PrepEngine.cachedPrepData!.pieceOrder = ["Skirt", "Sleeve"];
    expect(pieces.getItems().map((p) => p.name)).toEqual(["Pocket", "Skirt", "Sleeve"]);
    expect(layers.onPiece.getPieces().map((p) => p.name)).toEqual(["Skirt", "Sleeve"]);
  });

  it("lists the pieces with lines on a layer", () => {
    expect(own()).toEqual({ Sleeve: null, Skirt: null });
    expect(chips()).toEqual(["Size 4", "Notches"]);
  });

  it("changes only the piece picked, and its copies on fabrics", () => {
    layers.onPiece.pick("Sleeve");
    press("Size 4");
    press("Size 5");
    expect(chips()).toEqual(["Size 5", "Notches"]);
    expect(own()).toEqual({ Sleeve: "5", Skirt: null });
    expect(showing()).toEqual(["pocket", "skirt4", "sleeve5", "sleeveN", "skirtN", "copy5"]);
    layers.onPiece.pick(null);
    expect(chips()).toEqual(["Size 4", "Notches"]);
  });

  it("leaves a piece's own size alone when the pattern's changes, and hides other layers on it", () => {
    layers.onPiece.pick("Sleeve");
    press("Size 4");
    press("Size 5");
    layers.onPiece.pick(null);
    press("Notches");
    press("Size 4");
    expect(showing()).toEqual(["pocket", "sleeve5", "copy5"]);
  });

  it("hides every layer on one piece only", () => {
    layers.onPiece.pick("Skirt");
    layers.onToggleAll(false);
    expect(own()).toEqual({ Sleeve: null, Skirt: "No sizes" });
    expect(showing()).toEqual(["pocket", "sleeve4", "sleeveN", "copy4"]);
  });

  it("matches the pattern again, for one piece or all of them", () => {
    const change = (piece: string) => {
      layers.onPiece.pick(piece);
      press("Notches");
    };
    change("Sleeve");
    change("Skirt");
    expect(own()).toEqual({ Sleeve: "Changed", Skirt: "Changed" });
    layers.onPiece.match();
    expect(own()).toEqual({ Sleeve: "Changed", Skirt: null });
    layers.onPiece.pick(null);
    layers.onPiece.match();
    expect(own()).toEqual({ Sleeve: null, Skirt: null });
  });

  it("is kept in the pattern's text, and there when it's opened again", () => {
    layers.onPiece.pick("Sleeve");
    press("Size 5");
    expect(readHiddenInSvgText(state.currentSvg!).pieceLayers).toEqual({ Sleeve: { s4: true, s5: true } });
    const before = showing();
    open(state.currentSvg!);
    expect(own()).toEqual({ Sleeve: "4, 5", Skirt: null });
    expect(showing()).toEqual(before);
    expect(layers.onPiece.current()).toBeNull();
  });

  describe("holding a size", () => {
    const hold = (name: string) => {
      const chip = layers.getItems().find((l) => l.name === name)!;
      if (layers.showOnly.can(chip)) layers.showOnly.show(chip);
    };

    it("shows it in place of the other sizes, and leaves the notches", () => {
      hold("Size 5");
      expect(chips()).toEqual(["Size 5", "Notches"]);
      expect(showing()).toEqual(["pocket", "sleeve5", "skirt5", "sleeveN", "skirtN", "copy5"]);
    });

    it("does it on the piece picked, and matches the pattern again when it's held back", () => {
      layers.onPiece.pick("Sleeve");
      hold("Size 5");
      expect(own()).toEqual({ Sleeve: "5", Skirt: null });
      expect(showing()).toEqual(["pocket", "skirt4", "sleeve5", "sleeveN", "skirtN", "copy5"]);
      hold("Size 4");
      expect(own()).toEqual({ Sleeve: null, Skirt: null });
    });

    it("is only for sizes, and keeps the only one showing", () => {
      expect(layers.getItems().filter(layers.showOnly.can).map((l) => l.name)).toEqual(["Size 4", "Size 5"]);
      hold("Size 4");
      expect(chips()).toEqual(["Size 4", "Notches"]);
    });
  });

  it("follows the piece picked on the pattern, if it has layers", () => {
    refreshView.mockClear();
    piecePicked("Skirt");
    expect(layers.onPiece.current()).toBe("Skirt");
    piecePicked("Pocket");
    expect(layers.onPiece.current()).toBe("Skirt");
    expect(refreshView).toHaveBeenCalledTimes(1);
  });

  it("follows a copy picked on a fabric", () => {
    setPieceLayer(host);
    piecePicked("copy:main:Sleeve:0");
    expect(layers.onPiece.current()).toBe("Sleeve");
  });
});
