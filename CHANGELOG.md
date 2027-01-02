# Changelog

Changes to Pattern Projector, newest first. Each section is the date the changes
reached the web app. The format follows [Keep a Changelog](https://keepachangelog.com),
with dates in place of version numbers.

The iOS and Android apps include their own copy of the web app, so a change
reaches them only when a new app version is released. Add a note under an entry
when that matters.

## [Unreleased]

### Added

- Add piece in Edit opens the new piece's name for typing, so you can name it right away.
- When stitching a PDF, a row can have its own overlap: tap a page's number and change Overlap row above. Auto sets it for patterns that need it.
- The tummy or seat adjustment now starts as a template you drag to match your piece, so it works on pieces that are sideways or have darts the app misses.
- Change a dart makes a dart deeper, shallower, longer or shorter. Drag New point to change its length.
- Move a dart moves a dart somewhere else, or splits it in two. To fold out gaping where there's no dart, add a dart there, then move it.
- Change a dart, Move a dart and Darts into a seam also work on a dart you mark yourself, when it isn't found on your pattern.
- Contour, in Change a dart, curves a dart's legs to be more fitted, such as under the bust, or looser, such as over a full stomach. Drag Curve to shape them by hand.
- Fit the sleeve cap has marks you drag to match your sleeve, so it works on sleeves with rounded underarms.
- Draw a line to cut on in Choose cut lines, when it isn't found on your pattern.
- Alterations tell you when they can't find a piece's cutting line.
- Switch measurements in Edit between inches and centimetres in the Measure toolbar.
- Opening a recent pattern gets the newest version of its file, so a change you save to Google Drive on your computer shows up on your phone.
- Check for changes, in the menu while projecting, gets a change to the pattern's file without closing the pattern.
- When Auto isn't sure how a PDF's pages go together, it now shows its best guess and asks you to check it, instead of giving up.
- Grade between sizes: press Match corners to show which corner is which on each size, for pieces whose sizes couldn't be matched. New size uses them too.
- Break a line at the points you select, with Break in the Points and Pen toolbars.
- Join two lines by dragging the end of one onto the end of the other.
- Shift-click pieces on the fabric to select several, then move, rotate or flip them together.
- Move the pieces you've selected on the fabric with the arrow keys.
- Use the up and down arrow keys to go through the lists of pieces and fabrics in Edit, opening each one as you go.
- Selecting a piece on the pattern opens it in the list of pieces.
- The fabric's length follows your layout when you fit or move pieces, unless you've typed a length.
- With the rectangle or lasso, Shift-click a line or text to take it out of the selection, or add it.
- Dragging a rectangle or lasso to the edge of the screen moves the pattern along, so you can keep selecting.
- Add piece puts the lines and text you've selected into the new piece.
- When rotating the pattern in Project, hold Shift to turn it 10° at a time, or Option (Alt on Windows) for 0.1°.
- In the iOS and Android apps, Project from is there while calibrating and tells you how to connect your projector.
- When an alteration can't find a piece's cutting line, or may have the wrong one, you can press Clean up there, then carry on with the alteration.
- An L-shaped cut in Slash and spread can pivot at its corner, not only at the edge.
- Slash and spread shows the type of cut you've chosen in its toolbar, with Relief cut beside it, in place of More.
- Edit's Undo, Redo, Save and Pieces buttons now stay in one bar, with no zoom buttons on phones, and Pieces opens and closes the list under it.

### Fixed

- On a phone, choosing an alteration closes the list of pieces, so you can see the piece you're altering.
- On a touch screen, you can slide a toolbar from anywhere on it, including the cm/in menu, and sliding over − and + no longer changes the number.
- On a phone or tablet, a toolbar you've slid along stays where it is when you type a number.
- Dragging a point of an alteration's template no longer moves points you've already placed.
- In Move a dart, there's a mark to drag from the start that moves the dart.
- A dart that's too deep or too long for a piece is made as big as fits, with a note, instead of changing the piece's shape.
- Fish-eye darts are simpler: Rest goes on is gone, so a dart that crosses a seam only changes the piece you're altering.
- A bust adjustment with no darts adds the whole amount at the bust, then curves back in to the waist.
- A bust adjustment with a side dart adds the whole amount above the dart as well as below it, and makes the dart the right size to match.
- Keep cap height, in the bicep adjustment, now works on every size and on more sleeves, and the notches stay on the cap.
- A small bust adjustment with a waist dart no longer makes the waist smaller.
- A bust adjustment with a waist dart keeps the waist the same length once the dart's sewn.
- A bust adjustment with only a waist dart takes the side seam in to keep the waist the same, and shades what's spread and overlapped.
- A bust adjustment with a waist dart now starts from the pattern's own dart, and a front with no dart only gets the width you add.
- A bust adjustment with only a waist dart changes the dart by the amount you enter, instead of several times that.
- A princess seam's two templates in the bust adjustment each have buttons to move, rotate and flip them.
- Setting a bust adjustment back to 0 puts every mark back where it was.
- A princess seam bust adjustment changes the centre front in the right place when its pieces aren't the same way up on the pattern.
- A princess seam bust adjustment changes every size on the pattern, not just the largest.
- A princess seam full bust adjustment on a dress curves the side seam at the waist instead of leaving a sharp corner.
- A princess seam full bust adjustment on a dress keeps the side seam the same length, so it still matches the back.
- Notches and marks along the side seam move in with it in a princess seam full bust adjustment.
- A princess seam small bust adjustment makes both panel seams shorter by the same amount, so they still match.
- A princess seam bust adjustment changes sizes that are drawn in several lines or share an edge.
- A princess seam bust adjustment leaves hidden sizes where they are.
- Every size is found on a piece where the hem and centre front are each drawn only once.
- A dotted size no longer turns into two sizes on patterns that draw the largest and smallest sizes the same way.
- Notches along the panel seam stay with their own size in a princess seam small bust adjustment.
- Alterations find a piece's cutting line on patterns that have each line drawn more than once.
- On those patterns, a dart or other alteration no longer leaves the old seam showing.
- Editing, undoing and saving are much faster when your pieces are laid out on fabric.
- Undo keeps going back past a split, instead of getting stuck.
- After Save a copy, you carry on in the copy, and the warning that the file was changed elsewhere goes away.
- Saving no longer says a file was changed elsewhere when it was only changed in the app.
- Projecting a fabric no longer shows parts of other pieces beside it.
- A piece you move past the fabric's edge in Project shows its lines while you drag it, not only its box.
- Fit on fabric no longer puts pieces on top of each other when a pattern has several sizes drawn together or in dashed lines.
- Patterns saved from the iOS and Android apps keep .svg at the end of their name, and Save updates a file that's missing it instead of making a second copy.
- Auto lays out more patterns' pages correctly, such as ones with several small patterns in one PDF, and asks you to check when pages might not line up, instead of saying nothing.
- Lines, rectangles and text you draw in Project stay where you drew them when you go to Edit, and are still there when you come back.
- With a 2nd window, a small Zoomed button takes you back to where you were, instead of a warning across the pattern.
- With a 2nd window, Reset puts the calibration corners back to where they started.
- The projector window's Enter full screen button goes away however you go full screen.
- The tummy or seat adjustment works when two darts are put on the same dart: they count as one.
- Alterations do as much as they can and tell you what's different, instead of refusing: slash and spread, darts, fish-eye darts, the tummy or seat adjustment and Fit the sleeve cap.
- Altering a piece with several sizes on it no longer mixes up the sizes' lines.
- Choosing a grainline or fold line only offers the lines you can see, not ones on sizes or layers that are hidden.
- Projecting starts with checking your calibration every time you open a pattern, not only the first. Switching between Edit and Project doesn't ask again.
- While calibrating, the width and height boxes always stay on screen, even when the grid's edges don't.
- Move the whole calibration grid from anywhere on the screen: click to select it, then drag.
- While calibrating, Tab goes round the corners, or between the width and height. Press Enter or Escape to move on.
- Double-clicking a button or a number box no longer brings up the nudge pad.
- Switching between inches and centimetres while calibrating, or for your fabric, keeps the numbers you typed.
- The app can be used from the keyboard throughout: Tab no longer gets stuck or loses its place, menus and lists use the arrow keys, and Escape closes menus and dialogs.
- Dragging a template or a mark in an alteration keeps up with your finger on phones, and the app no longer freezes when you let go.
- Dragging a mark in an alteration no longer stops when your finger crosses a panel.
- Split finds more of the pieces, each with all its sizes, on patterns with a layer for each size.
- Split keeps all of a piece's sizes together when they're told apart only by their dashes, instead of making each size a piece.
- Splitting with some sizes hidden keeps every size with its piece, instead of leaving lines in Leftovers.
- A size is no longer cut short, or left out, on pieces with several necklines drawn close together.
- The fold line can be found and selected on more pieces, and you can select any straight line as the fold, with all of them highlighted to choose from.
- While choosing a grainline or fold line, the line under your pointer stands out, so you can see which one you'll get.
- Split no longer takes a hem or a line to cut at as the grainline on some patterns with several sizes.
- The fold line's bracket is drawn inside the piece, in the same place as the pattern's own.
- Choose cut lines finds dashed lines that turn a corner, like a cropped hem, on more sizes.
- Darts, the tummy or seat, bicep and sleeve cap adjustments, and seams work on pieces whose lines are all drawn as one shape.
- The flip buttons above a piece on the fabric flip that piece, not the pattern.
- Fit on fabric keeps pieces on grain, right on the fold and off each other on more patterns.
- Fit on fabric no longer leaves off a piece that's nearly as wide as the fabric.
- With a nap, Fit on fabric keeps every piece the same way up.
- Hiding a piece or its layers hides its grainline too.
- The pieces that need review on a fabric no longer include hidden ones.
- Folding or unfolding the fabric, or changing how many to cut, keeps pairs as one left and one right.
- If a pattern's file was changed on another device, the iOS and Android apps ask before saving over it.
- Picking a pattern's file again asks before replacing changes you haven't saved to it.
- Shortening or overlapping a piece leaves one smooth seam where the parts meet.
- Seams are smoothed the same way after shortening, bicep, tummy or seat, and dart changes, and corners stay sharp.
- L-shaped cuts can be applied on more patterns, and relief cuts and several cuts start in the right place on them.
- Labels and notches move with their part of the piece when you slash and spread it.
- A bust adjustment changes every size, and moves labels and notches with their part of the piece.
- A bust adjustment with no darts is cut at the neckline, shoulder and middle of the armscye, and no longer at the upper armscye.
- Clean up is much faster on patterns with a lot of dashed lines.
- The dart tools find darts with slightly curved legs, both ends of a fish-eye dart, and darts whose legs stop just short of the point. They no longer take a zigzag or part of a number for a dart.
- Clean up redraws wide darts, and darts with a circle at the point.
- Auto stitch works on more patterns: ones with many pages of instructions, a place like A1 printed on each page, or pages trimmed to slightly different sizes.
- Sizes drawn in dashed lines are found on more patterns, and a piece whose sizes get wider as they get shorter is no longer taken for two pieces.
- Sizes are found when the largest and smallest are drawn in the same solid line, and when their shared edge has gaps in it or runs over more than one page. A half-size picture of the pattern is no longer taken for its pieces.
- A dart whose lines don't quite meet at the wide end is no longer taken for a pattern piece.
- Notches drawn as part of the cutting line keep their shape when you blend between sizes.
- Corners of dashed lines are no longer taken for notches when you blend sizes or add a new size.
- Sizes are found on more patterns: ones with sizes A, B, C and on past K, or AA before A, ones with a dash after the size, like "XS-", and ones with a word before it in any language, like "EU38" or "Taille 38".
- After you add a seam or a dart, the app keeps the right cutting line on pieces drawn as separate lines, so the next alteration and laying out follow it.
- Splitting into pieces no longer shows red dots on the pattern. Red marks only show in Clean up.
- Select all of a style in Edit tells dashed lines apart by their dashes, and picks the line closest to where you click.
- A piece's grainline is highlighted in yellow, so it stands out from what's selected.
- Turning on Text or Stamps in Edit no longer highlights the piece you're on.
- Rename is at the top of a piece's menu.
- The Split pieces button is at the start of the toolbar when you split a pattern.
- The Magnify button and your cursor show when the magnifier is over the button, so you can always turn it off.
- The Layers & Pieces toolbar in Project stays where you slid it when you show or hide layers and pieces, or hold a size.
- A line you draw on a fabric in Project stays in its place on the fabric, in Edit and back in Project.
- The magnifier no longer makes the screen flash when the projection is warped a lot.
- Opening an alteration and pressing Apply without changing anything leaves the piece exactly as it was.
- On a phone or tablet, a tip says you can hold a size to see only that one.
- On a phone or tablet, the menu to change a piece's name no longer closes as soon as it opens, and opens beside the name instead of over it.
- Tapping a line of a piece in Edit opens the piece in the list, as tapping inside it does.
- New size works on more patterns that draw the smallest and largest sizes with the same line, and you can pick both yourself.
- Hold a size in the Layers tab in Edit to show only that size, as in Project.
- Pressing Undo after hiding a size in Edit no longer makes the sizes disappear from the Layers tab.
- A new dart on a pattern with several sizes in one colour no longer joins two sizes' cutting lines together.
- Shortening a narrow piece no longer leaves a bit of line sticking out at its corner.
- On a phone, the calibration width and height boxes no longer cover each other's buttons.

## 2026-12-28

### Added

- Clean up, in the Pieces tab, redraws each piece's outline as one solid line. Check the new outlines on the pattern, then press Apply.
- While cleaning up, open a piece to see its sizes. Select one, or tap its line, to fix its points.
- Red marks what to check in a new outline, with a label that says why.
- Clean up also redraws darts, with legs that meet at the point and end on the outline.
- An unfinished Clean up is saved with your pattern.
- If sizes don't line up when you grade or blend them, you're offered Clean up.
- If a size's outline doesn't close, Clean up works it out from the sizes next to it.
- Clean up reads lines whose dashes are drawn as separate shapes, so New size works on them after.
- Show a different size on each piece in Project: choose the piece beside the layers, then its size. In Edit, the menu is in the Layers tab.
- Hold a size in Project to show only that size.
- With pieces unlocked in Project, picking a piece on the pattern also chooses it beside the layers.
- If New size missed one of the pattern's sizes, add it with Add a missed size in the New size menu.
- If splitting into pieces picks the wrong names, choose other names from the new Names menu, or select a piece's name on the pattern.
- To change one piece's name before splitting, tap its label, then choose another name or type one.
- Drag a piece by its grip in the Pieces tab to change its place in the list. Project lists the pieces in the same order.
- Lengthen or shorten starts on the piece's printed lengthen or shorten line. Select any other line across the piece to use that one.
- Choose cut lines, in Add alteration, trims a piece printed with several places to cut, like a higher leg or a shorter length. Select a line to cut on, on every size at once, and press Swap side to keep the other part. Keep as another piece starts a second version from the whole piece, which you can cut on other lines or keep whole. Afterwards, you can match the lines on the piece it's sewn to. After Split, a message tells you when a piece has lines labelled "cut here".
- In Edit, press 1 to see the pattern at 100%.
- A link can open a pattern: add ?open= and the file's web address to the app's address. You're asked before it downloads, and the file's site has to allow it.

### Fixed

- Edit's drawer stays where you drag it, instead of snapping to the side.
- Tapping the grip at the top of Edit's drawer now collapses it upward to its header, and tapping again expands it.
- The nudge amount in Project now reads mixed fractions like 1 1/2 correctly.
- Splitting into pieces no longer names every piece after the pattern's title on many patterns.
- Small pieces with their names in smaller text, like straps, get the right name more often when splitting.
- New size finds more of the sizes in patterns without size layers whose lines are dashed.
- When you pick many sizes by their lines, the Use button stays on the screen.
- When no sizes are found, the Layers tab says why. Press Copy details to send what was found when you ask for help.
- When a line can't be picked as a size because its dashes are separate shapes, New size now says so and offers Clean up.
- New size no longer makes a size with the wrong step when some of the pattern's sizes weren't found. It highlights the lines it missed instead.
- After you pick a line of each size for New size, it says how many were found and highlights the rest.
- Lines that are hidden in a PDF no longer show up as extra or double lines in Edit.
- Notches and other shapes filled with dots or stripes keep their outlines in Edit.
- Sizes drawn in dashes that look alike each get their own layer, instead of two sharing one.
- Lengthen or shorten now starts on the printed line on more pieces that have several sizes.

## 2026-12-26

### Added

- New size works on more patterns that have a line style for each size instead of layers. If the sizes aren't found, or the wrong lines are, tap a line of each size to show which they are.
- Add a seam can split a piece down or across its centre with one tap: press Centre V or Centre H.
- Add a seam shows how far the seam is from the piece's edges. Type a distance in the toolbar to move the seam, or select a distance on the pattern to type that one.
- Add a seam also shows the distance as a percentage you can type, like 50% or 33.33%, and one in/cm menu changes the distance and the seam allowance.
- Alterations with a seam allowance have one in/cm menu for all their measurements.
- The ends of a seam settle on corners, notches, the middle of an edge and the centre of the piece as you drag them, and level or upright with each other.
- Measure has a Keep showing button. With it on, measurements stay on the pattern while you use the other tools, and each new one is added to the rest. Line lengths stay too, and update as you alter a piece.
- With several measurements, select one to move or delete it, or press Clear all.
- Measurements follow the piece they're on. Move, turn, flip, reshape or alter it, and each one moves with it and shows its new length. One is faint if what it measured is gone, and hidden while its piece is hidden.

### Fixed

- The toolbar in Edit stays in one row, so more of the pattern shows on a phone. Drag it sideways to reach the rest.
- Sizes drawn in different dashes are found on more patterns.
- When one piece is drawn over another, like a side panel on a front, both are found in more sizes.
- Sizes and pieces that share most of their edge with a bigger one are no longer missed.
- A piece with a line down its centre is found whole in every size, not just half of it.
- Auto stitch finds the page overlap on more patterns with many sizes.
- Long straight pieces that come in pairs, like facings, are now found.
- Pieces with notches drawn in dashed lines are found whole in more sizes.
- Showing or hiding a layer no longer takes up an Undo.
- Sizes that get layers of their own are named after the layer they came from, like "Dress / Size 1".
- Patterns whose pages are a little out of line no longer show lines and labels two or three times in Edit.
- Opening Edit no longer shows an error on patterns with a great many lines, or lines that cross each other a great many times.
- Drawing, moving points and calibrating with an Apple Pencil keep up with it, as they do with a finger.
- Dragging a piece quickly in Edit no longer leaves bits of its old outline behind.
- While importing a pattern with overlapping pages that run down the columns, the gap after the first column is no longer wider than the rest.
- Grading between sizes no longer leaves a dart with one leg from one size and the other leg graded, on patterns where the legs stop short of each other at the tip.
- Grading between sizes no longer stops at the lengthen or shorten line on some pieces.

## 2026-12-22

### Added

- Grading between sizes grades darts and other lines drawn to the edge of the piece too, so they meet the new seam.
- When grading between sizes, you can drag a size line past another, for a bigger waist and smaller hip.

### Fixed

- Grading between sizes, and making a new size, work when one size has clipped corners and another has square ones.
- Grading between sizes works on more pieces with darts, and between sizes that are further apart.
- Grading between sizes no longer leaves out one leg of a dart.
- Renaming a piece no longer sometimes shows an error.

## 2026-12-21

### Added

- About shows when the app was last updated. On first open, a note says this version is still in testing and the stable one is at www.patternprojector.com.
- The Edit and Project tabs are hidden while you calibrate, until you save.

### Fixed

- Repeating a lengthen or shorten on another piece puts it in the right place, on the matching printed lengthen line if there is one. Before, it could land too high or off the piece.
- Opening a pattern in Project no longer closes the tab in Firefox on Android.
- Seam allowance goes all the way round pieces from print-at-home PDFs, not just the part you tapped.
- Seam allowance at a dart cut out of a piece now meets in a neat point.
- Tracing with an Apple stylus no longer lags.
- Show original works on pieces with a white or coloured background.

## 2026-12-20

### Added

- If the screen has changed since you last saved your calibration (another window size, full screen, turned or zoomed) and you press Save calibration without moving a corner, you're asked to check the corners first.

### Fixed

- Fit on fabric no longer stops with an error on some saved patterns with a grainline.
- On touch screens, Add alteration stays open instead of flashing and closing.
- Calibration corners stay where you set them when the window changes size or the screen turns, so the grid can't be stretched by it. If a corner ends up off screen, turn back or press Reset.


## 2026-12-19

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
