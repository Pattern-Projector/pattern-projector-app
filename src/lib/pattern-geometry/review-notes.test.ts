import { describe, it, expect } from "vitest";
import fs from "node:fs";
import { recordCounts } from "./corpus-counts";
import { cuttingTexts } from "./cut-notes.testing";
import { reviewFiles, writeReview } from "./review-pictures";

/**
 * How cutting notes on the pattern corpus are read, for Courtney to say what's right: `npm run review` runs this and shows them.
 * Each text is asked about once, for the first pattern it's in, as many say the same.
 */
describe.runIf(process.env.REVIEW_NOTES)("cutting notes, for review", () => {
  it("writes how each is read", () => {
    const files = reviewFiles("notes", /\.svg$/i);
    const seen = new Set<string>();
    for (const file of files) {
      const notes = cuttingTexts(fs.readFileSync(`corpus/${file}`, "utf8")).filter(({ text }) => !seen.has(text));
      for (const { text } of notes) seen.add(text);
      writeReview("notes", file, { pieces: [], kinds: { notes: notes.map(({ text, reading, missed }) => ({ key: text, unsure: missed, items: [{ key: reading, ends: [] }] })) } });
      recordCounts("review-notes", file, { same: { "cutting notes to ask about": notes.length } });
    }
    expect(files.length).toBeGreaterThan(0);
  }, 120000);
});
