import { describe, it, expect } from "vitest";
import { piecesEditable, renderPieceHandles } from "./overlay";
import { NO_MOVE, movedQuad } from "@/lib/piece-moves";

const identity = [1, 0, 0, 0, 1, 0, 0, 0, 1];
const area = { width: 800, height: 600 };
const boxes = [
  { name: "Front", quad: movedQuad({ x: 100, y: 200, w: 100, h: 150 }, NO_MOVE) },
  { name: "Back", quad: movedQuad({ x: 300, y: 200, w: 100, h: 150 }, NO_MOVE) },
];

describe("piece handles", () => {
  it("can be moved only while unlocked, with the Show toolbar open", () => {
    expect(piecesEditable({ piecesUnlocked: true, showLayers: true, isCalibrating: false })).toBe(true);
    expect(piecesEditable({ piecesUnlocked: false, showLayers: true, isCalibrating: false })).toBe(false);
    expect(piecesEditable({ piecesUnlocked: true, showLayers: false, isCalibrating: false })).toBe(false);
    expect(piecesEditable({ piecesUnlocked: true, showLayers: true, isCalibrating: true })).toBe(false);
  });

  it("outlines every piece and puts the buttons on the picked one only", () => {
    const { under, over } = renderPieceHandles(boxes, "Front", identity, area);
    expect(under.match(/class="piece-outline/g)).toHaveLength(2);
    expect(over).toContain('data-piece-action="move" data-piece="Front"');
    expect(over).toContain('data-piece-action="rotate" data-piece="Front"');
    expect(over).toContain('data-piece-action="flip" data-piece="Front"');
    expect(over).toContain('data-piece-action="flip-v" data-piece="Front"');
    expect(over).not.toContain('data-piece="Back"');
  });

  it("shows no buttons when nothing's picked", () => {
    expect(renderPieceHandles(boxes, null, identity, area).over).toBe("");
  });

  it("keeps the grab bar on the screen when the piece is at the top edge", () => {
    const high = [{ name: "Front", quad: movedQuad({ x: 100, y: 0, w: 100, h: 150 }, NO_MOVE) }];
    const { over } = renderPieceHandles(high, "Front", identity, area);
    const ys = [...over.matchAll(/<circle cx="[\d.]+" cy="([\d.]+)" r="[\d.]+" fill="var\(--primary-contrast\)"/g)].map((m) => Number(m[1]));
    expect(ys).toHaveLength(4);
    for (const y of ys) expect(y).toBeGreaterThanOrEqual(11);
  });
});
