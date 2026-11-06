#!/usr/bin/env node
/**
 * Every app icon, splash screen and favicon, from the logo in the sidebar
 * (LOGO_SVG in src/components/icons.ts), in the app's colours:
 *
 *   npm run icons        then   npx cap sync   (to copy them into the iOS and Android builds)
 *
 * Where an icon can follow light / dark mode (the favicon, iOS 18 app icons, splash screens) it
 * does; elsewhere it's the purple logo on white. Rendered with Playwright's Chromium, so the
 * strokes come out exactly as in the app and nothing new needs installing.
 */
import fs from "node:fs";
import path from "node:path";
import { chromium } from "@playwright/test";

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
const at = (...p) => path.join(ROOT, ...p);

// The app's colours (src/style.css): the purple, and the surface the logo sits on in the menu.
const LIGHT = { fg: "#7e22ce", bg: "#ffffff" };
const DARK = { fg: "#c084fc", bg: "#000000" };

/** The sidebar logo, drawn in currentColor. */
function readLogo() {
  const src = fs.readFileSync(at("src/components/icons.ts"), "utf8");
  const m = src.match(/export const LOGO_SVG = `([\s\S]*?)`;/);
  if (!m) throw new Error("LOGO_SVG not found in src/components/icons.ts");
  // Just its contents: each icon wraps them in its own <svg>.
  const inner = m[1].replace(/^<svg[^>]*>/, "").replace(/<\/svg>\s*$/, "");
  const viewBox = m[1].match(/viewBox="([^"]+)"/)?.[1] ?? "0 0 48 48";
  return { inner, viewBox };
}

const logo = readLogo();

/**
 * An icon: the logo `share` of the canvas across (its drawn edges, strokes included), centred,
 * in `fg`, on `bg` (or transparent). `shape` rounds the canvas for legacy launcher icons.
 */
function iconSvg(size, { fg, bg = null, share, shape = "square" }, box) {
  const t = size * share;
  const off = (size - t) / 2;
  const background =
    bg === null ? "" :
    shape === "circle" ? `<circle cx="${size / 2}" cy="${size / 2}" r="${size / 2}" fill="${bg}"/>` :
    shape === "rounded" ? `<rect width="${size}" height="${size}" rx="${size * 0.18}" fill="${bg}"/>` :
    `<rect width="${size}" height="${size}" fill="${bg}"/>`;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}">` +
    background +
    `<svg x="${off}" y="${off}" width="${t}" height="${t}" viewBox="${box.join(" ")}" color="${fg}" overflow="visible">${logo.inner}</svg>` +
    `</svg>`;
}

/** A splash screen: the logo `share` of the shorter side, centred on `bg`. */
function splashSvg(w, h, { fg, bg }, box, share = 0.28) {
  const t = Math.min(w, h) * share;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">` +
    `<rect width="${w}" height="${h}" fill="${bg}"/>` +
    `<svg x="${(w - t) / 2}" y="${(h - t) / 2}" width="${t}" height="${t}" viewBox="${box.join(" ")}" color="${fg}" overflow="visible">${logo.inner}</svg>` +
    `</svg>`;
}

/** Width and height of a PNG, from its header. */
function pngSize(file) {
  const b = fs.readFileSync(file);
  return { w: b.readUInt32BE(16), h: b.readUInt32BE(20) };
}

/** A .ico holding PNGs (supported everywhere .ico is). */
function writeIco(file, pngs) {
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(pngs.length, 4);
  const entries = [];
  let offset = 6 + 16 * pngs.length;
  for (const { size, data } of pngs) {
    const e = Buffer.alloc(16);
    e.writeUInt8(size >= 256 ? 0 : size, 0);
    e.writeUInt8(size >= 256 ? 0 : size, 1);
    e.writeUInt16LE(1, 4); // colour planes
    e.writeUInt16LE(32, 6); // bits per pixel
    e.writeUInt32LE(data.length, 8);
    e.writeUInt32LE(offset, 12);
    offset += data.length;
    entries.push(e);
  }
  fs.writeFileSync(file, Buffer.concat([header, ...entries, ...pngs.map((p) => p.data)]));
}

const written = [];
function note(file) {
  written.push(path.relative(ROOT, file));
}

async function main() {
  // CHROMIUM_PATH: use another Chromium than the one Playwright installed.
  const browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
  const page = await browser.newPage({ deviceScaleFactor: 1 });

  /** Renders SVG markup to a PNG (opaque unless the SVG leaves the background clear). */
  const render = async (svg, w, h, file) => {
    await page.setViewportSize({ width: w, height: h });
    await page.setContent(`<!doctype html><html><body style="margin:0">${svg}</body></html>`);
    const transparent = !/^<svg[^>]*>(<rect width="\d+(\.\d+)?" height="\d+(\.\d+)?" fill=)/.test(svg);
    const data = await page.screenshot({ type: "png", omitBackground: transparent, clip: { x: 0, y: 0, width: w, height: h } });
    if (file) {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, data);
      note(file);
    }
    return data;
  };

  // Where the logo's ink actually is (strokes included), in its own units, from a large render.
  const box = await page.evaluate(async ({ inner, viewBox }) => {
    const N = 1024;
    const [vx, vy, vw, vh] = viewBox.split(/\s+/).map(Number);
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${N}" height="${N}" viewBox="${viewBox}" color="#000">${inner}</svg>`;
    const img = new Image();
    img.src = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(svg);
    await img.decode();
    const c = document.createElement("canvas");
    c.width = c.height = N;
    const g = c.getContext("2d");
    g.drawImage(img, 0, 0);
    const { data } = g.getImageData(0, 0, N, N);
    let x0 = N, y0 = N, x1 = -1, y1 = -1;
    for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
      if (data[(y * N + x) * 4 + 3] > 8) {
        if (x < x0) x0 = x; if (x > x1) x1 = x;
        if (y < y0) y0 = y; if (y > y1) y1 = y;
      }
    }
    // A square around the ink, so the logo keeps its proportions and sits centred.
    const sx = vw / N, sy = vh / N;
    const cx = vx + ((x0 + x1 + 1) / 2) * sx, cy = vy + ((y0 + y1 + 1) / 2) * sy;
    const side = Math.max((x1 - x0 + 1) * sx, (y1 - y0 + 1) * sy);
    return [cx - side / 2, cy - side / 2, side, side];
  }, logo);

  // ── Web ──────────────────────────────────────────────────────────────────────────────────
  // Favicon: follows the system's light / dark setting.
  const pad = box[2] * 0.04;
  const favBox = [box[0] - pad, box[1] - pad, box[2] + 2 * pad, box[3] + 2 * pad].map((n) => +n.toFixed(3));
  const favicon =
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${favBox.join(" ")}">` +
    `<style>svg{color:${LIGHT.fg}}@media (prefers-color-scheme:dark){svg{color:${DARK.fg}}}</style>` +
    logo.inner +
    `</svg>\n`;
  fs.writeFileSync(at("public/favicon.svg"), favicon);
  note(at("public/favicon.svg"));

  // favicon.ico, for browsers that ask for it whatever the page says.
  const icoPngs = [];
  for (const size of [16, 32, 48]) {
    icoPngs.push({ size, data: await render(iconSvg(size, { fg: LIGHT.fg, share: 0.96 }, box), size, size) });
  }
  writeIco(at("public/favicon.ico"), icoPngs);
  note(at("public/favicon.ico"));

  // iOS "Add to Home Screen": opaque (iOS turns transparency black), iOS rounds the corners.
  await render(iconSvg(180, { ...LIGHT, share: 0.7 }, box), 180, 180, at("public/apple-touch-icon.png"));

  // PWA: full icons, and maskable ones with the logo inside the safe circle (Android crops them).
  for (const size of [192, 512]) {
    await render(iconSvg(size, { ...LIGHT, share: 0.7 }, box), size, size, at(`public/icon-${size}.png`));
    await render(iconSvg(size, { ...LIGHT, share: 0.56 }, box), size, size, at(`public/icon-maskable-${size}.png`));
  }

  // ── iOS app (Xcode 16+: light, dark and tinted) ───────────────────────────────────────────
  const appIcons = at("ios/App/App/Assets.xcassets/AppIcon.appiconset");
  if (fs.existsSync(appIcons)) {
    await render(iconSvg(1024, { ...LIGHT, share: 0.66 }, box), 1024, 1024, path.join(appIcons, "AppIcon-512@2x.png"));
    // Dark: no background (the system draws its own dark one). Tinted: a grey image on black,
    // which the system colours.
    await render(iconSvg(1024, { fg: DARK.fg, share: 0.66 }, box), 1024, 1024, path.join(appIcons, "AppIcon-dark.png"));
    await render(iconSvg(1024, { fg: "#ffffff", bg: "#000000", share: 0.66 }, box), 1024, 1024, path.join(appIcons, "AppIcon-tinted.png"));
    const icon = (filename, appearance) => ({
      ...(appearance ? { appearances: [{ appearance: "luminosity", value: appearance }] } : {}),
      filename,
      idiom: "universal",
      platform: "ios",
      size: "1024x1024",
    });
    fs.writeFileSync(path.join(appIcons, "Contents.json"), JSON.stringify({
      images: [icon("AppIcon-512@2x.png"), icon("AppIcon-dark.png", "dark"), icon("AppIcon-tinted.png", "tinted")],
      info: { author: "xcode", version: 1 },
    }, null, 2) + "\n");
    note(path.join(appIcons, "Contents.json"));
  }

  // iOS splash: the existing image set, at the sizes it has, light and dark.
  const iosSplash = at("ios/App/App/Assets.xcassets/Splash.imageset");
  if (fs.existsSync(iosSplash)) {
    for (const f of fs.readdirSync(iosSplash).filter((f) => f.startsWith("Default@") && f.endsWith(".png"))) {
      const { w, h } = pngSize(path.join(iosSplash, f));
      await render(splashSvg(w, h, f.includes("-dark") ? DARK : LIGHT, box), w, h, path.join(iosSplash, f));
    }
  }

  // ── Android app ──────────────────────────────────────────────────────────────────────────
  const res = at("android/app/src/main/res");
  if (fs.existsSync(res)) {
    // Launcher icons: the adaptive icon (Android 8+) is a white background, the logo inside the
    // 66dp safe circle of a 108dp layer, and a one-colour layer that Android 13+ recolours to
    // match the wallpaper. The flat ones are for older launchers.
    const densities = { ldpi: 0.75, mdpi: 1, hdpi: 1.5, xhdpi: 2, xxhdpi: 3, xxxhdpi: 4 };
    for (const [d, k] of Object.entries(densities)) {
      const dir = path.join(res, `mipmap-${d}`);
      const layer = Math.round(108 * k);
      const legacy = Math.round(48 * k);
      await render(iconSvg(layer, { fg: LIGHT.fg, share: 0.42 }, box), layer, layer, path.join(dir, "ic_launcher_foreground.png"));
      await render(iconSvg(layer, { fg: "#ffffff", share: 0.42 }, box), layer, layer, path.join(dir, "ic_launcher_monochrome.png"));
      await render(iconSvg(layer, { fg: LIGHT.bg, bg: LIGHT.bg, share: 0 }, box), layer, layer, path.join(dir, "ic_launcher_background.png"));
      await render(iconSvg(legacy, { ...LIGHT, share: 0.62, shape: "rounded" }, box), legacy, legacy, path.join(dir, "ic_launcher.png"));
      await render(iconSvg(legacy, { ...LIGHT, share: 0.56, shape: "circle" }, box), legacy, legacy, path.join(dir, "ic_launcher_round.png"));
    }
    const adaptive = `<?xml version="1.0" encoding="utf-8"?>
<adaptive-icon xmlns:android="http://schemas.android.com/apk/res/android">
    <background android:drawable="@color/ic_launcher_background" />
    <foreground android:drawable="@mipmap/ic_launcher_foreground" />
    <monochrome android:drawable="@mipmap/ic_launcher_monochrome" />
</adaptive-icon>
`;
    for (const f of ["ic_launcher.xml", "ic_launcher_round.xml"]) {
      fs.writeFileSync(path.join(res, "mipmap-anydpi-v26", f), adaptive);
      note(path.join(res, "mipmap-anydpi-v26", f));
    }
    const colors = `<?xml version="1.0" encoding="utf-8"?>
<resources>
    <color name="ic_launcher_background">${LIGHT.bg.toUpperCase()}</color>
</resources>
`;
    fs.writeFileSync(path.join(res, "values", "ic_launcher_background.xml"), colors);
    note(path.join(res, "values", "ic_launcher_background.xml"));

    // Splash screens: every existing one, at its size; "night" folders are the dark ones.
    for (const dir of fs.readdirSync(res).filter((d) => d.startsWith("drawable"))) {
      const file = path.join(res, dir, "splash.png");
      if (!fs.existsSync(file)) continue;
      const { w, h } = pngSize(file);
      await render(splashSvg(w, h, dir.includes("night") ? DARK : LIGHT, box), w, h, file);
    }
  }

  // The logo by itself, for anything else that needs it (store listings, docs).
  fs.writeFileSync(at("assets/icon.svg"),
    `<svg xmlns="http://www.w3.org/2000/svg" width="1024" height="1024" viewBox="${box.join(" ")}" color="${LIGHT.fg}">${logo.inner}</svg>\n`);
  note(at("assets/icon.svg"));

  await browser.close();
  console.log(`Wrote ${written.length} files:\n  ${written.join("\n  ")}`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
