/**
 * Light color: correlated color temperature (CCT) to linear sRGB.
 *
 * Every color returned here has a relative luminance of exactly 1, so
 * multiplying a scalar illuminance (lux) by it changes the tint, never the
 * number of lumens.
 */

export type Rgb = [number, number, number];

const LUMINANCE: Rgb = [0.2126, 0.7152, 0.0722];

/** D65 white, the white point of sRGB displays. */
const D65: Rgb = [0.95047, 1, 1.08883];

const XYZ_TO_SRGB = [
  [3.2404542, -1.5371385, -0.4985314],
  [-0.969266, 1.8760108, 0.041556],
  [0.0556434, -0.2040259, 1.0572252],
];

const SRGB_TO_XYZ = [
  [0.4124564, 0.3575761, 0.1804375],
  [0.2126729, 0.7151522, 0.072175],
  [0.0193339, 0.119192, 0.9503041],
];

const BRADFORD = [
  [0.8951, 0.2664, -0.1614],
  [-0.7502, 1.7135, 0.0367],
  [0.0389, -0.0685, 1.0296],
];

const BRADFORD_INVERSE = [
  [0.9869929, -0.1470543, 0.1599627],
  [0.4323053, 0.5183603, 0.0492912],
  [-0.0085287, 0.0400428, 0.9684867],
];

function apply(matrix: number[][], v: Rgb): Rgb {
  return [
    matrix[0][0] * v[0] + matrix[0][1] * v[1] + matrix[0][2] * v[2],
    matrix[1][0] * v[0] + matrix[1][1] * v[1] + matrix[1][2] * v[2],
    matrix[2][0] * v[0] + matrix[2][1] * v[1] + matrix[2][2] * v[2],
  ];
}

export const MIN_CCT = 1000;
export const MAX_CCT = 15000;

/** CIE 1931 chromaticity of a black body, by Krystek's (1985) rational fit. */
export function planckianXy(cctK: number): [number, number] {
  const t = Math.min(MAX_CCT, Math.max(MIN_CCT, cctK));
  const u =
    (0.860117757 + 1.54118254e-4 * t + 1.28641212e-7 * t * t) /
    (1 + 8.42420235e-4 * t + 7.08145163e-7 * t * t);
  const v =
    (0.317398726 + 4.22806245e-5 * t + 4.20481691e-8 * t * t) /
    (1 - 2.89741816e-5 * t + 1.61456053e-7 * t * t);
  const d = 2 * u - 8 * v + 4;
  return [(3 * u) / d, (2 * v) / d];
}

function xyToXyz([x, y]: [number, number]): Rgb {
  return [x / y, 1, (1 - x - y) / y];
}

export function luminanceOf(rgb: Rgb) {
  return LUMINANCE[0] * rgb[0] + LUMINANCE[1] * rgb[1] + LUMINANCE[2] * rgb[2];
}

/** Scales a color to luminance 1; black stays white-neutral instead of dividing by zero. */
export function unitLuminance(rgb: Rgb): Rgb {
  const clipped: Rgb = [Math.max(0, rgb[0]), Math.max(0, rgb[1]), Math.max(0, rgb[2])];
  const y = luminanceOf(clipped);
  return y > 1e-6 ? [clipped[0] / y, clipped[1] / y, clipped[2] / y] : [1, 1, 1];
}

/** Moves a color from one white to another, the way the eye adapts (Bradford). */
function adapt(xyz: Rgb, from: Rgb, to: Rgb): Rgb {
  const source = apply(BRADFORD, from);
  const target = apply(BRADFORD, to);
  const cone = apply(BRADFORD, xyz);
  return apply(BRADFORD_INVERSE, [(cone[0] * target[0]) / source[0], (cone[1] * target[1]) / source[1], (cone[2] * target[2]) / source[2]]);
}

/** The balance at which colors are calculated; a black body, so not quite D65. */
const NEUTRAL_K = 6504;

/**
 * Tint of a light as seen by a camera (or an adapted eye) balanced for
 * `whiteBalanceK`. A 3000 K lamp is neutral at a 3000 K balance and warm at
 * 5000 K, exactly like a photograph.
 */
export function cctToRgb(cctK: number, whiteBalanceK = NEUTRAL_K): Rgb {
  return unitLuminance(apply(XYZ_TO_SRGB, adapt(xyToXyz(planckianXy(cctK)), xyToXyz(planckianXy(whiteBalanceK)), D65)));
}

/** The same for a light of any color, given as linear sRGB. */
export function tintUnder(rgb: Rgb, whiteBalanceK: number): Rgb {
  return unitLuminance(apply(XYZ_TO_SRGB, adapt(apply(SRGB_TO_XYZ, rgb), xyToXyz(planckianXy(whiteBalanceK)), D65)));
}

/** Undoes cctToRgb: the correlated color temperature of a mix of lights, by McCamy's (1992) formula. */
export function rgbToCct(rgb: Rgb) {
  const [x, y, z] = adapt(apply(SRGB_TO_XYZ, rgb), D65, xyToXyz(planckianXy(NEUTRAL_K)));
  const sum = x + y + z;
  if (sum <= 0) return NEUTRAL_K;
  const n = (x / sum - 0.332) / (0.1858 - y / sum);
  return Math.min(MAX_CCT, Math.max(MIN_CCT, 449 * n ** 3 + 3525 * n ** 2 + 6823.3 * n + 5520.33));
}

export function srgbToLinear(value: number) {
  return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
}

export function linearToSrgb(value: number) {
  return value <= 0.0031308 ? value * 12.92 : 1.055 * value ** (1 / 2.4) - 0.055;
}

/** "#rrggbb" to linear RGB. */
export function hexToLinear(hex: string): Rgb {
  const value = Number.parseInt(hex.replace("#", ""), 16);
  return [
    srgbToLinear(((value >> 16) & 255) / 255),
    srgbToLinear(((value >> 8) & 255) / 255),
    srgbToLinear((value & 255) / 255),
  ];
}

/** CSS color for swatches: the light's tint at full display brightness. */
export function cctToCss(cctK: number, whiteBalanceK = 5000) {
  const rgb = cctToRgb(cctK, whiteBalanceK);
  const peak = Math.max(...rgb);
  const channel = (value: number) => Math.round(255 * linearToSrgb(value / peak));
  return `rgb(${channel(rgb[0])} ${channel(rgb[1])} ${channel(rgb[2])})`;
}
