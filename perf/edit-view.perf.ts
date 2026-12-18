/**
 * Performance of the edit view on big patterns, with the CPU slowed down as on a cheap tablet.
 *
 *   npm run perf:edit
 *   PERF_FILES="corpus/MoodFabrics.svg" PERF_CPU=1,4,6 npm run perf:edit
 *
 * Each pattern is opened fresh, then the steps people take are timed one after another: opening,
 * what runs by itself once it's open (Find pieces' search), panning, zooming, drawing (each a step
 * in the history), undoing and redoing. For each step it notes the time, the longest the page was
 * stuck (long tasks), how smoothly frames came, and memory: the page's JS heap after a GC, and the
 * whole browser's (all its processes, the worker and GPU included) as the OS sees it, at its peak.
 * Results go to perf/results/<date>.json and a table on the console.
 */
import { test, type Page, type CDPSession } from "@playwright/test";
import { execSync } from "node:child_process";
import { mkdirSync, writeFileSync, existsSync } from "node:fs";
import path from "node:path";

const FILES = (process.env.PERF_FILES ?? "corpus/MoodFabrics.svg,corpus/Core Fabrics_Brise Knit Dress_Letter-A4.svg,tests/fixtures/tiled-skirt.svg")
  .split(",")
  .map((s) => s.trim())
  .filter(Boolean);
const CPU_RATES = (process.env.PERF_CPU ?? "1,4").split(",").map(Number);
const EDITS = Number(process.env.PERF_EDITS ?? 12);

interface Step {
  name: string;
  ms: number;
  longTasks: number;
  longestTaskMs: number;
  blockedMs: number;
  frames?: { count: number; p50: number; p95: number; max: number; over50: number };
  heapMB: number;
  domNodes: number;
  canvasMP: number;
  browserPeakMB: number;
  note?: string;
}

/** Sums the resident memory of every process of the browser under test (the renderer, GPU, …). */
function browserRssMB(rootPid: number | undefined): number {
  if (!rootPid) return 0;
  try {
    const rows = execSync("ps -A -o pid=,ppid=,rss=", { encoding: "utf8" })
      .trim()
      .split("\n")
      .map((l) => l.trim().split(/\s+/).map(Number));
    const kids = new Map<number, number[]>();
    for (const [pid, ppid] of rows) kids.set(ppid, [...(kids.get(ppid) ?? []), pid]);
    const rss = new Map(rows.map(([pid, , r]) => [pid, r]));
    let total = 0;
    const stack = [rootPid];
    while (stack.length) {
      const p = stack.pop()!;
      total += rss.get(p) ?? 0;
      stack.push(...(kids.get(p) ?? []));
    }
    return total / 1024;
  } catch {
    return 0;
  }
}

/** Samples the browser's memory every 100 ms; returns the peak since the last reset. */
function rssSampler(rootPid: number | undefined) {
  let peak = 0;
  const timer = setInterval(() => (peak = Math.max(peak, browserRssMB(rootPid))), 100);
  return {
    takePeak: () => {
      const p = Math.max(peak, browserRssMB(rootPid));
      peak = 0;
      return Math.round(p);
    },
    stop: () => clearInterval(timer),
  };
}

/** Watches long tasks and frames from inside the page. */
const PAGE_PROBE = () => {
  const w = window as any;
  w.__perf = { longTasks: [] as { start: number; dur: number }[], frames: null as number[] | null, lastTaskEnd: 0 };
  try {
    new PerformanceObserver((list) => {
      for (const e of list.getEntries()) {
        w.__perf.longTasks.push({ start: e.startTime, dur: e.duration });
        // Kept apart from the list, which each step empties: how long the page has been quiet.
        w.__perf.lastTaskEnd = Math.max(w.__perf.lastTaskEnd, e.startTime + e.duration);
      }
    }).observe({ type: "longtask", buffered: true });
  } catch {}
  w.__perfStartFrames = () => {
    const frames: number[] = [];
    w.__perf.frames = frames;
    let last = performance.now();
    const tick = (t: number) => {
      if (w.__perf.frames !== frames) return;
      frames.push(t - last);
      last = t;
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  };
  w.__perfStopFrames = () => {
    const f = w.__perf.frames as number[];
    w.__perf.frames = null;
    return f ?? [];
  };
};

async function heapMB(cdp: CDPSession): Promise<number> {
  await cdp.send("HeapProfiler.collectGarbage");
  const { usedSize } = await cdp.send("Runtime.getHeapUsage");
  return Math.round((usedSize / 1048576) * 10) / 10;
}

async function domAndCanvas(page: Page) {
  return page.evaluate(() => {
    const canvases = [...document.querySelectorAll("canvas")];
    const px = canvases.reduce((s, c) => s + c.width * c.height, 0);
    return { domNodes: document.getElementsByTagName("*").length, canvasMP: Math.round(px / 1e5) / 10 };
  });
}

function frameStats(frames: number[]) {
  if (!frames.length) return undefined;
  const s = [...frames].sort((a, b) => a - b);
  const q = (p: number) => Math.round(s[Math.min(s.length - 1, Math.floor(p * s.length))]);
  return { count: frames.length, p50: q(0.5), p95: q(0.95), max: Math.round(s[s.length - 1]), over50: frames.filter((f) => f > 50).length };
}

const PROFILE = process.env.PERF_PROFILE === "1";
const RESULTS_DIR = path.join(process.cwd(), "perf", "results");

/** The functions the CPU spent most time in during a profile, by self time and with what they ran. */
function summariseProfile(profile: any, top = 25): string {
  const nodes = new Map<number, any>(profile.nodes.map((n: any) => [n.id, n]));
  const parent = new Map<number, number>();
  for (const n of profile.nodes) for (const c of n.children ?? []) parent.set(c, n.id);
  const self = new Map<number, number>();
  const dts: number[] = profile.timeDeltas;
  profile.samples.forEach((id: number, i: number) => self.set(id, (self.get(id) ?? 0) + (dts[i] ?? 0)));
  const label = (n: any) => {
    const f = n.callFrame;
    const file = (f.url || "").split("/").pop()?.split("?")[0] ?? "";
    return `${f.functionName || "(anon)"} ${file}:${f.lineNumber + 1}`;
  };
  const selfBy = new Map<string, number>();
  const totalBy = new Map<string, number>();
  for (const [id, us] of self) {
    selfBy.set(label(nodes.get(id)), (selfBy.get(label(nodes.get(id))) ?? 0) + us);
    // Inclusive: once per distinct function on the stack.
    const seen = new Set<string>();
    for (let cur: number | undefined = id; cur !== undefined; cur = parent.get(cur)) {
      const l = label(nodes.get(cur));
      if (seen.has(l)) continue;
      seen.add(l);
      totalBy.set(l, (totalBy.get(l) ?? 0) + us);
    }
  }
  const fmt = (m: Map<string, number>) =>
    [...m].sort((a, b) => b[1] - a[1]).slice(0, top).map(([l, us]) => `    ${(us / 1000).toFixed(0).padStart(7)} ms  ${l}`).join("\n");
  return `  self:\n${fmt(selfBy)}\n  inclusive:\n${fmt(totalBy)}`;
}

const HEAP = process.env.PERF_HEAP === "1";

/** What's still live after a GC that a step allocated, by where it was allocated (PERF_HEAP=1). */
async function heapSampled<T>(cdp: CDPSession, name: string, run: () => Promise<T>): Promise<T> {
  if (!HEAP) return run();
  await cdp.send("HeapProfiler.collectGarbage");
  await cdp.send("HeapProfiler.startSampling", { samplingInterval: 16384 });
  const out = await run();
  await cdp.send("HeapProfiler.collectGarbage");
  const { profile } = await cdp.send("HeapProfiler.stopSampling");
  const rows: [number, string][] = [];
  const walk = (n: any, stack: string[]) => {
    const f = n.callFrame;
    const here = `${f.functionName || "(anon)"} ${(f.url || "").split("/").pop()}:${f.lineNumber + 1}`;
    const next = [...stack, here];
    if (n.selfSize > 0) rows.push([n.selfSize, next.slice(-6).reverse().join(" < ")]);
    for (const c of n.children ?? []) walk(c, next);
  };
  walk(profile.head, []);
  const total = rows.reduce((a, [b]) => a + b, 0);
  rows.sort((a, b) => b[0] - a[0]);
  console.log(`\n  live after "${name}": ${(total / 1048576).toFixed(1)} MB allocated in it and kept\n${rows.slice(0, 12).map(([b, st]) => `    ${(b / 1048576).toFixed(1).padStart(6)} MB  ${st}`).join("\n")}\n`);
  return out;
}

/** Runs a step under the CPU profiler (PERF_PROFILE=1), saving the profile and printing where the time went. */
async function profiled<T>(cdp: CDPSession, name: string, run: () => Promise<T>): Promise<T> {
  if (!PROFILE) return run();
  await cdp.send("Profiler.enable");
  await cdp.send("Profiler.setSamplingInterval", { interval: 500 });
  await cdp.send("Profiler.start");
  const out = await run();
  const { profile } = await cdp.send("Profiler.stop");
  if (!existsSync(RESULTS_DIR)) mkdirSync(RESULTS_DIR, { recursive: true });
  const file = path.join(RESULTS_DIR, `${name.replace(/\W+/g, "-")}.cpuprofile`);
  writeFileSync(file, JSON.stringify(profile));
  console.log(`\n  profile of "${name}" (${file}):\n${summariseProfile(profile)}\n`);
  return out;
}

/** Times one step: long tasks and (optionally) frames while it runs, then memory once it's done. */
async function measure(
  page: Page,
  cdp: CDPSession,
  sampler: ReturnType<typeof rssSampler>,
  steps: Step[],
  name: string,
  run: () => Promise<string | void>,
  opts: { frames?: boolean } = {},
) {
  sampler.takePeak();
  const t0 = await page.evaluate(() => {
    (window as any).__perf.longTasks.length = 0;
    return performance.now();
  });
  if (opts.frames) await page.evaluate(() => (window as any).__perfStartFrames());
  const wall = Date.now();
  const note = await heapSampled(cdp, name, () => profiled(cdp, name, run));
  const ms = Date.now() - wall;
  const frames: number[] = opts.frames ? await page.evaluate(() => (window as any).__perfStopFrames()) : [];
  const tasks: { start: number; dur: number }[] = await page.evaluate((t0) => (window as any).__perf.longTasks.filter((t: any) => t.start >= t0 - 1), t0);
  const browserPeakMB = sampler.takePeak();
  const step: Step = {
    name,
    ms,
    longTasks: tasks.length,
    longestTaskMs: Math.round(Math.max(0, ...tasks.map((t) => t.dur))),
    blockedMs: Math.round(tasks.reduce((s, t) => s + Math.max(0, t.dur - 50), 0)),
    frames: frameStats(frames),
    heapMB: await heapMB(cdp),
    ...(await domAndCanvas(page)),
    browserPeakMB,
    ...(note ? { note } : {}),
  };
  steps.push(step);
  console.log(`  ${name.padEnd(22)} ${String(ms).padStart(7)} ms  longest ${String(step.longestTaskMs).padStart(6)} ms  heap ${step.heapMB} MB  peak ${browserPeakMB} MB${note ? `  (${note})` : ""}`);
}

/** Waits until the page has gone this long without a long task (or the limit). */
async function waitQuiet(page: Page, quietMs: number, limitMs: number) {
  const start = Date.now();
  while (Date.now() - start < limitMs) {
    const sinceLast = await page.evaluate(() => performance.now() - (window as any).__perf.lastTaskEnd);
    if (sinceLast >= quietMs) return;
    await page.waitForTimeout(200);
  }
}

/** Synthetic wheel events at 60 Hz over the canvas: plain to pan, with Ctrl to zoom (a trackpad). */
async function wheel(page: Page, events: { dx: number; dy: number; ctrl?: boolean }[]) {
  await page.evaluate(async (events) => {
    const target = document.querySelector(".view-edit canvas") as HTMLCanvasElement;
    const r = target.getBoundingClientRect();
    const x = r.left + r.width / 2;
    const y = r.top + r.height / 2;
    for (const e of events) {
      target.dispatchEvent(new WheelEvent("wheel", { deltaX: e.dx, deltaY: e.dy, ctrlKey: !!e.ctrl, clientX: x, clientY: y, bubbles: true, cancelable: true }));
      await new Promise((res) => setTimeout(res, 16));
    }
    // The settled drawing after the last move.
    await new Promise((res) => setTimeout(res, 400));
  }, events);
}

const results: Record<string, unknown>[] = [];

test.afterAll(() => {
  if (!existsSync(RESULTS_DIR)) mkdirSync(RESULTS_DIR, { recursive: true });
  const file = path.join(RESULTS_DIR, `${new Date().toISOString().replace(/[:.]/g, "-")}.json`);
  writeFileSync(file, JSON.stringify(results, null, 2));
  console.log(`\nResults: ${file}`);
});

for (const file of FILES) {
  for (const rate of CPU_RATES) {
    test(`${path.basename(file)} @ ${rate}x CPU`, async ({ page, browser }) => {
      const steps: Step[] = [];
      const cdp = await page.context().newCDPSession(page);
      await cdp.send("Performance.enable");
      await cdp.send("HeapProfiler.enable");
      // The browser's own process: Playwright launched it, so it's the newest Chrome child of ours.
      const rootPid = Number(
        execSync(`pgrep -n -P ${process.pid} || pgrep -n -f "chrom.*--remote-debugging-pipe"`, { encoding: "utf8" }).trim().split("\n").pop(),
      ) || undefined;
      const sampler = rssSampler(rootPid);
      const crashed: string[] = [];
      page.on("crash", () => crashed.push("renderer crashed"));
      page.on("pageerror", (e) => crashed.push(`error: ${e.message}`));
      // PERF_CONSOLE=<text>: the page's console lines with it in, for finding out what runs when.
      const consoleFilter = process.env.PERF_CONSOLE;
      if (consoleFilter) page.on("console", (m) => m.text().includes(consoleFilter) && console.log(`  [page] ${m.text().slice(0, 2000)}`));

      await page.addInitScript(PAGE_PROBE);
      await page.goto("/");
      await cdp.send("Emulation.setCPUThrottlingRate", { rate });
      console.log(`\n${file} @ ${rate}x CPU (browser pid ${rootPid ?? "?"})`);
      await measure(page, cdp, sampler, steps, "baseline (app shell)", async () => {});

      await measure(page, cdp, sampler, steps, "open in edit", async () => {
        await page.locator("#header-file-input").setInputFiles(file);
        await page.locator(".view-project, .view-edit").first().waitFor({ timeout: 600_000 });
        if (!(await page.locator(".view-edit").count())) {
          await page.locator(`.app-rail .mode-tab[data-mode="edit"]`).click();
          await page.locator(".view-edit").waitFor({ timeout: 600_000 });
        }
        await page.locator(".view-edit .full-page-loader").waitFor({ state: "hidden", timeout: 600_000 });
      });

      await measure(page, cdp, sampler, steps, "settle (find pieces)", async () => {
        await waitQuiet(page, 3000, 180_000);
        const card = page.locator(".edit-find-pieces-card");
        if (await card.count()) {
          const text = (await card.locator(".edit-find-pieces-card-text").textContent()) ?? "";
          await card.locator("button").last().click();
          return `card: ${text.trim()}`;
        }
        if (await page.locator(".edit-find-pieces-wizard").count()) {
          await page.keyboard.press("Escape");
          return "wizard opened";
        }
        return "nothing offered";
      });

      await measure(page, cdp, sampler, steps, "pan", async () => {
        const ev = [];
        for (let i = 0; i < 90; i++) ev.push({ dx: i < 45 ? 12 : -12, dy: i % 30 < 15 ? 8 : -8 });
        await wheel(page, ev);
      }, { frames: true });

      await measure(page, cdp, sampler, steps, "zoom in + out", async () => {
        const ev = [];
        for (let i = 0; i < 60; i++) ev.push({ dx: 0, dy: -8, ctrl: true });
        for (let i = 0; i < 60; i++) ev.push({ dx: 0, dy: 8, ctrl: true });
        await wheel(page, ev);
      }, { frames: true });

      await measure(page, cdp, sampler, steps, `draw ${EDITS} rectangles`, async () => {
        await page.keyboard.press("r");
        const box = (await page.locator(".view-edit canvas").boundingBox())!;
        for (let i = 0; i < EDITS; i++) {
          const x = box.x + box.width * (0.3 + 0.04 * (i % 6));
          const y = box.y + box.height * (0.3 + 0.08 * Math.floor(i / 6));
          await page.mouse.move(x, y);
          await page.mouse.down();
          await page.mouse.move(x + 30, y + 25, { steps: 5 });
          await page.mouse.up();
        }
        await waitQuiet(page, 1000, 60_000);
      }, { frames: true });

      // The pen: a point at each click, its line following the pointer in between.
      await measure(page, cdp, sampler, steps, "pen: 2 lines of 6 points", async () => {
        if (!(await page.locator(".btn-edit-lines.active").count())) await page.locator(".btn-edit-lines").click();
        await page.locator(`.edit-lines-mode [data-value="trace"]`).click();
        const box = (await page.locator(".view-edit canvas").boundingBox())!;
        for (let line = 0; line < 2; line++) {
          let last = { x: 0, y: 0 };
          for (let i = 0; i < 6; i++) {
            const p = { x: box.x + box.width * (0.25 + 0.08 * i), y: box.y + box.height * (0.35 + 0.2 * line + (i % 2 ? 0.06 : 0)) };
            await page.mouse.move(p.x, p.y, { steps: 20 });
            await page.mouse.click(p.x, p.y);
            await page.waitForTimeout(450); // not a double click
            last = p;
          }
          await page.mouse.click(last.x, last.y); // finishes the line
          await page.waitForTimeout(450);
        }
        await waitQuiet(page, 1000, 60_000);
      }, { frames: true });

      await measure(page, cdp, sampler, steps, `undo x${EDITS}`, async () => {
        for (let i = 0; i < EDITS; i++) await page.keyboard.press("ControlOrMeta+z");
        await waitQuiet(page, 1000, 60_000);
      }, { frames: true });

      await measure(page, cdp, sampler, steps, `redo x${EDITS}`, async () => {
        for (let i = 0; i < EDITS; i++) await page.keyboard.press("ControlOrMeta+Shift+z");
        await waitQuiet(page, 1000, 60_000);
      }, { frames: true });

      // Once autosave and the background work are done: what's kept for good.
      await measure(page, cdp, sampler, steps, "idle 5 s", async () => {
        await page.waitForTimeout(5000);
        await waitQuiet(page, 2000, 60_000);
      });

      const metrics = Object.fromEntries((await cdp.send("Performance.getMetrics")).metrics.map((m) => [m.name, m.value]));
      sampler.stop();
      results.push({
        file,
        cpu: rate,
        browser: browser.version(),
        crashed,
        steps,
        totals: { ScriptDuration: metrics.ScriptDuration, TaskDuration: metrics.TaskDuration, JSHeapTotalSize: metrics.JSHeapTotalSize },
      });
      if (crashed.length) console.log(`  !! ${crashed.join("; ")}`);
    });
  }
}
