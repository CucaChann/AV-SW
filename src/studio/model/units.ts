/** Feet, inches and metres. All geometry is stored in metres. */

export const METERS_PER_INCH = 0.0254;
export const METERS_PER_FOOT = 0.3048;
export const LUX_PER_FOOTCANDLE = 10.763910417;

export type UnitSystem = "imperial" | "metric";

export const inches = (value: number) => value * METERS_PER_INCH;
export const feet = (value: number) => value * METERS_PER_FOOT;
export const toInches = (meters: number) => meters / METERS_PER_INCH;
export const toFeet = (meters: number) => meters / METERS_PER_FOOT;

/** To a whole inch, or half an inch in small lengths: sizes a builder would draw. */
export function toBuildable(meters: number) {
  const step = Math.abs(meters) < feet(1) ? 0.5 : 1;
  return inches(Math.round(toInches(meters) / step) * step);
}

const FRACTIONS: Record<number, string> = {
  1: "1/16", 2: "1/8", 3: "3/16", 4: "1/4", 5: "5/16", 6: "3/8", 7: "7/16", 8: "1/2",
  9: "9/16", 10: "5/8", 11: "11/16", 12: "3/4", 13: "13/16", 14: "7/8", 15: "15/16",
};

/** 27.1875 -> 27 3/16" (to the nearest sixteenth, as millwork is measured). */
export function formatInches(totalInches: number) {
  const sixteenths = Math.round(Math.abs(totalInches) * 16);
  const whole = Math.floor(sixteenths / 16);
  const part = FRACTIONS[sixteenths % 16];
  const sign = totalInches < 0 && sixteenths > 0 ? "-" : "";
  if (!part) return `${sign}${whole}"`;
  return whole === 0 ? `${sign}${part}"` : `${sign}${whole} ${part}"`;
}

/** 2.74 m -> 9'-0", 5.2 m -> 17'-0 3/4"; small lengths in inches only. */
export function formatFeetInches(meters: number) {
  const sign = meters < 0 ? "-" : "";
  const sixteenths = Math.round((Math.abs(meters) / METERS_PER_INCH) * 16);
  const wholeFeet = Math.floor(sixteenths / 192);
  const rest = (sixteenths - wholeFeet * 192) / 16;
  if (wholeFeet === 0) return `${sign}${formatInches(rest)}`;
  // Without the 0, 17'-3/4" reads as seventeen and three quarters.
  return `${sign}${wholeFeet}'-${rest > 0 && rest < 1 ? "0 " : ""}${formatInches(rest)}`;
}

export function formatLength(meters: number, units: UnitSystem) {
  if (units === "imperial") return formatFeetInches(meters);
  return Math.abs(meters) >= 1 ? `${meters.toFixed(2)} m` : `${Math.round(meters * 1000)} mm`;
}

/** For telling, not measuring: whole inches or centimetres. A limit rounds down, so nobody goes over it. */
export function formatAbout(meters: number, units: UnitSystem, limit = false) {
  const step = units === "imperial" ? METERS_PER_INCH : 0.01;
  const steps = meters / step;
  return formatLength((limit ? Math.floor(steps + 1e-6) : Math.round(steps + 1e-6)) * step, units);
}

/** Floor area, for telling. */
export function formatArea(squareMeters: number, units: UnitSystem) {
  return units === "imperial" ? `${grouped(squareMeters / METERS_PER_FOOT ** 2, 0)} sq ft` : `${grouped(squareMeters, 1)} m²`;
}

export function formatIlluminance(lux: number, units: UnitSystem) {
  const value = units === "imperial" ? lux / LUX_PER_FOOTCANDLE : lux;
  return `${grouped(value, value >= 100 ? 0 : value >= 10 ? 1 : 2)} ${units === "imperial" ? "fc" : "lx"}`;
}

/** For light that is only roughly known, like that of the sky: two digits that count. */
export function formatRoughIlluminance(lux: number, units: UnitSystem) {
  const value = Number((units === "imperial" ? lux / LUX_PER_FOOTCANDLE : lux).toPrecision(2));
  return `${value.toLocaleString("en-US", { maximumFractionDigits: 6 })} ${units === "imperial" ? "fc" : "lx"}`;
}

/** 12,345.6: daylight reaches five digits. */
const grouped = (value: number, digits: number) => value.toLocaleString("en-US", { minimumFractionDigits: digits, maximumFractionDigits: digits });

/**
 * Reads what people type: 9'6, 9' 6 1/2", 114", 9.5', 2.9m, 290cm, 2900mm.
 * A bare number means feet (imperial) or metres (metric); where `fits` takes
 * only inches or millimetres, it means those. Returns metres.
 */
export function parseLength(text: string, units: UnitSystem, fits: (meters: number) => boolean = () => true): number | null {
  const input = withPoint(text.trim().toLowerCase().replace(/[\u2019\u2032]/g, "'").replace(/[\u201d\u2033]/g, '"'));
  if (!input) return null;
  const metric = /^(-?\d*\.?\d+)\s*(mm|cm|m)$/.exec(input);
  if (metric) return Number(metric[1]) * { mm: 0.001, cm: 0.01, m: 1 }[metric[2] as "mm" | "cm" | "m"];
  if (/^-?\d*\.?\d+$/.test(input)) {
    const [large, small] = units === "imperial" ? [feet(Number(input)), inches(Number(input))] : [Number(input), Number(input) / 1000];
    return fits(small) && !fits(large) ? small : large;
  }

  const imperial =
    /^(-)?\s*(?:(\d*\.?\d+)\s*(?:'|ft|feet))?\s*-?\s*(?:(\d*\.?\d+)?\s*(?:(\d+)\s*\/\s*(\d+))?\s*(?:"|in|inches)?)?$/.exec(input);
  if (!imperial) return null;
  const [, minus, ft, whole, top, bottom] = imperial;
  if (ft === undefined && whole === undefined && top === undefined) return null;
  // "3 1/2" splits as whole 3 + 1/2; "11/16" alone must not read as 1 + 1/16.
  const fraction = top && bottom && Number(bottom) !== 0 ? Number(top) / Number(bottom) : 0;
  const value = feet(Number(ft ?? 0)) + inches(Number(whole ?? 0) + fraction);
  return minus ? -value : value;
}

/** 1,200 is twelve hundred, but 2,9 and 0,125 are decimals: a comma before three digits only groups them. */
const withPoint = (text: string) => text.replace(/\b[1-9]\d{0,2}(?:,\d{3})+(?!\d)/g, (grouped) => grouped.replace(/,/g, "")).replace(/,/g, ".");

/** A number as people type it; null when it isn't one. */
export function readNumber(text: string): number | null {
  const number = Number(withPoint(text));
  return text.trim() && Number.isFinite(number) ? number : null;
}

/**
 * Reads a length for a field with limits; null when it is no length or outside
 * them. When it is `about` so long, a bare number means the unit that comes closer.
 */
export function lengthWithin(text: string, units: UnitSystem, min: number, max: number, about = Infinity): number | null {
  // People can only type the limits as they are printed, a little rounded.
  const printed = (limit: number) => parseLength(formatLength(limit, units), units) ?? limit;
  const [low, high] = [Math.min(min, printed(min)), Math.max(max, printed(max))];
  const fits = (meters: number) => meters >= low && meters <= high;
  const likely = about * Math.sqrt(units === "imperial" ? 12 : 1000);
  const meters = parseLength(text, units, (meant) => fits(meant) && meant < likely);
  return meters !== null && fits(meters) ? Math.min(max, Math.max(min, meters)) : null;
}
