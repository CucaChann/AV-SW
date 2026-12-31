/** Books, bowls and vases, so lit shelves and niches have something to light. */
import type { ElementBuilder } from "./builder";

const BOOK_FINISHES = ["book-cream", "book-rust", "book-ink", "book-moss", "book-cream"];

/** Fills one compartment (floor at y, from x0 to x1, front edge at z1). */
export function fillCompartment(
  b: ElementBuilder,
  random: () => number,
  box: { x0: number; x1: number; y: number; height: number; z0: number; z1: number },
) {
  const width = box.x1 - box.x0;
  const depth = box.z1 - box.z0;
  if (width < 0.18 || box.height < 0.16 || depth < 0.12) return;
  const kind = random();
  if (kind < 0.45) {
    row(b, random, box, box.x0 + 0.02, box.x0 + 0.02 + width * (0.35 + random() * 0.4));
    if (width > 0.6 && random() < 0.6) vessel(b, random, box.x1 - 0.16, box, depth);
  } else if (kind < 0.6) {
    stack(b, random, box.x0 + width * 0.35, box, depth);
    vessel(b, random, box.x0 + width * 0.72, box, depth);
  } else if (kind < 0.85) {
    vessel(b, random, box.x0 + width * (0.35 + random() * 0.3), box, depth);
  } else {
    row(b, random, box, box.x1 - width * (0.3 + random() * 0.3), box.x1 - 0.02);
  }
}

type Compartment = Parameters<typeof fillCompartment>[2];

function row(b: ElementBuilder, random: () => number, box: Compartment, from: number, to: number) {
  let x = from;
  while (x < to) {
    const thickness = 0.018 + random() * 0.03;
    const height = Math.min(box.height - 0.03, 0.2 + random() * 0.1);
    const deep = Math.min(box.z1 - box.z0 - 0.03, 0.15 + random() * 0.06);
    if (x + thickness > to) break;
    const finish = BOOK_FINISHES[Math.floor(random() * BOOK_FINISHES.length)];
    // Backs line up a little behind the shelf edge.
    const front = box.z1 - 0.035 - random() * 0.012;
    b.part(`decor-${finish}`, finish, { cellSize: 0.14 }).box([x, box.y, front - deep], [x + thickness, box.y + height, front], {
      step: 0.09,
      skip: ["-y"],
    });
    x += thickness + 0.0015;
  }
}

function stack(b: ElementBuilder, random: () => number, x: number, box: Compartment, depth: number) {
  let y = box.y;
  const middle = (box.z0 + box.z1) / 2;
  for (let i = 0; i < 3; i += 1) {
    const w = 0.24 - i * 0.02 + random() * 0.02;
    const d = Math.min(depth - 0.04, 0.17 - i * 0.012);
    const h = 0.02 + random() * 0.016;
    const finish = BOOK_FINISHES[Math.floor(random() * BOOK_FINISHES.length)];
    b.part(`decor-${finish}`, finish, { cellSize: 0.14 }).box([x - w / 2, y, middle - d / 2], [x + w / 2, y + h, middle + d / 2], {
      step: 0.09,
    });
    y += h;
  }
}

function vessel(b: ElementBuilder, random: () => number, x: number, box: Compartment, depth: number) {
  const z = (box.z0 + box.z1) / 2 + 0.01;
  const limit = Math.min(depth / 2 - 0.02, 0.13);
  const finish = random() < 0.5 ? "ceramic-sand" : random() < 0.5 ? "ceramic-dark" : "metal-brass";
  const builder = b.part(`decor-${finish}`, finish, { cellSize: 0.1 });
  const shape = random();
  if (shape < 0.4) {
    // Low bowl.
    const r = Math.min(limit, 0.09 + random() * 0.04);
    builder.lathe([x, box.y, z], [
      [r * 0.4, 0],
      [r * 0.75, 0.018],
      [r, 0.05],
      [r * 1.02, 0.075],
      [r * 0.96, 0.078],
      [r * 0.7, 0.035],
      [0.001, 0.02],
    ], 28);
  } else {
    // Bottle vase.
    const height = Math.min(box.height - 0.05, 0.18 + random() * 0.14);
    const r = Math.min(limit, 0.05 + random() * 0.035);
    builder.lathe([x, box.y, z], [
      [r * 0.55, 0],
      [r * 0.9, height * 0.12],
      [r, height * 0.35],
      [r * 0.8, height * 0.6],
      [r * 0.36, height * 0.82],
      [r * 0.34, height * 0.95],
      [r * 0.42, height],
      [r * 0.3, height * 0.985],
      [r * 0.26, height * 0.85],
    ], 24);
  }
}
