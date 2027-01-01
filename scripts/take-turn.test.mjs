import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { askForTurn } from "./turn.mjs";

const script = path.resolve("scripts/take-turn.mjs");
let folder;
beforeEach(() => (folder = fs.mkdtempSync(path.join(os.tmpdir(), "take-turn-test-"))));
afterEach(() => fs.rmSync(folder, { recursive: true, force: true }));

/** Runs some JavaScript with a turn. `heard` is called with what's been printed so far. */
function takeTurn(args, heard = () => {}) {
  const child = spawn(process.execPath, [script, ...args], { env: { ...process.env, CORPUS_TURN: folder } });
  let out = "";
  for (const stream of [child.stdout, child.stderr]) stream.on("data", (text) => heard((out += text)));
  return new Promise((resolve) => child.on("close", (code) => resolve({ code, out })));
}

describe("running a command with a turn", () => {
  it("waits for the run ahead, then passes on the output and exit code", async () => {
    const first = askForTurn("corpus-check", "/one", folder);
    const { code, out } = await takeTurn([process.execPath, "-e", "console.log('ran'); process.exit(3)"], (text) => {
      if (text.includes("Waiting for")) first.done();
    });
    expect(out).toMatch(/Waiting for corpus-check in \/one[^]*ran/);
    expect(code).toBe(3);
    expect(fs.readdirSync(folder)).toEqual([]);
  });

  it("shares its turn with a command that asks for one itself", async () => {
    const { code, out } = await takeTurn([process.execPath, script, process.execPath, "-e", "console.log('ran')"]);
    expect(out).toBe("ran\n");
    expect(code).toBe(0);
  });
});
