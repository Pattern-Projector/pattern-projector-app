#!/usr/bin/env node
// Runs a heavy command when it's its turn, in the same line as corpus-check (turn.mjs): `npm run turn -- npx vitest run`.
// Passes on the command's output and exit code.
import { spawn } from "node:child_process";
import { waitForTurn } from "./turn.mjs";

const [command, ...args] = process.argv.slice(2);
if (!command) {
  console.error("Say what to run: npm run turn -- npx vitest run");
  process.exit(2);
}

let child;
// The turn is kept until the command has really stopped.
for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"]) {
  process.on(signal, () => (child ? child.kill(signal) : process.exit(1)));
}

await waitForTurn([command, ...args].join(" ").slice(0, 80), process.cwd());
// TURN_HOLDER lets a command that asks for a turn itself, like corpus-check, share this one.
child = spawn(command, args, { stdio: "inherit", env: { ...process.env, TURN_HOLDER: String(process.pid) } });
child.on("error", (e) => {
  console.error(e.message);
  process.exit(127);
});
child.on("close", (code) => process.exit(code ?? 1));
