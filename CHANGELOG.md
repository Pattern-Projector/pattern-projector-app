# Changelog

Changes to Pattern Projector, newest first. Each section is the date the changes
reached the web app. The format follows [Keep a Changelog](https://keepachangelog.com),
with dates in place of version numbers.

The iOS and Android apps include their own copy of the web app, so a change
reaches them only when a new app version is released. Add a note under an entry
when that matters.

## [Unreleased]

### Added
- When projecting from an extended display, the calibration grid's width and height show in large type, so they're easy to read in a photo of the mat.
- Add alteration now opens a panel with every alteration on screen at once, grouped into Fit, Darts, and Cuts and seams, so a piece's menu is short again. Each has a new icon showing what it does to the piece.
- Grade between sizes: put a line across a piece for each size, and the piece is that size at the line and passes smoothly from one to the next, with its notches following. Add more lines for more sizes, turn them for a piece cut on the bias, or keep one line to take that size whole. Sizes turned off in the Layers tab aren't offered.
- Measure shows the length of each line between corners.
- Slash and spread can cut in an L: drag its corner to where the cut turns, and only the part of the piece inside the L turns or slides, as in a broad back or high round back adjustment. The corner settles square when it's close, and the cut turns red if the corner is off the piece.
- Slash and spread has a relief cut: a short second cut from the edge to the main cut, as in narrowing or widening shoulders. The part beyond it turns so its seam stays in line with the seam across the main cut, ready to true.
- Slash and spread can make several cuts at once, under More: choose how many and how far apart, and they share the amount evenly, as when adding flare to a skirt or fullness to a sleeve.
- Tummy or seat adjustment, in a piece's alteration menu, for skirts, trousers and dresses that pull or ride up at the front or back. The centre gets longer by the amount and the side seam stays the same, and the waist darts get deeper to match (or a new dart is added). Flat does the reverse, for folds under a flat tummy or seat.
- Fit the sleeve cap, in a piece's alteration menu: after a change to an armhole, such as a dart moved out of it, choose the altered piece and the half of the cap sewn to it gets longer or shorter by as much, or type the amount. The cap keeps its height, and the other half and its notches stay as they were.
- Repeat on another piece: the two-piece button beside a lengthen or shorten, or a blend between sizes, in a piece's list starts the same one on the piece you choose, set the same and in the same place, to check and apply. Lengthen a front, say, then repeat it on the back. It's turned over for a piece that faces the other way, and each can be changed on its own after.
- Darts into a seam, in a piece's alteration menu: turns a piece's darts into a princess seam or a yoke. The seam runs through the darts' points, to shape as you like, and each new piece is cut along its own leg of the darts, with seam allowance and matching notches.
- With Along grain on, the end of a slash and spread's cut also settles on the bias, at 45° to the grainline.
- Add or deepen a dart, in a piece's alteration menu: drag the dart along a seam and its point into the piece, and set how deep. On a dart already drawn there it opens it wider (or with Shallower, closes it up), half each way. The seam across it gets the shape it needs to come out straight once the dart's sewn and pressed, Press other way presses it toward its other leg. Keep seam length lengthens the seam by what the dart takes up, so a back shoulder with a new dart still matches the front: drag its mark to lengthen it at the other end.
- Move a dart, in a piece's alteration menu: put the apex where it pivots, drag the dart to move (or, where there's no dart, a point on a seam with how deep a wedge to fold out, as for a gaping armhole), and drag where the new dart goes. Part of the piece turns about the apex so the old dart closes and the new one opens as wide. The new dart's point is set back from the apex, an inch to start with (set it in inches or cm with From apex, whose title has the book's set-back for each cup size), and the seam across it gets the shape it needs once the dart's sewn.
- Move a dart can move part of a dart, to split it in two: set Move to 50%, say, and half the dart opens in the new place while the rest stays where it was as a smaller dart.
- Fish-eye dart, in a piece's alteration menu: drag its two ends and set how wide it is in the middle, for draglines at the back waist of a dress. Inside the piece it's a diamond; dragged across a seam, such as the waist, it's a dart from that seam on this piece, with the seam shaped to match. Choose the piece across the seam, such as the skirt, and the rest of the fish-eye goes on it, with the two darts' legs meeting at the seam: drag its mark to where the pieces match. Both pieces are then changed or undone together.
- New size, in the Layers tab: grade the next size down or up from the pattern's sizes, named on from them (36 to 38, XL to XXL, Size 28/30 to Size 32/34). It goes in every piece on a layer of its own, with notches following and darts and other markings graded from each size's own, and the next size after it can be graded from it. A pattern that tells sizes apart by line style shows its sizes in the Layers tab too, to show and hide, and they get a layer each when one is hidden or a size is added.
- Grade between sizes works on a piece that already has darts: the grading goes in before them, and the darts are made again on the graded seam, so their legs end on it. A dart on a piece with several sizes goes on the largest size shown (turn sizes off in the Layers tab to pick another), and the toolbar says so.
- A piece's alteration menu is in groups, about in the order you'd do them: fitting the piece, its darts, then cuts and seams.

### Fixed
- Fit the sleeve cap can now measure the armhole of a bodice after a bust adjustment, instead of saying it can't compare the piece. A dart drawn into the waist or side is no longer mistaken for the armhole.
- The logo menu button now lifts and shows an outline on hover, like the other buttons.
- Show original leaves out lines you've hidden, such as other sizes.

- The calibration grid's unit (in or cm) is now chosen from a dropdown in the toolbar, not a button beside the width and height that was easy to tap by accident. Changing it converts the size, so your calibration stays the same.
- Every other in or cm button (measuring lines, rectangles, the nudge pad and the Edit toolbars) is now a dropdown too, so a missed tap doesn't switch units. Where two boxes share a unit, such as width and height, X and Y, or how much to spread and how far apart, there is one dropdown after them.
- The × beside a size in Grade between sizes is now shaped like the app's other buttons, and stays in light colours when you point at it in dark mode.
- The slash and spread toolbar stays on one row, including with several cuts. If it's wider than the screen, drag it or scroll over it to reach the rest.
- A piece's list of alterations keeps the earlier ones, such as a moved dart, after a fish-eye dart is carried onto a second piece or a seam is added. They're greyed until the later ones are deleted.
- A bust adjustment no longer loses a waist dart on a pattern with several sizes. Before, it could be joined to the next size's dart and hidden with it.
- A bust adjustment with a side dart now moves the side seam out (or in) at the bust. The waist sews up the same width as before.
- In a bust adjustment, the waist measurement is now the sewn length, without the dart and the side seam allowance.
- Add a seam and Darts into a seam now add seam allowance to every size on a piece, and sizes turned off in the Layers tab stay off. Before, only the largest size got it, even when it was turned off.
- With Keep seam length on, a dart on the neighbouring seam (such as a side seam dart) now moves with that seam.
- A slash and spread with a relief cut now shades what the relief cut spreads or overlaps.
- An L-shaped slash and spread that pivots now shades the gap or overlap from the pivot to the corner, too.
- A slash and spread now leaves sizes that are turned off in the Layers tab as they were, and pivots on the edge of the sizes shown.
- A slash and spread no longer turns some grainline arrows and other joined shapes twice as far as the rest.
- A slash and spread’s pivot left just inside or outside the edge, such as on a curved armhole, now settles on it, so the edge opens at the pivot.
- A slash and spread that only crosses part of a piece, such as from the armhole to the shoulder, no longer tears the darts, side seam and waist.
- Picking several lines and texts, such as with the lasso or a box, now shows one box around them all, so the Move, Turn and Flip buttons act on the whole selection. Before, only a text in it could be turned.
- Adding an SVG no longer leaves an empty piece behind with the same name.
- A piece's menu no longer opens over its own button when it's long, which could choose an item by accident.
- An alteration that made a piece bigger at the top or left can be changed after the pattern is opened again. Its marks could be in the wrong place.
- Opening a princess seam's bust adjustment, or an added seam, to change it and then cancelling leaves it as it was, instead of taking it off the pieces.
- Undo after cancelling an alteration goes back to before it was started, instead of bringing back its half-made copy.
- Slash and spread keeps the look of the lines it cuts: notches, arrows and other marks drawn as one shape no longer turn solid black, and neither does a plain line.
- Changing an alteration tells you when a later one no longer fits the piece and is taken off.
- On a narrow screen, an alteration's toolbar goes onto a second line instead of running off the side. Slash and spread's cut shape and Relief cut are now under More.

## 2026-12-14

### Fixed
- Split finds the pieces on patterns with a border round every page or a grid behind them, instead of taking the pages for pieces.
- Split keeps pieces drawn overlapping each other apart, keeps a piece whole where a line inside it (a pocket or lengthen line) meets its edges, and finds a piece once where the pattern draws it more than once.
- On a phone turned sideways, the menu on the left of the edit view shows its tools again, instead of a small empty box.

## 2026-12-13

### Added
- A Tutorials button on the patterns page, for how-to videos on YouTube.
- You can make more than one alteration to a piece, and change any of them later.
- Lengthen or shorten, for making a piece longer or shorter along its grainline.
- Bicep adjustment, for making a sleeve wider (a full bicep) or narrower (a small bicep).

### Changed
- A piece's alterations are listed under it in the drawer, with its cutting.
- A new bust adjustment starts with the piece ending at the waist, not past it.

### Fixed
- A bust adjustment is the same when you open it again as when you made it.
- A pattern saved from the app and opened again no longer stops drawing with an error.
- Altered pieces stay altered after you reload or come back from the project view, and their alterations can still be changed or undone.
- Slash and spread opens the edges of the piece at the cut, instead of slanting them.

## 2026-12-12

### Added
- A tab on the rail so you can bring it back when it's mostly off screen.

### Changed
- Tracing uses a new algorithm.
- Nodes on alteration templates have a transparent background.
- The loupe's orientation is scored instead of following the pointer.

### Fixed
- Add seam works on open paths.
- The dart tools now work on pieces whose cutting line is drawn as separate lines, as is common in pieces from PDFs.
