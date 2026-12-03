import { test, expect } from "vitest";
import { mergeGridBoxes } from "./grid.js";

const ATTRS = ` fill="none" stroke="#090c0c" stroke-width="1" stroke-miterlimit="10"`;
const box = (x: number, y: number, size = 72, attrs = ATTRS) =>
  `<path${attrs} d="M${x} ${y}L${x + size} ${y}L${x + size} ${y + size}L${x} ${y + size}Z"/>`;
const grid = (cols: number, rows: number, attrs = ATTRS) =>
  Array.from({ length: cols * rows }, (_, i) => box((i % cols) * 72, Math.floor(i / cols) * 72, 72, attrs));
const count = (body: string[], re: RegExp) => body.filter((e) => re.test(e)).length;
const lines = (path: string) => (path.match(/M/g) || []).length;

test("a grid of boxes becomes one path of its lines, each drawn once", () => {
  const out = mergeGridBoxes(grid(6, 5));
  expect(out.length).toBe(1);
  // 6 lines across and 7 down, not 30 boxes.
  expect(lines(out[0])).toBe(13);
  expect(out[0]).toMatch(/d="M0 0L432 0/);
  expect(out[0]).toMatch(/M0 0L0 360/);
  expect(out[0]).toMatch(/stroke-linecap="square"/);
  expect(out[0]).toMatch(/stroke="#090c0c"/);
});

test("a few boxes stay boxes", () => {
  const body = grid(3, 3);
  expect(mergeGridBoxes(body)).toEqual(body);
});

test("boxes drawn a hair apart make one line", () => {
  // Every other box is a few hundredths out, as boxes from neighbouring pages can be.
  const body = Array.from({ length: 30 }, (_, i) => box((i % 6) * 72 + (i % 2) * 0.04, Math.floor(i / 6) * 72));
  expect(lines(mergeGridBoxes(body)[0])).toBe(13);
});

test("a grid split over groups that open the same way is one path, and no empty groups are left", () => {
  const body: string[] = [];
  for (let r = 0; r < 6; r++) {
    body.push(`<g clip-path="url(#c1)">`);
    for (let c = 0; c < 8; c++) body.push(box(c * 72, r * 72));
    body.push("</g>");
  }
  const out = mergeGridBoxes(body);
  expect(count(out, /^<path/)).toBe(1);
  expect(count(out, /^<g/)).toBe(1);
  expect(count(out, /^<\/g>/)).toBe(1);
  // 7 lines across and 9 down.
  expect(lines(out[1])).toBe(16);
});

test("groups that open differently keep their grids apart", () => {
  const body = [`<g clip-path="url(#c1)">`, ...grid(5, 5), "</g>", `<g clip-path="url(#c2)">`, ...grid(5, 5), "</g>"];
  expect(count(mergeGridBoxes(body), /^<path/)).toBe(2);
});

test("boxes that switch between a clip and none, box to box, make one path for each", () => {
  const body: string[] = [];
  for (let r = 0; r < 6; r++) {
    for (let c = 0; c < 8; c++) {
      const inClip = c % 2 === 0;
      if (inClip) body.push(`<g clip-path="url(#c1)">`);
      body.push(box(c * 72, r * 72));
      if (inClip) body.push("</g>");
    }
  }
  const out = mergeGridBoxes(body);
  expect(count(out, /^<path/)).toBe(2);
  expect(count(out, /^<g/)).toBe(1);
});

test("something drawn between two runs keeps them apart", () => {
  const body = [...grid(5, 5), `<text x="1" y="2">Cut 2</text>`, ...grid(5, 5)];
  const out = mergeGridBoxes(body);
  expect(count(out, /^<path/)).toBe(2);
  expect(count(out, /^<text/)).toBe(1);
  expect(out[1]).toMatch(/^<text/);
});

test("boxes that look different stay apart", () => {
  const red = ATTRS.replace("#090c0c", "#ff0000");
  const body = [...grid(5, 5), ...grid(5, 5, red)];
  expect(count(mergeGridBoxes(body), /^<path/)).toBe(2);
});

test("filled, dashed, see-through and slanted boxes are left alone", () => {
  for (const attrs of [
    ` fill="#ff0000" stroke="#000000" stroke-width="1"`,
    `${ATTRS} stroke-dasharray="2 2"`,
    `${ATTRS} stroke-opacity=".5"`,
    `${ATTRS} stroke-linejoin="round"`,
  ]) {
    const body = grid(5, 5, attrs);
    expect(mergeGridBoxes(body)).toEqual(body);
  }
  const slanted = Array.from({ length: 25 }, (_, i) => `<path${ATTRS} d="M${i * 10} 0L${i * 10 + 10} 2L${i * 10 + 10} 12L${i * 10} 10Z"/>`);
  expect(mergeGridBoxes(slanted)).toEqual(slanted);
});

test("numbers written the short way (.5, -.5) are read", () => {
  const body = Array.from({ length: 25 }, (_, i) => `<path${ATTRS} d="M${i * 10 - 0.5 < 0 ? "-" + (0.5 - i * 10) : i * 10 - 0.5} .5L${i * 10 + 9.5} .5L${i * 10 + 9.5} 10.5L${i * 10 - 0.5} 10.5Z"/>`)
    .map((e) => e.replace(/-0\./g, "-.").replace(/ 0\./g, " .").replace(/L0\./g, "L."));
  expect(mergeGridBoxes(body).length).toBe(1);
});
