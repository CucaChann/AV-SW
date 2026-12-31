/** Writes PDF files for tests: pages from drawing commands, or a drawing of a made-up home. */
import type { Strokes } from "../../testing/draw";
import type { Point } from "../../types";

export type PdfPage = {
  /** Points. */
  size: [width: number, height: number];
  /** Drawing commands; layers are called L0, L1 and so on, the font F, pictures and forms X0, X1 and so on. */
  content: string;
  /** More entries of the page: /Rotate 90, /CropBox [..], /UserUnit 2, /Annots [..]. */
  more?: string;
  /** Pictures and forms: their entries and what is in them. */
  objects?: Array<{ entries: string; content: string }>;
  label?: string;
};

export type PdfLayer = { name: string; hidden?: boolean };

const HELVETICA: Record<string, number> = Object.fromEntries(
  ([[278, " !,./:;I[\\]ft"], [355, "\""], [556, "#$0123456789?L_abdeghnopqu"], [889, "%"], [667, "&ABEKPSVXY"], [191, "'"], [333, "()-r"], [389, "*"], [584, "+<=>"], [1015, "@"], [722, "CDHNRUw"], [611, "FTZ"], [778, "GOQ"], [500, "Jcksvxyz"], [833, "Mm"], [944, "W"], [222, "ijl"]] as Array<[number, string]>).flatMap(([width, letters]) => [...letters].map((c) => [c, width])),
);
/** Width of a text in Helvetica of size 1. */
export const wide = (text: string) => [...text].reduce((sum, c) => sum + (HELVETICA[c] ?? 556), 0) / 1000;

const latin = (text: string) => Uint8Array.from(text, (c) => c.charCodeAt(0));

export function writePdf(pages: PdfPage[], layers: PdfLayer[] = []): Uint8Array<ArrayBuffer> {
  const objects: string[] = [];
  const add = (body: string) => objects.push(body);
  const stream = (entries: string, content: string) => `<< ${entries} /Length ${content.length} >>\nstream\n${content}\nendstream`;
  // 1 is the catalog, 2 the list of pages, 3 the font, then the layers.
  const layerAt = (i: number) => 4 + i;
  const pageRefs: number[] = [];
  add("");
  add("");
  add("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>");
  for (const { name } of layers) add(`<< /Type /OCG /Name (${name}) >>`);
  const named = layers.map((_, i) => `/L${i} ${layerAt(i)} 0 R`).join(" ");
  for (const { size, content, more = "", objects: inside = [] } of pages) {
    const first = objects.length + 1;
    const things = inside.map((_, i) => `/X${i} ${first + i} 0 R`).join(" ");
    const resources = `/Resources << /Font << /F 3 0 R >> /Properties << ${named} >> /XObject << ${things} >> /ExtGState << /Half << /ca 0.5 /CA 0.5 >> >> >>`;
    for (const { entries, content: body } of inside) add(stream(`${entries} ${/Form/.test(entries) ? resources : ""}`, body));
    add(stream("", content));
    add(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${size.join(" ")}] /Contents ${objects.length} 0 R ${resources} ${more} >>`);
    pageRefs.push(objects.length);
  }
  const refs = layers.map((_, i) => `${layerAt(i)} 0 R`);
  const off = refs.filter((_, i) => layers[i].hidden).join(" ");
  const shown = layers.length > 0 ? `/OCProperties << /OCGs [${refs.join(" ")}] /D << /Order [${refs.join(" ")}] /OFF [${off}] >> >>` : "";
  const labels = pages.some(({ label }) => label) ? `/PageLabels << /Nums [${pages.map(({ label = "" }, i) => `${i} << /P (${label}) >>`).join(" ")}] >>` : "";
  objects[0] = `<< /Type /Catalog /Pages 2 0 R ${shown} ${labels} >>`;
  objects[1] = `<< /Type /Pages /Count ${pages.length} /Kids [${pageRefs.map((ref) => `${ref} 0 R`).join(" ")}] >>`;

  let out = "%PDF-1.7\n";
  const places = objects.map((body, i) => {
    const place = out.length;
    out += `${i + 1} 0 obj\n${body}\nendobj\n`;
    return place;
  });
  const table = out.length;
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${places.map((place) => `${String(place).padStart(10, "0")} 00000 n \n`).join("")}trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${table}\n%%EOF\n`;
  return latin(out);
}

const say = (value: number) => String(Math.round(value * 1e5) / 1e5);
const spot = ([x, y]: Point) => `${say(x)} ${say(y)}`;

/** Curves along an arc, a quarter of a circle at most each. Degrees count the way the page does, y up. */
export function curvesAlong([x, y]: Point, radius: number, from: number, to: number): string {
  const pieces = Math.ceil(Math.abs(to - from) / 90 - 1e-9);
  const step = (to - from) / pieces;
  const reach = (4 / 3) * Math.tan((step * Math.PI) / 720) * radius;
  const at = (degrees: number, along = 0): Point => {
    const angle = (degrees * Math.PI) / 180;
    return [x + Math.cos(angle) * radius - Math.sin(angle) * along, y + Math.sin(angle) * radius + Math.cos(angle) * along];
  };
  return `${spot(at(from))} m ${Array.from({ length: pieces }, (_, i) => `${spot(at(from + i * step, reach))} ${spot(at(from + (i + 1) * step, -reach))} ${spot(at(from + (i + 1) * step))} c`).join(" ")}`;
}

/** The same as a chain of short lines. */
export const chainAlong = ([x, y]: Point, radius: number, from: number, to: number, pieces: number) =>
  Array.from({ length: pieces + 1 }, (_, i) => {
    const angle = ((from + ((to - from) * i) / pieces) * Math.PI) / 180;
    return `${spot([x + Math.cos(angle) * radius, y + Math.sin(angle) * radius])} ${i === 0 ? "m" : "l"}`;
  }).join(" ");

export type PdfStyle = {
  /** Metres in the building for one on paper. */
  scale?: number;
  /** Points; 36 by 24 inches when left out. */
  size?: [number, number];
  /** Where x = z = 0 of the building is, in points from the top left. */
  at?: Point;
  /** Short lines for each quarter circle instead of curves. */
  chains?: number;
  /** Dots per inch that lines are rounded to, the way printer drivers write PDFs. */
  dots?: number;
  hidden?: string[];
  more?: string;
};

/** Points on the sheet for metres in the building. */
export const placeOnPage = ({ scale = 48, at = [200, 200] }: PdfStyle) => ([x, z]: Point): Point => [(x / scale / 0.0254) * 72 + at[0], (z / scale / 0.0254) * 72 + at[1]];

export function strokesToPdf(strokes: Strokes, style: PdfStyle = {}): Uint8Array<ArrayBuffer> {
  const { scale = 48, size = [2592, 1728], chains, dots = 0, hidden = [], more } = style;
  const place = placeOnPage(style);
  const put = (p: Point): Point => [place(p)[0], size[1] - place(p)[1]];
  const points = 72 / 0.0254 / scale;
  const names = [...new Set([strokes.lines, strokes.arcs, strokes.fills, strokes.texts].flat().map(({ layer }) => layer))].sort();
  const on = (layer: string, body: string) => `/OC /L${names.indexOf(layer)} BDC ${body} EMC`;
  const unit = dots ? 72 / dots : 1;
  const path = (text: string) => (dots ? text.replace(/-?\d+(\.\d+)?/g, (value) => String(Math.round(Number(value) / unit))) : text);
  const pen = (width: number) => `${say((width * points) / unit)} w`;
  const content = [
    `q ${unit} 0 0 ${unit} 0 0 cm`,
    ...strokes.fills.map(({ outline, shade, layer }) => on(layer, `${say(shade)} g ${path(outline.map((p, i) => `${spot(put(p))} ${i === 0 ? "m" : "l"}`).join(" "))} h f`)),
    ...strokes.lines.map(({ a, b, pen: width, layer }) => on(layer, `${pen(width)} ${path(`${spot(put(a))} m ${spot(put(b))} l`)} S`)),
    ...strokes.arcs.map(({ center, radius, from, to, pen: width, layer }) => on(layer, `${pen(width)} ${path(chains ? chainAlong(put(center), radius * points, -from, -to, Math.ceil(((to - from) / 90) * chains)) : curvesAlong(put(center), radius * points, -from, -to))} S`)),
    "Q",
    ...strokes.texts.map(({ text, at, height, turn, layer }) => {
      // Capitals of Helvetica are 0.72 of its size.
      const font = (height * points) / 0.72;
      const angle = (-turn * Math.PI) / 180;
      const [c, s] = [Math.cos(angle), Math.sin(angle)];
      const [x, y] = put(at);
      const [along, up] = [(-wide(text) * font) / 2, (-height * points) / 2];
      return on(layer, `BT /F ${say(font)} Tf ${say(c)} ${say(s)} ${say(-s)} ${say(c)} ${spot([x + along * c - up * s, y + along * s + up * c])} Tm (${text.replace(/([()\\])/g, "\\$1")}) Tj ET`);
    }),
  ].join("\n");
  return writePdf([{ size, content, more }], names.map((name) => ({ name, hidden: hidden.includes(name) })));
}
