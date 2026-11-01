export function getWizardSteps(outputMode: "svg" | "pdf", hasLayers: boolean): string[] {
  if (outputMode === "svg") {
    return hasLayers 
      ? ["Layout", "Layers", "Styles", "Paths"]
      : ["Layout", "Styles", "Paths"];
  } else {
    return hasLayers
      ? ["Layers", "Styles", "Paths"]
      : ["Styles", "Paths"];
  }
}
