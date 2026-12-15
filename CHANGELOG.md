# Changelog

Changes to Pattern Projector, newest first. Each section is the date the changes
reached the web app. The format follows [Keep a Changelog](https://keepachangelog.com),
with dates in place of version numbers.

The iOS and Android apps include their own copy of the web app, so a change
reaches them only when a new app version is released. Add a note under an entry
when that matters.

## [Unreleased]

### Added
- Blend sizes: pick a size for your bust, waist and hip, then redraw a piece to pass smoothly from one size to the next down its length, with its notches following. A piece can also take one measurement's size whole, like a sleeve.
- Measure shows the length of each line between corners.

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
