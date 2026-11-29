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

## Text

The app's text is in `messages/en.json`, which started from the original Pattern Projector project's strings (MIT License). It's English only for now.

Original Project: [Pattern Projector](https://github.com/Pattern-Projector/pattern-projector).

Some feature ideas, including the loupe and broadcasting to a second screen, came from [Ed's fork](https://github.com/edwardhorsford/pattern-projector) of the original project.


## Features

### Import
- Stitch a multi-page PDF together (try auto stitch)
- Hide layers or line styles
- Take a photo of a paper pattern on your cutting mat, enhance it to make it cleaner, and fix the scale

### Edit
- Trace a photo of a pattern
- Let the app find the pieces for you automatically
- Make an alteration (slash and spread, or bust adjustment)
- Try auto layout to place your pieces on your fabric and see how much you need

### Project
- Extend your display instead of mirroring to get the full size from your projector
- Try mirroring a piece along the fold, magnifying text, and drawing with the pen tool
