/**
 * The "low-poly" look shared by the panel, title bars and terminal background:
 * a rectangle covered in irregular triangles (facets), each a flat color.
 *
 *   1. lowPolyFacets()        lays out the triangles
 *   2. a FacetColoring        decides each triangle's color
 *   3. facetsToSvg()          turns them into SVG polygons
 */
import { adjustLightness, hex, type Gradient, type Rgb } from "./color.ts";
import type { SeededRandom } from "./random.ts";

export interface Point {
  x: number;
  y: number;
}

export interface Facet {
  corners: [Point, Point, Point];
  center: Point;
}

export interface FacetArea {
  width: number;
  height: number;
  /** Top edge of the area (default 0). */
  top?: number;
  /** Rough size of one grid cell, in px. Each cell becomes two facets. */
  cellSize: number;
  /** How far grid points wander from a perfect grid, as a fraction of a cell (0..0.5). */
  jitter: number;
  /** Fewest rows of cells, for very short areas. */
  minRows?: number;
}

export type FacetColoring = (facet: Facet) => Rgb;

/** Cover the area with triangles: a jittered grid, each cell split along a random diagonal. */
export function lowPolyFacets(area: FacetArea, random: SeededRandom): Facet[] {
  const grid = jitteredGrid(area, random);
  const facets: Facet[] = [];
  for (let row = 0; row < grid.length - 1; row++) {
    for (let col = 0; col < grid[row].length - 1; col++) {
      const topLeft = grid[row][col];
      const topRight = grid[row][col + 1];
      const bottomLeft = grid[row + 1][col];
      const bottomRight = grid[row + 1][col + 1];
      const halves: [Point, Point, Point][] = random.chance(0.5)
        ? [[topLeft, topRight, bottomRight], [topLeft, bottomRight, bottomLeft]]
        : [[topLeft, topRight, bottomLeft], [topRight, bottomRight, bottomLeft]];
      for (const corners of halves) facets.push({ corners, center: centroid(corners) });
    }
  }
  return facets;
}

/**
 * The panel and title bar style: color follows a left-to-right gradient, each facet is
 * nudged a little lighter or darker at random, and the top is lit slightly.
 */
export function gradientShading(
  gradient: Gradient,
  area: { width: number; height: number },
  shade: number,
  random: SeededRandom,
): FacetColoring {
  return ({ center }) => {
    const across = center.x / area.width;
    // A fixed amount, not a percentage, so the dark end still shows its facets.
    const variation = shade * (0.55 + 0.35 * across);
    const topLight = 0.03 * (0.5 - center.y / area.height);
    return adjustLightness(gradient.colorAt(across), random.between(-variation, variation) + topLight);
  };
}

/** One `<polygon>` per facet. The stroke in the fill color hides hairline gaps between neighbors. */
export function facetsToSvg(facets: Facet[], coloring: FacetColoring, strokeWidth: number): string {
  return facets
    .map((facet) => {
      const color = hex(coloring(facet));
      return `<polygon points="${svgPoints(facet.corners)}" fill="${color}" stroke="${color}" stroke-width="${strokeWidth}"/>`;
    })
    .join("\n");
}

/** `x,y x,y …` for an SVG `points` attribute. */
export function svgPoints(points: Point[]): string {
  return points.map((p) => `${p.x.toFixed(2)},${p.y.toFixed(2)}`).join(" ");
}

// ---------------------------------------------------------------- details

/** Grid points, (rows + 1) × (cols + 1). Points on the outer edge stay put so the area's edges stay straight. */
function jitteredGrid(area: FacetArea, random: SeededRandom): Point[][] {
  const top = area.top ?? 0;
  const cols = Math.max(1, Math.round(area.width / area.cellSize));
  const rows = Math.max(area.minRows ?? 1, Math.round(area.height / area.cellSize));
  const cellWidth = area.width / cols;
  const cellHeight = area.height / rows;
  const wobble = (inside: boolean, size: number) => (inside ? random.between(-area.jitter, area.jitter) * size : 0);

  const grid: Point[][] = [];
  for (let row = 0; row <= rows; row++) {
    const points: Point[] = [];
    for (let col = 0; col <= cols; col++) {
      points.push({
        x: col * cellWidth + wobble(col > 0 && col < cols, cellWidth),
        y: top + row * cellHeight + wobble(row > 0 && row < rows, cellHeight),
      });
    }
    grid.push(points);
  }
  return grid;
}

function centroid(points: Point[]): Point {
  return {
    x: points.reduce((sum, p) => sum + p.x, 0) / points.length,
    y: points.reduce((sum, p) => sum + p.y, 0) / points.length,
  };
}
