import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import path from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { openPattern, switchMode } from "./helpers";

/**
 * Scripts hidden in a pattern's SVG don't run. Project puts the SVG on the page as it is, so what
 * stops them is the content security policy in vercel.json. It starts report-only,
 * on the dev site: here the built app is served with the same policy enforced, whatever vercel.json
 * does with it, as `vite preview` doesn't read that file.
 */

const DIST = path.resolve("dist");
const PATTERN = path.resolve("tests/fixtures/pattern-with-scripts.svg");
const TYPES: Record<string, string> = {
  ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".png": "image/png", ".ico": "image/x-icon",
  ".woff2": "font/woff2", ".wasm": "application/wasm", ".webmanifest": "application/manifest+json",
};

interface Rule {
  has?: { type: string; value: { eq?: string } }[];
  headers: { key: string; value: string }[];
}
/** Each site's rule: the policy is tried on the dev site before the live one. */
const RULES: Rule[] = JSON.parse(readFileSync("vercel.json", "utf8")).headers;
const POLICY = RULES[0].headers[0].value;

/** The built app on a port of its own. `policy` is sent with every file, and what it blocks is added to `blocked`. */
class AppServer {
  policy: string | null = POLICY;
  blocked: string[] = [];
  private server!: Server;
  origin = "";

  async start() {
    this.server = createServer((req, res) => {
      const url = new URL(req.url!, "http://localhost");
      if (url.pathname === "/blocked") {
        let body = "";
        req.on("data", (d) => (body += d));
        req.on("end", () => {
          const r = JSON.parse(body)["csp-report"];
          this.blocked.push(`${r["effective-directive"] ?? r["violated-directive"]} ${r["blocked-uri"]} in ${r["source-file"] ?? r["document-uri"]}`);
          res.writeHead(204).end();
        });
        return;
      }
      let file = path.join(DIST, path.normalize(decodeURIComponent(url.pathname)));
      if (url.pathname.endsWith("/")) file = path.join(file, "index.html");
      if (!file.startsWith(DIST) || !existsSync(file)) return void res.writeHead(404).end();
      res.writeHead(200, {
        "Content-Type": TYPES[path.extname(file)] ?? "application/octet-stream",
        "Cache-Control": "no-cache",
        ...(this.policy ? { "Content-Security-Policy": `${this.policy}; report-uri /blocked` } : {}),
      });
      res.end(readFileSync(file));
    });
    await new Promise<void>((resolve) => this.server.listen(0, "127.0.0.1", resolve));
    this.origin = `http://127.0.0.1:${(this.server.address() as AddressInfo).port}`;
  }

  stop() {
    this.server.closeAllConnections();
    this.server.close();
  }
}

let app: AppServer;

test.beforeEach(async ({ page, context }) => {
  app = new AppServer();
  await app.start();
  await context.addInitScript(() => {
    for (const key of ["has-seen-auto-fullscreen-modal", "extend-prompt-off", "label-intro-done"]) localStorage.setItem(key, "true");
  });
  await page.setViewportSize({ width: 1280, height: 800 });
});

test.afterEach(() => app.stop());

/** The names of the pattern's scripts that have run on this page, once they've had time to. */
async function scriptsRun(page: Page): Promise<string[]> {
  await page.waitForTimeout(700);
  return page.evaluate(() => [...new Set<string>((window as any).patternScriptsRan ?? [])].sort());
}

const forgetScripts = (page: Page) => page.evaluate(() => void delete (window as any).patternScriptsRan);

/** Each place a pattern is shown, and which of its scripts ran there. */
async function scriptsRunEverywhere(page: Page): Promise<Record<string, string[]>> {
  const ran: Record<string, string[]> = {};
  const shown = () => expect(page.locator(".pattern-layer:not(.mirrored-layer) > svg")).toHaveCount(1);
  await page.goto(app.origin);
  await openPattern(page, PATTERN);
  await shown();
  ran["Project"] = await scriptsRun(page);

  // Project draws it again once the calibration's saved: that's over before Edit is opened.
  await page.locator(".btn-save-project-calibrate").click();
  await scriptsRun(page);
  await forgetScripts(page);
  await switchMode(page, "edit");
  await expect(page.locator(".view-edit .edit-drawer").first()).toBeVisible();
  ran["Edit"] = await scriptsRun(page);

  // Stored on its own, as Edit saves it without what it doesn't draw.
  await page.goto(app.origin);
  await openPattern(page, PATTERN);
  await page.goto(app.origin);
  const card = page.locator(".recent-card:not(.add-pattern-card)").first();
  await card.locator(".card-mode-tab.is-project").click();
  await shown();
  ran["Project, stored"] = await scriptsRun(page);

  await page.goto(app.origin);
  await card.locator(".card-mode-tab.is-edit").click();
  await expect(page.locator(".view-edit .edit-drawer").first()).toBeVisible();
  ran["Edit, stored"] = await scriptsRun(page);
  return ran;
}

async function openProjector(page: Page): Promise<Page> {
  await page.locator(".btn-extend").click();
  const [projector] = await Promise.all([page.context().waitForEvent("page"), page.locator(".project-on-menu .project-on-extended").click()]);
  await expect(page.locator(".projector-frame-edge")).toBeVisible();
  await page.locator(".btn-save-project-calibrate").click();
  await expect(projector.locator(".pattern-layer:not(.mirrored-layer) > svg")).toHaveCount(1);
  return projector;
}

test("with no policy, the test pattern's scripts run in Project (so the next tests show something)", async ({ page }) => {
  app.policy = null;
  const ran = await scriptsRunEverywhere(page);
  // Edit reads the pattern without running anything in it. Only Project puts it on the page.
  expect(ran["Project"]).toContain("image onerror");
  expect(ran["Project, stored"]).toContain("image onerror");
});

test("with the policy, none of them run in Project or Edit, opened from a device or stored", async ({ page }) => {
  const ran = await scriptsRunEverywhere(page);
  for (const [place, names] of Object.entries(ran)) expect(names, place).toEqual([]);
  // They were stopped by the policy, and nothing else was.
  await expect.poll(() => app.blocked.length).toBeGreaterThan(0);
  expect(app.blocked.filter((b) => !/^script-src(-attr|-elem)? inline/.test(b))).toEqual([]);
});

test("none run in the projector window, for a pattern stored before there was a policy", async ({ page }) => {
  app.policy = null;
  await page.goto(app.origin);
  await openPattern(page, PATTERN);
  expect(await scriptsRun(page)).toContain("image onerror");

  app.policy = POLICY;
  await page.goto(app.origin);
  await page.locator(".recent-card:not(.add-pattern-card) .card-mode-tab.is-project").click();
  await page.waitForSelector(".calibrate-grid-svg");
  const projector = await openProjector(page);
  expect(await scriptsRun(projector)).toEqual([]);
  expect(await scriptsRun(page)).toEqual([]);
});

test.describe("what the app does itself isn't blocked", () => {
  test.afterEach(async ({ page }) => {
    // Time for a last report to come in.
    if (!page.isClosed()) await page.waitForTimeout(500);
    expect(app.blocked).toEqual([]);
  });

  test("importing a PDF, then Edit and Project", async ({ page }) => {
    await page.goto(app.origin);
    await page.locator("#header-file-input").setInputFiles("tests/fixtures/embedded-image-pattern.pdf");
    await page.waitForSelector(".view-import .page-item");
    // The page is drawn: before that there's nothing to import yet.
    await expect(page.locator('.page-item svg text:has-text("Loading…")')).toHaveCount(0, { timeout: 15000 });
    await page.locator(".import-rail-done").click();
    await page.waitForSelector(".view-project, .view-edit", { timeout: 20000 });
    await switchMode(page, "edit");
    await switchMode(page, "project");
    await expect(page.locator(".pattern-layer:not(.mirrored-layer) > svg")).toHaveCount(1);
  });

  test("importing a photo", async ({ page }) => {
    await page.goto(app.origin);
    await page.locator("#header-file-input").setInputFiles("tests/fixtures/images/plain.jpg");
    await page.waitForSelector(".view-import");
    await page.locator(".import-rail-done").click();
    await page.waitForSelector(".view-project, .view-edit", { timeout: 20000 });
  });

  test("the projector window", async ({ page }) => {
    await page.goto(app.origin);
    await openPattern(page, "tests/fixtures/layered-pattern.svg");
    await page.waitForSelector(".calibrate-grid-svg");
    await openProjector(page);
  });

  for (const [format, item] of [["svg", 1], ["pdf", 2]] as const) {
    test(`exporting ${format}`, async ({ page }) => {
      await page.goto(app.origin);
      await openPattern(page, "tests/fixtures/layered-pattern.svg");
      await page.goto(app.origin);
      const card = page.locator(".recent-card:not(.add-pattern-card)");
      await card.locator(".btn-card-menu").click();
      await card.locator(".card-menu-item").nth(item - 1).click();
      const [download] = await Promise.all([page.waitForEvent("download"), page.locator(".modal-actions button").last().click()]);
      const start = readFileSync((await download.path())!).subarray(0, 200).toString("latin1");
      expect(start).toContain(format === "svg" ? "<svg" : "%PDF-");
    });
  }

  test("opening a pattern from a link to another site", async ({ page, context }) => {
    await context.route("https://patterns.example/**", (route) =>
      route.fulfill({ path: "tests/fixtures/layered-pattern.svg", contentType: "image/svg+xml", headers: { "Access-Control-Allow-Origin": "*" } }));
    await page.goto(`${app.origin}/?open=https://patterns.example/linked.svg`);
    await page.locator(".modal-actions button").last().click();
    await page.waitForSelector(".view-project, .view-edit");
  });

  test("the privacy page, which has the only script written in a page", async ({ page }) => {
    await page.goto(app.origin);
    await page.evaluate(() => localStorage.setItem("theme", "green"));
    for (const address of ["/privacy.html", "/privacy/"]) {
      await page.goto(app.origin + address);
      await expect(page.locator("html"), address).toHaveAttribute("data-theme", "green");
    }
  });
});

test("the policy names the privacy page's script as it is now, and allows no other script in a page", () => {
  for (const file of ["public/privacy.html", "public/privacy/index.html"]) {
    const script = readFileSync(file, "utf8").match(/<script>([\s\S]*?)<\/script>/)![1];
    expect(POLICY, file).toContain(`'sha256-${createHash("sha256").update(script).digest("base64")}'`);
  }
  expect(POLICY.match(/script-src [^;]*/)![0]).not.toMatch(/'unsafe-(inline|eval)'/);
});

test("each rule in vercel.json is for one site by name, and they all have the same policy", () => {
  const sites = RULES.map((rule) => {
    expect(rule.has).toHaveLength(1);
    expect(rule.has![0].type).toBe("host");
    expect(rule.headers).toHaveLength(1);
    expect(rule.headers[0].key).toMatch(/^Content-Security-Policy(-Report-Only)?$/);
    expect(rule.headers[0].value).toBe(POLICY);
    return rule.has![0].value.eq;
  });
  expect(new Set(sites).size).toBe(sites.length);
  for (const site of sites) expect(["dev.patternprojector.com", "app.patternprojector.com"]).toContain(site);
});
