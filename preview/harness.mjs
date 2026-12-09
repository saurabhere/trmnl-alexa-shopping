// Local preview harness: renders every view of the list, empty and error
// screens through the Worker's real markup functions, inside the TRMNL
// framework CSS + JS, on every device class and in the mashup slots.
//
//   node preview/harness.mjs   ->  preview/out/all.html (fetches the framework once)
//
// Open it over http (the framework JS runs Overflow and Clamp in real time;
// headless --virtual-time-budget screenshots never run that step).

import { generateMarkup, generateErrorMarkup } from "../worker/src/markup.js";
import { mkdirSync, writeFileSync, existsSync } from "node:fs";
import { fileURLToPath } from "node:url";

const outDir = fileURLToPath(new URL("./out/", import.meta.url));
mkdirSync(outDir, { recursive: true });

if (!existsSync(outDir + "plugins.css")) {
  const css = await (await fetch("https://trmnl.com/css/latest/plugins.css")).text();
  writeFileSync(outDir + "plugins.css", css.replaceAll('url("/fonts/', 'url("https://trmnl.com/fonts/'));
  writeFileSync(outDir + "plugins.js", await (await fetch("https://trmnl.com/js/latest/plugins.js")).text());
}

// --- fixtures ---------------------------------------------------------------
const ICON = "https://web.getbring.com/assets/images/items";
const item = (name, key, extra = {}) => ({ name, specification: "", iconUrl: `${ICON}/${key}.png`, isCustomImage: false, assignedTo: "", ...extra });
const ITEMS = [
  item("Milk", "milch", { specification: "2 litres" }), item("Bread", "brot"), item("Eggs", "eier", { specification: "dozen" }),
  item("Bananas", "bananen", { assignedTo: "Sam" }), item("Tomatoes", "tomaten"), item("Cheese", "kaese"),
  item("Coffee", "kaffee"), item("Butter", "butter"), item("Apples", "aepfel"), item("Pasta", "pasta"),
  item("Yoghurt", "joghurt"), item("Rice", "reis"), item("Onions", "zwiebeln"), item("Chicken", "poulet"),
  item("Oat milk", "hafermilch"), item("Washing-up liquid", "abwaschmittel"), item("Kitchen roll", "kuechenrolle"),
  item("Orange juice", "orangensaft"), item("Carrots", "karotten"), item("Garlic", "knoblauch"),
];
const RECENT = [item("Lemons", "zitrone"), item("Salt", "salz"), item("Flour", "mehl")];

const FIXTURES = [
  ["few", generateMarkup(ITEMS.slice(0, 5), RECENT, "08:02", "Family", true)],
  ["many", generateMarkup(ITEMS, RECENT, "08:02", "Shopping List", true)],
  ["no-icons", generateMarkup(ITEMS.slice(0, 8), [], "08:02", "Shopping List", false)],
  ["empty", generateMarkup([], RECENT, "08:02", "Shopping List", true)],
  ["error-password", generateErrorMarkup("password")],
  ["error-list", generateErrorMarkup("list")],
  ["error-temporary", generateErrorMarkup("temporary")],
];

// --- devices ----------------------------------------------------------------
// CSS pixels, which the framework lays out in; `pr` is its --pixel-ratio.
const DEVICES = [
  { id: "og", label: "OG · 800x480 · 1-bit", classes: "screen--og screen--md screen--1bit", w: 800, h: 480, pr: 1 },
  { id: "x", label: "TRMNL X · 1040x780 · 4-bit", classes: "screen--v2 screen--lg screen--4bit", w: 1040, h: 780, pr: 1.8 },
  { id: "xp", label: "TRMNL X portrait · 780x1040", classes: "screen--v2 screen--lg screen--4bit screen--portrait", w: 780, h: 1040, pr: 1.8 },
];
const MASHUPS = [
  ["1Lx1R", ["half_vertical", "half_vertical"]],
  ["1Tx1B", ["half_horizontal", "half_horizontal"]],
  ["2x2", ["quadrant", "quadrant", "quadrant", "quadrant"]],
];
const KEY = { full: "markup", half_vertical: "markup_half_vertical", half_horizontal: "markup_half_horizontal", quadrant: "markup_quadrant" };

const CHROME = `
  :root { color-scheme: light }
  body { margin:0; background:#eef0f2; font:14px/1.4 -apple-system,system-ui,sans-serif; color:#1a1a1a }
  h2 { font-size:15px; margin:26px 0 8px; padding-top:14px; border-top:1px solid #cfd4d8; text-transform:uppercase; letter-spacing:.08em; color:#5a636b }
  .gx-wrap { padding:20px 24px 60px }
  .gx-gallery { display:flex; flex-wrap:wrap; gap:18px; align-items:flex-start }
  .gx-card { background:#fff; padding:8px; border-radius:8px; box-shadow:0 1px 4px rgba(0,0,0,.18) }
  .gx-cap { font:600 11px/1.3 system-ui; color:#5a636b; margin-bottom:6px; text-transform:uppercase }
  .gx-stage { overflow:hidden }
  .screen { transform-origin: top left !important }`;

const screenEl = (dev, inner) => `<div class="trmnl"><div class="screen ${dev.classes}" style="width:${dev.w}px;height:${dev.h}px">${inner}</div></div>`;
function stage(dev, inner, targetW = 480) {
  const s = targetW / (dev.w * dev.pr);
  return `<div class="gx-stage" style="width:${Math.round(dev.w * dev.pr * s)}px;height:${Math.round(dev.h * dev.pr * s)}px">
    <div style="transform:scale(${s.toFixed(4)});transform-origin:top left;width:${dev.w * dev.pr}px;height:${dev.h * dev.pr}px">${screenEl(dev, inner)}</div></div>`;
}
const page = (inner) => `<!doctype html><html><head><meta charset="utf-8"><title>Bring! for TRMNL — device preview</title>
<link rel="stylesheet" href="plugins.css"><style>${CHROME}</style></head><body>${inner}<script src="plugins.js"></script>
<script>document.fonts.ready.then(() => window.terminalize && window.terminalize());</script></body></html>`;

const sections = [];
const card = (dev, inner) => `<div class="gx-card"><div class="gx-cap">${dev.label}</div>${stage(dev, inner)}</div>`;
for (const [name, m] of FIXTURES) {
  sections.push(`<h2 id="${name}">${name} · full</h2><div class="gx-gallery">${DEVICES.map((d) => card(d, `<div class="view view--full">${m.markup}</div>`)).join("")}</div>`);
  for (const [layout, views] of MASHUPS) {
    const inner = `<div class="mashup mashup--${layout}">${views.map((v) => `<div class="view view--${v}">${m[KEY[v]]}</div>`).join("")}</div>`;
    sections.push(`<h2>${name} · ${layout}</h2><div class="gx-gallery">${DEVICES.map((d) => card(d, inner)).join("")}</div>`);
  }
}
// One sheet per fixture and device at 1:1: full view plus every mashup slot,
// for screenshots (preview/shoot.mjs).
for (const [name, m] of FIXTURES) {
  for (const dev of DEVICES) {
    const tiles = [`<div class="gx-card"><div class="gx-cap">full</div>${screenEl(dev, `<div class="view view--full">${m.markup}</div>`)}</div>`];
    for (const [layout, views] of MASHUPS) {
      const inner = `<div class="mashup mashup--${layout}">${views.map((v) => `<div class="view view--${v}">${m[KEY[v]]}</div>`).join("")}</div>`;
      tiles.push(`<div class="gx-card"><div class="gx-cap">${layout}</div>${screenEl(dev, inner)}</div>`);
    }
    writeFileSync(outDir + `sheet-${name}-${dev.id}.html`, page(`<div class="gx-wrap"><div class="gx-gallery" style="width:${2 * dev.w + 60}px">${tiles.join("")}</div></div>`));
  }
}
writeFileSync(outDir + "all.html", page(`<div class="gx-wrap">${sections.join("")}</div>`));
console.log(`rendered ${FIXTURES.length} fixtures x ${MASHUPS.length + 1} layouts x ${DEVICES.length} devices -> ${outDir}all.html`);
