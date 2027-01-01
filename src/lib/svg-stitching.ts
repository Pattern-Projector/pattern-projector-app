export function stripSVGTags(svg: string): string {
  if (typeof DOMParser !== 'undefined' && typeof XMLSerializer !== 'undefined') {
    try {
      const parser = new DOMParser();
      const doc = parser.parseFromString(svg, "image/svg+xml");
      const root = doc.documentElement;
      if (root.tagName.toLowerCase() !== "svg") return svg;
      
      let innerContent = "";
      const serializer = new XMLSerializer();
      for (let i = 0; i < root.childNodes.length; i++) {
        innerContent += serializer.serializeToString(root.childNodes[i]);
      }
      return innerContent;
    } catch (e) {
      console.error("DOMParser error in stripSVGTags", e);
    }
  }
  // fallback if DOMParser fails or is unavailable
  const startMatch = svg.match(/<svg[^>]*>/);
  const endMatch = svg.lastIndexOf("</svg>");
  if (startMatch && endMatch !== -1) {
    return svg.substring(startMatch[0].length, endMatch);
  }
  return svg.replace(/<\/?svg[^>]*>/g, "");
}

/** The pages and spacing of a stitched layout, in points. */
interface LayoutSpacing {
  /** How many pages there are, blanks included. */
  count: number;
  lineCount: number;
  lineDirection: "column" | "row";
  pageWidth: number;
  pageHeight: number;
  marginX: number;
  marginY: number;
  /** How far a line (a row, or a column when pages run down) overlaps the one before it, where that isn't the usual margin. */
  lineOverlaps?: Record<number, number>;
}

/** Where each line of pages starts, down for rows and across for columns, and how big the whole layout is. The first line is at 0. */
export function layoutLines({ count, lineCount, lineDirection, pageWidth, pageHeight, marginX, marginY, lineOverlaps }: LayoutSpacing) {
  const perLine = Math.max(1, lineCount);
  const across = lineDirection !== "row";
  const [size, margin] = across ? [pageHeight, marginY] : [pageWidth, marginX];
  const starts = [0];
  for (let line = 1; line < Math.ceil(count / perLine); line++) starts.push(starts[line - 1] + size - (lineOverlaps?.[line] ?? margin));
  const along = across ? perLine * pageWidth - (perLine - 1) * marginX : perLine * pageHeight - (perLine - 1) * marginY;
  const lines = count > 0 ? starts[starts.length - 1] + size : 0;
  return { starts, width: across ? along : lines, height: across ? lines : along };
}

/** Where each page goes, in points from the layout's top left. With "bottom" alignment the first row is at the bottom. `lineOffsets` moves a line along its own direction. */
export function pagePlaces(spacing: LayoutSpacing, verticalAlignment: string = "top", lineOffsets: Record<number, number> = {}): { x: number; y: number }[] {
  const { count, pageWidth, pageHeight, marginX, marginY } = spacing;
  const perLine = Math.max(1, spacing.lineCount);
  const { starts, height } = layoutLines(spacing);
  return Array.from({ length: count }, (_, i) => {
    const line = Math.floor(i / perLine), place = i % perLine, offset = lineOffsets[line] || 0;
    const across = spacing.lineDirection !== "row";
    const down = across ? starts[line] : place * (pageHeight - marginY);
    const y = verticalAlignment === "bottom" ? height - pageHeight - down : down;
    return across ? { x: place * (pageWidth - marginX) + offset, y } : { x: starts[line], y: y + offset };
  });
}

/**
 * Lays the pages out as one SVG. `lineCount` is pages per row when `lineDirection` is "column"
 * (pages run across), pages per column when it's "row" (pages run down). With "bottom"
 * alignment the first row is at the bottom. Sizes and margins are in points.
 */
export function stitchSVGs(
  svgs: string[],
  lineCount: number,
  pageWidthPt: number,
  pageHeightPt: number,
  marginPtX: number,
  marginPtY: number,
  lineDirection: "column" | "row" = "column",
  verticalAlignment: "top" | "bottom" = "top",
  htmlMode: boolean = false,
  lineOffsets: Record<number, number> = {},
  lineOverlaps: Record<number, number> = {}
): string {
  const spacing: LayoutSpacing = {
    count: svgs.length, lineCount, lineDirection, pageWidth: pageWidthPt, pageHeight: pageHeightPt, marginX: marginPtX, marginY: marginPtY, lineOverlaps,
  };
  const { width: totalW, height: totalH } = layoutLines(spacing);
  const places = pagePlaces(spacing, verticalAlignment, lineOffsets);
  const defs: string[] = [];
  const pieces: string[] = [];

  const namespaces = new Map<string, string>();
  // Default xlink namespace
  namespaces.set("xmlns:xlink", "http://www.w3.org/1999/xlink");

  const hasDOMParser = typeof DOMParser !== 'undefined' && typeof XMLSerializer !== 'undefined';
  const parser = hasDOMParser ? new DOMParser() : null;
  const serializer = hasDOMParser ? new XMLSerializer() : null;

  for (let i = 0; i < svgs.length; i++) {
    const svg = svgs[i];
    const { x: xTranslate, y: yTranslate } = places[i];

    let usedDOMParser = false;
    if (hasDOMParser && parser && serializer) {
      try {
        const doc = parser.parseFromString(svg, "image/svg+xml");
        const root = doc.documentElement;
        
        if (root && root.tagName.toLowerCase() === "svg") {
          // Extract any custom namespace attributes
          for (let j = 0; j < root.attributes.length; j++) {
            const attr = root.attributes[j];
            if (attr.name.startsWith("xmlns:")) {
              namespaces.set(attr.name, attr.value);
            }
          }
          
          let innerContent = "";
          for (let j = 0; j < root.childNodes.length; j++) {
            innerContent += serializer.serializeToString(root.childNodes[j]);
          }
          
          let originalViewBox = root.getAttribute("viewBox");
          if (!originalViewBox) {
             const wAttr = root.getAttribute("width");
             const hAttr = root.getAttribute("height");
             const wNum = wAttr ? parseFloat(wAttr) : pageWidthPt;
             const hNum = hAttr ? parseFloat(hAttr) : pageHeightPt;
             originalViewBox = `0 0 ${wNum || pageWidthPt} ${hNum || pageHeightPt}`;
          }
          
          pieces.push(`<svg class="pattern-page" data-x="${xTranslate}" data-y="${yTranslate}" data-w="${pageWidthPt}" data-h="${pageHeightPt}" x="${xTranslate}" y="${yTranslate}" width="${pageWidthPt}" height="${pageHeightPt}" viewBox="${originalViewBox}">${innerContent}</svg>`);
          usedDOMParser = true;
        }
      } catch (e) {
        console.error("DOMParser error in stitchSVGs", e);
      }
    }
    
    if (!usedDOMParser) {
      // Fallback
      const svgTagMatch = svg.match(/<svg([^>]*)>/i);
      let originalViewBox = `0 0 ${pageWidthPt} ${pageHeightPt}`;
      if (svgTagMatch) {
        const attrStr = svgTagMatch[1];
        const viewBoxMatch = attrStr.match(/viewBox="([^"]+)"/i);
        if (viewBoxMatch) {
          originalViewBox = viewBoxMatch[1];
        } else {
          const wMatch = attrStr.match(/width="([^"]+)"/i);
          const hMatch = attrStr.match(/height="([^"]+)"/i);
          const wNum = wMatch ? parseFloat(wMatch[1]) : pageWidthPt;
          const hNum = hMatch ? parseFloat(hMatch[1]) : pageHeightPt;
          originalViewBox = `0 0 ${wNum || pageWidthPt} ${hNum || pageHeightPt}`;
        }
        const attrRegex = /(xmlns:[a-zA-Z0-9_-]+)="([^"]+)"/g;
        let match;
        while ((match = attrRegex.exec(attrStr)) !== null) {
          namespaces.set(match[1], match[2]);
        }
      }
      
      const inner = stripSVGTags(svg);
      pieces.push(`<svg class="pattern-page" data-x="${xTranslate}" data-y="${yTranslate}" data-w="${pageWidthPt}" data-h="${pageHeightPt}" x="${xTranslate}" y="${yTranslate}" width="${pageWidthPt}" height="${pageHeightPt}" viewBox="${originalViewBox}">${inner}</svg>`);
    }
  }

  let nsString = "";
  namespaces.forEach((value, key) => {
    nsString += `${key}="${value}" `;
  });
  
  const widthAttr = htmlMode ? 'width="100%"' : `width="${totalW / 72}in"`;
  const heightAttr = htmlMode ? 'height="100%"' : `height="${totalH / 72}in"`;
  return `<svg xmlns="http://www.w3.org/2000/svg" ${nsString.trim()} ${widthAttr} ${heightAttr} viewBox="0 0 ${totalW} ${totalH}"><defs>${defs.join("")}</defs>${pieces.join("")}</svg>`;
}
