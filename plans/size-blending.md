# Plan: blending between sizes

Blending between sizes (also called "grading between sizes") as an alteration in the edit view. A
sewist picks a size for each body measurement ("bust 10, waist 14, hip 16"). Each piece is redrawn
to blend smoothly from size to size along its length, with notches and markings following.

Read `CLAUDE.md` first. Its rules apply to everything here (strings in `messages/en.json`,
Phosphor icons, shortcuts, Canadian spelling, comments that say what something is for, the
changelog, and the checks). Work one phase at a time. Each phase ends with its tests passing and
`npm run check` clean, so it can be committed on its own.

## What's already done (don't redo it)

- `src/lib/pattern-geometry/outline-network.ts`: `findOutlines(strokes, options)` finds closed
  outlines reliably. It handles lines drawn twice, small gaps, lines that cross, pieces drawn
  overlapping, a line inside a piece, and page grids. `detectPieces` in `pieces.ts` uses it.
- `src/lib/pattern-geometry/keep-extras.ts`: `findExtrasToKeep(strokes, [sizeStyleKey])` returns
  one size's pieces (`pieces`), closed with the lines that all sizes share (folds, centre fronts
  drawn once). Use it to get **each size's outline of each piece**.
- `src/lib/pattern-geometry/grade-eval.test.ts` (`npm run grade-eval`, or `GRADE_ONLY=<name>`) is
  a corpus check. It finds each size's outlines, groups them into pieces, and reports whether
  every size closed and whether corners and notches match across sizes. Its helpers
  (`cornersOf`, `notchesOn`, `sameInOrder`, `groupIntoPieces`, `SIZE_NAME`) are the starting
  point for phases 1–3. **Move** them into library files and import them from the test. Don't
  copy them (jscpd fails on copied code).
- What the corpus showed: where every size closes, corners match in about 95% of pieces. Notch
  detection there is rough. Sizes are usually pattern layers named like sizes ("12", "Size 6",
  "XS", "1X"). Some patterns tell sizes apart by line style instead. When every size is drawn in
  one style, only the largest size can be told apart: that isn't supported in v1.

## Units and coordinates

- The edit view works in pattern units, **96 per inch**, from the pattern's top left (paper.js).
- `lib/pattern-geometry` works on plain `Stroke`/`Point2D` data, with default tolerances in
  **points (72 per inch)**. Use `scalePieceOptions(DEFAULT_PIECE_OPTIONS, 96 / 72)` (and the
  same for loop options) when calling it with edit-view coordinates. See how
  `src/views/edit/engine/piece-plan.ts` and `piece-detect.ts` convert paper items to strokes,
  and follow them.

## Phase 1: the size list (pattern-wide) — done

Built as planned, with these differences, which later phases should use:

- `src/lib/pattern-geometry/sizes.ts` has `guessSizes()`, `readSizes()` and the `PatternSize`
  type (`{ name; layer?: string; style?: string }`): each size is one layer (by id) or one line
  style (by key). A name like "Size 0/2" is one size.
- The list is saved in the pattern block as `sizes`, and in the edit view as
  `settings.patternSizes`. It's `null` until the user changes the guessed list, and changing it
  is an undo step.
- It's a **Sizes tab** in the drawer (`drawer-sizes.ts`), opened with `selectDrawerTab("sizes")`.
  Sizes can be reordered, removed, renamed and reset to the guess. Add size takes the style of
  the selected line.

The original plan for this phase:

Goal: the pattern knows its sizes, in order, and which lines belong to each.

1. Add `src/lib/pattern-geometry/sizes.ts` (pure, no paper.js):
   - `SIZE_NAME`, moved from `grade-eval.test.ts`.
   - `guessSizes(layers: {id, name}[]): {id, name}[]`: the layers whose names look like sizes,
     ordered smallest to largest. Handle numbers ("00", "0", "2"…), letters (XXS…6XL), plus sizes
     ("1X"…), "Size 12", and cup sizes ("14D"). Unknown orders keep the layer order.
   - Unit tests in `sizes.test.ts` for each naming scheme and for the ordering.
2. Store the list with the pattern, next to `layers` in the pattern block
   (`src/lib/pattern-block.ts`, `PatternBlock`). It holds the size names in order, and for each
   size either its layer id or, for patterns sized by style, its style key. Bump nothing else.
   Old files without it still open.
3. Edit view: a "Sizes" section in the drawer (`src/views/edit/drawer.ts`). Show the guessed
   list, let the user reorder it, and for a pattern with no size layers let them select one line
   of each size (reuse `pickStyleOf` / `styleKeyOf` in `engine/style-select.ts`).

Done when: sizes are guessed right on the corpus patterns that have size layers (check a few by
hand), the list saves and reopens, and there are tests for `guessSizes`.

## Phase 2: each size's outline of a piece

Goal: for a piece in the edit view, get one closed outline per size, in size order.

1. Pure function in `lib/pattern-geometry` (new file `size-outlines.ts`):
   `sizeOutlines(strokes, sizeKeys, options)`. For each size, run
   `findExtrasToKeep(strokes, [key])` and take its pieces. Group them across sizes into pieces
   the way `groupIntoPieces` does in `grade-eval.test.ts` (move that function here). Count an
   outline found twice once (`sameOutline`).
   Return: for each piece, `{ size: number; loop: Loop }[]`, largest first, plus the sizes that
   didn't close.
2. Edit-view adapter (in `src/views/edit/engine/`): turn the piece's paper items into strokes,
   with each stroke's style key set to its size, and call `sizeOutlines`. Key each size by its
   layer id (or, for a size made from a line style, by that style key, built with `styleKeyOf`
   as `piece-detect` does): not by its name, since sizes can be renamed. Use the saved list, or
   `guessSizes()` when `settings.patternSizes` is `null`.
3. Tests: synthetic nested squares as three sizes; a size that only closes with a shared fold
   line; a size missing.

Done when: `npm run grade-eval` still gives the same numbers after the move (it should import the
moved functions), and the tests pass.

## Phase 3: matching points across sizes

Goal: for two neighbouring sizes of a piece, pair every point on one outline with the matching
point on the other.

1. `lib/pattern-geometry/match-sizes.ts`:
   - Move `cornersOf` from `grade-eval.test.ts`. One known weakness: a notch drawn as a small step
     in the cut line can be counted as a corner. Ignore turns whose two sides are both shorter
     than about 1/4 in, and add a test for that.
   - `matchOutlines(a: Loop, b: Loop)`: wind both outlines the same way (`signedArea`), find
     their corners, and check the counts match (if not, return a reason, not a guess). Line the
     corners up by nearest position (`sameInOrder` has the check), then pair points between
     corners by their **share of the length** of that stretch. Return a function, or arrays, that
     give the point on `b` for any point on `a` (by stretch and share along it).
   - Notches: a notch is identified by its share of the length along its stretch between
     corners. Match notches by order within each stretch.
2. Tests: two squares (corners pair up); a piece with a curve (points pair by share of length);
   a different corner count (returns a reason); outlines wound opposite ways.
3. Extend `grade-eval` to report pieces where `matchOutlines` fails, so the corpus shows how
   often it happens.

## Phase 4: blending the outline

Goal: given each size's outline of a piece and a size value along the piece, draw the blended
outline.

1. `lib/pattern-geometry/blend-sizes.ts`:
   - Sizes are numbered 0…n−1 in size order. The **size value** at a point is a fractional
     number: 2.0 is exactly size 2, and 2.3 is 30% of the way from size 2 to size 3.
   - `levelValue(levels, along)`: the size value at a distance along the grainline. `levels`
     is `{ along: number; size: number }[]` (bust, waist, hip lines and their sizes). Keep the
     first size above the first level and the last size below the last level, and blend smoothly
     between levels (smoothstep, so there's no kink at a level line).
   - `blendOutline(outlines, value)`: walk the largest size's outline. For each point, find the
     matching points on every size (phase 3). Work out its value from the average position of the
     two sizes it falls between, then take the point that far between those two sizes' matching
     points. Corners blend to corners.
   - Measure levels along the piece's **grainline** direction, not straight down the page.
2. Tests: the same size everywhere gives back that size's outline exactly; size values at the
   two ends give those sizes; a blend from size 1 to size 3 passes through size 2's outline at
   value 2; the result is closed and has no self-crossing on the synthetic shapes.

## Phase 5: markings

1. Notches follow the blended outline: place each one at its blended position along its stretch.
2. Markings inside the piece (pockets, darts, buttonholes, placement lines): take the size whose
   value is nearest at the marking's centre. Phase 5b, later: blend matched markings the same
   way as the outline.
3. Grainline, fold marks and text stay as they are.

## Phase 6: the alteration

Follow `src/views/edit/alter/registry.ts` ("To add one") and an existing alteration
(`slash-spread.ts` is the simplest).

1. `AlterationId` gets `"blend_sizes"` (`alter/types.ts`). The definition goes in
   `alter/blend-sizes.ts`, and its toolbar, menu item and canvas presses in
   `alterations/blend-sizes.ts`.
2. Settings, saved with a `version` and `upgrade`:
   - **pattern-wide** (in the pattern block, not the step): a size for each measurement, e.g.
     `{ bust: "10", waist: "14", hip: "16" }`;
   - **per piece** (the step's settings): either "one size" (a measurement name, e.g. a sleeve
     takes `bust`, a waistband `waist`) or level lines (the measurements in order, each with its
     distance along the grainline).
3. It's a step (`steps.ts`) on each piece, so later alterations (a bust adjustment, lengthen)
   are redone on top of it when the sizes change.
4. On the canvas: the level lines are draggable handles across the piece. Guess them first: bust
   at the widest point near the top third, waist at the narrowest, hip at the widest below.
   Show the sizes it blends from, faded, behind the blended outline.
5. Errors use the copy rules, for example "Couldn't match the sizes of Back. Its sizes have
   different numbers of corners." Strings go in `messages/en.json`. Reuse `Common` strings for
   apply, cancel and similar.
6. When a pattern has no sizes (none saved and none guessed), the alteration opens the Sizes
   tab first (`selectDrawerTab("sizes")`). A guessed list that hasn't been changed is used as
   it is, without asking.

## Phase 7: checking seams that sew together

After blending, compare the lengths of seams that sew together: front and back side seams,
shoulders, and the armhole against the sleeve cap. Flag any difference over about 1/8 in in the
alteration's hint. See `alter/bust/seam-length.ts` for measuring along an outline. Which seams
sew together isn't known yet. Start with a simple pick (the user selects the two seams), and
only check what's been picked.

## Phase 8 (later, optional): the projector

In the project view, show a guide along the blended line, drawn over all the sizes, without
changing the pattern.

## Each phase: definition of done

- `npx vitest run src/lib/pattern-geometry` (and the edit-view tests for any area changed).
- `npm run check` clean: type-check, knip (delete unused exports; don't export to hide them),
  jscpd (share code, don't copy it), and the UI-text checks.
- `npm run grade-eval` for any change to outline finding or matching. Compare its totals with the
  last run and say what changed.
- E2E only for phase 6 and later: `npx playwright test` for the edit-view specs touched.
- A `CHANGELOG.md` line under Unreleased only when the alteration ships (phase 6).

## Things to watch

- `corpus/` is gitignored, and its patterns must never be committed.
- Don't change `findOutlines` or `detectPieces` behaviour as a side effect. If a phase needs a
  change there, run `npm run grade-eval` and the pieces tests before and after.
- Patterns where every size is drawn in one style: show "This pattern's sizes can't be told
  apart." and stop.
- Keep the geometry in `lib/pattern-geometry` pure (no DOM, no paper.js), with unit tests. The
  edit view only adapts between paper.js and it.
