/** Baths: vanity, toilet, tub and shower, where water and people have room. */
import { dot2, minus } from "../../plan/geometry";
import type { Face } from "../../scene/shell";
import { clamp, hangArt, hangFree } from "./dressing";
import type { Tools } from "./palette";
import { onFace, onFloor, onWall, type Item } from "./pieces";
import { from, rectangle } from "./shapes";
import type { Site } from "./site";

const VANITY = 0.545;
/** Glass stands just off the baseboard. */
const OFF_BASEBOARD = 0.0165;
/** Standing room in front of a basin, a toilet or a shower. */
const STAND = 0.7;

type Place = { face: Face; u0: number; u1: number };

const free = (site: Site, high: number, depth: number, low = 0.1): Place[] => site.space.faces.flatMap((face) => site.stretches(face, low, high, depth).map(([u0, u1]) => ({ face, u0, u1 })));

/** Whether the first look from a door falls on this wall. */
function seen(site: Site, face: Face, u: number) {
  const at = onFace(face, u).at;
  return Math.max(0, ...site.doorways.map(({ wall, floor, u0, u1 }) => {
    if (floor.length === 0) return 0;
    const door = site.face(wall);
    const to = minus(at, onFace(door, (u0 + u1) / 2).at);
    const far = Math.hypot(...to);
    return far < 0.1 ? 0 : clamp(dot2(to, door.normal) / far, 0, 1);
  }));
}

/** Mirrors look best where people see them from the door. */
function vanity(tools: Tools, widest: number): Item | null {
  const { site, palette, rank } = tools;
  const places = free(site, 2.1, VANITY + STAND)
    .filter(({ u0, u1 }) => u1 - u0 >= 0.62)
    .map((place) => ({ ...place, score: Math.min(widest, place.u1 - place.u0) + seen(site, place.face, (place.u0 + place.u1) / 2) * 0.9 }))
    .sort((one, two) => two.score - one.score);
  const metal = rank === "main" ? palette.metal : "metal-nickel";
  for (const width of [2.1, 1.8, 1.5, 1.2, 0.9, 0.75, 0.6]) {
    if (width > widest) continue;
    for (const { face, u0, u1 } of places) {
      const room = u1 - u0 - width;
      if (room < 0.01) continue;
      // Not in the middle where that would leave two gaps that are good for nothing.
      const ends = [u0 + width / 2 + 0.02, u1 - width / 2 - 0.02];
      const spots = room > 1.1 ? [ends[0], ends[1], (u0 + u1) / 2] : [(u0 + u1) / 2, ...ends];
      for (const u of spots) {
        const item = onWall("vanity", "Vanity", face, u, {
          params: { width, basins: width >= (rank === "main" ? 1.5 : 1.8) ? 2 : 1, basinStyle: 0, faucet: width >= 1.2 ? 1 : 0, floating: 1, mirrorWidth: Math.max(0.5, width - 0.16), mirrorHeight: Math.min(1.1, site.space.height - 1.35), decor: rank === "main" ? 1 : 0 },
          finishes: { cabinet: palette.wood, counter: palette.stone, metal },
        });
        if (site.add({ ...item, main: true })) return item;
      }
    }
  }
  return null;
}

function toilet(tools: Tools): boolean {
  const { site, rank, palette } = tools;
  const places = free(site, 1.1, 0.55 + 0.55)
    .filter(({ u0, u1 }) => u1 - u0 >= 0.8)
    .flatMap(({ face, u0, u1 }) => [u0 + 0.42, u1 - 0.52, (u0 + u1) / 2].map((u) => ({ face, u, score: -seen(site, face, u) })))
    .sort((one, two) => two.score - one.score);
  return !!site.first(places.map(({ face, u }) => onWall("toilet", "Toilet", face, u, { finishes: { metal: rank === "main" ? palette.metal : "metal-nickel" }, params: { offset: 0.0145 } })));
}

/** Tubs from the largest to the smallest, with a filler or without. */
const TUBS = [[1.7, 0.8, 1], [1.5, 0.75, 1], [1.5, 0.72, 0]] as const;
/** How far a filler stands out behind a tub. */
const FILLER = 0.17;

/** A tub along a wall, best under a window. There the filler is on the side of the room, clear of the glass. */
function tub(tools: Tools): boolean {
  const { site, palette, rank } = tools;
  const metal = rank === "main" ? palette.metal : "metal-nickel";
  const under = (face: Face, u: number) => site.holesOn(face.id).some((hole) => hole.window && hole.low > 0.5 && u > hole.u0 - 0.3 && u < hole.u1 + 0.3);
  const places = TUBS.flatMap(([width, depth, filler], i) =>
    free(site, 0.5, FILLER + depth + 0.3)
      .filter(({ u0, u1 }) => u1 - u0 >= width + 0.04)
      .flatMap(({ face, u0, u1 }) => {
        const low = site.holesOn(face.id).filter((hole) => hole.window && hole.low > 0.5).map((hole) => (hole.u0 + hole.u1) / 2);
        const reach = [u0 + width / 2 + 0.03, u1 - width / 2 - 0.03];
        return [...low.map((u) => clamp(u, reach[0], reach[1])), ...reach, (u0 + u1) / 2].map((u) => {
          const window = under(face, u);
          return { face, u, width, depth, filler, window, score: seen(site, face, u) + (window ? 1.5 : 0) - i * 0.8 - (u1 - u0 - width) * 0.1 };
        });
      }),
  ).sort((one, two) => two.score - one.score);
  return !!site.first(
    places.flatMap(({ face, u, width, depth, filler, window }) => {
      const spot = from(onFace(face, u), 0, (filler && !window ? FILLER : 0.02) + depth / 2, window ? 180 : 0);
      // A tray across the tub would stand above the sill of a low window.
      return (rank === "main" && !window ? [1, 0] : [0]).map((board) => onFloor("tub", "Bathtub", spot, { params: { width, depth, height: 0.5, filler, board }, finishes: { metal, board: palette.wood } }));
    }),
  );
}

/** A walk-in shower in a corner, behind a sheet of glass. */
function shower(tools: Tools): boolean {
  const { site, palette, rank } = tools;
  const metal = rank === "main" ? palette.metal : "metal-nickel";
  const { height } = site.space;
  const corners = site.space.faces.flatMap((face) => ([-1, 1] as const).map((side) => ({ face, side })));
  for (const [wide, long] of [[1.15, 1.4], [1, 1.2], [0.9, 1.1], [0.86, 0.95]]) {
    for (const { face, side } of corners) {
      const turn = face.turns[side < 0 ? 0 : 1];
      const half = face.length / 2;
      if (turn === null || Math.abs(turn - 90) > 8 || wide > face.length - 0.02) continue;
      const stretch = site.stretches(face, 0.1, 2.2, long).find(([u0, u1]) => (side < 0 ? u0 < 0.03 - half && u1 > wide - half : u1 > half - 0.03 && u0 < half - wide));
      if (!stretch) continue;
      const wall = onFace(face, side * (half - wide));
      const glass = onFloor("glass-screen", "Shower glass", from(wall, 0, long / 2 + OFF_BASEBOARD, -90), { params: { width: long, height: Math.min(2.13, height - 0.2), fixing: 0, door: 0, rail: 0 }, finishes: { metal } });
      const fittings = onWall("shower", "Shower", face, side * (half - wide / 2) - 0.1, { params: { headHeight: Math.min(2.1, height - 0.2), head: 1, headSize: 0.25, hand: 1, drain: 1, drainWidth: 0.6 }, finishes: { metal } });
      const floor = rectangle(onFace(face), side < 0 ? -half : half - wide, side < 0 ? wide - half : half, 0, long);
      if (!site.isFree(floor) || !site.add(glass, fittings)) continue;
      soapNiche(tools, face, side, long);
      site.keepFree(floor);
      return true;
    }
  }
  return false;
}

/** A place for bottles in the side wall of a shower, where that wall is thick enough. */
function soapNiche({ site, palette }: Tools, face: Face, side: -1 | 1, long: number) {
  const wall = site.wallBeside(face, side);
  if (!wall) return;
  const u = -side * (wall.length / 2 - long * 0.6);
  const behind = site.thickness(wall, u - 0.3, u + 0.3);
  if (behind >= 0.115) site.add(onWall("niche", "Shower niche", wall, u, { params: { width: 0.6, height: 0.36, depth: Math.min(0.12, behind - 0.015), shelves: 0, decor: 2 }, finishes: { interior: palette.stone } }, 1.12));
}

function towels(tools: Tools) {
  const { site, palette, rank } = tools;
  const metal = rank === "main" ? palette.metal : "metal-nickel";
  for (const { face, u0, u1 } of free(site, 1.3, 0.2).filter(({ u0, u1 }) => u1 - u0 > 0.7).sort((one, two) => one.u1 - one.u0 - two.u1 + two.u0)) {
    if (site.add(onWall("towel-bar", "Towel bar", face, (u0 + u1) / 2, { params: { style: 0, width: 0.6 }, finishes: { metal } }, 0.56))) return true;
  }
  return false;
}

/** A mat in front of a tub or a vanity. */
function mats({ site }: Tools) {
  const piece = site.items.find(({ element: { kind } }) => kind === "tub") ?? site.items.find(({ element: { kind } }) => kind === "vanity");
  if (!piece) return;
  // On the side people get in from: a tub under a window has its front to the glass.
  const front = piece.element.kind === "tub" ? (site.ahead(from(piece.spot, 0, 0.02)) > 1 ? 1 : -1) : 1;
  const z = piece.element.kind === "tub" ? piece.element.params.depth / 2 + (front < 0 ? 0.5 : 0.36) : VANITY + 0.34;
  for (const x of piece.element.kind === "tub" ? [0, 0.45, -0.45] : [0]) {
    const spot = from(piece.spot, x, z * front);
    if (site.isOpen(rectangle(spot, -0.42, 0.42, -0.26, 0.26)) && site.add(onFloor("bath-mat", "Bath mat", spot, { params: { stool: 0 } }))) return;
  }
}

/** Smaller than this, a bath has no room to wash in. */
const POWDER = 3.6;
/** Names of rooms with a basin and a toilet only. */
const FOR_GUESTS = /powder|toilet|w\.?c|aseo|half|\b(pwdr?|pdr|lav|lavatory|rest ?room)\b/i;

export function furnishBath(tools: Tools, name: string): "all" | "vanity" | "none" {
  const { site } = tools;
  const { size } = site.space;
  if (size < POWDER || FOR_GUESTS.test(name)) {
    const got = site.best([() => (vanity(tools, 0.9) ? 2 : 0) + (toilet(tools) ? 1 : 0), () => (toilet(tools) ? 1 : 0) + (vanity(tools, 0.9) ? 2 : 0)]);
    hangSmall(tools);
    return got === 3 ? "all" : got === 2 ? "vanity" : "none";
  }
  const widest = size > 11 ? 2.1 : size > 7.5 ? 1.8 : size > 5.5 ? 1.5 : 1.2;
  const add = {
    basin: () => (vanity(tools, widest)?.element.params.width ?? -4) * 0.7 + 2,
    seat: () => (toilet(tools) ? 2.4 : 0),
    tub: () => (tub(tools) ? 2 : 0),
    shower: () => (shower(tools) ? 2.2 : 0),
  };
  const orders: Array<Array<keyof typeof add>> = [["shower", "tub", "basin", "seat"], ["tub", "shower", "basin", "seat"], ["basin", "tub", "seat", "shower"], ["basin", "shower", "seat", "tub"], ["shower", "basin", "seat", "tub"], ["basin", "seat"]];
  site.best(orders.map((order) => () => order.reduce((sum, piece) => sum + add[piece](), 0)));
  const has = (kind: string) => site.items.some(({ element }) => element.kind === kind);
  towels(tools);
  mats(tools);
  if (size > 9) hangFree(tools, 1, 0.9);
  return !has("vanity") ? "none" : has("tub") || has("shower") ? "all" : "vanity";
}

/** One small picture, for a room with little wall. */
function hangSmall(tools: Tools) {
  const { site } = tools;
  const walls = free(site, 2, 0.1, 0.9).filter(({ u0, u1 }) => u1 - u0 > 0.6).sort((one, two) => two.u1 - two.u0 - one.u1 + one.u0);
  for (const { face, u0, u1 } of walls) if (hangArt(tools, face, (u0 + u1) / 2, clamp((u1 - u0) * 0.5, 0.45, 0.8), 0.9)) return;
}
