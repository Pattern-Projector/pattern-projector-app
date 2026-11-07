import paper from "paper";
import { paperScope, settings } from "./state";

export interface IOHooks {
  clearTraceNodeMarkers?: () => void;
  clearPathHandles?: () => void;
  clearSeamSegmentHighlight?: () => void;
  clearLayoutSelectionBoxes?: () => void;
}

let ioHooks: IOHooks = {};

export function setIOHooks(hooks: IOHooks) {
  ioHooks = { ...ioHooks, ...hooks };
}

export function exportSVG(): string {
  if (!paperScope || !paperScope.project) return "";

  ioHooks.clearTraceNodeMarkers?.();
  ioHooks.clearPathHandles?.();
  ioHooks.clearSeamSegmentHighlight?.();
  ioHooks.clearLayoutSelectionBoxes?.();

  const excludedItems: { item: paper.Item; parent: paper.Item | null; index: number }[] = [];
  paperScope.project.getItems({ match: () => true }).forEach((item: paper.Item) => {
    if (item.name === 'fabricBoundary' || item.data?.isHelper) {
      excludedItems.push({
        item,
        parent: item.parent,
        index: item.parent ? item.parent.children.indexOf(item) : -1
      });
      item.remove();
    } else if (item.className === 'Path' || item.className === 'CompoundPath' || item.className === 'Shape') {
      if (!item.strokeColor && !item.fillColor) {
        item.strokeColor = new paperScope!.Color('black');
        item.strokeWidth = 1;
      }
    }
  });

  // Calculate tight content bounds of all real pattern items
  let bounds = new paperScope.Rectangle(0, 0, 0, 0);
  let hasVisibleContent = false;
  paperScope.project.layers.forEach((layer) => {
    if (layer.name !== "Background" && layer.visible && layer.children.length > 0) {
      if (!hasVisibleContent) {
        bounds = layer.bounds.clone();
        hasVisibleContent = true;
      } else {
        bounds = bounds.unite(layer.bounds);
      }
    }
  });

  if (!hasVisibleContent || bounds.width <= 0 || bounds.height <= 0) {
    bounds = new paperScope.Rectangle(0, 0, 800, 600);
  }

  // Export using Paper.js SVG exporter
  let svg = paperScope.project.exportSVG({ asString: true, bounds: 'content' }) as string;

  // Restore excluded items
  excludedItems.forEach(record => {
    if (record.parent) {
      if (record.index !== -1 && record.index <= record.parent.children.length) {
        record.parent.insertChild(record.index, record.item);
      } else {
        record.parent.addChild(record.item);
      }
    } else {
      paperScope!.project.activeLayer.addChild(record.item);
    }
  });

  if (!svg.includes('xmlns=')) {
    svg = svg.replace(/<svg/, '<svg xmlns="http://www.w3.org/2000/svg"');
  }

  // Set real-world physical dimensions in pt (72 DPI) so Inkscape and vector editors interpret 1:1 scale
  const wPt = bounds.width * (72 / 96);
  const hPt = bounds.height * (72 / 96);

  if (svg.includes('width=')) {
    svg = svg.replace(/\bwidth="[^"]+"/, `width="${wPt}pt"`);
  } else {
    svg = svg.replace(/<svg/, `<svg width="${wPt}pt"`);
  }

  if (svg.includes('height=')) {
    svg = svg.replace(/\bheight="[^"]+"/, `height="${hPt}pt"`);
  } else {
    svg = svg.replace(/<svg/, `<svg height="${hPt}pt"`);
  }

  // Preserve exact layer/group names on top-level groups and mark as SVG layers
  try {
    const parser = new DOMParser();
    const doc = parser.parseFromString(svg, "image/svg+xml");
    if (doc.documentElement) {
      doc.documentElement.setAttribute("xmlns:inkscape", "http://www.inkscape.org/namespaces/inkscape");
      doc.querySelectorAll('g[id="Background"]').forEach(el => el.remove());

      const realLayers = paperScope.project.layers.filter(
        l => l.name !== "Background" && l.children.filter(c => !c.data?.isHelper && c.name !== 'fabricBoundary').length > 0
      );
      const topGroups = Array.from(doc.documentElement.children).filter(
        el => el.tagName.toLowerCase() === 'g'
      );
      topGroups.forEach((g, idx) => {
        if (idx < realLayers.length) {
          const layerName = realLayers[idx].name;
          if (layerName) {
            g.setAttribute("id", layerName);
            g.setAttribute("data-group-name", layerName);
            g.setAttribute("inkscape:groupmode", "layer");
            g.setAttribute("inkscape:label", layerName);
          }
        }
      });
      svg = new XMLSerializer().serializeToString(doc);
    }
  } catch (e) {
    console.warn("Could not post-process exported SVG with DOMParser:", e);
  }

  return svg;
}

export function unpackImportedSvgLayers(importedRoot: paper.Item, fallbackName: string): paper.Layer[] {
  if (!paperScope || !paperScope.project) return [];
  const project = paperScope.project;

  const allChildGroups = (importedRoot.children
    ? importedRoot.children.filter(
        c => c.className === "Group" && c.name !== "Background"
      )
    : []) as paper.Group[];

  const layerGroups = allChildGroups.filter(
    g => g.data?.isLayer === true || g.data?.isLayer === "true"
  );

  const createdLayers: paper.Layer[] = [];

  if (layerGroups.length > 0) {
    layerGroups.forEach((group, idx) => {
      const groupName = group.name || (group.data && group.data.groupName) || `Layer ${idx + 1}`;
      const layer = new paperScope!.Layer({ name: groupName });
      const children = [...group.children];
      children.forEach(child => {
        layer.addChild(child);
      });
      createdLayers.push(layer);
    });

    const remainingChildren = [...(importedRoot.children || [])].filter(
      c => !layerGroups.includes(c as paper.Group) &&
           c.name !== "fabricBoundary" &&
           !c.data?.isHelper &&
           !c.clipMask &&
           !(c.className === 'Shape' && !c.strokeColor && !c.fillColor) &&
           (c.strokeColor || c.fillColor || (c.className === 'Path' && (c as paper.Path).segments?.length > 0) || c.className === 'Group')
    );
    if (remainingChildren.length > 0) {
      const looseLayer = new paperScope!.Layer({ name: fallbackName || "Base Pattern" });
      remainingChildren.forEach(child => {
        if (!child.strokeColor && !child.fillColor && child.className !== 'Group') {
          child.strokeColor = new paperScope!.Color('black');
          child.strokeWidth = 1;
        }
        looseLayer.addChild(child);
      });
      createdLayers.push(looseLayer);
    }

    if (importedRoot.parent) importedRoot.remove();
  } else {
    // No explicit SVG layers: place all children in a single base layer, keeping groups intact
    const targetLayer = new paperScope!.Layer({ name: fallbackName || "Base Pattern" });
    const children = [...(importedRoot.children || [importedRoot])];
    children.forEach(child => {
      if (child !== importedRoot) {
        if (!child.strokeColor && !child.fillColor && child.className !== 'Group') {
          child.strokeColor = new paperScope!.Color('black');
          child.strokeWidth = 1;
        }
        targetLayer.addChild(child);
      }
    });
    if (importedRoot.parent) importedRoot.remove();
    createdLayers.push(targetLayer);
  }

  // Remove any empty layers left behind (such as Paper.js initial default layer)
  const emptyLayers = project.layers.filter(
    l => !createdLayers.includes(l) && l.name !== "Background" && l.children.length === 0
  );
  emptyLayers.forEach(l => l.remove());

  if (createdLayers.length > 0) {
    createdLayers[0].activate();
    settings.activeLayerName = createdLayers[0].name;
  }

  return createdLayers;
}

export function prepareSvgForPaperImport(svgText: string): { svg: string; wPx: number | null; hPx: number | null; viewBoxStr: string | null } {
  const parser = new DOMParser();
  const doc = parser.parseFromString(svgText, "image/svg+xml");
  const svgEl = doc.documentElement;
  if (!svgEl) return { svg: svgText, wPx: null, hPx: null, viewBoxStr: null };

  const viewBoxStr = svgEl.getAttribute("viewBox");
  const widthStr = svgEl.getAttribute("width") || "";
  const heightStr = svgEl.getAttribute("height") || "";

  // 0. Remove width and height if viewBox exists to prevent Paper.js from misinterpreting "in" or "cm" as raw pixels
  // which scales the entire imported SVG down to sub-pixel sizes.
  if (svgEl.hasAttribute("viewBox")) {
    svgEl.removeAttribute("width");
    svgEl.removeAttribute("height");
  }

  // 0. Mark explicit SVG layers with isLayer data
  Array.from(doc.querySelectorAll("g")).forEach(g => {
    const isLayer = g.getAttribute("inkscape:groupmode") === "layer" ||
                    g.getAttribute("data-groupmode") === "layer" ||
                    g.getAttribute("data-layer") === "true";
    if (isLayer) {
      g.setAttribute("data-paper-data", JSON.stringify({ isLayer: true }));
      const layerName = g.getAttribute("inkscape:label") || g.getAttribute("data-group-name") || g.getAttribute("id");
      if (layerName) {
        g.setAttribute("id", layerName);
        g.setAttribute("data-group-name", layerName);
      }
    } else {
      const groupName = g.getAttribute("data-group-name") || g.getAttribute("inkscape:label");
      if (groupName && !g.getAttribute("id")) {
        g.setAttribute("id", groupName);
      }
    }
  });

  // 1. Remove all hidden elements via CSS in <style> tags
  const styleTags = Array.from(doc.querySelectorAll("style"));
  styleTags.forEach(styleTag => {
    const cssText = styleTag.textContent || "";
    const ruleRegex = /([^{}]+)\{([^}]+)\}/g;
    let match;
    while ((match = ruleRegex.exec(cssText)) !== null) {
      const selectors = match[1];
      const body = match[2];
      if (/display\s*:\s*none/i.test(body) || /visibility\s*:\s*hidden/i.test(body)) {
        selectors.split(",").forEach(sel => {
          const s = sel.trim();
          if (!s) return;
          try {
            doc.querySelectorAll(s).forEach(el => el.remove());
          } catch (e) {
            // ignore invalid selector syntax
          }
        });
      }
    }
  });

  // 2. Remove all elements with display="none" or visibility="hidden" or opacity="0" attribute
  Array.from(doc.querySelectorAll('[display="none"], [display="None"], [visibility="hidden"], [visibility="collapse"], [opacity="0"]'))
    .forEach(el => el.remove());

  // 3. Remove all elements with inline style containing display: none, visibility: hidden, or opacity: 0
  Array.from(doc.querySelectorAll('[style*="display"], [style*="visibility"], [style*="opacity"]')).forEach(el => {
    const s = el.getAttribute("style") || "";
    if (/display\s*:\s*none/i.test(s) || /visibility\s*:\s*hidden/i.test(s) || /opacity\s*:\s*0(;|$)/i.test(s)) {
      el.remove();
    }
  });

  // 4. Strip all clip-path attributes and clipPath elements to prevent Paper.js clipping bugs
  // We were previously removing clipMasks after import, but Paper.js has bugs where un-clipping groups
  // or removing clip masks can cause the remaining items (like lines) to become invisible or used as masks.
  Array.from(doc.querySelectorAll("clipPath")).forEach(cp => cp.remove());
  Array.from(doc.querySelectorAll("[clip-path]")).forEach(el => el.removeAttribute("clip-path"));
  Array.from(doc.querySelectorAll("mask")).forEach(m => m.remove());
  Array.from(doc.querySelectorAll("[mask]")).forEach(el => el.removeAttribute("mask"));

  // 5. Remove rects with url pattern fills (they cause solid black boxes in Paper.js)
  Array.from(doc.querySelectorAll("rect[fill^='url('], path[fill^='url(']")).forEach(el => el.remove());

  // 6. Flatten tspans into text
  Array.from(doc.querySelectorAll("text")).forEach(textEl => {
    const tspans = Array.from(textEl.querySelectorAll("tspan"));
    if (tspans.length > 0) {
      const firstTspan = tspans.find(ts => ts.hasAttribute("x") || ts.hasAttribute("y"));
      if (firstTspan) {
        if (firstTspan.hasAttribute("x")) textEl.setAttribute("x", firstTspan.getAttribute("x")!);
        if (firstTspan.hasAttribute("y")) textEl.setAttribute("y", firstTspan.getAttribute("y")!);
      }
      const content = textEl.textContent;
      while (textEl.firstChild) textEl.removeChild(textEl.firstChild);
      textEl.textContent = content;
    }
  });

  // 7. Remove defs after resolving <use> instances
  Array.from(doc.querySelectorAll("defs")).forEach(d => d.remove());

  // 8. Convert nested <svg> elements into <g> groups with translation
  const nestedSvgs = Array.from(doc.querySelectorAll("svg svg, svg.pattern-page"));
  nestedSvgs.forEach((nestedSvg) => {
    const x = nestedSvg.getAttribute("data-x") || nestedSvg.getAttribute("x") || "0";
    const y = nestedSvg.getAttribute("data-y") || nestedSvg.getAttribute("y") || "0";
    
    const g = doc.createElementNS("http://www.w3.org/2000/svg", "g");
    const numX = parseFloat(x);
    const numY = parseFloat(y);
    if ((numX && !isNaN(numX)) || (numY && !isNaN(numY))) {
      g.setAttribute("transform", `translate(${numX || 0}, ${numY || 0})`);
    }
    
    while (nestedSvg.firstChild) {
      g.appendChild(nestedSvg.firstChild);
    }
    nestedSvg.parentNode?.replaceChild(g, nestedSvg);
  });

  const serializer = new XMLSerializer();
  const processed = serializer.serializeToString(doc);

  const parseUnit = (str: string) => {
    const val = parseFloat(str);
    if (isNaN(val)) return null;
    if (str.includes("mm")) return (val / 25.4) * 96;
    if (str.includes("cm")) return (val / 2.54) * 96;
    if (str.includes("in")) return val * 96;
    if (str.includes("pt")) return (val / 72) * 96;
    if (str.includes("px")) return val;
    return val;
  };

  const wPx = parseUnit(widthStr);
  const hPx = parseUnit(heightStr);

  return { svg: processed, wPx, hPx, viewBoxStr };
}
