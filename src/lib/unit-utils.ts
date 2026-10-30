export function parseSvgLengthToPixels(val: string | null | undefined, fallback: number): number {
  if (!val) return fallback;
  const match = val.trim().match(/^([\d.]+)([a-zA-Z%]*)$/);
  if (!match) return fallback;
  const num = parseFloat(match[1]);
  if (isNaN(num)) return fallback;
  const unit = match[2].toLowerCase();

  switch (unit) {
    case "in":
      return num * 96;
    case "cm":
      return (num / 2.54) * 96;
    case "mm":
      return (num / 25.4) * 96;
    case "pt":
      return num * (96 / 72);
    case "pc":
      return num * 12 * (96 / 72);
    case "px":
    case "":
      return num;
    default:
      return fallback;
  }
}
