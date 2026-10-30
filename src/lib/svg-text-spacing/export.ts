import { adjustMultilineTextSpacing } from "./dom";

/**
 * Adjusts spacing layout coordinates and directly writes inline attributes/styles
 * for style group overrides in exported SVGs on the main thread.
 *
 * Operates on an SVG string (parse → mutate → serialize). Safe to call from the
 * main thread; uses DOMParser/XMLSerializer.
 */
export function adjustSvgTextSpacingOnMainThread(
  svgString: string,
  styles: any[],
  format?: string,
  elementOverrides?: Record<string, { fontSize?: number; strokeWidth?: number }>
): string {
  const hasStyleOverride = styles.some((s: any) => s.fontSizeOverride !== undefined || s.strokeWidthOverride !== undefined);
  const hasElementOverride = Boolean(elementOverrides && Object.keys(elementOverrides).length > 0);
  if (!hasStyleOverride && !hasElementOverride) return svgString;

  try {
    const parser = new DOMParser();
    const doc = parser.parseFromString(svgString, "image/svg+xml");
    
    const rootSvg = doc.documentElement;
    if (rootSvg) {
      rootSvg.setAttribute("overflow", "visible");
      const existingStyle = rootSvg.getAttribute("style") || "";
      rootSvg.setAttribute("style", `${existingStyle}; overflow: visible !important;`);
    }

    adjustMultilineTextSpacing(doc.documentElement as any, styles);
    
    const styleOverrides = new Map<string, { fontSize?: number; strokeWidth?: number }>();
    styles.forEach((s: any) => {
      const styleGroupId = s.id.split(":::")[0].replace("#", "");
      if (s.fontSizeOverride !== undefined || s.strokeWidthOverride !== undefined) {
        styleOverrides.set(styleGroupId, {
          fontSize: s.fontSizeOverride,
          strokeWidth: s.strokeWidthOverride,
        });
      }
    });

    styleOverrides.forEach((values, gid) => {
      if (values.fontSize !== undefined) {
        doc.querySelectorAll(`text[data-style-group-id="${gid}"]`).forEach((el: any) => {
          el.setAttribute("font-size", values.fontSize!.toString());
          const tStyle = el.getAttribute("style") || "";
          el.setAttribute("style", `${tStyle}; font-size: ${values.fontSize}px !important;`);
          
          el.querySelectorAll("tspan").forEach((t: any) => {
            t.setAttribute("font-size", values.fontSize!.toString());
            const tsStyle = t.getAttribute("style") || "";
            t.setAttribute("style", `${tsStyle}; font-size: ${values.fontSize}px !important;`);
          });
        });
      }
      if (values.strokeWidth !== undefined) {
        const selectors = [
          `path[data-style-group-id="${gid}"]`,
          `line[data-style-group-id="${gid}"]`,
          `rect[data-style-group-id="${gid}"]`,
          `circle[data-style-group-id="${gid}"]`,
          `polygon[data-style-group-id="${gid}"]`,
          `polyline[data-style-group-id="${gid}"]`
        ];
        selectors.forEach(selector => {
          doc.querySelectorAll(selector).forEach((el: any) => {
            el.setAttribute("stroke-width", values.strokeWidth!.toString());
            const existingStyle = el.getAttribute("style") || "";
            el.setAttribute("style", `${existingStyle}; stroke-width: ${values.strokeWidth}px !important;`);
          });
        });
      }
    });

    if (elementOverrides) {
      Object.entries(elementOverrides).forEach(([elementId, values]) => {
        if (!values) return;
        const selector = `[data-element-id="${elementId}"]`;
        doc.querySelectorAll(selector).forEach((el: any) => {
          if (values.fontSize !== undefined) {
            el.setAttribute("font-size", values.fontSize.toString());
            const tStyle = el.getAttribute("style") || "";
            el.setAttribute("style", `${tStyle}; font-size: ${values.fontSize}px !important;`);
            el.querySelectorAll("tspan").forEach((t: any) => {
              t.setAttribute("font-size", values.fontSize!.toString());
              const tsStyle = t.getAttribute("style") || "";
              t.setAttribute("style", `${tsStyle}; font-size: ${values.fontSize}px !important;`);
            });
          }
          if (values.strokeWidth !== undefined) {
            el.setAttribute("stroke-width", values.strokeWidth.toString());
            const existingStyle = el.getAttribute("style") || "";
            el.setAttribute("style", `${existingStyle}; stroke-width: ${values.strokeWidth}px !important;`);
          }
        });
      });
    }

    if (format === "pdf") {
      // Split <tspan> elements with space-separated x coordinate lists into individual character-level tspans
      doc.querySelectorAll("tspan").forEach((tspan: any) => {
        const xAttr = tspan.getAttribute("x");
        const yAttr = tspan.getAttribute("y");
        if (!xAttr || !xAttr.trim().includes(" ")) return;

        const xCoords = xAttr.trim().split(/\s+/);
        const yCoords = yAttr ? yAttr.trim().split(/\s+/) : [];
        const text = tspan.textContent || "";
        
        const parent = tspan.parentNode;
        if (!parent) return;

        const docFragment = doc.createDocumentFragment();
        
        for (let i = 0; i < text.length; i++) {
          const char = text[i];
          const charTspan = doc.createElementNS("http://www.w3.org/2000/svg", "tspan");
          charTspan.textContent = char;
          
          for (let j = 0; j < tspan.attributes.length; j++) {
            const attr = tspan.attributes[j];
            charTspan.setAttribute(attr.name, attr.value);
          }

          const xVal = xCoords[i] !== undefined ? xCoords[i] : xCoords[xCoords.length - 1];
          charTspan.setAttribute("x", xVal);
          
          if (yCoords.length > 0) {
            const yVal = yCoords[i] !== undefined ? yCoords[i] : yCoords[yCoords.length - 1];
            charTspan.setAttribute("y", yVal);
          }

          docFragment.appendChild(charTspan);
        }

        parent.replaceChild(docFragment, tspan);
      });

      // Split <text> elements (without tspans) with space-separated x coordinate lists
      doc.querySelectorAll("text").forEach((textEl: any) => {
        const tspans = textEl.querySelectorAll("tspan");
        if (tspans.length > 0) return;

        const xAttr = textEl.getAttribute("x");
        const yAttr = textEl.getAttribute("y");
        if (!xAttr || !xAttr.trim().includes(" ")) return;

        const xCoords = xAttr.trim().split(/\s+/);
        const yCoords = yAttr ? yAttr.trim().split(/\s+/) : [];
        const text = textEl.textContent || "";

        textEl.textContent = "";

        for (let i = 0; i < text.length; i++) {
          const char = text[i];
          const charTspan = doc.createElementNS("http://www.w3.org/2000/svg", "tspan");
          charTspan.textContent = char;

          const xVal = xCoords[i] !== undefined ? xCoords[i] : xCoords[xCoords.length - 1];
          charTspan.setAttribute("x", xVal);

          if (yCoords.length > 0) {
            const yVal = yCoords[i] !== undefined ? yCoords[i] : yCoords[yCoords.length - 1];
            charTspan.setAttribute("y", yVal);
          }

          textEl.appendChild(charTspan);
        }
      });
    }

    // Strip internal original data attributes so the scaled coordinates become the new baseline
    // if the exported pattern is ever opened again in the app.
    const originalAttrs = ["data-original-x", "data-original-dx", "data-original-y", "data-original-dy", "data-original-transform", "data-original-clip-path"];
    originalAttrs.forEach(attr => {
      doc.querySelectorAll(`[${attr}]`).forEach(el => el.removeAttribute(attr));
    });

    const serializer = new XMLSerializer();
    return serializer.serializeToString(doc);
  } catch (e) {
    console.error("Error adjusting SVG text spacing on main thread:", e);
    return svgString;
  }
}
