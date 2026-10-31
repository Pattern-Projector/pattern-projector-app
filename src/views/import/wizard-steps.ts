export function getWizardSteps(outputMode: "svg" | "pdf", hasLayers: boolean, isImage: boolean = false): string[] {
  if (isImage) {
    return ["Calibrate", "Enhance"];
  }

  if (outputMode === "svg") {
    return hasLayers 
      ? ["Layout", "Layers", "Elements"]
      : ["Layout", "Elements"];
  } else {
    return hasLayers
      ? ["Layers", "Elements"]
      : ["Elements"];
  }
}
