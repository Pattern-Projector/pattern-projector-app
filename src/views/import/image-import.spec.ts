import { test, expect } from "@playwright/test";
import { createHash } from "crypto";
import { readFileSync, statSync } from "fs";

const PHOTO = "tests/fixtures/mat-photo.jpg";

/** The key the app keeps a photo's import settings under: its name, size and the hash of its start. */
function photoFingerprint(): string {
  const head = readFileSync(PHOTO).subarray(0, 64 * 1024);
  return `mat-photo.jpg:${statSync(PHOTO).size}:${createHash("sha256").update(head).digest("hex")}`;
}

/** Importing a photo: calibrate it on a rectangle of known size, then save it at that size. */
test.describe("Image import", () => {
  test("straightens a photo of a 24 × 18 in mat and saves it at that size", async ({ page }) => {
    await page.goto("/");
    await page.waitForSelector(".add-pattern-card");
    // The mat's corners in the photo, as fractions of it, kept as if it had been calibrated before.
    const settings = {
      calibration: {
        points: [{ x: 0.1625, y: 0.15 }, { x: 0.8625, y: 0.2 }, { x: 0.9375, y: 0.9 }, { x: 0.0938, y: 0.8167 }],
        width: 24, height: 18, unit: "in",
      },
      enhance: { cropToGrid: true },
    };
    await page.evaluate(async ({ fingerprint, settings }) => {
      const db = await new Promise<IDBDatabase>((resolve, reject) => {
        const req = indexedDB.open("pattern-projector");
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      });
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction("importSettings", "readwrite");
        tx.objectStore("importSettings").put({ fingerprint, savedAt: Date.now(), settings });
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
      db.close();
    }, { fingerprint: photoFingerprint(), settings });
    // A slow device: the kept corners are read while the photo is still loading, and must win
    // over the default grid that's put down once it has.
    const cdp = await page.context().newCDPSession(page);
    await cdp.send("Emulation.setCPUThrottlingRate", { rate: 6 });
    await page.locator("#header-file-input").setInputFiles("tests/fixtures/mat-photo.jpg");

    // Its own single-rail import, with calibration active.
    await expect(page.locator(".view-image-import")).toBeVisible();
    await expect(page.locator(".calibrate-grid-svg circle")).toHaveCount(4);
    // The kept calibration is read after the photo opens; wait for it, not the default grid.
    await expect(page.locator(".calibrate-stepper.width-stepper input")).toHaveValue("24", { timeout: 15000 });
    await cdp.send("Emulation.setCPUThrottlingRate", { rate: 1 });

    // Switching the unit keeps the numbers typed.
    for (const unit of ["cm", "in"]) {
      await page.locator(".calibrate-unit .dropdown-trigger").click();
      await page.locator(".unit-menu .dropdown-item", { hasText: unit }).click();
      await expect(page.locator(".width-stepper .calibrate-size-label")).toHaveText(`24${unit}`);
      await expect(page.locator(".width-stepper input")).toHaveValue("24");
      await expect(page.locator(".height-stepper input")).toHaveValue("18");
    }

    await page.locator(".import-rail-done").click();
    await expect(page.locator(".toast")).toHaveText(/Saved/);
    // Done opens the traced photo in Edit.
    await page.waitForSelector(".view-edit", { timeout: 15000 });
    // The saved SVG's size, read from the app's IndexedDB (tests run against the build, so they
    // can't import the app's storage module).
    const size = await page.evaluate(async () => {
      const db = await new Promise<IDBDatabase>((resolve, reject) => {
        const req = indexedDB.open("pattern-projector");
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      });
      const projects = await new Promise<any[]>((resolve, reject) => {
        const req = db.transaction("projects").objectStore("projects").getAll();
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      });
      const saved = projects.find((f) => f.name.endsWith(".svg"));
      const buf = saved
        ? await new Promise<ArrayBuffer>((resolve, reject) => {
            const req = db.transaction("content").objectStore("content").get(saved.id);
            req.onsuccess = () => resolve(req.result);
            req.onerror = () => reject(req.error);
          })
        : null;
      db.close();
      const svg = buf ? new TextDecoder().decode(buf) : "";
      const m = svg.match(/<svg[^>]*width="([^"]+)" height="([^"]+)"/);
      return m ? [m[1], m[2]] : null;
    });
    expect(size).toEqual(["24in", "18in"]);
  });

  test("saves a photo straight away at its own size, 96 pixels to the inch", async ({ page }) => {
    await page.goto("/");
    await page.locator("#header-file-input").setInputFiles("tests/fixtures/mat-photo.jpg");
    await expect(page.locator(".calibrate-grid-svg circle")).toHaveCount(4);
    // The grid is the whole photo (800 × 600 pixels), so there's nothing to skip.
    await expect(page.locator(".view-image-import .image-import-skip")).toHaveCount(0);
    await expect(page.locator(".calibrate-stepper.width-stepper input")).toHaveValue("7");
    await expect(page.locator(".calibrate-stepper.height-stepper input")).toHaveValue("5");

    await page.locator(".import-rail-done").click();
    await expect(page.locator(".toast")).toHaveText(/Saved/);
    // Done opens the traced photo in Edit.
    await page.waitForSelector(".view-edit", { timeout: 15000 });
    const size = await page.evaluate(async () => {
      const db = await new Promise<IDBDatabase>((resolve, reject) => {
        const req = indexedDB.open("pattern-projector");
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      });
      const projects = await new Promise<any[]>((resolve, reject) => {
        const req = db.transaction("projects").objectStore("projects").getAll();
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      });
      const saved = projects.find((f) => f.name.endsWith(".svg"));
      const buf = saved
        ? await new Promise<ArrayBuffer>((resolve, reject) => {
            const req = db.transaction("content").objectStore("content").get(saved.id);
            req.onsuccess = () => resolve(req.result);
            req.onerror = () => reject(req.error);
          })
        : null;
      db.close();
      const svg = buf ? new TextDecoder().decode(buf) : "";
      const m = svg.match(/<svg[^>]*width="([^"]+)in" height="([^"]+)in"/);
      return m ? [Number(m[1]), Number(m[2])] : null;
    });
    expect(size?.[0]).toBeCloseTo(8.333, 2);
    expect(size?.[1]).toBeCloseTo(6.25, 2);
  });
});
