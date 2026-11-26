/**
 * Panel: the Orchid Velvet Plasma style, i.e. Breeze with a low-poly pink-to-purple panel.
 *
 *   node panel.ts        → ../theme/desktoptheme/
 *
 * Run ../install.sh afterwards to see the result.
 *
 * How it works: Breeze's panel-background.svgz is a frame cut into named pieces
 * (corners, edges and a center). We keep Breeze's frame, so the panel's shape,
 * margins and size hints stay correct, and paint our own art into it:
 *
 *   top edge     ─ facets, plus a thin gradient line on the outer edge
 *   center       ─ facets, stretched once across the whole panel (not tiled)
 *   bottom edge  ─ facets, plus a thin gradient line on the outer edge
 *   side corners ─ flat colors matching each end of the gradient
 *
 * All three bands are cut from one mesh, so facets run across the seams unbroken.
 * Breeze ships four copies of the panel (one per transparency mode); each is restyled.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { gunzipSync, gzipSync } from "node:zlib";
import { fromHex, Gradient, hex, kdeRgb, type Rgb } from "./lib/color.ts";
import { gradientShading, lowPolyFacets, svgPoints, type Point } from "./lib/low-poly.ts";
import { SeededRandom } from "./lib/random.ts";
import { THEME_DIR, writeThemeFile } from "./lib/theme-files.ts";

// ---------------------------------------------------------------- design

const BREEZE_DIR = "/usr/share/plasma/desktoptheme/default";

/** Breeze's four panel files, and how opaque our art is in each. */
const PANEL_VARIANTS = [
  { folder: "widgets", opacity: 0.93 },
  { folder: "translucent/widgets", opacity: 0.85 },
  { folder: "opaque/widgets", opacity: 1 },
  { folder: "solid/widgets", opacity: 1 },
];

/** Panel colors, left to right. */
const GRADIENT = new Gradient([
  { at: 0.0, color: fromHex("#c852b2") }, // orchid pink
  { at: 0.45, color: fromHex("#8c3ec4") }, // magenta-violet
  { at: 1.0, color: fromHex("#1c0846") }, // deep dark purple
]);

/** The art is drawn at this size, then Plasma stretches it to the panel. */
const ART = { width: 2560, height: 64 };
const FACETS = { cellSize: 34, jitter: 0.38 };
const SHADE = 0.09; // how much each facet's lightness varies
const SEED = 11;

/**
 * Height of the top and bottom edge bands, in art units. The center art (64 tall) is
 * squeezed to about 36px on screen, so a 6px edge is about 6 × 64 / 36 art units.
 */
const EDGE_BAND = 10.7;
const EDGE_LINE = 1; // px of plain gradient along the outer top and bottom edge

/** Colors for panel popups (calendar, volume, …), picked to match the 06-orchid-ice wallpaper. */
const POPUP = {
  background: fromHex("#281248"),
  backgroundAlt: fromHex("#361a60"),
  view: fromHex("#1e0d38"),
  button: fromHex("#3a1e64"),
  highlight: fromHex("#b060dc"),
  selectionAlt: fromHex("#8242be"),
  text: fromHex("#f6f0ff"),
  textDim: fromHex("#c4b4e0"),
  link: fromHex("#78dceb"),
  visited: fromHex("#e8c45a"),
  negative: fromHex("#ed556e"),
  neutral: fromHex("#f6aa3c"),
  positive: fromHex("#5ad796"),
  white: fromHex("#ffffff"),
};

// ---------------------------------------------------------------- main

function main(): void {
  const art = paintPanelArt();

  for (const { folder, opacity } of PANEL_VARIANTS) {
    const panel = readBreezePanel(folder);
    restylePanel(panel, art, opacity);
    writeThemeFile(`desktoptheme/${folder}/panel-background.svgz`, gzipSync(panel.toString()));
  }

  writeThemeFile("desktoptheme/colors", popupColors());
  writeThemeFile("desktoptheme/plasmarc", "[AdaptiveTransparency]\nenabled=true\n");
  writeThemeFile("desktoptheme/metadata.json", metadata());
  console.log("built", join(THEME_DIR, "desktoptheme"));
}

// ---------------------------------------------------------------- the art

interface PanelArt {
  top: string;
  center: string;
  bottom: string;
}

/**
 * One facet mesh covering the top edge, center and bottom edge, then cut into those
 * three bands. Each band's SVG starts at y = 0 so it can be placed into its frame piece.
 */
function paintPanelArt(): PanelArt {
  const random = new SeededRandom(SEED);
  const facets = lowPolyFacets(
    { width: ART.width, top: -EDGE_BAND, height: ART.height + 2 * EDGE_BAND, minRows: 2, ...FACETS },
    random,
  );
  const coloring = gradientShading(GRADIENT, ART, SHADE, random);

  const bands = {
    top: { from: -EDGE_BAND, to: 0, polygons: [] as string[] },
    center: { from: 0, to: ART.height, polygons: [] as string[] },
    bottom: { from: ART.height, to: ART.height + EDGE_BAND, polygons: [] as string[] },
  };
  for (const facet of facets) {
    const color = hex(coloring(facet));
    for (const band of Object.values(bands)) {
      const piece = clipToBand(facet.corners, band.from, band.to);
      if (piece.length < 3) continue;
      const local = piece.map((p) => ({ x: p.x, y: p.y - band.from }));
      band.polygons.push(`<polygon points="${svgPoints(local)}" fill="${color}" stroke="${color}" stroke-width="0.6"/>`);
    }
  }
  return {
    top: bands.top.polygons.join("\n"),
    center: bands.center.polygons.join("\n"),
    bottom: bands.bottom.polygons.join("\n"),
  };
}

// ---------------------------------------------------------------- restyling Breeze's panel

function readBreezePanel(folder: string): SvgText {
  return new SvgText(gunzipSync(readFileSync(join(BREEZE_DIR, folder, "panel-background.svgz"))).toString());
}

/** Paint our art into Breeze's panel frame, in place. */
function restylePanel(panel: SvgText, art: PanelArt, opacity: number): void {
  replaceCenter(panel, art.center, opacity);
  stretchInsteadOfTile(panel);
  colorSideEdges(panel);
  panel.addDefinition(edgeGradient());
  replaceEdge(panel, "top", art.top, opacity);
  replaceEdge(panel, "bottom", art.bottom, opacity);
  // Breeze's own translucency, for the pieces we didn't replace.
  panel.replaceAll(/opacity:0\.85/g, `opacity:${opacity}`);
}

/** Swap Breeze's flat center for our art, in the same spot Breeze put its own. */
function replaceCenter(panel: SvgText, art: string, opacity: number): void {
  const old = panel.element("center");
  const transform = /<g[^>]*transform="([^"]*)"/.exec(old)?.[1];
  const background = [...old.matchAll(/<rect\b[^>]*\/>/gs)].map((m) => m[0]).find((r) => r.includes("ColorScheme-Background"));
  if (!background) throw new Error("Breeze panel: no background rect in 'center'");
  const x = numberAttribute(background, "x");
  const y = numberAttribute(background, "y");

  panel.replace(
    "center",
    `<g id="center"${transform ? ` transform="${transform}"` : ""}>` +
      `<g transform="translate(${x},${y})" opacity="${opacity}">` +
      `<rect width="${ART.width}" height="${ART.height}" fill="none"/>\n${art}\n</g></g>`,
  );
}

/** Plasma tiles the center by default; we want the gradient to span the panel once. */
function stretchInsteadOfTile(panel: SvgText): void {
  panel.removeIfPresent("hint-tile-center");
  panel.append('<rect id="hint-stretch-borders" x="-40" y="-40" width="2" height="2" fill="none"/>');
}

/** The left corners and edge take the gradient's first color, the right ones its last. */
function colorSideEdges(panel: SvgText): void {
  const left = hex(GRADIENT.start);
  const right = hex(GRADIENT.end);
  for (const id of ["topleft", "left", "bottomleft"]) panel.recolor(id, left);
  for (const id of ["topright", "right", "bottomright"]) panel.recolor(id, right);
}

/** Fill a top or bottom edge piece with its band of art, plus a thin gradient line on the outside. */
function replaceEdge(panel: SvgText, id: "top" | "bottom", art: string, opacity: number): void {
  const box = panel.boundingBox(id);
  const height = Math.round(box.height);
  const lineY = id === "top" ? 0 : height - EDGE_LINE;

  panel.replace(
    id,
    `<g id="${id}"><g transform="translate(${box.x.toFixed(3)},${box.y.toFixed(3)})" opacity="${opacity}">` +
      `<rect width="${ART.width}" height="${height}" fill="none"/>` +
      `<g transform="scale(1,${(height / EDGE_BAND).toFixed(5)})">${art}</g>` +
      `<rect x="0" y="${lineY}" width="${ART.width}" height="${EDGE_LINE}" fill="url(#${EDGE_GRADIENT_ID})"/>` +
      `</g></g>`,
  );
}

const EDGE_GRADIENT_ID = "ov-edge-grad";

function edgeGradient(): string {
  const stops = GRADIENT.stops.map((s) => `<stop offset="${s.at}" stop-color="${hex(s.color)}"/>`).join("");
  return `<linearGradient id="${EDGE_GRADIENT_ID}" x1="0" y1="0" x2="1" y2="0">${stops}</linearGradient>`;
}

// ---------------------------------------------------------------- config files

/** desktoptheme/colors: Plasma's color scheme for panel popups. */
function popupColors(): string {
  const foreground = (normalText: Rgb) =>
    [
      `ForegroundNormal=${kdeRgb(normalText)}`,
      `ForegroundInactive=${kdeRgb(POPUP.textDim)}`,
      `ForegroundActive=${kdeRgb(POPUP.highlight)}`,
      `ForegroundLink=${kdeRgb(POPUP.link)}`,
      `ForegroundVisited=${kdeRgb(POPUP.visited)}`,
      `ForegroundNegative=${kdeRgb(POPUP.negative)}`,
      `ForegroundNeutral=${kdeRgb(POPUP.neutral)}`,
      `ForegroundPositive=${kdeRgb(POPUP.positive)}`,
      `DecorationFocus=${kdeRgb(POPUP.highlight)}`,
      `DecorationHover=${kdeRgb(POPUP.highlight)}`,
    ].join("\n");

  const group = (name: string, background: Rgb, alternate: Rgb, text: Rgb) =>
    `[Colors:${name}]\nBackgroundNormal=${kdeRgb(background)}\nBackgroundAlternate=${kdeRgb(alternate)}\n${foreground(text)}\n\n`;

  return (
    group("Window", POPUP.background, POPUP.backgroundAlt, POPUP.text) +
    group("View", POPUP.view, POPUP.background, POPUP.text) +
    group("Button", POPUP.button, POPUP.backgroundAlt, POPUP.text) +
    group("Header", POPUP.backgroundAlt, POPUP.background, POPUP.text) +
    group("Tooltip", POPUP.background, POPUP.backgroundAlt, POPUP.text) +
    group("Complementary", POPUP.view, POPUP.background, POPUP.text) +
    group("Selection", POPUP.highlight, POPUP.selectionAlt, POPUP.white)
  );
}

function metadata(): string {
  const data = {
    KPlugin: {
      Id: "orchid-velvet",
      Name: "Orchid Velvet",
      Description: "Breeze with a low-poly pink-to-purple panel",
      Authors: [{ Name: "local" }],
      License: "LGPL",
      Version: "2.0",
      EnabledByDefault: true,
    },
    "X-Plasma-API": "5.0",
  };
  return JSON.stringify(data, null, 2);
}

// ---------------------------------------------------------------- details

/**
 * A Breeze SVG as text, edited by element id. Breeze's panel files are simple and
 * machine-written (every piece is a `<g id=…>` or a single tag), so text edits are
 * enough; a full XML parser would only add a dependency.
 */
class SvgText {
  private text: string;

  constructor(text: string) {
    this.text = text;
  }

  element(id: string): string {
    const [start, end] = this.require(id);
    return this.text.slice(start, end);
  }

  replace(id: string, markup: string): void {
    const [start, end] = this.require(id);
    this.text = this.text.slice(0, start) + markup + this.text.slice(end);
  }

  removeIfPresent(id: string): void {
    if (this.span(id)) this.replace(id, "");
  }

  /** Fill a piece with a flat color instead of Breeze's theme color. */
  recolor(id: string, fill: string): void {
    if (!this.span(id)) return;
    const recolored = this.element(id)
      .replaceAll("fill:currentColor", `fill:${fill}`)
      .replaceAll('class="ColorScheme-Background"', "");
    this.replace(id, recolored);
  }

  /** Where a piece sits: its first `<rect>`, moved by its `<g>`'s transform. */
  boundingBox(id: string): { x: number; y: number; width: number; height: number } {
    const piece = this.element(id);
    const rect = /<rect\b[^>]*\/>/s.exec(piece)?.[0];
    if (!rect) throw new Error(`Breeze panel: no rect in '${id}'`);
    const [x, y] = [numberAttribute(rect, "x"), numberAttribute(rect, "y")];
    const [width, height] = [numberAttribute(rect, "width"), numberAttribute(rect, "height")];

    const transform = parseTransform(/<g[^>]*transform="([^"]*)"/.exec(piece)?.[1]);
    const corners = [
      { x, y },
      { x: x + width, y },
      { x, y: y + height },
      { x: x + width, y: y + height },
    ].map(transform);
    const xs = corners.map((p) => p.x);
    const ys = corners.map((p) => p.y);
    return { x: Math.min(...xs), y: Math.min(...ys), width: Math.max(...xs) - Math.min(...xs), height: Math.max(...ys) - Math.min(...ys) };
  }

  addDefinition(markup: string): void {
    this.text = this.text.replace("</defs>", `${markup}</defs>`);
  }

  append(markup: string): void {
    this.text = this.text.replace("</svg>", `${markup}\n</svg>`);
  }

  replaceAll(pattern: RegExp, replacement: string): void {
    this.text = this.text.replace(pattern, replacement);
  }

  toString(): string {
    return this.text;
  }

  private require(id: string): [number, number] {
    const span = this.span(id);
    if (!span) throw new Error(`Breeze panel: no element '${id}'`);
    return span;
  }

  /** Start and end of the element with this id: a whole `<g>…</g>`, or a single self-closed tag. */
  private span(id: string): [number, number] | null {
    const open = new RegExp(`<(\\w+)\\b[^>]*\\bid="${id}"[^>]*?(/?)>`, "s").exec(this.text);
    if (!open) return null;
    const start = open.index;
    const afterOpen = start + open[0].length;
    const [, tag, selfClosed] = open;
    if (selfClosed === "/" || tag !== "g") return [start, afterOpen];

    // Walk nested <g>s until this one closes.
    const groupTags = /<(\/?)g\b[^>]*?(\/?)>/gs;
    groupTags.lastIndex = afterOpen;
    let depth = 1;
    for (let tagMatch = groupTags.exec(this.text); tagMatch; tagMatch = groupTags.exec(this.text)) {
      const [, closing, selfClosing] = tagMatch;
      if (selfClosing === "/") continue;
      depth += closing ? -1 : 1;
      if (depth === 0) return [start, tagMatch.index + tagMatch[0].length];
    }
    throw new Error(`Breeze panel: '${id}' never closes`);
  }
}

function numberAttribute(tag: string, name: string): number {
  const value = new RegExp(`\\s${name}="([-\\d.e]+)"`).exec(tag)?.[1];
  if (value === undefined) throw new Error(`Breeze panel: no ${name}= in ${tag}`);
  return parseFloat(value);
}

/** A point mapper for an SVG `transform` attribute: `matrix(…)`, `translate(…)`, or none. */
function parseTransform(transform: string | undefined): (p: Point) => Point {
  if (!transform) return (p) => p;
  const n = (transform.match(/-?\d+(?:\.\d*)?(?:e-?\d+)?/g) ?? []).map(Number);
  const [a, b, c, d, e, f] = transform.startsWith("matrix") ? n : [1, 0, 0, 1, n[0], n[1] ?? 0];
  return ({ x, y }) => ({ x: a * x + c * y + e, y: b * x + d * y + f });
}

/** The part of a polygon between two horizontal lines (Sutherland-Hodgman clipping). */
function clipToBand(polygon: Point[], top: number, bottom: number): Point[] {
  const clipped = clipAgainst(polygon, (p) => p.y >= top, top);
  return clipped.length ? clipAgainst(clipped, (p) => p.y <= bottom, bottom) : [];
}

function clipAgainst(points: Point[], inside: (p: Point) => boolean, lineY: number): Point[] {
  const crossing = (from: Point, to: Point) => ({ x: from.x + ((to.x - from.x) * (lineY - from.y)) / (to.y - from.y), y: lineY });
  const result: Point[] = [];
  points.forEach((point, i) => {
    const previous = points[(i - 1 + points.length) % points.length];
    if (inside(point)) {
      if (!inside(previous)) result.push(crossing(previous, point));
      result.push(point);
    } else if (inside(previous)) {
      result.push(crossing(previous, point));
    }
  });
  return result;
}

main();
