export const getFirstCoord = (attrValue: string | null | undefined): number | null => {
  if (!attrValue) return null;
  const firstPart = attrValue.trim().split(/\s+/)[0];
  const val = parseFloat(firstPart);
  return isNaN(val) ? null : val;
};

export const getMatrixTranslation = (transformStr: string | null): { x: number, y: number } | null => {
  if (!transformStr) return null;
  let match = transformStr.match(/matrix\(([^)]+)\)/);
  if (match) {
    const parts = match[1].split(/[\s,]+/).map(parseFloat);
    if (parts.length === 6) return { x: parts[4], y: parts[5] };
  }
  match = transformStr.match(/translate\(([^)]+)\)/);
  if (match) {
    const parts = match[1].split(/[\s,]+/).map(parseFloat);
    if (parts.length >= 1) return { x: parts[0], y: parts[1] || 0 };
  }
  return null;
};

export const setMatrixTranslationX = (transformStr: string, newX: number): string => {
  if (transformStr.includes("matrix")) {
    return transformStr.replace(/matrix\(([^)]+)\)/, (fullMatch, matrixContent) => {
      const parts = matrixContent.split(/[\s,]+/).map(parseFloat);
      if (parts.length === 6) {
        parts[4] = newX;
        return `matrix(${parts.join(",")})`;
      }
      return fullMatch;
    });
  } else if (transformStr.includes("translate")) {
    return transformStr.replace(/translate\(([^)]+)\)/, (fullMatch, translateContent) => {
      const parts = translateContent.split(/[\s,]+/).map(parseFloat);
      if (parts.length >= 1) {
        parts[0] = newX;
        return `translate(${parts.join(",")})`;
      }
      return fullMatch;
    });
  }
  return transformStr;
};

export const setMatrixTranslationY = (transformStr: string, newY: number): string => {
  if (transformStr.includes("matrix")) {
    return transformStr.replace(/matrix\(([^)]+)\)/, (fullMatch, matrixContent) => {
      const parts = matrixContent.split(/[\s,]+/).map(parseFloat);
      if (parts.length === 6) {
        parts[5] = newY;
        return `matrix(${parts.join(",")})`;
      }
      return fullMatch;
    });
  } else if (transformStr.includes("translate")) {
    return transformStr.replace(/translate\(([^)]+)\)/, (fullMatch, translateContent) => {
      const parts = translateContent.split(/[\s,]+/).map(parseFloat);
      if (parts.length === 1) {
        return `translate(${parts[0]},${newY})`;
      } else if (parts.length >= 2) {
        parts[1] = newY;
        return `translate(${parts.join(",")})`;
      }
      return fullMatch;
    });
  }
  return transformStr;
};

export const helperReset = (svgEl: Element) => {
  if (svgEl.getAttribute("data-original-x")) svgEl.setAttribute("x", svgEl.getAttribute("data-original-x")!);
  if (svgEl.getAttribute("data-original-dx")) svgEl.setAttribute("dx", svgEl.getAttribute("data-original-dx")!);
  if (svgEl.getAttribute("data-original-y")) svgEl.setAttribute("y", svgEl.getAttribute("data-original-y")!);
  if (svgEl.getAttribute("data-original-dy")) svgEl.setAttribute("dy", svgEl.getAttribute("data-original-dy")!);
  if (svgEl.hasAttribute("data-original-transform")) svgEl.setAttribute("transform", svgEl.getAttribute("data-original-transform") || "");
};

export const scaleCoordList = (attrValue: string, scaleFactor: number, relative: boolean): string => {
  const parts = attrValue.trim().split(/\s+/);
  if (parts.length === 0 || parts[0] === "") return attrValue;
  const coords = parts.map(parseFloat);
  if (coords.some(isNaN)) return attrValue;

  if (relative) {
    return coords.map(c => c * scaleFactor).join(" ");
  } else {
    const firstVal = coords[0];
    return coords.map((c, i) => i === 0 ? c : firstVal + (c - firstVal) * scaleFactor).join(" ");
  }
};
