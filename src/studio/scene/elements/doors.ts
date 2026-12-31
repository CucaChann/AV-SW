/** Doors and open passages. */
import type { Vec3 } from "../../model/types";
import { feet } from "../../model/units";
import { roundCorners, turned, type Frame, type MeshBuilder } from "../meshBuilder";
import { frameProfile, within, type Edges, type Profile, type Side } from "../moulding";
import type { Beyond } from "../shell";
import { choice, length, seededRandom, type ElementBuilder, type ElementDefinition } from "./builder";

/** Everything but the bottom, where the floor is. */
const OVERHEAD: readonly Side[] = ["right", "top", "left"];
/** Small parts: too thin to throw a shadow that the light calculation could show. */
const SMALL = { cellSize: 0.3, occludes: false } as const;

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
/** How deep in its frame a door sits that opens away from the room. */
const SET_BACK = 0.055;
/** Heights of the rails between panels, for each number of panels: their middles as a share of the leaf. */
const RAILS: Record<number, number[]> = { 1: [], 2: [0.4], 3: [0.36, 0.68] };

/** Edge of a frame against the plaster: a dark joint, or a casing over it. `rest` is how the frame goes on behind its front. */
function trimmed(trim: MeshBuilder, gap: () => MeshBuilder, x: number, h: number, shadow: boolean, rest: Profile, random: () => number) {
  const jamb = jambOf(x, h);
  const options = { sides: OVERHEAD, step: 0.12, soft: 0.0012, random };
  if (shadow) {
    // Plaster, a dark joint, then the edge of the frame.
    const joint = 0.007;
    frameProfile(gap(), jamb, [[0, 0.0005], [0, SEAL], [joint + 0.001, SEAL]], { sides: OVERHEAD, step: 0.8 });
    frameProfile(trim, jamb, [[joint, SEAL - 0.001], [joint, 0], [JAMB, 0], ...rest], options);
    return;
  }
  frameProfile(trim, jamb, [[0, 0], [JAMB, 0], ...rest], options);
  const outer: Edges = { x0: -x - CASING, x1: x + CASING, y0: 0, y1: h + CASING };
  const width = CASING - SHOWN;
  frameProfile(trim, outer, [[0, 0], [0, 0.022], [0.011, 0.022], [0.011, 0.0165], [width, 0.0145], [width, 0]], { ...options, soft: 0.0016 });
}

const jambOf = (x: number, h: number): Edges => ({ x0: -x - JAMB, x1: x + JAMB, y0: 0, y1: h + JAMB });

/** One face of a leaf, flat or with panels, and its edges to `depth`. They are eased, and the grain turns where a rail meets a stile. */
function leafFace(leaf: MeshBuilder, { x0, x1, y0, y1 }: Edges, panels: number, depth: number, random: () => number) {
  const step = 0.09;
  if (panels === 0) {
    leaf.box([x0, y0, -depth], [x1, y1, 0], { step, bevel: 0.0018, skip: ["-z"], grain: "y" });
    return;
  }
  frameProfile(leaf, { x0, x1, y0, y1 }, [[0, -depth], [0, 0], [0.003, 0]], { step: 0.18, soft: 0.0014, random });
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
function doorHandle(metal: MeshBuilder, x: number, toward: number, pull: boolean, locks: boolean) {
  if (pull) {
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
    choice("leaves", "Leaves", 0, [
      { value: 0, label: "By width" },
      { value: 1, label: "One" },
      { value: 2, label: "Two" },
    ]),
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
    // The door between two rooms hangs on the wall of the one it opens to.
    {
      ...choice("outward", "Opens", 0, [
        { value: 0, label: "Inward" },
        { value: 1, label: "Outward" },
      ]),
      betweenRooms: false,
    },
    // Degrees. A door that leads outdoors stays closed.
    {
      ...choice("open", "Stands", 0, [
        { value: 0, label: "Closed" },
        { value: 30, label: "Ajar" },
        { value: 86, label: "Open" },
      ]),
      betweenRooms: true,
    },
  ],
  finishes: [
    { key: "leaf", label: "Door", uses: ["cabinet"], default: "lacquer-white" },
    { key: "hardware", label: "Hardware", uses: ["metal"], default: "metal-black" },
  ],
  size: (p) => ({ width: p.width + 0.16, height: p.height + 0.08, depth: 0.065 }),
  build(b) {
    const x = b.p("width") / 2;
    const h = b.p("height");
    const next = b.opening(-x - JAMB, x + JAMB, 0, h + JAMB, false);
    if (next) doorBetweenRooms(b, next, x, h);
    else closedDoor(b, x, h);
  },
};

/** The leaves of a door in its closed place. */
function leavesOf(b: ElementBuilder, x: number, h: number): Array<{ edges: Edges; hingesLeft: boolean; hingeAt: number; lockAt: number; toward: number; locks: boolean }> {
  const double = isDouble(b);
  const spans = double ? [[-x + PLAY, -PLAY / 2], [PLAY / 2, x - PLAY]] : [[-x + PLAY, x - PLAY]];
  return spans.map(([x0, x1], i) => {
    const hingesLeft = double ? i === 0 : b.p("hinges") === 0;
    const [hingeAt, lockAt, toward] = hingesLeft ? [x0 - PLAY / 2, x1 - 0.06, -1] : [x1 + PLAY / 2, x0 + 0.06, 1];
    return { edges: { x0, x1, y0: UNDER, y1: h - PLAY }, hingesLeft, hingeAt, lockAt, toward, locks: i === spans.length - 1 };
  });
}

/** One leaf or two. Left to itself, two above a width no single leaf is made in. */
const isDouble = (b: ElementBuilder) => (b.p("leaves") === 0 ? b.p("width") > 1.2 : b.p("leaves") === 2);

/** Hinges, and the plate that the latch falls into. */
function frameHardware(b: ElementBuilder, { hingesLeft, hingeAt }: { hingesLeft: boolean; hingeAt: number }, x: number, h: number) {
  const metal = b.part("hardware", "hardware", SMALL);
  // Hinges in a frame without casing are hidden in the wood.
  const hinges = b.p("trim") === 1 ? 0 : h > 2.25 ? 4 : 3;
  for (let k = 0; k < hinges; k += 1) {
    const y = 0.2 + ((h - 0.4) * k) / (hinges - 1);
    metal.cylinder([hingeAt, y - 0.045, KNUCKLE], 0.0055, 0.09, { segments: 10, step: 1 });
  }
  if (isDouble(b)) return;
  const [plate0, plate1] = hingesLeft ? [x + 0.0002, x + SHOWN - 0.0002] : [-x - SHOWN + 0.0002, -x - 0.0002];
  metal.box([plate0, LEVER_HEIGHT - 0.035, -0.001], [plate1, LEVER_HEIGHT + 0.035, 0.0012], { step: 0.2, skip: ["-z"] });
}

/** A door with nothing to see behind it: only its front is made. */
function closedDoor(b: ElementBuilder, x: number, h: number) {
  const w = x * 2;
  const random = seededRandom(b.element.id);
  const small = { cellSize: 0.3 };
  // One that opens outward closes from behind against a strip in the frame.
  const back = b.p("outward") === 1 ? SET_BACK : 0;
  const deeper = (part: MeshBuilder) => (back > 0 ? part.placed(turned([0, 0, -back], "y", 0)) : part);
  trimmed(b.part("casing", "leaf"), () => b.part("gap", "rubber-black", small), x, h, b.p("trim") === 1, [[JAMB, SEAL - back - 0.001]], random);

  // Darkness behind the gaps: a seal around the leaf, and what is under it. It keeps the sun out too.
  const dark = deeper(b.part("gap", "rubber-black", small));
  frameProfile(dark, { x0: -x, x1: x, y0: 0, y1: h }, [[-0.001, SEAL], [PLAY + 0.002, SEAL]], { sides: OVERHEAD, step: 0.8 });
  // Where they cross, one lies a hair behind the other.
  const [behind, before] = [SEAL - 0.0004, SEAL + 0.0004];
  dark.quad([-x, 0.0003, 0], [w, 0, 0], [0, 0, behind], { step: 0.4 });
  dark.quad([-x, 0, behind], [w, 0, 0], [0, UNDER + 0.003, 0], { step: 0.4 });
  if (isDouble(b)) dark.quad([-0.004, 0, before], [0.008, 0, 0], [0, h, 0], { step: 0.8 });

  if (back > 0) {
    const [front, behindIt] = [0.028 - back, 0.0005 - back];
    frameProfile(b.part("stop", "leaf", small), jambOf(x, h), [[JAMB, front], [JAMB + 0.011, front], [JAMB + 0.011, behindIt], [JAMB, behindIt]], { sides: OVERHEAD, step: 0.3, soft: 0.001 });
    b.part("threshold", "hardware", small).box([-x, 0, SEAL - back], [x, 0.006, 0.004], { step: 0.3, bevel: 0.002, skip: ["-y"] });
  }

  const metal = b.part("hardware", "hardware", SMALL);
  for (const leaf of leavesOf(b, x, h)) {
    const { edges, hingesLeft, lockAt, toward, locks } = leaf;
    leafFace(deeper(b.part("leaf", "leaf")), edges, b.p("panels"), 0.002 - SEAL, random);
    doorHandle(deeper(metal), lockAt, toward, b.p("handle") === 1, locks);
    // Its hinges are outside, and the latch is behind the strip.
    if (back > 0) continue;
    frameHardware(b, leaf, x, h);
    if (isDouble(b)) continue;
    const [near, far] = hingesLeft ? [x - PLAY - 0.0005, x + 0.0003] : [-x - 0.0003, -x + PLAY + 0.0005];
    metal.box([near, LEVER_HEIGHT - 0.009, SEAL + 0.001], [far, LEVER_HEIGHT + 0.009, -0.004], { step: 0.2 });
  }
}

/** The face of the wall in the next room, seen from there. */
const farSide = (depth: number): Frame => ({ origin: [0, 0, -depth], x: [-1, 0, 0], y: [0, 1, 0], z: [0, 0, -1] });

/** A frame through the wall, with its trim on both sides. Each side goes with its own wall when that is hidden. */
function frameThrough(b: ElementBuilder, { depth, walls }: Beyond, x: number, h: number, shadow: boolean, random: () => number) {
  const sides = [
    { name: "casing", gap: "gap", place: (part: MeshBuilder) => part, options: {} },
    { name: "casing-beyond", gap: "gap-beyond", place: (part: MeshBuilder) => part.placed(farSide(depth)), options: { hideBehind: walls[0].face.id } },
  ];
  for (const { name, gap, place, options } of sides) {
    // Each half of the frame reaches to the middle of the wall.
    trimmed(place(b.part(name, "leaf", options)), () => place(b.part(gap, "rubber-black", { cellSize: 0.3, ...options })), x, h, shadow, [[JAMB, -depth / 2]], random);
  }
}

/** Real thickness of a leaf. Only a door that can be seen from both sides has it. */
const LEAF = 0.044;
/** Middle of a hinge, in front of the leaf. */
const KNUCKLE = 0.0052;

/** A door between two rooms: a frame through the wall, and leaves with two faces that can stand open. */
function doorBetweenRooms(b: ElementBuilder, next: Beyond, x: number, h: number) {
  const random = seededRandom(b.element.id);
  // It belongs to both rooms, so it stays when the wall of one is hidden.
  const both = { hideBehind: undefined };
  frameThrough(b, next, x, h, b.p("trim") === 1, random);
  // The strip that the closed leaf comes to rest on.
  const [front, back] = [-LEAF - 0.002, Math.max(-LEAF - 0.034, -next.depth + 0.012)];
  if (front - back > 0.008) frameProfile(b.part("stop", "leaf", { ...both, cellSize: 0.3 }), jambOf(x, h), [[JAMB, front], [JAMB + 0.011, front], [JAMB + 0.011, back], [JAMB, back]], { sides: OVERHEAD, step: 0.3, soft: 0.001 });

  const [wood, metal] = [b.part("leaf", "leaf", both), b.part("hardware", "hardware", { ...SMALL, ...both })];
  for (const leaf of leavesOf(b, x, h)) {
    const { edges, hingesLeft, hingeAt, lockAt, toward, locks } = leaf;
    frameHardware(b, leaf, x, h);
    const swing = turned([0, 0, 0], "y", hingesLeft ? -b.p("open") : b.p("open"));
    // Turned about the hinges and not about the middle of the door.
    const pivot: Vec3 = [hingeAt, 0, KNUCKLE];
    swing.origin = pivot.map((value, i) => value - swing.x[i] * pivot[0] - swing.z[i] * pivot[2]) as Vec3;
    const faces: Array<[Frame | null, Edges, number, number]> = [
      [null, edges, lockAt, toward],
      [farSide(LEAF), { ...edges, x0: -edges.x1, x1: -edges.x0 }, -lockAt, -toward],
    ];
    for (const [side, around, lock, way] of faces) {
      const on = (part: MeshBuilder) => (side ? part.placed(swing).placed(side) : part.placed(swing));
      leafFace(on(wood), around, b.p("panels"), LEAF / 2, random);
      doorHandle(on(metal), lock, way, b.p("handle") === 1, locks);
    }
    // The plate around the latch, in the edge of the leaf.
    const edge = hingesLeft ? edges.x1 : edges.x0;
    metal.placed(swing).box([edge - 0.0012, LEVER_HEIGHT - 0.0285, -LEAF / 2 - 0.0125], [edge + 0.0012, LEVER_HEIGHT + 0.0285, -LEAF / 2 + 0.0125], { step: 0.2 });
  }
}

const passageElement: ElementDefinition = {
  kind: "passage",
  label: "Open passage",
  group: "Openings",
  mount: "wall",
  betweenRooms: true,
  params: [
    length("width", "Width", feet(3), 0.6, 7),
    length("height", "Height", feet(7), 1.9, 4),
    choice("trim", "Edge", 0, [
      { value: 0, label: "Casing" },
      { value: 1, label: "Shadow gap" },
      { value: 2, label: "Plaster" },
    ]),
  ],
  finishes: [
    { key: "leaf", label: "Frame", uses: ["cabinet"], default: "lacquer-white" },
    { key: "plaster", label: "Plaster", uses: ["wall"], default: "plaster-smooth" },
  ],
  size: (p) => ({ width: p.width + 0.16, height: p.height + 0.08, depth: 0.03 }),
  build(b) {
    const x = b.p("width") / 2;
    const h = b.p("height");
    const random = seededRandom(b.element.id);
    const framed = b.p("trim") !== 2 && b.behind(-x - JAMB, x + JAMB);
    if (framed) {
      b.opening(-x - JAMB, x + JAMB, 0, h + JAMB, false);
      frameThrough(b, framed, x, h, b.p("trim") === 1, random);
      return;
    }
    const next = b.behind(-x, x);
    // Leading nowhere, it is a niche.
    if (next) b.opening(-x, x, 0, h, false);
    else b.recess(-x, x, 0, h);
    const depth = next?.depth ?? BLIND;
    const lining = b.part("lining", "plaster", { hideBehind: next ? undefined : b.element.wall ?? undefined });
    // The bead that keeps a plaster corner straight stands out by less than a millimetre.
    const bead: Profile = [[0, 0], [0.002, 0.0008], [0.004, 0.0008], [0.004, -depth - (next ? 0.0008 : 0)], ...(next ? ([[0.002, -depth - 0.0008], [0, -depth]] as const) : [])];
    frameProfile(lining, { x0: -x - 0.003, x1: x + 0.003, y0: 0, y1: h + 0.003 }, bead, { sides: OVERHEAD, step: 0.07, soft: 0.0008 });
    if (!next) lining.quad([-x, 0, -depth], [x * 2, 0, 0], [0, h, 0], { step: 0.07 });
  },
};

/** How deep an opening looks that has no room behind it. */
const BLIND = 0.12;

export const DOORS: readonly ElementDefinition[] = [doorElement, passageElement];
