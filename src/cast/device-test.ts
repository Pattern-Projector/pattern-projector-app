/**
 * Shows what a Chromecast can do: its screen, how sharp a line is, how fast it draws a large
 * pattern, and whether the page stays open. The pattern is drawn by the real projector view.
 */
import * as Engine from "@/views/project/engine";
import { startProjector } from "@/views/projector";
import type { ToProjector } from "@/lib/extend/protocol";
import { el } from "@/lib/dom";
import { t } from "@/lib/i18n";
import { startReceiver, type ReceiverContext } from "./receiver";
import "./style.css";

const PATTERN_SIZE = 60 * 96;
/** The chart is up first, to look at, then the pattern has the screen to itself. */
const CHART_MS = 5000;
const MOVING_MS = 8000;
const PREPARE_LIMIT_S = 60;

/** 60 inches square, with 14 sizes of 40 pieces: more lines than most patterns. */
function largePattern(): string {
  let paths = "";
  for (let piece = 0; piece < 40; piece++) {
    const x = 60 + (piece % 8) * 700, y = 60 + Math.floor(piece / 8) * 1120;
    for (let size = 0; size < 14; size++) {
      const w = 420 + size * 14, h = 800 + size * 16;
      let d = `M${x} ${y}`;
      for (let i = 1; i <= 24; i++) d += `Q${x + (w * (i - 0.5)) / 24} ${y + 12 * (i % 2)} ${x + (w * i) / 24} ${y}`;
      d += `C${x + w * 0.8} ${y + h * 0.3} ${x + w * 1.1} ${y + h * 0.6} ${x + w} ${y + h}H${x}Z`;
      paths += `<path d="${d}" stroke-dasharray="${size % 4 ? `${4 + size} ${3 + (size % 3)}` : "none"}"/>`;
    }
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${PATTERN_SIZE}" height="${PATTERN_SIZE}" viewBox="0 0 ${PATTERN_SIZE} ${PATTERN_SIZE}"><g fill="none" stroke="#000" stroke-width="1.5">${paths}</g></svg>`;
}

function graphics(): { name: string; texture: string } {
  const canvas = document.createElement("canvas");
  const gl = (canvas.getContext("webgl2") ?? canvas.getContext("webgl")) as WebGLRenderingContext | null;
  if (!gl) return { name: t("CastTest.no"), texture: t("CastTest.unknown") };
  const info = gl.getExtension("WEBGL_debug_renderer_info");
  const renderer = info ? ` (${gl.getParameter(info.UNMASKED_RENDERER_WEBGL)})` : "";
  const found = { name: `${gl.getParameter(gl.VERSION)}${renderer}`, texture: String(gl.getParameter(gl.MAX_TEXTURE_SIZE)) };
  gl.getExtension("WEBGL_lose_context")?.loseContext();
  return found;
}

const wait = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
const fill = (key: string, n: number | string) => t(key).replace("{n}", String(n));

export function runDeviceTest(receiver: ReceiverContext | null) {
  let toProjector: (msg: ToProjector) => void = () => {};
  startProjector((onMessage) => {
    toProjector = onMessage;
    return { projector: "test", send: () => {}, close: () => {} };
  }, "cast");

  const rows = new Map<string, HTMLElement>();
  const table = el("dl", { class: "cast-test-rows" });
  const set = (label: string, value: string) => {
    let dd = rows.get(label);
    if (!dd) {
      dd = el("dd");
      rows.set(label, dd);
      table.append(el("dt", {}, [label]), dd);
    }
    dd.textContent = value;
  };

  const gl = graphics();
  const nav = navigator as Navigator & { deviceMemory?: number };
  set(t("CastTest.screen"), `${window.innerWidth} × ${window.innerHeight} (${window.screen.width} × ${window.screen.height})`);
  set(t("CastTest.pixelRatio"), String(window.devicePixelRatio));
  set(t("CastTest.browser"), /(Chrome|Version)\/[\d.]+/.exec(navigator.userAgent)?.[0] ?? navigator.userAgent);
  set(t("CastTest.graphics"), gl.name);
  set(t("CastTest.texture"), gl.texture);
  set(t("CastTest.memory"), `${nav.deviceMemory ? `${nav.deviceMemory} GB` : t("CastTest.unknown")}, ${nav.hardwareConcurrency}`);
  set(t("CastTest.unpacks"), t("DecompressionStream" in window ? "CastTest.yes" : "CastTest.no"));
  set(t("CastTest.cast"), t("CastTest.no"));
  try {
    if (receiver) {
      // Any message from a phone is ignored: this only keeps the page open, as the real one is.
      // In an ordinary browser, there's no Cast device to answer.
      receiver.addEventListener("ready", () => set(t("CastTest.cast"), t("CastTest.yes")));
      startReceiver(receiver, () => {});
    }
  } catch (e) {
    console.warn("The receiver didn't start", e);
  }
  set(t("CastTest.preparing"), t("CastTest.testing"));
  set(t("CastTest.speed"), t("CastTest.testing"));
  const started = Date.now();
  const showOpenTime = () => set(t("CastTest.open"), fill("CastTest.minutes", Math.floor((Date.now() - started) / 60_000)));
  showOpenTime();
  window.setInterval(showOpenTime, 5000);

  // Sizes are in the device's own pixels, so they show what it can really draw.
  const px = 1 / window.devicePixelRatio;
  const line = (w: number) => el("div", { class: "cast-test-line", style: `width: ${w * px}px` });
  const stripes = (w: number) => el("div", { class: "cast-test-stripes", style: `background-size: ${2 * w * px}px 100%; background-image: linear-gradient(90deg, #fff 50%, #000 50%)` });
  const chart = el("div", { class: "cast-test" }, [
    el("div", { class: "cast-test-numbers" }, [el("h1", {}, [t("CastTest.title")]), table]),
    el("div", { class: "cast-test-chart" }, [
      el("div", { class: "cast-test-row" }, [line(1), line(2), line(3)]),
      el("p", {}, [t("CastTest.lines")]),
      el("div", { class: "cast-test-row" }, [stripes(1), stripes(2)]),
      el("p", {}, [t("CastTest.stripes")]),
      el("div", { class: "cast-test-square", style: `width: ${100 * px}px; height: ${100 * px}px` }),
      el("p", {}, [t("CastTest.square")]),
    ]),
  ]);
  document.body.append(chart);
  void tryLargePattern();

  async function tryLargePattern() {
    await wait(CHART_MS);
    chart.style.display = "none";
    const settings: Engine.ProjectSettings = { ...Engine.settings, points: [], isCalibrating: false };
    Engine.resetPoints(window.innerWidth, window.innerHeight, settings);
    const show = (panX: number) =>
      toProjector({ type: "state", active: true, settings: { ...settings, panX }, theme: "dark", projectionColour: "dark", fileName: "test.svg", calibrationFocus: [] });
    const workspace = document.querySelector(".view-projector .project-workspace")!;

    const from = performance.now();
    toProjector({ type: "pattern", svg: largePattern(), totalW: PATTERN_SIZE, totalH: PATTERN_SIZE, isSVG: true, fileName: "test.svg" });
    show(0);
    while (!workspace.classList.contains("webgl-ready") && performance.now() - from < PREPARE_LIMIT_S * 1000) await wait(50);
    const ready = workspace.classList.contains("webgl-ready");
    set(t("CastTest.preparing"), ready
      ? fill("CastTest.seconds", ((performance.now() - from) / 1000).toFixed(1))
      : fill("CastTest.tooSlow", PREPARE_LIMIT_S));

    let pictures = 0;
    const movingFrom = performance.now();
    await new Promise<void>((done) => {
      const step = (now: number) => {
        if (now - movingFrom > MOVING_MS) return done();
        pictures++;
        show(Math.sin((now - movingFrom) / 1000) * 4);
        requestAnimationFrame(step);
      };
      requestAnimationFrame(step);
    });
    set(t("CastTest.speed"), fill("CastTest.perSecond", Math.round(pictures / ((performance.now() - movingFrom) / 1000))));
    chart.style.display = "";
  }
}
