/**
 * Colors and gradients, in 0..255 RGB.
 */

export interface Rgb {
  r: number;
  g: number;
  b: number;
}

export interface GradientStop {
  /** Position along the gradient, 0..1. */
  at: number;
  color: Rgb;
}

/** A color ramp: blends between its stops by position. */
export class Gradient {
  readonly stops: readonly GradientStop[];

  constructor(stops: GradientStop[]) {
    this.stops = stops;
  }

  get start(): Rgb {
    return this.stops[0].color;
  }

  get end(): Rgb {
    return this.stops[this.stops.length - 1].color;
  }

  /** The color at `position` (0..1; values outside are clamped). */
  colorAt(position: number): Rgb {
    const t = clamp(position, 0, 1);
    for (let i = 1; i < this.stops.length; i++) {
      const from = this.stops[i - 1];
      const to = this.stops[i];
      if (t <= to.at) {
        return mix(from.color, to.color, (t - from.at) / (to.at - from.at));
      }
    }
    return this.end;
  }
}

/** `#rrggbb`, from a color. */
export function hex(color: Rgb): string {
  const channel = (v: number) => Math.round(clamp(v, 0, 255)).toString(16).padStart(2, "0");
  return `#${channel(color.r)}${channel(color.g)}${channel(color.b)}`;
}

/** A color, from `#rrggbb`. */
export function fromHex(text: string): Rgb {
  const digits = text.replace("#", "");
  return {
    r: parseInt(digits.slice(0, 2), 16),
    g: parseInt(digits.slice(2, 4), 16),
    b: parseInt(digits.slice(4, 6), 16),
  };
}

/** `r,g,b`, the way KDE config files write colors. */
export function kdeRgb(color: Rgb): string {
  return `${Math.round(color.r)},${Math.round(color.g)},${Math.round(color.b)}`;
}

/** The color `amount` of the way from `a` to `b`. */
export function mix(a: Rgb, b: Rgb, amount: number): Rgb {
  return {
    r: a.r + (b.r - a.r) * amount,
    g: a.g + (b.g - a.g) * amount,
    b: a.b + (b.b - a.b) * amount,
  };
}

/** The same hue and saturation, lighter (positive) or darker (negative). `amount` is in 0..1 lightness. */
export function adjustLightness(color: Rgb, amount: number): Rgb {
  const { hue, lightness, saturation } = toHsl(color);
  return fromHsl(hue, clamp(lightness + amount, 0, 1), saturation);
}

export function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

// ---------------------------------------------------------------- details

function toHsl({ r, g, b }: Rgb): { hue: number; lightness: number; saturation: number } {
  const [red, green, blue] = [r / 255, g / 255, b / 255];
  const max = Math.max(red, green, blue);
  const min = Math.min(red, green, blue);
  const lightness = (max + min) / 2;
  if (max === min) return { hue: 0, lightness, saturation: 0 };

  const range = max - min;
  const saturation = lightness <= 0.5 ? range / (max + min) : range / (2 - max - min);
  let hue: number;
  if (max === red) hue = (green - blue) / range;
  else if (max === green) hue = 2 + (blue - red) / range;
  else hue = 4 + (red - green) / range;
  return { hue: wrap(hue / 6), lightness, saturation };
}

function fromHsl(hue: number, lightness: number, saturation: number): Rgb {
  if (saturation === 0) {
    const gray = lightness * 255;
    return { r: gray, g: gray, b: gray };
  }
  const high = lightness <= 0.5 ? lightness * (1 + saturation) : lightness + saturation - lightness * saturation;
  const low = 2 * lightness - high;
  const channel = (h: number) => {
    h = wrap(h);
    if (h < 1 / 6) return low + (high - low) * h * 6;
    if (h < 1 / 2) return high;
    if (h < 2 / 3) return low + (high - low) * (2 / 3 - h) * 6;
    return low;
  };
  return { r: channel(hue + 1 / 3) * 255, g: channel(hue) * 255, b: channel(hue - 1 / 3) * 255 };
}

function wrap(value: number): number {
  return ((value % 1) + 1) % 1;
}
