import { jsPDF } from "jspdf";
import fs from "fs";
import path from "path";

// Generate Complex PDF
const doc = new jsPDF({
  orientation: "portrait",
  unit: "px",
  format: [800, 1000]
});

// Draw a grid
doc.setDrawColor(100, 100, 100);
for(let i=0; i<800; i+=100) {
  doc.line(i, 0, i, 1000);
}
for(let i=0; i<1000; i+=100) {
  doc.line(0, i, 800, i);
}

// 100px Calibration Square
doc.setDrawColor(0, 0, 0);
doc.setLineWidth(2);
doc.rect(50, 50, 100, 100);
doc.setFontSize(12);
doc.text("100px Square", 100, 105, { align: "center" });

// Complex path (simulating a pattern piece)
doc.setDrawColor(255, 0, 0);
doc.setLineWidth(1.5);
// jsPDF lines: lines(lines, x, y, scale, style, closed)
// Just drawing a triangle with curves is hard in jspdf without advanced path commands.
// Let's use simple shapes and lines.
doc.lines([[100, -50], [50, 250], [-100, 50], [-50, -250]], 200, 150, [1, 1], "D", true);
doc.text("Size L (Cut 2)", 325, 225);

doc.setDrawColor(0, 255, 0);
doc.setLineDashPattern([10, 5], 0);
doc.lines([[120, -60], [60, 290], [-120, 60], [-60, -290]], 180, 130, [1, 1], "D", true);
doc.text("Size M (Cut 2)", 325, 250);

doc.setDrawColor(0, 0, 255);
doc.setLineDashPattern([5, 5], 0);
doc.lines([[140, -70], [70, 320], [-140, 70], [-70, -320]], 160, 110, [1, 1], "D", true);
doc.text("Size S (Cut 2)", 325, 275);

// Reset dash
doc.setLineDashPattern([], 0);
doc.setDrawColor(0, 0, 0);

// Grainline
doc.line(400, 200, 400, 350);
doc.triangle(395, 210, 405, 210, 400, 200, "F");
doc.triangle(395, 340, 405, 340, 400, 350, "F");
doc.text("Grainline", 390, 275, { angle: 90 });

// Add a second page to simulate a multipage pattern for stitching
doc.addPage();
// Draw a grid on page 2
doc.setDrawColor(100, 100, 100);
for(let i=0; i<800; i+=100) {
  doc.line(i, 0, i, 1000);
}
for(let i=0; i<1000; i+=100) {
  doc.line(0, i, 800, i);
}
// Add some matching pattern pieces that continue from page 1
doc.setDrawColor(255, 0, 0);
doc.setLineWidth(1.5);
doc.lines([[100, -50], [50, 250], [-100, 50], [-50, -250]], 200, 150, [1, 1], "D", true);
doc.text("Size L (Bottom Half)", 325, 225);

// Add a third page just to be safe
doc.addPage();
doc.text("Page 3 - Blank for testing", 50, 50);

const outPath = path.resolve("./tests/fixtures/multipage-grid-pattern.pdf");
fs.writeFileSync(outPath, Buffer.from(doc.output('arraybuffer')));
console.log(`Generated multipage-grid-pattern.pdf at ${outPath}`);

// Generate 1-inch Grid PDF
const gridDoc = new jsPDF({
  orientation: "portrait",
  unit: "in",
  format: [5, 5]
});

gridDoc.setDrawColor(180, 180, 180);
gridDoc.setLineWidth(0.01);
for (let i = 0; i <= 5; i++) {
  gridDoc.line(i, 0, i, 5);
  gridDoc.line(0, i, 5, i);
}

gridDoc.setDrawColor(0, 0, 0);
gridDoc.setLineWidth(0.02);
gridDoc.rect(2, 2, 1, 1);
gridDoc.setFontSize(10);
gridDoc.text("1in Box", 2.5, 2.5, { align: "center", baseline: "middle" });

const gridOutPath = path.resolve("./tests/fixtures/1inch-grid-pattern.pdf");
fs.writeFileSync(gridOutPath, Buffer.from(gridDoc.output('arraybuffer')));
console.log(`Generated 1inch-grid-pattern.pdf at ${gridOutPath}`);

// Generate 1-inch Grid SVG
const svgLines = [];
for (let i = 0; i <= 5; i++) {
  svgLines.push(`<line x1="${i}" y1="0" x2="${i}" y2="5" />`);
  svgLines.push(`<line x1="0" y1="${i}" x2="5" y2="${i}" />`);
}
const svgContent = `<svg width="5in" height="5in" viewBox="0 0 5 5" xmlns="http://www.w3.org/2000/svg">
  <g stroke="#b4b4b4" stroke-width="0.01">
    ${svgLines.join('\n    ')}
  </g>
  <rect x="2" y="2" width="1" height="1" stroke="black" stroke-width="0.02" fill="none" />
  <text x="2.5" y="2.5" font-size="0.15" text-anchor="middle" dominant-baseline="middle">1in Box</text>
</svg>`;

const svgOutPath = path.resolve("./tests/fixtures/1inch-grid-pattern.svg");
fs.writeFileSync(svgOutPath, svgContent);
console.log(`Generated 1inch-grid-pattern.svg at ${svgOutPath}`);

// Generate Test Image
const pngBase64 = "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";
const pngOutPath = path.resolve("./tests/fixtures/test-image.png");
fs.writeFileSync(pngOutPath, Buffer.from(pngBase64, 'base64'));
console.log(`Generated test-image.png at ${pngOutPath}`);

// Generate Embedded Image PDF
const embeddedPngBase64 = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";
const embeddedDoc = new jsPDF();
embeddedDoc.text("Embedded Image Below", 10, 10);
embeddedDoc.addImage(embeddedPngBase64, "PNG", 10, 20, 50, 50);
const embeddedOutPath = path.resolve("./tests/fixtures/embedded-image-pattern.pdf");
fs.writeFileSync(embeddedOutPath, Buffer.from(embeddedDoc.output('arraybuffer')));
console.log(`Generated embedded-image-pattern.pdf at ${embeddedOutPath}`);

// Large-format, two-page PDF, like a pattern plotted on a big sheet (for page sizes at scale)
const large = new jsPDF({ orientation: "landscape", unit: "pt", format: [3370.39, 2383.94] });
large.setLineWidth(2);
large.rect(100, 100, 1000, 1000);
large.text("Large format page 1", 120, 140);
large.addPage([3370.39, 2383.94], "landscape");
large.line(100, 100, 3200, 2200);
large.text("Large format page 2", 120, 140);
const largeOutPath = path.resolve("./tests/fixtures/large-format-pattern.pdf");
fs.writeFileSync(largeOutPath, Buffer.from(large.output("arraybuffer")));
console.log(`Generated large-format-pattern.pdf at ${largeOutPath}`);
