/**
 * Builds the Google Play feature graphic (1024 x 500): the logo, name and tagline beside the demo
 * pattern on a cutting mat. The pattern is drawn from the demo pattern's lines, so it stays sharp.
 *
 * Run with `npm run feature-graphic`. Writes marketing/shots/out/play/feature-graphic-1024x500.png.
 * Add `--html` to write the page (marketing/shots/out/play/feature-graphic.html) and stop, to look
 * at it in a browser.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { layout, SIZES } from "../demo-pattern/build.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const OUT_DIR = path.join(ROOT, "marketing/shots/out/play");

const SIZE = { width: 1024, height: 500 };

/** What the graphic says. */
const NAME = "Pattern Projector";
const TAGLINE = ["Stitch, alter, and project sewing", "patterns at true size."];
const LICENCE = "Free and open-source.";

/** Colours match the app's tokens in src/style.css. */
const COLOURS = { paper: "#fffdf8", mat: "#ebe3d4", matLine: "#dfd6c4", purple: "#7341a8", ink: "#1f1a24" };

/** The mat takes the right of the graphic; the card (a window onto the pattern) sits on it, tilted. */
const MAT = { left: 630, grid: 40, gridOffset: 21 };
const CARD = { width: 400, height: 375, centre: [797.5, 277.75], tilt: 3.7 };
/** How big the pattern is on the card, and where its top left sits on the card. */
const PATTERN = { scale: 0.275, left: -83, top: 6 };
/** Line width on screen, in pixels. The pattern's own lines are too fine to see at this size. */
const LINE_PX = 0.95;

const read = (file) => fs.readFileSync(path.join(ROOT, file));
const dataUrl = (file, type) => `data:${type};base64,${read(file).toString("base64")}`;

const esc = (text) => text.replace(/&/g, "&amp;").replace(/</g, "&lt;");

/** A path's `d` attribute. Curves stay curves. */
function pathData(segs) {
  const num = (n) => n.toFixed(2);
  return segs
    .map(([op, ...pts]) => (op === "Z" ? "Z" : `${op}${pts.map(([x, y]) => `${num(x)} ${num(y)}`).join(" ")}`))
    .join(" ");
}

/** The pieces as SVG, in pattern points: outlines for each size, grainlines and labels. */
function patternSvg({ pieces, width, height }) {
  const w = LINE_PX / PATTERN.scale;
  const lines = [];
  const text = [];
  for (const piece of pieces) {
    for (const { size, segs } of piece.sizes) {
      const dash = size.dash.length ? ` stroke-dasharray="${size.dash.join(" ")}"` : "";
      lines.push(`<path d="${pathData(segs)}"${dash}/>`);
    }
    if (piece.grain) {
      const x = (piece.grain.x0 + piece.grain.x1) / 2;
      const [top, bottom] = [piece.grain.y0, piece.grain.y1];
      const head = 6;
      lines.push(
        `<path d="M${x} ${top}V${bottom}M${x - head / 2} ${top + head}L${x} ${top}L${x + head / 2} ${top + head}` +
          `M${x - head / 2} ${bottom - head}L${x} ${bottom}L${x + head / 2} ${bottom - head}"/>`,
      );
    }
    const [x, y] = piece.labelAt;
    const anchor = piece.align === "right" ? "end" : "start";
    const row = (content, dy, size, weight) =>
      text.push(`<text x="${x}" y="${y + dy}" font-size="${size}" font-weight="${weight}" text-anchor="${anchor}">${esc(content)}</text>`);
    row(piece.id, 0, 28, 700);
    row(piece.name, 20, 14, 700);
    [...piece.lines, `Sizes ${SIZES.map((s) => s.name).join(" ")}`].forEach((line, i) => row(line, 38 + i * 15, 11, 400));
  }
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width * PATTERN.scale}" height="${height * PATTERN.scale}">` +
    `<g fill="none" stroke="#000" stroke-width="${w}">${lines.join("")}</g>` +
    `<g fill="#000" font-family="Atkinson">${text.join("")}</g></svg>`
  );
}

/** The logo, without the metadata the icon file carries. */
function logoSvg() {
  return read("assets/icon.svg")
    .toString()
    .replace(/<\?xml.*?\?>/, "")
    .replace(/<metadata>[\s\S]*?<\/metadata>/, "")
    .replace(/width="1024" height="1024"/, 'width="100%" height="100%"');
}

function page(patternSvgMarkup) {
  const font = dataUrl("public/fonts/atkinson-hyperlegible-next-latin-wght-normal.woff2", "font/woff2");
  const [cx, cy] = CARD.centre;
  return `<!doctype html>
<meta charset="utf-8">
<style>
@font-face { font-family: Atkinson; src: url(${font}) format("woff2"); font-weight: 200 800; }
* { margin: 0; box-sizing: border-box; }
html, body { width: ${SIZE.width}px; height: ${SIZE.height}px; overflow: hidden; background: ${COLOURS.paper}; font-family: Atkinson, sans-serif; }
.mat {
  position: absolute; left: ${MAT.left}px; top: 0; right: 0; bottom: 0; background-color: ${COLOURS.mat};
  background-image: linear-gradient(${COLOURS.matLine} 1.5px, transparent 1.5px), linear-gradient(90deg, ${COLOURS.matLine} 1.5px, transparent 1.5px);
  background-size: ${MAT.grid}px ${MAT.grid}px; background-position: 0.5px ${MAT.gridOffset}px;
}
.card {
  position: absolute; left: ${cx - CARD.width / 2}px; top: ${cy - CARD.height / 2}px; width: ${CARD.width}px; height: ${CARD.height}px;
  border-radius: 11px; background: #fff; overflow: hidden; transform: rotate(${CARD.tilt}deg);
  box-shadow: 0 14px 28px rgba(80, 60, 30, 0.22), 0 2px 6px rgba(80, 60, 30, 0.18);
}
.card svg { position: absolute; left: ${PATTERN.left}px; top: ${PATTERN.top}px; }
.logo { position: absolute; left: 64px; top: 88px; width: 134px; height: 134px; color: ${COLOURS.purple}; }
h1 { position: absolute; left: 64px; top: 236px; font-size: 54.5px; line-height: 1.1; font-weight: 700; color: ${COLOURS.purple}; letter-spacing: -0.2px; white-space: nowrap; }
p { position: absolute; left: 66px; font-size: 28.5px; line-height: 32px; font-weight: 450; color: ${COLOURS.ink}; white-space: nowrap; }
.tagline { top: 323px; }
.licence { top: 405px; font-weight: 700; color: ${COLOURS.purple}; }
</style>
<div class="mat"></div>
<div class="card">${patternSvgMarkup}</div>
<div class="logo">${logoSvg()}</div>
<h1>${esc(NAME)}</h1>
<p class="tagline">${TAGLINE.map(esc).join("<br>")}</p>
<p class="licence">${esc(LICENCE)}</p>
`;
}

fs.mkdirSync(OUT_DIR, { recursive: true });
const html = page(patternSvg(await layout()));

if (process.argv.includes("--html")) {
  const file = path.join(OUT_DIR, "feature-graphic.html");
  fs.writeFileSync(file, html);
  console.log(path.relative(process.cwd(), file));
} else {
  const { chromium } = await import("@playwright/test");
  const browser = await chromium.launch();
  const tab = await browser.newPage({ viewport: SIZE, deviceScaleFactor: 1 });
  await tab.setContent(html);
  await tab.evaluate(() => document.fonts.ready);
  const file = path.join(OUT_DIR, "feature-graphic-1024x500.png");
  await tab.screenshot({ path: file });
  await browser.close();
  console.log(path.relative(process.cwd(), file));
}
