import { test, expect, type Page } from "@playwright/test";
import { readFileSync } from "fs";
import { openPattern } from "../../e2e/helpers";

const SVG_FIXTURE = "tests/fixtures/layered-pattern.svg";

/**
 * Stands in for the browser's file picker: it takes a while to hand the file over, as on a slow
 * device, or it's cancelled.
 */
async function slowPicker(page: Page, options: { file?: string; delay: number; cancel?: boolean }) {
  const b64 = options.file ? readFileSync(options.file).toString("base64") : "";
  const name = options.file?.split("/").pop() ?? "";
  await page.addInitScript(({ b64, name, delay, cancel }) => {
    (window as any).showOpenFilePicker = () => new Promise((resolve, reject) => setTimeout(() => {
      if (cancel) return reject(new DOMException("Cancelled", "AbortError"));
      const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
      const file = new File([bytes], name, { type: name.endsWith(".pdf") ? "application/pdf" : "" });
      resolve([{ kind: "file", name, getFile: async () => file }]);
    }, delay));
  }, { b64, name, delay: options.delay, cancel: !!options.cancel });
}

test.describe("Load View Integration", () => {
  test("should toggle the drag overlay when a file is dragged over", async ({
    page,
  }) => {
    await page.goto("/");
    await page.waitForSelector(".add-pattern-card");

    const overlay = page.locator(".drop-overlay");
    await expect(overlay).toHaveCSS("opacity", "0");

    // Simulate drag enter
    await page.dispatchEvent(".view-load", "dragenter");
    await expect(overlay).toHaveCSS("opacity", "1");

    // Simulate drag leave
    await page.dispatchEvent(".drop-overlay", "dragleave");
    await expect(overlay).toHaveCSS("opacity", "0");
  });

  test("should show empty state with add pattern card when storage is clear", async ({ page }) => {
    await page.addInitScript(() => {
      window.localStorage.clear();
      try {
        window.indexedDB.deleteDatabase("pattern-projector-db");
      } catch (e) {}
    });

    await page.goto("/");
    const addCard = page.locator(".add-pattern-card");
    await expect(addCard).toBeVisible();
    await expect(addCard).toContainText(/(Edit|Project) a pattern/);
    await expect(page.locator(".recent-card:not(.add-pattern-card)")).toHaveCount(0);
  });

  test("should show warning when IndexedDB is disabled", async ({ page }) => {
    // Simulate IndexedDB being disabled (e.g. Firefox private browsing)
    await page.addInitScript(() => {
      Object.defineProperty(window, "indexedDB", {
        get: () => ({
          open: () => {
            throw new DOMException("A mutation operation was attempted on a database that did not allow mutations.", "InvalidStateError");
          }
        })
      });
    });

    await page.goto("/");
    
    // Wait for warning to be visible
    const warning = page.getByText("your calibration and settings can't be saved");
    await expect(warning).toBeVisible();
  });

  test("should render add pattern card properly on mobile screens", async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 667 });
    await page.goto("/");
    
    const addCard = page.locator(".add-pattern-card");
    await expect(addCard).toBeVisible();
    const box = await addCard.boundingBox();
    expect(box).not.toBeNull();
    if (box) {
      expect(box.width).toBeLessThanOrEqual(375);
    }
  });

  test("fits empty load view cleanly on mobile landscape without clipping or overlapping header", async ({ page }) => {
    for (const scenario of [
      { width: 844, height: 310, showLabels: true, showInstall: false },
      { width: 667, height: 375, showLabels: false, showInstall: true },
    ]) {
      await page.setViewportSize({ width: scenario.width, height: scenario.height });
      await page.goto("/");
      await page.waitForSelector(".add-pattern-card.is-hero");

      if (scenario.showLabels) {
        await page.evaluate(() => {
          document.documentElement.dataset.showLabels = "true";
        });
      } else {
        await page.evaluate(() => {
          delete document.documentElement.dataset.showLabels;
        });
      }

      if (scenario.showInstall) {
        await page.evaluate(() => {
          const event = new Event("beforeinstallprompt") as any;
          event.prompt = () => Promise.resolve();
          event.userChoice = Promise.resolve({ outcome: "accepted" });
          window.dispatchEvent(event);
        });
        await expect(page.locator("#btn-install")).toBeVisible();
      }

      const addCard = page.locator(".add-pattern-card.is-hero");
      const menuBtn = page.locator(".library-header .ui-btn--menu");
      const tabbar = addCard.locator(".card-tabbar");
      const badge = addCard.locator(".open-card-icon-badge");
      const plus = addCard.locator(".add-pattern-plus");
      const filetypes = addCard.locator(".open-card-filetypes");

      await expect(addCard).toBeVisible();
      const cardBox = (await addCard.boundingBox())!;
      const menuBox = (await menuBtn.boundingBox())!;
      const tabbarBox = (await tabbar.boundingBox())!;
      const badgeBox = (await badge.boundingBox())!;
      const plusBox = (await plus.boundingBox())!;
      const filetypesBox = (await filetypes.boundingBox())!;

      // Fits vertically in the viewport and rises into the header row.
      expect(cardBox.y).toBeGreaterThanOrEqual(0);
      expect(cardBox.y + cardBox.height).toBeLessThanOrEqual(scenario.height);
      expect(cardBox.y).toBeLessThan(menuBox.y + menuBox.height);

      // Clears header controls horizontally.
      expect(menuBox.x + menuBox.width).toBeLessThanOrEqual(cardBox.x);
      if (scenario.showInstall) {
        const installBox = (await page.locator("#btn-install").boundingBox())!;
        expect(cardBox.x + cardBox.width).toBeLessThanOrEqual(installBox.x);
      }

      // Interior content is not clipped by the tabbar or card bottom.
      expect(plusBox.y).toBeGreaterThanOrEqual(tabbarBox.y + tabbarBox.height - 1);
      expect(badgeBox.y).toBeGreaterThanOrEqual(tabbarBox.y + tabbarBox.height);
      expect(filetypesBox.y + filetypesBox.height).toBeLessThanOrEqual(cardBox.y + cardBox.height);

      // Card tabs and menu button remain clickable despite overlapping header row.
      await addCard.locator(".card-mode-tab.is-edit").click();
      await expect(addCard).toHaveClass(/is-mode-edit/);
      await addCard.locator(".card-mode-tab.is-project").click();
      await expect(addCard).toHaveClass(/is-mode-project/);

      await menuBtn.click();
      await expect(page.locator(".sidebar-overlay")).toBeVisible();
      await page.locator(".sidebar-overlay").click({ position: { x: scenario.width - 20, y: 20 } });
      await expect(page.locator(".sidebar-overlay")).toHaveCount(0);
    }
  });

  test("the x takes a pattern off the Patterns list, without asking", async ({ page }) => {
    await page.goto("/");
    await page.waitForSelector(".add-pattern-card");
    await openPattern(page, SVG_FIXTURE);

    await page.goto("/");
    await expect(page.locator(".recent-title")).toHaveText("Patterns");
    const card = page.locator(".recent-card:not(.add-pattern-card)");
    await expect(card).toHaveCount(1);
    await expect(card.locator(".btn-more-card")).toHaveCount(0);

    await card.locator(".btn-remove-card").click();
    await expect(page.locator(".modal-overlay")).toHaveCount(0);
    await expect(card).toHaveCount(0);
  });

  test("the x asks first when a guideline was drawn on the pattern", async ({ page }) => {
    await page.goto("/");
    await page.waitForSelector(".add-pattern-card");
    await openPattern(page, SVG_FIXTURE);
    await page.locator(".btn-save-project-calibrate").click();
    await expect(page.locator(".view-project .full-page-loader")).toBeHidden();
    await page.locator('button:has(.icon[data-icon="guideline"])').click();
    const box = (await page.locator(".project-workspace").boundingBox())!;
    await page.mouse.move(box.x + box.width / 2 - 100, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width / 2 + 100, box.y + box.height / 2);
    await page.mouse.up();
    await expect(page.locator(".guidelines-overlay line.line-main").first()).toBeAttached();

    await page.locator(".app-rail .ui-btn--menu").click();
    await page.locator(".sidebar-overlay .btn-nav-patterns").click();
    await page.waitForSelector(".view-load");
    const card = page.locator(".recent-card:not(.add-pattern-card)");
    await card.locator(".btn-remove-card").click();
    await expect(page.locator(".modal-overlay")).toContainText("Save changes?");
  });

  test("says it's opening a pattern from the moment it's picked until import takes over", async ({ page }) => {
    await slowPicker(page, { file: "tests/fixtures/multipage-grid-pattern.pdf", delay: 800 });
    await page.goto("/");
    await page.waitForSelector(".add-pattern-card");
    // Notes what's on screen as it changes: it's over quickly on a fast machine.
    await page.evaluate(() => {
      const seen: string[] = [];
      (window as any).__seen = seen;
      const note = (what: string) => { if (seen[seen.length - 1] !== what) seen.push(what); };
      new MutationObserver(() => {
        const loader = document.querySelector(".view-load .load-opening");
        if (loader) note(`library: ${loader.textContent}`);
        const importing = document.querySelector(".view-import .full-page-loader .loading-text");
        if (importing) note(`import: ${importing.textContent}`);
      }).observe(document.body, { childList: true, subtree: true, characterData: true });
    });
    await page.locator(".open-card-body").click();
    await page.waitForSelector(".view-import");

    const seen: string[] = await page.evaluate(() => (window as any).__seen);
    expect(seen[0]).toBe("library: Opening multipage grid pattern…");
    // Import starts with the same words, so the hand-over doesn't show.
    expect(seen[1]).toBe("import: Opening multipage grid pattern…");
  });

  test("a cancelled picker leaves the library as it was", async ({ page }) => {
    await slowPicker(page, { delay: 300, cancel: true });
    await page.goto("/");
    await page.locator(".open-card-body").click();
    await page.waitForTimeout(600);
    await expect(page.locator(".load-opening")).toHaveCount(0);
    await expect(page.locator(".view-load")).toBeVisible();
  });

  test("a pattern's preview is drawn when the library's back", async ({ page }) => {
    await page.goto("/");
    await page.waitForSelector(".add-pattern-card");
    await openPattern(page, SVG_FIXTURE);
    await page.locator(".app-rail .ui-btn--menu").click();
    await page.locator(".sidebar-overlay .btn-nav-patterns").click();
    const card = page.locator(".recent-card:not(.add-pattern-card)");
    await expect(card.locator(".thumbnail-preview img")).toBeVisible();
  });

  test("has no rail: the menu is in the library's header, and no privacy policy footer", async ({ page }) => {
    await page.goto("/");
    await page.waitForSelector(".add-pattern-card");
    await expect(page.locator(".app-rail")).toHaveCount(0);
    await expect(page.locator(".library-footer")).toHaveCount(0);
    await page.locator(".library-header .ui-btn--menu").click();
    await expect(page.locator(".sidebar-overlay")).toBeVisible();
  });

  test("a card opens where the pattern was last, and each tab opens its own mode", async ({ page }) => {
    const backToPatterns = async () => {
      await page.locator(".app-rail .ui-btn--menu").click();
      await page.locator(".sidebar-overlay .btn-nav-patterns").click();
      await page.waitForSelector(".view-load");
    };
    await page.goto("/");
    await page.waitForSelector(".add-pattern-card");
    await openPattern(page, SVG_FIXTURE, "edit");
    await backToPatterns();

    const card = page.locator(".recent-card:not(.add-pattern-card)");
    await expect(card).toHaveClass(/is-mode-edit/);
    await card.locator(".card-tabbar-title").click();
    await page.waitForSelector(".view-edit");

    await backToPatterns();
    await card.locator('.card-mode-tab[data-mode="project"]').click();
    await page.waitForSelector(".view-project");

    // The lit tab goes to its own mode too, from the top edge of its touch target.
    await backToPatterns();
    const lit = card.locator('.card-mode-tab[data-mode="project"]');
    await expect(lit).toHaveClass(/is-active/);
    const box = (await lit.boundingBox())!;
    await page.mouse.click(box.x + box.width / 2, box.y - 8);
    await page.waitForSelector(".view-project");
  });
});
