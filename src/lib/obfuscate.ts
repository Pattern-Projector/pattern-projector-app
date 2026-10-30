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
