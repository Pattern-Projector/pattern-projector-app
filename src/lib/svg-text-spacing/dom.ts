import {
  getFirstCoord,
  getMatrixTranslation,
  setMatrixTranslationX,
  setMatrixTranslationY,
  helperReset,
  scaleCoordList
} from "./utils";

/**
 * Adjusts character spacing (x/dx lists), line spacing (y/dy), and inter-element spacing
 * (sibling <text> elements) to scale proportionally with the font size override.
 *
 * Operates directly on live DOM elements in the SVG preview container.
 */
export function adjustMultilineTextSpacing(container: HTMLElement, styles: any[]) {
  const styleOverrides = new Map<string, number>();
  styles.forEach((s: any) => {
    const styleGroupId = s.id.split(":::")[0].replace("#", "");
    if (s.type === "text" && s.fontSizeOverride !== undefined) {
      styleOverrides.set(styleGroupId, s.fontSizeOverride);
    }
  });

  if (styleOverrides.size === 0) {
    if (!container.querySelector("[data-original-clip-path]") && !container.querySelector("[data-orig-coords]")) {
      return;
    }
    const allTexts = container.querySelectorAll("text[data-style-group-id]");
    allTexts.forEach(textEl => {
      helperReset(textEl as any);
      textEl.querySelectorAll("tspan").forEach(tspan => helperReset(tspan as any));

      // Restore clip-paths
      let currentEl: any = textEl;
      while (currentEl && currentEl.tagName !== "svg" && currentEl.tagName !== "HTML") {
        const origClip = currentEl.getAttribute("data-original-clip-path");
        if (origClip !== null) {
          if (origClip === "") {
            currentEl.removeAttribute("clip-path");
            currentEl.style.clipPath = "";
          } else {
            currentEl.setAttribute("clip-path", origClip);
            currentEl.style.clipPath = origClip;
          }
          currentEl.removeAttribute("data-original-clip-path");
        }
        currentEl = currentEl.parentElement;
      }
    });
    return;
  }



  // 1. Group and process <text> elements by their style group for inter-element scaling
  const textElementsByGroup = new Map<string, any[]>();
  container.querySelectorAll("text[data-style-group-id]").forEach(el => {
    const groupId = el.getAttribute("data-style-group-id");
    if (groupId) {
      if (!textElementsByGroup.has(groupId)) textElementsByGroup.set(groupId, []);
      textElementsByGroup.get(groupId)!.push(el as any);
    }
  });

  textElementsByGroup.forEach((elements, groupId) => {
    const newSize = styleOverrides.get(groupId);
    if (newSize === undefined) {
      elements.forEach(helperReset);
      elements.forEach(textEl => {
        textEl.querySelectorAll("tspan").forEach((tspan: any) => helperReset(tspan));

        // Restore clip-paths
        let currentEl: any = textEl;
        while (currentEl && currentEl.tagName !== "svg" && currentEl.tagName !== "HTML") {
          const origClip = currentEl.getAttribute("data-original-clip-path");
          if (origClip !== null) {
            if (origClip === "") {
              currentEl.removeAttribute("clip-path");
              currentEl.style.clipPath = "";
            } else {
              currentEl.setAttribute("clip-path", origClip);
              currentEl.style.clipPath = origClip;
            }
            currentEl.removeAttribute("data-original-clip-path");
          }
          currentEl = currentEl.parentElement;
        }
      });
      return;
    }

    let originalSize = 12;
    const styleObj = styles.find(s => s.id.split(":::")[0].replace("#", "") === groupId);
    if (styleObj && styleObj.fontSize) {
      originalSize = styleObj.fontSize;
    }
    const scaleFactor = newSize / originalSize;

    // Cache original attributes for all text elements and child tspans
    elements.forEach(textEl => {
      const tspans = Array.from(textEl.querySelectorAll("tspan")).map(t => t as any);
      const allNodes = [textEl, ...tspans];
      allNodes.forEach(el => {
        if (!el.getAttribute("data-original-x") && el.hasAttribute("x")) el.setAttribute("data-original-x", el.getAttribute("x") || "");
        if (!el.getAttribute("data-original-dx") && el.hasAttribute("dx")) el.setAttribute("data-original-dx", el.getAttribute("dx") || "");
        if (!el.getAttribute("data-original-y") && el.hasAttribute("y")) el.setAttribute("data-original-y", el.getAttribute("y") || "");
        if (!el.getAttribute("data-original-dy") && el.hasAttribute("dy")) el.setAttribute("data-original-dy", el.getAttribute("dy") || "");
        if (!el.getAttribute("data-original-transform") && el.hasAttribute("transform")) el.setAttribute("data-original-transform", el.getAttribute("transform") || "");
      });

      // Disable clip-paths on this text element and any of its ancestor containers
      let currentEl: any = textEl;
      while (currentEl && currentEl.tagName !== "svg" && currentEl.tagName !== "HTML") {
        if (currentEl.hasAttribute("clip-path") || (currentEl.style.clipPath && currentEl.style.clipPath !== "none")) {
          if (!currentEl.hasAttribute("data-original-clip-path")) {
            currentEl.setAttribute("data-original-clip-path", currentEl.getAttribute("clip-path") || currentEl.style.clipPath || "");
          }
          currentEl.style.clipPath = "none";
          currentEl.removeAttribute("clip-path");
        }
        currentEl = currentEl.parentElement;
      }
    });

    const shiftElement = (el: any, shiftX: number, shiftY: number) => {
      const applyShift = (node: any) => {
        if (shiftX !== 0) {
          const origXAttr = node.getAttribute("data-original-x") || node.getAttribute("x");
          if (origXAttr) {
            const scaledXAttr = scaleCoordList(origXAttr, scaleFactor, false);
            const parts = scaledXAttr.split(/\s+/).map(parseFloat);
            const newXList = parts.map(c => isNaN(c) ? 0 : c + shiftX).join(" ");
            node.setAttribute("x", newXList);
          }
        }
        if (shiftY !== 0) {
          const origYAttr = node.getAttribute("data-original-y") || node.getAttribute("y");
          if (origYAttr) {
            const scaledYAttr = scaleCoordList(origYAttr, scaleFactor, false);
            const parts = scaledYAttr.split(/\s+/).map(parseFloat);
            const newYList = parts.map(c => isNaN(c) ? 0 : c + shiftY).join(" ");
            node.setAttribute("y", newYList);
          } else {
            const origT = node.getAttribute("data-original-transform") || node.getAttribute("transform");
            const tObj = getMatrixTranslation(origT);
            if (tObj && origT) {
              node.setAttribute("transform", setMatrixTranslationY(origT, tObj.y + shiftY));
            }
          }
        }
      };

      applyShift(el);
      el.querySelectorAll("tspan").forEach(applyShift);
    };

    const elementShiftsX = new Map<any, number>();
    const elementShiftsY = new Map<any, number>();
    elements.forEach(el => {
      elementShiftsX.set(el, 0);
      elementShiftsY.set(el, 0);
    });

    // A. Scale within each individual text element (internal tspans / character coordinates)
    elements.forEach(textEl => {
      const tspans = textEl.querySelectorAll("tspan");
      const allNodes = [textEl, ...Array.from(tspans).map(t => t as any)];

      // Scale character-level coordinates (within x, dx, y, dy lists)
      allNodes.forEach(el => {
        const origX = el.getAttribute("data-original-x");
        const origDx = el.getAttribute("data-original-dx");
        const origY = el.getAttribute("data-original-y");
        const origDy = el.getAttribute("data-original-dy");

        if (origX) el.setAttribute("x", scaleCoordList(origX, scaleFactor, false));
        if (origDx) el.setAttribute("dx", scaleCoordList(origDx, scaleFactor, true));
        if (origDy) {
          const origDyTrim = origDy.trim();
          if (!origDyTrim.includes(" ") && (origDyTrim.endsWith("em") || origDyTrim.endsWith("rem"))) {
            // Skip relative unit
          } else {
            el.setAttribute("dy", scaleCoordList(origDy, scaleFactor, true));
          }
        }
        if (origY) {
          if (origY.trim().includes(" ")) {
            el.setAttribute("y", scaleCoordList(origY, scaleFactor, false));
          }
        }
      });

      // Scale internal line-level spacing (vertical distance between multiline tspans)
      if (tspans.length > 1) {
        const firstTspan = tspans[0] as SVGElement;
        const firstYAttr = firstTspan.getAttribute("data-original-y") || firstTspan.getAttribute("y");
        const firstY = getFirstCoord(firstYAttr);
        if (firstY !== null) {
          tspans.forEach((tspan: any, idx: number) => {
            if (idx === 0) return;
            const el = tspan as SVGElement;
            const origYAttr = el.getAttribute("data-original-y") || el.getAttribute("y");
            const origY = getFirstCoord(origYAttr);
            if (origY !== null) {
              const diff = origY - firstY;
              const targetY = firstY + diff * scaleFactor;
              
              const currentYAttr = el.getAttribute("data-original-y") || el.getAttribute("y") || "";
              if (currentYAttr.trim().includes(" ")) {
                const scaledYAttr = scaleCoordList(currentYAttr, scaleFactor, false);
                const parts = scaledYAttr.split(/\s+/).map(parseFloat);
                const shift = targetY - origY;
                const newYList = parts.map(c => isNaN(c) ? 0 : c + shift).join(" ");
                tspan.setAttribute("y", newYList);
              } else {
                tspan.setAttribute("y", targetY.toString());
              }
            }
          });
        }
      }

      // Scale internal word-level spacing (horizontal distance between separate tspans)
      if (tspans.length > 1) {
        const firstTspan = tspans[0] as SVGElement;
        const firstXAttr = firstTspan.getAttribute("data-original-x") || firstTspan.getAttribute("x");
        const firstX = getFirstCoord(firstXAttr);
        if (firstX !== null) {
          tspans.forEach((tspan: any, idx: number) => {
            if (idx === 0) return;
            const el = tspan as SVGElement;
            const origXAttr = el.getAttribute("data-original-x") || el.getAttribute("x");
            const origX = getFirstCoord(origXAttr);
            if (origX !== null) {
              const diff = origX - firstX;
              const targetX = firstX + diff * scaleFactor;
              
              const currentXAttr = el.getAttribute("data-original-x") || el.getAttribute("x") || "";
              if (currentXAttr.trim().includes(" ")) {
                const scaledXAttr = scaleCoordList(currentXAttr, scaleFactor, false);
                const parts = scaledXAttr.split(/\s+/).map(parseFloat);
                const shift = targetX - origX;
                const newXList = parts.map(c => isNaN(c) ? 0 : c + shift).join(" ");
                tspan.setAttribute("x", newXList);
              } else {
                tspan.setAttribute("x", targetX.toString());
              }
            }
          });
        }
      }
    });

    // 1. Calculate bounding box for each text element
    const elementBounds = new Map<any, { minX: number, maxX: number, minY: number, maxY: number, nodes: any[], tx: number }>();

    elements.forEach(el => {
      const parentTObj = getMatrixTranslation(el.getAttribute("data-original-transform") || el.getAttribute("transform"));
      const tx = parentTObj ? parentTObj.x : 0;
      const ty = parentTObj ? parentTObj.y : 0;

      const tspans = Array.from(el.querySelectorAll("tspan")).map(t => t as any);
      const nodesToProcess = tspans.length > 0 ? tspans : [el];
      
      let minX = Infinity, maxX = -Infinity;
      let minY = Infinity, maxY = -Infinity;
      const nodesData: any[] = [];

      nodesToProcess.forEach(node => {
        const origXAttr = node.getAttribute("data-original-x") || node.getAttribute("x");
        let absX: number[] = [];
        if (origXAttr) {
          absX = origXAttr.trim().split(/\s+/).map(parseFloat).filter((c: number) => !isNaN(c)).map((c: number) => tx + c);
        } else if (node === el) {
          absX = [tx];
        }

        const origYAttr = node.getAttribute("data-original-y") || node.getAttribute("y");
        let absY: number[] = [];
        if (origYAttr) {
          absY = origYAttr.trim().split(/\s+/).map(parseFloat).filter((c: number) => !isNaN(c)).map((c: number) => ty + c);
        } else if (node === el) {
          absY = [ty];
        }

        if (absX.length > 0) {
          const nMinX = Math.min(...absX);
          const nMaxX = Math.max(...absX);
          
          const textContent = node.textContent || "";
          const charCount = textContent.trim().length || 1;
          const estimatedCharWidth = originalSize * 0.55;
          const nRightEdge = absX.length === 1 ? nMaxX + charCount * estimatedCharWidth : nMaxX + estimatedCharWidth;

          if (nMinX < minX) minX = nMinX;
          if (nRightEdge > maxX) maxX = nRightEdge;
        }

        if (absY.length > 0) {
          const nMinY = Math.min(...absY);
          const nMaxY = Math.max(...absY);
          if (nMinY < minY) minY = nMinY;
          if (nMaxY > maxY) maxY = nMaxY;
        }
        
        nodesData.push({ node, absX });
      });

      if (minX !== Infinity) {
        elementBounds.set(el, { minX, maxX, minY, maxY, nodes: nodesData, tx });
      }
    });

    // Scale horizontal distance radially from the center of each independent text element
    elements.forEach(el => {
      const bounds = elementBounds.get(el);
      if (!bounds) return;

      const centerX = (bounds.minX + bounds.maxX) / 2;
      
      bounds.nodes.forEach(({ node, absX }) => {
        if (absX.length > 0) {
          const newAbsX = absX.map((c: number) => centerX + (c - centerX) * scaleFactor);

          const origXAttr = node.getAttribute("data-original-x") || node.getAttribute("x");
          if (origXAttr) {
            // Write back as parent-relative coordinates by subtracting tx
            const newXList = newAbsX.map((c: number) => c - bounds.tx).join(" ");
            node.setAttribute("x", newXList);
          } else if (node === el) {
            // Write back to the matrix transform directly
            const origT = node.getAttribute("data-original-transform") || node.getAttribute("transform");
            if (origT) {
              const newTx = newAbsX[0];
              node.setAttribute("transform", setMatrixTranslationX(origT, newTx));
            }
          }
        }
      });
    });
  });
}
