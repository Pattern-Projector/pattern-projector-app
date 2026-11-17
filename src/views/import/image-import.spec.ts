import { test, expect } from "@playwright/test";

/** Importing a photo: calibrate it on a rectangle of known size, then save it at that size. */
test.describe("Image import", () => {
  test("straightens a photo of a 24 × 18 in mat and saves it at that size", async ({ page }) => {
    await page.goto("/");
    // The mat's corners in the photo (tests/fixtures/mat-photo.jpg), as fractions of it.
    await page.evaluate(() => {
      localStorage.setItem("image-import:mat-photo.jpg", JSON.stringify({
        calibration: {
          points: [{ x: 0.1625, y: 0.15 }, { x: 0.8625, y: 0.2 }, { x: 0.9375, y: 0.9 }, { x: 0.0938, y: 0.8167 }],
          width: 24, height: 18, unit: "in",
        },
        enhance: { cropToGrid: true },
      }));
    });
    await page.locator("#header-file-input").setInputFiles("tests/fixtures/mat-photo.jpg");

    // Its own import, with Calibrate and Enhance on the rail.
    await expect(page.locator(".view-image-import")).toBeVisible();
    await expect(page.locator(".import-rail-tab")).toHaveCount(2);
    await expect(page.locator(".calibrate-grid-svg circle")).toHaveCount(4);

    await page.locator(".import-rail-tab").nth(1).click();

    await page.locator(".import-rail-project").click();
    await expect(page.locator(".toast")).toHaveText(/Saved/);
    await page.waitForSelector(".view-project", { timeout: 15000 });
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
    await expect(page.locator(".calibrate-stepper.width-stepper input")).toHaveValue("8.333");
    await expect(page.locator(".calibrate-stepper.height-stepper input")).toHaveValue("6.25");

    await page.locator(".import-rail-project").click();
    await expect(page.locator(".toast")).toHaveText(/Saved/);
    await page.waitForSelector(".view-project", { timeout: 15000 });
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
