/**
 * An SVG from a link, with only what draws the pattern left in it. The app puts patterns' SVGs on
 * the page, where a script in one would run with access to everything the app has.
 */

/** The elements that are kept. Ones with a prefix (sodipodi:namedview, pp:pattern) only hold notes, and are kept too. */
const DRAWING = new Set(
  ("svg g defs symbol use path rect circle ellipse line polyline polygon text tspan textpath image clippath mask pattern marker " +
    "lineargradient radialgradient stop filter style title desc metadata view switch a").split(" "),
);

const isKept = (e: Element) => (e.prefix ? !/^(script|foreignobject)$/i.test(e.localName) : DRAWING.has(e.localName.toLowerCase()) || /^fe[a-z]+$/i.test(e.localName));

/** A link that only points inside the file: to another part of it, or a picture that's in it. */
const isInside = (href: string) => /^\s*(#|data:image\/)/i.test(href);

/** The SVG made safe to put on the page, or null if it isn't an SVG that can be read. */
export function safeSvg(text: string): string | null {
  const doc = new DOMParser().parseFromString(text, "image/svg+xml");
  const svg = doc.documentElement;
  if (!svg || svg.localName !== "svg" || doc.querySelector("parsererror")) return null;
  clean(svg);
  // Illustrator only says it made a file in a comment, and the file's size goes by that (svg-scale.ts).
  if (/Adobe Illustrator/i.test(text.slice(0, 4000))) svg.setAttribute("data-made-with", "Adobe Illustrator");
  return new XMLSerializer().serializeToString(svg);
}

/**
 * A drawing sent to the projector from another device, made safe to put on the page. It's read as
 * the page would read it, and what's left is put there as it is, not written out and read again.
 */
export function safeDrawing(html: string): Node[] {
  const body = new DOMParser().parseFromString(html, "text/html").body;
  clean(body);
  return [...body.childNodes];
}

/** Takes out everything inside an element that isn't kept, and what it could run or load. */
function clean(root: Element) {
  const doc = root.ownerDocument;
  const visit = (e: Element) => {
    for (const a of [...e.attributes]) {
      const name = a.localName.toLowerCase();
      if (name.startsWith("on") || (name === "href" && !isInside(a.value))) e.removeAttributeNode(a);
    }
    for (const child of [...e.childNodes]) {
      if (child.nodeType === Node.ELEMENT_NODE) {
        if (isKept(child as Element)) visit(child as Element);
        else child.remove();
      } else if (child.nodeType === Node.CDATA_SECTION_NODE) {
        child.replaceWith(doc.createTextNode(child.nodeValue ?? ""));
      } else if (child.nodeType !== Node.TEXT_NODE) {
        // Comments end in different places in a page and in a file, so one can hide an element.
        child.remove();
      }
    }
  };
  visit(root);
}
