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
    await expect(page.locator(".view-image-import .drafting-hint")).toHaveText("Size: 24 × 18 in", { timeout: 20_000 });

    await page.locator(".import-rail-import").click();
    await expect(page.locator(".toast")).toHaveText(/Saved/);
    const size = await page.evaluate(async () => {
      const { getAllRecentFiles, getFileById } = await import("@/lib/storage");
      const recents = await getAllRecentFiles();
      const saved = recents.find((f: any) => f.name.endsWith(".svg"));
      if (!saved) return null;
      const full = await getFileById(saved.id);
      const m = (full?.thumbnail || "").match(/<svg[^>]*width="([^"]+)" height="([^"]+)"/);
      return m ? [m[1], m[2]] : null;
    });
    expect(size).toEqual(["24in", "18in"]);
  });

  test("can use a photo without a size by removing the calibration grid without navigating", async ({ page }) => {
    await page.goto("/");
    await page.locator("#header-file-input").setInputFiles("tests/fixtures/mat-photo.jpg");
    await expect(page.locator(".calibrate-grid-svg")).toBeVisible();
    await page.locator(".view-image-import .image-import-skip").click();
    await expect(page.locator(".calibrate-grid-svg")).toHaveCount(0);
    expect(await page.evaluate(() => (window as any).state.view)).toBe("import");
    // Toggling back restores the calibration grid
    await page.locator(".view-image-import .image-import-skip").click();
    await expect(page.locator(".calibrate-grid-svg")).toBeVisible();
  });
});
