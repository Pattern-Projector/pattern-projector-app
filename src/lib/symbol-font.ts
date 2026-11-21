/**
 * The font behind the stamps (cross, circle, star). They're drawn as text, so until the font
 * has loaded they show as words like "add_circle".
 */
const FAMILY = "Material Symbols Rounded";
const FONT_URL = "/fonts/material-symbols-rounded.woff2";

/** Loads the font now. Resolves when it can draw stamps (or when it can't, so nothing waits forever). */
export async function loadSymbolFont(): Promise<void> {
  if (typeof document === "undefined" || !document.fonts) return;
  try {
    await document.fonts.load(`24px "${FAMILY}"`, "add_circle close star radio_button_unchecked");
  } catch {
    // The stamps just show as text.
  }
}

let fontCss: Promise<string> | null = null;

/**
 * A style for a picture of a pattern (an SVG drawn as an image can't see the page's fonts),
 * so its stamps show as marks. Empty when the pattern has none.
 */
export function symbolFontStyleFor(svg: string): Promise<string> {
  if (!svg.includes(FAMILY)) return Promise.resolve("");
  fontCss ??= fetch(FONT_URL)
    .then((r) => (r.ok ? r.arrayBuffer() : Promise.reject(new Error("No font"))))
    .then((buf) => {
      let bin = "";
      const bytes = new Uint8Array(buf);
      for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
      return `<style>@font-face{font-family:'${FAMILY}';src:url(data:font/woff2;base64,${btoa(bin)}) format('woff2');}</style>`;
    })
    .catch(() => {
      fontCss = null;
      return "";
    });
  return fontCss;
}
