# Changelog

Changes to Pattern Projector, newest first. Each section is the date the changes
reached the web app. The format follows [Keep a Changelog](https://keepachangelog.com),
with dates in place of version numbers.

The iOS and Android apps include their own copy of the web app, so a change
reaches them only when a new app version is released. Add a note under an entry
when that matters.

## [Unreleased]

### Added
- Blend sizes: put a line across a piece for each size, and the piece is that size at the line and passes smoothly from one to the next, with its notches following. Add more lines for more sizes, turn them for a piece cut on the bias, or keep one line to take that size whole.
- Measure shows the length of each line between corners.
- Slash and spread can cut in an L: drag its corner to where the cut turns, and only the part of the piece inside the L turns or slides, as in a broad back or high round back adjustment. The corner settles square when it's close, and the cut turns red if the corner is off the piece.
- Slash and spread has a relief cut: a short second cut from the edge to the main cut, as in narrowing or widening shoulders. The part beyond it turns so its seam stays in line with the seam across the main cut, ready to true.
- Slash and spread has Swap side, to choose which side of the cut moves: the small part you're changing, such as a shoulder tip, instead of the rest of the piece. On an L-shaped cut it moves the part outside the L.
- New size, in the Layers tab: grade the next size down or up from the pattern's sizes, named on from them (36 to 38, XL to XXL, Size 28/30 to Size 32/34). It goes in every piece on a layer of its own, with notches and markings following, and the next size after it can be graded from it. A pattern that tells sizes apart by line style shows its sizes in the Layers tab too, to show and hide, and they get a layer each when one is hidden or a size is added.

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
