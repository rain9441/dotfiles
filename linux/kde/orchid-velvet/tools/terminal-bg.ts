/**
 * Terminal background: a dark low-poly pink-to-purple image for WezTerm,
 * matching the panel. Also used as the login splash background.
 *
 *   node terminal-bg.ts        → ../assets/terminal-bg.png
 *
 * Restart WezTerm to see the result.
 */
import { createCanvas, type SKRSContext2D } from "@napi-rs/canvas";
import { adjustLightness, fromHex, Gradient, hex } from "./lib/color.ts";
import { lowPolyFacets, type Facet } from "./lib/low-poly.ts";
import { SeededRandom } from "./lib/random.ts";
import { writeAssetFile } from "./lib/theme-files.ts";

// ---------------------------------------------------------------- design

const SIZE = { width: 2560, height: 1440 };
const SEED = 5;

/** Large facets: a quiet texture behind text. */
const FACETS = { cellSize: 150, jitter: 0.4 };

/** How much each facet's lightness varies. Kept tiny so text stays readable. */
const SHADE = 0.011;

/** Dark enough for text to stay readable. */
const GRADIENT = new Gradient([
  { at: 0.0, color: fromHex("#230c21") }, // plum
  { at: 0.45, color: fromHex("#170a25") }, // deep purple
  { at: 1.0, color: fromHex("#070311") }, // nearly black
]);

// ---------------------------------------------------------------- main

function main(): void {
  const random = new SeededRandom(SEED);
  const facets = lowPolyFacets({ ...SIZE, ...FACETS }, random);

  const canvas = createCanvas(SIZE.width, SIZE.height);
  const ctx = canvas.getContext("2d");
  for (const facet of facets) {
    paintFacet(ctx, facet, facetColor(facet, random));
  }

  console.log("wrote", writeAssetFile("terminal-bg.png", canvas.toBuffer("image/png")));
}

// ---------------------------------------------------------------- details

/** Mostly a left-to-right gradient, tilted a little toward the bottom. */
function facetColor({ center }: Facet, random: SeededRandom): string {
  const position = 0.85 * (center.x / SIZE.width) + 0.15 * (center.y / SIZE.height);
  return hex(adjustLightness(GRADIENT.colorAt(position), random.between(-SHADE, SHADE)));
}

/** Fill one triangle. The stroke in the same color hides hairline gaps between neighbors. */
function paintFacet(ctx: SKRSContext2D, facet: Facet, color: string): void {
  const [a, b, c] = facet.corners;
  ctx.beginPath();
  ctx.moveTo(a.x, a.y);
  ctx.lineTo(b.x, b.y);
  ctx.lineTo(c.x, c.y);
  ctx.closePath();
  ctx.fillStyle = color;
  ctx.strokeStyle = color;
  ctx.lineWidth = 1;
  ctx.fill();
  ctx.stroke();
}

main();
