# Changelog

Changes to Pattern Projector, newest first. Each section is the date the changes
reached the web app. The format follows [Keep a Changelog](https://keepachangelog.com),
with dates in place of version numbers.

The iOS and Android apps include their own copy of the web app, so a change
reaches them only when a new app version is released. Add a note under an entry
when that matters.

## [Unreleased]

### Fixed

- Opening a pattern in Project no longer closes the tab in Firefox on Android. While a pattern loads, it's no longer also drawn as a full-size copy that used up the phone's graphics memory. Patterns are drawn smaller there too, and if the phone still runs short, the pattern is shown a simpler way instead of failing.

## 2026-12-21

### Added

- About shows when the app was last updated. The first time you open the app, a note says this new version is still in testing and that the stable version is still at www.patternprojector.com.
- While you calibrate, the Edit and Project tabs are hidden until you save the calibration.

### Fixed

- Seam allowance goes all round pieces from print-at-home PDFs, where each page drew its own part of the outline. Before, it went on only the part you tapped.
- Seam allowance at a dart cut out of a piece meets in a point where the two sides cross, instead of crossing over and sticking out past the dart's tip.
- Tracing with an Apple stylus no longer lags.
- Show original shows the piece as it was on pieces with a white or coloured background, as many PDF patterns have. Before, the background could hide it. 

## 2016-12-20

### Added

- If the screen has changed since you last saved your calibration (another window size, full screen, turned or zoomed) and you press Save calibration without moving a corner, you're asked to check the corners first.

### Fixed

- Fit on fabric no longer stops with an error on some saved patterns with a grainline.
- On touch screens, Add alteration stays open instead of flashing and closing.
- Calibration corners stay where you set them when the window changes size or the screen turns, so the grid can't be stretched by it. If a corner ends up off screen, turn back or press Reset.


## 2016-12-19

### Added
- Grade between sizes on one piece, like a smaller waist and bigger hip.
- Make a new size up or down from the sizes on your pattern.
- Add, deepen and move darts, add fish-eye darts, or turn darts into a princess seam or yoke.
- Tummy and seat adjustment.
- Fit a sleeve cap to a changed armhole.
- Slash and spread can do L-shaped cuts, relief cuts and several cuts at once.
- Repeat a lengthen, shorten or size blend on another piece.
- All alterations are in one panel, with icons.
- Measure shows the length of each line between corners.
- The calibration grid size shows in large type on a second screen, so you can read it in a photo.

### Fixed
- Inches and cm are now a dropdown, so you don't switch by accident.
- Bust adjustments get the waist right and keep your darts.
- Slash and spread no longer tears or distorts pieces.
- Added seams get seam allowance on every size.
- Cancel and Undo put a piece back how it was.
- You can move, turn or flip several selected lines at once.
- Toolbars and menus work better on small screens.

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
