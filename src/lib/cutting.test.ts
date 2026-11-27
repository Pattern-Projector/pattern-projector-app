import { describe, it, expect } from "vitest";
import { MAX_CUT_COUNT, MAIN_FABRIC_ID, clampCutCount, fabricIdForKind, fabricsFromSaved, fabricsWorthSaving, guessCutting, isUsualTurn, newFabric, rightWayUp, rowsFromLegacyChoice, turnedOver, withTurns } from "./cutting";

describe("cutting info", () => {
  it("maps each old cut choice to rows on the main fabric", () => {
    expect(rowsFromLegacyChoice("skip")).toEqual([]);
    expect(rowsFromLegacyChoice("one")).toEqual([{ fabric: MAIN_FABRIC_ID, count: 1, onFold: false }]);
    expect(rowsFromLegacyChoice("pair")).toEqual([{ fabric: MAIN_FABRIC_ID, count: 2, onFold: false }]);
    expect(rowsFromLegacyChoice("fold")).toEqual([{ fabric: MAIN_FABRIC_ID, count: 1, onFold: true }]);
    expect(rowsFromLegacyChoice("pairFold")).toEqual([{ fabric: MAIN_FABRIC_ID, count: 2, onFold: true }]);
  });

  it("guesses from a note, keeping it as printed, and from nothing", () => {
    const fromNote = guessCutting({ count: 4, onFold: true, raw: "Cut 4 on fold" });
    expect(fromNote).toEqual({ rows: [{ fabric: "main", count: 4, onFold: true }], source: "Cut 4 on fold", confirmed: false });
    const nothing = guessCutting(null);
    expect(nothing).toEqual({ rows: [{ fabric: "main", count: 2, onFold: false }], confirmed: false });
  });

  it("guesses a row for each fabric a note names, with the fabric ids its kinds have", () => {
    const info = { rows: [{ fabric: "main" as const, count: 2, onFold: false }, { fabric: "interfacing" as const, count: 2, onFold: false }], raw: "Cut 2 fabric, cut 2 interfacing" };
    expect(guessCutting(info).rows).toEqual([
      { fabric: "main", count: 2, onFold: false },
      { fabric: "interfacing", count: 2, onFold: false },
    ]);
    // A fabric of that kind the pattern already has
    const fabrics = [newFabric("main"), newFabric("interfacing", "stiff")];
    expect(guessCutting(info, fabrics).rows.map((r) => r.fabric)).toEqual(["main", "stiff"]);
    expect(fabricIdForKind("lining", fabrics)).toBe("lining");
  });

  it("keeps a count from 1 to 8", () => {
    expect(clampCutCount(0)).toBe(1);
    expect(clampCutCount(3)).toBe(3);
    expect(clampCutCount(40)).toBe(MAX_CUT_COUNT);
    expect(clampCutCount(NaN)).toBe(1);
  });

  it("reads the one fabric older patterns kept as Main", () => {
    const fabrics = fabricsFromSaved({ fabricDimensions: { width: 45, length: 60, unit: "in", directional: true, folded: true, gap: 0.5 } });
    expect(fabrics).toHaveLength(1);
    expect(fabrics[0]).toMatchObject({ id: "main", kind: "main", width: 45, length: 60, nap: true, folded: true, gap: 0.5, placements: {} });
    expect(fabrics[0]).not.toHaveProperty("directional");
  });

  it("reads a saved list, always with Main, and drops repeats", () => {
    const lining = { ...newFabric("lining", "lining-1"), width: 36, length: 40 };
    const fabrics = fabricsFromSaved({ fabrics: [lining, lining, { id: "x" }] });
    expect(fabrics.map((f) => f.id)).toEqual(["main", "lining-1", "x"]);
    expect(fabricsFromSaved(null).map((f) => f.id)).toEqual(["main"]);
  });

  it("saves fabrics only when they hold something", () => {
    expect(fabricsWorthSaving([newFabric("main")])).toBe(false);
    expect(fabricsWorthSaving([{ ...newFabric("main"), width: 45, length: 60 }])).toBe(true);
    expect(fabricsWorthSaving([newFabric("main"), newFabric("lining", "l")])).toBe(true);
  });

  describe("which way pieces are cut", () => {
    const row = (count: number, extra: object = {}) => ({ fabric: MAIN_FABRIC_ID, count, onFold: false, ...extra });

    it("cuts pairs when nothing says otherwise, as patterns saved before the choice were", () => {
      expect([rightWayUp(row(2)), turnedOver(row(2))]).toEqual([1, 1]);
      expect([rightWayUp(row(3)), turnedOver(row(3))]).toEqual([2, 1]);
      expect(isUsualTurn(row(3))).toBe(true);
    });

    it("keeps how many are turned over, and writes it down only when it isn't pairs", () => {
      expect(withTurns(row(2), 2, 0)).toEqual({ fabric: MAIN_FABRIC_ID, count: 2, mirrored: 0, onFold: false });
      expect(withTurns(row(2, { mirrored: 0 }), 1, 1)).toEqual({ fabric: MAIN_FABRIC_ID, count: 2, onFold: false });
      expect(isUsualTurn(row(2, { mirrored: 0 }))).toBe(false);
      expect(withTurns(row(2), 0, 0).count).toBe(1);
    });

    it("doesn't turn pieces over on the fold", () => {
      expect(turnedOver(row(2, { onFold: true, mirrored: 2 }))).toBe(0);
      expect(isUsualTurn(row(2, { onFold: true }))).toBe(true);
    });
  });
});
