// One heavy run (a corpus check, or anything run with take-turn.mjs) at a time on this computer, whichever checkout it's in: there
// isn't the memory for two.
//
// Each run that wants a turn puts a numbered file in one folder, and the lowest number whose process is still going has it. So a
// run that was killed is passed over, and they go in the order they asked.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

// Not os.tmpdir() everywhere: some terminals are given one of their own.
const FOLDER = process.platform === "win32" ? path.join(os.tmpdir(), "pattern-projector-turn") : "/tmp/pattern-projector-turn";
const WAIT = 2000;

function isGoing(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return e.code === "EPERM";
  }
}

const numbers = (folder) => fs.readdirSync(folder).filter((f) => /^\d+$/.test(f)).map(Number).sort((a, b) => a - b);

/**
 * Asks for a turn. `what` and `root` say who this is, to the others waiting. `ahead()` is who has the turn, or null when it's
 * this one's; `done()` gives it up, or leaves the line.
 */
export function askForTurn(what, root, folder = process.env.CORPUS_TURN || FOLDER) {
  fs.mkdirSync(folder, { recursive: true });
  // Written whole under another name first, so no one reads half of it.
  const draft = path.join(folder, `draft-${process.pid}`);
  fs.writeFileSync(draft, JSON.stringify({ pid: process.pid, what, root, since: new Date().toLocaleTimeString("en-CA", { hour12: false }) }));
  let mine;
  for (let n = (numbers(folder).at(-1) ?? 0) + 1; mine === undefined; n++) {
    try {
      fs.linkSync(draft, path.join(folder, String(n)));
      mine = n;
    } catch (e) {
      if (e.code !== "EEXIST") throw e;
    }
  }
  fs.rmSync(draft);
  const done = () => {
    process.off("exit", done);
    fs.rmSync(path.join(folder, String(mine)), { force: true });
  };
  process.on("exit", done);
  const ahead = () => {
    for (const n of numbers(folder)) {
      if (n >= mine) break;
      const file = path.join(folder, String(n));
      let holder;
      try {
        holder = JSON.parse(fs.readFileSync(file, "utf8"));
      } catch {
        continue; // Given up since the folder was read.
      }
      // Started by the run whose turn it is (take-turn.mjs), so it shares that turn.
      if (String(holder.pid) === process.env.TURN_HOLDER) return null;
      if (isGoing(holder.pid)) return holder;
      fs.rmSync(file, { force: true });
    }
    return null;
  };
  return { ahead, done };
}

export const describeHolder = ({ pid, what, root, since }) => `${what} in ${root} (process ${pid}, asked at ${since})`;

/** Waits for a turn, saying who has it each time that changes. Returns what gives it up. */
export async function waitForTurn(what, root, { folder, say = console.log, every = WAIT } = {}) {
  const turn = askForTurn(what, root, folder);
  let said;
  for (let holder = turn.ahead(); holder; holder = turn.ahead()) {
    if (said !== holder.pid) say(`Waiting for ${describeHolder(holder)} to finish.`);
    said = holder.pid;
    await new Promise((resolve) => setTimeout(resolve, every));
  }
  return turn.done;
}
