# Pattern Projector

An app for sewing with a projector. Import a pattern, get it to fit, and project it onto your fabric to cut.

Use it at [app.patternprojector.com](https://app.patternprojector.com). This version is still in testing. The stable one is at [www.patternprojector.com](https://www.patternprojector.com).

![A dress pattern in several sizes open in Edit, with the front bodice, back bodice, sleeve and skirt pieces, the drawing tools on the left, and the Pieces panel offering to split them up.](marketing/shots/screenshot.png)

## Why I make this

I make this for myself. When I run into something I can't do with a pattern, I add it to the app.

I want to be able to sew any pattern I take a fancy to. That might be one from a magazine that has to be traced, a free one that doesn't come in my size, or a PDF that's badly formatted. I also want to do it all in one place, without going to another app to fix the file first.

It's made for sewing. It isn't a general vector editor or projection tool, though I do use it for murals, foam crafts and holiday signs. When there's a choice to make, sewing comes first. The point is to get to the sewing, not fuss with software.

## Features

### Import

- Open PDFs, SVGs and photos.
- Stitch the pages of a print-at-home PDF together, by hand or with auto stitch.
- Hide layers or line styles you don't need.
- Take a photo of a paper pattern on your cutting mat, clean it up and fix the scale.

### Edit

- Split a pattern into its pieces, or trace them from a photo.
- Make a size the pattern doesn't come in, or grade between sizes on one piece.
- Lengthen or shorten, slash and spread, and adjust the bust, bicep, tummy or seat.
- Add and move darts, add seams and seam allowance, and fit a sleeve cap.
- Lay the pieces out on your fabric and see how much you need.

### Project

- Calibrate your projector to your cutting mat, so pieces are the right size.
- Show a different size on each piece.
- Mirror a piece along the fold, magnify text and draw on the pattern.

Your patterns stay on your device.

## Running it yourself

You need Node 22.

```bash
npm ci
npm run dev
```

See [CONTRIBUTING.md](CONTRIBUTING.md) if you'd like to help, report a bug or share an idea.

## Credits

- **Atkinson Hyperlegible Next**: Created by the Braille Institute of America, Inc. and Applied Design Works, licensed under the [SIL Open Font License 1.1](http://scripts.sil.org/OFL).
- **Phosphor Icons**: Created by Phosphor Icons (Tobias Fried and Helena Zhang), licensed under the [MIT License](https://github.com/phosphor-icons/core/blob/main/LICENSE). The app's icons.
- **Material Symbols Rounded**: Created by Google LLC, licensed under the [Apache License 2.0](https://www.apache.org/licenses/LICENSE-2.0). The pattern symbols in the edit view, and a few icons Phosphor doesn't have.
- **PDF.js**: Created by Mozilla and contributors, licensed under the [Apache License 2.0](https://github.com/mozilla/pdf.js/blob/master/LICENSE). Bundled with its standard fonts, CMaps and wasm decoders (OpenJPEG, JBIG2, QCMS), whose licenses ship in `pdfjs/wasm/`.
- **Paper.js**: Created by Jürg Lehni & Jonathan Puckey, licensed under the [MIT License](https://github.com/paperjs/paper.js/blob/develop/LICENSE.md).
- **jsPDF**: Created by James Hall & contributors, licensed under the [MIT License](https://github.com/parallax/jsPDF/blob/master/LICENSE).
- **svg2pdf.js**: Created by yWorks GmbH & contributors, licensed under the [MIT License](https://github.com/yWorks/svg2pdf.js/blob/master/LICENSE).

The app's text is in `messages/en.json`, which started from the original [Pattern Projector](https://github.com/Pattern-Projector/pattern-projector) project's strings (MIT License). It's English only for now.

Some feature ideas, including the loupe and broadcasting to a second screen, came from [Ed's fork](https://github.com/edwardhorsford/pattern-projector) of the original project.

## License

[MIT](LICENSE) © 2026 Courtney Pattison.
