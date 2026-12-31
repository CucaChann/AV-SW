/** From the bytes of a DXF file to a sheet. Runs in a worker for large files, so it doesn't touch the page. */
import type { Point } from "../types";
import { uncover } from "./cover";
import { straightChains } from "./curves";
import { drawDxf } from "./dxfDraw";
import { parseDxf } from "./dxfGroups";
import { keepMain } from "./extent";
import { DrawingError, type Sheet } from "./types";

/** $INSUNITS: metres for one unit, and its name. */
const UNITS: Record<number, [meters: number, name: string]> = {
  1: [0.0254, "inches"],
  2: [0.3048, "feet"],
  3: [1609.344, "miles"],
  4: [0.001, "millimeters"],
  5: [0.01, "centimeters"],
  6: [1, "meters"],
  7: [1000, "kilometers"],
  8: [2.54e-8, "microinches"],
  9: [2.54e-5, "mils"],
  10: [0.9144, "yards"],
  13: [1e-6, "microns"],
  14: [0.1, "decimeters"],
  15: [10, "decameters"],
  16: [100, "hectometers"],
  21: [1200 / 3937, "US survey feet"],
  22: [100 / 3937, "US survey inches"],
  23: [3600 / 3937, "US survey yards"],
};

/** What the file says about its size. Lengths in feet and inches are only written for drawings in inches. */
function unitOf(header: Map<string, string>): Sheet["unit"] {
  const number = (name: string) => Number.parseInt(header.get(name) ?? "", 10);
  const unit = UNITS[number("$INSUNITS")];
  if (unit) return { meters: unit[0], because: `Units in the file: ${unit[1]}` };
  return [3, 4].includes(number("$LUNITS")) ? { meters: 0.0254, because: "The file writes lengths in feet and inches" } : null;
}

/** White space around the drawing, so that its outer lines aren't cut in half. */
const MARGIN = 0.015;

/** CAD drawings can lie miles away from zero, where numbers get coarse. Every sheet starts at zero, as pages do. */
export function fromZero(sheet: Sheet): Sheet {
  const { left, top, right, bottom } = sheet.bounds;
  const move = ([x, y]: Point): Point => [x - left, y - top];
  return {
    ...sheet,
    bounds: { left: 0, top: 0, right: right - left, bottom: bottom - top },
    lines: sheet.lines.map((line) => ({ ...line, a: move(line.a), b: move(line.b) })),
    arcs: sheet.arcs.map((arc) => ({ ...arc, center: move(arc.center) })),
    fills: sheet.fills.map((fill) => ({ ...fill, outline: fill.outline.map(move) })),
    texts: sheet.texts.map((text) => ({ ...text, at: move(text.at) })),
  };
}

export function readDxf(bytes: Uint8Array, name: string): Sheet {
  const file = parseDxf(bytes);
  if (!file) throw new DrawingError(`${name} is damaged: the part with the drawing is missing. Save it again as DXF or PDF and open the new file.`);
  const { ink, objects, linked } = drawDxf(file);
  const hiding = uncover(ink);
  while (!hiding.next().done);
  if (ink.lines.length + ink.arcs.length + ink.fills.length === 0) {
    if (objects > 0) throw new DrawingError(`${name} holds only objects of a special CAD program, such as AutoCAD Architecture walls, and no lines. In that program, use "Export to AutoCAD", or save it as a PDF, and open that.`);
    if (linked > 0) throw new DrawingError(`${name} only points to other drawings. In your CAD program, bind the external references, or save it as a PDF, and open that.`);
    throw new DrawingError(`Nothing is drawn in ${name}, or all of it is on layers that are turned off. Turn the layers of the plan on, save it again and open that.`);
  }
  const { lines, arcs } = straightChains(ink.lines);
  ink.lines = lines;
  ink.arcs.push(...arcs);
  const bounds = keepMain(ink)!;
  const margin = Math.max(bounds.right - bounds.left, bounds.bottom - bounds.top) * MARGIN;
  return {
    name,
    source: "dxf",
    bounds: { left: bounds.left - margin, top: bounds.top - margin, right: bounds.right + margin, bottom: bounds.bottom + margin },
    lines: ink.lines,
    arcs: ink.arcs,
    fills: ink.fills,
    texts: ink.texts,
    layers: ink.layers.length > 0 ? ink.layers : [""],
    unit: unitOf(file.header),
    paper: null,
    picture: null,
  };
}
