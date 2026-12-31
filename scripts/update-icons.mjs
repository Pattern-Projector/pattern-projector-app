#!/usr/bin/env node
// Writes src/lib/icon-data.ts: the icons the app shows, by the name the code uses.
// Icons are Phosphor (MIT), from @phosphor-icons/core. Most are the duotone weight, whose
// second layer is a tonal fill; simple marks such as arrows and plus use the regular weight,
// because their duotone versions have a filled shape behind them.
// To add an icon: add a line to ICONS below, then run `npm run update-icons`.
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { icons as phosphorIcons } from "@phosphor-icons/core";

const require = createRequire(import.meta.url);
const PHOSPHOR_NAMES = new Set(phosphorIcons.map((i) => i.name));
const OUT = path.resolve("src/lib/icon-data.ts");

// App name: Phosphor name, duotone unless ":regular" (or ":bold") follows it.
const ICONS = {
  add: "plus:regular",
  add_box: "plus-square",
  add_circle: "plus-circle",
  apparel: "t-shirt",
  approval: "stamp",
  arrow_back: "arrow-left:regular",
  arrow_downward: "arrow-down:regular",
  arrow_forward: "arrow-right:regular",
  arrow_selector_tool: "cursor",
  arrow_upward: "arrow-up:regular",
  auto_awesome_mosaic: "squares-four",
  auto_fix_high: "magic-wand",
  bug_report: "bug",
  build: "wrench",
  call_split: "arrows-split:regular",
  // A seam down, or across, the middle of a piece.
  centre_level: "square-split-vertical",
  centre_upright: "square-split-horizontal",
  check: "check:regular",
  chevron_left: "caret-left:regular",
  chevron_right: "caret-right:regular",
  cleaning_services: "broom",
  close: "x:regular",
  content_copy: "copy",
  crop: "crop",
  crop_square: "square",
  dark_mode: "moon",
  delete: "trash",
  delete_forever: "trash",
  desktop_windows: "desktop",
  donate: "hand-heart",
  download: "download-simple",
  drag_handle: "dots-six:regular",
  edit: "pencil-simple",
  expand_more: "caret-down:regular",
  facebook: "facebook-logo",
  first_page: "caret-line-left:regular",
  flip: "flip-horizontal",
  folder_open: "folder-open",
  fullscreen: "corners-out:regular",
  fullscreen_exit: "corners-in:regular",
  github: "github-logo",
  guideline: "pencil-ruler",
  grid_on: "grid-four",
  grid_view: "squares-four",
  horizontal_rule: "minus:regular",
  image: "image",
  instagram: "instagram-logo",
  info: "info",
  input: "sign-in",
  install_desktop: "download",
  keyboard_arrow_down: "caret-down:regular",
  keyboard_arrow_left: "caret-left:regular",
  keyboard_arrow_right: "caret-right:regular",
  keyboard_arrow_up: "caret-up:regular",
  nudge_down: "caret-down:bold",
  nudge_left: "caret-left:bold",
  nudge_right: "caret-right:bold",
  nudge_up: "caret-up:bold",
  label: "tag",
  language: "globe",
  cutting_line: "polygon",
  lasso_select: "lasso",
  last_page: "caret-line-right:regular",
  launch: "arrow-square-out",
  layers: "stack",
  light_mode: "sun",
  link: "link-simple:regular",
  break_line: "link-simple-break:regular",
  line: "line-segment:regular",
  mail: "envelope",
  menu: "list:regular",
  // The "mirror this side" buttons beside a guideline: an arc over toward the line.
  mirror_side_left: "arrow-arc-left:bold",
  mirror_side_right: "arrow-arc-right:bold",
  lock: "lock",
  lock_open: "lock-open",
  more_horiz: "dots-three:regular",
  more_vert: "dots-three-vertical:bold",
  near_me: "navigation-arrow",
  open_with: "arrows-out-cardinal:regular",
  pan_tool_alt: "hand-pointing",
  paypal: "paypal-logo",
  // Measurements kept showing.
  keep_showing: "push-pin",
  pen: "pen-nib",
  perspective: "perspective",
  picture_in_picture: "picture-in-picture",
  points: "bezier-curve",
  polygon: "polygon",
  print: "printer",
  privacy: "shield-checkered",
  radio_button_unchecked: "circle",
  rect_select: "selection",
  redo: "arrow-u-up-right:regular",
  remove: "minus:regular",
  reset: "arrow-counter-clockwise:regular",
  resize: "resize",
  rotate_right: "arrow-clockwise:regular",
  // A cut piece the right way up; turned over, it's shown mirrored.
  flag: "flag-pennant",
  file_plus: "file-plus",
  save: "floppy-disk",
  select_all: "selection-all",
  snap_angle: "angle",
  south: "arrow-down:regular",
  star: "star",
  straighten: "ruler",
  sync: "arrows-clockwise:regular",
  texture: "dots-nine:regular",
  title: "text-t:regular",
  toggle_off: "toggle-left",
  toggle_on: "toggle-right",
  transform: "bounding-box",
  tune: "sliders-horizontal",
  undo: "arrow-u-up-left:regular",
  unite: "unite",
  videocam: "video-camera",
  view_sidebar: "sidebar",
  visibility: "eye",
  visibility_off: "eye-slash",
  zoom_in: "magnifying-glass-plus",
  zoom_out: "magnifying-glass-minus",
  youtube: "youtube-logo",
};

// Icons Phosphor has no match for. line_weight is from Material Symbols Rounded (Apache-2.0);
// the rest are drawn here on Phosphor's grid, stroke and tone.
const CUSTOM = {
  // In the alteration icons the tone is the part that changes: the Add alteration panel colours it in.
  // The circle with a cross through it, as the stamp is drawn.
  stamp_circle_cross: { viewBox: "0 0 256 256", body: '<circle cx="128" cy="128" r="96" opacity="0.2"/><path fill="none" stroke="currentColor" stroke-width="16" stroke-linecap="round" stroke-linejoin="round" d="M128 32A96 96 0 1 1 127.9 32ZM32 128H224M128 32V224"/>' },
  // A notch as patterns mark it: a triangle standing on the cutting line, pointing out from it.
  notch: { viewBox: "0 0 256 256", body: '<path d="M72 184H184L128 64Z" opacity="0.2"/><path fill="none" stroke="currentColor" stroke-width="16" stroke-linecap="round" stroke-linejoin="round" d="M32 184H224M72 184L128 64L184 184"/>' },
  // Fabric folded in half: Phosphor's blueprint with its rolled edge folded further over (the tone).
  folded: { viewBox: "0 0 256 256", body: '<path d="M48 40H176V160H48a24 24 0 0 0-24 24V64a24 24 0 0 1 24-24Z" opacity="0.2"/><path fill="none" stroke="currentColor" stroke-width="16" stroke-linecap="round" stroke-linejoin="round" d="M176 64H232V208H48a24 24 0 0 1-24-24V64a24 24 0 0 1 24-24H176V160H48a24 24 0 0 0-24 24"/>' },
  // A pattern piece (bodice shape) with a plus in the middle matching Phosphor's file-plus.
  add_piece: { viewBox: "0 0 256 256", body: '<path d="M54 82C82 82 110 54 110 27L174 45C165 82 174 110 202 119V229H54Z" opacity="0.2"/><path fill="none" stroke="currentColor" stroke-width="16" stroke-linecap="round" stroke-linejoin="round" d="M54 82C82 82 110 54 110 27L174 45C165 82 174 110 202 119V229H54ZM104 152H152M128 128V176"/>' },
  // Same pattern piece shape without the interior plus: the piece selector dropdown, and the bust adjustment.
  piece: { viewBox: "0 0 256 256", body: '<path d="M54 82C82 82 110 54 110 27L174 45C165 82 174 110 202 119V229H54Z" opacity="0.2"/><path fill="none" stroke="currentColor" stroke-width="16" stroke-linecap="round" stroke-linejoin="round" d="M54 82C82 82 110 54 110 27L174 45C165 82 174 110 202 119V229H54Z"/>' },
  // Three lines, one picked (the tone band) under a pointer.
  select_paths: { viewBox: "0 0 256 256", body: '<path d="M48 100H208a28 28 0 0 1 0 56H48a28 28 0 0 1 0-56Z" opacity="0.2"/><path fill="none" stroke="currentColor" stroke-width="16" stroke-linecap="round" stroke-linejoin="round" d="M40 64H216M40 128H216M40 192H116M144 144l84 28-36 20-20 36ZM192 192l36 36"/>' },
  // Two dashed lines picked together around a solid one: every line that looks alike.
  select_styles: { viewBox: "0 0 256 256", body: '<path d="M48 36H208a28 28 0 0 1 0 56H48a28 28 0 0 1 0-56ZM48 164H208a28 28 0 0 1 0 56H48a28 28 0 0 1 0-56Z" opacity="0.2"/><path fill="none" stroke="currentColor" stroke-width="16" stroke-linecap="round" stroke-linejoin="round" stroke-dasharray="32 40" d="M40 64H216M40 192H216"/><path fill="none" stroke="currentColor" stroke-width="16" stroke-linecap="round" stroke-linejoin="round" d="M40 128H216"/>' },
  // A piece slashed and spread: the top turned about a hinge in from the edge, so the two parts overlap there.
  slash_spread: { viewBox: "0 0 256 256", body: '<path d="M60 146L194 95L204 144Z" opacity="0.2"/><path fill="none" stroke="currentColor" stroke-width="16" stroke-linecap="round" stroke-linejoin="round" d="M48 224H216L204 144H60ZM61 148L194 95L144 12L40 53Z"/>' },
  // A piece with a fish-eye dart in it: a diamond, pointed at both ends (the tone).
  fish_eye_dart: { viewBox: "0 0 256 256", body: '<path d="M128 72L152 128L128 184L104 128Z" opacity="0.2"/><path fill="none" stroke="currentColor" stroke-width="16" stroke-linecap="round" stroke-linejoin="round" d="M40 40H216V216H40ZM128 72L152 128L128 184L104 128Z"/>' },
  // A piece that's one size at the top and a larger one at the bottom, with the rest of the sizes dashed.
  blend_sizes: { viewBox: "0 0 256 256", body: '<path d="M112 32H208V224C208 120 112 136 112 32Z" opacity="0.2"/><path fill="none" stroke="currentColor" stroke-width="16" stroke-linecap="round" stroke-linejoin="round" d="M40 32H112C112 136 208 120 208 224H40Z"/><path fill="none" stroke="currentColor" stroke-width="16" stroke-linecap="round" stroke-linejoin="round" stroke-dasharray="20 34" d="M128 32H208V176M96 104V188"/>' },
  // A bodice front with a side dart pointing at the bust apex (the dot).
  bust: { viewBox: "0 0 256 256", body: '<path d="M200 124L128 154L200 190Z" opacity="0.2"/><path fill="none" stroke="currentColor" stroke-width="16" stroke-linecap="round" stroke-linejoin="round" d="M56 72C88 72 104 56 104 32L160 46C154 84 172 106 200 112V224H56ZM200 124L128 154L200 190"/><circle cx="108" cy="156" r="14" fill="currentColor"/>' },
  // A sleeve widened at the upper arm.
  bicep: { viewBox: "0 0 256 256", body: '<path d="M26 112H230L210 176H46Z" opacity="0.2"/><path fill="none" stroke="currentColor" stroke-width="16" stroke-linecap="round" stroke-linejoin="round" d="M24 104C64 104 80 32 128 32S192 104 232 104L196 224H60ZM80 144H176M104 120L80 144L104 168M152 120L176 144L152 168"/>' },
  // A sleeve with its cap picked out (the tone) and notched.
  sleeve_cap: { viewBox: "0 0 256 256", body: '<path d="M24 120C64 120 72 40 128 40S192 120 232 120Z" opacity="0.2"/><path fill="none" stroke="currentColor" stroke-width="16" stroke-linecap="round" stroke-linejoin="round" d="M24 120C64 120 72 40 128 40S192 120 232 120L196 224H60ZM24 120H232M55 70L85 90M201 70L171 90"/>' },
  // A trouser piece with a wedge (the tone) spread into its centre.
  tummy: { viewBox: "0 0 256 256", body: '<path d="M70 80L176 112L79 152Z" opacity="0.2"/><path fill="none" stroke="currentColor" stroke-width="16" stroke-linecap="round" stroke-linejoin="round" d="M64 32H176V96C176 128 192 144 220 146L180 160L168 224H88ZM70 80L176 112L79 152"/>' },
  // A piece with another place to cut it, dashed, above its hem (the tone is what that cuts off).
  cut_lines: { viewBox: "0 0 256 256", body: '<path d="M50 144H206L216 216H40Z" opacity="0.2"/><path fill="none" stroke="currentColor" stroke-width="16" stroke-linecap="round" stroke-linejoin="round" d="M64 40H192L216 216H40Z"/><path fill="none" stroke="currentColor" stroke-width="16" stroke-linecap="round" stroke-linejoin="round" stroke-dasharray="20 32" d="M76 144H190"/>' },
  // A piece parted across, with arrows in the gap.
  lengthen: { viewBox: "0 0 256 256", body: '<path d="M56 80H200V176H56Z" opacity="0.2"/><path fill="none" stroke="currentColor" stroke-width="16" stroke-linecap="round" stroke-linejoin="round" d="M56 32H200V80H56ZM56 176H200V224H56ZM128 100V156M108 116L128 96L148 116M108 140L128 160L148 140"/>' },
  // A piece with a dart cut into its top edge (the tone), and a plus below it.
  add_dart: { viewBox: "0 0 256 256", body: '<path d="M96 40L128 124L160 40Z" opacity="0.2"/><path fill="none" stroke="currentColor" stroke-width="16" stroke-linecap="round" stroke-linejoin="round" d="M40 40H216V216H40ZM96 40L128 124L160 40M104 170H152M128 146V194"/>' },
  // A dart with a deeper, longer one dashed round it.
  change_dart: { viewBox: "0 0 256 256", body: '<path d="M100 40L128 104L156 40Z" opacity="0.2"/><path fill="none" stroke="currentColor" stroke-width="16" stroke-linecap="round" stroke-linejoin="round" d="M40 40H216V216H40ZM100 40L128 104L156 40"/><path fill="none" stroke="currentColor" stroke-width="16" stroke-linecap="round" stroke-linejoin="round" stroke-dasharray="20 32" d="M72 64L128 180L184 64"/>' },
  // A dart moved from the top (dashed) to the side.
  move_dart: { viewBox: "0 0 256 256", body: '<path d="M216 104L124 132L216 168Z" opacity="0.2"/><path fill="none" stroke="currentColor" stroke-width="16" stroke-linecap="round" stroke-linejoin="round" d="M40 40H216V216H40ZM216 104L124 132L216 168"/><path fill="none" stroke="currentColor" stroke-width="16" stroke-linecap="round" stroke-linejoin="round" stroke-dasharray="20 32" d="M76 40L112 132L148 40"/>' },
  // A piece cut in two along a curve.
  add_seam: { viewBox: "0 0 256 256", body: '<path d="M104 40H152C132 100 176 156 152 216H104C128 156 84 100 104 40Z" opacity="0.2"/><path fill="none" stroke="currentColor" stroke-width="16" stroke-linecap="round" stroke-linejoin="round" d="M32 40H104C84 100 128 156 104 216H32ZM152 40H224V216H152C176 156 132 100 152 40Z"/>' },
  // Two pieces whose seam takes up a dart.
  dart_seam: { viewBox: "0 0 256 256", body: '<path d="M84 40H172L140 128V216H116V128Z" opacity="0.2"/><path fill="none" stroke="currentColor" stroke-width="16" stroke-linecap="round" stroke-linejoin="round" d="M32 40H84L116 128V216H32ZM172 40H224V216H140V128Z"/>' },
  // Two pattern pieces facing each other with one level line across both: the same change on another piece.
  repeat_piece: { viewBox: "0 0 256 256", body: '<path d="M24 40H64Q68 76 104 88L96 216H24ZM232 40H192Q188 76 152 88L160 216H232Z" opacity="0.2"/><path fill="none" stroke="currentColor" stroke-width="16" stroke-linecap="round" stroke-linejoin="round" d="M24 40H64Q68 76 104 88L96 216H24ZM232 40H192Q188 76 152 88L160 216H232ZM24 152H232"/>' },
  line_weight: { viewBox: "0 -960 960 960", body: '<path d="M135-160q-6 0-10.5-4.5T120-175q0-6 4.5-10.5T135-190h690q6 0 10.5 4.5T840-175q0 6-4.5 10.5T825-160H135Zm15-90q-12.75 0-21.37-8.68-8.63-8.67-8.63-21.5 0-12.82 8.63-21.32 8.62-8.5 21.37-8.5h660q12.75 0 21.38 8.68 8.62 8.67 8.62 21.5 0 12.82-8.62 21.32-8.63 8.5-21.38 8.5H150Zm0-120q-12.75 0-21.37-8.65-8.63-8.66-8.63-21.45v-30.11q0-12.79 8.63-21.29 8.62-8.5 21.37-8.5h660q12.75 0 21.38 8.65 8.62 8.66 8.62 21.45v30.11q0 12.79-8.62 21.29-8.63 8.5-21.38 8.5H150Zm0-150q-12.75 0-21.37-8.63Q120-537.25 120-550v-220q0-12.75 8.63-21.38Q137.25-800 150-800h660q12.75 0 21.38 8.62Q840-782.75 840-770v220q0 12.75-8.62 21.37Q822.75-520 810-520H150Z"/>' },
};

function phosphor(spec) {
  const [name, weight = "duotone"] = spec.split(":");
  if (!PHOSPHOR_NAMES.has(name)) throw new Error(`Phosphor has no "${name}" icon.`);
  const file = require.resolve(`@phosphor-icons/core/assets/${weight}/${weight === "regular" ? name : `${name}-${weight}`}.svg`);
  const svg = fs.readFileSync(file, "utf8").trim();
  return { viewBox: "0 0 256 256", body: svg.replace(/^<svg[^>]*>/, "").replace(/<\/svg>$/, "") };
}

const entries = {
  ...Object.fromEntries(Object.entries(ICONS).map(([key, spec]) => [key, phosphor(spec)])),
  ...CUSTOM,
};
const lines = Object.keys(entries)
  .sort()
  .map((key) => `  ${key}: [${JSON.stringify(entries[key].viewBox)}, ${JSON.stringify(entries[key].body)}],`);
fs.writeFileSync(
  OUT,
  `// Made by scripts/update-icons.mjs from Phosphor (MIT). Edit the list there, not this file.\n` +
    `export const ICONS = {\n${lines.join("\n")}\n} as const;\n`,
);
console.log(`Wrote ${lines.length} icons to ${path.relative(process.cwd(), OUT)}.`);
