/**
 * lights.json: every light in the room in plain numbers, for the Blender script
 * and for anyone who wants to rebuild the lighting somewhere else.
 *
 * Coordinates are the app's own, which are also glTF's: metres, x to the east,
 * y up, z to the south.
 */
import { barOf, globeOf, ringOf, rowOf, tubeOf } from "../catalog/bodies";
import { isTube } from "../catalog/forms";
import { openingOf, type FixtureForm } from "../catalog/types";
import { cutawayFrom } from "../engine/cutaway";
import { exposureFor } from "../engine/exposure";
import { buildFixture, buildRun, disposeVisual, type FixtureVisual } from "../engine/fixtureMeshes";
import { outdoorsOf } from "../daylight/daylight";
import { BANDS, type Band } from "../daylight/sky";
import { BAND_BRIGHTNESS, isSunkIn, sunOf, type LightPlan, type PlacedFixture } from "../light/assemble";
import { normalize, type AreaLight, type SunLight } from "../light/lights";
import { activeScene } from "../model/operations";
import type { LightingScene, Moment, Room, Site, StudioDocument, Vec3 } from "../model/types";
import { withZoneTitles } from "../model/zones";
import { luminanceOf, type Rgb } from "../photometry/color";
import { lightList } from "../report/format";
import { ceilingHeightAt } from "../scene/frames";
import { shellOf } from "../scene/shell";
import { evenLuminance, isDiffuse, lampPlaces, lensLuminance, runLumens, sceneLighting, tubeLuminance, type SceneLighting, type SurfaceLight } from "./lighting";
import { exportIesFiles, productLabel, type IesSet } from "./sceneFiles";

export type ExportCamera = {
  position: Vec3;
  target: Vec3;
  /** Vertical field of view, degrees. */
  fov: number;
  /** Width over height of the picture. */
  aspect?: number;
};

/** Output of one light in one lighting scene. */
export type LightState = {
  /** 0 to 1, light output rather than dimmer position. */
  level: number;
  cctK: number;
  /** Linear sRGB with a luminance of 1, as seen by a camera with the scene's white balance. */
  color: Rgb;
};

type IesReference = {
  /** Path inside the kit. */
  file: string;
  /** Lumens that file adds up to. */
  lumens: number;
  /** Degrees from the file's 0 plane to `front` (or to the run's direction). */
  turnDeg: number;
};

export type FixtureEntry = LightState & {
  id: string;
  tag: string;
  product: string;
  form: FixtureForm;
  zone: string;
  /** Where light leaves the fixture. */
  position: Vec3;
  /** For a built-in light: the way the surface around it faces. That surface gets none of its light. */
  horizon?: Vec3;
  /** Its lens, for a light that hangs as a long bar or has a long row of cells. It runs along `front`. */
  strip?: { length: number; width: number };
  /** For a light that shines from all around a ring, or along an upright tube: lamps at these places stand in for it, each with the same share. */
  places?: Vec3[];
  /** Only for a tube that glows to all sides: how bright it is at full output, cd/m2. It needs no lamp, it is one. */
  luminance?: number;
  /** Aim. */
  axis: Vec3;
  /** Direction of the 0 degree plane: toward the wall for a wall washer, along the lens of a long bar. */
  front: Vec3;
  /** At full output, as are watts and candela. */
  lumens: number;
  watts: number;
  /** In the brightest direction. */
  candela: number;
  /** Full angle that holds all of the light, degrees; 360 for lamps that shine everywhere. */
  spreadDeg: number;
  /** Size of the light source, for soft shadows. */
  radius: number;
  ies: IesReference | null;
  /**
   * The glowing part at full output: m2, cd/m2 at its brightest, and whether it
   * glows the same from every side (shades, globes) or follows the beam.
   */
  lens: { area: number; luminance: number; even: boolean } | null;
  /** Round or square cutout the fixture leaves in the ceiling; `radius` is half its width. */
  opening: { center: Vec3; radius: number } | null;
  /** How numbers came about that the maker doesn't publish. */
  assumptions: string[];
};

export type RunEntry = LightState & {
  id: string;
  tag: string;
  product: string;
  zone: string;
  /** Ends of the lit part. */
  start: Vec3;
  end: Vec3;
  /** Middle of the lit part. */
  position: Vec3;
  /** Direction the lens faces. */
  axis: Vec3;
  /** Direction along the run, which is also the 0 degree plane. */
  front: Vec3;
  /** Channel length and lit length, metres. */
  length: number;
  litLength: number;
  lensWidth: number;
  /** Only for a tube that glows to all sides: how bright it is at full output, cd/m2. It needs no lamp, it is one. */
  luminance?: number;
  /** Whole lit length at full output. */
  lumens: number;
  lumensPerMeter: number;
  /** A plain diffuse lens shines evenly and needs no IES file. */
  diffuse: boolean;
  /** For 1 m of light. */
  ies: IesReference | null;
  /** How numbers came about that the maker doesn't publish. */
  assumptions: string[];
};

export type WindowEntry = {
  id: string;
  center: Vec3;
  /** Into the room. */
  axis: Vec3;
  right: Vec3;
  up: Vec3;
  width: number;
  height: number;
};

/** Light that gets through a window, by where it comes from: up from the ground, from the sky near the horizon and from high up. */
export type WindowLight = Record<Band, { lux: number; color: Rgb }>;

/** Panorama seen through the windows. */
export type Backdrop = {
  file: string;
  /** What white in it stands for, cd/m2. */
  white: number;
  /** Average color, for when the file is missing. */
  color: Rgb;
};

export type SceneEntry = {
  name: string;
  active: boolean;
  /** Time of day and sky. */
  outdoors: Moment;
  whiteBalanceK: number;
  /** Picture brightness per cd/m2 the app would pick for this scene, roughly. Good for going from one scene to another. */
  exposureGuess: number;
  windows: Record<string, WindowLight>;
  /** Direct sun or moonlight behind the glass, lux facing it. Null when it doesn't shine in. */
  sun: { axis: Vec3; lux: number; color: Rgb } | null;
  backdrop: Backdrop | null;
  lights: Record<string, LightState>;
};

/** What a camera outside has to look through: walls with all that hangs on them, by the objects' `studio_hide`, and "ceiling". */
export type SeenFrom = { outside: boolean; hides: string[] };

export type LightsFile = {
  format: "light-studio-lights";
  version: 2;
  about: string;
  room: { name: string; width: number; depth: number; height: number };
  /** Where the room stands and which way its north wall faces. */
  site: Site;
  /** Lighting scene the levels below belong to. */
  scene: string;
  fixtures: FixtureEntry[];
  runs: RunEntry[];
  windows: WindowEntry[];
  /** Brightness of a window, cd/m2, for each lux it gives from one part of the outdoors, seen straight on from where all of it comes. */
  windowBrightness: Record<Band, number>;
  scenes: SceneEntry[];
  camera: Required<ExportCamera> & SeenFrom;
  views: Array<{ name: string; position: Vec3; target: Vec3; fov: number } & SeenFrom>;
  exposure: {
    /** Picture brightness per cd/m2 the app shows for this scene and view; null when unknown. */
    fromApp: number | null;
    /** The user's own correction in stops, already part of `fromApp`. */
    stops: number;
  };
  notes: string[];
};

export type LightsFileInput = {
  document: StudioDocument;
  plan: LightPlan;
  camera: ExportCamera;
  ies?: IesSet;
  exposure?: number | null;
  /** The engine's `averages`; see ExportSceneInput. */
  averages?: SurfaceLight;
  /** The view outside for a time and sky. */
  backdrop?: (outdoors: Moment) => Backdrop | null;
  /** Names of furniture that couldn't be exported. */
  missing?: string[];
};

const ABOUT =
  "Metres and degrees; x east, y up, z south, as in scene.glb. Lumens are for full output; multiply by level. " +
  "Colors are linear sRGB with luminance 1, so they never change the lumens.";

const RAD = Math.PI / 180;
const direction = ([a, b]: [Vec3, Vec3]) => normalize([b[0] - a[0], b[1] - a[1], b[2] - a[2]]);
const stripOf = ([a, b]: [Vec3, Vec3], area: number) => {
  const length = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
  return { length: number(length), width: number(area / length) };
};
/** What Blender needs to know of a light that doesn't come from one place. */
function spreadOut(placed: PlacedFixture, visual: FixtureVisual): Pick<FixtureEntry, "luminance" | "places" | "strip"> {
  const luminance = evenLuminance(placed, visual);
  if (luminance !== null) return { luminance: number(luminance, 2) };
  if (placed.ring || isTube(placed.product.option)) return { places: lampPlaces(placed).map(vector) };
  return placed.ends ? { strip: stripOf(placed.ends, visual.lensArea) } : {};
}
const number = (value: number, digits = 4) => Number(value.toFixed(digits));
const vector = (v: readonly number[]): Vec3 => [number(v[0], 5), number(v[1], 5), number(v[2], 5)];

export function buildLightsFile(input: LightsFileInput): LightsFile {
  const { document, plan, camera } = input;
  const ies = input.ies ?? exportIesFiles(document, plan);
  const zones = new Map(withZoneTitles(document).zones.map((zone) => [zone.id, zone.name]));
  const current = activeScene(document);
  const lighting = sceneLighting(document, plan, current, input.averages);
  const reference = (id: string): IesReference | null => {
    const entry = ies.byLight.get(id);
    return entry ? { file: `ies/${entry.file}`, lumens: number(entry.lumens, 3), turnDeg: number(entry.turnDeg, 2) } : null;
  };

  const fixtures = plan.fixtures.map((placed): FixtureEntry => {
    const { fixture, product } = placed;
    const id = `fixture/${fixture.id}`;
    const visual = buildFixture(placed);
    const spread = spreadOut(placed, visual);
    disposeVisual(visual.group);
    const cutoff = product.table.cutoff / RAD;
    return {
      id,
      tag: fixture.tag,
      product: productLabel(product),
      form: product.option.form,
      zone: zones.get(fixture.zoneId) ?? "",
      position: vector(placed.position),
      ...(isSunkIn(product) ? { horizon: vector(normalize(fixture.normal)) } : {}),
      ...spread,
      axis: vector(placed.axis),
      front: vector(spread.strip ? direction(placed.ends!) : placed.front),
      lumens: number(product.lumens, 2),
      watts: number(product.watts, 2),
      candela: number(product.table.peak * product.lumens, 1),
      spreadDeg: cutoff > 90 ? 360 : number(Math.min(180, cutoff * 2), 2),
      radius: number(lampRadius(placed, document.room)),
      ...state(lighting, placed.layer),
      ies: reference(id),
      lens: visual.lens
        ? { area: number(visual.lensArea, 6), luminance: number(lensLuminance(placed, visual), 1), even: visual.diffuse }
        : null,
      opening: visual.hole ? { center: vector([visual.hole.x, visual.hole.y, visual.hole.z]), radius: number(visual.hole.radius + (visual.hole.long ?? 0)) } : null,
      assumptions: product.assumptions,
    };
  });

  const runs = plan.runs
    .filter((placed) => placed.litLength > 0)
    .map((placed): RunEntry => {
      const { run, product, litStart: a, litEnd: b } = placed;
      const id = `run/${run.id}`;
      const visual = buildRun(placed);
      const luminance = tubeLuminance(placed, visual);
      disposeVisual(visual.group);
      return {
        id,
        tag: run.tag,
        product: productLabel(product),
        zone: zones.get(run.zoneId) ?? "",
        start: vector(a),
        end: vector(b),
        position: vector([(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2]),
        axis: vector(placed.axis),
        front: vector(placed.litLength > 0 ? [0, 1, 2].map((k) => (b[k] - a[k]) / placed.litLength) : [1, 0, 0]),
        length: number(placed.length),
        litLength: number(placed.litLength),
        lensWidth: number(visual.lensWidth),
        ...(luminance === null ? {} : { luminance: number(luminance, 2) }),
        lumens: number(runLumens(placed), 2),
        lumensPerMeter: number(product.lumensPerMeter, 2),
        ...state(lighting, placed.layer),
        diffuse: isDiffuse(product.table),
        ies: reference(id),
        assumptions: product.assumptions,
      };
    });

  const windows = panes(plan).map(({ id, light }): WindowEntry => {
    const halfWidth = Math.hypot(...light.halfU);
    const halfHeight = Math.hypot(...light.halfV);
    return {
      id,
      center: vector(light.center),
      axis: vector(light.axis),
      right: vector(light.halfU.map((value) => value / halfWidth)),
      up: vector(light.halfV.map((value) => value / halfHeight)),
      width: number(halfWidth * 2),
      height: number(halfHeight * 2),
    };
  });

  return {
    format: "light-studio-lights",
    version: 2,
    about: ABOUT,
    room: { name: document.name, width: document.room.width, depth: document.room.depth, height: document.room.height },
    site: document.site,
    scene: current.name,
    fixtures,
    runs,
    windows,
    windowBrightness: Object.fromEntries(BANDS.map((band) => [band, number(BAND_BRIGHTNESS[band], 5)])) as Record<Band, number>,
    scenes: document.scenes.map((scene) => sceneEntry(input, scene, scene.id === current.id)),
    camera: { position: vector(camera.position), target: vector(camera.target), fov: number(camera.fov, 2), aspect: pictureShape(camera.aspect), ...seenFrom(document.room, camera.position) },
    views: (document.views ?? []).map(({ name, position, target, fov }) => ({ name, position: vector(position), target: vector(target), fov: number(fov, 2), ...seenFrom(document.room, position) })),
    exposure: {
      fromApp: input.exposure && input.exposure > 0 ? Number(input.exposure.toPrecision(5)) : null,
      stops: number(document.view.exposure, 2),
    },
    notes: notesFor(input),
  };
}

function seenFrom(room: Room, position: Vec3): SeenFrom {
  const { outside, hides } = cutawayFrom(room, position);
  return { outside, hides: ["ceiling", ...shellOf(room).faces.keys()].filter(hides) };
}

/** A view that isn't on screen has no width or height to divide. */
const pictureShape = (aspect: number | undefined) => number(aspect && Number.isFinite(aspect) ? aspect : 16 / 9);

function state(lighting: SceneLighting, layer: number): LightState {
  const { level, color, cctK } = lighting.layer(layer);
  return { level: number(level), cctK: Math.round(cctK), color: vector(color) };
}

/** Windows are one light for each part of the outdoors; here they are whole again. */
function panes(plan: LightPlan) {
  const found = new Map<string, { id: string; light: AreaLight; bands: Array<[Band, AreaLight]> }>();
  for (const light of plan.lights) {
    if (light.kind !== "area") continue;
    const [, place, band] = light.id.split("/");
    const id = `window/${Number(place) + 1}`;
    const pane = found.get(id) ?? { id, light, bands: [] };
    pane.bands.push([band as Band, light]);
    found.set(id, pane);
  }
  return [...found.values()];
}

function sceneEntry(input: LightsFileInput, scene: LightingScene, active: boolean): SceneEntry {
  const { document, plan, averages } = input;
  const lighting = sceneLighting(document, plan, scene, averages);
  const lights: Record<string, LightState> = {};
  let lumens = 0;
  const windows: Record<string, WindowLight> = {};
  for (const { id, bands } of panes(plan)) {
    windows[id] = Object.fromEntries(
      bands.map(([band, light]) => {
        const { level, color } = lighting.layer(light.layer);
        lumens += light.output * level;
        const area = 4 * Math.hypot(...light.halfU) * Math.hypot(...light.halfV);
        return [band, { lux: number((light.output * level) / area, 3), color: vector(color) }];
      }),
    ) as WindowLight;
  }
  for (const { fixture, product, layer } of plan.fixtures) {
    const light = state(lighting, layer);
    lights[`fixture/${fixture.id}`] = light;
    lumens += product.lumens * light.level;
  }
  for (const placed of plan.runs) {
    const light = state(lighting, placed.layer);
    lights[`run/${placed.run.id}`] = light;
    lumens += runLumens(placed) * light.level;
  }
  const luminance = averages?.size ? solvedLuminance(averages, lighting) : guessLuminance(surfaceOf(document.room), lumens);
  const outdoors = outdoorsOf(document, scene);
  return {
    name: scene.name,
    active,
    outdoors,
    whiteBalanceK: Math.round(lighting.whiteBalanceK),
    exposureGuess: Number(exposureFor(luminance).toPrecision(4)),
    windows,
    sun: sunEntry(plan, scene, lighting),
    backdrop: windows && Object.keys(windows).length > 0 ? (input.backdrop?.(outdoors) ?? null) : null,
    lights,
  };
}

function sunEntry(plan: LightPlan, scene: LightingScene, lighting: SceneLighting): SceneEntry["sun"] {
  const sun = plan.lights.find((light): light is SunLight => light.kind === "sun" && light.id === sunOf(scene));
  if (!sun) return null;
  const { level, color } = lighting.layer(sun.layer);
  // One number has to do for all windows: that of the ones the sun strikes most squarely.
  const glass = Math.max(...sun.panes.map((pane) => pane.glass));
  const lux = sun.output * level * glass;
  return lux > 0 ? { axis: vector(sun.axis), lux: number(lux, lux < 10 ? 5 : 1), color: vector(color) } : null;
}

/** Floors, walls and ceilings together, m2. */
function surfaceOf(room: Room) {
  const sum = (values: number[]) => values.reduce((total, value) => total + value, 0);
  return sum(shellOf(room).spaces.map(({ size, faces }) => 2 * size + sum(faces.map(({ length, height }) => length * height))));
}

/**
 * How bright a room is from its lumens alone, cd/m2. Light bounces around until
 * surfaces absorb it, so the average lux is lumens over the absorbing area; half
 * of what lands is taken to come back.
 */
export function guessLuminance(surface: number, lumens: number) {
  const reflectance = 0.5;
  const average = ((lumens / (surface * (1 - reflectance))) * reflectance) / Math.PI;
  // Most of a room is darker than its average, and more so in dark scenes. Both
  // numbers are fitted to what the app shows for the lighting scenes of the templates.
  return 0.32 * average ** 1.17;
}

/** The same from the light on the surfaces, which comes much closer; fitted the same way. */
function solvedLuminance(averages: SurfaceLight, lighting: SceneLighting) {
  let lux = 0;
  for (const [index, light] of averages) {
    const { level, color } = lighting.layer(index);
    lux += level * luminanceOf([light[0] * color[0], light[1] * color[1], light[2] * color[2]]);
  }
  return 0.15 * lux;
}

/** Half the width of what glows, kept smaller where the fixture sits close to a surface. */
function lampRadius({ fixture, product }: PlacedFixture, room: Room) {
  const opening = Math.min(0.12, Math.max(0.012, (rowOf(product)?.across ?? openingOf(product)) / 2));
  const [x, y, z] = fixture.position;
  switch (product.option.form) {
    case "downlight":
    case "adjustable":
    case "wall-washer":
      // Away from the ceiling the light sits 8 mm off a closed surface. In the ceiling its upper half is inside
      // the opening, and small enough that the edge doesn't take light away until 80 degrees from straight down.
      return Math.abs(ceilingHeightAt(room, x, z) - y) < 0.03 ? Math.min(opening * 0.6, 0.008 + opening * 0.17) : 0.006;
    case "surface":
    case "track":
    case "pendant-cylinder":
    case "pendant-shade":
    case "wall-cylinder":
    case "wall-up-down":
      return Math.min(0.03, opening * 0.6);
    case "pendant-cone":
      return 0.03;
    case "pendant-globe":
    case "wall-globe":
      return globeOf(product).radius * 0.87;
    case "pendant-ring":
      return Math.min(0.03, ringOf(product).band / 2);
    case "pendant-hoop":
    case "pendant-loop":
    case "pendant-tube":
      return tubeOf(product).radius;
    case "pendant-bar":
      return barOf(product).thick * 0.3;
    case "sconce":
      return 0.05;
    case "table-lamp":
    case "floor-lamp":
      return 0.06;
    case "picture":
      return 0.01;
    case "ceiling-ring":
    case "step":
    case "in-ground":
    case "wall-panel":
    case "linear":
      return 0.005;
  }
}

/** What someone who opens the kit has to know, because it changes the picture. */
function notesFor({ plan, missing = [] }: LightsFileInput) {
  const notes: string[] = [];
  const lights = [
    ...plan.fixtures.map(({ fixture, product }) => ({ light: fixture, product, lumens: product.lumens })),
    ...plan.runs.map(({ run, product }) => ({ light: run, product, lumens: product.lumensPerMeter })),
  ];
  const dark = lights.filter(({ lumens }) => !(lumens > 0)).map(({ light }) => light.tag);
  if (dark.length > 0) notes.push(`No lumens are known for ${lightList(dark)}, so ${dark.length === 1 ? "it stays" : "they stay"} dark.`);
  const unread = lights.filter(({ light, product }) => light.product.iesId && !product.measured).map(({ light }) => light.tag);
  if (unread.length > 0) notes.push(`The IES file for ${lightList(unread)} can't be read, so the catalog beam is used.`);
  if (missing.length > 0) notes.push(`This furniture could not be loaded and is left out: ${missing.join(", ")}.`);
  return notes;
}
