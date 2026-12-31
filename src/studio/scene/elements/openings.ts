/** Windows and doors. */
import type { Vec3 } from "../../model/types";
import { feet, inches } from "../../model/units";
import { getFinish } from "../finishes";
import { roundCorners, roundedRectangle, turned, type MeshBuilder } from "../meshBuilder";
import { capProfile, frameProfile, runProfile, within, type Edges, type Lie, type Profile, type ProfilePoint, type Side } from "../moulding";
import { choice, count, length, seededRandom, type ElementBuilder, type ElementDefinition } from "./builder";

/** Inside faces stick out this far, or single background pixels show between them and the wall. */
const LIP = 0.0015;

/** Inside faces of a hole in the wall: bottom, top, left, right. Wood grain runs around it. */
export function reveal(builder: MeshBuilder, w: number, h: number, depth: number, step: number) {
  const x = w / 2;
  const across: Vec3 = [w, 0, 0];
  const up: Vec3 = [0, h, 0];
  const inward: Vec3 = [0, 0, -depth - LIP];
  const outward: Vec3 = [0, 0, depth + LIP];
  builder.quad([-x, 0, LIP], across, inward, { step, turnGrain: true });
  builder.quad([-x, h, -depth], across, outward, { step, turnGrain: true });
  builder.quad([-x, 0, LIP], inward, up, { step });
  builder.quad([x, 0, -depth], outward, up, { step });
}

/** Everything but the bottom, where a sill or the floor is. */
const OVERHEAD: readonly Side[] = ["right", "top", "left"];
/** Small parts: too thin to throw a shadow that the light calculation could show. */
const SMALL = { cellSize: 0.3, occludes: false } as const;

// A window, from the face of the wall outward. The glass stands where it always did.
const OUTSIDE = -0.2;
const FRAME_FACE = -0.14;
const SASH_FACE = -0.13;
const GLASS = -0.17;
/** The lining and the sill end behind the face of the frame. */
const LINED = -0.151;

/** Widths of a window's parts as seen from the room, metres. Windows with many small panes have slimmer ones. */
const PARTS = { gap: 0.004, body: 0.026, bar: 0.006, bead: 0.0095, play: 0.003, stile: 0.026 };
type Parts = typeof PARTS;

const partsFor = (pane: number): Parts => {
  const share = Math.min(1, (pane / 0.6) ** 0.6);
  return Object.fromEntries(Object.entries(PARTS).map(([key, value]) => [key, value * share])) as Parts;
};

/** Boards or plaster from the wall to the frame. A board shows its edge around the opening. */
function lining(b: ElementBuilder, w: number, h: number, random: () => number) {
  const board = getFinish(b.finish("reveal")).uses.includes("cabinet");
  // Plaster has no more than the bead that keeps its corner straight.
  const [edge, proud] = board ? [0.016, 0.003] : [0.003, 0.0008];
  // A hair into the opening, or the cut edge of the wall shows through as a row of dots.
  const inner = edge + 0.001;
  // Painted to the wall: a sharp edge this thin would only be a row of dots from across the room.
  const rise: ProfilePoint[] = board ? [[0, 0], [0.0015, 0.002], [0.004, proud]] : [[0, 0], [0.002, proud]];
  // Corners right before the frame, so that the dark behind it doesn't creep out along the lining.
  const profile: Profile = [...rise, [inner, proud], [inner, -0.06], [inner, FRAME_FACE + 0.004], [inner, LINED]];
  const edges: Edges = { x0: -w / 2 - edge, x1: w / 2 + edge, y0: 0, y1: h + edge };
  frameProfile(b.part("reveal", "reveal"), edges, profile, { sides: OVERHEAD, step: 0.1, soft: 0.0012, random });
}

/** A board or slab with a rounded nose. It reaches a little past the opening on either side. */
function sill(b: ElementBuilder, w: number) {
  const thick = Math.min(0.024, b.element.elevation - 0.004);
  const nose = 0.034;
  const r = 0.006;
  const round = [0, 30, 60, 90].map((degrees): ProfilePoint => {
    const angle = (degrees * Math.PI) / 180;
    return [-r + r * Math.sin(angle), nose - r + r * Math.cos(angle)];
  });
  const front: ProfilePoint[] = [[-thick, 0], [-thick, nose - 0.002], [-thick + 0.002, nose], ...round];
  const past = 0.03;
  const lie: Lie = { start: [-w / 2 - past, 0.001, 0], along: [1, 0, 0], inward: [0, 1, 0], front: [0, 0, 1], length: w + past * 2 };
  const builder = b.part("sill", "sill");
  runProfile(builder, [...front, [0, -0.06], [0, FRAME_FACE + 0.004], [0, LINED]], lie, { step: 0.1 });
  for (const end of ["start", "end"] as const) capProfile(builder, [...front, [0, 0]], lie, end, [-thick / 2, 0]);
}

/** Where a window has no sill, the floor of the room goes on up to the frame. */
function threshold(b: ElementBuilder, w: number) {
  const { room, element } = b;
  // Boards run along the longer side of the room.
  const alongWall = (element.wall === "north" || element.wall === "south") === room.width > room.depth;
  b.part("threshold", room.finishes.floor).quad([-w / 2, 0.0005, 0.002], [w, 0, 0], [0, 0, LINED - 0.002], { step: 0.1, turnGrain: alongWall });
}

/** Beads, rubber, the edge of the double glass and what of the frame is outside it. `edges` is where the frame ends. */
function glazing(b: ElementBuilder, edges: Edges, bead: number, front: number) {
  // How deep the edge of the glass goes shows in large panes only.
  const large = Math.min(edges.x1 - edges.x0, edges.y1 - edges.y0) > 0.6;
  const step = 0.4;
  const frame = b.part("frame", "frame");
  frameProfile(frame, edges, [[0, front], [bead, front - 0.002], [bead, -0.16]], { step, soft: 0.0008 });
  const glass = within(edges, bead);
  frameProfile(b.part("gasket", "rubber-black", SMALL), glass, [[-0.0005, -0.158], [bead * 0.37, GLASS + 0.0006]], { step });
  frameProfile(b.part("spacer", "glazing-spacer", SMALL), glass, [[-bead * 0.6, GLASS - 0.002], [bead * 0.9, GLASS - 0.002], ...(large ? [[bead * 0.9, GLASS - 0.017] as const] : [])], { step: 0.8 });
  frameProfile(frame, glass, [[bead * 0.2, GLASS - 0.017], [bead * 0.2, OUTSIDE]], { step: 0.8 });
}

/** A frame of its own that opens, with a handle on the side away from its hinges. */
function sash(b: ElementBuilder, edges: Edges, { play, stile, bead }: Parts) {
  frameProfile(b.part("gasket", "rubber-black", SMALL), edges, [[-0.0005, LINED], [play + 0.0005, LINED]], { step: 0.8 });
  const own = within(edges, play);
  frameProfile(b.part("frame", "frame"), own, [[0, LINED - 0.001], [0, SASH_FACE], [stile, SASH_FACE], [stile, SASH_FACE - 0.009]], { step: 0.3, soft: 0.0012 });
  glazing(b, within(own, stile), bead, SASH_FACE - 0.0085);
  const { y0, y1 } = own;
  // Within reach, unless the window is all above or below that.
  const y = Math.min(y0 + (y1 - y0) * 0.6, Math.max(y0 + (y1 - y0) * 0.35, 1.05 - b.element.elevation));
  const handle = b.part("handle", "frame", SMALL).placed({ origin: [own.x1 - stile / 2, y, SASH_FACE], x: [1, 0, 0], y: [0, 1, 0], z: [0, 0, 1] });
  handle.slab(roundedRectangle(0.02, 0.06, 0.006, 2), 0, 0.007, { bevel: 0.0012 });
  handle.tube(roundCorners([[0, 0.012, 0.007], [0, 0.012, 0.021], [0, -0.1, 0.021]], 0.007, 4), 0.0058, { segments: 8 });
}

/** The pane that opens, as column and row: the leftmost column, and of its panes the one within reach. */
function openingPane(b: ElementBuilder, columns: number, rows: number): [number, number] | null {
  const [w, h] = [b.p("width") / columns, b.p("height") / rows];
  if (b.p("opens") === 0 || w < 0.4 || w > 1.4 || h < 0.5) return null;
  const heights = Array.from({ length: rows }, (_, j) => Math.abs(b.element.elevation + h * (j + 0.5) - 1.2));
  return [b.p("opens") === 2 ? columns - 1 : 0, heights.indexOf(Math.min(...heights))];
}

const windowElement: ElementDefinition = {
  kind: "window",
  label: "Window",
  group: "Openings",
  mount: "wall",
  hangs: true,
  defaultElevation: inches(18),
  params: [
    length("width", "Width", feet(6), 0.4, 7),
    length("height", "Height", feet(7), 0.4, 3.6),
    count("columns", "Panes across", 2, 1, 8),
    count("rows", "Panes high", 1, 1, 6),
    choice("opens", "Opening part", 1, [
      { value: 0, label: "None" },
      { value: 1, label: "Left" },
      { value: 2, label: "Right" },
    ]),
  ],
  finishes: [
    { key: "frame", label: "Frame", uses: ["metal"], default: "metal-black" },
    { key: "reveal", label: "Lining", uses: ["cabinet", "wall"], default: "lacquer-white" },
    { key: "sill", label: "Sill", uses: ["cabinet", "counter"], default: "lacquer-white" },
  ],
  size: (p) => ({ width: p.width, height: p.height, depth: 0.05 }),
  build(b) {
    const w = b.p("width");
    const h = b.p("height");
    const columns = b.p("columns");
    const rows = b.p("rows");
    const x = w / 2;
    b.opening(-x, x, 0, h, true);
    lining(b, w, h, seededRandom(b.element.id));
    if (b.element.elevation > 0.03) sill(b, w);
    else threshold(b, w);

    const parts = partsFor(Math.min(w / columns, h / rows));
    const { gap, body, bar, bead } = parts;
    const hole: Edges = { x0: -x, x1: x, y0: 0, y1: h };
    const frame = b.part("frame", "frame", { cellSize: 0.2 });
    // A dark joint between the lining and the frame, which is wider outside.
    frameProfile(b.part("gasket", "rubber-black", SMALL), hole, [[-0.001, LINED + 0.001], [gap + 0.001, LINED + 0.001]], { step: 0.8 });
    frameProfile(frame, within(hole, gap), [[0, LINED - 0.001], [0, FRAME_FACE], [body, FRAME_FACE], [body, LINED]], { step: 0.3, soft: 0.0012 });
    frameProfile(frame, hole, [[gap + body + bead * 1.2, OUTSIDE], [-0.002, OUTSIDE]], { step: 1 });

    const inner = within(hole, gap + body);
    const acrossBar: Profile = [[-bar, LINED], [-bar, FRAME_FACE - 0.001], [bar, FRAME_FACE - 0.001], [bar, LINED]];
    const front: Vec3 = [0, 0, 1];
    const at = (i: number, parts_: number, size: number) => (size * i) / parts_;
    for (let i = 1; i < columns; i += 1) {
      const cx = -x + at(i, columns, w);
      runProfile(frame, acrossBar, { start: [cx, inner.y0 - 0.002, 0], along: [0, 1, 0], inward: [-1, 0, 0], front, length: inner.y1 - inner.y0 + 0.004 }, { step: 0.3, soft: 0.0012 });
      frame.quad([cx + bar + bead * 1.2, inner.y0, OUTSIDE + 0.001], [-(bar + bead * 1.2) * 2, 0, 0], [0, inner.y1 - inner.y0, 0], { step: 1 });
    }
    const lower = acrossBar.map(([a, z]): ProfilePoint => [a, z - 0.001]);
    for (let j = 1; j < rows; j += 1) {
      const cy = at(j, rows, h);
      runProfile(frame, lower, { start: [inner.x0 - 0.002, cy, 0], along: [1, 0, 0], inward: [0, 1, 0], front, length: inner.x1 - inner.x0 + 0.004 }, { step: 0.3, soft: 0.0012 });
      frame.quad([inner.x1, cy - bar - bead * 1.2, OUTSIDE + 0.002], [inner.x0 - inner.x1, 0, 0], [0, (bar + bead * 1.2) * 2, 0], { step: 1 });
    }
    const opens = openingPane(b, columns, rows);
    for (let i = 0; i < columns; i += 1) {
      for (let j = 0; j < rows; j += 1) {
        const pane: Edges = {
          x0: i === 0 ? inner.x0 : -x + at(i, columns, w) + bar,
          x1: i === columns - 1 ? inner.x1 : -x + at(i + 1, columns, w) - bar,
          y0: j === 0 ? inner.y0 : at(j, rows, h) + bar,
          y1: j === rows - 1 ? inner.y1 : at(j + 1, rows, h) - bar,
        };
        if (opens && opens[0] === i && opens[1] === j) sash(b, pane, parts);
        else glazing(b, pane, bead, FRAME_FACE - 0.0065);
      }
    }
    const glass = within(inner, bead - 0.0005);
    b.pane("glass", "window", glass.x0, glass.x1, glass.y0, glass.y1, GLASS);
  },
};

// A door, seen from the side it opens to: the leaf lies flush with the edge of its frame.
const CASING = 0.075;
/** How much of the frame shows beside the leaf, and how much there is. */
const SHOWN = 0.005;
const JAMB = 0.016;
/** Room around the leaf, and under it. */
const PLAY = 0.003;
const UNDER = 0.007;
/** Rubber in the gap, this far in. */
const SEAL = -0.011;
const LEVER_HEIGHT = 1;

/** Stiles and rails of a panelled leaf, metres. */
const STILE = 0.115;
const BOTTOM_RAIL = 0.22;
/** Heights of the rails between panels, for each number of panels: their middles as a share of the leaf. */
const RAILS: Record<number, number[]> = { 1: [], 2: [0.4], 3: [0.36, 0.68] };

function casing(b: ElementBuilder, x: number, h: number, random: () => number) {
  const trim = b.part("casing", "leaf");
  const shadow = b.p("trim") === 1;
  const jamb: Edges = { x0: -x - JAMB, x1: x + JAMB, y0: 0, y1: h + JAMB };
  const options = { sides: OVERHEAD, step: 0.12, soft: 0.0012, random };
  if (shadow) {
    // Plaster, a dark joint, then the edge of the frame.
    const joint = 0.007;
    frameProfile(b.part("gap", "rubber-black", { cellSize: 0.3 }), jamb, [[0, 0.0005], [0, SEAL], [joint + 0.001, SEAL]], { sides: OVERHEAD, step: 0.8 });
    frameProfile(trim, jamb, [[joint, SEAL - 0.001], [joint, 0], [JAMB, 0], [JAMB, SEAL - 0.001]], options);
    return;
  }
  frameProfile(trim, jamb, [[0, 0], [JAMB, 0], [JAMB, SEAL - 0.001]], options);
  const outer: Edges = { x0: -x - CASING, x1: x + CASING, y0: 0, y1: h + CASING };
  const width = CASING - SHOWN;
  frameProfile(trim, outer, [[0, 0], [0, 0.022], [0.011, 0.022], [0.011, 0.0165], [width, 0.0145], [width, 0]], { ...options, soft: 0.0016 });
}

/** One leaf, flat or with panels. Its edges are eased, and the grain turns where a rail meets a stile. */
function doorLeaf(b: ElementBuilder, { x0, x1, y0, y1 }: Edges, random: () => number) {
  const leaf = b.part("leaf", "leaf");
  const step = 0.09;
  const panels = b.p("panels");
  if (panels === 0) {
    leaf.box([x0, y0, SEAL - 0.002], [x1, y1, 0], { step, bevel: 0.0018, skip: ["-z"], grain: "y" });
    return;
  }
  frameProfile(leaf, { x0, x1, y0, y1 }, [[0, SEAL - 0.002], [0, 0], [0.003, 0]], { step: 0.18, soft: 0.0014, random });
  const face = within({ x0, x1, y0, y1 }, 0.003);
  const stile = Math.min(STILE, (x1 - x0) * 0.22);
  const uv = (): [number, number] => [random() * 7, random() * 7];
  for (const from of [face.x0, x1 - stile]) leaf.quad([from, face.y0, 0], [stile - 0.003, 0, 0], [0, face.y1 - face.y0, 0], { step, uv: uv() });
  // From rail to rail: bottom and top of each.
  const [low, high] = [x0 + stile, x1 - stile];
  const height = y1 - y0;
  const rails = [
    [face.y0, y0 + BOTTOM_RAIL],
    ...RAILS[panels].map((share) => [y0 + height * share - STILE / 2, y0 + height * share + STILE / 2]),
    [y1 - STILE, face.y1],
  ];
  rails.forEach(([bottom, top], i) => {
    leaf.quad([low, bottom, 0], [high - low, 0, 0], [0, top - bottom, 0], { step, turnGrain: true, uv: uv() });
    if (i + 1 === rails.length) return;
    const panel: Edges = { x0: low, x1: high, y0: top, y1: rails[i + 1][0] };
    frameProfile(leaf, panel, [[0, 0], [0, -0.0035], [0.009, -0.0085], [0.012, -0.0085]], { step: 0.18, soft: 0.0008, random });
    const field = within(panel, 0.012);
    leaf.quad([field.x0, field.y0, -0.0085], [field.x1 - field.x0, 0, 0], [0, field.y1 - field.y0, 0], { step, uv: uv() });
  });
}

/** A turned disc on the face of the leaf, with a slanted edge. */
const rosette = (builder: MeshBuilder, x: number, y: number, radius: number, thick: number) =>
  builder.placed(turned([x, y, 0], "x", 90)).lathe([0, 0, 0], [[radius, 0], [radius, thick - 0.0016], [radius - 0.0016, thick], [0, thick]], 20);

/** Lever and thumb turn, or a long pull. `toward` is the way the lever points: 1 right, -1 left. */
function doorHandle(b: ElementBuilder, x: number, toward: number, locks: boolean) {
  const metal = b.part("hardware", "hardware", SMALL);
  if (b.p("handle") === 1) {
    metal.box([x - 0.011, 0.85, 0.036], [x + 0.011, 1.25, 0.05], { step: 0.2, bevel: 0.0024 });
    for (const y of [0.9, 1.2]) metal.box([x - 0.007, y - 0.007, 0], [x + 0.007, y + 0.007, 0.037], { step: 0.2, skip: ["-z", "+z"] });
    return;
  }
  rosette(metal, x, LEVER_HEIGHT, 0.026, 0.008);
  metal.tube(roundCorners([[x, LEVER_HEIGHT, 0.007], [x, LEVER_HEIGHT, 0.05], [x + toward * 0.125, LEVER_HEIGHT, 0.05]], 0.012, 5), 0.0085, { segments: 12 });
  if (!locks) return;
  const y = LEVER_HEIGHT - 0.085;
  rosette(metal, x, y, 0.026, 0.008);
  metal.box([x - 0.0045, y - 0.014, 0.0075], [x + 0.0045, y + 0.014, 0.022], { step: 0.2, bevel: 0.002, skip: ["-z"] });
}

const doorElement: ElementDefinition = {
  kind: "door",
  label: "Door",
  group: "Openings",
  mount: "wall",
  params: [
    length("width", "Width", feet(3), 0.6, 2.4),
    length("height", "Height", feet(8), 1.9, 3.4),
    choice("panels", "Panels", 0, [
      { value: 0, label: "Flat" },
      { value: 1, label: "One" },
      { value: 2, label: "Two" },
      { value: 3, label: "Three" },
    ]),
    choice("trim", "Frame", 0, [
      { value: 0, label: "Casing" },
      { value: 1, label: "Shadow gap" },
    ]),
    choice("handle", "Handle", 0, [
      { value: 0, label: "Lever" },
      { value: 1, label: "Long pull" },
    ]),
    choice("hinges", "Hinges", 0, [
      { value: 0, label: "Left" },
      { value: 1, label: "Right" },
    ]),
  ],
  finishes: [
    { key: "leaf", label: "Door", uses: ["cabinet"], default: "lacquer-white" },
    { key: "hardware", label: "Hardware", uses: ["metal"], default: "metal-black" },
  ],
  size: (p) => ({ width: p.width + 0.16, height: p.height + 0.08, depth: 0.065 }),
  build(b) {
    const w = b.p("width");
    const h = b.p("height");
    const x = w / 2;
    const random = seededRandom(b.element.id);
    b.opening(-x - JAMB, x + JAMB, 0, h + JAMB, false);
    casing(b, x, h, random);

    // Darkness behind the gaps: a seal around the leaf, and what is under it. It keeps the sun out too.
    const dark = b.part("gap", "rubber-black", { cellSize: 0.3 });
    frameProfile(dark, { x0: -x, x1: x, y0: 0, y1: h }, [[-0.001, SEAL], [PLAY + 0.002, SEAL]], { sides: OVERHEAD, step: 0.8 });
    // Where they cross, one lies a hair behind the other.
    const [behind, before] = [SEAL - 0.0004, SEAL + 0.0004];
    dark.quad([-x, 0.0003, 0], [w, 0, 0], [0, 0, behind], { step: 0.4 });
    dark.quad([-x, 0, behind], [w, 0, 0], [0, UNDER + 0.003, 0], { step: 0.4 });

    // Double doors above a width no single leaf is made in.
    const double = w > 1.2;
    if (double) dark.quad([-0.004, 0, before], [0.008, 0, 0], [0, h, 0], { step: 0.8 });
    const leaves: Edges[] = (double ? [[-x + PLAY, -PLAY / 2], [PLAY / 2, x - PLAY]] : [[-x + PLAY, x - PLAY]]).map(([x0, x1]) => ({ x0, x1, y0: UNDER, y1: h - PLAY }));
    leaves.forEach((edges, i) => {
      doorLeaf(b, edges, random);
      const hingesLeft = double ? i === 0 : b.p("hinges") === 0;
      const [hingeAt, lockAt, toward] = hingesLeft ? [edges.x0 - PLAY / 2, edges.x1 - 0.06, -1] : [edges.x1 + PLAY / 2, edges.x0 + 0.06, 1];
      doorHandle(b, lockAt, toward, i === leaves.length - 1);
      const metal = b.part("hardware", "hardware", SMALL);
      // Hinges in a frame without casing are hidden in the wood.
      const hinges = b.p("trim") === 1 ? 0 : h > 2.25 ? 4 : 3;
      for (let k = 0; k < hinges; k += 1) {
        const y = 0.2 + ((h - 0.4) * k) / (hinges - 1);
        metal.cylinder([hingeAt, y - 0.045, 0.0052], 0.0055, 0.09, { segments: 10, step: 1 });
      }
      if (double) return;
      // Latch, and the plate it falls into.
      const [near, far] = hingesLeft ? [x - PLAY - 0.0005, x + 0.0003] : [-x - 0.0003, -x + PLAY + 0.0005];
      metal.box([near, LEVER_HEIGHT - 0.009, SEAL + 0.001], [far, LEVER_HEIGHT + 0.009, -0.004], { step: 0.2 });
      const [plate0, plate1] = hingesLeft ? [x + 0.0002, x + SHOWN - 0.0002] : [-x - SHOWN + 0.0002, -x - 0.0002];
      metal.box([plate0, LEVER_HEIGHT - 0.035, -0.001], [plate1, LEVER_HEIGHT + 0.035, 0.0012], { step: 0.2, skip: ["-z"] });
    });
  },
};

export const OPENINGS: readonly ElementDefinition[] = [windowElement, doorElement];
