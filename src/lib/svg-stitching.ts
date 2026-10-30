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

export function stitchSVGs(
  svgs: string[],
  cols: number,
  pageWidthPt: number,
  pageHeightPt: number,
  marginPtX: number,
  marginPtY: number,
  lineDirection: "column" | "row" = "column",
  verticalAlignment: "top" | "bottom" = "top",
  htmlMode: boolean = false,
  lineOffsets: Record<number, number> = {}
): string {
  const rows = Math.ceil(svgs.length / cols);
  const totalW = cols * pageWidthPt - (cols - 1) * marginPtX;
  const totalH = rows * pageHeightPt - (rows - 1) * marginPtY;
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
    const col = i % cols, row = Math.floor(i / cols);

const MIN_SVG_CONTENT_LENGTH = 150;
    
    let finalRow = row;
    if (verticalAlignment === "bottom") {
      let count = 0;
      for (let r = 0; r < rows; r++) {
        const checkIdx = r * cols + col;
        if (checkIdx < svgs.length && svgs[checkIdx] && svgs[checkIdx].length > MIN_SVG_CONTENT_LENGTH) {
          count++;
        }
      }
      const shift = rows - count;
      finalRow = row + shift;
    }

    let xTranslate = col * (pageWidthPt - marginPtX);
    let yTranslate = finalRow * (pageHeightPt - marginPtY);

    if (lineDirection === "column") {
      // lineDirection column means grid flows left-to-right, forming horizontal rows.
      // We shift these rows horizontally.
      xTranslate += lineOffsets[row] || 0;
    } else {
      // lineDirection row means grid flows top-to-bottom, forming vertical columns.
      // We shift these columns vertically.
      yTranslate += lineOffsets[col] || 0;
    }
    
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
