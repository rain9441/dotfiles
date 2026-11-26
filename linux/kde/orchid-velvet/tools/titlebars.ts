/**
 * Title bars: the Orchid Velvet window decoration (a KDE "Aurorae" theme).
 *
 *   node titlebars.ts        → ../theme/aurorae/
 *
 * Active windows get a low-poly pink-to-purple title bar and an orchid glow;
 * inactive windows get a muted purple bar and a plain dark shadow.
 * Run ../install.sh afterwards to see the result.
 *
 * How Aurorae themes work: decoration.svg holds the window frame cut into nine
 * named pieces (corners, edges, center). KWin stretches the edges and center to
 * fit each window. Each button is its own SVG, with one piece per state.
 */
import { fromHex, Gradient, hex, kdeRgb, type GradientStop, type Rgb } from "./lib/color.ts";
import { facetsToSvg, gradientShading, lowPolyFacets } from "./lib/low-poly.ts";
import { SeededRandom } from "./lib/random.ts";
import { join } from "node:path";
import { THEME_DIR, writeThemeFile } from "./lib/theme-files.ts";

// ---------------------------------------------------------------- design

const THEME_NAME = "OrchidVelvet";

/** Frame geometry, in px. */
const TITLE_HEIGHT = 32;
const BORDER = 1; // thin gradient outline on the left, right and bottom
const SHADOW = { left: 16, right: 16, top: 10, bottom: 20 }; // room for the glow / shadow around the window
const ART_WIDTH = 1400; // the title art is drawn this wide, then stretched to the window
const MIDDLE_HEIGHT = 64; // size of the stretchable middle pieces

const FACETS = { cellSize: 30, jitter: 0.38 };
const SEED = 3;

/** Behind the window contents. Rarely visible. */
const WINDOW_BACKGROUND = "#160e21";

interface WindowLook {
  /** Aurorae's name for this state's pieces. */
  prefix: string;
  /** Title bar colors, left to right. */
  gradient: Gradient;
  /** How much each facet's lightness varies. */
  shade: number;
  /** The glow or shadow around the window. */
  halo: { color: Rgb; strength: number };
}

const ACTIVE: WindowLook = {
  prefix: "decoration",
  gradient: new Gradient([
    { at: 0.0, color: fromHex("#c852b2") }, // orchid pink
    { at: 0.45, color: fromHex("#8c3ec4") }, // magenta-violet
    { at: 1.0, color: fromHex("#1c0846") }, // deep dark purple
  ]),
  shade: 0.09,
  halo: { color: fromHex("#c446d2"), strength: 0.6 }, // orchid glow
};

const INACTIVE: WindowLook = {
  prefix: "decoration-inactive",
  gradient: new Gradient([
    { at: 0.0, color: fromHex("#3a2248") },
    { at: 1.0, color: fromHex("#1e122e") },
  ]),
  shade: 0.03,
  halo: { color: fromHex("#080012"), strength: 0.35 }, // dark shadow
};

const TITLE_TEXT = { active: fromHex("#fffaff"), inactive: fromHex("#9c8eb6") };

/** Buttons, in px. */
const BUTTON_SIZE = 24;
const BUTTON_SPACING = 6;

/** The symbol drawn on each button; `{color}` is filled in per state. */
const BUTTON_GLYPHS: Record<string, string> = {
  close: '<path d="M8,8 L16,16 M16,8 L8,16" stroke="{color}" stroke-width="1.8" stroke-linecap="round" fill="none"/>',
  minimize: '<path d="M7.5,15.5 L16.5,15.5" stroke="{color}" stroke-width="1.8" stroke-linecap="round" fill="none"/>',
  maximize: '<rect x="7.5" y="7.5" width="9" height="9" rx="1.5" stroke="{color}" stroke-width="1.6" fill="none"/>',
  restore:
    '<rect x="7" y="9.5" width="7.5" height="7.5" rx="1.3" stroke="{color}" stroke-width="1.5" fill="none"/>' +
    '<path d="M9.5,7.5 L15.5,7.5 Q17,7.5 17,9 L17,14.5" stroke="{color}" stroke-width="1.5" fill="none" stroke-linecap="round"/>',
};

// ---------------------------------------------------------------- main

function main(): void {
  writeAurorae("decoration.svg", decorationSvg());
  for (const kind of Object.keys(BUTTON_GLYPHS)) {
    writeAurorae(`${kind}.svg`, buttonSvg(kind));
  }
  writeAurorae(`${THEME_NAME}rc`, layoutConfig());
  writeAurorae("metadata.desktop", metadata());
  console.log("built", join(THEME_DIR, "aurorae"));
}

// ---------------------------------------------------------------- the frame

/**
 * decoration.svg: four sets of pieces, stacked vertically so they don't overlap.
 * Normal windows get the full nine-piece frame; maximized windows only a title bar.
 */
function decorationSvg(): string {
  const gradients = new SvgGradients();
  const sectionHeight = MIDDLE_HEIGHT + SHADOW.top + TITLE_HEIGHT + SHADOW.bottom + BORDER + 40;
  const sections = [
    new Frame(ACTIVE, gradients).pieces(0),
    new Frame(INACTIVE, gradients).pieces(sectionHeight),
    maximizedTitleBar("decoration-maximized", ACTIVE, 2 * sectionHeight),
    maximizedTitleBar("decoration-maximized-inactive", INACTIVE, 2 * sectionHeight + 60),
  ];

  const width = SHADOW.left + SHADOW.right + 2 * BORDER + ART_WIDTH;
  return svgDocument(
    width,
    2 * sectionHeight + 120,
    `<defs>${gradients.definitions()}</defs>\n` +
      // Tells Aurorae to stretch the edge pieces instead of tiling them.
      `<rect id="hint-stretch-borders" x="-10" y="-10" width="2" height="2" fill="none"/>\n` +
      sections.join("\n"),
  );
}

/**
 * The nine pieces of a window frame, laid out as a grid:
 *
 *   topleft     top      topright       ← glow above + the title bar
 *   left        center   right          ← glow at the sides + 1px border
 *   bottomleft  bottom   bottomright    ← 1px border + glow below
 *
 * Every piece draws its own share of the glow: straight edges fade straight out,
 * outer corners fade in an ellipse around the window corner, so they meet without seams.
 */
class Frame {
  private readonly look: WindowLook;
  private readonly gradients: SvgGradients;
  private readonly halo: HaloStop[];

  // Column widths and row heights of the grid above.
  private readonly leftWidth = SHADOW.left + BORDER;
  private readonly rightWidth = SHADOW.right + BORDER;
  private readonly topHeight = SHADOW.top + TITLE_HEIGHT;
  private readonly bottomHeight = SHADOW.bottom + BORDER;

  constructor(look: WindowLook, gradients: SvgGradients) {
    this.look = look;
    this.gradients = gradients;
    this.halo = haloFalloff(look.halo.color, look.halo.strength);
  }

  pieces(top: number): string {
    const { leftWidth: L, topHeight: T } = this;
    const [M, MH] = [ART_WIDTH, MIDDLE_HEIGHT];
    const piece = (name: string, x: number, y: number, width: number, height: number, body: string) =>
      `<g id="${this.look.prefix}-${name}" transform="translate(${x},${top + y})">` +
      `<rect width="${width}" height="${height}" fill="none"/>${body}</g>`;

    return [
      piece("topleft", 0, 0, L, T, this.topLeft()),
      piece("top", L, 0, M, T, this.top()),
      piece("topright", L + M, 0, this.rightWidth, T, this.topRight()),
      piece("left", 0, T, L, MH, this.left()),
      piece("center", L, T, M, MH, rect({ width: M, height: MH, fill: WINDOW_BACKGROUND })),
      piece("right", L + M, T, this.rightWidth, MH, this.right()),
      piece("bottomleft", 0, T + MH, L, this.bottomHeight, this.bottomLeft()),
      piece("bottom", L, T + MH, M, this.bottomHeight, this.bottom()),
      piece("bottomright", L + M, T + MH, this.rightWidth, this.bottomHeight, this.bottomRight()),
    ].join("\n");
  }

  // Each piece, in its own coordinates. The window edge is on the piece's inner side.

  private topLeft(): string {
    return (
      rect({ width: SHADOW.left, height: SHADOW.top, fill: this.cornerGlow(SHADOW.left, SHADOW.top, SHADOW.left, SHADOW.top) }) +
      this.glowAbove(SHADOW.left, BORDER) +
      rect({ y: SHADOW.top, width: SHADOW.left, height: TITLE_HEIGHT, fill: this.glowFrom(SHADOW.left, 0) }) +
      rect({ x: SHADOW.left, y: SHADOW.top, width: BORDER, height: TITLE_HEIGHT, fill: hex(this.look.gradient.start) })
    );
  }

  private top(): string {
    return this.glowAbove(0, ART_WIDTH) + `<g transform="translate(0,${SHADOW.top})">${titleBarArt(this.look)}</g>`;
  }

  private topRight(): string {
    return (
      rect({ x: BORDER, width: SHADOW.right, height: SHADOW.top, fill: this.cornerGlow(BORDER, SHADOW.top, SHADOW.right, SHADOW.top) }) +
      this.glowAbove(0, BORDER) +
      rect({ x: BORDER, y: SHADOW.top, width: SHADOW.right, height: TITLE_HEIGHT, fill: this.glowFrom(BORDER, this.rightWidth) }) +
      rect({ y: SHADOW.top, width: BORDER, height: TITLE_HEIGHT, fill: hex(this.look.gradient.end) })
    );
  }

  private left(): string {
    return (
      rect({ width: SHADOW.left, height: MIDDLE_HEIGHT, fill: this.glowFrom(SHADOW.left, 0) }) +
      rect({ x: SHADOW.left, width: BORDER, height: MIDDLE_HEIGHT, fill: hex(this.look.gradient.start) })
    );
  }

  private right(): string {
    return (
      rect({ x: BORDER, width: SHADOW.right, height: MIDDLE_HEIGHT, fill: this.glowFrom(BORDER, this.rightWidth) }) +
      rect({ width: BORDER, height: MIDDLE_HEIGHT, fill: hex(this.look.gradient.end) })
    );
  }

  private bottomLeft(): string {
    return (
      rect({ width: SHADOW.left, height: BORDER, fill: this.glowFrom(SHADOW.left, 0) }) +
      rect({ y: BORDER, width: SHADOW.left, height: SHADOW.bottom, fill: this.cornerGlow(SHADOW.left, BORDER, SHADOW.left, SHADOW.bottom) }) +
      this.glowBelow(SHADOW.left, BORDER) +
      rect({ x: SHADOW.left, width: BORDER, height: BORDER, fill: hex(this.look.gradient.start) })
    );
  }

  private bottom(): string {
    // The bottom border carries the full title gradient, left to right.
    const edge = this.gradients.linear(0, 0, ART_WIDTH, 0, gradientAsStops(this.look.gradient));
    return rect({ width: ART_WIDTH, height: BORDER, fill: edge }) + this.glowBelow(0, ART_WIDTH);
  }

  private bottomRight(): string {
    return (
      rect({ x: BORDER, width: SHADOW.right, height: BORDER, fill: this.glowFrom(BORDER, this.rightWidth) }) +
      rect({ x: BORDER, y: BORDER, width: SHADOW.right, height: SHADOW.bottom, fill: this.cornerGlow(BORDER, BORDER, SHADOW.right, SHADOW.bottom) }) +
      this.glowBelow(0, BORDER) +
      rect({ width: BORDER, height: BORDER, fill: hex(this.look.gradient.end) })
    );
  }

  // The glow building blocks.

  /** A strip of glow above the window, fading upward. */
  private glowAbove(x: number, width: number): string {
    return rect({ x, width, height: SHADOW.top, fill: this.gradients.linear(0, SHADOW.top, 0, 0, this.halo) });
  }

  /** A strip of glow below the window, fading downward. */
  private glowBelow(x: number, width: number): string {
    return rect({ x, y: BORDER, width, height: SHADOW.bottom, fill: this.gradients.linear(0, BORDER, 0, this.bottomHeight, this.halo) });
  }

  /** Glow fading sideways, from the window edge at `fromX` toward `toX`. */
  private glowFrom(fromX: number, toX: number): string {
    return this.gradients.linear(fromX, 0, toX, 0, this.halo);
  }

  /** Glow fading out in an ellipse around a window corner. */
  private cornerGlow(cornerX: number, cornerY: number, radiusX: number, radiusY: number): string {
    return this.gradients.radial(cornerX, cornerY, radiusX, radiusY, this.halo);
  }
}

/** Maximized windows have no border or glow: just the title bar art. */
function maximizedTitleBar(prefix: string, look: WindowLook, top: number): string {
  return (
    `<g id="${prefix}-center" transform="translate(0,${top})">` +
    `<rect width="${ART_WIDTH}" height="${TITLE_HEIGHT}" fill="none"/>${titleBarArt(look)}</g>`
  );
}

/** The low-poly title bar itself. Same seed every time, so normal and maximized bars match. */
function titleBarArt(look: WindowLook): string {
  const random = new SeededRandom(SEED);
  const area = { width: ART_WIDTH, height: TITLE_HEIGHT };
  const facets = lowPolyFacets({ ...area, ...FACETS }, random);
  return facetsToSvg(facets, gradientShading(look.gradient, area, look.shade, random), 0.6);
}

// ---------------------------------------------------------------- buttons

/** One button's SVG: a piece per state (hover, pressed, inactive window, …), stacked vertically. */
function buttonSvg(kind: string): string {
  const isClose = kind === "close";
  const hover = { fill: isClose ? "#e0457e" : "#ffffff", opacity: isClose ? 1 : 0.2 };
  const pressed = { ...hover, opacity: hover.opacity * 0.7 };
  const none = null;

  const states: { name: string; background: typeof hover | null; glyph: string }[] = [
    { name: "active", background: none, glyph: "#f6eefc" },
    { name: "hover", background: hover, glyph: "#ffffff" },
    { name: "pressed", background: pressed, glyph: "#ffffff" },
    { name: "deactivated", background: none, glyph: "#7d6a94" },
    { name: "inactive", background: none, glyph: "#9c8ab4" },
    { name: "hover-inactive", background: hover, glyph: "#ffffff" },
    { name: "pressed-inactive", background: pressed, glyph: "#ffffff" },
    { name: "deactivated-inactive", background: none, glyph: "#5e4f72" },
  ];

  const rowHeight = BUTTON_SIZE + 4;
  const pieces = states.map(({ name, background, glyph }, i) => {
    const circle = background
      ? `<circle cx="12" cy="12" r="11" fill="${background.fill}" fill-opacity="${background.opacity}"/>`
      : "";
    return (
      `<g id="${name}-center" transform="translate(0,${i * rowHeight})">` +
      `<rect width="${BUTTON_SIZE}" height="${BUTTON_SIZE}" fill="none"/>` +
      circle +
      BUTTON_GLYPHS[kind].replaceAll("{color}", glyph) +
      `</g>`
    );
  });
  return svgDocument(BUTTON_SIZE, states.length * rowHeight, pieces.join("\n"));
}

// ---------------------------------------------------------------- config files

/** OrchidVelvetrc: tells Aurorae how big everything is and where the buttons go. */
function layoutConfig(): string {
  const buttonTop = Math.floor((TITLE_HEIGHT - BUTTON_SIZE) / 2);
  return `[General]
ActiveTextColor=${kdeRgb(TITLE_TEXT.active)}
InactiveTextColor=${kdeRgb(TITLE_TEXT.inactive)}
TitleAlignment=Center
TitleVerticalAlignment=Center
Animation=120

[Layout]
BorderLeft=${BORDER}
BorderRight=${BORDER}
BorderBottom=${BORDER}
TitleEdgeTop=0
TitleEdgeBottom=0
TitleEdgeLeft=8
TitleEdgeRight=8
TitleEdgeTopMaximized=0
TitleEdgeBottomMaximized=0
TitleEdgeLeftMaximized=6
TitleEdgeRightMaximized=6
TitleBorderLeft=8
TitleBorderRight=8
TitleHeight=${TITLE_HEIGHT}
ButtonWidth=${BUTTON_SIZE}
ButtonHeight=${BUTTON_SIZE}
ButtonSpacing=${BUTTON_SPACING}
ButtonMarginTop=${buttonTop}
ButtonMarginTopMaximized=${buttonTop}
ExplicitButtonSpacer=10
PaddingTop=${SHADOW.top}
PaddingBottom=${SHADOW.bottom}
PaddingLeft=${SHADOW.left}
PaddingRight=${SHADOW.right}
`;
}

function metadata(): string {
  return `[Desktop Entry]
Name=Orchid Velvet
Comment=Low-poly pink to purple title bars
X-KDE-PluginInfo-Name=${THEME_NAME}
X-KDE-PluginInfo-Author=local
X-KDE-PluginInfo-Version=1.0
X-KDE-PluginInfo-License=GPL
X-Plasma-API=declarativeappletscript
`;
}

// ---------------------------------------------------------------- details

interface HaloStop {
  offset: number;
  color: string;
  opacity: number;
}

/** Glow stops that fade from `strength` at the window edge to nothing, easing out. */
function haloFalloff(color: Rgb, strength: number): HaloStop[] {
  return [0, 0.2, 0.4, 0.6, 0.8, 1].map((offset) => ({
    offset,
    color: hex(color),
    opacity: Math.round(strength * (1 - offset) ** 2.2 * 10000) / 10000,
  }));
}

function gradientAsStops(gradient: Gradient): HaloStop[] {
  return gradient.stops.map((stop: GradientStop) => ({ offset: stop.at, color: hex(stop.color), opacity: 1 }));
}

/** Collects the SVG gradient definitions a document uses; each method returns a `url(#id)` to fill with. */
class SvgGradients {
  private readonly defs: string[] = [];

  linear(x1: number, y1: number, x2: number, y2: number, stops: HaloStop[]): string {
    return this.add(
      (id) =>
        `<linearGradient id="${id}" gradientUnits="userSpaceOnUse" x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}">` +
        `${svgStops(stops)}</linearGradient>`,
    );
  }

  radial(cx: number, cy: number, radiusX: number, radiusY: number, stops: HaloStop[]): string {
    return this.add(
      (id) =>
        `<radialGradient id="${id}" gradientUnits="userSpaceOnUse" cx="0" cy="0" r="1" ` +
        `gradientTransform="matrix(${radiusX},0,0,${radiusY},${cx},${cy})">${svgStops(stops)}</radialGradient>`,
    );
  }

  definitions(): string {
    return this.defs.join("");
  }

  private add(markup: (id: string) => string): string {
    const id = `g${this.defs.length + 1}`;
    this.defs.push(markup(id));
    return `url(#${id})`;
  }
}

function svgStops(stops: HaloStop[]): string {
  return stops.map((s) => `<stop offset="${s.offset}" stop-color="${s.color}" stop-opacity="${s.opacity}"/>`).join("");
}

function rect(r: { x?: number; y?: number; width: number; height: number; fill: string }): string {
  const position = (r.x ? ` x="${r.x}"` : "") + (r.y ? ` y="${r.y}"` : "");
  return `<rect${position} width="${r.width}" height="${r.height}" fill="${r.fill}"/>`;
}

function svgDocument(width: number, height: number, body: string): string {
  return (
    `<?xml version="1.0" encoding="UTF-8"?>\n` +
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">\n${body}\n</svg>\n`
  );
}

function writeAurorae(name: string, contents: string): void {
  writeThemeFile(`aurorae/${name}`, contents);
}

main();
