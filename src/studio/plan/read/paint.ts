/** Draws a sheet as a picture: thin dark lines and gray areas on white. */
import type { Pixels } from "./trace/ink";
import type { Sheet, SheetPicture } from "./types";

/** Pixels on the longer side. */
export const LONGEST = 2600;
const INK = "#2b2b2b";
const DASHES = [7, 5];
/** Lines per stroke: one path with all of them takes browsers very long. */
const AT_ONCE = 4000;

export type Canvas = HTMLCanvasElement | OffscreenCanvas;

/** An empty white canvas, or null where there is none, as in tests. */
export function newCanvas(width: number, height: number): Canvas | null {
  if (typeof OffscreenCanvas !== "undefined") return new OffscreenCanvas(width, height);
  if (typeof document === "undefined") return null;
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  return canvas;
}

/** A canvas that shows these pixels. */
export function canvasWith({ width, height, data }: Pixels): Canvas | null {
  const canvas = newCanvas(width, height);
  const context = canvas?.getContext("2d") as CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D | null;
  if (!canvas || !context) return null;
  const image = context.createImageData(width, height);
  image.data.set(data);
  context.putImageData(image, 0, 0);
  return canvas;
}

/** A canvas as a data URL: WebP where the browser can write it, which is a third of a PNG. */
export async function imageOf(canvas: Canvas, quality = 0.9): Promise<string> {
  const blob = await ("convertToBlob" in canvas
    ? canvas.convertToBlob({ type: "image/webp", quality })
    : new Promise<Blob>((done, fail) => canvas.toBlob((made) => (made ? done(made) : fail(new Error("The picture is too large."))), "image/webp", quality)));
  return new Promise((done, fail) => {
    const reader = new FileReader();
    reader.onload = () => done(reader.result as string);
    reader.onerror = () => fail(reader.error);
    reader.readAsDataURL(blob);
  });
}

type Drawn = Pick<Sheet, "bounds" | "lines" | "arcs" | "fills" | "texts">;

export function paintSheet(context: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D, { bounds, lines, arcs, fills, texts }: Drawn, pixels: number) {
  const x = (value: number) => (value - bounds.left) * pixels;
  const y = (value: number) => (value - bounds.top) * pixels;
  context.lineCap = "round";
  context.lineJoin = "round";
  for (const { outline, shade } of fills) {
    // Lighter than on the sheet, so that lines and lamps stay visible on them.
    const gray = Math.round(255 * (0.5 + 0.5 * Math.min(1, Math.max(0, shade))));
    context.fillStyle = `rgb(${gray}, ${gray}, ${gray})`;
    context.beginPath();
    outline.forEach((p, i) => (i === 0 ? context.moveTo(x(p[0]), y(p[1])) : context.lineTo(x(p[0]), y(p[1]))));
    context.fill("evenodd");
  }
  context.strokeStyle = INK;
  const thin = 1.3;
  const pens = new Map<string, typeof lines>();
  for (const line of lines) {
    const width = Math.max(thin, Math.min(line.pen * pixels, 60));
    const key = `${width.toFixed(1)} ${line.dashed ? 1 : 0}`;
    const list = pens.get(key);
    if (list) list.push(line);
    else pens.set(key, [line]);
  }
  for (const [key, list] of pens) {
    const [width, dashed] = key.split(" ").map(Number);
    context.lineWidth = width;
    context.setLineDash(dashed ? DASHES : []);
    for (let i = 0; i < list.length; i += AT_ONCE) {
      context.beginPath();
      for (const { a, b } of list.slice(i, i + AT_ONCE)) {
        context.moveTo(x(a[0]), y(a[1]));
        context.lineTo(x(b[0]), y(b[1]));
      }
      context.stroke();
    }
  }
  for (const { center, radius, from, to, pen, dashed } of arcs) {
    context.setLineDash(dashed ? DASHES : []);
    context.lineWidth = Math.max(thin, Math.min(pen * pixels, 60));
    context.beginPath();
    context.arc(x(center[0]), y(center[1]), radius * pixels, (from * Math.PI) / 180, (to * Math.PI) / 180);
    context.stroke();
  }
  context.setLineDash([]);
  context.fillStyle = INK;
  context.textAlign = "center";
  context.textBaseline = "middle";
  for (const { text, at, width, height, turn } of texts) {
    const size = height * pixels;
    if (size < 2.5) continue;
    context.save();
    context.translate(x(at[0]), y(at[1]));
    context.rotate((turn * Math.PI) / 180);
    // Capitals are about 0.72 of the size of a font.
    context.font = `${size / 0.72}px sans-serif`;
    context.fillText(text, 0, size * 0.06, Math.max(width * pixels, size));
    context.restore();
  }
}

/** The picture of a sheet, exactly as large as its bounds; null where nothing can be drawn. */
export async function pictureOf(sheet: Drawn): Promise<SheetPicture | null> {
  const [wide, high] = [sheet.bounds.right - sheet.bounds.left, sheet.bounds.bottom - sheet.bounds.top];
  const pixels = LONGEST / Math.max(wide, high);
  if (!Number.isFinite(pixels)) return null;
  const [width, height] = [wide, high].map((size) => Math.max(1, Math.round(size * pixels)));
  const canvas = newCanvas(width, height);
  const context = canvas?.getContext("2d") as CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D | null;
  if (!canvas || !context) return null;
  context.fillStyle = "white";
  context.fillRect(0, 0, width, height);
  paintSheet(context, sheet, pixels);
  return { image: await imageOf(canvas), width, height };
}
