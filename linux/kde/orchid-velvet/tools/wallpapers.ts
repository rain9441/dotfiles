/**
 * Wallpapers: ornamental 2560×1440 Orchid Velvet backgrounds.
 *
 *   node wallpapers.ts               → every design, into ../assets/wallpapers/
 *   node wallpapers.ts orchid-ice    → only designs whose name contains a word
 *
 * Each wallpaper is painted in layers, back to front:
 *
 *   background      textured purple, lit around the flower, cracked
 *   bead spirals    strings of glossy beads
 *   swooshes        big glossy brush strokes
 *   flourishes      gold and accent curls with leaves, plus fine white filigree
 *   flower          a large textured flower with a metal-and-gem center
 *   sparkles        four-point stars and dust
 *   finish          bloom (glow around bright things), vignette, film grain
 *
 * The designs below only differ in colors, layout and counts; the painting is shared.
 */
import { createCanvas, type SKRSContext2D } from "@napi-rs/canvas";
import { fromHex } from "./lib/color.ts";
import { SeededRandom } from "./lib/random.ts";
import { writeAssetFile } from "./lib/theme-files.ts";

// ---------------------------------------------------------------- designs

const WIDTH = 2560;
const HEIGHT = 1440;

interface Design {
  name: string;
  seed: number;
  palette: Palette;
  /** Center of the main flower, as a fraction of the screen (0..1). */
  focus: { x: number; y: number };
  flower: FlowerShape;
  /** Smaller flowers elsewhere, at a fraction of the screen and size. */
  extraFlowers: { x: number; y: number; scale: number; petals: number; rotation: number }[];
  beadSpirals: BeadSpiral[];
  swooshes: Swoosh[];
  counts: { cracks: number; flourishes: number; frontFlourishes: number; filigreeLines: number; filigreeCircles: number; sparkles: number; dust: number };
  /** Preferred direction (radians) for flourishes that aren't scattered evenly. */
  flourishDirection: number;
  /** How strongly bright things glow (0..1). */
  bloom: number;
  /** Flip the finished picture left to right. */
  mirror: boolean;
}

interface Palette {
  backgroundDark: string;
  backgroundMid: string;
  backgroundHighlight: string;
  petalDark: string;
  petalMid: string;
  petalLight: string;
  gold: string;
  accent: string;
  filigree: string;
  swoosh: string;
  gem: string;
  metal: "gold" | "silver";
}

interface FlowerShape {
  petals: number;
  rotation: number;
  /** Petal length and width (width as a fraction of length), in px at full size. */
  length: number;
  width: number;
  /** Petal outline: fullness near the base, sideways bend, how pointed the tip is. */
  fullness: number;
  bend: number;
  tip: number;
  /** Bumps around the metal center. */
  scallops: number;
}

/** Beads along a spiral that winds inward from `startRadius` to `endRadius`, shrinking as it goes. */
interface BeadSpiral {
  x: number; // center, as a fraction of the screen
  y: number;
  startRadius: number;
  endRadius: number;
  turns: number;
  startAngle: number;
  beadSpacing: number;
  startBeadSize: number;
  endBeadSize: number;
  color: "accent" | "gold";
  clockwise: boolean;
}

/** A tapering brush stroke that starts near the flower and curls tighter toward its end. */
interface Swoosh {
  offsetX: number; // from the flower center, in px
  offsetY: number;
  angle: number;
  length: number;
  width: number;
  bend: number;
  turns: number;
  curlPower: number;
}

const BASE: Omit<Design, "name" | "seed"> = {
  palette: {
    backgroundDark: "#07030d",
    backgroundMid: "#3a1663",
    backgroundHighlight: "#7a3fb8",
    petalDark: "#2e0f55",
    petalMid: "#6a2db5",
    petalLight: "#c49bff",
    gold: "#ffd23f",
    accent: "#ffffff",
    filigree: "#f3eaff",
    swoosh: "#7f45d1",
    gem: "#ffffff",
    metal: "silver",
  },
  focus: { x: 0.64, y: 0.46 },
  flower: { petals: 5, rotation: 0.4, length: 520, width: 0.3, fullness: 0.6, bend: 0, tip: 0, scallops: 12 },
  extraFlowers: [],
  beadSpirals: [],
  swooshes: [],
  counts: { cracks: 55, flourishes: 46, frontFlourishes: 14, filigreeLines: 70, filigreeCircles: 18, sparkles: 150, dust: 260 },
  flourishDirection: 0,
  bloom: 0.7,
  mirror: false,
};

const SPIRAL_LEFT: BeadSpiral[] = [
  { x: 0.21, y: 0.6, startRadius: 470, endRadius: 70, turns: 1.55, startAngle: 0.35, beadSpacing: 54, startBeadSize: 17, endBeadSize: 5, color: "accent", clockwise: true },
];
const SPIRAL_LEFT_AND_CORNER: BeadSpiral[] = [
  { x: 0.2, y: 0.62, startRadius: 430, endRadius: 90, turns: 1.3, startAngle: 0.2, beadSpacing: 50, startBeadSize: 15, endBeadSize: 6, color: "accent", clockwise: true },
  { x: 0.86, y: 0.15, startRadius: 160, endRadius: 40, turns: 1.0, startAngle: 2.2, beadSpacing: 34, startBeadSize: 9, endBeadSize: 4, color: "gold", clockwise: false },
];
const RING: BeadSpiral[] = [
  { x: 0.5, y: 0.5, startRadius: 690, endRadius: 520, turns: 0.62, startAngle: 2.1, beadSpacing: 52, startBeadSize: 15, endBeadSize: 7, color: "accent", clockwise: true },
  { x: 0.5, y: 0.5, startRadius: 690, endRadius: 520, turns: 0.62, startAngle: 2.1 + Math.PI, beadSpacing: 52, startBeadSize: 15, endBeadSize: 7, color: "gold", clockwise: true },
];
const SWOOSHES_DOWN_LEFT: Swoosh[] = [
  { offsetX: -120, offsetY: 160, angle: 2.25, length: 1150, width: 30, bend: 1.9, turns: 7.0, curlPower: 3.0 },
  { offsetX: -80, offsetY: 200, angle: 1.95, length: 640, width: 15, bend: 1.2, turns: -6.5, curlPower: 3.5 },
];
const SWOOSHES_OPPOSITE: Swoosh[] = [
  { offsetX: -110, offsetY: 140, angle: 2.25, length: 1000, width: 28, bend: 1.9, turns: 7.0, curlPower: 3.0 },
  { offsetX: 110, offsetY: -140, angle: 2.25 + Math.PI, length: 1000, width: 28, bend: 1.9, turns: 7.0, curlPower: 3.0 },
];

const DESIGNS: Design[] = [
  {
    ...BASE,
    name: "03-midnight-cyan",
    seed: 33,
    palette: { ...BASE.palette, accent: "#4fd8ff", gem: "#4fd8ff", backgroundDark: "#040208", backgroundMid: "#1c0b36", petalMid: "#5a2aa8" },
    focus: { x: 0.63, y: 0.45 },
    flower: { ...BASE.flower, petals: 6, rotation: 0, length: 470, width: 0.27 },
    beadSpirals: SPIRAL_LEFT_AND_CORNER,
    swooshes: SWOOSHES_DOWN_LEFT,
  },
  {
    ...BASE,
    name: "06-orchid-ice",
    seed: 66,
    palette: { ...BASE.palette, accent: "#9fe9ff", gem: "#c7a4ff" },
    focus: { x: 0.5, y: 0.5 },
    flower: { ...BASE.flower, petals: 8, rotation: 0.2, length: 470, width: 0.2, fullness: 0.55, tip: 0.6, scallops: 16 },
    beadSpirals: RING,
    swooshes: SWOOSHES_OPPOSITE,
    counts: { ...BASE.counts, filigreeLines: 110, filigreeCircles: 26 },
  },
  {
    ...BASE,
    name: "08-nebula-mint",
    seed: 88,
    palette: { ...BASE.palette, accent: "#6dffb3", gem: "#6dffb3", metal: "gold", backgroundMid: "#24104a" },
    focus: { x: 0.66, y: 0.5 },
    flower: { ...BASE.flower, petals: 6, rotation: 0.3, length: 480 },
    extraFlowers: [{ x: 0.86, y: 0.17, scale: 0.38, petals: 5, rotation: 0.1 }],
    beadSpirals: SPIRAL_LEFT,
    swooshes: SWOOSHES_DOWN_LEFT,
    mirror: true,
  },
  {
    ...BASE,
    name: "09-eggplant-rose",
    seed: 99,
    palette: { ...BASE.palette, accent: "#ff8fb8", gem: "#ff8fb8", metal: "gold", backgroundMid: "#2c0d3a", petalMid: "#7b2a95", petalLight: "#e5a6ff" },
    flower: { ...BASE.flower, petals: 5, rotation: 0.9, bend: 0.35 },
    beadSpirals: SPIRAL_LEFT,
    swooshes: SWOOSHES_DOWN_LEFT,
  },
  {
    ...BASE,
    name: "10-void-electric",
    seed: 1010,
    palette: { ...BASE.palette, accent: "#3d8bff", gem: "#3d8bff", backgroundDark: "#020104", backgroundMid: "#170a2c", petalMid: "#5b23b0" },
    focus: { x: 0.6, y: 0.48 },
    flower: { ...BASE.flower, petals: 4, rotation: 0, fullness: 0.45, tip: 0.9 },
    beadSpirals: SPIRAL_LEFT_AND_CORNER,
    swooshes: SWOOSHES_DOWN_LEFT,
    counts: { ...BASE.counts, sparkles: 230, dust: 420 },
    bloom: 0.9,
  },
];

// ---------------------------------------------------------------- main

function main(): void {
  const wanted = process.argv.slice(2);
  for (const design of DESIGNS) {
    if (wanted.length > 0 && !wanted.some((word) => design.name.includes(word))) continue;
    const jpeg = paintWallpaper(design);
    console.log("wrote", writeAssetFile(`wallpapers/${design.name}.jpg`, jpeg));
  }
}

/** The recipe: every layer, back to front. */
function paintWallpaper(design: Design): Uint8Array {
  const random = new SeededRandom(design.seed);
  const colors = paletteColors(design.palette);
  const focus = { x: design.focus.x * WIDTH, y: design.focus.y * HEIGHT };
  const scene = new Scene(paintBackground(design, colors, focus, random));

  scene.place(paintCracks(design, colors, random));

  for (const spiral of design.beadSpirals) {
    scene.place(paintBeadSpiral(spiral, colors), { shadow: { blur: 4, x: 4, y: 5, opacity: 0.6 }, glow: 0.15 });
  }
  for (const swoosh of design.swooshes) {
    scene.place(paintSwoosh(swoosh, focus, colors.swoosh), { shadow: { blur: 7, x: 8, y: 10, opacity: 0.65 } });
  }

  // Ornament behind the flower. Drawn first, placed filigree-first so the curls sit on top.
  const flourishes = paintFlourishes(design, colors, focus, random);
  const filigree = paintFiligree(design, colors, focus, random);
  scene.place(filigree, { glow: 0.25 });
  scene.place(flourishes, { shadow: { blur: 3, x: 3, y: 4, opacity: 0.55 }, glow: 0.35 });

  placeFlower(scene, design, colors, focus, 1, design.flower.petals, design.flower.rotation, random);
  scene.place(paintFrontFlourishes(design, colors, focus, random), { shadow: { blur: 3, x: 3, y: 4, opacity: 0.6 }, glow: 0.3 });
  placeJewel(scene, design, colors, focus, 1);

  for (const extra of design.extraFlowers) {
    const center = { x: extra.x * WIDTH, y: extra.y * HEIGHT };
    placeFlower(scene, design, colors, center, extra.scale, extra.petals, extra.rotation, random);
    placeJewel(scene, design, colors, center, extra.scale);
  }

  scene.place(paintSparkles(design, colors, focus, random), { glow: 1 });

  scene.addBloom(design.bloom);
  scene.addVignetteAndGrain(random);
  return scene.toJpeg(design.mirror);
}

// ---------------------------------------------------------------- layers

/**
 * Textured purple: layered noise for a grungy surface, pooled light around the flower,
 * darker blotches, fine specks, and darkening toward the edges.
 */
function paintBackground(design: Design, colors: Colors, focus: Point, random: SeededRandom): Picture {
  const broad = noise(random, 2, 8);
  const medium = noise(random, 10, 5);
  const fine = noise(random, 40, 4);
  const specks = noise(random, 90, 2);
  const lightRadius = 0.42 * WIDTH;
  const picture = new Float32Array(PIXELS * 3);

  for (let y = 0; y < HEIGHT; y++) {
    for (let x = 0; x < WIDTH; x++) {
      const i = y * WIDTH + x;
      const distance2 = ((x - focus.x) ** 2 + (y - focus.y) ** 2) / (2 * lightRadius ** 2);
      const light = 0.25 + 0.95 * Math.exp(-distance2);

      let color = mixColor(colors.backgroundDark, colors.backgroundMid, clamp01((0.35 + 0.9 * broad[i]) * light));
      color = addColor(color, colors.backgroundHighlight, smooth(0.45, 0.85, broad[i] * 0.6 + medium[i] * 0.4) * light * 0.45);

      let brightness = 1;
      brightness *= 1 - 0.55 * smooth(0.55, 0.8, medium[i]) * (0.5 + 0.5 * fine[i]); // blotches
      brightness *= 0.8 + 0.4 * fine[i]; // texture
      brightness *= 1 - 0.25 * smooth(0.78, 0.9, specks[i]); // specks
      brightness *= 1 - 0.65 * smooth(0.55, 1.45, distanceFromCenter(x, y)); // edges

      setPixel(picture, i, scaleColor(color, brightness));
    }
  }
  return picture;
}

/** Thin dark cracks wandering across the background, each with a faint highlight beside it. */
function paintCracks(design: Design, colors: Colors, random: SeededRandom): Layer {
  const layer = new Layer();
  const ctx = layer.ctx;
  for (let n = 0; n < design.counts.cracks; n++) {
    let point = { x: random.between(0, WIDTH), y: random.between(0, HEIGHT) };
    let heading = random.between(0, TAU);
    const path = [point];
    for (let step = random.integer(8, 40); step > 0; step--) {
      heading += random.normal(0, 0.45);
      const stride = random.between(6, 22);
      point = { x: point.x + Math.cos(heading) * stride, y: point.y + Math.sin(heading) * stride };
      path.push(point);
    }
    strokePath(ctx, path, random.between(1, 2.6), css(BLACK, random.between(0.4, 0.7)));
    strokePath(ctx, path.map((p) => ({ x: p.x + 1.5, y: p.y + 1.5 })), 1.2, css(colors.backgroundHighlight, 0.18));
  }
  return layer;
}

/** Glossy beads along a spiral, each shaded like a small sphere. */
function paintBeadSpiral(spiral: BeadSpiral, colors: Colors): Layer {
  const layer = new Layer();
  const ctx = layer.ctx;
  const center = { x: spiral.x * WIDTH, y: spiral.y * HEIGHT };
  const color = colors[spiral.color];
  const direction = spiral.clockwise ? 1 : -1;
  const totalAngle = spiral.turns * TAU;

  for (let angle = 0; angle < totalAngle; ) {
    const progress = angle / totalAngle;
    const radius = spiral.startRadius * (spiral.endRadius / spiral.startRadius) ** progress;
    const theta = spiral.startAngle + direction * angle;
    const bead = { x: center.x + radius * Math.cos(theta), y: center.y + radius * Math.sin(theta) };
    const size = spiral.startBeadSize * (1 - progress) + spiral.endBeadSize * progress;
    fillSphere(ctx, bead, size, color);
    angle += spiral.beadSpacing / radius; // even spacing along the curve
  }
  return layer;
}

/** A big tapering stroke: dark rim, main color, and a glossy highlight along one side. */
function paintSwoosh(swoosh: Swoosh, focus: Point, color: Color): Layer {
  const layer = new Layer();
  const ctx = layer.ctx;
  const start = { x: focus.x + swoosh.offsetX, y: focus.y + swoosh.offsetY };
  const curl = { start: swoosh.bend / swoosh.length, end: (swoosh.turns * (swoosh.curlPower + 1)) / swoosh.length, power: swoosh.curlPower };
  const curve = curlingCurve(start, swoosh.angle, swoosh.length, curl);
  const widths = curve.map((p) => swoosh.width * (1 - p.along) ** 0.75 + 0.8);

  fillTaperedStroke(ctx, curve, widths, css(scaleColor(color, 0.55)));
  fillTaperedStroke(ctx, curve, widths.map((w) => w * 0.82), css(color));
  const glossLine = offsetCurve(curve, widths.map((w) => -w * 0.35));
  fillTaperedStroke(ctx, glossLine, widths.map((w) => w * 0.28), css(mixColor(color, WHITE, 0.6), 0.75));
  return layer;
}

/** Gold and accent curls radiating from behind the flower, some with leaves and side curls. */
function paintFlourishes(design: Design, colors: Colors, focus: Point, random: SeededRandom): Layer {
  const layer = new Layer();
  const ctx = layer.ctx;
  for (let n = 0; n < design.counts.flourishes; n++) {
    const direction = random.chance(0.6) ? random.between(0, TAU) : random.normal(design.flourishDirection, 1);
    const start = pointAt(focus, direction, random.between(30, 160));
    const length = random.between(220, 800);
    const curve = curlingCurve(start, direction + random.between(-0.7, 0.7), length, randomCurl(random, length));

    const kind = random.next();
    const style =
      kind < 0.55 ? { color: colors.gold, width: random.between(2.5, 6.5), leafy: true }
      : kind < 0.82 ? { color: colors.accent, width: random.between(2.5, 7.5), leafy: true }
      : { color: colors.filigree, width: random.between(1.2, 2.2), leafy: false };
    const fill = css(style.color);
    const widths = curve.map((p) => style.width * (1 - p.along) ** 0.7 + 0.7);
    fillTaperedStroke(ctx, curve, widths, fill);

    if (style.leafy && random.chance(0.6)) {
      const leaves = random.integer(2, 8);
      for (let j = 0; j < leaves; j++) {
        const at = curve[Math.floor(random.between(0.15, 0.85) * (curve.length - 1))];
        const side = j % 2 ? 1 : -1;
        fillLeaf(ctx, at, at.angle + side * random.between(0.6, 1.1), random.between(12, 30), fill);
      }
    }
    if (random.chance(0.5)) {
      const index = Math.floor(random.between(0.2, 0.7) * (curve.length - 1));
      const at = curve[index];
      const branchLength = random.between(50, 130);
      const branch = curlingCurve(at, at.angle + random.pick(-0.6, 0.6), branchLength, randomCurl(random, 90, random.between(4, 7)));
      fillTaperedStroke(ctx, branch, branch.map((p) => widths[index] * 0.6 * (1 - p.along) + 0.5), fill);
    }
  }
  return layer;
}

/** Fine white lines and small circles (some with a spiral inside), scattered around the flower. */
function paintFiligree(design: Design, colors: Colors, focus: Point, random: SeededRandom): Layer {
  const layer = new Layer();
  const ctx = layer.ctx;
  for (let n = 0; n < design.counts.filigreeLines; n++) {
    const direction = random.between(0, TAU);
    const distance = Math.abs(random.normal(0, 380)) + 60;
    const start = { x: focus.x + Math.cos(direction) * distance * 1.1, y: focus.y + Math.sin(direction) * distance * 0.85 };
    const length = random.between(100, 420);
    const curve = curlingCurve(start, random.between(0, TAU), length, randomCurl(random, length, random.between(5, 12)));
    strokePath(ctx, curve, random.between(1, 2), css(colors.filigree, random.between(0.45, 0.85)));
  }
  for (let n = 0; n < design.counts.filigreeCircles; n++) {
    const direction = random.between(0, TAU);
    const distance = random.between(220, 560);
    const center = { x: focus.x + Math.cos(direction) * distance * 1.15, y: focus.y + Math.sin(direction) * distance * 0.85 };
    const radius = random.between(18, 55);
    strokeCircle(ctx, center, radius, 1.4, css(colors.filigree, 0.7));
    if (random.chance(0.7)) {
      const startAngle = random.between(0, TAU);
      const spiral = Array.from({ length: 400 }, (_, k) => {
        const angle = (k / 399) * 3.2 * TAU;
        return pointAt(center, angle + startAngle, radius * 0.85 * Math.exp(-angle / 9));
      });
      strokePath(ctx, spiral, 1.1, css(colors.filigree, 0.6));
    }
  }
  return layer;
}

/** Shorter curls that overlap the petals, so the flower looks woven in. */
function paintFrontFlourishes(design: Design, colors: Colors, focus: Point, random: SeededRandom): Layer {
  const layer = new Layer();
  const ctx = layer.ctx;
  for (let n = 0; n < design.counts.frontFlourishes; n++) {
    const direction = random.between(0, TAU);
    const length = random.between(200, 520);
    const curve = curlingCurve(pointAt(focus, direction, 60), direction + random.between(-0.5, 0.5), length, randomCurl(random, length));
    const fill = css(random.chance(0.65) ? colors.gold : colors.accent);
    const width = random.between(1.5, 3.5);
    fillTaperedStroke(ctx, curve, curve.map((p) => width * (1 - p.along) ** 0.7 + 0.6), fill);
    for (let leaves = random.integer(0, 5); leaves > 0; leaves--) {
      const at = curve[Math.floor(random.between(0.25, 0.9) * (curve.length - 1))];
      fillLeaf(ctx, at, at.angle + random.pick(-1, 1) * random.between(0.6, 1.1), random.between(10, 22), fill);
    }
  }
  return layer;
}

/**
 * The flower: petals painted as one silhouette, then colored pixel by pixel. Petal centers
 * are lighter than their edges, with mottled light spots, dark flecks, and light from above.
 */
function placeFlower(scene: Scene, design: Design, colors: Colors, center: Point, scale: number, petals: number, rotation: number, random: SeededRandom): void {
  const shape = design.flower;
  const length = shape.length * scale;
  const outlines = Array.from({ length: petals }, (_, i) => ({
    angle: rotation + (i * TAU) / petals + random.normal(0, 0.06),
    length: length * random.between(0.9, 1.08),
    bend: shape.bend * random.between(0.6, 1.2),
  }));

  const silhouette = new Layer();
  const edges = new Layer();
  for (const petal of outlines) {
    const outline = petalOutline(center, petal.angle, 20 * scale, petal.length, shape.width * length, shape.fullness, petal.bend, shape.tip);
    fillPath(silhouette.ctx, outline, css(WHITE));
    strokePath(edges.ctx, [...outline, outline[0]], 2.2 * scale, css(colors.petalLight, 0.55));
  }

  const coverage = silhouette.pixels().alpha;
  const interior = blur(coverage, WIDTH, HEIGHT, 14 * scale).map((v) => clamp01(v * 1.6 - 0.5));
  const mottling = noise(random, 12, 5);
  const fineMottling = noise(random, 30, 3);
  const flecks = noise(random, 60, 2);

  const color = new Float32Array(PIXELS * 3);
  for (let i = 0; i < PIXELS; i++) {
    if (coverage[i] === 0) continue;
    const y = Math.floor(i / WIDTH);
    const spots = smooth(0.52, 0.68, mottling[i] * 0.75 + fineMottling[i] * 0.25);
    let petal = mixColor(colors.petalDark, colors.petalMid, interior[i]);
    petal = mixColor(petal, colors.petalLight, spots * 0.85 * (0.4 + 0.6 * interior[i]));
    petal = scaleColor(petal, 0.85 + 0.3 * (1 - y / HEIGHT));
    petal = mixColor(petal, scaleColor(colors.petalDark, 0.6), smooth(0.8, 0.9, flecks[i]) * 0.6);
    setPixel(color, i, scaleColor(petal, coverage[i]));
  }

  scene.place({ color, alpha: coverage }, { shadow: { blur: 10 * scale, x: Math.floor(10 * scale), y: Math.floor(14 * scale), opacity: 0.75 } });
  scene.place(edges);
}

/** The flower's center: two scalloped metal rings around a domed gem with a reflection and gloss. */
function placeJewel(scene: Scene, design: Design, colors: Colors, center: Point, scale: number): void {
  const layer = new Layer();
  const ctx = layer.ctx;
  const radius = 150 * scale;
  const metal = METALS[design.palette.metal].map(colorFromHex);
  const rim = scaleColor(metal[3], 0.6);
  const scallops = design.flower.scallops;
  const metalFill = (reversed: boolean) =>
    linearGradient(ctx, { x: center.x - radius, y: center.y - radius }, { x: center.x + radius, y: center.y + radius }, reversed ? [...metal].reverse() : metal);

  fillPath(ctx, scallopedCircle(center, radius, scallops, 0.13, 0), metalFill(false));
  strokePath(ctx, closed(scallopedCircle(center, radius, scallops, 0.13, 0)), 2 * scale, css(rim, 0.8));
  fillPath(ctx, scallopedCircle(center, radius * 0.84, scallops, 0.1, TAU / scallops / 2), metalFill(true));
  strokePath(ctx, closed(scallopedCircle(center, radius * 0.84, scallops, 0.1, TAU / scallops / 2)), 1.5 * scale, css(rim, 0.6));
  fillCircle(ctx, center, radius * 0.7, metalFill(false));
  fillCircle(ctx, center, radius * 0.66, css(scaleColor(metal[3], 0.4)));

  const gemRadius = radius * 0.63;
  fillGem(ctx, center, gemRadius, colors.gem);

  scene.place(layer, { shadow: { blur: 9 * scale, x: Math.floor(8 * scale), y: Math.floor(12 * scale), opacity: 0.8 }, glow: 0.12 });
}

/** Four-point stars and specks of dust, clustered around the flower. */
function paintSparkles(design: Design, colors: Colors, focus: Point, random: SeededRandom): Layer {
  const layer = new Layer();
  const ctx = layer.ctx;
  const sparkleColor = (whiteOdds: number, goldOdds: number) => {
    const roll = random.next();
    return roll < whiteOdds ? WHITE : roll < goldOdds ? colors.gold : colors.accent;
  };

  for (let n = 0; n < design.counts.sparkles; n++) {
    const nearFlower = random.chance(0.55);
    const at = nearFlower
      ? { x: random.normal(focus.x, 520), y: random.normal(focus.y, 360) }
      : { x: random.between(0, WIDTH), y: random.between(0, HEIGHT) };
    const size = 5 + 30 * random.next() ** 3; // mostly small, a few big
    const color = sparkleColor(0.4, 0.72);
    const tilt = random.chance(0.6) ? 0 : random.between(-0.5, 0.5);
    fillPath(ctx, starOutline(at, size, tilt - Math.PI / 2, random.between(0.12, 0.22), random.pick(1, 1, 1.35)), css(color));
  }
  for (let n = 0; n < design.counts.dust; n++) {
    const x = random.chance(0.6) ? random.normal(focus.x, 650) : random.between(0, WIDTH);
    const y = random.chance(0.6) ? random.normal(focus.y, 420) : random.between(0, HEIGHT);
    const color = sparkleColor(0.4, 0.75);
    fillCircle(ctx, { x, y }, random.between(0.8, 3), css(color, random.between(0.4, 1)));
  }
  return layer;
}

// ---------------------------------------------------------------- the scene

interface Shadow {
  blur: number;
  x: number;
  y: number;
  opacity: number;
}

/** The picture being built, plus a record of bright things for the final bloom. */
class Scene {
  private readonly picture: Picture;
  private readonly glow = new Float32Array(PIXELS * 3);

  constructor(background: Picture) {
    this.picture = background;
  }

  /** Lay a layer on top, optionally casting a soft shadow first and adding to the bloom. */
  place(layer: Layer | LayerPixels, options: { shadow?: Shadow; glow?: number } = {}): void {
    const pixels = layer instanceof Layer ? layer.pixels() : layer;
    if (options.shadow) this.castShadow(pixels.alpha, options.shadow);
    this.paintOver(pixels);
    if (options.glow) for (let i = 0; i < this.glow.length; i++) this.glow[i] += pixels.color[i] * options.glow;
  }

  /** Make bright things glow: blur the recorded highlights and screen them over the picture. */
  addBloom(strength: number): void {
    const halfWidth = WIDTH / 2;
    const halfHeight = HEIGHT / 2;
    for (let channel = 0; channel < 3; channel++) {
      const half = new Float32Array(halfWidth * halfHeight);
      for (let y = 0; y < halfHeight; y++) for (let x = 0; x < halfWidth; x++) half[y * halfWidth + x] = this.glow[((2 * y) * WIDTH + 2 * x) * 3 + channel];
      const tight = blur(half, halfWidth, halfHeight, 4);
      const wide = blur(half, halfWidth, halfHeight, 18);
      for (let i = 0; i < PIXELS; i++) {
        const halfIndex = Math.floor(Math.floor(i / WIDTH) / 2) * halfWidth + Math.floor((i % WIDTH) / 2);
        const bloom = clamp01((tight[halfIndex] * 0.55 + wide[halfIndex] * 0.6) * strength);
        const p = i * 3 + channel;
        this.picture[p] = 1 - (1 - this.picture[p]) * (1 - bloom); // "screen" blend
      }
    }
  }

  /** Darken the edges slightly and add fine film grain. */
  addVignetteAndGrain(random: SeededRandom): void {
    for (let i = 0; i < PIXELS; i++) {
      const vignette = 1 - 0.35 * smooth(0.75, 1.5, distanceFromCenter(i % WIDTH, Math.floor(i / WIDTH)));
      for (let channel = 0; channel < 3; channel++) {
        const p = i * 3 + channel;
        this.picture[p] = clamp01(this.picture[p] * vignette + random.normal(0, 0.012));
      }
    }
  }

  toJpeg(mirror: boolean): Uint8Array {
    const canvas = createCanvas(WIDTH, HEIGHT);
    const ctx = canvas.getContext("2d");
    const image = ctx.createImageData(WIDTH, HEIGHT);
    for (let y = 0; y < HEIGHT; y++) {
      for (let x = 0; x < WIDTH; x++) {
        const source = (y * WIDTH + (mirror ? WIDTH - 1 - x : x)) * 3;
        const target = (y * WIDTH + x) * 4;
        image.data[target] = this.picture[source] * 255 + 0.5;
        image.data[target + 1] = this.picture[source + 1] * 255 + 0.5;
        image.data[target + 2] = this.picture[source + 2] * 255 + 0.5;
        image.data[target + 3] = 255;
      }
    }
    ctx.putImageData(image, 0, 0);
    return canvas.encodeSync("jpeg", 95);
  }

  private paintOver({ color, alpha }: LayerPixels): void {
    for (let i = 0; i < PIXELS; i++) {
      if (alpha[i] === 0) continue;
      for (let channel = 0; channel < 3; channel++) {
        const p = i * 3 + channel;
        this.picture[p] = color[p] + this.picture[p] * (1 - alpha[i]);
      }
    }
  }

  private castShadow(alpha: Mask, shadow: Shadow): void {
    const soft = blur(alpha, WIDTH, HEIGHT, shadow.blur);
    for (let y = 0; y < HEIGHT; y++) {
      const sourceY = y - shadow.y;
      if (sourceY < 0 || sourceY >= HEIGHT) continue;
      for (let x = 0; x < WIDTH; x++) {
        const sourceX = x - shadow.x;
        if (sourceX < 0 || sourceX >= WIDTH) continue;
        const darkness = soft[sourceY * WIDTH + sourceX] * shadow.opacity;
        if (darkness === 0) continue;
        const p = (y * WIDTH + x) * 3;
        for (let channel = 0; channel < 3; channel++) {
          this.picture[p + channel] = this.picture[p + channel] * (1 - darkness) + SHADOW_COLOR[channel] * darkness;
        }
      }
    }
  }
}

/** A transparent full-size canvas to draw one kind of thing on. */
class Layer {
  readonly ctx: SKRSContext2D;

  constructor() {
    this.ctx = createCanvas(WIDTH, HEIGHT).getContext("2d");
    this.ctx.lineCap = "round";
    this.ctx.lineJoin = "round";
  }

  /** The layer's pixels, as premultiplied color plus coverage. */
  pixels(): LayerPixels {
    const rgba = this.ctx.getImageData(0, 0, WIDTH, HEIGHT).data;
    const color = new Float32Array(PIXELS * 3);
    const alpha = new Float32Array(PIXELS);
    for (let i = 0; i < PIXELS; i++) {
      const a = rgba[i * 4 + 3] / 255;
      alpha[i] = a;
      for (let channel = 0; channel < 3; channel++) color[i * 3 + channel] = (rgba[i * 4 + channel] / 255) * a;
    }
    return { color, alpha };
  }
}

// ---------------------------------------------------------------- shapes

/** A point along a curve: position, heading, and how far along the curve it is (0..1). */
interface CurvePoint extends Point {
  angle: number;
  along: number;
}

interface Curl {
  /** Curvature at the start and how much it adds by the end (radians per px). */
  start: number;
  end: number;
  /** How late the curl kicks in: higher = straighter for longer, then a tight curl. */
  power: number;
}

/** A curve that starts gently and curls ever tighter toward its end, like a fern frond. */
function curlingCurve(start: Point, heading: number, length: number, curl: Curl, step = 1.5): CurvePoint[] {
  const count = Math.max(2, Math.floor(length / step));
  const points: CurvePoint[] = [];
  let { x, y } = start;
  let angle = heading;
  for (let i = 0; i < count; i++) {
    const along = i / (count - 1);
    if (i > 0) {
      x += Math.cos(angle) * step;
      y += Math.sin(angle) * step;
    }
    angle += (curl.start + curl.end * along ** curl.power) * step;
    points.push({ x, y, angle, along });
  }
  return points;
}

/** A random curl for a curve of this length: gentle bend, then 4.5–10 half-turns (or `turns`) at the end. */
function randomCurl(random: SeededRandom, length: number, turns = random.between(4.5, 10)): Curl {
  const power = random.between(2.5, 4.5);
  const bend = random.between(-1.4, 1.4);
  const direction = random.pick(-1, 1);
  return { start: bend / length, end: direction * Math.min((turns * (power + 1)) / length, 1 / 5), power };
}

/** Slide each point sideways (perpendicular to the curve) by its distance. */
function offsetCurve(curve: CurvePoint[], distances: number[]): CurvePoint[] {
  const normals = curveNormals(curve);
  return curve.map((p, i) => ({ ...p, x: p.x + normals[i].x * distances[i], y: p.y + normals[i].y * distances[i] }));
}

/** Fill a stroke along the curve whose half-width at each point is given. */
function fillTaperedStroke(ctx: SKRSContext2D, curve: CurvePoint[], halfWidths: number[], fill: string): void {
  const left = offsetCurve(curve, halfWidths);
  const right = offsetCurve(curve, halfWidths.map((w) => -w));
  fillPath(ctx, [...left, ...right.reverse()], fill);
}

function curveNormals(curve: Point[]): Point[] {
  return curve.map((_, i) => {
    const before = curve[Math.max(0, i - 1)];
    const after = curve[Math.min(curve.length - 1, i + 1)];
    const dx = after.x - before.x;
    const dy = after.y - before.y;
    const length = Math.hypot(dx, dy) + 1e-9;
    return { x: -dy / length, y: dx / length };
  });
}

function fillLeaf(ctx: SKRSContext2D, at: Point, angle: number, size: number, fill: string): void {
  ctx.save();
  ctx.translate(at.x, at.y);
  ctx.rotate(angle);
  ctx.beginPath();
  ctx.moveTo(0, 0);
  ctx.bezierCurveTo(size * 0.3, -size * 0.48, size * 0.78, -size * 0.42, size, 0);
  ctx.bezierCurveTo(size * 0.78, size * 0.42, size * 0.3, size * 0.48, 0, 0);
  ctx.fillStyle = fill;
  ctx.fill();
  ctx.restore();
}

/**
 * A petal: an oval from `innerRadius` out to `length`, narrowed toward the base by `fullness`,
 * pinched at the tip by `tip`, and bent sideways by `bend`. Then rotated into place.
 */
function petalOutline(center: Point, angle: number, innerRadius: number, length: number, maxWidth: number, fullness: number, bend: number, tip: number): Point[] {
  const halfLength = (length - innerRadius) / 2;
  const middle = innerRadius + halfLength;
  return Array.from({ length: 500 }, (_, k) => {
    const phase = (k / 499) * TAU;
    const along = middle + halfLength * Math.cos(phase);
    const u = clamp01((along - innerRadius) / (2 * halfLength));
    let across = maxWidth * Math.sin(phase) * u ** fullness;
    across *= 1 - tip * u ** 3;
    across += bend * halfLength * u ** 2;
    return {
      x: center.x + along * Math.cos(angle) - across * Math.sin(angle),
      y: center.y + along * Math.sin(angle) + across * Math.cos(angle),
    };
  });
}

/** A circle with `bumps` rounded bumps around its edge, `depth` deep (fraction of the radius). */
function scallopedCircle(center: Point, radius: number, bumps: number, depth: number, rotation: number): Point[] {
  return Array.from({ length: 720 }, (_, k) => {
    const phase = (k / 719) * TAU;
    const r = radius * (1 - depth + depth * Math.abs(Math.cos((bumps * (phase + rotation)) / 2)) ** 0.6);
    return pointAt(center, phase, r);
  });
}

/** A four-point star; `thinness` is how pinched the waist is, `stretch` lengthens two points. */
function starOutline(center: Point, radius: number, rotation: number, thinness: number, stretch: number): Point[] {
  // Approximated as a polygon: each side curves in toward the center.
  const points: Point[] = [];
  for (let i = 0; i < 4; i++) {
    const tip = pointAt(center, rotation + (i * TAU) / 4, radius * (i % 2 === 0 ? stretch : 1));
    const nextTip = pointAt(center, rotation + ((i + 1) * TAU) / 4, radius * ((i + 1) % 2 === 0 ? stretch : 1));
    const waist = pointAt(center, rotation + ((i + 0.5) * TAU) / 4, radius * thinness);
    for (let s = 0; s < 12; s++) {
      const t = s / 12;
      // Cubic bezier with both control points at the waist.
      const a = (1 - t) ** 3;
      const b = 3 * (1 - t) ** 2 * t + 3 * (1 - t) * t ** 2;
      const c = t ** 3;
      points.push({ x: a * tip.x + b * waist.x + c * nextTip.x, y: a * tip.y + b * waist.y + c * nextTip.y });
    }
  }
  return points;
}

/** A shaded bead: light spot up and to the left, dark edge. */
function fillSphere(ctx: SKRSContext2D, at: Point, radius: number, color: Color): void {
  const shading = ctx.createRadialGradient(at.x - radius * 0.35, at.y - radius * 0.4, radius * 0.1, at.x, at.y, radius);
  shading.addColorStop(0, css(mixColor(color, WHITE, 0.55)));
  shading.addColorStop(0.45, css(color));
  shading.addColorStop(1, css(scaleColor(color, 0.45)));
  fillCircle(ctx, at, radius, shading);
}

/** A domed gem: bright top-left, a soft reflection near the bottom, and an oval gloss on top. */
function fillGem(ctx: SKRSContext2D, center: Point, radius: number, gem: Color): void {
  const body = ctx.createRadialGradient(center.x - radius * 0.25, center.y - radius * 0.3, radius * 0.05, center.x, center.y, radius);
  body.addColorStop(0, css(mixColor(gem, WHITE, 0.7)));
  body.addColorStop(0.5, css(gem));
  body.addColorStop(1, css(scaleColor(gem, 0.35)));
  fillCircle(ctx, center, radius, body);

  const reflectionAt = { x: center.x + radius * 0.2, y: center.y + radius * 0.55 };
  const reflection = ctx.createRadialGradient(reflectionAt.x, reflectionAt.y, 0, reflectionAt.x, reflectionAt.y, radius * 0.6);
  reflection.addColorStop(0, css(mixColor(gem, WHITE, 0.5), 0.6));
  reflection.addColorStop(1, css(gem, 0));
  fillCircle(ctx, center, radius, reflection);

  ctx.save();
  ctx.translate(center.x, center.y - radius * 0.42);
  ctx.scale(radius * 0.72, radius * 0.42);
  const gloss = ctx.createLinearGradient(0, -1, 0, 1);
  gloss.addColorStop(0, "rgba(255,255,255,0.85)");
  gloss.addColorStop(1, "rgba(255,255,255,0.02)");
  fillCircle(ctx, { x: 0, y: 0 }, 1, gloss);
  ctx.restore();
}

// ---------------------------------------------------------------- drawing helpers

type Paint = string | CanvasGradient;
type CanvasGradient = ReturnType<SKRSContext2D["createLinearGradient"]>;

function fillPath(ctx: SKRSContext2D, points: Point[], fill: Paint): void {
  tracePath(ctx, points);
  ctx.closePath();
  ctx.fillStyle = fill;
  ctx.fill();
}

function strokePath(ctx: SKRSContext2D, points: Point[], width: number, stroke: string): void {
  tracePath(ctx, points);
  ctx.lineWidth = width;
  ctx.strokeStyle = stroke;
  ctx.stroke();
}

function fillCircle(ctx: SKRSContext2D, center: Point, radius: number, fill: Paint): void {
  ctx.beginPath();
  ctx.arc(center.x, center.y, radius, 0, TAU);
  ctx.fillStyle = fill;
  ctx.fill();
}

function strokeCircle(ctx: SKRSContext2D, center: Point, radius: number, width: number, stroke: string): void {
  ctx.beginPath();
  ctx.arc(center.x, center.y, radius, 0, TAU);
  ctx.lineWidth = width;
  ctx.strokeStyle = stroke;
  ctx.stroke();
}

function tracePath(ctx: SKRSContext2D, points: Point[]): void {
  ctx.beginPath();
  ctx.moveTo(points[0].x, points[0].y);
  for (let i = 1; i < points.length; i++) ctx.lineTo(points[i].x, points[i].y);
}

function linearGradient(ctx: SKRSContext2D, from: Point, to: Point, colors: Color[]): CanvasGradient {
  const gradient = ctx.createLinearGradient(from.x, from.y, to.x, to.y);
  colors.forEach((color, i) => gradient.addColorStop(i / (colors.length - 1), css(color)));
  return gradient;
}

function closed(points: Point[]): Point[] {
  return [...points, points[0]];
}

function pointAt(origin: Point, angle: number, distance: number): Point {
  return { x: origin.x + Math.cos(angle) * distance, y: origin.y + Math.sin(angle) * distance };
}

// ---------------------------------------------------------------- pixels and colors

interface Point {
  x: number;
  y: number;
}

/** Red, green, blue, each 0..1. */
type Color = readonly [number, number, number];
type Colors = Record<Exclude<keyof Palette, "metal">, Color>;

/** Full-size color image: r, g, b per pixel, 0..1. */
type Picture = Float32Array;
/** Full-size single-channel image (coverage, noise, …), 0..1. */
type Mask = Float32Array;

/** A layer as pixels: premultiplied color (r, g, b per pixel) and coverage. */
interface LayerPixels {
  color: Picture;
  alpha: Mask;
}

const PIXELS = WIDTH * HEIGHT;
const TAU = 2 * Math.PI;
const WHITE: Color = [1, 1, 1];
const BLACK: Color = [0, 0, 0];
const SHADOW_COLOR: Color = [0.02, 0, 0.05];
const METALS = {
  gold: ["#fff4c2", "#c99a2e", "#ffe38a", "#6e4a10"],
  silver: ["#f6f2ff", "#8d84a8", "#e6e0f5", "#4a4260"],
};

function paletteColors(palette: Palette): Colors {
  const { metal: _metal, ...hexes } = palette;
  return Object.fromEntries(Object.entries(hexes).map(([name, value]) => [name, colorFromHex(value)])) as Colors;
}

function colorFromHex(text: string): Color {
  const { r, g, b } = fromHex(text);
  return [r / 255, g / 255, b / 255];
}

function css(color: Color, alpha = 1): string {
  const [r, g, b] = color.map((v) => Math.round(clamp01(v) * 255));
  return `rgba(${r},${g},${b},${alpha})`;
}

function mixColor(a: Color, b: Color, amount: number): Color {
  return [a[0] + (b[0] - a[0]) * amount, a[1] + (b[1] - a[1]) * amount, a[2] + (b[2] - a[2]) * amount];
}

function addColor(a: Color, b: Color, amount: number): Color {
  return [a[0] + b[0] * amount, a[1] + b[1] * amount, a[2] + b[2] * amount];
}

function scaleColor(color: Color, factor: number): Color {
  return [color[0] * factor, color[1] * factor, color[2] * factor];
}

function setPixel(picture: Picture, i: number, color: Color): void {
  picture[i * 3] = color[0];
  picture[i * 3 + 1] = color[1];
  picture[i * 3 + 2] = color[2];
}

/** 0 at the center of the screen, 1 at the middle of each edge, ~1.4 in the corners. */
function distanceFromCenter(x: number, y: number): number {
  return Math.hypot((x - WIDTH / 2) / (WIDTH / 2), (y - HEIGHT / 2) / (HEIGHT / 2));
}

/** 0 below `from`, 1 above `to`, an S-curve in between. */
function smooth(from: number, to: number, value: number): number {
  const t = clamp01((value - from) / (to - from));
  return t * t * (3 - 2 * t);
}

function clamp01(value: number): number {
  return value < 0 ? 0 : value > 1 ? 1 : value;
}

/**
 * Cloudy noise, 0..1: random grids from coarse to fine, each smoothly stretched to full
 * size, added together with finer grids counting less. `coarseness` is the number of
 * grid rows in the coarsest layer.
 */
function noise(random: SeededRandom, coarseness: number, layers: number, persistence = 0.55): Mask {
  const result = new Float32Array(PIXELS);
  let weight = 1;
  for (let layer = 0; layer < layers; layer++) {
    const rows = Math.max(2, Math.floor(coarseness * 2 ** layer));
    const cols = Math.max(2, Math.floor((coarseness * 2 ** layer * WIDTH) / HEIGHT));
    const grid = Float32Array.from({ length: rows * cols }, () => random.next());
    addStretchedGrid(result, grid, cols, rows, weight);
    weight *= persistence;
  }
  return normalize(result);
}

/** Add a small grid, smoothly stretched to full size, into `target`. */
function addStretchedGrid(target: Mask, grid: Float32Array, cols: number, rows: number, weight: number): void {
  const sample = (size: number, cells: number) =>
    Array.from({ length: size }, (_, i) => {
      const position = Math.min(cells - 1, Math.max(0, ((i + 0.5) * cells) / size - 0.5));
      const cell = Math.min(cells - 2, Math.floor(position));
      return { cell, blend: smooth(0, 1, position - cell) };
    });
  const xs = sample(WIDTH, cols);
  const ys = sample(HEIGHT, rows);
  for (let y = 0; y < HEIGHT; y++) {
    const { cell: row, blend: by } = ys[y];
    for (let x = 0; x < WIDTH; x++) {
      const { cell: col, blend: bx } = xs[x];
      const top = grid[row * cols + col] * (1 - bx) + grid[row * cols + col + 1] * bx;
      const bottom = grid[(row + 1) * cols + col] * (1 - bx) + grid[(row + 1) * cols + col + 1] * bx;
      target[y * WIDTH + x] += weight * (top * (1 - by) + bottom * by);
    }
  }
}

function normalize(values: Float32Array): Float32Array {
  let min = Infinity;
  let max = -Infinity;
  for (const v of values) {
    if (v < min) min = v;
    if (v > max) max = v;
  }
  return values.map((v) => (v - min) / (max - min));
}

/**
 * Gaussian-looking blur. Three box blurs in a row approximate a true Gaussian closely,
 * and each box blur costs the same no matter how wide it is.
 */
function blur(values: Float32Array, width: number, height: number, sigma: number): Float32Array {
  let result: Float32Array = Float32Array.from(values);
  for (const radius of boxRadiiForGaussian(sigma)) {
    result = boxBlur(result, width, height, radius, "horizontal");
    result = boxBlur(result, width, height, radius, "vertical");
  }
  return result;
}

function boxRadiiForGaussian(sigma: number): number[] {
  const idealWidth = Math.sqrt(4 * sigma * sigma + 1);
  const radius = Math.max(0, Math.round((idealWidth - 1) / 2));
  return [radius, radius, radius];
}

/** Average each value with its `radius` neighbors on each side, along rows or columns. Edges repeat. */
function boxBlur(values: Float32Array, width: number, height: number, radius: number, direction: "horizontal" | "vertical"): Float32Array {
  if (radius === 0) return values;
  const out = new Float32Array(values.length);
  const [lines, length] = direction === "horizontal" ? [height, width] : [width, height];
  const index = direction === "horizontal" ? (line: number, k: number) => line * width + k : (line: number, k: number) => k * width + line;
  const at = (line: number, k: number) => values[index(line, Math.min(length - 1, Math.max(0, k)))];
  const span = 2 * radius + 1;
  for (let line = 0; line < lines; line++) {
    let sum = 0;
    for (let k = -radius; k <= radius; k++) sum += at(line, k);
    for (let k = 0; k < length; k++) {
      out[index(line, k)] = sum / span;
      sum += at(line, k + radius + 1) - at(line, k - radius);
    }
  }
  return out;
}

main();
