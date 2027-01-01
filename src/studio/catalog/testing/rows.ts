/** Lights with several cells, lamps or heads in a row for tests, one of each kind, at sizes like those on real sheets. */
import type { FixtureForm, LightFamily, LightOption, PrintedRow, PrintedSize } from "../types";

const light = (id: string, form: FixtureForm, row: PrintedRow, size: PrintedSize | undefined, option: Partial<LightOption> = {}, family: Partial<LightFamily> = {}): LightFamily => ({
  id,
  brand: "Acme",
  manufacturer: "Acme",
  name: id,
  description: "",
  group: form === "track" || form === "surface" ? "Track and surface" : "Recessed",
  colorMode: "static",
  cctOptions: [3000],
  controls: ["phase"],
  finishes: ["White-Black"],
  review: "proposed",
  size,
  row,
  options: [{ id: "o", label: "Version", distribution: "spot", form, beamDeg: 30, lumens: 900, watts: 12, aims: false, ...option }],
  ...family,
});

/** Four cells behind a flange. */
export const TRIM_ROW = light("trim-row", "downlight", { kind: "cells", short: 0.05, count: 4 }, { width: 0.168 });
/** The same with plaster up to its opening, its cells cups instead of squares. */
export const BARE_ROW = light("bare-row", "downlight", { kind: "cells", short: 0.021, count: 4, bare: true, round: true }, { width: 0.111 });
/** A small box of four cells that leans in its opening. */
export const LEANING_ROW = light("leaning-row", "adjustable", { kind: "cells", short: 0.056, count: 4 }, { width: 0.148 }, { aims: true }, { maxTilt: 30, aperture: 0.0206 });
/** Two lamps in the opening that they share. */
export const LAMP_ROW = light("lamp-row", "adjustable", { kind: "lamps", short: 0.067, count: 2 }, { width: 0.121 }, { aims: true }, { maxTilt: 20 });
/** A box with its two cells at one end. */
export const BOX_ROW = light("box-row", "surface", { kind: "cells", short: 0.05, count: 2 }, { width: 0.168, height: 0.062 });
/** Two cylinders below one plate. */
export const HEAD_ROW = light("head-row", "surface", { kind: "heads", short: 0.06, count: 2, head: 0.09 }, { width: 0.2, height: 0.112 }, { aims: true }, { maxTilt: 45, aperture: 0.0857 });
/** Bars for a track, of two lengths: 12.5 mm from cell to cell, and what is left is the driver. */
export const BAR_ROW = light("bar-row", "track", { kind: "cells", short: 0.02, pitch: 0.0125 }, undefined, {}, {
  options: [8, 24].map((cells) => ({ id: `${cells}`, label: `${cells} cells`, distribution: "spot", form: "track", beamDeg: 30, lumens: 90 * cells, watts: cells, aims: false, cells, span: 0.1 + cells * 0.0125 })),
});
/** Turns on its long side above a row that nobody counted. */
export const LEANING_BAR = light("leaning-bar", "track", { kind: "cells", short: 0.016 }, { width: 0.3, height: 0.032 }, { aims: true }, { maxTilt: 15 });

export const ROWS = [TRIM_ROW, BARE_ROW, LEANING_ROW, LAMP_ROW, BOX_ROW, HEAD_ROW, BAR_ROW, LEANING_BAR];
