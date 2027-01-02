import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { makeQuickView, makeUnseenView } from "./quick-set.mjs";

describe("the unseen patterns", () => {
  it("are the only ones in their own view, and none of the quick set's", () => {
    const folder = fs.mkdtempSync(path.join(os.tmpdir(), "quick-set-"));
    const corpus = path.join(folder, "corpus");
    fs.mkdirSync(path.join(corpus, "unseen"), { recursive: true });
    fs.writeFileSync(path.join(corpus, "raine-emery.svg"), "");
    fs.writeFileSync(path.join(corpus, "unseen", "new.svg"), "");

    const view = makeUnseenView(path.join(corpus, "unseen"), path.join(folder, "unseen-view"));
    // Again, as it is each time the page is started.
    makeUnseenView(path.join(corpus, "unseen"), view);
    expect(fs.readdirSync(path.join(view, "corpus"))).toEqual(["new.svg"]);

    const quick = makeQuickView(corpus, folder);
    expect(fs.readdirSync(path.join(quick, "corpus")).filter((f) => f.endsWith(".svg"))).toEqual(["raine-emery.svg"]);
    fs.rmSync(folder, { recursive: true, force: true });
    expect(fs.existsSync(corpus)).toBe(false);
  });
});
