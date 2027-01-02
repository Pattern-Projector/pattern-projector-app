import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { askForTurn, waitForTurn } from "./turn.mjs";

let folder;
beforeEach(() => (folder = fs.mkdtempSync(path.join(os.tmpdir(), "turn-test-"))));
afterEach(() => fs.rmSync(folder, { recursive: true, force: true }));

describe("taking turns at heavy runs", () => {
  it("gives the turn to whoever asked first, and passes it on when they're done", () => {
    const first = askForTurn("corpus-check", "/one", folder);
    const second = askForTurn("corpus-check", "/two", folder);
    expect(first.ahead()).toBeNull();
    expect(second.ahead()).toMatchObject({ pid: process.pid, root: "/one" });
    first.done();
    expect(second.ahead()).toBeNull();
    second.done();
    expect(fs.readdirSync(folder)).toEqual([]);
  });

  it("passes over a run whose process is gone", () => {
    const { pid } = spawnSync(process.execPath, ["-e", ""]);
    fs.writeFileSync(path.join(folder, "1"), JSON.stringify({ pid, what: "corpus-check", root: "/gone" }));
    const turn = askForTurn("corpus-check", "/two", folder);
    expect(turn.ahead()).toBeNull();
    expect(fs.existsSync(path.join(folder, "1"))).toBe(false);
    turn.done();
  });

  it("waits, and says who it's waiting for", async () => {
    const first = askForTurn("corpus-check", "/one", folder);
    const said = [];
    const waiting = waitForTurn("review", "/two", { folder, say: (line) => said.push(line), every: 5 });
    await new Promise((resolve) => setTimeout(resolve, 30));
    first.done();
    (await waiting)();
    expect(said).toEqual([expect.stringContaining("corpus-check in /one")]);
  });
});
