# Edit view changes: briefs

Four phases of changes to the edit view of Pattern Projector. Do them one phase at a time, in order, and run the checks at the end of each phase before starting the next.

Line numbers are approximate (from 2026-11-15); search for the names given.

## Project rules (apply to every phase)

- Vite + TypeScript, no framework. The edit view uses paper.js. Pattern units are 96 per inch.
- **User-facing strings** go in `messages/en.json` and are read with `t("Section.key")`, when they're shown (not in module-level constants). A missing key shows the key itself. Reuse `Common` strings for common actions (undo, close, rotate right…) and check `en.json` before adding one.
- **Tooltips** are a few words: the action, plus the shortcut from `withShortcut()` (`src/lib/shortcuts.ts`).
- **Icons** are Phosphor SVGs made with `icon("name")` from `src/lib/icons.ts`. To add one, add a line to `ICONS` in `scripts/update-icons.mjs` and run `npm run update-icons` (it writes `src/lib/icon-data.ts`). Tests find icons by `[data-icon="name"]`.
- **Writing style:** comments and UI text are plain, short sentences in sentence case, in the user's words. Comments say what something is for.
- `noUnusedLocals` is on: delete unused code; don't prefix it with `_` or export it to keep it.
- Before writing a helper, search for one that already does the job. If two places need the same code, share it instead of copying (jscpd fails CI on copies).
- Views re-render on `state.triggerNotify`: window listeners must not pile up.
- **Checks after each phase:**
  - `npm run check` (type-check, knip, unused strings and CSS classes, text shown without `t()`, jscpd). CI fails if any part fails.
  - `npx vitest run src/views/edit src/lib`
  - `npx playwright test src/views/edit/edit-view.spec.ts`
  - At the very end: the full `npx vitest run`. `screenshots.spec.ts` snapshots will need updating, because the UI changed on purpose.

---

## Phase 1: Drawer and rail tidy-ups

### 1.1 Drawer header: Undo, Redo, Save, Download, Collapse

`renderEditDrawer()` in `src/views/edit/drawer.ts` (about line 918) builds the header as `downloadMenuButton()`, `...undoRedoButtons(...)`, `drawerToggle`. Make the order:

**Undo, Redo, Save, Download, Collapse.**

- **Move Save off the rail.** In `renderEditRail()` (`src/views/edit/toolbar.ts`, about line 122), delete the `saveActions` group and remove it from `state.headerToolbar`'s children. Update the comment above `renderEditRail` ("The rail: the tools…, Delete, then Save").
- **Make one shared Save button.** Add `saveButton(save: () => void, dirty: boolean)` to `src/views/edit/undo-redo.ts`, next to `undoRedoButtons`, and rename the file's doc comment to cover Save too.
  - The button is a `btn-ghost icon-only` with icon `save` and class `btn-edit-save` (plus `is-dirty` when there are unsaved edits).
  - Its title is `withShortcut(t("Common.save"), "save")` and its `data-label` is `t("Common.save")`.
  - It stops propagation on click, as the Undo and Redo buttons do.
  - Keep the class name `btn-edit-save`: `index.ts` (line ~51), `autosave.test.ts`, `engine.test.ts` (~2800) and `edit-view.spec.ts` (~85) find it by that class.
- **Pass Save into the drawer.** Add `save: () => void` and `isDirty?: boolean` to `DrawerActions` (drawer.ts ~101). In `src/views/edit/index.ts` (~548), pass `save: () => actions.save()` and the current `isDirty` into `renderEditDrawer`.
- **Also put Save in the closed-drawer stack.** `renderDrawerToggle()` (toolbar.ts ~479) shows Undo and Redo above the drawer button. Make it Undo, Redo, Save, then the drawer button, so Save can always be reached.
- **Rename Close to Collapse.** The last header button (`drawerToggle`, drawer.ts ~900) uses `t("Common.close")` for `title`, `aria-label` and `data-label`. Add `"collapse": "Collapse"` to `Common` in `messages/en.json` and use `t("Common.collapse")`. Keep its icon and its classes.
- **Move the dirty dot.** The CSS for `.btn-edit-save` and `.btn-edit-save.is-dirty::after` (`src/views/edit/style.css` ~802) was written for the rail. Check it still looks right in the header and in the floating stack.
- **Tests:** in `autosave.test.ts` and `engine.test.ts` (~2800), the Save button is now found in the drawer header or the floating stack, not `state.headerToolbar`. In `edit-view.spec.ts` (~85), stop scrolling the rail and click `.edit-drawer-header .btn-edit-save` (open the drawer first if it's closed). Add a check that the header's buttons come in the new order.

### 1.2 Hide a section heading's buttons while it's collapsed

`renderCollapsibleSection()` (drawer.ts ~113) puts extra buttons in `.edit-drawer-section-actions`. Collapsing toggles `is-collapsed` on the section. Add one rule in `src/views/edit/style.css`, next to the other `.is-collapsed` rules (~367–378):

```css
/* A collapsed section's buttons go with its contents. */
.view-edit .edit-drawer-section.is-collapsed .edit-drawer-section-actions {
  display: none;
}
```

### 1.3 "New piece" at the top of the piece menu (Select tool)

In `pieceChoice()` (toolbar.ts ~241), the dropdown's options are: "Several pieces" (when what's picked spans pieces), the pieces, then `NEW_PIECE`. Move the `NEW_PIECE` option to the top, above "Several pieces" and the pieces. Nothing else changes.

### 1.4 No divider between Text and Stamp in the rail

In `renderEditRail()` (toolbar.ts ~94–103), Stamp and Measure are in their own `toolbar-group` (`markTools`), and the gap between groups is what draws the divider. Put Stamp and Measure into the `tools` group after Text, and delete `markTools` and its comment. The rail then reads Select, Lines, Rectangle, Text, Stamp, Measure | Delete | (Save is gone, from 1.1).

### 1.5 A different icon for the Lines tool

The Lines rail button (`linesButton`, toolbar.ts ~86) and the Points mode (`option("node", "polyline", …)`, ~226) both use `polyline` (Phosphor `line-segments`).

- Add `line: "line-segment:regular",` to `ICONS` in `scripts/update-icons.mjs` (next to `polyline`, ~102) and run `npm run update-icons`. The Phosphor file is `node_modules/@phosphor-icons/core/assets/regular/line-segment.svg`.
- Use `icon: "line"` for the Lines rail button. Points keeps `polyline`.
- Check that no test looks for `[data-icon="polyline"]` on the rail button.

---

## Phase 2: Alteration templates in blue, one colour per princess piece

### 2.1 Blue instead of purple, everywhere in the alterations

The edit view's key colour is denim `#2f5d8a`: `KEY` in `src/views/edit/engine/ink.ts`, and `--primary` in `src/views/edit/style.css` (~49). The alteration templates use purple instead. Make them use the denim, from one place.

1. In `engine/ink.ts`, export the colour as a hex string, e.g. `export const INK_KEY = "#2f5d8a";`, and use it for `KEY` inside the file.
2. In `src/views/edit/alter/draw.ts`, replace `GUIDE_PURPLE = "#7341a8"` with `GUIDE_BLUE`, set from `INK_KEY`. Rename it at every use (`add-seam.ts`, `slash-spread.ts`, `bust/helpers.ts`, `bust/princess.ts`, `bust/princess-template.ts`). Also rename the `purple` local in `bust/helpers.ts` (~21).
3. Replace the other purples with denim shades:
   - `LABEL_INK = "#4c1d95"` (draw.ts ~8) and `LABEL_DARK = "#1e1b4b"` (slash-spread.ts ~10): a darker denim for labels, e.g. `#1f3f60`. Define it once in draw.ts and share it.
   - Spread wedge fill `rgba(109, 40, 217, 0.45)` (draw.ts ~81) and its comment "purple for an overlap" (~74).
   - Template overlay fill `rgba(115, 65, 168, 0.38)` (bust/helpers.ts ~129).
   - Princess fills `new scope.Color(0.45, 0.25, 0.66, …)` (princess-template.ts ~236, princess.ts ~222).
   - For see-through fills, build them from the shared colour with a set alpha (one small helper in draw.ts, e.g. `guideTint(alpha)`) rather than writing new rgba literals.
4. Search `src/views/edit` for `7341a8`, `115, 65, 168`, `0.45, 0.25, 0.66`, `109, 40, 217`, `4c1d95` and `1e1b4b` until only `EDIT_ANNOTATION_COLOR` is left (Phase 3 handles that one).

### 2.2 A colour per princess piece

A princess seam has two templates: the side front and the centre front. `drawPrincessTemplates()` in `alter/bust/princess-template.ts` (~245) draws both with `drawShape()` (~227), in the same purple.

Add seam already colours its two parts with `PART_TINTS` (`alter/add-seam.ts` ~20: `{ 1: "#2563eb", 2: "#d97706" }`). Share one pair:

1. Move it to `alter/draw.ts` as `export const PIECE_TINTS = [INK_KEY, "#d97706"] as const;` (denim, then amber), with a comment: "Two pieces made from one, told apart: the first in the key colour, the second in amber". Use it in add-seam.ts (side 1 → index 0, side 2 → index 1) and delete `PART_TINTS`.
2. Give `drawShape()` a `color` parameter, used for the stroke and, see-through, for the fill. Side front gets `PIECE_TINTS[0]` and centre front gets `PIECE_TINTS[1]`.
3. Draw each piece's marks in its piece's colour: the marks on the side front (`waistCenter`, `armholePoint5`, `waistSide`) in tint 0, and `cfSeamWaist` and `cfSeamTop` in tint 1. `apex` stays in tint 0. `addMark()` (draw.ts) needs an optional colour parameter for this.
4. In `bust/princess.ts`, the shading (~222), dots (~387) and lines (~680, ~706) that belong to one piece take that piece's tint. Anything that isn't one piece's (e.g. the hinge) stays `GUIDE_BLUE`.
5. Check by eye: start a princess seam bust adjustment, place both templates, and confirm the two pieces are clearly different colours before and after an adjustment.

---

## Phase 3: Pen lines that show up, and template buttons on the template

### 3.1 Blue pen, rectangle and seam allowance lines

Pen lines, seam allowance, grainlines and stamps are drawn in `EDIT_ANNOTATION_COLOR = '#7341a8'` (`src/views/edit/engine/state.ts` ~13). Rectangles are black. All of them are drawn at `strokeWidth = 1` with `strokeScaling = false` (1 screen pixel in the edit view). In the project view, every line is drawn at the projector's line weight setting (`src/views/project/style.css` ~335), so there the colour is what makes these lines hard to see, not their width.

1. **Check this first:** open a pattern with a pen line in the project view and compare it with the pattern's own lines at the default line weight. If the pen line is thinner there, find out why before going on.
2. **Make the annotation colour the shared denim.** Set `EDIT_ANNOTATION_COLOR` from `INK_KEY` (Phase 2) so there's one blue. Also replace the three `#7341a8` uses in `src/views/edit/style.css` (~825–833, the pen's loupe) with `var(--primary)`.
3. **Make rectangles blue too.** New rectangles (`gestures.ts` ~2231 and `engine/tools/rectangle.ts` ~82) use `EDIT_ANNOTATION_COLOR` instead of black.
4. **Draw them 2px wide in the edit view.** Add `export const DRAWN_LINE_WIDTH = 2;` in `engine/state.ts`, with a comment: "How wide lines drawn in the edit view are, on screen: wide enough to see over the pattern". Use it for:
   - new pen lines (`gestures.ts` ~675)
   - rectangles (`gestures.ts` ~2232, `tools/rectangle.ts` ~83)
   - the measure stamp (`gestures.ts` ~136)
   - seam allowance (`engine/seam.ts`, `saPath.strokeWidth`)
5. **Keep widths and colours when a pattern opens.** `loadSettings()` in `src/views/edit/engine.ts` (~407–418) sets every path's `strokeWidth` to 1, which would undo step 4.
   - Change it to only set a width when there's none: `if (p.strokeColor && !p.strokeWidth) p.strokeWidth = 1;`
   - In the same loop, recolour old purple lines: a path whose `strokeColor` is `#7341a8` gets `EDIT_ANNOTATION_COLOR` and `DRAWN_LINE_WIDTH`, so patterns saved before this change match.
   - Compare colours with a small tolerance, e.g. `color.toCSS(true) === "#7341a8"`.
   - Leave `normalizeImportedStrokes` and the other `strokeWidth = 1` lines in `engine/io.ts` alone: they only fill in missing strokes on imported files.
6. **Tests:** a vitest that a pen line and a rectangle keep width 2 and the denim through save (`paperJSON`) and `loadSettings`, and that a saved `#7341a8` line comes back denim.

### 3.2 Rotate and flip buttons on the bust template

Today the bust template's Flip and Rotate buttons are in the top toolbar (`toolbar.ts` ~874–895, skipped for princess seams because their templates follow their marks). Pressing the template's background pans the canvas (`gestures.ts` ~1022, `isDraggingCanvas = true`).

**New behaviour:** tapping inside the template (not on a mark) selects it. The selected template gets a highlight and two small buttons beside it: Rotate and Flip. Tapping anywhere else (or switching alteration or tool) deselects it and hides the buttons. Dragging from inside the template still pans the canvas, as now. Only a tap selects.

1. **Where the template is.** Add `bustTemplateArea(): paper.Path | null` in `alter/bust/helpers.ts`. It returns the shaded overlay that `drawBustTemplateHelpers` draws (`data.isBlockOverlay`) when there is one. Otherwise (after an adjustment) it returns a closed path through the template's marks (`waistCenter`, `waistSide`, `armscyeSide`/`armholePoint1`, `armholePoint4`, `shoulderPoint`, `neckPoint`), not inserted in the project. Return null for princess seams.
2. **Selected state.** Add `templateSelected: boolean` to the alteration state (`alter/state.ts`), and reset it to false wherever the alteration starts, ends or changes style (`alter/lifecycle.ts`). It's a tool setting, not a step in the history.
3. **Highlight.** When `templateSelected`, `drawBustTemplateHelpers` draws the area's outline a little heavier: solid, `GUIDE_BLUE`, 2px.
4. **Tap to select.** In `gestures.ts`, in the bust branch that ends in `isDraggingCanvas = true` (~1022), remember whether the press was inside `bustTemplateArea()` (`area.contains(pt)`). On pointer up, if the drag threshold wasn't passed (`isDragThresholdExceeded` is false), set `templateSelected` to that, redraw, and refresh the UI. Presses on marks behave as now and don't change the selection.
5. **The buttons.** Make `src/views/edit/template-actions.ts`, modelled on `src/views/edit/notch-count.ts` (an HTML box over the canvas, placed with `view.projectToView`, created and synced in `src/views/edit/canvas.ts` next to `createNotchCount`, ~326).
   - Show it while a non-princess bust alteration is on and `templateSelected` is true. Place it centred just above the template area's bounds (top centre, a 10px gap), and keep it inside the workspace.
   - Rotate: icon `rotate_right`, title `t("Common.rotateRight")`, `data-label` `t("Common.rotate")`. It calls `AlterEngine.rotateBustTemplate(90)`, then redraws.
   - Flip: icon `flip`, title `t("Common.flipHorizontal")`, `data-label` `t("Common.flipH")`. It calls `AlterEngine.flipBustTemplate()`, then redraws.
   - Stop `pointerdown` and `pointerup` propagation on the box, as notch-count does, so pressing a button doesn't deselect the template.
   - Sync it on every redraw and on pan and zoom (wherever `notchCount.sync()` is called).
   - CSS: copy nothing; give the box the same look as `.edit-notch-count` by sharing its rules (add the new class to those selectors, or pull the shared look into one class used by both).
6. **Remove the toolbar buttons.** Delete the Flip and Rotate `iconButton`s (toolbar.ts ~874–895) and the comment above them. Delete `Edit.flipTemplateH` and `Edit.rotateTemplate` from `en.json` if nothing else uses them (`npm run check` reports unused strings).
7. **Tests:** a gestures vitest showing that a tap inside the template selects it, a tap outside deselects it, and a drag inside pans without selecting. An e2e step in `edit-view.spec.ts` that starts a bust adjustment, taps inside the template, clicks Rotate in the box, and checks the template turned (e.g. via `window.state` or the marks' positions).

---

## Phase 4: Seam allowance at sharp corners, and turning a piece with two fingers

### 4.1 Fix: seam allowance is too narrow at sharp corners

Seam allowance is built by `offsetPath()` in `src/lib/math/geometry.ts`, called from `applySeamAllowanceToPath()` in `src/views/edit/engine/seam.ts` (closed pieces) and `offsetLine()` in `src/views/edit/alter/add-seam.ts` (open lines). Only change `offsetPath()`, and add a new test file.

**The bug:** in `offsetPath()`, each corner gets one "miter" point: where the two offset lines meet.

- If that point is more than 2.5 × the allowance from the corner (`maxMiterDist`), the code replaces it with ONE point at 1 × the allowance along the bisector.
- Both neighbouring offset lines are then drawn to that point, so they're no longer parallel to their sides.
- Example: at a ~23° corner with a 3/8" allowance, the allowance shrinks to about 1/12" near the corner.

**The fix: cut the point off square instead of collapsing it.** At a convex corner whose miter would be longer than the limit:

- Keep both offset lines parallel to their sides, at their full distance.
- Cut the tip off with a short straight line square to the bisector, at `MITER_LIMIT × max(|dPrev|, |dCurr|)` from the corner.
- That corner then contributes TWO points (where each offset line meets the cut line) and one extra short straight line between them.

Details:

1. Name the limit: `const MITER_LIMIT = 2.5;`, with a short comment saying what it's for.
2. Store each corner as `{ in: Point; out: Point }` instead of one point. `in` is where the previous offset line ends and `out` is where the next one starts. Normal and non-sharp corners have `in === out` (the raw miter). Open paths' first and last ends work as they do now.
3. Only cut convex corners (the turn goes away from the allowance side). At concave corners the two offset lines cross inside, and the raw miter is the right answer even when it's long, so keep it.
   - Test for convexity: with `nPrev = prevEndNormal * sign(dPrev)`, the corner is convex when `dot(tCurr, nPrev) < 0`.
4. The cut, for a convex corner over the limit:
   - `b` = unit vector from the corner to `rawMiter` (this handles unequal distances on the two sides).
   - `L = MITER_LIMIT * max(|dPrev|, |dCurr|)`.
   - `in  = pPrev + tPrev * (L - dot(pPrev - corner, b)) / dot(tPrev, b)`
   - `out = pCurr + tCurr * (L - dot(pCurr - corner, b)) / dot(tCurr, b)`
   - If either `dot(…, b)` is near 0, fall back to `in = pPrev` and `out = pCurr` (a plain bevel).
5. Build the output in order:
   - For each side `i`, the offset line goes from `corner[i].out` to `corner[i+1].in`. Curves keep their current control-point offsetting.
   - After it, if `corner[i+1].in` differs from `.out`, push a straight line from `.in` to `.out`.
   - For closed paths, corner 0's cut goes last, so the final line ends at the first line's start. `editLinesToPath` in seam.ts relies on that to close the path.
6. Per-side indices don't need to change. seam.ts picks and highlights sides by the source path's curve index, and per-side overrides are keyed by source index. The extra short lines only exist in the output.
7. Leave the single-line open case (`path.length === 1 && !isClosed`) as it is.

**Tests:** a new file, `src/lib/math/geometry.test.ts` (vitest, pure numbers, no paper.js).

- **Square** 100×100, d = 10: 4 lines, with corners at exactly (−10, −10) etc. (a normal miter, unchanged).
- **Sharp triangle** A(0,0), B(200,0), C(200,70) (≈19° at A), d = 10, in both windings:
  - Every line from a side keeps both ends at perpendicular distance 10 (±1e-6) from that side's infinite line.
  - There's exactly one extra line (at A); B and C are plain miters.
  - The cut is `2.5 × 10` from A along the bisector.
  - The result contains all three original corners (the allowance is on the outside).
- **Per-side distances** [10, 20, 10] on the same triangle: each side's line sits at its own distance.
- **Concave L-shape** (6 corners): no extra lines; the inside corner is the raw miter.
- **Open polyline with a sharp turn** (as add-seam uses it): the ends are unchanged, and the sharp turn is cut square.

### 4.2 Turn a piece with two fingers (Select tool)

Today two fingers always pinch-zoom and pan the canvas (`gestures.ts`: the second finger down ~805–822 sets `isDraggingCanvas` and the pinch start values; pinch move ~1748–1776). A two-finger tap (no movement) is undo, and must keep working.

**New behaviour, Select tool only:** if a piece is picked and both fingers go down inside it, twisting and sliding the fingers turns and moves the piece with them, like moving a paper piece on a table, and the canvas doesn't zoom. With fingers anywhere else, or nothing picked, two fingers zoom and pan as now.

1. **Deciding, when the second finger goes down** (~805): if `Engine.settings.activeTool === "select"` and a whole piece is picked (`Engine.isPiecePicked()`, `engine/tools/handles.ts` ~333), convert both fingers to pattern points (`viewToProject(clientX, clientY)`). If both are inside the picked piece's area, start a twist instead of a pinch.
   - The area is `Engine.getLayerContentBounds(layer)` (`engine/layout.ts` ~257) for `paperScope.project.activeLayer`, expanded by `24 / zoom` so a finger near the edge still counts.
   - Twist state: `isTwisting = true`, `twistLayer`, `twistAngle` (angle of the line from finger 1 to finger 2, in degrees), `twistMid` (midpoint in pattern units), `didPushTwistHistory = false`.
   - Keep everything else the existing branch does (cancel the first finger's drag, rectangle and selection) except setting up the pinch.
2. **Moving:** in the two-pointer move branch (~1748), when `isTwisting`, wait until `isDragThresholdExceeded` (so a two-finger tap stays undo). Then:
   - Work out the new angle and midpoint.
   - On the first real change, call `Engine.pushHistory()` once and set `didPushTwistHistory`.
   - Call `Engine.rotateLayerItems(twistLayer, newAngle - twistAngle, newMid)` (`engine/layout.ts` ~78) and `Engine.translateLayerItems(twistLayer, newMid.subtract(twistMid))` (~98).
   - Store the new angle and midpoint, call `Engine.updateLayoutSelectionBoxes()` and `deps.renderDrawings()`, and return without touching zoom or pan.
   - Follow the existing rotate-handle code (~1836–1858, and its pointer-up ~2169) for history and redraws, sharing code with it where it's the same rather than copying.
3. **Ending:** when a finger lifts (pointer up or cancel, wherever the pinch ends today), if `isTwisting`:
   - Clear the twist state.
   - If `didPushTwistHistory`, call `Engine.saveSettings()`, `deps.renderDrawings()` and `deps.refreshUI?.()`.
   - Make sure the remaining finger doesn't start a pan or a drag with a jump.
4. **Snapping (small):** when the piece's total turn since the twist started is within 3° of a multiple of 90°, snap to it, so a piece can be put back square.
5. Lines picked (not the whole piece) and the other tools keep pinch-zoom. Mention two-finger turning in the Select tool's hint text, if the view has one (check `en.json` under `Edit`), in a few words.
6. **Tests:**
   - Gestures vitest with two synthetic touch pointers on a picked piece: twisting 45° turns the piece about 45° and leaves `settings.zoom` unchanged.
   - Two fingers outside the piece still zoom.
   - A two-finger tap on the piece still undoes.
   - One undo puts the piece back where it was before the twist.
