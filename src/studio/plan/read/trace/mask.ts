/** Black and white pictures: one byte per pixel, 0 or 1. */

export type Size = { width: number; height: number };

/** Everything at least as dark as `least`. The outermost pixels stay empty, so that neighbors can be looked at without checking. */
export function darkerThan(ink: Uint8Array, { width, height }: Size, least: number) {
  const mask = new Uint8Array(ink.length);
  for (let y = 1; y < height - 1; y += 1) for (let i = y * width + 1; i < (y + 1) * width - 1; i += 1) mask[i] = ink[i] >= least ? 1 : 0;
  return mask;
}

/**
 * Thin strokes: everything dark, and what is darker than its surroundings, so
 * that faint lines are seen and lines close to each other or to a wall stay
 * apart. `reach` is wider than the pen.
 */
export function strokesIn(ink: Uint8Array, { width, height }: Size, dark: number, faint: number, reach: number) {
  const mask = new Uint8Array(ink.length);
  const down = new Uint32Array(width);
  const side = reach * 2 + 1;
  const area = side * side;
  for (let y = -reach; y < height - 1; y += 1) {
    if (y + reach < height) for (let x = 0, i = (y + reach) * width; x < width; x += 1, i += 1) down[x] += ink[i];
    if (y - reach > 0) for (let x = 0, i = (y - reach - 1) * width; x < width; x += 1, i += 1) down[x] -= ink[i];
    if (y < 1) continue;
    let sum = 0;
    for (let x = 0; x < Math.min(width, reach); x += 1) sum += down[x];
    for (let x = 0, i = y * width; x < width - 1; x += 1, i += 1) {
      if (x + reach < width) sum += down[x + reach];
      if (x - reach > 0) sum -= down[x - reach - 1];
      const value = ink[i];
      if (x > 0 && (value >= dark || (value >= faint && value * area > sum * 1.2))) mask[i] = 1;
    }
  }
  return mask;
}

/** What is left of a mask when everything goes that a square of `side` pixels doesn't fit into. */
export function opened(mask: Uint8Array, { width, height }: Size, side: number) {
  const out = new Uint8Array(mask.length);
  const down = new Int32Array(width);
  // `out` marks the lower right corner of every place the square fits.
  for (let y = 0; y < height; y += 1) {
    let across = 0;
    for (let x = 0, i = y * width; x < width; x += 1, i += 1) {
      across = mask[i] ? across + 1 : 0;
      down[x] = across >= side ? down[x] + 1 : 0;
      out[i] = down[x] >= side ? 1 : 0;
    }
  }
  down.fill(0);
  for (let y = height - 1; y >= 0; y -= 1) {
    let across = 0;
    for (let x = width - 1, i = y * width + x; x >= 0; x -= 1, i -= 1) {
      down[x] = out[i] ? side : down[x] - 1;
      across = down[x] > 0 ? side : across - 1;
      out[i] = across > 0 ? 1 : 0;
    }
  }
  return out;
}

/** The mask made larger by `reach` pixels on every side. */
export function grown(mask: Uint8Array, { width, height }: Size, reach: number) {
  const out = new Uint8Array(mask.length);
  const down = new Int32Array(width);
  const side = reach * 2 + 1;
  // Written up and to the left by `reach`, so that the square is centered.
  for (let y = 0; y < height + reach; y += 1) {
    let across = 0;
    for (let x = 0; x < width + reach; x += 1) {
      if (x < width) down[x] = y < height && mask[y * width + x] ? side : down[x] - 1;
      across = x < width && down[x] > 0 ? side : across - 1;
      if (across > 0 && y >= reach && x >= reach) out[(y - reach) * width + x - reach] = 1;
    }
  }
  return out;
}

export type Piece = { pixels: number; left: number; top: number; right: number; bottom: number; /** One of its pixels. */ first: number };

/** Numbers the connected pieces of a mask from 1. */
export function piecesOf(mask: Uint8Array, { width, height }: Size, corners: boolean) {
  const labels = new Int32Array(mask.length);
  const pieces: Piece[] = [];
  const steps = corners ? [-1, 1, -width, width, -width - 1, -width + 1, width - 1, width + 1] : [-1, 1, -width, width];
  const stack: number[] = [];
  for (let start = 0; start < mask.length; start += 1) {
    if (!mask[start] || labels[start]) continue;
    const label = pieces.length + 1;
    const piece: Piece = { pixels: 0, left: width, top: height, right: 0, bottom: 0, first: start };
    labels[start] = label;
    stack.push(start);
    while (stack.length > 0) {
      const i = stack.pop()!;
      const x = i % width;
      const y = (i - x) / width;
      piece.pixels += 1;
      if (x < piece.left) piece.left = x;
      if (x >= piece.right) piece.right = x + 1;
      if (y < piece.top) piece.top = y;
      if (y >= piece.bottom) piece.bottom = y + 1;
      for (const step of steps) {
        const next = i + step;
        if (mask[next] && !labels[next]) {
          labels[next] = label;
          stack.push(next);
        }
      }
    }
    pieces.push(piece);
  }
  return { labels, pieces };
}

/**
 * Gives back the corners that a square didn't reach into: bits of `within` that
 * lie against the mask with a broad side. A stroke that ends at the mask only
 * touches it with its pen, and stays out.
 */
export function withCorners(mask: Uint8Array, within: Uint8Array, size: Size, most: number) {
  const rest = new Uint8Array(mask.length);
  for (let i = 0; i < mask.length; i += 1) rest[i] = within[i] && !mask[i] ? 1 : 0;
  const { labels, pieces } = piecesOf(rest, size, false);
  const out = mask.slice();
  const touching = new Uint32Array(pieces.length);
  const { width } = size;
  for (let i = 0; i < mask.length; i += 1) if (labels[i] && (mask[i - 1] || mask[i + 1] || mask[i - width] || mask[i + width])) touching[labels[i] - 1] += 1;
  const good = pieces.map(({ pixels }, k) => pixels <= most && touching[k] ** 2 >= pixels);
  for (let i = 0; i < mask.length; i += 1) if (labels[i] && good[labels[i] - 1]) out[i] = 1;
  return out;
}
