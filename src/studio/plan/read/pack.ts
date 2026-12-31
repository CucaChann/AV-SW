/** Lines as one list of numbers: hundreds of thousands of small objects would stop the page while they are passed to a worker and back. */
import type { SheetLine } from "./types";

const EACH = 7;
/** Lines that are unpacked between two rests of the page. */
const AT_ONCE = 20_000;

export function packLines(lines: SheetLine[]): Float64Array<ArrayBuffer> {
  const packed = new Float64Array(lines.length * EACH);
  lines.forEach(({ a, b, pen, layer, dashed }, i) => packed.set([a[0], a[1], b[0], b[1], pen, layer, dashed ? 1 : 0], i * EACH));
  return packed;
}

export async function unpackLines(packed: Float64Array): Promise<SheetLine[]> {
  const lines: SheetLine[] = [];
  for (let i = 0; i < packed.length; i += EACH) {
    const line: SheetLine = { a: [packed[i], packed[i + 1]], b: [packed[i + 2], packed[i + 3]], pen: packed[i + 4], layer: packed[i + 5] };
    if (packed[i + 6] === 1) line.dashed = true;
    lines.push(line);
    if (lines.length % AT_ONCE === 0) await new Promise<void>((done) => setTimeout(done, 0));
  }
  return lines;
}
