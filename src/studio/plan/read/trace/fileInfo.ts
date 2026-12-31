/** Reads what picture files say about themselves before they are decoded: size and resolution. */

export type FileInfo = {
  /** Pixels as stored; null when the file doesn't look like a picture. */
  width: number;
  height: number;
  /** Dots per inch, when the file gives the same for both directions. */
  dpi: number | null;
  /** Taken with a camera, whose dots per inch mean nothing. */
  camera: boolean;
  /** Stored lying on its side or upside down. */
  turned: boolean;
};

const INCH = 0.0254;
/** What screens and cameras write into files without having measured anything; 144 is a screenshot on a fine screen. */
const MEANINGLESS = [72, 96, 144];
/** Sheets of paper have a long side of about 5 inches to 5 feet. */
const PAPER = [5, 62];

type Exif = Partial<Pick<FileInfo, "dpi" | "camera" | "turned">>;

const word = (view: DataView, at: number, length: number) => (at + length <= view.byteLength ? String.fromCharCode(...Array.from({ length }, (_, i) => view.getUint8(at + i))) : "");
const same = (x: number, y: number) => (x > 0 && Math.abs(y / x - 1) < 0.02 ? x : null);

/** The tags photos and scans carry, stored like a small TIFF file from `start`. */
function exifAt(view: DataView, start: number): Exif {
  const little = word(view, start, 2) === "II";
  if (!little && word(view, start, 2) !== "MM") return {};
  const short = (at: number) => (at + 2 <= view.byteLength ? view.getUint16(at, little) : 0);
  const long = (at: number) => (at + 4 <= view.byteLength ? view.getUint32(at, little) : 0);
  const tags = (at: number) => {
    const found = new Map<number, number>();
    const count = Math.min(200, short(start + at));
    for (let i = 0; i < count; i += 1) found.set(short(start + at + 2 + i * 12), start + at + 2 + i * 12 + 8);
    return found;
  };
  const main = tags(long(start + 4));
  const ratio = (tag: number) => {
    const at = main.get(tag);
    const place = at === undefined ? 0 : start + long(at);
    return at === undefined || long(place + 4) === 0 ? 0 : long(place) / long(place + 4);
  };
  const unit = main.has(0x128) ? short(main.get(0x128)!) : 2;
  const inches = unit === 3 ? 2.54 : unit === 2 ? 1 : 0;
  const more = main.has(0x8769) ? tags(long(main.get(0x8769)!)) : new Map<number, number>();
  return {
    dpi: same(ratio(0x11a) * inches, ratio(0x11b) * inches),
    // Exposure time or aperture.
    camera: more.has(0x829a) || more.has(0x829d),
    turned: main.has(0x112) && short(main.get(0x112)!) > 1,
  };
}

function readPng(view: DataView): FileInfo {
  let dpi: number | null = null;
  for (let at = 8; at + 12 <= view.byteLength; ) {
    const length = view.getUint32(at);
    const kind = word(view, at + 4, 4);
    if (kind === "pHYs" && at + 17 <= view.byteLength && view.getUint8(at + 16) === 1) dpi = same(view.getUint32(at + 8) * INCH, view.getUint32(at + 12) * INCH);
    if (kind === "IDAT" || kind === "IEND") break;
    at += length + 12;
  }
  return { width: view.getUint32(16), height: view.getUint32(20), dpi, camera: false, turned: false };
}

function readJpeg(view: DataView): FileInfo | null {
  let info: Exif = {};
  let dpi: number | null = null;
  for (let at = 2; at + 9 < view.byteLength; ) {
    if (view.getUint8(at) !== 0xff) {
      at += 1;
      continue;
    }
    const kind = view.getUint8(at + 1);
    // Filling bytes and marks without content.
    if (kind === 0xff || kind === 0x01 || (kind >= 0xd0 && kind <= 0xd8)) {
      at += kind === 0xff ? 1 : 2;
      continue;
    }
    if (kind === 0xe0 && word(view, at + 4, 4) === "JFIF" && at + 16 <= view.byteLength) {
      const unit = view.getUint8(at + 11);
      const scale = unit === 1 ? 1 : unit === 2 ? 2.54 : 0;
      dpi = same(view.getUint16(at + 12) * scale, view.getUint16(at + 14) * scale);
    }
    if (kind === 0xe1 && word(view, at + 4, 4) === "Exif") info = { ...exifAt(view, at + 10) };
    if (kind >= 0xc0 && kind <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(kind)) {
      const [height, width] = [view.getUint16(at + 5), view.getUint16(at + 7)];
      return { width, height, dpi: info.dpi ?? dpi, camera: info.camera ?? false, turned: info.turned ?? false };
    }
    at += 2 + view.getUint16(at + 2);
  }
  return null;
}

function readWebp(view: DataView): FileInfo | null {
  let [width, height] = [0, 0];
  let info: Exif = {};
  const three = (at: number) => view.getUint8(at) | (view.getUint8(at + 1) << 8) | (view.getUint8(at + 2) << 16);
  for (let at = 12; at + 18 <= view.byteLength; ) {
    const kind = word(view, at, 4);
    const length = view.getUint32(at + 4, true);
    if (kind === "VP8X") [width, height] = [three(at + 12) + 1, three(at + 15) + 1];
    else if (kind === "VP8 " && width === 0) [width, height] = [view.getUint16(at + 14, true) & 0x3fff, view.getUint16(at + 16, true) & 0x3fff];
    else if (kind === "VP8L" && width === 0) {
      const bits = view.getUint32(at + 9, true);
      [width, height] = [(bits & 0x3fff) + 1, ((bits >>> 14) & 0x3fff) + 1];
    } else if (kind === "EXIF") info = exifAt(view, word(view, at + 8, 4) === "Exif" ? at + 14 : at + 8);
    at += 8 + length + (length % 2);
  }
  return width > 0 ? { width, height, dpi: info.dpi ?? null, camera: info.camera ?? false, turned: info.turned ?? false } : null;
}

/** What a PNG, JPEG or WebP file says about itself; null when it is none of them. */
export function fileInfo(bytes: ArrayBuffer): FileInfo | null {
  const view = new DataView(bytes);
  if (view.byteLength < 30) return null;
  if (view.getUint32(0) === 0x89504e47) return readPng(view);
  if (view.getUint16(0) === 0xffd8) return readJpeg(view);
  if (word(view, 0, 4) === "RIFF" && word(view, 8, 4) === "WEBP") return readWebp(view);
  return null;
}

/** Metres on paper for one stored pixel, when the file's resolution can be that of a scan. */
export function paperPerPixel({ width, height, dpi, camera }: FileInfo): number | null {
  if (dpi === null || camera || dpi < 99.5 || dpi > 1210 || MEANINGLESS.some((usual) => Math.abs(dpi - usual) < 0.6)) return null;
  const inches = Math.max(width, height) / dpi;
  return inches >= PAPER[0] && inches <= PAPER[1] ? INCH / dpi : null;
}
