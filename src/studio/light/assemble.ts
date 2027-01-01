/**
 * Turns a design into light sources for the solver, grouped in layers.
 *
 * A layer is everything that dims and changes color together: one control zone,
 * split by color temperature when a zone mixes products. Moving a dimmer then
 * only changes how layers are added up, so scenes switch instantly.
 */
import { barOf, BEFORE_LENS, ceilingRingOf, cylinderOf, gapOf, globeOf, headOf, KNUCKLE, middleOfRow, panelOf, PLATE, ringOf, rowOf, seatOf, SET_BACK, shortestDrop, TRACK, tubeOf } from "../catalog/bodies";
import { canLean, FORMS, isHangingLine, isTube } from "../catalog/forms";
import type { Catalog, ColorMode } from "../catalog/types";
import { resolveProduct, type ResolvedProduct } from "../catalog/resolve";
import { daylightOf, type Daylight } from "../daylight/daylight";
import { BANDS, bandShare, throughGlass, type Band } from "../daylight/sky";
import { atHeight, cablesOf, lowEnough, type Cable } from "../model/hanging";
import { CHANNEL_LIFT } from "../model/placement";
import type { Fixture, LightingScene, LinearRun, Room, StudioDocument, Vec3, WallId } from "../model/types";
import { cctToRgb, hexToLinear, luminanceOf, rgbToCct, tintUnder, unitLuminance, type Rgb } from "../photometry/color";
import { buildTable, sampleTable, tubeTable } from "../photometry/distribution";
import { DAYLIGHT_DEPTH } from "../scene/elements/openings";
import { faceOf, glassHeading, headingOf, headingToVector, nearestWall, wallFrame, wallNormal } from "../scene/frames";
import { toWorld } from "../scene/meshBuilder";
import type { LightSlot, Opening, SceneGeometry } from "../scene/types";
import { cross, normalize, perpendicular, type Light, type SunPane } from "./lights";
import type { LayerMix } from "./solver";

export type PlacedFixture = {
  fixture: Fixture;
  product: ResolvedProduct;
  /** Where light leaves the fixture. */
  position: Vec3;
  axis: Vec3;
  front: Vec3;
  layer: number;
  /** Ends of the glowing part of a bar, an upright tube or a long row of cells; `position` is its middle. */
  ends?: [Vec3, Vec3];
  /** For a light that comes from all around a ring: two of its radii at a right angle. `position` is its middle. */
  ring?: [Vec3, Vec3];
  /** For lamps that stand: the way their cord leaves on the floor, east and south. */
  cord?: [number, number];
};

export type PlacedRun = {
  run: LinearRun;
  product: ResolvedProduct;
  slot: LightSlot | null;
  /** Channel ends. */
  start: Vec3;
  end: Vec3;
  /** Lit part. Its direction decides which side an asymmetric lens throws to. */
  litStart: Vec3;
  litEnd: Vec3;
  axis: Vec3;
  length: number;
  litLength: number;
  layer: number;
  /** What it hangs on, for a line that hangs. */
  cables?: Cable[];
};

export type LayerInfo = {
  index: number;
  key: string;
  zoneId: string | null;
  colorMode: ColorMode | "sky" | "sun";
  /** For the sky: which way its windows look, degrees clockwise from the top of the plan, and the part of the outdoors the light comes from. */
  window?: { heading: number; band: Band };
  cctK: number;
  cctRange?: [number, number];
  /** Lumens at full output, for automatic white balance. */
  lumens: number;
};

export type LightPlan = {
  lights: Light[];
  layers: LayerInfo[];
  fixtures: PlacedFixture[];
  runs: PlacedRun[];
};

/** Keeps layer numbers stable while a design is edited. */
export class LayerTable {
  private ids = new Map<string, number>();
  private next = 0;

  index(key: string) {
    let id = this.ids.get(key);
    if (id === undefined) {
      id = this.next;
      this.next += 1;
      this.ids.set(key, id);
    }
    return id;
  }
}

/** Unit direction a fixture points, and its "front" for asymmetric optics. */
export function fixtureAxes(fixture: Pick<Fixture, "normal" | "tilt" | "heading">): { axis: Vec3; front: Vec3 } {
  const n = normalize(fixture.normal);
  const tilt = (fixture.tilt * Math.PI) / 180;
  let toward: Vec3;
  if (Math.abs(n[1]) > 0.7) {
    toward = perpendicular(n, headingToVector(fixture.heading));
  } else {
    // On walls heading 0 is straight down and turns clockwise seen from the room.
    const down = perpendicular(n, [0, -1, 0]);
    const side = cross(n, down);
    const a = (fixture.heading * Math.PI) / 180;
    toward = [
      down[0] * Math.cos(a) + side[0] * Math.sin(a),
      down[1] * Math.cos(a) + side[1] * Math.sin(a),
      down[2] * Math.cos(a) + side[2] * Math.sin(a),
    ];
  }
  const c = Math.cos(tilt);
  const s = Math.sin(tilt);
  const axis = normalize([n[0] * c + toward[0] * s, n[1] * c + toward[1] * s, n[2] * c + toward[2] * s]);
  return { axis, front: perpendicular(axis, tilt < 0.001 ? toward : [toward[0] * c - n[0] * s, toward[1] * c - n[1] * s, toward[2] * c - n[2] * s]) };
}

/** Bulb height of lamps that stand on something. */
export const LAMP_HEIGHT = { "table-lamp": 0.43, "floor-lamp": 1.48 };

const DOWN: Vec3 = [0, -1, 0];

/** `from`, and then so many metres along a direction. */
const away = (from: Vec3, direction: Vec3, by: number): Vec3 => [from[0] + direction[0] * by, from[1] + direction[1] * by, from[2] + direction[2] * by];

/** Between the ceiling and the side of a light that hangs from it on a joint and lies flat, metres. */
export const STAND = 0.03;

/** From the ceiling to the joint of a track head, metres. */
export const TRACK_JOINT = 0.1;

/** How far a picture light leans toward its wall, degrees. Two thirds of its light then land there, the middle of it 18 inches down. */
const PICTURE_LEAN = 20;

/**
 * The way 0 degrees of a light's distribution points, and its front.
 *
 * What hangs on a wall or stands on something doesn't shine straight out from there: a sconce or a shade glows
 * up and down, a picture light shines down. Makers test it that way too, so in their IES files 0 is straight down.
 */
function lightAxes(fixture: Fixture, { option, measured }: ResolvedProduct): { axis: Vec3; front: Vec3 } {
  const mounted = fixtureAxes(fixture);
  const n = fixture.normal;
  switch (option.form) {
    case "table-lamp":
    case "floor-lamp":
      return { axis: DOWN, front: perpendicular(DOWN, mounted.front) };
    case "sconce":
    case "wall-up-down":
    case "wall-globe":
      return { axis: DOWN, front: perpendicular(DOWN, n) };
    case "wall-cylinder":
      // It hangs like one on the ceiling, but its aim counts from straight away from the wall, so it turns with the wall.
      return fixtureAxes({ normal: DOWN, tilt: fixture.tilt, heading: headingOf(n) + fixture.heading });
    case "picture": {
      const lean = measured ? 0 : (PICTURE_LEAN * Math.PI) / 180;
      const axis = normalize([-n[0] * Math.sin(lean), -Math.cos(lean), -n[2] * Math.sin(lean)]);
      return { axis, front: perpendicular(axis, [-n[0], -n[1], -n[2]]) };
    }
    case "step":
      // Without a file it is a small wall washer that throws from the wall to the floor.
      return measured ? { axis: DOWN, front: perpendicular(DOWN, n) } : mounted;
    default:
      return mounted;
  }
}

type Look = Pick<ResolvedProduct, "family" | "option">;

/** From the ceiling to the light of a pendant. Never so short that the pendant is in the ceiling, whatever became of the room. */
export const dropOf = ({ drop }: Pick<Fixture, "drop">, product: Look) => Math.max(drop, shortestDrop(product));

/** The joint that a light turns in when all of it swings; null for one that doesn't. */
export function jointOf(fixture: Pick<Fixture, "position" | "normal" | "drop">, product: Look): Vec3 | null {
  const { position: p, normal: n } = fixture;
  const { swings, radius, height } = cylinderOf(product);
  if (!swings) return null;
  // On a ceiling far enough below it for the light to lie flat.
  if (product.option.form === "surface") return away(p, n, radius + STAND);
  return product.option.form === "pendant-cylinder" ? away(p, DOWN, dropOf(fixture, product) - (KNUCKLE + height + BEFORE_LENS)) : null;
}

/** Where the light leaves a fixture: from its lens, or from the end of its housing. */
function lightPlace(fixture: Fixture, product: ResolvedProduct, { axis, front }: { axis: Vec3; front: Vec3 }): Vec3 {
  const { position: p, normal: n } = fixture;
  const { form } = product.option;
  const row = rowOf(product);
  if (row) {
    // From the middle of its cells, which aren't always in the middle of it.
    const below = FORMS[form].builtIn ? 0.008 : (form === "track" ? TRACK.height : 0) + row.height + BEFORE_LENS;
    return away(away(p, n, below), cross(front, axis), middleOfRow(row));
  }
  const joint = jointOf(fixture, product);
  if (joint) return away(joint, axis, KNUCKLE + cylinderOf(product).height + BEFORE_LENS);
  switch (form) {
    case "pendant-cone":
    case "pendant-globe":
    case "pendant-cylinder":
    case "pendant-shade":
    case "pendant-ring":
    case "pendant-bar":
    case "pendant-hoop":
    case "pendant-loop":
    case "pendant-tube":
      return away(p, DOWN, dropOf(fixture, product));
    case "table-lamp":
    case "floor-lamp":
      return away(p, DOWN, -LAMP_HEIGHT[form]);
    case "surface":
      return away(p, n, cylinderOf(product).height + BEFORE_LENS);
    case "wall-cylinder": {
      const { radius, height } = cylinderOf(product);
      return away(away(p, n, gapOf(product) + radius), DOWN, height / 2 + BEFORE_LENS);
    }
    case "wall-up-down":
      // From its middle, which is as far from the wall as its two lenses are.
      return away(p, n, gapOf(product) + cylinderOf(product).radius);
    case "wall-globe":
      return away(p, n, PLATE + globeOf(product).radius);
    case "wall-panel":
      return away(p, n, panelOf(product).depth + BEFORE_LENS);
    case "track":
      // Just in front of the lens, which is set back in the head.
      return away(away(p, n, TRACK_JOINT), axis, headOf(product).front - SET_BACK + 0.002);
    case "sconce":
      return away(p, n, 0.11);
    case "picture":
      return away(p, n, 0.17);
    case "downlight":
    case "adjustable":
    case "wall-washer":
    case "ceiling-ring":
    case "step":
    case "in-ground":
    case "linear":
      return away(p, n, 0.008);
  }
}

export function placeFixture(fixture: Fixture, product: ResolvedProduct, layer: number): PlacedFixture {
  const { axis, front } = lightAxes(fixture, product);
  const position = lightPlace(fixture, product, { axis, front });
  const placed: PlacedFixture = { fixture, product, position, axis, front, layer };
  const ends = (along: Vec3, half: number): [Vec3, Vec3] => [away(position, along, -half), away(position, along, half)];
  const ring = (other: Vec3, radius: number): [Vec3, Vec3] => [away([0, 0, 0], front, radius), away([0, 0, 0], other, radius)];
  const row = rowOf(product);
  if (row) {
    const half = ((row.places.length - 1) * row.pitch) / 2;
    // A beam that isn't round would have to turn with a line, and a short row shines like one point.
    return half * 2 >= LONG_ROW && product.table.cPlanes === 1 ? { ...placed, ends: ends(cross(front, axis), half) } : placed;
  }
  switch (product.option.form) {
    case "pendant-bar":
      return { ...placed, ends: ends(front, barOf(product).length / 2 - BAR_END) };
    case "pendant-tube":
      return { ...placed, ends: ends(axis, tubeOf(product).half - TUBE_END) };
    case "pendant-ring": {
      const { radius, band } = ringOf(product);
      return { ...placed, ring: ring(cross(axis, front), radius - band / 2) };
    }
    case "ceiling-ring":
      return { ...placed, ring: ring(cross(axis, front), ceilingRingOf(product).middle) };
    case "pendant-hoop":
    case "pendant-loop": {
      const { radius, half } = tubeOf(product);
      return { ...placed, ring: ring(product.option.form === "pendant-hoop" ? cross(axis, front) : axis, half - radius) };
    }
    default:
      return placed;
  }
}

/** From here on a row of cells shines as a line, metres from its first cell to its last. Shorter ones differ from a point only right in front of them, and a line takes many times as long to calculate. */
const LONG_ROW = 0.25;
/** At each end of a bar without light, metres. */
export const BAR_END = 0.03;
/** At each end of a tube that hangs upright is a metal cap this high, metres. */
export const TUBE_END = 0.04;

/** How every piece of a glowing tube shines. */
const TUBE = tubeTable();

/** Its lens is behind the surface around it, which gets none of its light. A step light can have a hood in front of the wall. */
export const isSunkIn = ({ option: { form } }: Pick<ResolvedProduct, "option">) => FORMS[form].builtIn && form !== "step";

/** The light of a fixture for the solver, from where it really comes: a point, along a line, or all around a ring. */
function lightOf({ fixture, product, position, axis, front, ends, ring, layer }: PlacedFixture): Light {
  const light = { id: `fixture/${fixture.id}`, layer, output: product.lumens, ...(isSunkIn(product) ? { horizon: normalize(fixture.normal) } : {}) };
  // A loaded file was measured on the whole light as it hangs, a tube from the catalog shines the same at every place.
  const tube = isTube(product.option) && !product.measured;
  const table = tube ? TUBE : product.table;
  if (ends) return { ...light, kind: "line", start: ends[0], end: ends[1], axis: tube ? front : axis, table };
  if (ring) return { ...light, kind: "ring", center: position, halfU: ring[0], halfV: ring[1], axis: tube ? normalize(cross(...ring)) : axis, front: tube ? null : front, table };
  return { ...light, kind: "point", position, axis, front, table };
}

/** The way the opening of a light faces. It is not where the light goes when a lamp leans inside. */
export function openingFaces({ fixture, product, axis }: Pick<PlacedFixture, "fixture" | "product" | "axis">): Vec3 {
  const { form } = product.option;
  if (form === "track" || jointOf(fixture, product)) return axis;
  if (form === "picture") return axis;
  return FORMS[form].mount === "pendant" || form === "wall-cylinder" || form === "wall-up-down" ? DOWN : fixture.normal;
}

const mix = (a: Vec3, b: Vec3, t: number): Vec3 => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];

/** Rotates a lens direction around the run's own axis. */
function rolled(normal: Vec3, along: Vec3, degrees: number): Vec3 {
  if (Math.abs(degrees) < 0.01) return normal;
  const a = (degrees * Math.PI) / 180;
  const side = cross(along, normal);
  const c = Math.cos(a);
  const s = Math.sin(a);
  return normalize([normal[0] * c + side[0] * s, normal[1] * c + side[1] * s, normal[2] * c + side[2] * s]);
}

export function placeRun(run: LinearRun, product: ResolvedProduct, slots: LightSlot[], layer: number): PlacedRun {
  const slot = run.slotId ? slots.find((item) => item.id === run.slotId) ?? null : null;
  const normal = normalize(slot?.normal ?? run.normal);
  const lean = canLean(product) ? run.roll : 0;
  // Designs keep the place of an everyday channel; how far the light is from the surface depends on the product.
  const out = slot || isHangingLine(product.option) ? 0 : seatOf(product, lean) - CHANNEL_LIFT;
  const seated = (place: Vec3) => place.map((value, i) => value + normal[i] * out) as Vec3;
  const start = slot?.start ?? seated(run.start);
  const end = slot?.end ?? seated(run.end);
  const length = Math.hypot(end[0] - start[0], end[1] - start[1], end[2] - start[2]);
  const along = normalize([end[0] - start[0], end[1] - start[1], end[2] - start[2]]);
  const litLength = Math.min(length, run.led === "full" || run.ledLength === null ? length : Math.max(0.02, run.ledLength));
  const spare = length > 0 ? (length - litLength) / length : 0;
  const from = run.led === "end" ? spare : run.led === "centered" ? spare / 2 : 0;
  const lit = [mix(start, end, from), mix(start, end, from + (length > 0 ? litLength / length : 1))];
  if (run.flip) lit.reverse();
  return {
    run,
    product,
    slot,
    start,
    end,
    litStart: lit[0],
    litEnd: lit[1],
    axis: rolled(normal, along, lean),
    length,
    litLength,
    layer,
  };
}

/** From the middle of a floor lamp to the far side of its outlet in the floor, metres. */
const CORD_REACH = 0.46;

/** To the nearest wall, or along it when there is no room for the outlet in front of it. */
function cordOf(room: Room, { position: [x, , z] }: Pick<Fixture, "position">): [number, number] {
  const { wall, distance, along } = nearestWall(room, x, z);
  const { normal, right } = faceOf(room, wall);
  if (distance > CORD_REACH) return [-normal[0], -normal[1]];
  return along > 0 ? [-right[0], -right[1]] : right;
}

/** Outdoor light is solved once at this level; the time and the weather only scale it. */
export const DAYLIGHT_LUX = 10000;
/** What an insulated window lets through straight on. */
export const GLASS_TRANSMITTANCE = 0.7;

/**
 * How light from one part of the outdoors leaves the glass into the room. The
 * frame is the window's: c = 90 degrees is up.
 */
const bandIntensity = (band: Band) => (gamma: number, c: number) => {
  const cos = Math.cos(gamma);
  // Light that travels upward comes from below.
  return cos > 0 ? cos * throughGlass(cos) * bandShare(band, -Math.sin(gamma) * Math.sin(c)) : 0;
};

const byBand = <T>(make: (band: Band) => T) => Object.fromEntries(BANDS.map((band) => [band, make(band)])) as Record<Band, T>;

// Fine steps around the axis: the horizon is a sharp line there.
const BAND_TABLES = byBand((band) => buildTable(bandIntensity(band), 180, 60));

/** Brightness of the glass, cd/m2, for each lux that a part of the outdoors sends through it, seen from where all of that comes and straight on. */
export const BAND_BRIGHTNESS = byBand((band) => {
  // Any direction does: the table is the same shape, made to add up to one lumen.
  const [gamma, c] = band === "ground" ? [Math.PI / 6, Math.PI / 2] : band === "low" ? [Math.PI / 36, 1.5 * Math.PI] : [Math.PI / 3, 1.5 * Math.PI];
  return sampleTable(BAND_TABLES[band], gamma, c) / bandIntensity(band)(gamma, c);
});

export function assembleLights(document: StudioDocument, scene: SceneGeometry, catalog: Catalog, table: LayerTable): LightPlan {
  const lights: Light[] = [];
  const layers = new Map<number, LayerInfo>();
  const layerFor = (zoneId: string, product: ResolvedProduct, lumens: number) => {
    const { colorMode, cctRange } = product.family;
    const key = colorMode === "static" ? `${zoneId}|${product.cctK}` : `${zoneId}|${colorMode}|${cctRange?.join("-") ?? product.cctK}`;
    const index = table.index(key);
    const info = layers.get(index) ?? { index, key, zoneId, colorMode, cctK: product.cctK, cctRange, lumens: 0 };
    info.lumens += lumens;
    layers.set(index, info);
    return index;
  };

  const fixtures = document.fixtures.map((fixture) => {
    const product = resolveProduct(catalog, fixture.product, document.ies);
    const placed = placeFixture(fixture, product, layerFor(fixture.zoneId, product, product.lumens));
    if (FORMS[product.option.form].sits === "Stands") placed.cord = cordOf(document.room, fixture);
    if (product.lumens > 0) lights.push(lightOf(placed));
    return placed;
  });

  const runs = document.runs.map((run) => {
    const product = resolveProduct(catalog, run.product, document.ies);
    const hangs = isHangingLine(product.option) && !run.slotId;
    // Never so high that it is in the ceiling, whatever became of the room. And nothing on cables leans.
    const hung = hangs ? { ...run, ...atHeight(run, lowEnough(document.room, run, product)), roll: 0 } : run;
    const placed: PlacedRun = { ...placeRun(hung, product, scene.slots, 0), run };
    if (hangs) placed.cables = cablesOf(document.room, placed, product);
    const lumens = product.lumensPerMeter * placed.litLength;
    placed.layer = layerFor(run.zoneId, product, lumens);
    if (lumens > 0) {
      lights.push({
        kind: "line",
        id: `run/${run.id}`,
        layer: placed.layer,
        output: lumens,
        start: placed.litStart,
        end: placed.litEnd,
        axis: placed.axis,
        table: product.table,
      });
    }
    return placed;
  });

  const windows = scene.openings.filter((opening) => opening.window);
  windows.forEach((opening, index) => {
    const frame = wallFrame(document.room, opening.wall);
    // Windows that look the same way get the same light.
    const heading = glassHeading(document.room, opening.wall);
    const w = opening.u1 - opening.u0;
    const h = opening.v1 - opening.v0;
    for (const band of BANDS) {
      const key = `sky/${heading}/${band}`;
      const layer = table.index(key);
      layers.set(layer, { index: layer, key, zoneId: null, colorMode: "sky", window: { heading, band }, cctK: 6500, lumens: 0 });
      lights.push({
        kind: "area",
        id: `sky/${index}/${band}`,
        layer,
        output: w * h * DAYLIGHT_LUX * GLASS_TRANSMITTANCE,
        center: toWorld(frame, [(opening.u0 + opening.u1) / 2, (opening.v0 + opening.v1) / 2, -DAYLIGHT_DEPTH]),
        halfU: [(frame.x[0] * w) / 2, (frame.x[1] * w) / 2, (frame.x[2] * w) / 2],
        halfV: [0, h / 2, 0],
        axis: frame.z,
        table: BAND_TABLES[band],
      });
    }
  });
  return withSun({ lights, layers: [...layers.values()], fixtures, runs }, document, scene, table);
}

/** Name of the layer with a scene's sun or moon. Scenes without a time of their own share the room's. */
export const sunOf = (scene?: LightingScene) => (scene?.outdoors ? `sun/${scene.id}` : "sun");

/**
 * The same plan with the sun, or the moon, where it stands now. Scenes with a time
 * of their own have their own, worked out ahead so that switching is instant.
 */
export function withSun(plan: LightPlan, document: StudioDocument, scene: SceneGeometry, table: LayerTable): LightPlan {
  const lights: Light[] = plan.lights.filter((light) => light.kind !== "sun");
  const layers = plan.layers.filter(({ colorMode }) => colorMode !== "sun");
  const windows = scene.openings.filter((opening) => opening.window);
  if (windows.length > 0) {
    const active = sunOf(document.scenes.find((item) => item.id === document.activeSceneId));
    for (const [key, item] of new Map(document.scenes.map((each) => [sunOf(each), each]))) {
      const { beam } = daylightOf(document, item).sky;
      if (!beam) continue;
      const [x, y, z] = beam.toward;
      const panes = windows.flatMap((opening): SunPane[] => {
        const squarely = facing(document.room, opening.wall, beam.toward);
        return squarely > 0.01 ? [paneOf(document.room, opening, throughGlass(squarely))] : [];
      });
      if (panes.length === 0) continue;
      const layer = table.index(key);
      layers.push({ index: layer, key, zoneId: null, colorMode: "sun", cctK: 5500, lumens: 0 });
      lights.push({
        kind: "sun",
        id: key,
        layer,
        output: DAYLIGHT_LUX * GLASS_TRANSMITTANCE,
        axis: [-x, -y, -z],
        panes,
        later: key !== active,
      });
    }
  }
  return { ...plan, lights, layers };
}

/** How squarely light from a direction strikes the outside of a wall. */
function facing(room: Room, wall: WallId, toward: Vec3) {
  const [x, , z] = wallNormal(room, wall);
  return -(toward[0] * x + toward[2] * z);
}

function paneOf(room: Room, { wall, u0, u1, v0, v1 }: Opening, glass: number): SunPane {
  const { origin, x } = wallFrame(room, wall, (u0 + u1) / 2);
  return { center: [origin[0], (v0 + v1) / 2, origin[2]], right: [x[0], x[2]], half: [(u1 - u0) / 2, (v1 - v0) / 2], glass };
}

/** Color temperature of a warm-dim light at a given output. */
export function warmDimCct(range: [number, number], level: number) {
  // Incandescent lamps drop to roughly half their color temperature as they fade;
  // the published range sets the ends, this curve only joins them.
  const t = Math.min(1, Math.max(0, level)) ** 0.32;
  return range[0] + (range[1] - range[0]) * t;
}

/** Color of a layer's light in a scene, as an eye used to daylight sees it. Null daylight is a night without a moon. */
export function layerColor(info: LayerInfo, scene: LightingScene, daylight: Daylight | null): Rgb {
  if (info.window) return daylight?.onGlass(info.window.heading)[info.window.band].color ?? [1, 1, 1];
  if (info.colorMode === "sun") return daylight?.sky.beam?.color ?? [1, 1, 1];
  const setting = info.zoneId ? scene.zones[info.zoneId] : undefined;
  if (info.colorMode === "full-color" && setting?.color) return unitLuminance(hexToLinear(setting.color));
  return cctToRgb(layerCct(info, scene, daylight));
}

/** Color temperature a layer shows in a scene. */
export function layerCct(info: LayerInfo, scene: LightingScene, daylight: Daylight | null) {
  if (info.window || info.colorMode === "sun") return rgbToCct(layerColor(info, scene, daylight));
  const setting = info.zoneId ? scene.zones[info.zoneId] : undefined;
  if (info.colorMode === "warm-dim" && info.cctRange) return warmDimCct(info.cctRange, setting?.level ?? 0);
  if ((info.colorMode === "tunable" || info.colorMode === "full-color") && setting?.cctK) {
    const [low, high] = info.cctRange ?? [1400, 10000];
    return Math.min(high, Math.max(low, setting.cctK));
  }
  return info.cctK;
}

export function layerLevel(info: LayerInfo, scene: LightingScene, daylight: Daylight | null) {
  if (info.window) return (daylight?.onGlass(info.window.heading)[info.window.band].lux ?? 0) / DAYLIGHT_LUX;
  if (info.colorMode === "sun") return info.key === sunOf(scene) ? (daylight?.sky.beam?.lux ?? 0) / DAYLIGHT_LUX : 0;
  return info.zoneId ? scene.zones[info.zoneId]?.level ?? 0 : 0;
}

/** How far the automatic balance moves toward daylight, so warm light still looks warm. */
const KEPT_WARMTH = 0.25;

/** A camera set for this shows moonlight blue, as the eye believes to see it. */
const BLUE_NIGHT = cctToRgb(3300);

/**
 * White balance a photographer would pick: close to the light in the room.
 *
 * With `averages` (what the solver found on the surfaces) that includes light
 * bounced off oak floors and colored walls, which is warmer than the lamps.
 */
export function automaticWhiteBalance(layers: LayerInfo[], scene: LightingScene, daylight: Daylight | null, averages?: Map<number, Rgb>) {
  const solved = averages && averages.size > 0 ? averages : null;
  const byNight = daylight !== null && daylight.sky.sun.altitude < -9;
  const sum: Rgb = [0, 0, 0];
  for (const info of layers) {
    const level = layerLevel(info, scene, daylight);
    // Color someone chose is meant to be seen, not corrected.
    if (info.colorMode === "full-color" && info.zoneId && scene.zones[info.zoneId]?.color) continue;
    const lumens = info.window ? 20000 : info.colorMode === "sun" ? 20000 : info.lumens;
    const light = solved ? solved.get(info.index) ?? [0, 0, 0] : [lumens, lumens, lumens];
    const outside = info.window !== undefined || info.colorMode === "sun";
    const tint = outside && byNight ? BLUE_NIGHT : layerColor(info, scene, daylight);
    for (let i = 0; i < 3; i += 1) sum[i] += level * light[i] * tint[i];
  }
  if (luminanceOf(sum) <= 0) return 3400;
  const room = 1e6 / rgbToCct(sum);
  return Math.round(1e6 / (room * (1 - KEPT_WARMTH) + (1e6 / 6000) * KEPT_WARMTH));
}

export function layerMix(
  layers: LayerInfo[],
  scene: LightingScene,
  daylight: Daylight | null,
  whiteBalanceK: number,
): Map<number, LayerMix> {
  const result = new Map<number, LayerMix>();
  for (const info of layers) {
    const chosen = info.colorMode === "full-color" && info.zoneId && scene.zones[info.zoneId]?.color;
    const color: Rgb = chosen
      ? layerColor(info, scene, daylight)
      : info.zoneId
        ? cctToRgb(layerCct(info, scene, daylight), whiteBalanceK)
        : tintUnder(layerColor(info, scene, daylight), whiteBalanceK);
    result.set(info.index, { level: layerLevel(info, scene, daylight), color });
  }
  return result;
}
