# pattern-projector-core

Fast and accurate pattern projection: stitch, edit, and project sewing patterns.

## License

[MIT](LICENSE) © 2026 Courtney Pattison.

## Credits and Licenses

- **Atkinson Hyperlegible Next**: Created by the Braille Institute of America, Inc. and Applied Design Works, licensed under the [SIL Open Font License 1.1](http://scripts.sil.org/OFL).
- **Phosphor Icons**: Created by Phosphor Icons (Tobias Fried and Helena Zhang), licensed under the [MIT License](https://github.com/phosphor-icons/core/blob/main/LICENSE). The app's icons.
- **Material Symbols Rounded**: Created by Google LLC, licensed under the [Apache License 2.0](https://www.apache.org/licenses/LICENSE-2.0). The pattern symbols in the edit view, and a few icons Phosphor doesn't have.
- **PDF.js**: Created by Mozilla and contributors, licensed under the [Apache License 2.0](https://github.com/mozilla/pdf.js/blob/master/LICENSE). Bundled with its standard fonts, CMaps and wasm decoders (OpenJPEG, JBIG2, QCMS), whose licenses ship in `pdfjs/wasm/`.
- **Paper.js**: Created by Jürg Lehni & Jonathan Puckey, licensed under the [MIT License](https://github.com/paperjs/paper.js/blob/develop/LICENSE.md).
- **jsPDF**: Created by James Hall & contributors, licensed under the [MIT License](https://github.com/parallax/jsPDF/blob/master/LICENSE).
- **svg2pdf.js**: Created by yWorks GmbH & contributors, licensed under the [MIT License](https://github.com/yWorks/svg2pdf.js/blob/master/LICENSE).

## Translations

The translation files located in the `messages/` directory (e.g., `en.json`, `es.json`) are sourced from the original Pattern Projector project. These files are licensed under the MIT License.

Original Project: [Pattern Projector](https://github.com/Pattern-Projector/pattern-projector).


## New Features
- Auto fullscreen option
- MIT license

### Load
- Recently opened patterns

### Import
- Drag with cursor/finger to overlap pages
- Page number button for each page with a menu for inserting pages and shifting rows
- Advanced stitching options for toggling column/row order, top/bottom alignment, independent overlap, and rotating pages
- Remove lines based on line styles
- Adjust font size
- Remove particular lines across page boundaries
- Converts to SVG

### Calibrate
- Input math in width/height boxes e.g. 32-1 will give you 31 in the input box
- Moveable nudge tool
- Grid extends beyond calibration grid

### Project
- Magnify looks like a magnifying glass
- Line thickening only applies to lines (not text), except for image based patterns
- Guideline tool can mirror across a line, save your spot, and length/angle can be input in text boxes
- Add rectangles, lines (that can curve), and text to your pattern to be saved to a file
- Nudge tool for moving by specified amounts (N)
