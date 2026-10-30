export function getWizardSteps(outputMode: "svg" | "pdf", hasLayers: boolean, isImage: boolean = false): string[] {
  if (isImage) {
    return ["Output", "Calibrate", "Enhance"];
  }

  if (outputMode === "svg") {
    return hasLayers 
      ? ["Output", "Layout", "Layers", "Elements"]
      : ["Output", "Layout", "Elements"];
  } else {
    return hasLayers
      ? ["Output", "Layers", "Elements"]
      : ["Output", "Elements"];
  }
}
