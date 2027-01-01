/**
 * Lights with several cells, lamps or heads in a row: trims in the ceiling, boxes
 * on it, and bars for a track. Their long side runs along x, across the way they face.
 */
import { Group, type Material, Vector3 } from "three";
import { lipOf, railOf, type Row, TRACK } from "../catalog/bodies";
import { FORMS } from "../catalog/forms";
import { shownFinish } from "../catalog/lamps";
import { tiltLimit } from "../catalog/types";
import type { PlacedFixture } from "../light/assemble";
import type { Vec3 } from "../model/types";
import type { MeshBuilder } from "../scene/meshBuilder";
import { addHousing, housingShape } from "./fixtureCylinders";
import { bodyMaterial, partMaterial, ReflectorMaterial, reflectorOf } from "./fixtureMaterials";
import { add, addRail, type FixtureVisual, gimbalShape, lensRow, orient } from "./fixtureParts";
import { flange, shape, turn } from "./fixtureShapes";

const DOWN: Vec3 = [0, -1, 0];
const radians = (degrees: number) => (degrees * Math.PI) / 180;

/** Beams narrower than this get a honeycomb in front of the lens. */
const NARROW = 22;
/** Two cells are at least this far apart. */
const BETWEEN = 0.0012;
/** What a cell shows of its lens at its opening. */
const AT_EDGE = 0.04;

type Cells = Pick<Row, "places" | "pitch" | "across" | "round"> & {
  /** From the opening up to the lenses. */
  depth: number;
  /** Radius of a lens. */
  lens: number;
};

/** The cells of a row, `across` wide, in a body that is so high. They are deep, so that nobody looks into the lenses from the side. */
function cellsOf({ places, pitch, round }: Row, across: number, height = Infinity): Cells {
  return { places, pitch, across, round, depth: Math.min(across * 0.8, 0.03, height * 0.6), lens: Math.min(across, pitch) * 0.23 };
}

/** Nobody sees a gap as narrow as this. */
const THIN = 0.0003;

/** Flat face that looks down. */
function face(b: MeshBuilder, [x0, x1]: [number, number], [z0, z1]: [number, number], y: number, glow: number) {
  if (x1 - x0 < THIN || z1 - z0 < THIN) return;
  const [p, q, r, s] = [[x0, z0], [x1, z0], [x1, z1], [x0, z1]].map(([x, z]) => b.vertex([x, y, z], DOWN, 0, glow));
  b.triangle(p, q, r);
  b.triangle(p, r, s);
}

/** Light thins out quickly on its way from the lens to the opening. */
const thinned = (share: number) => AT_EDGE + (1 - AT_EDGE) * Math.exp(-3.8 * share);

/** Square cell: four sides that slope from its opening up to the plate its lens is in. */
function funnel(b: MeshBuilder, [x, z]: [number, number], { depth, lens }: Cells) {
  const top = lens * 1.05;
  const shares = [0, 0.2, 0.45, 0.7, 1];
  for (const [ax, az, bx, bz] of [[-1, -1, 1, -1], [1, -1, 1, 1], [1, 1, -1, 1], [-1, 1, -1, -1]]) {
    const aside = ax === bx;
    const slope = (aside ? x : z) - top;
    const l = Math.hypot(depth, slope);
    const facing: Vec3 = aside ? [(-ax * depth) / l, -slope / l, 0] : [0, -slope / l, (-az * depth) / l];
    const first = b.vertexCount;
    for (const share of shares) {
      const [half, deep] = [top + (x - top) * share, top + (z - top) * share];
      for (const [sx, sz] of [[ax, az], [bx, bz]]) b.vertex([sx * half, depth * (1 - share), sz * deep], facing, 0, thinned(share));
    }
    for (let i = 0; i + 1 < shares.length; i += 1) {
      const a = first + i * 2;
      b.triangle(a, a + 3, a + 1);
      b.triangle(a, a + 2, a + 3);
    }
  }
  face(b, [-top, top], [-top, top], depth, 0.5);
}

/** Round cell in a face as wide as the row and as long as from one cell to the next. */
function cup(b: MeshBuilder, { pitch, across, depth, lens }: Cells) {
  const r = (Math.min(pitch - BETWEEN, across) / 2) * 0.97;
  const shares = [0, 0.15, 0.35, 0.6, 0.85, 1];
  turn(b, shares.map((share): [number, number] => [lens * 1.05 + (r - lens * 1.05) * share ** 0.7, depth * (1 - share)]), { segments: 24, glow: shares.map(thinned) });
  const [x, z] = [pitch / 2, across / 2];
  const corner = Math.atan2(z, x);
  const around = [...Array.from({ length: 24 }, (_, i) => (i / 12) * Math.PI), corner, Math.PI - corner, Math.PI + corner, 2 * Math.PI - corner].sort((p, q) => p - q);
  const first = b.vertexCount;
  [...around, around[0]].forEach((angle, i) => {
    const [c, s] = [Math.cos(angle), Math.sin(angle)];
    const far = Math.min(x / Math.max(1e-9, Math.abs(c)), z / Math.max(1e-9, Math.abs(s)));
    b.vertex([c * r, 0, s * r], DOWN, 0, AT_EDGE);
    b.vertex([c * far, 0, s * far], DOWN, 0, AT_EDGE);
    if (i === 0) return;
    const a = first + (i - 1) * 2;
    b.triangle(a, a + 1, a + 3);
    b.triangle(a, a + 3, a + 2);
  });
}

/** Cells side by side, open at y = 0, with what is between them. */
const cellsShape = (cells: Cells) =>
  shape("cells", [cells.places[0], cells.places.length, cells.pitch, cells.across, cells.round, cells.depth], (b) => {
    const { places, pitch, across, round } = cells;
    // A square one is about as long as it is wide, whatever is left is between them.
    const long = Math.min(pitch - BETWEEN, across * 1.15) / 2;
    for (const x of places) {
      const cell = b.placed({ origin: [x, 0, 0], x: [1, 0, 0], y: [0, 1, 0], z: [0, 0, 1] });
      if (round) {
        cup(cell, cells);
        continue;
      }
      funnel(cell, [long, across / 2], cells);
      for (const side of [-1, 1]) face(cell, side < 0 ? [-pitch / 2, -long] : [long, pitch / 2], [-across / 2, across / 2], 0, AT_EDGE);
    }
  });

/** What closes a body around and beside its cells, inside of its edge: null where they fill it. */
function coverShape({ places, pitch, across }: Cells, length: number, width: number) {
  const [from, to] = [places[0] - pitch / 2, places[places.length - 1] + pitch / 2];
  const [x, z] = [length / 2, width / 2];
  const faces: Array<[[number, number], [number, number]]> = [[[-x, from], [-z, z]], [[to, x], [-z, z]], [[from, to], [-z, -across / 2]], [[from, to], [across / 2, z]]];
  const seen = faces.filter((spans) => spans.every(([low, high]) => high - low > THIN));
  if (seen.length === 0) return null;
  return shape("cover", [places[0], places.length, pitch, across, length, width], (b) => seen.forEach(([along, side]) => face(b, along, side, 0.0003, 0)));
}

type Glow = Pick<FixtureVisual, "lens" | "lensArea">;

/** The cells with their lenses and what is around them, in an opening that is so long and wide. */
function addCells(group: Group, cells: Cells, [length, width]: [number, number], finish: string): Glow {
  const lens = lensRow(cells.lens, cells.places);
  add(group, cellsShape(cells), new ReflectorMaterial(reflectorOf(finish, "satin"), lens.material));
  const cover = coverShape(cells, length, width);
  if (cover) add(group, cover, bodyMaterial(finish));
  // Just below the plates that they are in, so that the two don't flicker.
  lens.position.y = cells.depth - 0.0004;
  group.add(lens);
  return { lens, lensArea: cells.places.length * Math.PI * cells.lens ** 2 };
}

type Box = { length: number; width: number; height: number; end: "flat" | "none" };

/** Box or bar with its cells in its lower side, at y = 0. */
function addBox(group: Group, row: Row, { length, width, height, end }: Box, finish: string): Glow {
  const radius = width / 2;
  add(group, housingShape({ radius, height, square: true }, end, length / 2 - radius), bodyMaterial(finish));
  const edge = lipOf(radius) + 0.0002;
  const open = width - 2 * edge;
  const within = new Group();
  within.position.y = 0.0008;
  group.add(within);
  return addCells(within, cellsOf(row, Math.min(row.across, open - 0.0004), height), [length - 2 * edge, open], finish);
}

/** The same, leaning toward the front around its long side. `up` is from its lower side to where it turns. */
function addLeaning(group: Group, row: Row, box: Box, up: number, tilt: number, finish: string): Glow {
  const head = new Group();
  head.rotation.x = -radians(tilt);
  const body = new Group();
  body.position.y = -up;
  head.add(body);
  group.add(head);
  head.position.y = up;
  return addBox(body, row, box, finish);
}

/** In a trim that is so far open, half its width: cells that stay as they are, or a small box of them that leans. */
function addTrimCells(group: Group, row: Row, r: number, tilt: number | null, finish: string): Glow {
  const { length, width, across, places, pitch } = row;
  const stretch = (length - width) / 2;
  if (tilt === null) {
    const within = new Group();
    within.position.y = 0.0008;
    group.add(within);
    return addCells(within, cellsOf(row, Math.min(across, 2 * r - 0.0008)), [2 * (r + stretch) - 0.0006, 2 * r - 0.0006], finish);
  }
  add(group, shape("row opening", [r, stretch], (b) => turn(b, [[r - 0.0004, 0.016], [r - 0.0004, 0.0048]], { square: true, stretch })), bodyMaterial(finish));
  add(group, shape("row inside", [r, stretch], (b) => turn(b, [[0, 0.046], [r - 0.0004, 0.046], [r - 0.0004, 0.016]], { square: true, stretch })), partMaterial("hollow"));
  const head = new Group();
  // So far in that its lower edge stays above the ceiling when it leans.
  head.position.y = 0.006;
  group.add(head);
  const wide = across + 0.0016;
  return addLeaning(head, row, { length: places.length * pitch + 2 * lipOf(wide / 2), width: wide, height: 0.028, end: "none" }, 0.012, tilt, finish);
}

/** Lamps that each turn in the opening they share. */
function addLamps(group: Group, { places, across, length, width }: Row, r: number, { tilt, narrow, finish }: { tilt: number; narrow: boolean; finish: string }): Glow {
  const stretch = (length - width) / 2;
  // The ring that a lamp turns in is that much wider than its lens.
  const radius = (across / 2 - 0.004) / 1.15;
  const depth = radius * 1.15 + 0.002;
  const top = depth + 0.013 + radius * 0.5;
  add(group, shape("lamps opening", [r, stretch, depth], (b) => turn(b, [[r - 0.0004, depth], [r - 0.0004, 0.0048]], { square: true, stretch })), bodyMaterial(finish));
  add(group, shape("lamps inside", [r, stretch, depth, top], (b) => turn(b, [[0, top], [r - 0.0004, top], [r - 0.0004, depth]], { square: true, stretch })), partMaterial("hollow"));
  const lens = lensRow(radius, places);
  const reflector = new ReflectorMaterial(reflectorOf(finish, "satin"), lens.material);
  const lamps = new Group();
  lamps.position.y = depth;
  lamps.rotation.x = -radians(Math.min(28, tilt));
  for (const x of places) add(lamps, gimbalShape(radius, narrow), reflector).position.x = x;
  lamps.add(lens);
  group.add(lamps);
  return { lens, lensArea: places.length * Math.PI * radius ** 2 };
}

/** Round heads side by side below one plate, their open ends at y = 0. */
function addHeads(group: Group, { places, across, length, width, height }: Row, opening: number, dress: { finish: string; beamDeg?: number; lean: number }): Glow {
  const plate = Math.min(0.025, height * 0.24);
  const box = shape("heads plate", [length, width, height, plate], (b) => b.box([-length / 2, height - plate, -width / 2], [length / 2, height - 0.0002, width / 2], { step: 1, bevel: 0.0012, skip: ["+y"] }));
  add(group, box, bodyMaterial(dress.finish));
  const radius = across / 2;
  const cylinder = { radius, height: height - plate, opening: Math.min(radius - 0.0025, opening), square: false, flat: false, swings: false };
  let glow: ReturnType<typeof addHousing> | null = null;
  for (const x of places) {
    const head = new Group();
    head.position.x = x;
    group.add(head);
    const next = addHousing(head, cylinder, { ...dress, end: "none", glow: glow?.lens.material });
    // A light has one part that glows, so the first takes over the lenses of the others.
    if (glow) next.lens.removeFromParent();
    else glow = next;
  }
  const { lens, lensArea } = glow!;
  lens.geometry = lensRow(Math.sqrt(lensArea / Math.PI), places.map((x) => x - places[0])).geometry;
  return { lens, lensArea: places.length * lensArea };
}

export function buildRow(placed: PlacedFixture, row: Row, group: Group): FixtureVisual {
  const { fixture, product } = placed;
  const { form, beamDeg } = product.option;
  const { kind, length, width, height, rim, across } = row;
  const finish = shownFinish(fixture.product);
  const normal = new Vector3(...fixture.normal).normalize();
  const front = new Vector3(...placed.front);
  orient(group, fixture.position, normal, front);
  const { tilt } = fixture;
  const leans = tiltLimit(product).degrees > 0;

  if (FORMS[form].builtIn) {
    const r = width / 2 - rim;
    const stretch = (length - width) / 2;
    add(group, shape("row trim", [r, stretch, rim, row.bare], (b) => turn(b, flange(r, rim, row.bare), { square: true, stretch })), bodyMaterial(finish));
    const glow = kind === "cells" ? addTrimCells(group, row, r, leans ? tilt : null, finish) : addLamps(group, row, r, { tilt, narrow: beamDeg !== undefined && beamDeg <= NARROW, finish });
    const [x, y, z] = fixture.position;
    return { group, ...glow, diffuse: false, hole: Math.abs(normal.y) > 0.7 ? { x, y, z, radius: r + 0.003, square: true, turn: Math.atan2(front.x, front.z), long: stretch } : null };
  }

  const shown = (glow: Glow): FixtureVisual => ({ group, ...glow, diffuse: false, hole: null });
  const body = new Group();
  body.position.y = -height;
  group.add(body);
  if (form === "track") {
    body.position.y -= TRACK.height;
    addRail(group, railOf(row), bodyMaterial(finish));
    if (!leans) return shown(addBox(body, row, { length, width, height, end: "none" }, finish));
    // Only the lower part leans, below the one that sits in the track.
    const low = Math.min(0.022, height * 0.55);
    const gap = width * 0.5 * Math.sin(radians(tiltLimit(product).degrees)) + 0.0006;
    const upper: Material = bodyMaterial(finish);
    add(body, shape("bar base", [length, width, height, low, gap], (b) => {
      b.box([-length / 2, low + gap, -width / 2], [length / 2, height, width / 2], { step: 1, bevel: 0.0008 });
      b.box([-length / 2 + 0.004, low - 0.002, -0.0024], [length / 2 - 0.004, low + gap + 0.001, 0.0024], { step: 1, bevel: 0 });
    }), upper);
    return shown(addLeaning(body, row, { length, width, height: low, end: "none" }, low, tilt, finish));
  }
  if (kind === "cells") return shown(addBox(body, row, { length, width, height, end: "flat" }, finish));
  const opening = product.option.aperture ?? product.family.aperture ?? across * 0.62;
  return shown(addHeads(body, row, opening / 2, { finish, beamDeg, lean: Math.min(45, tilt) }));
}
