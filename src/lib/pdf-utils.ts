export interface Layer {
  id: number | string;
  name: string;
  visible: boolean;
  indices?: number[];
}

export function getLayers(doc: any): Layer[] {
  try {
    const layerCount = doc.countLayers?.();
    if (!layerCount || layerCount <= 0) return [];
    const layerMap = new Map<string, { id: number; name: string; visible: boolean; indices: number[] }>();
    for (let i = 0; i < layerCount; i++) {
      const name = (doc.getLayerName?.(i) || `Layer ${i + 1}`).trim();
      const visible = doc.isLayerVisible?.(i) ?? true;
      if (layerMap.has(name)) {
        const existing = layerMap.get(name)!;
        existing.indices.push(i);
        existing.visible = existing.visible || visible;
      } else {
        layerMap.set(name, { id: i, name, visible, indices: [i] });
      }
    }
    return Array.from(layerMap.values());
  } catch (err) {
    console.error("Failed to extract layers:", err);
    return [];
  }
}

/** Shows only the given layers (MuPDF layer indices); null leaves the document's defaults. */
export function applyLayerVisibility(doc: any, enabledLayerIndices: number[] | null) {
  const layerCount = doc.countLayers?.();
  if (enabledLayerIndices == null || !layerCount || layerCount <= 0) return;
  for (let i = 0; i < layerCount; i++) {
    doc.setLayerVisible?.(i, enabledLayerIndices.includes(i));
  }
}

export function renderWithLayers(
  doc: any,
  enabledLayerIndices: number[] | null,
  pageIndex: number,
  mupdf: any,
  rotation: number = 0,
): string {
  const page = doc.loadPage(pageIndex);
  try {
    const bounds = page.getBounds();
    const origWidth = Math.max(1, bounds[2] - bounds[0]);
    const origHeight = Math.max(1, bounds[3] - bounds[1]);
    const isRotated = rotation === 90 || rotation === 270;
    const pageWidth = isRotated ? origHeight : origWidth;
    const pageHeight = isRotated ? origWidth : origHeight;

    applyLayerVisibility(doc, enabledLayerIndices);

    const buf = new mupdf.Buffer();
    try {
      const writer = new mupdf.DocumentWriter(buf, "svg", "text=text");
      try {
        const device = writer.beginPage([0, 0, pageWidth, pageHeight]);
        try {
          const deg2rad = Math.PI / 180;
          const a = Math.cos(rotation * deg2rad);
          const b = Math.sin(rotation * deg2rad);
          const c = -Math.sin(rotation * deg2rad);
          const d = Math.cos(rotation * deg2rad);
          let e = 0, f = 0;
          if (rotation === 90) { e = origHeight; }
          else if (rotation === 180) { e = origWidth; f = origHeight; }
          else if (rotation === 270) { f = origWidth; }
          
          const newE = e - bounds[0] * a - bounds[1] * c;
          const newF = f - bounds[0] * b - bounds[1] * d;
          page.run(device, [a, b, c, d, newE, newF]);
        } finally {
          try {
            writer.endPage();
            if (device) (device as any).destroy();
          } catch (e) {
            console.error("Error finalizing SVG page:", e);
          }
        }
        writer.close();
      } finally {
        (writer as any).destroy();
      }
      return buf.asString();
    } finally {
      buf.destroy();
    }
  } finally {
    page.destroy();
  }
}
