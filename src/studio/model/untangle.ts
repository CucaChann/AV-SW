/**
 * A wall that moves pushes what stands at it into other pieces and into doorways.
 * Each of those goes to the nearest place where it is clear of everything again,
 * with what belongs to it, and storage gets shorter where there is less wall now.
 */
import { onFace, type Solid } from "../layout/furnish/pieces";
import { gapBetween, middleOf, rectangle, type Shape } from "../layout/furnish/shapes";
import { holesOf, standsWell, type Hole } from "../layout/furnish/site";
import { along, boundsOf, dot2, type Bounds } from "../plan/geometry";
import type { Point } from "../plan/types";
import { doorwaysOf, type Doorway } from "../scene/doorways";
import { getElementDefinition } from "../scene/elements";
import { paramValue } from "../scene/elements/builder";
import { faceOf } from "../scene/frames";
import { roomOf } from "../scene/roomOf";
import { isIn, openSpace } from "../scene/shell";
import { elementSize, holdPiece } from "./placement";
import { bodiesOf, itemOf, type PieceSet } from "./sets";
import type { Element, Room } from "./types";

/** Two pieces that nearly touch are still beside each other, metres. */
const APART = 0.004;
/** What a wall pushes along stops this far from it: clear of the baseboard, which is a little thinner. */
const OFF_WALL = 0.02;
const BASEBOARD = 0.016;
/** What is closer than it was by less than this didn't move. */
const SLACK = 0.002;
/** People walk over what isn't higher than a rug. */
const RUG = 0.02;
/** Farther than this nothing is in the way. */
const NEAR = 0.1;
/** In front of a window, this deep, nothing is taller than its sill. */
const BEFORE_WINDOW = 0.6;
/** What covers less of a window than this only covers its edge. */
const WINDOW_EDGE = 0.1;
/** Under a door nothing is higher. */
const DOOR_HEAD = 2.05;
/** So far into the floor before a door no leaf reaches, and people still get by. */
const AT_EDGE = 0.04;
/** Places are looked for in steps, up to so far away; what belongs to other pieces stays closer to them. */
const STEP = 0.02;
const FARTHEST = 1.2;
const FROM_SET = 0.3;
/** A piece would rather go a little farther than get shorter. */
const RATHER_MOVE = 1.5;

/** Built to measure: these get shorter, or less deep, where there is less room. */
const TO_MEASURE = new Set(["bookcase", "closet", "kitchen", "floating-shelves", "feature-panel", "headboard", "drapery"]);
/** Nothing but these is where the water of a shower falls: to each side of its fittings, out from the wall, and up to the head, metres. */
const IN_SHOWER = new Set(["shower", "glass-screen", "niche"]);
const SHOWER = { side: 0.35, depth: 0.85, height: 1.9 };

type Body = { element: Element; solids: Solid[]; base: Shape | null; wet: Shape | null; box: Bounds };

/** What a piece has to keep clear of in a home: the other pieces, the walls, the ways through its doors and the light of its windows. */
export class Surroundings {
  private readonly bodies = new Map<string, Body>();
  private readonly doorways: Doorway[];
  private readonly windows: Array<{ hole: Hole; strip: Shape }>;
  private readonly glass: Set<string>;

  constructor(
    readonly room: Room,
    openings: readonly Element[],
    pieces: Iterable<Element>,
  ) {
    this.doorways = doorwaysOf({ room, elements: [...openings] }).filter(({ floor }) => floor.length > 0);
    this.glass = new Set(openings.filter(({ kind }) => kind === "window").map(({ id }) => id));
    this.windows = holesOf(room, openings).filter(({ window }) => window).map((hole) => ({ hole, strip: rectangle(onFace(faceOf(room, hole.wall)), hole.u0, hole.u1, 0, BEFORE_WINDOW) }));
    for (const piece of pieces) this.put(piece);
  }

  put(piece: Element) {
    const body = this.bodyOf(piece);
    if (body) this.bodies.set(piece.id, body);
  }

  private bodyOf(element: Element): Body | null {
    const item = itemOf(this.room, element);
    if (!item) return null;
    const solids = bodiesOf(item);
    const wet = element.kind === "shower" ? rectangle(item.spot, -SHOWER.side, SHOWER.side, 0, SHOWER.depth) : null;
    return { element, solids, base: item.base, wet, box: boundsOf([...solids.flatMap(({ shape }) => shape), ...(item.base ?? []), ...(wet ?? [])]) };
  }

  /** The floor that a piece takes up, square metres, seen from above. */
  areaOf(id: string): number {
    const box = this.bodies.get(id)?.box;
    return box ? (box.right - box.left) * (box.bottom - box.top) : 0;
  }

  /** How far a piece is from each thing near it, metres; below zero where it reaches into it. `moved` are others in their next places. */
  gaps(piece: Element, moved: ReadonlyMap<string, Element> = new Map()): Map<string, number> {
    const found = new Map<string, number>();
    const own = this.bodyOf(piece);
    if (!own) return found;
    const note = (what: string, gap: number) => {
      if (gap < (found.get(what) ?? NEAR)) found.set(what, gap);
    };
    const around = openSpace(this.room, roomOf(this.room, piece));
    const here = new Set(around.map(({ id }) => id));
    const faces = around.flatMap(({ faces }) => faces);
    const [rug, drapery] = [piece.kind === "rug", piece.kind === "drapery"];
    if (!around.some((space) => isIn(space, middleOf(own.solids[0].shape)))) note("walls", -1);
    for (const { shape, low, high } of own.solids) {
      for (const { id, a, b } of faces) if (id !== piece.wall) note("walls", gapBetween(shape, [a, b]));
      for (const { id, spaceId, floor, swing } of this.doorways) {
        if (!here.has(spaceId) || (drapery && this.glass.has(id))) continue;
        // People walk over a rug, but the leaf of a door would catch on it.
        const free = rug ? swing : low < DOOR_HEAD ? floor : [];
        if (free.length > 0) note(`door ${id} ${spaceId}`, gapBetween(shape, free));
      }
      if (!rug && !drapery) {
        for (const { hole, strip } of this.windows) if (faces.some(({ id }) => id === hole.wall) && high > hole.low + SLACK && low < hole.high) note(`window ${hole.id}`, gapBetween(shape, strip));
      }
    }
    for (const [id, standing] of this.bodies) {
      const other = id === piece.id ? null : moved.has(id) ? this.bodyOf(moved.get(id)!) : standing;
      if (!other || isApart(own.box, other.box)) continue;
      note(rug === (other.element.kind === "rug") ? id : `rug ${id}`, between(own, other));
    }
    return found;
  }

  /** The same for a piece where it stands in this home. */
  gapsOf(id: string): Map<string, number> {
    const body = this.bodies.get(id);
    return body ? this.gaps(body.element) : new Map();
  }
}

const isApart = (one: Bounds, two: Bounds) => one.left > two.right + NEAR || two.left > one.right + NEAR || one.top > two.bottom + NEAR || two.top > one.bottom + NEAR;

/** Distance between two pieces where they are at the same height. */
function between(one: Body, two: Body): number {
  const [rug, other] = one.element.kind === "rug" ? [one, two] : [two, one];
  if (rug.element.kind === "rug" && other.element.kind !== "rug" && other.base) return standsWell(other.base, rug.base!) ? NEAR : -STEP;
  let least = NEAR;
  for (const a of one.solids) for (const b of two.solids) if (a.low < b.high - SLACK && a.high > b.low + SLACK) least = Math.min(least, gapBetween(a.shape, b.shape));
  for (const [{ wet }, { element, solids }] of [[one, two], [two, one]]) {
    if (wet && !IN_SHOWER.has(element.kind)) for (const { shape, low, high } of solids) if (low < SHOWER.height && high > RUG) least = Math.min(least, gapBetween(shape, wet));
  }
  return least;
}

/** What a piece is in the way of, and how far it is from it: below zero inside. */
type Reason = [what: string, gap: number];

/** What a piece is in the way of now, and wasn't before. */
function newlyInTheWay(was: ReadonlyMap<string, number>, now: ReadonlyMap<string, number>): Reason[] {
  const needed = (what: string) => (what === "walls" ? BASEBOARD : /^(door|window) /.test(what) ? 0 : APART);
  return [...now].filter(([what, gap]) => gap < Math.min(needed(what), was.get(what) ?? Infinity) - SLACK);
}

/** Where there is no other place, something may stand before a window, half on a rug, or at the very edge of the way through a door. */
const isFirm = ([what, gap]: Reason) => !/^(window|rug) /.test(what) && !(what.startsWith("door ") && gap > -AT_EDGE);

/** But it is told when it hides a window that was free until now, and not only the edge of it. */
const hides = ([what, gap]: Reason, was: ReadonlyMap<string, number>) => what.startsWith("window ") && gap < -WINDOW_EDGE && (was.get(what) ?? 0) > -WINDOW_EDGE;

/** What makes way first: loose pieces, then what is built to measure. */
const rank = ({ wall, kind }: Element) => (!wall ? 0 : TO_MEASURE.has(kind) ? 1 : 2);

/** The pieces that don't fit any more: without them nothing would stand in a wall, in a doorway, before a window or in another piece, unless it did before. */
export function misfits(was: Surroundings, now: Surroundings, pieces: readonly Element[]): Element[] {
  const isPiece = new Set(pieces.map(({ id }) => id));
  const stuck = pieces
    .map((piece) => {
      const then = was.gapsOf(piece.id);
      const reasons = newlyInTheWay(then, now.gapsOf(piece.id)).filter((reason) => isFirm(reason) || hides(reason, then));
      return { piece, reasons: reasons.map(([what]) => what) };
    })
    .filter(({ reasons }) => reasons.length > 0)
    .sort((one, two) => rank(one.piece) - rank(two.piece) || now.areaOf(one.piece.id) - now.areaOf(two.piece.id));
  const out = new Set(stuck.filter(({ reasons }) => reasons.some((what) => !isPiece.has(what))).map(({ piece }) => piece.id));
  // One of two that stand in each other is enough.
  for (const { piece, reasons } of stuck) if (reasons.some((what) => isPiece.has(what) && !out.has(what))) out.add(piece.id);
  return pieces.filter(({ id }) => out.has(id));
}

const AROUND: Point[] = [[1, 0], [0, 1], [-1, 0], [0, -1], [0.7071, 0.7071], [-0.7071, 0.7071], [-0.7071, -0.7071], [0.7071, -0.7071]];

/** A piece moved on the floor, or along its wall. */
function shifted(room: Room, piece: Element, [x, z]: Point): Element {
  return piece.wall ? { ...piece, along: piece.along + dot2([x, z], faceOf(room, piece.wall).right) } : { ...piece, x: piece.x + x, z: piece.z + z };
}

/** The same piece with all of it in its room, clear of the baseboard. */
export function heldIn(room: Room, piece: Element): Element {
  if (piece.wall || piece.ceiling) return holdPiece(room, piece);
  const { width, height, depth } = elementSize(piece, room);
  return holdPiece(room, piece, { width: width + OFF_WALL * 2, height, depth: depth + OFF_WALL * 2 });
}

/** Whether no wall is between two places for a piece. */
const isInReach = (room: Room, from: Element, to: Element) => openSpace(room, roomOf(room, from)).includes(roomOf(room, to));

/** A piece that is built to measure, so much shorter on one side or both, or less deep. */
function shorter(piece: Element, by: number): Element[] {
  const definition = getElementDefinition(piece.kind);
  if (by <= 0 || !piece.wall || !definition || !TO_MEASURE.has(piece.kind)) return [];
  const p = (key: string) => paramValue(definition, piece, key);
  const less = (key: string, least: number): Element[] => {
    const spec = definition.params.find((param) => param.key === key);
    const size = spec ? p(key) - by : 0;
    return spec && size >= Math.max(spec.min, least) ? [{ ...piece, params: { ...piece.params, [key]: size } }] : [];
  };
  // A headboard keeps the nightstands that hang on it, and nothing gets much shorter than half.
  const least = piece.kind === "headboard" && p("nightstands") ? p("bed") + 0.7 : p("width") * 0.4;
  return [...less("width", least).flatMap((next) => [1, -1, 0].map((side) => ({ ...next, along: next.along + (side * by) / 2 }))), ...less("depth", 0)];
}

/**
 * New places for what is in the way after walls changed. `places` has every piece
 * that stands or hangs by itself: where it was in the room `before`, and where it
 * is now. What was in the way all along may stay there.
 */
export function untangle(was: Surroundings, now: Surroundings, before: Room, places: ReadonlyMap<Element, Element>, sets: readonly PieceSet[]): Map<Element, Element> {
  const next = new Map(places);
  const { room } = now;
  const gapsThen = new Map([...places.keys()].map((piece) => [piece, was.gapsOf(piece.id)]));
  const setOf = new Map(sets.flatMap((set) => set.pieces.map((piece) => [piece, set] as const)));
  const wrong = (piece: Element, place: Element, moved?: ReadonlyMap<string, Element>) => newlyInTheWay(gapsThen.get(piece)!, now.gaps(place, moved));
  /** What stands against a wall moves along it, and the rest any way. */
  const waysFrom = (piece: Element): Point[] => {
    const { leader = null, walls = [] } = setOf.get(piece) ?? {};
    const held = next.get(piece)!.wall ?? (leader && next.get(leader)!.wall);
    const wall = held ? faceOf(room, held) : walls.length === 1 ? walls[0] : null;
    return wall ? [1, -1].map((sign) => along([0, 0], wall.right, sign)) : AROUND;
  };
  /** The set as it stood, around the piece that leads it or the one in question. */
  const together = (piece: Element): Array<[Element, Element]> => {
    const set = setOf.get(piece);
    if (!set || set.pieces.length < 2) return [];
    const lead = set.leader ?? piece;
    const held = next.get(lead)!;
    const [x, z] = offsetOf(before, room, lead, held);
    return set.pieces.map((one) => {
      const place = next.get(one)!;
      if (!one.wall) return [one, { ...place, x: one.x + x, z: one.z + z }];
      return [one, one.wall === lead.wall && place.wall === held.wall ? { ...place, along: held.along + one.along - lead.along } : place];
    });
  };
  /** A chair can step aside from its table, and a nightstand from its bed, but not the other way round. */
  const stepsAside = (piece: Element) => {
    const { pieces = [] } = setOf.get(piece) ?? {};
    const larger = pieces.some((one) => one.kind !== "rug" && now.areaOf(one.id) > now.areaOf(piece.id) * 1.01);
    return pieces.length < 2 || (!piece.wall && larger);
  };
  function* waysOut(piece: Element, firm: boolean): Generator<Array<[Element, Element]>> {
    const place = next.get(piece)!;
    const set = together(piece);
    const own = set.find(([one]) => one === piece)?.[1] ?? place;
    const ways = waysFrom(piece);
    const nearby = stepsAside(piece) ? (set.length > 0 ? FROM_SET : FARTHEST) : -1;
    /** The whole set, each of it held in its room: those that come to a wall stay there, and the others close up. */
    const moved = (by: Point, cut?: Element) => set.map(([one, at]): [Element, Element] => [one, cut && one === piece ? cut : heldIn(room, shifted(room, at, by))]);
    for (let step = 0; step * STEP <= FARTHEST; step += 1) {
      const far = step * STEP;
      const by = (direction: Point) => along([0, 0], direction, far);
      if (far <= nearby) for (const d of ways) yield [[piece, shifted(room, place, by(d))]];
      if (set.length > 0) for (const d of ways) yield moved(by(d));
      // For the light of a window alone nobody builds a smaller bookcase.
      if (firm) for (const cut of shorter(own, far / RATHER_MOVE)) yield set.length > 0 ? moved(along([0, 0], faceOf(room, cut.wall!).right, cut.along - own.along), cut) : [[piece, cut]];
    }
  }
  /** The nearest places with nothing in the way. Without one, the nearest where nothing stands in anything. */
  const wayOut = (piece: Element, firm: boolean): Array<[Element, Element]> | null => {
    let nearly: Array<[Element, Element]> | null = null;
    for (const places of waysOut(piece, firm)) {
      const moved = new Map(places.map(([, place]) => [place.id, place]));
      let clear = true;
      const fits = places.every(([one, place]) => {
        if (!isInReach(room, next.get(one)!, place)) return false;
        const reasons = wrong(one, place, moved);
        clear &&= reasons.length === 0;
        return !reasons.some(isFirm);
      });
      if (fits && clear) return places;
      if (fits && firm) nearly ??= places;
    }
    return nearly;
  };
  // One that goes can make way for another.
  for (let round = 0; round < 2; round += 1) {
    const inTheWay = [...next.keys()].filter((piece) => wrong(piece, next.get(piece)!).length > 0).sort((one, two) => rank(one) - rank(two));
    if (inTheWay.length === 0) break;
    for (const piece of inTheWay) {
      const reasons = wrong(piece, next.get(piece)!);
      for (const [one, place] of (reasons.length > 0 && wayOut(piece, reasons.some(isFirm))) || []) {
        next.set(one, place);
        now.put(place);
      }
    }
  }
  return next;
}

/** How far a piece went on the floor. Nothing for one that hangs on another side of its room now: what stood around it stays. */
export function offsetOf(before: Room, room: Room, was: Element, now: Element): Point {
  if (was.wall && now.wall && dot2(faceOf(before, was.wall).normal, faceOf(room, now.wall).normal) < 0.99) return [0, 0];
  const at = (of: Room, { wall, along: u, x, z }: Element): Point => (wall ? onFace(faceOf(of, wall), u).at : [x, z]);
  const [from, to] = [at(before, was), at(room, now)];
  return [to[0] - from[0], to[1] - from[1]];
}
