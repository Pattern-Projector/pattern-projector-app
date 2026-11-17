export function scrambleSvg(svgString: string): string {
  const parser = new DOMParser();
  const doc = parser.parseFromString(svgString, "image/svg+xml");
  
  // Change text
  const textElements = doc.querySelectorAll("text");
  textElements.forEach((el) => {
    if (el.textContent) {
      el.textContent = el.textContent.replace(/[a-zA-Z0-9]/g, "x");
    }
  });

  const scrambleNum = (match: string) => {
    const num = parseFloat(match);
    // Aggressive scramble: scale and shift heavily
    const scrambledNum = (num * (Math.random() + 0.1)) + (Math.random() - 0.5) * 500;
    return scrambledNum.toFixed(2);
  };

  // Convert images to rects
  const imageElements = doc.querySelectorAll("image");
  imageElements.forEach((el) => {
    const rect = doc.createElementNS("http://www.w3.org/2000/svg", "rect");
    Array.from(el.attributes).forEach((attr) => {
      if (attr.name !== "href" && attr.name !== "xlink:href") {
        rect.setAttribute(attr.name, attr.value);
      }
    });
    rect.setAttribute("fill", "#cccccc");
    el.replaceWith(rect);
  });

  // Scramble paths
  const pathElements = doc.querySelectorAll("path");
  pathElements.forEach((el) => {
    const d = el.getAttribute("d");
    if (d) {
      el.setAttribute("d", d.replace(/-?\d+(\.\d+)?/g, scrambleNum));
    }
  });

  // Scramble lines
  const lineElements = doc.querySelectorAll("line");
  lineElements.forEach((el) => {
    ["x1", "y1", "x2", "y2"].forEach((attr) => {
      const val = el.getAttribute(attr);
      if (val) el.setAttribute(attr, scrambleNum(val));
    });
  });

  // Scramble rects
  const rectElements = doc.querySelectorAll("rect");
  rectElements.forEach((el) => {
    ["x", "y", "width", "height"].forEach((attr) => {
      const val = el.getAttribute(attr);
      if (val) {
        // Ensure width and height are positive
        let newNum = parseFloat(scrambleNum(val));
        if ((attr === "width" || attr === "height") && newNum < 0) {
          newNum = Math.abs(newNum);
        }
        el.setAttribute(attr, newNum.toFixed(2));
      }
    });
  });

  // Scramble circles/ellipses
  const circleElements = doc.querySelectorAll("circle, ellipse");
  circleElements.forEach((el) => {
    ["cx", "cy", "r", "rx", "ry"].forEach((attr) => {
      const val = el.getAttribute(attr);
      if (val) {
        let newNum = parseFloat(scrambleNum(val));
        if ((attr === "r" || attr === "rx" || attr === "ry") && newNum < 0) {
          newNum = Math.abs(newNum);
        }
        el.setAttribute(attr, newNum.toFixed(2));
      }
    });
  });

  // Scramble polygons/polylines
  const polyElements = doc.querySelectorAll("polygon, polyline");
  polyElements.forEach((el) => {
    const points = el.getAttribute("points");
    if (points) {
      el.setAttribute("points", points.replace(/-?\d+(\.\d+)?/g, scrambleNum));
    }
  });

  const serializer = new XMLSerializer();
  return serializer.serializeToString(doc);
}

/** Every page of a PDF as SVG, so each can be scrambled like any other pattern. */
export async function pdfToSvgPages(pdf: Blob): Promise<string[]> {
  const { withDocument } = await import("@/worker/pdf-engine");
  const buffer = await pdf.arrayBuffer();
  return withDocument(buffer, "pdf", async (doc) => {
    const pages: string[] = [];
    for (let i = 0; i < doc.pageCount; i++) {
      pages.push(await doc.renderSvg(i, { enabledLayers: null }));
    }
    return pages;
  });
}

/** Scrambles each page and stacks them top to bottom in one SVG. */
export function scrambleSvgPages(pages: string[]): string {
  if (pages.length === 1) return scrambleSvg(pages[0]);
  const parser = new DOMParser();
  const svgNs = "http://www.w3.org/2000/svg";
  const out = document.implementation.createDocument(svgNs, "svg", null);
  const root = out.documentElement;
  let top = 0;
  let widest = 0;
  for (const page of pages) {
    const pageSvg = parser.parseFromString(scrambleSvg(page), "image/svg+xml").documentElement;
    const box = (pageSvg.getAttribute("viewBox") || "").split(/[\s,]+/).map(parseFloat);
    const width = parseFloat(pageSvg.getAttribute("width") || "") || box[2] || 0;
    const height = parseFloat(pageSvg.getAttribute("height") || "") || box[3] || 0;
    const nested = out.importNode(pageSvg, true) as Element;
    nested.setAttribute("x", "0");
    nested.setAttribute("y", String(top));
    nested.setAttribute("width", String(width));
    nested.setAttribute("height", String(height));
    root.appendChild(nested);
    top += height;
    widest = Math.max(widest, width);
  }
  root.setAttribute("width", String(widest));
  root.setAttribute("height", String(top));
  root.setAttribute("viewBox", `0 0 ${widest} ${top}`);
  return new XMLSerializer().serializeToString(out);
}
