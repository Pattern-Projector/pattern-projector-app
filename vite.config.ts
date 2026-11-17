import { defineConfig, type Plugin } from "vite";
import path from "path";
import { fileURLToPath } from "url";
import fs from "fs";
import { createRequire } from "module";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

/**
 * Serves pdf.js's data files at /pdfjs/ (dev) and copies them into the build (and so into the
 * Capacitor apps): standard_fonts/ (the 14 standard PDF fonts), cmaps/ (CJK text), wasm/ (JPEG
 * 2000 images, colour profiles) and iccs/. See pdfjs-engine.ts.
 */
function pdfjsAssetsPlugin(): Plugin {
  const root = path.dirname(createRequire(import.meta.url).resolve("pdfjs-dist/package.json"));
  const dirs = ["standard_fonts", "cmaps", "wasm", "iccs"];
  let outDir = "dist";
  return {
    name: "pdfjs-assets",
    configResolved(config) {
      outDir = path.resolve(config.root, config.build.outDir);
    },
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const url = decodeURIComponent((req.url || "").split("?")[0]);
        const m = url.match(/\/pdfjs\/([a-z_]+)\/([^/]+)$/);
        if (!m || !dirs.includes(m[1])) return next();
        const file = path.join(root, m[1], m[2]);
        if (!fs.existsSync(file)) return next();
        const types: Record<string, string> = { ".wasm": "application/wasm", ".bcmap": "application/octet-stream", ".icc": "application/vnd.iccprofile" };
        res.setHeader("Content-Type", types[path.extname(file)] ?? "application/octet-stream");
        res.setHeader("Cross-Origin-Resource-Policy", "same-origin");
        fs.createReadStream(file).pipe(res);
      });
    },
    writeBundle() {
      for (const dir of dirs) {
        fs.cpSync(path.join(root, dir), path.join(outDir, "pdfjs", dir), { recursive: true });
      }
    },
  };
}

export default defineConfig({
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "./src"),
    },
  },
  plugins: [pdfjsAssetsPlugin()],
  worker: {
    format: "es",
  },
  build: {
    target: "esnext",
  },
  server: {
    // Required for SharedArrayBuffer/WASM security
    headers: {
      "Cross-Origin-Opener-Policy": "same-origin",
      "Cross-Origin-Embedder-Policy": "require-corp",
    },
  },
  preview: {
    headers: {
      // Prevents stale code during testing
      "Cache-Control": "no-cache",
      "Cross-Origin-Opener-Policy": "same-origin",
      "Cross-Origin-Embedder-Policy": "require-corp",
    },
  },
});
