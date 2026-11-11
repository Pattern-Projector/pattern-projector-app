#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";

const FONT_PATH = path.resolve("public/fonts/material-symbols-rounded.woff2");

// Known Material Symbols Rounded icon names used via variables or unicode escapes
const BASE_ICONS = [
  "add",
  "add_circle",
  "apparel",
  "arrow_back",
  "arrow_downward",
  "arrow_forward",
  "arrow_upward",
  "aspect_ratio",
  "auto_fix_high",
  "bookmark",
  "bug_report",
  "call_split",
  "center_focus_strong",
  "check",
  "chevron_left",
  "chevron_right",
  "close",
  "colorize",
  "content_copy",
  "content_cut",
  "crop",
  "crop_square",
  "dark_mode",
  "delete",
  "delete_forever",
  "delete_sweep",
  "description",
  "dock_to_left",
  "download",
  "drag_indicator",
  "draw",
  "edit",
  "expand_more",
  "favorite",
  "first_page",
  "flip",
  "folder_open",
  "format_align_justify",
  "frame_inspect",
  "fullscreen",
  "fullscreen_exit",
  "gesture",
  "grid_on",
  "grid_view",
  "home",
  "horizontal_rule",
  "image",
  "ink_pen",
  "info",
  "install_desktop",
  "invert_colors",
  "keyboard_arrow_down",
  "keyboard_arrow_left",
  "keyboard_arrow_right",
  "keyboard_arrow_up",
  "keyboard_tab",
  "keyboard_tab_rtl",
  "label",
  "language",
  "last_page",
  "launch",
  "layers",
  "light_mode",
  "line_style",
  "line_weight",
  "link",
  "link_off",
  "logout",
  "menu",
  "merge",
  "notifications_off",
  "open_with",
  "pan_tool_alt",
  "polyline",
  "print",
  "progress_activity",
  "redo",
  "remove",
  "restart_alt",
  "rotate_right",
  "save",
  "segment",
  "settings",
  "square_foot",
  "sync",
  "texture",
  "title",
  "toggle_off",
  "toggle_on",
  "tune",
  "undo",
  "upload_file",
  "videocam",
  "view_sidebar",
  "visibility",
  "visibility_off",
  "zoom_in",
  "zoom_out",
];

function extractExistingFontIcons(fontPath) {
  if (!fs.existsSync(fontPath)) return [];
  try {
    const buf = fs.readFileSync(fontPath);
    if (buf.subarray(0, 4).toString("ascii") !== "wOF2") return [];
    const numTables = buf.readUInt16BE(12);
    let offset = 48;
    const readUIntBase128 = () => {
      let accum = 0;
      for (let i = 0; i < 5; i++) {
        const b = buf[offset++];
        accum = (accum << 7) | (b & 0x7f);
        if ((b & 0x80) === 0) return accum;
      }
      return accum;
    };
    const tags = [
      "cmap","head","hhea","hmtx","maxp","name","os/2","post","cvt ","fpgm",
      "glyf","loca","prep","cff ","vorg","ebdt","eblc","gasp","hdmx","kern",
      "ltsh","pclt","vdmx","vhea","vmtx","base","gdef","gpos","gsub","ebsc",
      "jstf","math","cbdt","cblc","colr","cpal","svg ","sbix","acnt","avar",
      "bdat","bloc","bsln","cvar","fdsc","feat","fmtx","fvar","gvar","hsty",
      "just","lcar","mort","morx","opbd","prop","trak","zapf","silf","glat",
      "gloc","feat","sill",
    ];
    const tables = {};
    let cur = 0;
    for (let i = 0; i < numTables; i++) {
      const flags = buf[offset++];
      const tagIdx = flags & 0x3f;
      const tag =
        tagIdx === 63
          ? buf.subarray(offset, offset + 4).toString("ascii")
          : tags[tagIdx];
      if (tagIdx === 63) offset += 4;
      const origLen = readUIntBase128();
      const xformVer = (flags >> 6) & 3;
      let xformLen = origLen;
      if (tag === "glyf" || tag === "loca" ? xformVer === 0 : xformVer !== 0) {
        xformLen = readUIntBase128();
      }
      tables[tag] = { offset: cur, len: xformLen };
      cur += xformLen;
    }
    const decomp = zlib.brotliDecompressSync(buf.subarray(offset));
    const cmap = decomp.subarray(
      tables.cmap.offset,
      tables.cmap.offset + tables.cmap.len,
    );
    const subOff = cmap.readUInt32BE(8);
    const segCount = cmap.readUInt16BE(subOff + 6) / 2;
    const glyphToChar = {};
    for (let i = 0; i < segCount; i++) {
      const endCode = cmap.readUInt16BE(subOff + 14 + i * 2);
      const startCode = cmap.readUInt16BE(subOff + 16 + segCount * 2 + i * 2);
      const idDelta = cmap.readInt16BE(subOff + 16 + segCount * 4 + i * 2);
      const idRangeOffsetPos = subOff + 16 + segCount * 6 + i * 2;
      const idRangeOffset = cmap.readUInt16BE(idRangeOffsetPos);
      if (startCode === 0xffff) break;
      for (let c = startCode; c <= endCode; c++) {
        let gid;
        if (idRangeOffset === 0) {
          gid = (c + idDelta) & 0xffff;
        } else {
          const roff = idRangeOffsetPos + idRangeOffset + (c - startCode) * 2;
          gid = cmap.readUInt16BE(roff);
          if (gid !== 0) gid = (gid + idDelta) & 0xffff;
        }
        if (c < 128) glyphToChar[gid] = String.fromCodePoint(c);
      }
    }
    const gsub = decomp.subarray(
      tables.gsub.offset,
      tables.gsub.offset + tables.gsub.len,
    );
    const lookupListOff = gsub.readUInt16BE(8);
    const readCoverage = (off) => {
      const fmt = gsub.readUInt16BE(off);
      const glyphs = [];
      if (fmt === 1) {
        const cnt = gsub.readUInt16BE(off + 2);
        for (let i = 0; i < cnt; i++)
          glyphs.push(gsub.readUInt16BE(off + 4 + i * 2));
      } else if (fmt === 2) {
        const rangeCnt = gsub.readUInt16BE(off + 2);
        for (let i = 0; i < rangeCnt; i++) {
          const start = gsub.readUInt16BE(off + 4 + i * 6);
          const end = gsub.readUInt16BE(off + 6 + i * 6);
          for (let g = start; g <= end; g++) glyphs.push(g);
        }
      }
      return glyphs;
    };
    const lOff = lookupListOff + gsub.readUInt16BE(lookupListOff + 2);
    const subCnt = gsub.readUInt16BE(lOff + 4);
    const byGlyph = {};
    for (let j = 0; j < subCnt; j++) {
      let sOff = lOff + gsub.readUInt16BE(lOff + 6 + j * 2);
      sOff = sOff + gsub.readUInt32BE(sOff + 4);
      const covOff = sOff + gsub.readUInt16BE(sOff + 2);
      const covGlyphs = readCoverage(covOff);
      const setCnt = gsub.readUInt16BE(sOff + 4);
      for (let k = 0; k < setCnt; k++) {
        const firstGlyph = covGlyphs[k];
        const setOff = sOff + gsub.readUInt16BE(sOff + 6 + k * 2);
        const ligCnt = gsub.readUInt16BE(setOff);
        for (let m = 0; m < ligCnt; m++) {
          const ligOff = setOff + gsub.readUInt16BE(setOff + 2 + m * 2);
          const ligGlyph = gsub.readUInt16BE(ligOff);
          const compCnt = gsub.readUInt16BE(ligOff + 2);
          const chars = [glyphToChar[firstGlyph] || ""];
          for (let n = 0; n < compCnt - 1; n++) {
            const compGid = gsub.readUInt16BE(ligOff + 4 + n * 2);
            chars.push(glyphToChar[compGid] || "");
          }
          if (!byGlyph[ligGlyph]) byGlyph[ligGlyph] = [];
          byGlyph[ligGlyph].push(chars.join(""));
        }
      }
    }
    return Object.values(byGlyph).map((names) => names[names.length - 1]);
  } catch {
    return [];
  }
}

function scanCodebaseIcons(dir) {
  const icons = new Set();
  const walk = (d) => {
    for (const entry of fs.readdirSync(d, { withFileTypes: true })) {
      const full = path.join(d, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (
        /\.(ts|js|html)$/.test(entry.name) &&
        !entry.name.endsWith(".test.ts") &&
        !entry.name.endsWith(".spec.ts")
      ) {
        const txt = fs.readFileSync(full, "utf8");
        // The class may carry extra names (e.g. "material-symbols-rounded import-rail-icon").
        const re1 = /material-symbols-rounded[^"'`]*["'][^>\]]*\]\s*,\s*\[\s*["']([a-z0-9_]+)["']/g;
        let m;
        while ((m = re1.exec(txt))) icons.add(m[1]);
        const re2 = /material-symbols-rounded[^>]*>\s*([a-z0-9_]+)\s*</g;
        while ((m = re2.exec(txt))) icons.add(m[1]);
        // el("span", { class: "material-symbols-rounded extra-class", style: "…" }, ["icon"])
        const re3 = /material-symbols-rounded[^"'`]*["'][^{}]*\}\s*,\s*\[\s*["']([a-z0-9_]+)["']\s*\]/g;
        while ((m = re3.exec(txt))) icons.add(m[1]);
        // icon: "name" (e.g. in segmented control, toolbar, or menu configs)
        const re4 = /\bicon:\s*["']([a-z0-9_]+)["']/g;
        while ((m = re4.exec(txt))) icons.add(m[1]);
      }
    }
  };
  walk(dir);
  return Array.from(icons);
}

async function main() {
  const cliIcons = process.argv.slice(2);
  const existing = extractExistingFontIcons(FONT_PATH);
  const scanned = scanCodebaseIcons(path.resolve("src"));
  const allIcons = Array.from(
    new Set(
      [...BASE_ICONS, ...existing, ...scanned, ...cliIcons]
        .map((s) => s.trim().toLowerCase())
        .filter((s) => /^[a-z0-9_]+$/.test(s)),
    ),
  ).sort();

  console.log(`Updating Material Symbols Rounded with ${allIcons.length} icons...`);
  const cssUrl = `https://fonts.googleapis.com/css2?family=Material+Symbols+Rounded:opsz,wght,FILL,GRAD@20..48,100..700,0..1,-50..200&icon_names=${allIcons.join(",")}`;

  const cssRes = await fetch(cssUrl, {
    headers: {
      "User-Agent":
        "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36",
    },
  });
  if (!cssRes.ok) {
    throw new Error(`Failed to fetch Google Fonts CSS: ${cssRes.status} ${cssRes.statusText}`);
  }
  const cssText = await cssRes.text();
  const urlMatch = cssText.match(/src:\s*url\((https:\/\/[^)]+)\)\s*format\(['"]woff2['"]\)/);
  if (!urlMatch) {
    throw new Error(`Could not find woff2 URL in CSS:\n${cssText}`);
  }
  const fontUrl = urlMatch[1];
  const fontRes = await fetch(fontUrl);
  if (!fontRes.ok) {
    throw new Error(`Failed to fetch woff2 font: ${fontRes.status} ${fontRes.statusText}`);
  }
  const fontBuffer = Buffer.from(await fontRes.arrayBuffer());
  fs.writeFileSync(FONT_PATH, fontBuffer);
  const hash = zlib.crc32(fontBuffer).toString(16).padStart(8, "0");
  const stylePath = path.resolve("src/style.css");
  if (fs.existsSync(stylePath)) {
    const styleCss = fs.readFileSync(stylePath, "utf8");
    const updatedCss = styleCss.replace(
      /url\(['"]\/fonts\/material-symbols-rounded\.woff2(?:\?v=[^'")]*)?['"]\)/,
      `url('/fonts/material-symbols-rounded.woff2?v=${hash}')`,
    );
    if (updatedCss !== styleCss) {
      fs.writeFileSync(stylePath, updatedCss);
    }
  }
  console.log(`Saved ${FONT_PATH} (${fontBuffer.length} bytes, v=${hash}).`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
