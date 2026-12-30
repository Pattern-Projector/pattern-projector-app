#!/usr/bin/env node
// A page for checking what the app finds in the corpus patterns, a few at a time: `npm run review`. See plans/pattern-review.md.
// It's only for this computer. Answers go in corpus/answers.json as they're given, with a copy of what was there each time it starts.
//   npm run review -- --unseen   asks about the patterns in corpus/unseen instead, with the answers kept there
//   REVIEW_ANSWERS=<file>   keeps the answers somewhere else, for trying the page out
//   REVIEW_NO_OPEN=1        doesn't open the browser
// Reading the patterns again waits for any corpus check, or other gathering, to finish (turn.mjs).
import { spawn } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { goneFrom, gonePicture, nextQuestion, patternsOf, questions, readAnswers, readSource, REVIEW_FOLDER, score, withAnswer, withGone, writeAnswers } from "./review-answers.mjs";
import { KINDS, SOURCES } from "./review-kinds.mjs";
import { makeUnseenView } from "./quick-set.mjs";
import { askForTurn, describeHolder } from "./turn.mjs";

const PORT = Number(process.env.PORT) || 5188;
/** How many evals are run at a time. */
const AT_ONCE = 3;
const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
const unseen = process.argv.includes("--unseen");
const corpus = path.join(root, "corpus", unseen ? "unseen" : "");
const answersFile = process.env.REVIEW_ANSWERS || path.join(corpus, "answers.json");
if (!fs.existsSync(corpus)) {
  console.error(`There's no ${path.relative(root, corpus)}/ folder here, so there's nothing to review.`);
  process.exit(1);
}
/** Where the evals run, and leave what they find: each reads the corpus/ there. */
const base = unseen ? makeUnseenView(corpus, path.join(root, REVIEW_FOLDER, "unseen")) : root;
const config = unseen ? ["--config", path.join(root, "scripts/vitest.quick.config.mjs"), "--root", root] : [];

let answers = readAnswers(answersFile);
if (fs.existsSync(answersFile)) fs.copyFileSync(answersFile, answersFile.replace(/(\.json)?$/, "-backup.json"));
/** The answers before each one given since the page was started, to go back to, and the checker it was for. */
const before = [];
const kindOf = (id) => KINDS.find((k) => k.id === id);

const newest = (folder, passes) => Math.max(0, ...fs.readdirSync(folder).filter(passes).map((f) => fs.statSync(path.join(folder, f)).mtimeMs));
/** Whether the patterns, or the code that reads them, changed since a source was last gathered. */
function outOfDate(source) {
  const { files, code, test } = SOURCES[source];
  const folder = path.join(base, REVIEW_FOLDER, source);
  const wanted = fs.readdirSync(corpus).filter((f) => files.test(f));
  if (wanted.some((f) => !fs.existsSync(path.join(folder, `${f}.json`)))) return true;
  const written = Math.min(...wanted.map((f) => fs.statSync(path.join(folder, `${f}.json`)).mtimeMs));
  const isCode = (f) => f.endsWith(".ts") && !f.includes(".test.");
  return written < Math.max(newest(corpus, (f) => files.test(f)), fs.statSync(path.join(root, test)).mtimeMs, ...code.map((c) => newest(path.join(root, c), isCode)));
}

/** For each source: "ready", "old", "gathering" or "failed", and how many of its parts are done. */
const sources = Object.fromEntries(Object.keys(SOURCES).map((source) => [source, { state: outOfDate(source) ? "old" : "ready", done: 0, patterns: null }]));
const waiting = [];
let running = 0;
/** This computer's turn at heavy runs, while there's something to gather. */
let turn = null;
/** Who has it instead, or null. */
let waitingFor = null;
let retry = null;

function runNext() {
  if (running === 0 && waiting.length === 0) {
    turn?.done();
    turn = null;
    return;
  }
  if (running >= AT_ONCE || waiting.length === 0) return;
  turn ??= askForTurn("review", root);
  const holder = turn.ahead();
  if (holder) {
    const who = describeHolder(holder);
    if (who !== waitingFor) console.log(`Waiting for ${who} to finish.`);
    waitingFor = who;
    clearTimeout(retry);
    retry = setTimeout(runNext, 2000);
    return;
  }
  waitingFor = null;
  running++;
  const { source, part, parts } = waiting.shift();
  const { test, on } = SOURCES[source];
  const child = spawn(process.execPath, [path.join(root, "node_modules/vitest/vitest.mjs"), "run", ...config, "--maxWorkers=1", "--minWorkers=1", test], {
    cwd: root,
    env: { ...process.env, [on]: "1", REVIEW_PART: `${part}/${parts}`, ...(unseen && { CORPUS_VIEW: base }) },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let said = "";
  for (const out of [child.stdout, child.stderr]) out.on("data", (d) => (said += d));
  child.on("close", (code) => {
    running--;
    const now = sources[source];
    now.done++;
    if (code !== 0) {
      console.error(said);
      now.state = "failed";
    } else if (now.done >= parts && now.state === "gathering") {
      now.state = "ready";
    }
    runNext();
  });
  runNext();
}

/** Has a source gathered again, if it needs to be. */
function gather(source) {
  const now = sources[source];
  if (now.state === "ready" || now.state === "gathering") return;
  Object.assign(now, { state: "gathering", done: 0, patterns: null });
  const { parts = 1 } = SOURCES[source];
  for (let part = 1; part <= parts; part++) waiting.push({ source, part, parts });
  runNext();
}
process.on("exit", () => (waiting.length = 0));

const sourceFor = (kind) => (sources[kind.source].patterns ??= readSource(base, kind.source));
const patternsFor = (kind) => patternsOf(kind, sourceFor(kind));

function scoreOf(kind) {
  const { looked, right, misshapen, missed, wrong } = score(kind, answers, patternsFor(kind));
  return { looked, right, misshapen, missed, wrong };
}

/** Each checker, with how far along it is. What's from before a change is still counted, but gathered again before it's asked about. */
const home = () =>
  KINDS.map((kind) => {
    const { state, done } = sources[kind.source];
    const there = fs.existsSync(path.join(base, REVIEW_FOLDER, kind.source)) && state !== "gathering";
    const { id, name, about, type, noun } = kind;
    return { id, name, about, type, noun, state, done, parts: SOURCES[kind.source].parts ?? 1, left: there ? questions(kind, answers, patternsFor(kind)).length : null, score: there ? scoreOf(kind) : null };
  });

function ask(kind) {
  const { state, done } = sources[kind.source];
  if (state !== "ready") return { state, done, parts: SOURCES[kind.source].parts ?? 1, waitingFor };
  const left = questions(kind, answers, patternsFor(kind));
  const given = before.filter((b) => b.kind === kind.id).length;
  let next = nextQuestion(left, given);
  if (next?.why === "gone" && kind.type !== "list") next = { ...next, picture: gonePicture(next.gone, sourceFor(kind).find((p) => p.file === next.file)) };
  return { state, kind, next, left: left.length, score: scoreOf(kind) };
}

const isPoint = (p) => Array.isArray(p) && p.length === 2 && p.every(Number.isFinite);
const arePoints = (...lists) => lists.every((l) => Array.isArray(l) && l.every(isPoint));
/**
 * Saves the answers to a question, one for each piece: { file, sure, pieces: [{ index, ...what was said }] }, or for what's gone,
 * { file, sure, gone: [{ answer, thing, should }] }. False if it isn't one.
 */
function answer(kind, { file, sure, pieces, gone }) {
  const pattern = patternsFor(kind).find((p) => p.file === file);
  if (!pattern || typeof sure !== "boolean") return false;
  if (gone) {
    const asked = goneFrom(kind, answers[kind.id]?.[file], pattern.pieces);
    const isAsked = (g) => typeof g?.should === "boolean" && asked.some((a) => a.answer === g.answer && a.thing === g.thing);
    if (!Array.isArray(gone) || gone.length === 0 || !gone.every(isAsked)) return false;
    before.push({ kind: kind.id, answers });
    answers = withGone(answers, kind, file, gone, sure);
    writeAnswers(answersFile, answers);
    return true;
  }
  if (  !Array.isArray(pieces) || pieces.length === 0) return false;
  const isRight = (p) => (kind.type === "marks" ? arePoints(p.yes, p.misshapen, p.no) : typeof p.right === "boolean" && arePoints(p.places));
  if (!pieces.every((p) => p && pattern.pieces[p.index] && isRight(p))) return false;
  before.push({ kind: kind.id, answers });
  const date = new Date().toLocaleDateString("en-CA");
  for (const { index, yes, misshapen, no, right, places } of pieces) {
    answers = withAnswer(answers, kind, file, pattern.pieces[index], kind.type === "marks" ? { sure, yes, misshapen, no } : { sure, right, places }, date, pattern.pieces);
  }
  writeAnswers(answersFile, answers);
  return true;
}

/** Takes back the last answer given for a checker. Only if it's the last of all, so nothing given since goes with it. */
function back(kind) {
  if (before[before.length - 1]?.kind !== kind.id) return;
  ({ answers } = before.pop());
  writeAnswers(answersFile, answers);
}

const hosts = [`localhost:${PORT}`, `127.0.0.1:${PORT}`];
const server = http.createServer(async (req, res) => {
  const send = (status, type, body) => res.writeHead(status, { "Content-Type": type, "Cache-Control": "no-store" }).end(body);
  const json = (status, body) => send(status, "application/json", JSON.stringify(body));
  // Other sites open in the browser can't read the patterns or change the answers.
  if (!hosts.includes(req.headers.host)) return send(403, "text/plain", "");
  if (req.method === "GET" && req.url === "/") return send(200, "text/html; charset=utf-8", fs.readFileSync(path.join(root, "scripts/review.html")));
  const [, what, id] = req.url.split("/");
  const kind = kindOf(id);
  try {
    if (req.method === "GET" && what === "home") return json(200, home());
    if (req.method === "GET" && what === "ask" && kind) {
      gather(kind.source);
      return json(200, ask(kind));
    }
    if (req.method !== "POST" || req.headers["content-type"] !== "application/json" || !kind) return send(404, "text/plain", "");
    let body = "";
    for await (const chunk of req) body += chunk;
    if (what === "answer") return answer(kind, JSON.parse(body)) ? json(200, ask(kind)) : json(400, {});
    if (what === "back") {
      back(kind);
      return json(200, ask(kind));
    }
    return send(404, "text/plain", "");
  } catch (e) {
    console.error(e);
    return json(500, {});
  }
});
server.on("error", (e) => {
  console.error(e.code === "EADDRINUSE" ? `Something's already open at http://localhost:${PORT}. It may be this page, still running in another terminal.` : e);
  process.exit(1);
});
server.listen(PORT, "127.0.0.1", () => {
  const url = `http://localhost:${PORT}`;
  console.log(`Ready at ${url}. Press Ctrl+C here when you're done.`);
  if (!process.env.REVIEW_NO_OPEN && process.platform === "darwin") spawn("open", [url]);
});
