/** Reads PDF files, page by page. */
// The legacy build brings along what the web views of the desktop app may not have yet.
import * as pdfjs from "pdfjs-dist/legacy/build/pdf.mjs";
import type { PDFDocumentProxy, PDFPageProxy } from "pdfjs-dist";
import type { Bounds } from "../geometry";
import { aside } from "./aside";
import { boxAround } from "./clip";
import { packLines, unpackLines } from "./pack";
import { canvasWith, imageOf, LONGEST, newCanvas, type Canvas } from "./paint";
import { walkPage, type Font } from "./pdfWalk";
import { joinPieces, textOf } from "./pdfText";
import { DrawingError, type Drawing, type Sheet, type SheetPage, type SheetPicture, type SheetText } from "./types";
import type { Matrix } from "./matrix";

const inBrowser = typeof window !== "undefined" && typeof Worker !== "undefined";
if (inBrowser) pdfjs.GlobalWorkerOptions.workerSrc = new URL("pdfjs-dist/legacy/build/pdf.worker.min.mjs", import.meta.url).toString();

/** Decoders for the pictures in scans. They are fetched only when a page needs them. */
const DECODERS: Record<string, string> = inBrowser
  ? {
      "openjpeg.wasm": new URL("pdfjs-dist/wasm/openjpeg.wasm", import.meta.url).toString(),
      "jbig2.wasm": new URL("pdfjs-dist/wasm/jbig2.wasm", import.meta.url).toString(),
    }
  : {};

class Decoders {
  async fetch({ filename }: { filename: string }) {
    if (!DECODERS[filename]) throw new Error(`${filename} isn't part of this program.`);
    return new Uint8Array(await (await fetch(DECODERS[filename])).arrayBuffer());
  }
}

/** Metres on paper for a point of a PDF. pdf.js multiplies with the page's own unit, if it has one. */
const POINT = 0.0254 / 72;
/** How exactly a page gives its places, in points; less exact when a printer driver has rounded them to dots. */
const NEAR = 0.045;
/** Dashes are at most 7 mm long on paper. */
const LONGEST_DASH = 0.007 / POINT;
/** Pages with fewer lines than this in and around a large picture are scans, and so are pages with next to no lines at all and a picture of some size. */
const FEW_LINES = 60;
const LARGE = 0.3;
const FAIR = 0.06;
const SCAN_DOTS = 200;
/** Pixels of a scan; larger sheets are read with fewer dots per inch, 127 for 36 by 24 inches. That still leaves a dozen across a wall. */
const MOST_PIXELS = 14e6;
const PREVIEW = 260;
/** Milliseconds for previews before a drawing with several pages opens; the rest are drawn when they are asked for. */
const PREVIEW_TIME = 1200;

const areaOf = ({ left, top, right, bottom }: Bounds) => Math.max(0, right - left) * Math.max(0, bottom - top);

async function draw(page: PDFPageProxy, scale: number, annotations: boolean): Promise<Canvas | null> {
  const viewport = page.getViewport({ scale });
  const [width, height] = [viewport.width, viewport.height].map((size) => Math.max(1, Math.round(size)));
  const canvas = newCanvas(width, height);
  if (!canvas) return null;
  // The type asks for a canvas of the page; pdf.js draws on others just as well.
  await page.render({ canvas: canvas as HTMLCanvasElement, viewport, background: "white", annotationMode: annotations ? pdfjs.AnnotationMode.ENABLE : pdfjs.AnnotationMode.DISABLE }).promise;
  return canvas;
}

async function shrink(canvas: Canvas, longest: number): Promise<SheetPicture> {
  const scale = Math.min(1, longest / Math.max(canvas.width, canvas.height));
  const [width, height] = [canvas.width, canvas.height].map((size) => Math.max(1, Math.round(size * scale)));
  const small = scale < 1 ? newCanvas(width, height) : null;
  const context = small?.getContext("2d") as CanvasRenderingContext2D | null;
  context?.drawImage(canvas, 0, 0, width, height);
  return { image: await imageOf(small ?? canvas), width, height };
}

type Note = { titleObj?: { str?: string }; contentsObj?: { str?: string }; rect?: number[] };

/** AutoCAD draws its own fonts as lines and leaves what they say as notes on the page. */
function notedTexts(notes: Note[], [a, b, c, d, e, f]: Matrix, layer: number): SheetText[] {
  return notes.flatMap(({ titleObj, contentsObj, rect }) => {
    const text = contentsObj?.str?.replace(/\s+/g, " ").trim();
    if (titleObj?.str !== "AutoCAD SHX Text" || !text || rect?.length !== 4) return [];
    const box = boxAround([[a * rect[0] + c * rect[1] + e, b * rect[0] + d * rect[1] + f], [a * rect[2] + c * rect[3] + e, b * rect[2] + d * rect[3] + f]]);
    const [wide, high] = [box.right - box.left, box.bottom - box.top];
    // A box that is higher than wide holds a word that runs up the page.
    const upright = high > wide * 1.3 && text.length > 2;
    return [{ text, at: [(box.left + box.right) / 2, (box.top + box.bottom) / 2], width: upright ? high : wide, height: upright ? wide : high, turn: upright ? -90 : 0, layer }];
  });
}

async function readPage(pdf: PDFDocumentProxy, number: number, name: string): Promise<Sheet> {
  const page = await pdf.getPage(number);
  const viewport = page.getViewport({ scale: 1 });
  const matrix = viewport.transform as unknown as Matrix;
  const bounds: Bounds = { left: 0, top: 0, right: viewport.width, bottom: viewport.height };
  const [steps, layers, notes] = await Promise.all([page.getOperatorList({ annotationMode: pdfjs.AnnotationMode.DISABLE }), pdf.getOptionalContentConfig(), page.getAnnotations().catch(() => [] as Note[])]);
  const fonts = page.commonObjs as { has(name: string): boolean; get(name: string): Font | null };
  const { ink, pieces, pictures, grain } = await walkPage(steps, {
    matrix,
    page: bounds,
    font: (font) => (fonts.has(font) ? fonts.get(font) : {}),
    isShown: (group) => layers.isVisible(group),
    nameOf: (group) => {
      const { type, id, ids } = (group ?? {}) as { type?: string; id?: string; ids?: string[] };
      const first = type === "OCMD" ? ids?.[0] : id;
      return first ? (layers.getGroup(first)?.name ?? null) : null;
    },
  });
  const texts = [...joinPieces(pieces).map(textOf), ...notedTexts(notes, matrix, ink.layer(""))].filter(({ text }) => text);
  const shx = notes.some(({ titleObj }: Note) => titleObj?.str === "AutoCAD SHX Text");

  const covered = pictures.reduce((sum, box) => sum + areaOf(box), 0);
  const around = boxAround(pictures.flatMap(({ left, top, right, bottom }) => [[left, top], [right, bottom]] as Array<[number, number]>));
  const inPictures = ink.lines.filter(({ a }) => a[0] > around.left && a[0] < around.right && a[1] > around.top && a[1] < around.bottom).length + ink.arcs.length;
  const share = covered / areaOf(bounds);
  if ((share > LARGE && inPictures < FEW_LINES) || (share > FAIR && ink.lines.length + ink.arcs.length + ink.fills.length < FEW_LINES)) {
    const scan = await readScan(page, name, texts);
    if (scan) return scan;
  }

  const packed = packLines(ink.lines);
  const near = Math.max(NEAR, grain * 0.75);
  const found = await aside("curves", { lines: packed, near, dash: LONGEST_DASH }, { quick: ink.lines.length < 20_000, give: [packed.buffer] });
  const lines = await unpackLines(found.lines);
  const canvas = await draw(page, LONGEST / Math.max(viewport.width, viewport.height), !shx);
  const picture = canvas && { image: await imageOf(canvas), width: canvas.width, height: canvas.height };
  page.cleanup();
  return { name, source: "pdf", bounds, lines, arcs: [...ink.arcs, ...found.arcs], fills: ink.fills, texts, layers: ink.layers.length > 0 ? ink.layers : [""], unit: null, paper: POINT, picture };
}

/** A page that is one large picture: what the picture shows, with the texts that a scanner program put behind it. */
async function readScan(page: PDFPageProxy, name: string, texts: SheetText[]): Promise<Sheet | null> {
  const viewport = page.getViewport({ scale: 1 });
  const dots = Math.min(SCAN_DOTS, 72 * Math.sqrt(MOST_PIXELS / (viewport.width * viewport.height)));
  const canvas = await draw(page, dots / 72, false);
  const context = canvas?.getContext("2d", { willReadFrequently: true }) as CanvasRenderingContext2D | null;
  if (!canvas || !context) return null;
  const { width, height, data } = context.getImageData(0, 0, canvas.width, canvas.height);
  const { sheet, square } = await aside("trace", { pixels: { width, height, data }, name, paper: 0.0254 / dots }, { give: [data.buffer] });
  const picture = await shrink((square && canvasWith(square)) ?? canvas, LONGEST);
  const scale = width / viewport.width;
  const layer = 0;
  const words = texts.map((text): SheetText => ({ ...text, at: [text.at[0] * scale, text.at[1] * scale], width: text.width * scale, height: text.height * scale, layer }));
  page.cleanup();
  // In a picture that was made square the words aren't in their places any more.
  return { ...sheet, texts: square ? [] : words, picture };
}

function troubleWith(name: string, error: unknown): Error {
  if (error instanceof DrawingError) return error;
  const kind = error instanceof Error ? error.name : "";
  if (kind === "PasswordException") return new DrawingError(`${name} is locked with a password. Open it in a PDF program, save a copy without the password and open that.`);
  if (/Exception$|FormatError/.test(kind)) return new DrawingError(`${name} is damaged or no PDF. Save the drawing again as a PDF and open the new file.`);
  return error instanceof Error ? error : new Error(String(error));
}

export async function openPdf(file: File): Promise<Drawing> {
  const data = new Uint8Array(await file.arrayBuffer());
  const task = pdfjs.getDocument({ data, verbosity: pdfjs.VerbosityLevel.ERRORS, ...(inBrowser ? { BinaryDataFactory: Decoders, useWorkerFetch: false } : {}) });
  // Work that is still going on when a drawing is closed ends with an error that nobody needs to hear of.
  const close = () => void task.destroy().catch(() => undefined);
  try {
    const pdf = await task.promise;
    if (pdf.numPages < 1) throw new DrawingError(`${file.name} has no pages. Save the drawing again as a PDF and open the new file.`);
    const labels = await pdf.getPageLabels().catch(() => null);
    const pages: SheetPage[] = [];
    for (let i = 0; i < pdf.numPages; i += 1) {
      const { width, height } = (await pdf.getPage(i + 1)).getViewport({ scale: 1 });
      const label = labels?.[i]?.trim();
      pages.push({ name: label && label !== String(i + 1) ? label : `Page ${i + 1}`, aspect: width / height, preview: null });
    }
    const preview = async (i: number) => {
      const page = pages[i];
      if (page.preview) return page.preview;
      const proxy = await pdf.getPage(i + 1);
      const { width, height } = proxy.getViewport({ scale: 1 });
      const canvas = await draw(proxy, PREVIEW / Math.max(width, height), false).catch(() => null);
      page.preview = canvas && (await imageOf(canvas, 0.7));
      return page.preview;
    };
    if (pages.length > 1 && inBrowser) {
      const start = performance.now();
      for (let i = 0; i < pages.length && performance.now() - start < PREVIEW_TIME; i += 1) await preview(i);
    }
    return {
      name: file.name,
      source: "pdf",
      pages,
      preview,
      read: (i) => readPage(pdf, i + 1, pages.length > 1 ? `${file.name}, ${pages[i].name}` : file.name).catch((error: unknown) => Promise.reject(troubleWith(file.name, error))),
      close,
    };
  } catch (error) {
    close();
    throw troubleWith(file.name, error);
  }
}
