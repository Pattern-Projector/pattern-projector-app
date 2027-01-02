import { defineConfig, type Plugin } from "vite";
import path from "path";
import { fileURLToPath } from "url";
import fs from "fs";
import { createRequire } from "module";
import crypto from "crypto";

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

/**
 * Writes the build's id and its list of files into dist/sw.js, so the service worker caches the
 * whole app when it installs (not only the views someone has opened) and each build gets its own
 * cache, which replaces the last one. CJK cmaps are left to be cached when a pattern needs them.
 */
function swPrecachePlugin(): Plugin {
  let outDir = "dist";
  let base = "/";
  return {
    name: "sw-precache",
    apply: "build",
    configResolved(config) {
      outDir = path.resolve(config.root, config.build.outDir);
      base = config.base;
    },
    closeBundle() {
      const swPath = path.join(outDir, "sw.js");
      if (!fs.existsSync(swPath)) return;
      const files = (fs.readdirSync(outDir, { recursive: true }) as string[])
        .map((f) => f.split(path.sep).join("/"))
        .filter((f) => fs.statSync(path.join(outDir, f)).isFile())
        // The page for a Chromecast is never used offline.
        .filter((f) => f !== "cast.html" && !/^assets\/cast-/.test(f))
        .filter((f) => f !== "sw.js" && !f.startsWith("pdfjs/cmaps/") && !f.endsWith(".map"))
        .sort();
      const hash = crypto.createHash("sha256");
      for (const f of files) hash.update(f).update(fs.readFileSync(path.join(outDir, f)));
      const buildId = hash.digest("hex").slice(0, 12);
      const urls = [base, ...files.map((f) => base + f)];

      let sw = fs.readFileSync(swPath, "utf8");
      const idLine = 'const BUILD_ID = "dev";';
      const listLine = /const PRECACHE_ASSETS = \[[^\]]*\];/;
      if (!sw.includes(idLine) || !listLine.test(sw)) {
        throw new Error("sw-precache: public/sw.js no longer has the BUILD_ID and PRECACHE_ASSETS lines");
      }
      sw = sw
        .replace(idLine, `const BUILD_ID = ${JSON.stringify(buildId)};`)
        .replace(listLine, () => `const PRECACHE_ASSETS = ${JSON.stringify(urls)};`);
      fs.writeFileSync(swPath, sw);
    },
  };
}

export default defineConfig({
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "./src"),
    },
  },
  plugins: [pdfjsAssetsPlugin(), swPrecachePlugin()],
  define: {
    // Tells one build from another: what the edit view kept from opening a pattern is for this one only.
    __BUILD_ID__: JSON.stringify(Date.now().toString(36)),
    // When this build was made, shown in About so a problem can be matched to a build.
    __BUILD_DATE__: JSON.stringify(new Date().toISOString()),
  },
  worker: {
    format: "es",
  },
  build: {
    target: ["safari16", "chrome100"],
    rollupOptions: {
      input: {
        main: path.resolve(__dirname, "index.html"),
        // What a Chromecast opens (src/cast). Apart from the app, so only it loads Google's script.
        cast: path.resolve(__dirname, "cast.html"),
      },
    },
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
