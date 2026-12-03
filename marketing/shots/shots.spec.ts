import { test, expect, type Page } from "@playwright/test";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

/**
 * Store screenshots, one walk through the app per device (see playwright.shots.config.ts):
 * open the demo pattern (a bodice block), stitch it, keep one size, calibrate, project, split it
 * into pieces in Edit, and set up a bust adjustment. Each step saves a PNG.
 *
 * The bust adjustment's marks come from scenes/bust.json. To place them again by hand:
 * `npm run shots:bust`, drag the marks in the browser that opens, then press Resume in the
 * Playwright window. The marks are saved and the run stops.
 */

const HERE = path.dirname(fileURLToPath(import.meta.url));
const DEMO = path.resolve(HERE, "../demo-pattern/demo-pattern-a4.pdf");
const BUST_SCENE = path.join(HERE, "scenes/bust.json");
const RECORD = process.env.SHOTS_RECORD === "1";
const THEME = process.env.SHOTS_THEME === "dark" ? "dark" : "light";
const messages = JSON.parse(fs.readFileSync(path.resolve(HERE, "../../messages/en.json"), "utf8"));

/**
 * The demo pattern's line styles, as the import view names them (colour, width, dash shape).
 * Sizes S and L are dashed and dash-dot; page frames, overlap lines and page labels are grey.
 */
const STYLE = {
  sizeS: "path__000000__0.75__ratio_2",
  sizeL: "path__000000__0.75__ratio_6",
  frame: "path__969696__0.5__none",
  overlap: "path__969696__0.5__ratio",
  pageLabels: "text__969696",
};

test.describe.configure({ mode: "parallel" });

test("store screenshots", async ({ page }, info) => {
  const out = path.resolve(HERE, "out", info.project.name);
  fs.mkdirSync(out, { recursive: true });
  let n = 0;
  const shot = async (name: string) => {
    await settle(page);
    await page.screenshot({ path: path.join(out, `${String(++n).padStart(2, "0")}-${name}.png`) });
  };

  const viewport = page.viewportSize()!;
  await page.addInitScript(
    ({ theme, calibration }) => {
      // Only on the first load: later reloads keep what the walk-through changed.
      if (sessionStorage.getItem("shots-ready")) return;
      sessionStorage.setItem("shots-ready", "1");
      localStorage.clear();
      localStorage.setItem("theme", theme);
      // Icons only, no text under the buttons.
      localStorage.setItem("show-button-labels", "false");
      localStorage.setItem("project-settings", JSON.stringify(calibration));
      for (const key of ["has-seen-auto-fullscreen-modal", "extend-prompt-off", "label-intro-done", "recent-note-dismissed"]) {
        localStorage.setItem(key, "true");
      }
    },
    { theme: THEME, calibration: calibrationFor(viewport) },
  );

  await page.goto("/");
  await page.waitForSelector(".add-pattern-card");

  // Import: the pages as they come, then stitched.
  await page.locator("#header-file-input").setInputFiles(DEMO);
  await page.waitForSelector(".auto-stitch-btn");
  await page.waitForTimeout(1500);
  await shot("import-pages");
  await page.locator(".auto-stitch-btn").click();
  await expect(page.locator(".stitch-reset-btn")).toBeVisible();
  await page.waitForTimeout(1500);
  await shot("auto-stitch");

  // Keep one size: pick the other two by their line style, then hide them with the page furniture.
  await page.locator(".import-rail-visibility").click();
  await page.waitForTimeout(600);
  await tapStyles(page, [STYLE.sizeS, STYLE.sizeL]);
  await shot("pick-sizes");
  await page.locator(".btn-hide").click();
  await tapStyles(page, [STYLE.frame]);
  await page.locator(".btn-hide").click();
  // The overlap lines sit on the frames, so they can only be picked once those are hidden.
  await tapStyles(page, [STYLE.overlap, STYLE.pageLabels]);
  await page.locator(".btn-hide").click();
  await shot("one-size");

  // Calibrate, then project.
  await page.locator(".import-rail-done").click();
  await page.waitForSelector(".btn-save-project-calibrate");
  await shot("calibrate");
  await page.locator(".btn-save-project-calibrate").click();
  await expect(page.locator(".btn-save-project-calibrate")).toBeHidden();
  await shot("project");

  // Edit: split into pieces.
  await page.locator('.app-rail .mode-tab[data-mode="edit"]').click();
  await page.waitForSelector(".view-edit");
  await page.waitForTimeout(1500);
  if (!(await page.locator(".view-edit.drawer-open").count())) await page.locator(".btn-edit-drawer").click();
  await page.locator(`.edit-drawer [title="${messages.Edit.findPiecesTitle}"]`).first().click();
  await expect(page.locator(".edit-find-pieces-apply")).toBeEnabled({ timeout: 30000 });
  await shot("split-preview");
  await page.locator(".edit-find-pieces-apply").click();
  await expect(page.locator(".edit-drawer .edit-piece").filter({ hasText: "Front bodice" }).first()).toBeVisible();
  await shot("pieces");

  // Bust adjustment on the front bodice.
  const front = page.locator(".edit-drawer .edit-piece").filter({ hasText: "Front bodice" }).first();
  await front.hover();
  await front.locator(".edit-piece-more").click();
  await page.screenshot({ path: "test-results/after-more-click.png" }); // TEMP: remove after debugging
  const bustItem = page.locator(".edit-piece-menu .edit-start-bust");
  await expect(bustItem).toBeVisible();
  await bustItem.click();
  await expect(page.locator('.edit-toolbar[data-alter="bust_adjustment"]')).toBeVisible();

  if (RECORD) {
    // Place the marks by hand, set the darts and amount, then press Resume.
    await page.pause();
    const scene = await page.evaluate(() => (window as any).getBustLandmarkLocations());
    expect(scene, "the bust template's marks").toBeTruthy();
    fs.mkdirSync(path.dirname(BUST_SCENE), { recursive: true });
    fs.writeFileSync(BUST_SCENE, `${JSON.stringify(scene, null, 2)}\n`);
    console.log(`Saved ${path.relative(process.cwd(), BUST_SCENE)}`);
    return;
  }

  if (fs.existsSync(BUST_SCENE)) {
    await setUpBust(page, JSON.parse(fs.readFileSync(BUST_SCENE, "utf8")));
    await shot("bust-adjustment");
  } else {
    console.log("No scenes/bust.json yet: run `npm run shots:bust` to place the bust marks. Skipping that shot.");
  }

  // Back to the library, with the pattern saved.
  await page.locator(".edit-alter-cancel, .edit-toolbar button:has-text('Cancel')").first().click().catch(() => {});
  await page.locator(".app-rail .btn-menu").click();
  await page.locator(".sidebar-overlay .btn-nav-patterns").click();
  await page.waitForSelector(".recent-card:not(.add-pattern-card)");
  await page.waitForTimeout(1500);
  await shot("library");
});

/**
 * A calibration that fits the screen with a little keystone, as a projector on a table gives.
 * The grid is a whole number of inches, about 30 pixels each on a phone and 40 on a tablet.
 */
function calibrationFor({ width, height }: { width: number; height: number }) {
  const perInch = width < 500 ? 30 : 40;
  const gridW = Math.floor((width * 0.8) / perInch);
  const gridH = Math.floor((height * 0.6) / perInch);
  const w = gridW * perInch;
  const h = gridH * perInch;
  const left = (width - w) / 2;
  const top = (height - h) / 2;
  const keystone = w * 0.04;
  return {
    calibrationMode: "custom_grid",
    width: gridW,
    height: gridH,
    unit: "in",
    points: [
      { x: left + keystone, y: top },
      { x: left + w - keystone, y: top },
      { x: left + w, y: top + h },
      { x: left, y: top + h },
    ],
  };
}

/** Waits for the page to stop moving: animations off, fonts loaded, two frames drawn. */
async function settle(page: Page) {
  await page.addStyleTag({
    content: "*, *::before, *::after { transition: none !important; animation: none !important; caret-color: transparent !important; } .toast { display: none !important; }",
  });
  await page.evaluate(() => document.fonts.ready);
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
  // Tooltips left over from the last tap.
  await page.mouse.move(0, page.viewportSize()!.height - 1);
  await page.waitForTimeout(400);
}

/** Taps a line of each style in the import view's Show tool, which picks every line of that style. */
async function tapStyles(page: Page, styles: string[]) {
  for (const style of styles) {
    const at = await pointOnStyle(page, style);
    expect(at, `a line of style ${style} on screen`).not.toBeNull();
    await page.mouse.click(at!.x, at!.y);
    await page.waitForTimeout(400);
  }
}

/**
 * A point to tap that the import view will read as the given style. It resolves a tap the way the
 * app does (the element under the finger, or the line its hit area belongs to), and prefers points
 * where a few pixels either way still give the same style.
 */
async function pointOnStyle(page: Page, match: string): Promise<{ x: number; y: number } | null> {
  return page.evaluate((match) => {
    const bars = [...document.querySelectorAll(".app-rail, .floating-bar")].map((b) => b.getBoundingClientRect());
    const usable = (x: number, y: number) => x > 24 && y > 24 && x < innerWidth - 24 && y < innerHeight - 24 &&
      !bars.some((r) => x >= r.left - 16 && x <= r.right + 16 && y >= r.top - 16 && y <= r.bottom + 16);
    const styleAt = (x: number, y: number) => {
      const el = document.elementFromPoint(x, y)?.closest("[data-style-group-id], [data-element-id], text");
      if (!el) return null;
      const own = el.getAttribute("data-style-group-id");
      if (own) return own;
      const id = el.getAttribute("data-element-id");
      return id ? document.querySelector(`[data-element-id="${id}"][data-style-group-id]`)?.getAttribute("data-style-group-id") ?? null : null;
    };
    const isMine = (x: number, y: number) => styleAt(x, y)?.includes(match) ?? false;
    const points = (el: Element): [number, number][] => {
      if (el.tagName === "text") {
        const r = el.getBoundingClientRect();
        return r.width ? [[r.left + r.width / 2, r.top + r.height / 2]] : [];
      }
      const path = el as SVGPathElement;
      const len = path.getTotalLength();
      const m = path.getScreenCTM();
      if (!len || !m) return [];
      const n = Math.min(400, Math.max(2, Math.ceil((len * Math.hypot(m.a, m.b)) / 5)));
      return Array.from({ length: n + 1 }, (_, i) => {
        const p = path.getPointAtLength((len * i) / n);
        return [m.a * p.x + m.c * p.y + m.e, m.b * p.x + m.d * p.y + m.f] as [number, number];
      });
    };
    let best: { x: number; y: number; score: number } | null = null;
    for (const el of document.querySelectorAll("[data-style-group-id]")) {
      if (!el.getAttribute("data-style-group-id")!.includes(match)) continue;
      for (const [x, y] of points(el)) {
        for (const [dx, dy] of [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1], [2, 0], [0, 2], [-2, 0], [0, -2]]) {
          const px = x + dx;
          const py = y + dy;
          if (!usable(px, py) || !isMine(px, py)) continue;
          let score = 0;
          for (const r of [2, 3, 4]) score += [[r, 0], [-r, 0], [0, r], [0, -r]].filter(([ax, ay]) => isMine(px + ax, py + ay)).length;
          if (!best || score > best.score) best = { x: px, y: py, score };
          if (score >= 12) return best;
        }
      }
    }
    return best;
  }, match);
}

interface BustScene {
  variant?: string;
  amount?: number;
  direction?: "add" | "remove";
  [mark: string]: unknown;
}

/** Sets the bust adjustment up as saved: the darts, the marks, then the amount and FBA or SBA. */
async function setUpBust(page: Page, scene: BustScene) {
  const bar = page.locator('.edit-toolbar[data-alter="bust_adjustment"]');
  if (scene.variant && scene.variant !== "dartless") {
    await bar.locator(".edit-bust-style").click();
    await page.locator(".dropdown-item, [role='option'], [role='menuitem']").filter({ hasText: messages.Bust.variants[scene.variant] }).first().click();
  }
  const placed = await page.evaluate((s) => (window as any).setBustLandmarkLocations(s), scene);
  expect(placed, "bust marks placed").toBe(true);
  if (scene.direction === "remove") await bar.getByText(messages.Edit.sbaShort, { exact: true }).click();
  if (scene.amount) {
    const amount = bar.locator(`input[aria-label="${messages.Edit.amount}"]`);
    await amount.fill(String(scene.amount));
    await amount.press("Enter");
  }
  await page.waitForTimeout(800);
}
