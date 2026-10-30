import { test, expect } from '@playwright/test';

test.describe('Import View', () => {
  test('should successfully render obfuscated complex pattern on initial load and when styles are open', async ({ page }) => {
    await page.goto('/');
    await page.waitForSelector('.open-card');
    const fileChooserPromise = page.waitForEvent('filechooser');
    await page.click('.open-card');
    const fileChooser = await fileChooserPromise;
    await fileChooser.setFiles('tests/fixtures/obfuscated-complex-pattern.pdf');

    await page.waitForSelector('.view-import');
    // Wizard step 0: Select Import as SVG
    await page.waitForSelector('.import-choice-card:has-text("Import as SVG")');
    await page.click('.import-choice-card:has-text("Import as SVG")');
    // Now on step 1: Layout
    await page.waitForSelector('.import-step-dot.active:has-text("Layout")');

    // Wait for the page items to mount in the DOM first
    await page.waitForSelector('.page-item');

    // Wait for the Loading... placeholders to disappear, indicating render completed
    await expect(page.locator('.page-item svg text:has-text("Loading...")')).toHaveCount(0, { timeout: 15000 });
    await page.waitForTimeout(500);

    // Capture snapshot of the fully rendered state on initial Pages tab load
    await expect(page).toHaveScreenshot('import-view-complex-initial-pages.png', {
      fullPage: true
    });

    // Test: Elements Tab
    await page.click('.import-step-dot:has-text("Elements")');
    await expect(page.locator('.import-step-dot:has-text("Elements")')).toHaveClass(/active/);
    await page.waitForTimeout(500); // Allow render to settle
    
    // Capture snapshot of the fully rendered state on Styles tab
    await expect(page).toHaveScreenshot('import-view-complex-styles-open.png', {
      fullPage: true
    });
  });

  test('snapshot test for rotating pages in prep view', async ({ page }) => {
    await page.goto('/');
    await page.waitForSelector('.open-card');
    const fileChooserPromise = page.waitForEvent('filechooser');
    await page.click('.open-card');
    const fileChooser = await fileChooserPromise;
    await fileChooser.setFiles('tests/fixtures/1inch-grid-pattern.pdf');

    await page.waitForSelector('.view-import');
    // Wizard step 0: Select Import as SVG
    await page.waitForSelector('.import-choice-card:has-text("Import as SVG")');
    await page.click('.import-choice-card:has-text("Import as SVG")');
    // Now on step 1: Layout
    await page.waitForSelector('.import-step-dot.active:has-text("Layout")');
    await page.waitForSelector('.page-item');
    await expect(page.locator('.page-item svg text:has-text("Loading...")')).toHaveCount(0, { timeout: 15000 });
    await page.waitForTimeout(500);

    // Open advanced tools
    await page.click('button.toggle-advanced');
    
    // Click Rotate button
    await page.click('button:has(.material-symbols-rounded:has-text("rotate_right"))');
    await expect(page.locator('.page-item svg text:has-text("Loading...")')).toHaveCount(0, { timeout: 15000 });
    await page.waitForTimeout(500);

    // Capture snapshot of rotated pages
    await expect(page).toHaveScreenshot('import-view-1inch-grid-rotated.png', {
      fullPage: true
    });
  });

  test('snapshot test for open dropdown in prep toolbar', async ({ page }) => {
    await page.goto('/');
    await page.waitForSelector('.open-card');
    const fileChooserPromise = page.waitForEvent('filechooser');
    await page.click('.open-card');
    const fileChooser = await fileChooserPromise;
    await fileChooser.setFiles('tests/fixtures/1inch-grid-pattern.pdf');

    await page.waitForSelector('.view-import');
    // Wizard step 0: Select Import as SVG
    await page.waitForSelector('.import-choice-card:has-text("Import as SVG")');
    await page.click('.import-choice-card:has-text("Import as SVG")');
    // Now on step 1: Layout
    await page.waitForSelector('.import-step-dot.active:has-text("Layout")');
    await page.waitForSelector('.page-item');
    await expect(page.locator('.page-item svg text:has-text("Loading...")')).toHaveCount(0, { timeout: 15000 });
    await page.waitForTimeout(500);

    // Open advanced tools
    await page.click('button.toggle-advanced');
    
    // Click Order dropdown to open the menu
    await page.click('.advanced-controls .control-group:has-text("Order") .dropdown-trigger');
    await page.waitForSelector('.dropdown-menu');
    await page.waitForTimeout(500); // Give it time to animate and position

    // Capture snapshot of the open dropdown to ensure no clipping
    await expect(page).toHaveScreenshot('import-view-dropdown-open.png', {
      fullPage: true
    });
  });

  test('should render complex pdf in prep when opened after another pattern', async ({ page }) => {
    await page.goto('/');
    
    // Load first pattern
    await page.waitForSelector('.open-card');
    const fileChooserPromise = page.waitForEvent('filechooser');
    await page.click('.open-card');
    const fileChooser = await fileChooserPromise;
    await fileChooser.setFiles('tests/fixtures/1inch-grid-pattern.pdf');

    // Open first pattern in Import view
    await page.waitForSelector('.view-import');
    // Wizard step 0: Select Import as SVG
    await page.waitForSelector('.import-choice-card:has-text("Import as SVG")');
    await page.click('.import-choice-card:has-text("Import as SVG")');
    // Now on step 1: Layout
    await page.waitForSelector('.import-step-dot.active:has-text("Layout")');
    
    // Wait for it to fully load
    await page.waitForSelector('.page-item');
    await expect(page.locator('.page-item svg text:has-text("Loading...")')).toHaveCount(0, { timeout: 15000 });
    await page.waitForTimeout(500);

    // Now open a complex PDF while already in the Import view (using header input)
    await page.locator('#header-file-input').setInputFiles('tests/fixtures/obfuscated-complex-pattern.pdf');
    
    // Wizard resets to step 0 for the new file
    await page.waitForSelector('.import-choice-card:has-text("Import as SVG")');
    await page.click('.import-choice-card:has-text("Import as SVG")');
    
    // Wait for the new complex pattern to load
    await page.waitForSelector('.page-item');
    // Ensure "Loading..." placeholders disappear meaning render completed
    await expect(page.locator('.page-item svg text:has-text("Loading...")')).toHaveCount(0, { timeout: 15000 });
    await page.waitForTimeout(500);
    
    // Verify it actually loaded the obfuscated complex pattern by checking filename
    const currentFileName = await page.evaluate(() => (window as any).state?.currentFileName);
    expect(currentFileName).toBe('obfuscated-complex-pattern.pdf');
    
    // Check if the prep view is still active and rendered
    await expect(page.locator('.view-import')).toBeVisible();
    await expect(page).toHaveScreenshot('import-view-complex-after-another-pattern.png', {
      fullPage: true
    });
  });


  test('should render complex pdf in prep when navigating from home after another pattern', async ({ page }) => {
    await page.goto('/');
    
    // Load first pattern
    await page.waitForSelector('.open-card');
    const fileChooserPromise = page.waitForEvent('filechooser');
    await page.click('.open-card');
    const fileChooser = await fileChooserPromise;
    await fileChooser.setFiles('tests/fixtures/1inch-grid-pattern.pdf');

    // Open first pattern in Import view
    await page.waitForSelector('.view-import');
    // Wizard step 0: Select Import as SVG
    await page.waitForSelector('.import-choice-card:has-text("Import as SVG")');
    await page.click('.import-choice-card:has-text("Import as SVG")');
    // Now on step 1: Layout
    await page.waitForSelector('.import-step-dot.active:has-text("Layout")');
    await page.waitForSelector('.page-item');
    await expect(page.locator('.page-item svg text:has-text("Loading...")')).toHaveCount(0, { timeout: 15000 });

    // Go back to Home
    await page.locator('.view-selector-dropdown .dropdown-trigger').click();
    await page.locator('.dropdown-item', { hasText: 'Home' }).click({ force: true });

    
    // Load complex pattern into recents
    const fileChooserPromise2 = page.waitForEvent('filechooser');
    await page.click('.open-card');
    const fileChooser2 = await fileChooserPromise2;
    await fileChooser2.setFiles('tests/fixtures/obfuscated-complex-pattern.pdf');

    // Click Import on complex pattern
    await page.waitForSelector('.view-import');
    await page.waitForSelector('.import-choice-card:has-text("Import as SVG")');
    await page.click('.import-choice-card:has-text("Import as SVG")');
    await page.waitForSelector('.import-step-dot.active:has-text("Layout")');
    
    // Wait for it to fully load
    await page.waitForSelector('.view-import');
    await page.waitForSelector('.page-item');
    await expect(page.locator('.page-item svg text:has-text("Loading...")')).toHaveCount(0, { timeout: 15000 });
  });

  test('snapshot SVG export scale bug with 1-inch grid and load after export', async ({ page }) => {
    await page.goto('/');
    await page.waitForSelector('.open-card');
    const fileChooserPromise = page.waitForEvent('filechooser');
    await page.click('.open-card');
    const fileChooser = await fileChooserPromise;
    await fileChooser.setFiles('tests/fixtures/1inch-grid-pattern.pdf');

    await page.waitForSelector('.view-import');
    // Wizard step 0: Select Import as SVG
    await page.waitForSelector('.import-choice-card:has-text("Import as SVG")');
    await page.click('.import-choice-card:has-text("Import as SVG")');
    // Now on step 1: Layout
    await page.waitForSelector('.import-step-dot.active:has-text("Layout")');

    await page.waitForSelector('.page-item');
    await expect(page.locator('.page-item svg text:has-text("Loading...")')).toHaveCount(0, { timeout: 15000 });
    await page.waitForTimeout(500);

    // Click Import button on the toolbar (which exports and automatically loads the SVG)
    await page.click('.btn-primary:has-text("Import")');

    // Wait for the exported pattern to load in EDIT view (import always hands over to edit now)
    await page.waitForSelector('.view-edit');
    await page.waitForSelector('.edit-base-svg-layer svg');
    await page.waitForTimeout(500);

    // Verify state.currentFileName is updated to the exported SVG filename ending in .svg
    const currentFileName = await page.evaluate(() => (window as any).state?.currentFileName);
    expect(currentFileName).toBe('1inch-grid-pattern.svg');

    // Verify active card on Home view
    await page.locator('.view-selector-dropdown .dropdown-trigger').click();
    await page.locator('.dropdown-item', { hasText: 'Home' }).click();
    await page.waitForSelector('.recent-card.active-card');
    await expect(page.locator('.recent-card.active-card .name')).toHaveText('1inch-grid-pattern.svg');

    // Return to Import view by uploading the file again
    const fileChooserPromise2 = page.waitForEvent('filechooser');
    await page.click('.open-card');
    const fileChooser2 = await fileChooserPromise2;
    await fileChooser2.setFiles('tests/fixtures/1inch-grid-pattern.pdf');
    
    await page.waitForSelector('.view-import');
    await page.waitForSelector('.import-choice-card:has-text("Import as SVG")');
    await page.click('.import-choice-card:has-text("Import as SVG")');
    await page.waitForSelector('.import-step-dot.active:has-text("Layout")');
    await page.waitForSelector('.view-import');
    await page.waitForSelector('.page-item');
    await expect(page.locator('.page-item svg text:has-text("Loading...")')).toHaveCount(0, { timeout: 15000 });
    await page.waitForTimeout(500);

    // Take snapshot of broken scale export in prep view
    await expect(page).toHaveScreenshot('import-view-exported-svg-1inch-grid-broken.png', {
      fullPage: true
    });
  });

  test('snapshot of prep view in mobile layout size', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/');
    await page.waitForSelector('.open-card');
    const fileChooserPromise = page.waitForEvent('filechooser');
    await page.click('.open-card');
    const fileChooser = await fileChooserPromise;
    await fileChooser.setFiles('tests/fixtures/obfuscated-complex-pattern.pdf');

    await page.waitForSelector('.view-import');
    // Wizard step 0: Select Import as SVG
    await page.waitForSelector('.import-choice-card:has-text("Import as SVG")');
    await page.click('.import-choice-card:has-text("Import as SVG")');
    // Now on step 1: Layout
    await page.waitForSelector('.import-step-dot.active:has-text("Layout")');

    await page.waitForSelector('.page-item');
    await expect(page.locator('.page-item svg text:has-text("Loading...")')).toHaveCount(0, { timeout: 15000 });
    await page.waitForTimeout(500);

    await expect(page).toHaveScreenshot('import-view-complex-mobile.png', {
      fullPage: true
    });
  });

  test('snapshot test for fill row with blank pages in prep view', async ({ page }) => {
    await page.goto('/');
    await page.waitForSelector('.open-card');
    const fileChooserPromise = page.waitForEvent('filechooser');
    await page.click('.open-card');
    const fileChooser = await fileChooserPromise;
    await fileChooser.setFiles('tests/fixtures/multipage-grid-pattern.pdf');

    await page.waitForSelector('.view-import');
    // Wizard step 0: Select Import as SVG
    await page.waitForSelector('.import-choice-card:has-text("Import as SVG")');
    await page.click('.import-choice-card:has-text("Import as SVG")');
    // Now on step 1: Layout
    await page.waitForSelector('.import-step-dot.active:has-text("Layout")');
    await page.waitForSelector('.page-item');
    await expect(page.locator('.page-item svg text:has-text("Loading...")')).toHaveCount(0, { timeout: 15000 });
    await page.waitForTimeout(500);

    // Update column count to 2
    const columnStepper = page.locator('div.control-group').filter({ hasText: 'Columns' }).locator('input.stepper-input');
    await columnStepper.fill('2');
    await columnStepper.press('Enter');
    await page.waitForTimeout(500);

    // Update the page range to "1,>,2-3"
    const input = page.locator('.technical-input[placeholder="e.g. 1-5,>,6"]');
    await input.fill('1,>,2-3');
    
    // Wait for the new blank pages to render
    await expect(page.locator('.page-item svg text:has-text("Loading...")')).toHaveCount(0, { timeout: 15000 });
    await page.waitForTimeout(500);

    // Capture snapshot
    await expect(page).toHaveScreenshot('import-view-multipage-grid-fill-row.png', {
      fullPage: true
    });
  });

  test('snapshot test for overlap adjustment in prep view', async ({ page }) => {
    await page.goto('/');
    await page.waitForSelector('.open-card');
    const fileChooserPromise = page.waitForEvent('filechooser');
    await page.click('.open-card');
    const fileChooser = await fileChooserPromise;
    await fileChooser.setFiles('tests/fixtures/multipage-grid-pattern.pdf');

    await page.waitForSelector('.view-import');
    // Wizard step 0: Select Import as SVG
    await page.waitForSelector('.import-choice-card:has-text("Import as SVG")');
    await page.click('.import-choice-card:has-text("Import as SVG")');
    // Now on step 1: Layout
    await page.waitForSelector('.import-step-dot.active:has-text("Layout")');
    await page.waitForSelector('.page-item');
    await expect(page.locator('.page-item svg text:has-text("Loading...")')).toHaveCount(0, { timeout: 15000 });
    await page.waitForTimeout(500);

    // Update column count to 2 to show adjacent pages
    const columnStepper = page.locator('div.control-group').filter({ hasText: 'Columns' }).locator('input.stepper-input');
    await columnStepper.fill('2');
    await columnStepper.press('Enter');
    await page.waitForTimeout(500);

    // Set overlap to 36 (points by default)
    const overlapStepper = page.locator('.overlap-group input.stepper-input');
    await overlapStepper.fill('36');
    await overlapStepper.press('Enter');
    
    // Wait for overlap updates to render
    await expect(page.locator('.page-item svg text:has-text("Loading...")')).toHaveCount(0, { timeout: 15000 });
    await page.waitForTimeout(500);

    // Capture snapshot of the overlap
    await expect(page).toHaveScreenshot('import-view-multipage-grid-overlap.png', {
      fullPage: true
    });
  });

  test('snapshot test for embedded image visibility in prep view', async ({ page }) => {
    await page.goto('/');
    await page.waitForSelector('.open-card');
    const fileChooserPromise = page.waitForEvent('filechooser');
    await page.click('.open-card');
    const fileChooser = await fileChooserPromise;
    await fileChooser.setFiles('tests/fixtures/embedded-image-pattern.pdf');

    await page.waitForSelector('.view-import');
    // Wizard step 0: Select Import as SVG
    await page.waitForSelector('.import-choice-card:has-text("Import as SVG")');
    await page.click('.import-choice-card:has-text("Import as SVG")');
    // Now on step 1: Layout
    await page.waitForSelector('.import-step-dot.active:has-text("Layout")');
    await page.waitForSelector('.page-item');
    await expect(page.locator('.page-item svg text:has-text("Loading...")')).toHaveCount(0, { timeout: 15000 });
    await page.waitForTimeout(500);

    // Verify Elements tab is active
    await page.click('.import-step-dot:has-text("Elements")');
    await expect(page.locator('.import-step-dot:has-text("Elements")')).toHaveClass(/active/);
    await page.waitForSelector('.styles-tab-container');
    await expect(page.locator('.styles-tab-container')).toBeVisible();
    
    // Capture snapshot of the pattern with the image properly composited
    await expect(page).toHaveScreenshot('import-view-embedded-image-pattern-visible.png', {
      fullPage: true
    });

    // Toggle Hide all to hide styles including the image
    await page.click('.styles-tab-container button[title="Hide all"]');
    
    // Wait for the re-render (Loading... appears and disappears)
    await expect(page.locator('.page-item svg text:has-text("Loading...")')).toHaveCount(0, { timeout: 15000 });
    await page.waitForTimeout(500);

    // Capture snapshot without the image
    await expect(page).toHaveScreenshot('import-view-embedded-image-pattern-hidden.png', {
      fullPage: true
    });
  });

  test('snapshot test for row shifting in prep view', async ({ page }) => {
    await page.goto('/');
    await page.waitForSelector('.open-card');
    const fileChooserPromise = page.waitForEvent('filechooser');
    await page.click('.open-card');
    const fileChooser = await fileChooserPromise;
    await fileChooser.setFiles('tests/fixtures/multipage-grid-pattern.pdf');

    await page.waitForSelector('.view-import');
    // Wizard step 0: Select Import as SVG
    await page.waitForSelector('.import-choice-card:has-text("Import as SVG")');
    await page.click('.import-choice-card:has-text("Import as SVG")');
    // Now on step 1: Layout
    await page.waitForSelector('.import-step-dot.active:has-text("Layout")');
    await page.waitForSelector('.page-item');
    await expect(page.locator('.page-item svg text:has-text("Loading...")')).toHaveCount(0, { timeout: 15000 });
    await page.waitForTimeout(500);

    // Click the more menu on the second page (index 1) to open the context menu
    await page.locator('.page-item').nth(1).locator('.page-more-btn').click();
    
    // Fill the stepper for shifting
    const shiftRowStepper = page.locator('.menu-item-static:has-text("Shift Row (pt)") input.stepper-input');
    await shiftRowStepper.evaluate((el: HTMLInputElement) => {
      el.value = '100';
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
    });

    // Wait for the transform to apply
    await page.waitForTimeout(500);

    // Capture snapshot of the row shifted
    await expect(page).toHaveScreenshot('import-view-multipage-grid-shift-row.png', {
      fullPage: true
    });
  });
});


test.describe("Show Button Labels Mode", () => {
  test.beforeEach(async ({ page }) => {
    await page.addInitScript(() => {
      window.localStorage.setItem("show-button-labels", "true");
      window.localStorage.setItem("project-settings", JSON.stringify({
        calibrationMode: "custom_grid",
        width: 12,
        height: 6,
        unit: "in",
        points: [
          { x: 200, y: 200 },
          { x: 1100, y: 100 },
          { x: 1100, y: 600 },
          { x: 100, y: 600 }
        ]
      }));
    });
  });

  test("Import View with button labels", async ({ page }) => {
      await page.goto("/");
      await page.waitForSelector(".open-card");
  
      const fileChooserPromise = page.waitForEvent("filechooser");
      await page.click(".open-card");
      const fileChooser = await fileChooserPromise;
      await fileChooser.setFiles("tests/fixtures/1inch-grid-pattern.pdf");
  
      await page.waitForSelector('.view-import');
    await page.waitForSelector('.import-choice-card:has-text("Import as SVG")');
    await page.click('.import-choice-card:has-text("Import as SVG")');
    await page.waitForSelector('.import-step-dot.active:has-text("Layout")');
      await page.waitForSelector(".view-import");
      await page.waitForSelector(".page-item");
      await expect(page.locator('.page-item svg text:has-text("Loading...")')).toHaveCount(0, { timeout: 15000 });
      await page.waitForTimeout(500);
  
      await expect(page).toHaveScreenshot("button-labels-import-view.png", {
        fullPage: true,
      });
  
      // Also test with advanced options open
      await page.click("button.toggle-advanced");
      await page.waitForTimeout(500);
  
      await expect(page).toHaveScreenshot("button-labels-import-view-advanced.png", {
        fullPage: true,
      });
    });
});
