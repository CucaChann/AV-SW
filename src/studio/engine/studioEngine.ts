/**
 * Draws a studio document and keeps its light current.
 *
 * The document flows in through `update`. Geometry changes go to the light
 * solver, which answers in the background; dimming, color and scene changes only
 * re-add light that is already solved, so they show immediately.
 */
import {
  BufferAttribute,
  BufferGeometry,
  Color,
  Group,
  Mesh,
  MeshStandardMaterial,
  NoToneMapping,
  PMREMGenerator,
  Raycaster,
  Scene,
  Vector2,
  Vector3,
  WebGLRenderer,
  type Texture,
  type WebGLRenderTarget,
} from "three";
import { shownFinish } from "../catalog/lamps";
import type { Catalog } from "../catalog/types";
import { daylightAt, outdoorsOf, type Daylight } from "../daylight/daylight";
import {
  assembleLights,
  automaticWhiteBalance,
  type LayerInfo,
  layerMix,
  LayerTable,
  type LightPlan,
  type PlacedFixture,
  type PlacedRun,
  withSun,
} from "../light/assemble";
import { isBlocked } from "../light/bvh";
import { SolverClient, type SolverOptions, type SolverStatus } from "../light/client";
import { cross, type SunLight } from "../light/lights";
import type { LayerMix, LightField } from "../light/solver";
import type { SolverMesh, Surfaces } from "../light/surfaces";
import { activeScene } from "../model/operations";
import type { SavedView, StudioDocument, Vec3, WallId } from "../model/types";
import { luminanceOf, type Rgb } from "../photometry/color";
import { sampleTable } from "../photometry/distribution";
import { boundsOf } from "../plan/geometry";
import { SceneBuilder } from "../scene/build";
import { averageRoughness, getFinish } from "../scene/finishes";
import { roomTop, wallBehind } from "../scene/frames";
import { finishOf, isIn, kindOfSurface, shellOf, spaceAt, topOf, type Space } from "../scene/shell";
import type { SceneGeometry, SceneMesh } from "../scene/types";
import { thisComputer, type TraceOptions } from "../trace/client";
import { UNLIT, type TraceView } from "../trace/room";
import { CameraRig, viewKey, type CameraMode, type CameraPose } from "./cameraRig";
import { cutawayFrom, wallOfRun, type HideGroup } from "./cutaway";
import { coarseTextures, DetailPictures, FineLayers } from "./detail";
import { ExteriorView } from "./exterior";
import { buildFixture, buildRun, disposeVisual, dressFixtures, fixtureMaterials, type FixtureVisual, type RunVisual } from "./fixtureMeshes";
import { FurnitureLibrary, placePart } from "./furniture";
import { pictureSize } from "./glowLine";
import { isFire } from "./linearMeshes";
import { createSharedUniforms, MaterialLibrary, MAX_HOLES } from "./materials";
import { averageOf, closestSamples } from "./nearby";
import { Overlay, type OverlayItem } from "./overlay";
import { CUT_TONE, DARKEST_ROOM, exposureFor, focusOn, SunlitAreas, sunRelief, TYPICAL_LUMINANCE } from "./exposure";
import { frameShot, PhotoFilm, shotAt } from "./photo";
import { PaneSet } from "./panes";
import { pickSurface, type Pickable, type SurfaceHit } from "./picking";
import { Pipeline } from "./pipeline";
import { PlanarReflection } from "./reflection";
import { overlapEdges } from "./seams";
import { placeSunWindows, SunPicture } from "./sunlight";
import { TracedRoom } from "./traced";
import { frameOf } from "./traceRoom";

export type Quality = "high" | "balanced" | "fast";

type QualitySettings = {
  samples: number;
  pixelRatio: number;
  roomPicture: number;
  paneReflections: number;
  floorReflection: boolean;
  /** Most pixels of the ray-traced picture on screen, which is enlarged to fit. */
  tracedPixels: number;
  /** Pixels along each side of the picture that tells where the sun shines. */
  sunPicture: number;
  /** Structure of materials finer than their textures. */
  details: boolean;
};

const QUALITY: Record<Quality, QualitySettings> = {
  high: { samples: 4, pixelRatio: 2, roomPicture: 256, paneReflections: 2, floorReflection: true, tracedPixels: 1_800_000, sunPicture: 2048, details: true },
  balanced: { samples: 4, pixelRatio: 1.5, roomPicture: 256, paneReflections: 1, floorReflection: true, tracedPixels: 1_200_000, sunPicture: 2048, details: true },
  fast: { samples: 0, pixelRatio: 1, roomPicture: 128, paneReflections: 0, floorReflection: false, tracedPixels: 700_000, sunPicture: 1024, details: false },
};

export type EngineOptions = {
  /** Folder with textures/ and models/, ending in a slash. */
  base: string;
  quality?: Quality;
  solver?: SolverOptions;
  tracer?: TraceOptions;
};

export type EngineStatus = SolverStatus & {
  /** Furniture files still on their way. */
  loading: number;
  /** Furniture whose file is missing or damaged. */
  missing: string[];
  /** The first lit picture is on screen. */
  ready: boolean;
  /** Counts up whenever a calculation has finished. */
  light: number;
};

/** The usual picture, one with every ray of light followed, or light levels in false color. */
export type DisplayMode = "picture" | "traced" | "lux";

export type PhotoOptions = {
  width: number;
  height: number;
  /** Pictures to average; more give cleaner edges and smoother blur. */
  shots: number;
  /** Rays for every pixel when the photo is ray-traced. */
  rays?: number;
  /** Radius of the lens opening, metres. 0 keeps everything sharp. */
  lens?: number;
  /** Defaults to what the screen shows. */
  display?: DisplayMode;
  onProgress?(share: number): void;
  signal?: AbortSignal;
};

type Drawn = Pickable & {
  /** Shown in one even tone. */
  plain?: boolean;
  mesh: Mesh<BufferGeometry, MeshStandardMaterial>;
  light: BufferAttribute;
  toward: BufferAttribute;
  /** The part of the light that comes straight from the sun. */
  sun: BufferAttribute;
  solver: SolverMesh;
  hideBehind?: HideGroup;
  /** Attributes that belong to a shared furniture model. */
  shared: string[];
};

/** `wall` is the one it hangs on. */
type Placed<T, V> = { placed: T; key: string; visual: V; wall: WallId | null };

const FADE_SECONDS = 0.8;
/** Plain light to see a room by before it has lamps, lux. */
const WORK_LUX = 95;
/** With less light outdoors than this, a room without lamps gets that plain light. */
const DARK_OUTSIDE = 2;
/** The view has to be still for this long before it is ray-traced, and then fades in, milliseconds. */
const STILL = 160;
const FADE_IN = 260;
/** A photo waits this long at most for light that is still being worked out, milliseconds. */
const LONGEST_WAIT = 180_000;
/** Sharper textures in ray-traced pictures. Every thread needs its own copy, 15 MB each, so small computers do without. */
const TRACED_LAYERS = thisComputer().memory > 4 ? 3 : 0;
/** Rays for every pixel until the ray-traced picture on screen is finished. */
const TRACED_RAYS = 96;

const lumaOf = (r: number, g: number, b: number) => 0.2126 * r + 0.7152 * g + 0.0722 * b;

/** Light from lamps that have an output; the other layers are the sky and the sun. */
const fromLamps = ({ zoneId, lumens }: LayerInfo) => zoneId !== null && lumens > 0;

export class StudioEngine {
  readonly rig: CameraRig;
  readonly overlay: Overlay;
  readonly canvas: HTMLCanvasElement;
  readonly renderer: WebGLRenderer;
  plan: LightPlan | null = null;
  geometry: SceneGeometry | null = null;
  document: StudioDocument | null = null;
  /** Average light on the surfaces per layer, for the automatic white balance here and in exports. */
  averages = new Map<number, Rgb>();

  onStatus: (status: EngineStatus) => void = () => {};
  /** Runs before every picture; overlays that follow the camera hook in here. */
  onFrame: () => void = () => {};
  /** The light on the surfaces changed. */
  onLight: () => void = () => {};
  onContextLost: () => void = () => {};
  /** The camera went into another room; null when it is above or outside the walls. */
  onRoom: (id: string | null) => void = () => {};
  /** How much of the ray-traced picture is done, from 0 to 1; null while there is none. */
  onTrace: (share: number | null) => void = () => {};
  /** Ray tracing doesn't work here. */
  onTraceError: (reason: Error) => void = () => {};

  private readonly scene = new Scene();
  private readonly fixtureGroup = new Group();
  private readonly shared = createSharedUniforms();
  private readonly details: DetailPictures;
  private readonly fine: FineLayers;
  private readonly materials: MaterialLibrary;
  private readonly furniture: FurnitureLibrary;
  private readonly exterior = new ExteriorView();
  private readonly sunPicture: SunPicture;
  private daylight: Daylight | null = null;
  private exteriorTimer = 0;
  private readonly panes: PaneSet;
  private readonly pmrem: PMREMGenerator;
  private readonly solver: SolverClient;
  private readonly builder = new SceneBuilder();
  private readonly layers = new LayerTable();
  private readonly floorMirror = new PlanarReflection(true);
  private readonly layer: HTMLDivElement;
  private readonly observer: ResizeObserver;
  private readonly settings: QualitySettings;
  private readonly raycaster = new Raycaster();
  private pipeline: Pipeline;
  private catalog: Catalog | null = null;

  private meshes: Drawn[] = [];
  private drawnScene = new Map<SceneMesh, Drawn>();
  private drawnModels = new Map<string, Drawn>();
  private fixtures = new Map<string, Placed<PlacedFixture, FixtureVisual>>();
  private runs = new Map<string, Placed<PlacedRun, RunVisual>>();
  private loading = 0;
  private modelTimer = 0;

  private field: LightField | null = null;
  private solved: Drawn[] = [];
  private surfaces: Surfaces | null = null;
  private lux = new Float32Array(0);
  private toward = new Float32Array(0);
  /** Share of each sample in the room's average brightness. */
  private weights = new Float32Array(0);
  private meanLux = 80;
  /** Light where each fixture is, by the id of its lamp, and the surface points it comes from. */
  private around = new Map<string, Rgb>();
  private near = new Map<string, { at: string; points: Uint32Array }>();
  private mix = new Map<number, LayerMix>();
  private fade: { from: Map<number, LayerMix>; to: Map<number, LayerMix>; elapsed: number } | null = null;
  private lightDirty = false;
  /** Walls cut through for the view from above, which look the same in any light. */
  private readonly cut = new MeshStandardMaterial({ color: "black", roughness: 1, envMapIntensity: 0, emissive: "#fff6ea" });
  private exposure = 0;
  private exposureTarget = 0.02;
  private brightness = TYPICAL_LUMINANCE;
  /** Taken off the exposure so that sun on the floor isn't just white. */
  private sunStops = 0;
  /** The same when the picture for reflections was made. */
  private picturedBrightness = TYPICAL_LUMINANCE;
  private mode: DisplayMode = "picture";

  private roomPicture: WebGLRenderTarget | null = null;
  private roomDue = 0;
  private roomPasses = 0;
  /** The room the camera is in, or was in last. */
  private space: Space | null = null;
  /** Id of the room the camera is in now. */
  private within: string | null | undefined;
  private roomTimer = 0;

  private raf = 0;
  private last = 0;
  private disposed = false;
  private width = 1;
  private height = 1;
  private scale = 1;
  private frameTime = 1 / 60;
  private moving = false;
  private photographing = false;
  private photoDisplay: DisplayMode | null = null;
  private lastPhoto: Promise<unknown> = Promise.resolve();
  private outside = false;
  private status: SolverStatus = { progress: 0, busy: true, error: null };
  private ready = false;
  private lightCount = 0;

  /** Made when it is first asked for: it takes a lot of memory. */
  private traced: TracedRoom | null = null;
  private readonly tracerOptions: TraceOptions | undefined;
  /** These count up when shapes, materials or lamps change, and when their light does. */
  private roomVersion = 0;
  private lightVersion = 0;
  /** The view that textures were last sharpened for. */
  private sharpened = "";
  /** What the ray tracer has been told so far. */
  private tracedRoom = -1;
  private tracedLight = -1;
  private tracedSharper = "";
  /** What the ray-traced picture shows, when it may begin, and when it was first seen. */
  private traceState = "";
  private traceDue = 0;
  private traceTimer = 0;
  private tracing = false;
  private tracedSince = 0;

  constructor(
    private readonly container: HTMLElement,
    options: EngineOptions,
  ) {
    this.settings = QUALITY[options.quality ?? "high"];
    this.tracerOptions = options.tracer;
    this.canvas = document.createElement("canvas");
    this.canvas.className = "studio-canvas";
    this.layer = document.createElement("div");
    this.layer.className = "studio-layer";
    container.append(this.canvas, this.layer);

    this.renderer = new WebGLRenderer({ canvas: this.canvas, antialias: false, powerPreference: "high-performance", alpha: false });
    this.renderer.toneMapping = NoToneMapping;
    this.renderer.setPixelRatio(1);
    this.canvas.addEventListener("webglcontextlost", this.lost);
    const anisotropy = Math.min(8, this.renderer.capabilities.getMaxAnisotropy());

    this.details = new DetailPictures(anisotropy);
    this.fine = new FineLayers(options.base, anisotropy, () => this.invalidate());
    const details = this.settings.details ? { pictures: this.details, fine: this.fine } : null;
    this.materials = new MaterialLibrary(
      options.base,
      this.shared,
      anisotropy,
      () => {
        this.roomVersion += 1;
        this.refreshRoomPicture();
      },
      details,
    );
    this.furniture = new FurnitureLibrary(options.base, this.shared, anisotropy, details && this.details);
    dressFixtures(details && this.details);
    this.sunPicture = new SunPicture(this.settings.sunPicture);
    this.panes = new PaneSet(this.scene, this.shared);
    this.pmrem = new PMREMGenerator(this.renderer);
    this.pipeline = new Pipeline(this.renderer, this.settings.samples);
    this.rig = new CameraRig(this.canvas, () => this.invalidate());
    this.overlay = new Overlay(this.layer);
    this.scene.add(this.exterior.mesh, this.fixtureGroup);
    this.scene.matrixWorldAutoUpdate = true;

    this.solver = new SolverClient(options.solver);
    this.solver.onScene = (surfaces, field, tag) => this.adoptField(surfaces, field, tag as Drawn[]);
    this.solver.onUpdate = (field, shown) => {
      this.averages = field.averages(this.weights);
      // Worked out ahead for another scene: nothing to see yet.
      if (!shown) return;
      const mix = this.targetMix();
      if (this.fade) this.fade.to = mix;
      else this.mix = mix;
      this.lightDirty = true;
      this.lightVersion += 1;
      if (!this.ready) this.ready = true;
      this.report();
      this.refreshRoomPicture();
      this.invalidate();
    };
    this.solver.onStatus = (status) => {
      this.status = status;
      // Taking away the last lamp of a zone finishes without new light, so updates alone don't tell.
      if (!status.busy) this.lightCount += 1;
      this.report();
      // Ray tracing waits for the final light.
      if (this.mode === "traced") this.invalidate();
    };

    this.observer = new ResizeObserver(() => this.resize());
    this.observer.observe(container);
    this.resize();
  }

  private report() {
    this.onStatus({ ...this.status, loading: this.loading, missing: [...this.furniture.failed], ready: this.ready, light: this.lightCount });
  }

  private lost = (event: Event) => {
    event.preventDefault();
    this.onContextLost();
  };

  // ---------------------------------------------------------------- document

  /** `interacting` favors a quick answer while something is being dragged. */
  update(document: StudioDocument, catalog: Catalog, interacting = false) {
    const before = this.document;
    this.document = document;
    const newCatalog = catalog !== this.catalog;
    this.catalog = catalog;
    const newRoom = !before || before.room !== document.room;
    const newScene = newRoom || before.elements !== document.elements;
    const newLights =
      newScene || newCatalog || before.fixtures !== document.fixtures || before.runs !== document.runs || before.zones !== document.zones || before.ies !== document.ies;

    if (newRoom) this.rig.setRoom(document.room);
    if (newScene) {
      const geometry = this.builder.build(document);
      const samePanes =
        this.geometry && this.geometry.panes.length === geometry.panes.length && geometry.panes.every((pane, i) => pane === this.geometry!.panes[i]);
      this.geometry = geometry;
      if (!samePanes) {
        this.panes.set(geometry.panes);
        this.panes.setRoom(this.roomPicture?.texture ?? null);
      }
      this.rig.setOpenings(geometry.openings);
      this.enterSpace(true);
      this.syncMeshes();
    }
    const newSun = !before || !sameTimes(before, document);
    if (this.geometry && (newLights || newSun)) {
      if (newLights || !this.plan) {
        this.plan = assembleLights(document, this.geometry, catalog, this.layers);
        this.syncFixtures(this.plan);
        this.roomVersion += 1;
      } else {
        this.plan = withSun(this.plan, document, this.geometry, this.layers);
      }
      this.solver.setLights(this.plan.lights, interacting);
      // Nothing to wait for in an unlit room.
      if (this.plan.lights.length === 0 && !this.ready) {
        this.ready = true;
        this.report();
      }
    }
    const newLook = newLights || before.scenes !== document.scenes || before.activeSceneId !== document.activeSceneId || before.view !== document.view;
    if (newLook || newSun) {
      const daylight = daylightAt(document.site, outdoorsOf(document));
      const newSky = daylight !== this.daylight;
      const jump = before !== null && !interacting && (before.activeSceneId !== document.activeSceneId || newSky);
      this.daylight = daylight;
      if (newSky) this.showSky(daylight, interacting, jump);
      this.setMix(jump);
    }
    this.invalidate();
  }

  /** The view outside. While the time is being dragged it is a coarser one, sharpened as soon as that stops. */
  private showSky({ sky }: Daylight, quick: boolean, smooth: boolean) {
    window.clearTimeout(this.exteriorTimer);
    this.exterior.set(sky, { quick, smooth });
    if (!quick) return;
    this.exteriorTimer = window.setTimeout(() => {
      this.exterior.set(sky);
      this.lightVersion += 1;
      this.refreshRoomPicture();
    }, 250);
  }

  /** Level and color of every layer in the scene that is on. */
  private targetMix() {
    const { document, plan } = this;
    if (!document || !plan) return this.mix;
    return layerMix(plan.layers, activeScene(document), this.daylight, this.whiteBalance);
  }

  private setMix(smooth: boolean) {
    const target = this.targetMix();
    if (smooth && this.mix.size > 0) {
      this.fade = { from: this.mix, to: target, elapsed: 0 };
    } else {
      this.mix = target;
      this.fade = null;
    }
    this.lightDirty = true;
    this.lightVersion += 1;
    this.refreshRoomPicture();
  }

  /** False while light is still being calculated or furniture is on its way. */
  get settled() {
    return this.ready && this.solver.finished && this.loading === 0;
  }

  /** Nothing lights the room: it has no lamps, and outside it is dark. */
  private get unlit() {
    const { document, plan } = this;
    if (!document || !plan) return false;
    if (plan.layers.some(fromLamps)) return false;
    return plan.lights.length === 0 || !this.daylight || luminanceOf(this.daylight.sky.daylight) < DARK_OUTSIDE;
  }

  /** White balance in use, for the readout next to the automatic setting. */
  get whiteBalance() {
    const { document, plan } = this;
    if (!document || !plan) return 3400;
    return document.view.whiteBalanceK ?? automaticWhiteBalance(plan.layers, activeScene(document), this.daylight, this.averages);
  }

  // ---------------------------------------------------------------- meshes

  private syncMeshes() {
    const { geometry } = this;
    if (!geometry) return;
    const next: Drawn[] = [];
    const keepScene = new Map<SceneMesh, Drawn>();
    for (const source of geometry.meshes) {
      const drawn = this.drawnScene.get(source) ?? this.drawSceneMesh(source);
      keepScene.set(source, drawn);
      next.push(drawn);
    }
    const keepModels = new Map<string, Drawn>();
    for (const placement of geometry.models) {
      const model = this.furniture.peek(placement.modelId);
      if (!model) {
        if (!this.furniture.failed.has(placement.modelId)) this.fetchModel(placement.modelId);
        continue;
      }
      model.parts.forEach((part, index) => {
        const key = JSON.stringify([placement.elementId, placement.modelId, index, placement.position, placement.rotation, placement.scale]);
        let drawn = this.drawnModels.get(key);
        if (!drawn) {
          const placed = placePart(part, placement);
          drawn = this.createDrawn(
            `${placement.elementId}/${index}`,
            { kind: "element", id: placement.elementId },
            null,
            placed.geometry,
            part.material,
            { positions: placed.positions, normals: placed.normals, indices: placed.indices, reflectance: part.reflectance, occludes: part.occludes, receives: true, twoSided: part.leaves, cellSize: 0.12 },
            ["uv", "uv1", "uv2", "color"],
          );
        }
        drawn.hideBehind = placement.hideBehind;
        keepModels.set(key, drawn);
        next.push(drawn);
      });
    }

    const kept = new Set(next);
    const old = new Map(this.meshes.map((drawn) => [drawn.id, drawn]));
    for (const drawn of next) {
      if (this.meshes.includes(drawn)) continue;
      this.borrowLight(drawn, old.get(drawn.id));
      this.scene.add(drawn.mesh);
    }
    for (const drawn of this.meshes) {
      if (kept.has(drawn)) continue;
      this.scene.remove(drawn.mesh);
      for (const name of drawn.shared) drawn.mesh.geometry.deleteAttribute(name);
      drawn.mesh.geometry.dispose();
    }
    this.meshes = next;
    this.roomVersion += 1;
    this.drawnScene = keepScene;
    this.drawnModels = keepModels;
    this.materials.setEnvironment(this.roomPicture?.texture ?? null);
    this.setEnvironment(this.roomPicture?.texture ?? null);
    const { left, right, top, bottom } = shellOf(this.document!.room).bounds;
    // Windows sit a hand deep in the walls.
    const reach = 0.25;
    this.sunPicture.setRoom(
      next.filter(({ solver }) => solver.occludes).map(({ mesh }) => mesh),
      [left - reach, -0.05, top - reach],
      [right + reach, roomTop(this.document!.room) + 0.05, bottom + reach],
    );

    if (this.unlit) this.lightDirty = true;
    window.clearTimeout(this.modelTimer);
    if (this.loading > 0 && !this.ready) this.waitForFurniture();
    else this.solve();
  }

  /** Furniture gets a moment to arrive, so the first picture has it in place. */
  private waitForFurniture() {
    window.clearTimeout(this.modelTimer);
    this.modelTimer = window.setTimeout(() => this.solve(), 2500);
  }

  private solve() {
    const { meshes } = this;
    this.solver.setScene(meshes.map((drawn) => drawn.solver), meshes);
  }

  private drawSceneMesh(source: SceneMesh): Drawn {
    const { owner } = source;
    const geometry = new BufferGeometry();
    geometry.setAttribute("position", new BufferAttribute(owner.kind === "surface" ? overlapEdges(source) : source.positions, 3));
    geometry.setAttribute("normal", new BufferAttribute(source.normals, 3));
    geometry.setAttribute("uv", new BufferAttribute(source.uvs, 2));
    geometry.setIndex(new BufferAttribute(source.indices, 1));
    const surface = owner.kind === "surface" ? kindOfSurface(owner.id) : "wall";
    const use = surface === "wall" ? "plain" : surface;
    const drawn = this.createDrawn(source.id, owner, source.finish, geometry, source.plain ? this.cut : this.materials.get(source.finish, use, source.twoSided === true), {
      positions: source.positions,
      normals: source.normals,
      indices: source.indices,
      reflectance: getFinish(source.finish).reflectance,
      occludes: source.occludes,
      receives: source.receives,
      twoSided: source.twoSided,
      cellSize: source.cellSize,
    });
    drawn.hideBehind = source.hideBehind;
    drawn.plain = source.plain;
    return drawn;
  }

  private createDrawn(
    id: string,
    owner: Drawn["owner"],
    finish: string | null,
    geometry: BufferGeometry,
    material: MeshStandardMaterial,
    solver: SolverMesh,
    shared: string[] = [],
  ): Drawn {
    const count = solver.positions.length;
    const light = new BufferAttribute(new Float32Array(count), 3);
    const toward = new BufferAttribute(new Float32Array(count), 3);
    const sun = new BufferAttribute(new Float32Array(count / 3), 1);
    geometry.setAttribute("aLight", light);
    geometry.setAttribute("aToward", toward);
    geometry.setAttribute("aSun", sun);
    const mesh = new Mesh(geometry, material);
    mesh.name = id;
    mesh.matrixAutoUpdate = false;
    return { id, owner, finish, mesh, light, toward, sun, solver, shared, positions: solver.positions, normals: solver.normals, indices: solver.indices, visible: true };
  }

  /** Something plausible until the solver answers: the light it had before, or the room's average. */
  private borrowLight(drawn: Drawn, before: Drawn | undefined) {
    const { light, toward, sun } = drawn;
    if (before && before.light.array.length === light.array.length) {
      (light.array as Float32Array).set(before.light.array as Float32Array);
      (toward.array as Float32Array).set(before.toward.array as Float32Array);
      (sun.array as Float32Array).set(before.sun.array as Float32Array);
      return;
    }
    const average = [0, 0, 0];
    if (before && before.light.count > 0) {
      const { array } = before.light;
      for (let i = 0; i < array.length; i += 1) average[i % 3] += array[i] / before.light.count;
    } else {
      average.fill(this.ready ? this.meanLux * 0.6 : 20);
    }
    for (let i = 0; i < light.array.length; i += 1) light.array[i] = average[i % 3];
  }

  private fetchModel(id: string) {
    this.loading += 1;
    this.report();
    void this.furniture.load(id).then(() => {
      this.loading -= 1;
      if (this.disposed) return;
      this.report();
      if (this.loading === 0) this.syncMeshes();
      else if (!this.ready) this.waitForFurniture();
      this.invalidate();
    });
  }

  private syncFixtures(plan: LightPlan) {
    const { room, elements } = this.document!;
    const fixtures = new Map<string, Placed<PlacedFixture, FixtureVisual>>();
    for (const placed of plan.fixtures) {
      const { fixture, product } = placed;
      const key = JSON.stringify([fixture.position, fixture.normal, fixture.tilt, fixture.heading, fixture.drop, shownFinish(fixture.product), product.family.id, product.option.id, product.option.form, placed.cord]);
      const before = this.fixtures.get(fixture.id);
      let visual = before?.visual;
      if (!before || before.key !== key) {
        if (before) this.removeVisual(before.visual.group);
        visual = buildFixture(placed);
        this.fixtureGroup.add(visual.group);
      }
      const wall = fixture.mount === "wall" ? wallBehind(room, fixture.position, fixture.normal) : null;
      fixtures.set(fixture.id, { placed, key, visual: visual!, wall });
    }
    for (const [id, { visual }] of this.fixtures) if (!fixtures.has(id)) this.removeVisual(visual.group);
    this.fixtures = fixtures;

    const runs = new Map<string, Placed<PlacedRun, RunVisual>>();
    for (const placed of plan.runs) {
      const key = JSON.stringify([placed.start, placed.end, placed.litStart, placed.litEnd, placed.axis, placed.cables, placed.run.product.finish, placed.product.family.id]);
      const before = this.runs.get(placed.run.id);
      let visual = before?.visual;
      if (!before || before.key !== key) {
        if (before) this.removeVisual(before.visual.group);
        visual = buildRun(placed);
        this.fixtureGroup.add(visual.group);
      }
      runs.set(placed.run.id, { placed, key, visual: visual!, wall: wallOfRun(room, elements, placed) });
    }
    for (const [id, { visual }] of this.runs) if (!runs.has(id)) this.removeVisual(visual.group);
    this.runs = runs;

    this.openCeilings();
    this.setEnvironment(this.roomPicture?.texture ?? null);
  }

  /** Openings for recessed lights. A home can have more than fit; then those farthest from the camera's room stay closed. */
  private openCeilings() {
    let holes = [...this.fixtures.values()].flatMap(({ visual: { hole } }) => (hole ? [hole] : []));
    const { space } = this;
    if (holes.length > MAX_HOLES && space) {
      const far = holes.map((hole) => ({ hole, distance: isIn(space, [hole.x, hole.z]) ? 0 : Math.hypot(hole.x - space.middle[0], hole.z - space.middle[1]) }));
      holes = far.sort((a, b) => a.distance - b.distance).slice(0, MAX_HOLES).map(({ hole }) => hole);
    }
    const { uHoles, uHoleTurn, uHoleCount } = this.shared;
    holes.forEach((hole, i) => {
      uHoles.value[i].set(hole.x, hole.y, hole.z, hole.square ? -hole.radius : hole.radius);
      uHoleTurn.value[i] = hole.turn;
    });
    uHoleCount.value = holes.length;
  }

  private removeVisual(group: Group) {
    this.fixtureGroup.remove(group);
    disposeVisual(group);
  }

  // ---------------------------------------------------------------- light

  private adoptField(surfaces: Surfaces, field: LightField, meshes: Drawn[]) {
    this.surfaces = surfaces;
    this.field = field;
    this.solved = meshes;
    this.lux = new Float32Array(surfaces.sampleCount * 3);
    this.toward = new Float32Array(surfaces.sampleCount * 3);
    this.weights = new Float32Array(surfaces.sampleCount);
    let total = 0;
    meshes.forEach((drawn, index) => {
      const offset = surfaces.meshOffset[index];
      if (offset < 0) return;
      const reflectance = lumaOf(...drawn.solver.reflectance);
      for (let i = 0; i < drawn.positions.length / 3; i += 1) {
        this.weights[offset + i] = surfaces.area[offset + i] * Math.sqrt(reflectance);
        total += surfaces.area[offset + i];
      }
    });
    for (let i = 0; i < this.weights.length; i += 1) this.weights[i] /= total;
    this.near.clear();
    if (this.unlit) this.lightDirty = true;
  }

  private composeLight() {
    const { field, surfaces, lux, toward, weights, plan } = this;
    this.lightDirty = false;
    if (this.unlit && (this.photoDisplay ?? this.mode) !== "lux") {
      this.layWorkLight();
      return;
    }
    if (!field || !surfaces || !plan) return;
    // Until the first lamp is solved, or daylight in a room without lamps, surfaces keep the light they have.
    const lamps = plan.layers.filter(fromLamps);
    const awaited = lamps.length > 0 ? lamps : plan.layers.filter(({ zoneId }) => zoneId === null);
    const solved = field.layerIds;
    if (awaited.length > 0 && !awaited.some(({ index }) => solved.includes(index))) return;
    field.compose(this.mix, lux, toward);
    const current = this.currentSun();
    const sun = current?.sun;
    const straight = sun ? field.directOf(sun.layer) : null;
    const sunlit = new SunlitAreas();
    this.solved.forEach((drawn, index) => {
      const offset = surfaces.meshOffset[index];
      if (offset < 0) return;
      const from = offset * 3;
      const to = from + drawn.light.array.length;
      (drawn.light.array as Float32Array).set(lux.subarray(from, to));
      (drawn.toward.array as Float32Array).set(toward.subarray(from, to));
      drawn.light.needsUpdate = true;
      drawn.toward.needsUpdate = true;
      // In shares of the sun's full light, which the shader knows in color.
      const own = drawn.sun.array as Float32Array;
      if (straight) {
        const reflected = (lumaOf(...drawn.solver.reflectance) * current!.mix.level) / Math.PI;
        for (let i = 0; i < own.length; i += 1) {
          own[i] = straight[offset + i] / sun!.output;
          if (own[i] > 0) sunlit.add(surfaces.area[offset + i], straight[offset + i] * reflected);
        }
      } else own.fill(0);
      drawn.sun.needsUpdate = true;
    });

    // Average of square roots: a few bright scallops don't darken the picture.
    let soft = 0;
    let mean = 0;
    let area = 0;
    for (let i = 0; i < weights.length; i += 1) {
      const value = lumaOf(lux[i * 3], lux[i * 3 + 1], lux[i * 3 + 2]);
      soft += Math.sqrt(value) * weights[i];
      mean += value * surfaces.area[i];
      area += surfaces.area[i];
    }
    this.meanLux = mean / Math.max(area, 1e-6);
    this.shared.uMeanLux.value = this.meanLux;
    this.lightFixtures((id, at) => {
      const key = at.join();
      let near = this.near.get(id);
      if (near?.at !== key) this.near.set(id, (near = { at: key, points: closestSamples(surfaces.samples, at) }));
      return averageOf(lux, near.points);
    });
    const brightness = Math.max(DARKEST_ROOM, soft ** 2 / Math.PI);
    this.setBrightness(brightness, sunRelief(sunlit, brightness, area));
    this.onLight();
  }

  private lightFixtures(light: (id: string, at: Vec3) => Rgb) {
    this.around.clear();
    for (const { placed } of this.fixtures.values()) {
      const id = `fixture/${placed.fixture.id}`;
      this.around.set(id, light(id, placed.position));
    }
    for (const { placed } of this.runs.values()) {
      const id = `run/${placed.run.id}`;
      this.around.set(id, light(id, [0, 1, 2].map((k) => (placed.litStart[k] + placed.litEnd[k]) / 2) as Vec3));
    }
  }

  /** The sun, or the moon, that shines into the room. While one scene fades into another it can still be the old one's. */
  private currentSun() {
    let current: { sun: SunLight; mix: LayerMix } | null = null;
    for (const light of this.plan?.lights ?? []) {
      const mix = light.kind === "sun" && this.mix.get(light.layer);
      if (mix && mix.level > (current?.mix.level ?? 0)) current = { sun: light as SunLight, mix };
    }
    return current;
  }

  /** Points the sharp sunlight of the live picture. */
  private placeSun() {
    const { shared } = this;
    const plain = this.unlit && (this.photoDisplay ?? this.mode) !== "lux";
    const current = plain ? null : this.currentSun();
    shared.uSunOn.value = current ? 1 : 0;
    if (!current) return;
    const { sun, mix } = current;
    shared.uSunLux.value.fromArray(mix.color).multiplyScalar(sun.output * mix.level);
    placeSunWindows(shared, sun.panes);
    this.sunPicture.aim(shared, [-sun.axis[0], -sun.axis[1], -sun.axis[2]]);
    this.sunPicture.render(this.renderer);
  }

  /** Shows a room without lamps. It comes from above and one side, so that shapes stand out. */
  private layWorkLight() {
    for (const { light, toward, sun, normals } of this.meshes) {
      const lux = light.array as Float32Array;
      for (let i = 0; i < lux.length; i += 3) lux.fill(WORK_LUX * (0.85 + 0.15 * normals[i + 1] + 0.06 * normals[i]), i, i + 3);
      (toward.array as Float32Array).fill(0);
      (sun.array as Float32Array).fill(0);
      light.needsUpdate = true;
      toward.needsUpdate = true;
      sun.needsUpdate = true;
    }
    this.meanLux = WORK_LUX;
    this.shared.uMeanLux.value = WORK_LUX;
    this.lightFixtures(() => [WORK_LUX, WORK_LUX, WORK_LUX]);
    this.setBrightness(TYPICAL_LUMINANCE);
    this.onLight();
  }

  private setBrightness(value: number, sunStops = 0) {
    this.brightness = value;
    this.sunStops = sunStops;
    // Reflections dim with the room, so nothing glows after the light has gone.
    this.shared.uRoomLevel.value = value / this.picturedBrightness;
  }

  private updateExposure(seconds: number): boolean {
    const target = exposureFor(this.brightness, (this.document?.view.exposure ?? 0) - this.sunStops);
    this.exposureTarget = target;
    if (this.exposure === 0 || !this.ready) {
      this.exposure = target;
      return false;
    }
    const step = 1 - Math.exp(-seconds / 0.16);
    const next = Math.exp(Math.log(this.exposure) + (Math.log(target) - Math.log(this.exposure)) * step);
    const done = Math.abs(Math.log(next / target)) < 0.004;
    this.exposure = done ? target : next;
    return !done;
  }

  private advanceFade(seconds: number): boolean {
    const { fade } = this;
    if (!fade) return false;
    fade.elapsed += seconds;
    const t = Math.min(1, fade.elapsed / FADE_SECONDS);
    const k = t * t * (3 - 2 * t);
    this.exterior.fade(k);
    // Only one sun can have sharp shadows, so another scene's goes before this one's comes.
    const suns = new Map(this.plan?.layers.filter(({ colorMode }) => colorMode === "sun").map(({ index }) => [index, true]));
    const mix = new Map<number, LayerMix>();
    for (const layer of new Set([...fade.from.keys(), ...fade.to.keys()])) {
      const from = fade.from.get(layer) ?? { level: 0, color: fade.to.get(layer)!.color };
      const to = fade.to.get(layer) ?? { level: 0, color: from.color };
      // Even steps for the eye, not for the light meter.
      let level = (Math.sqrt(from.level) + (Math.sqrt(to.level) - Math.sqrt(from.level)) * k) ** 2;
      if (suns.has(layer) && (from.level === 0) !== (to.level === 0)) level = k < 0.5 ? from.level * (1 - 2 * k) ** 2 : to.level * (2 * k - 1) ** 2;
      mix.set(layer, { level, color: [0, 1, 2].map((i) => from.color[i] + (to.color[i] - from.color[i]) * k) as LayerMix["color"] });
    }
    this.mix = t >= 1 ? fade.to : mix;
    if (t >= 1) this.fade = null;
    this.lightDirty = true;
    this.lightVersion += 1;
    return true;
  }

  /** Brightness of every lens and shade as seen from `eye`. */
  private setLenses(eye: Vector3, ceiling: number) {
    const soften = (value: number, limit: number) => limit * (1 - Math.exp(-value / limit));
    /** A lens or shade in the light around it, plus what it gives itself. */
    const show = (color: Color, id: string, white: number, tint: readonly number[], value: number) => {
      const [r, g, b] = (this.around.get(id) ?? [this.meanLux, this.meanLux, this.meanLux]).map((lux) => (lux / Math.PI) * white);
      color.setRGB(tint[0] * value + r, tint[1] * value + g, tint[2] * value + b);
    };
    for (const { placed, visual } of this.fixtures.values()) {
      const { lens } = visual;
      if (!lens) continue;
      const mix = this.mix.get(placed.layer);
      const id = `fixture/${placed.fixture.id}`;
      const white = visual.diffuse ? UNLIT.shade : UNLIT.lens;
      if (!mix || mix.level <= 0) {
        show(lens.material.color, id, white, [0, 0, 0], 0);
        continue;
      }
      let value: number;
      if (visual.diffuse) {
        value = soften((placed.product.lumens * mix.level) / (Math.PI * visual.lensArea), ceiling * 0.03);
      } else {
        value = soften(this.candela(placed.position, placed.axis, placed.front, placed.product.table, eye, visual.lensArea) * placed.product.lumens * mix.level, ceiling);
      }
      show(lens.material.color, id, white, mix.color, value);
    }
    for (const { placed, visual } of this.runs.values()) {
      const mix = this.mix.get(placed.layer);
      const id = `run/${placed.run.id}`;
      if (visual.glowWidth) {
        // Fire and tubes are the same from all sides. Of a fire nothing is left when it is out.
        const { level, color } = mix ?? { level: 0, color: [0, 0, 0] };
        show(visual.lens.material.color, id, isFire(placed) ? 0 : UNLIT.shade, color, soften((placed.product.lumensPerMeter * level) / (Math.PI * visual.glowWidth), ceiling * 0.03));
        continue;
      }
      if (!mix || mix.level <= 0) {
        show(visual.lens.material.color, id, UNLIT.lens, [0, 0, 0], 0);
        continue;
      }
      const middle: Vec3 = [0, 1, 2].map((i) => (placed.litStart[i] + placed.litEnd[i]) / 2) as Vec3;
      const along = [0, 1, 2].map((i) => (placed.end[i] - placed.start[i]) / Math.max(placed.length, 1e-6)) as Vec3;
      const perMeter = this.candela(middle, placed.axis, along, placed.product.table, eye, visual.lensWidth);
      const value = soften(perMeter * placed.product.lumensPerMeter * mix.level, ceiling * 0.5);
      show(visual.lens.material.color, id, UNLIT.lens, mix.color, value);
    }
  }

  /** Luminance per lumen toward `eye` for a lens of the given area. */
  private candela(position: Vec3, axis: Vec3, front: Vec3, table: PlacedFixture["product"]["table"], eye: Vector3, area: number) {
    const d: Vec3 = [eye.x - position[0], eye.y - position[1], eye.z - position[2]];
    const l = Math.hypot(...d) || 1;
    const along = (d[0] * axis[0] + d[1] * axis[1] + d[2] * axis[2]) / l;
    if (along <= 0) return 0;
    const side = cross(axis, front);
    const c = Math.atan2(d[0] * side[0] + d[1] * side[1] + d[2] * side[2], d[0] * front[0] + d[1] * front[1] + d[2] * front[2]);
    return sampleTable(table, Math.acos(Math.min(1, along)), c < 0 ? c + Math.PI * 2 : c) / (area * Math.max(along, 0.2));
  }

  // ---------------------------------------------------------------- reflections

  /** Reflections show the room the camera is in. From outside, that is the one it was in last, or the largest. */
  private enterSpace(again = false) {
    const { room } = this.document!;
    const { spaces } = shellOf(room);
    const { x, y, z } = this.rig.camera.position;
    const inside = y < roomTop(room) ? spaceAt(room, x, z) : null;
    const within = inside?.id ?? null;
    if (within !== this.within) {
      this.within = within;
      this.onRoom(within);
    }
    const space = inside ?? spaces.find(({ id }) => id === this.space?.id) ?? spaces.reduce((most, one) => (one.size > most.size ? one : most));
    if (space.id === this.space?.id && !again) return;
    const other = this.space !== null && space.id !== this.space.id;
    this.space = space;
    const { left, right, top, bottom } = boundsOf(space.outline);
    const height = space.ceiling.type === "tray" ? space.height + space.ceiling.rise : topOf(space);
    const { uBoxMin, uBoxMax, uProbe } = this.shared;
    uBoxMin.value.set(left, 0, top);
    uBoxMax.value.set(right, height, bottom);
    uProbe.value.set(space.middle[0], Math.min(1.5, height * 0.55), space.middle[1]);
    if (!other) return;
    this.openCeilings();
    this.refreshRoomPicture();
  }

  private refreshRoomPicture() {
    // The second pass picks up reflections of reflections.
    this.roomPasses = 2;
    this.waitForRoom(120);
    this.invalidate();
  }

  private waitForRoom(milliseconds: number) {
    this.roomDue = performance.now() + milliseconds;
    window.clearTimeout(this.roomTimer);
    this.roomTimer = window.setTimeout(() => this.invalidate(), milliseconds + 5);
  }

  private captureRoom() {
    this.roomPasses -= 1;
    if (this.roomPasses > 0) this.waitForRoom(200);
    for (const { mesh } of this.meshes) mesh.visible = true;
    for (const { visual } of this.placedLights()) visual.group.visible = true;
    this.exterior.mesh.visible = true;
    this.panes.setVisible(() => false);
    this.shared.uMirrorOn.value = 0;
    const heat = this.shared.uHeat.value;
    this.shared.uHeat.value = 0;
    this.setLenses(this.shared.uProbe.value, 14 / this.exposure);
    // The last picture may be of a much darker room. Brightened as much as this one is, it would burn out, and stay so.
    this.shared.uRoomLevel.value = Math.min(1, this.shared.uRoomLevel.value);
    pictureSize.value.setScalar(this.settings.roomPicture);
    const before = this.roomPicture;
    this.roomPicture = this.pmrem.fromScene(this.scene, 0, 0.05, 100, { size: this.settings.roomPicture, position: this.shared.uProbe.value });
    this.shared.uHeat.value = heat;
    this.picturedBrightness = this.brightness;
    this.shared.uRoomLevel.value = 1;
    before?.dispose();
    this.materials.setEnvironment(this.roomPicture.texture);
    this.setEnvironment(this.roomPicture.texture);
    this.panes.setRoom(this.roomPicture.texture);
  }

  /** Room reflections on furniture and fixtures. */
  private setEnvironment(texture: WebGLRenderTarget["texture"] | null) {
    for (const material of [...this.furniture.materials(), ...fixtureMaterials()]) {
      if (material.envMap === texture) continue;
      const first = material.envMap === null || texture === null;
      material.envMap = texture;
      if (first) material.needsUpdate = true;
    }
  }

  // ---------------------------------------------------------------- frames

  invalidate() {
    if (this.raf || this.disposed) return;
    this.raf = requestAnimationFrame(this.frame);
  }

  private frame = (now: number) => {
    this.raf = 0;
    if (this.disposed || !this.document || this.photographing) return;
    const seconds = this.moving ? Math.min(0.1, (now - this.last) / 1000) : 1 / 60;
    if (this.moving) this.adaptResolution((now - this.last) / 1000);
    this.last = now;
    const travelling = this.rig.update(seconds);
    // The rooms on the way of a flight don't matter.
    if (!this.rig.isFlying) this.enterSpace();
    const fading = this.advanceFade(seconds);
    if (this.lightDirty) this.composeLight();
    const adapting = this.updateExposure(seconds);
    if (this.ready && this.roomPasses > 0 && performance.now() >= this.roomDue && !fading && !adapting) this.captureRoom();
    const wasMoving = this.moving;
    this.moving = travelling || fading || adapting;
    const traced = this.mode === "traced" ? this.trace(now) : null;
    if (traced) {
      this.tracedSince ||= now;
      const share = Math.min(1, (now - this.tracedSince) / FADE_IN);
      this.drawTraced(traced, share);
      if (share < 1) this.invalidate();
    } else {
      this.tracedSince = 0;
      // The last frame of a movement is drawn at full sharpness.
      this.draw(this.moving ? this.scale : 1);
    }
    if (this.moving || wasMoving) this.invalidate();
    else this.sharpen();
  };

  /** Fetches sharper pictures of the textures that are too coarse for the view. */
  private sharpen(height = this.canvas.height) {
    if (!this.settings.details || !this.ready) return;
    const { camera } = this.rig;
    const view = `${viewKey(camera)} ${height} ${this.roomVersion}`;
    if (view === this.sharpened) return;
    this.sharpened = view;
    const surfaces = this.meshes.flatMap(({ finish, visible, positions }) => {
      const texture = finish && visible ? getFinish(finish).texture : undefined;
      return texture ? [{ positions, texture }] : [];
    });
    this.fine.want(coarseTextures(surfaces, camera, height));
  }

  /** Lowers the resolution while moving on slow graphics hardware. */
  private adaptResolution(seconds: number) {
    this.frameTime += (Math.min(0.5, seconds) - this.frameTime) * 0.15;
    if (this.frameTime > 1 / 26) this.scale = Math.max(0.4, this.scale * 0.92);
    else if (this.frameTime < 1 / 50) this.scale = Math.min(1, this.scale * 1.04);
  }

  /** Pixels of the picture on screen, with their number changed by `scale` each way. */
  private setPixels(scale: number) {
    const ratio = Math.min(window.devicePixelRatio || 1, this.settings.pixelRatio) * scale;
    const w = Math.max(2, Math.round(this.width * ratio));
    const h = Math.max(2, Math.round(this.height * ratio));
    if (this.canvas.width !== w || this.canvas.height !== h) this.renderer.setSize(w, h, false);
    this.pipeline.setSize(w, h);
    return { w, h };
  }

  private draw(scale: number) {
    const { w, h } = this.setPixels(scale);
    this.renderPicture(w, h, null);
    this.onFrame();
    this.overlay.render(this.renderer, this.rig.camera);
  }

  private drawTraced(picture: Texture, share: number) {
    this.setPixels(1);
    this.pipeline.settings.exposure = this.exposure;
    this.pipeline.settings.flat = false;
    const { width, height } = picture.image as { width: number; height: number };
    this.pipeline.renderTraced(picture, width, height, share);
    this.onFrame();
    this.overlay.render(this.renderer, this.rig.camera);
  }

  // ---------------------------------------------------------------- ray tracing

  /** Keeps a ray-traced picture of the view going. Returns it once there is something to see. */
  private trace(now: number): Texture | null {
    const state = [viewKey(this.rig.camera), this.exposure.toPrecision(7), this.width, this.height, this.roomVersion, this.lightVersion].join(" ");
    if (state !== this.traceState) {
      this.traceState = state;
      this.stopTracing();
      this.traceDue = now + STILL;
      this.traceTimer = window.setTimeout(() => this.invalidate(), STILL + 5);
    }
    if (!this.tracing) {
      if (now < this.traceDue || this.moving || !this.settled || this.fine.busy || !this.geometry || !this.plan) return null;
      this.startTracing();
    }
    return this.traced?.picture() ?? null;
  }

  private startTracing() {
    this.tracing = true;
    this.onTrace(0);
    const ratio = Math.min(window.devicePixelRatio || 1, this.settings.pixelRatio);
    const scale = Math.min(ratio, Math.sqrt(this.settings.tracedPixels / (this.width * this.height)));
    const traced = this.prepareTracer();
    traced.start(
      this.traceView(traced, Math.max(2, Math.round(this.width * scale)), Math.max(2, Math.round(this.height * scale))),
      TRACED_RAYS,
      () => {
        this.onTrace(traced.progress);
        this.invalidate();
      },
      (reason) => {
        this.stopTracing();
        this.onTraceError(reason);
      },
    );
  }

  private stopTracing() {
    window.clearTimeout(this.traceTimer);
    if (!this.tracing) return;
    this.tracing = false;
    this.traced?.stop();
    this.onTrace(null);
  }

  /** Tells the ray tracer what has changed since it was last used. */
  private prepareTracer() {
    const traced = (this.traced ??= new TracedRoom(this.renderer, this.tracerOptions));
    const sharper = this.fine.sharpest(TRACED_LAYERS);
    const names = [...sharper.keys()].join(" ");
    if (traced.broken || this.tracedRoom !== this.roomVersion) {
      this.tracedRoom = this.roomVersion;
      this.tracedLight = -1;
      traced.setRoom(
        {
          meshes: this.meshes.map((drawn) => ({ ...drawn, open: drawn.owner.kind === "surface" && kindOfSurface(drawn.owner.id) === "ceiling" })),
          panes: this.geometry!.panes,
          fixtures: [...this.fixtures.values()],
          runs: [...this.runs.values()],
          plan: this.plan!,
        },
        sharper,
      );
    } else if (this.tracedSharper !== names) {
      traced.setSharper(sharper);
    }
    this.tracedSharper = names;
    if (this.tracedLight !== this.lightVersion) {
      this.tracedLight = this.lightVersion;
      // To the ray tracer they are lamps that are off, in just enough light for this tone.
      for (const { plain, light } of this.meshes) if (plain) light.array.fill((CUT_TONE * Math.PI) / (this.exposure * UNLIT.lens));
      traced.setLight((model) => model.light(this.plan!.lights, this.mix, this.around, this.exterior.surroundings(), this.unlit));
    }
    return traced;
  }

  /** What the camera sees now, for the ray tracer. `lens` is the radius of its opening, `focus` how far ahead it is sharp. */
  private traceView(traced: TracedRoom, width: number, height: number, lens = 0, focus = 3): TraceView {
    const { exposure, rig } = this;
    const eye = new Vector3().setFromMatrixPosition(rig.camera.matrixWorld);
    const hidden = traced.hiddenBy(this.cutaway(eye));
    const dark = 0.028 / exposure;
    return {
      ...frameOf(rig.camera, width, height),
      lens,
      focus,
      hidden,
      backdrop: hidden ? [dark, dark * 1.04, dark * 1.12] : null,
      outside: this.exterior.brightness(exposure),
      glowLimit: 90 / exposure,
      clamp: (100 * 0.18) / exposure,
    };
  }

  /** One complete picture with reflections, into `target` or onto the screen. */
  renderPicture(width: number, height: number, target: WebGLRenderTarget | null) {
    const { rig, pipeline, renderer, shared } = this;
    const { camera } = rig;
    camera.updateMatrixWorld();
    const eye = new Vector3().setFromMatrixPosition(camera.matrixWorld);
    const lux = (this.photoDisplay ?? this.mode) === "lux";
    shared.uHeat.value = lux ? 1 : 0;
    pipeline.settings.flat = lux;
    pipeline.settings.exposure = this.exposure;
    this.showFrom(eye);
    this.cut.emissiveIntensity = lux ? CUT_TONE / 2 : CUT_TONE / this.exposure;
    this.exterior.setExposure(this.exposure);
    this.placeSun();
    const backdrop = lux ? 0.012 : 0.028 / this.exposure;
    renderer.setClearColor(new Color(backdrop, backdrop * 1.04, backdrop * 1.12), 1);

    const lens = 90 / this.exposure;
    pictureSize.value.set(width, height);
    shared.uMirrorOn.value = 0;
    this.panes.useRoomPicture();
    if (!lux && rig.mode !== "plan" && !this.outside) {
      const { perspective } = rig;
      const walls = this.surfaces?.bvh;
      const sees = (x: number, y: number, z: number) => !walls || !isBlocked(walls, eye.x, eye.y, eye.z, x, y, z);
      if (this.settings.floorReflection && this.floorIsPolished()) {
        this.floorMirror.setSize(width * 0.5, height * 0.5);
        const floor = this.meshes.filter((drawn) => drawn.owner.kind === "surface" && kindOfSurface(drawn.owner.id) === "floor");
        for (const { mesh } of floor) mesh.visible = false;
        this.setLenses(new Vector3(eye.x, -eye.y, eye.z), 30 / this.exposure);
        pictureSize.value.set(width * 0.5, height * 0.5);
        const drawn = this.floorMirror.render(renderer, this.scene, perspective, new Vector3(0, 0, 0), new Vector3(0, 1, 0), floor.map(({ mesh }) => mesh));
        for (const { mesh } of floor) mesh.visible = true;
        if (drawn) {
          shared.uMirror.value = this.floorMirror.target.texture;
          shared.uMirrorMatrix.value.copy(this.floorMirror.matrix);
          shared.uMirrorLevels.value = this.floorMirror.levels;
        }
        if (this.settings.paneReflections > 0) {
          this.panes.render(renderer, this.scene, perspective, this.settings.paneReflections, width, height, (mirrored) => this.setLenses(mirrored, lens), sees);
        }
        shared.uMirrorOn.value = drawn ? 1 : 0;
      } else if (this.settings.paneReflections > 0) {
        this.panes.render(renderer, this.scene, perspective, this.settings.paneReflections, width, height, (mirrored) => this.setLenses(mirrored, lens), sees);
      }
    }
    this.setLenses(eye, lens);
    pictureSize.value.set(width, height);
    pipeline.render(this.scene, camera, target);
  }

  /** Ends fades at once, so a photo shows the scene as it will settle. */
  private settleLight() {
    if (this.fade) {
      this.exterior.fade(1);
      this.mix = this.fade.to;
      this.fade = null;
      this.lightDirty = true;
      this.lightVersion += 1;
    }
    if (this.lightDirty) this.composeLight();
    this.updateExposure(0);
    this.exposure = this.exposureTarget;
    while (this.ready && this.roomPasses > 0) this.captureRoom();
    window.clearTimeout(this.roomTimer);
  }

  /** Until the light and the furniture that were asked for are there, or for as long as anyone would wait. */
  private async whenSettled(signal?: AbortSignal) {
    const end = performance.now() + LONGEST_WAIT;
    while (!this.settled && performance.now() < end) {
      signal?.throwIfAborted();
      await new Promise((resolve) => setTimeout(resolve, 40));
      if (this.disposed) throw new DOMException("The view was closed", "AbortError");
    }
  }

  /** Seconds a ray-traced photo takes here, as far as known. */
  tracingTime(width: number, height: number, rays: number): number | null {
    const speed = this.traced?.speed;
    return speed ? (width * height * rays) / speed : null;
  }

  /** The current view as a finished picture of any size, without marks. Photos are taken one after another. */
  photograph(options: PhotoOptions): Promise<HTMLCanvasElement> {
    const next = this.lastPhoto.then(() => this.takePhoto(options));
    this.lastPhoto = next.catch(() => {});
    return next;
  }

  private async takePhoto({ width, height, shots, rays = 0, lens = 0, display = this.mode, onProgress, signal }: PhotoOptions) {
    if (this.disposed) throw new DOMException("The view was closed", "AbortError");
    await this.whenSettled(signal);
    if (rays > 0) {
      this.stopTracing();
      this.traceState = "";
    }
    const { renderer, rig } = this;
    // Many shifted pictures smooth the edges, so each one can do without.
    const pipeline = new Pipeline(renderer, 0);
    pipeline.settings.smoothEdges = rays > 0;
    const film = new PhotoFilm(renderer, width, height);
    const screen = this.pipeline;
    const pose = rig.pose();
    const tall = width < height && this.width >= this.height;
    // Only while drawing: clicks in between still mean what is on screen.
    const look = () => {
      rig.setAspect(width / height);
      if (tall && rig.mode !== "plan") rig.jumpTo(pose);
      rig.camera.updateMatrixWorld();
    };
    const lookAway = () => {
      rig.setAspect(this.width / this.height);
      if (tall && rig.mode !== "plan") rig.jumpTo(pose);
      rig.camera.updateMatrixWorld();
    };
    this.photographing = true;
    this.photoDisplay = display;
    this.lightDirty = true;
    try {
      pipeline.setSize(width, height);
      look();
      this.sharpen(height);
      lookAway();
      await this.fine.whenReady();
      if (this.disposed) throw new DOMException("The view was closed", "AbortError");
      signal?.throwIfAborted();
      this.enterSpace();
      this.settleLight();
      const radius = rig.mode === "plan" ? 0 : lens;
      look();
      const focus = radius > 0 ? this.focusDistance() : 3;
      lookAway();
      if (rays > 0 && display !== "lux" && this.geometry && this.plan) {
        look();
        const traced = this.prepareTracer();
        const view = this.traceView(traced, width, height, radius, focus);
        lookAway();
        const picture = await traced.photograph({ view, samples: rays, signal, onProgress });
        if (this.disposed) throw new DOMException("The view was closed", "AbortError");
        pipeline.settings.exposure = this.exposure;
        pipeline.renderTraced(picture.texture, width, height, 1, film.frame);
        picture.dispose();
        film.expose(1);
        return await film.develop();
      }
      for (let i = 0; i < shots; i += 1) {
        signal?.throwIfAborted();
        look();
        const putBack = frameShot(rig.camera, width, height, shotAt(i, radius), focus);
        this.pipeline = pipeline;
        try {
          this.renderPicture(width, height, film.frame);
        } finally {
          this.pipeline = screen;
          putBack();
        }
        film.expose(shots);
        lookAway();
        onProgress?.((i + 1) / shots);
        // Lets the page answer clicks between pictures.
        await new Promise((resolve) => setTimeout(resolve, 0));
        if (this.disposed) throw new DOMException("The view was closed", "AbortError");
      }
      return await film.develop();
    } finally {
      this.photographing = false;
      this.photoDisplay = null;
      this.lightDirty = true;
      pipeline.dispose();
      film.dispose();
      if (!this.disposed) {
        lookAway();
        this.invalidate();
      }
    }
  }

  /** How far away the thing in the middle of the picture is, along the camera's axis. */
  private focusDistance() {
    const { rig, raycaster } = this;
    const eye = new Vector3().setFromMatrixPosition(rig.camera.matrixWorld);
    this.showFrom(eye);
    const ahead = rig.camera.getWorldDirection(new Vector3());
    const steps = [-0.12, -0.06, 0, 0.06, 0.12];
    const distances = steps.flatMap((x) =>
      steps.map((y) => {
        raycaster.setFromCamera(new Vector2(x, y), rig.camera);
        const { origin, direction } = raycaster.ray;
        const hit = pickSurface(this.meshes, [origin.x, origin.y, origin.z], [direction.x, direction.y, direction.z]);
        return hit && hit.distance * direction.dot(ahead);
      }),
    );
    return Math.max(0.2, focusOn(distances, 3));
  }

  private floorIsPolished() {
    if (!this.document || !this.space) return false;
    const { id } = this.space;
    return averageRoughness(getFinish(finishOf(this.document.room, id ? `floor/${id}` : "floor"))) < 0.45;
  }

  /** Hides whatever stands between an outside viewpoint and the rooms. */
  private showFrom(eye: Vector3) {
    const { outside, hides } = this.cutaway(eye);
    this.outside = outside;
    const lux = (this.photoDisplay ?? this.mode) === "lux";
    for (const drawn of this.meshes) {
      drawn.visible = !hides(drawn.hideBehind);
      drawn.mesh.visible = drawn.visible;
    }
    this.exterior.mesh.visible = !outside && !lux;
    this.panes.setVisible(({ hideBehind }) => !lux && !hides(hideBehind));
    for (const { wall, visual } of this.placedLights()) visual.group.visible = !hides(wall ?? undefined);
  }

  private cutaway({ x, y, z }: Vector3) {
    return cutawayFrom(this.document!.room, [x, y, z], this.rig.mode === "plan");
  }

  private placedLights() {
    return [...this.fixtures.values(), ...this.runs.values()];
  }

  get isOutside() {
    return this.outside;
  }

  private resize() {
    const { clientWidth, clientHeight } = this.container;
    if (clientWidth < 2 || clientHeight < 2) return;
    this.width = clientWidth;
    this.height = clientHeight;
    if (this.photographing) return;
    this.rig.setAspect(clientWidth / clientHeight);
    this.overlay.setSize(clientWidth, clientHeight);
    this.invalidate();
  }

  // ---------------------------------------------------------------- views

  setMode(mode: CameraMode) {
    this.rig.setMode(mode);
  }

  get display(): DisplayMode {
    return this.mode;
  }

  setDisplay(mode: DisplayMode, topLux = 500) {
    this.mode = mode;
    if (mode !== "traced") {
      this.stopTracing();
      this.traceState = "";
    }
    this.lightDirty = true;
    this.shared.uHeatMax.value = topLux;
    this.invalidate();
  }

  /** Width by height of the picture. */
  get aspect() {
    return this.width / this.height;
  }

  showView(view: SavedView | CameraPose, animate = true) {
    if (this.rig.mode !== "orbit") this.rig.setMode("orbit");
    const pose = { position: view.position, target: view.target, fov: view.fov };
    if (animate) this.rig.flyTo(pose, 1.1);
    else this.rig.jumpTo(pose);
  }

  setOverlay(items: OverlayItem[]) {
    this.overlay.set(items);
    this.invalidate();
  }

  // ---------------------------------------------------------------- picking

  /** Ray through a point of the page. */
  ray(clientX: number, clientY: number): { origin: Vec3; direction: Vec3 } {
    const box = this.canvas.getBoundingClientRect();
    const at = new Vector2(((clientX - box.left) / box.width) * 2 - 1, 1 - ((clientY - box.top) / box.height) * 2);
    this.rig.camera.updateMatrixWorld();
    this.raycaster.setFromCamera(at, this.rig.camera);
    const { origin, direction } = this.raycaster.ray;
    return { origin: [origin.x, origin.y, origin.z], direction: [direction.x, direction.y, direction.z] };
  }

  /** Surface or object under a point of the page; `accept` can skip some. */
  pick(clientX: number, clientY: number, accept?: (mesh: Pickable) => boolean): SurfaceHit | null {
    const { origin, direction } = this.ray(clientX, clientY);
    const hit = pickSurface(accept ? this.meshes.filter((mesh) => mesh.plain || accept(mesh)) : this.meshes, origin, direction);
    // Where the walls are cut there is nothing to select, and what lies behind can't be seen.
    return hit && this.meshes.some((mesh) => mesh.plain && mesh.id === hit.id) ? null : hit;
  }

  /** Lux (white-balanced RGB's luminance) at a picked point. */
  luxAt(hit: SurfaceHit): number {
    // What is drawn then is only light to work by.
    if (this.unlit && this.mode !== "lux") return 0;
    const drawn = this.meshes.find((mesh) => mesh.id === hit.id);
    if (!drawn) return 0;
    const { array } = drawn.light;
    return hit.vertices.reduce((sum, index, k) => sum + hit.weights[k] * lumaOf(array[index * 3], array[index * 3 + 1], array[index * 3 + 2]), 0);
  }

  /** Fixture or run near a point of the page, preferring the closest on screen. */
  pickLight(clientX: number, clientY: number, reach = 16): { kind: "fixture" | "run"; id: string; distance: number } | null {
    const box = this.canvas.getBoundingClientRect();
    const x = clientX - box.left;
    const y = clientY - box.top;
    const surface = this.pick(clientX, clientY);
    const { origin } = this.ray(clientX, clientY);
    const limit = surface ? surface.distance + 0.25 : Infinity;
    let best: { kind: "fixture" | "run"; id: string; distance: number } | null = null;
    const consider = (kind: "fixture" | "run", id: string, pixels: number, point: Vec3) => {
      const away = Math.hypot(point[0] - origin[0], point[1] - origin[1], point[2] - origin[2]);
      if (pixels > reach || away > limit || (best && best.distance <= pixels)) return;
      best = { kind, id, distance: pixels };
    };
    for (const [id, { placed, visual }] of this.fixtures) {
      if (!visual.group.visible) continue;
      const at = this.project(placed.position);
      if (at) consider("fixture", id, Math.max(0, Math.hypot(at.x - x, at.y - y) - at.scale * 0.05), placed.position);
    }
    for (const [id, { placed, visual }] of this.runs) {
      if (!visual.group.visible) continue;
      const a = this.project(placed.start);
      const b = this.project(placed.end);
      if (!a || !b) continue;
      const l2 = (b.x - a.x) ** 2 + (b.y - a.y) ** 2;
      const t = l2 > 0 ? Math.min(1, Math.max(0, ((x - a.x) * (b.x - a.x) + (y - a.y) * (b.y - a.y)) / l2)) : 0;
      const point = [0, 1, 2].map((i) => placed.start[i] + (placed.end[i] - placed.start[i]) * t) as Vec3;
      consider("run", id, Math.hypot(a.x + (b.x - a.x) * t - x, a.y + (b.y - a.y) * t - y), point);
    }
    return best;
  }

  /** Page position of a point in the room; `scale` is pixels per metre there. Null when behind the camera. */
  project(point: Vec3): { x: number; y: number; scale: number } | null {
    const { camera } = this.rig;
    const v = new Vector3(...point).applyMatrix4(camera.matrixWorldInverse);
    if (this.rig.mode !== "plan" && v.z > -0.02) return null;
    const depth = this.rig.mode === "plan" ? 1 : -v.z;
    v.applyMatrix4(camera.projectionMatrix);
    return { x: ((v.x + 1) / 2) * this.width, y: ((1 - v.y) / 2) * this.height, scale: ((camera.projectionMatrix.elements[5] / depth) * this.height) / 2 };
  }

  /** Everything that can be hit by a ray, for aiming lines. */
  get pickables(): Pickable[] {
    return this.meshes;
  }

  /** Meshes that belong to one element, for outlines and measuring. */
  meshesOf(elementId: string) {
    return this.meshes.filter((drawn) => drawn.owner.kind === "element" && drawn.owner.id === elementId);
  }

  /** Lux at free points (for example the work plane), or null before the first solution. */
  async measure(points: Float32Array, normals: Float32Array): Promise<Float32Array | null> {
    const layers = await this.solver.probe(points, normals);
    if (!layers) return null;
    const out = new Float32Array(points.length / 3);
    // While one scene fades into the next, the next one counts.
    const mixes = this.fade?.to ?? this.mix;
    for (const [layer, values] of layers) {
      const mix = mixes.get(layer);
      if (!mix || mix.level <= 0) continue;
      for (let i = 0; i < out.length; i += 1) {
        out[i] += lumaOf(values[i * 3] * mix.color[0], values[i * 3 + 1] * mix.color[1], values[i * 3 + 2] * mix.color[2]) * mix.level;
      }
    }
    return out;
  }

  get averageLux() {
    return this.meanLux;
  }

  get currentExposure() {
    return this.exposureTarget;
  }

  dispose() {
    this.disposed = true;
    cancelAnimationFrame(this.raf);
    window.clearTimeout(this.modelTimer);
    window.clearTimeout(this.roomTimer);
    window.clearTimeout(this.traceTimer);
    this.traced?.dispose();
    this.observer.disconnect();
    this.canvas.removeEventListener("webglcontextlost", this.lost);
    this.solver.close();
    this.rig.dispose();
    this.overlay.dispose();
    this.panes.dispose();
    this.floorMirror.dispose();
    window.clearTimeout(this.exteriorTimer);
    this.exterior.dispose();
    this.sunPicture.dispose();
    for (const { mesh } of this.meshes) mesh.geometry.dispose();
    for (const { visual } of this.placedLights()) disposeVisual(visual.group);
    this.materials.dispose();
    this.furniture.dispose();
    this.fine.dispose();
    this.details.dispose();
    this.roomPicture?.dispose();
    this.pmrem.dispose();
    this.pipeline.dispose();
    this.renderer.dispose();
    this.canvas.remove();
    this.layer.remove();
  }
}

/** Whether every scene still has its time and sky, so that no sun has moved. */
function sameTimes(a: StudioDocument, b: StudioDocument) {
  return (
    a.site === b.site &&
    a.activeSceneId === b.activeSceneId &&
    a.view.outdoors === b.view.outdoors &&
    (a.scenes === b.scenes || (a.scenes.length === b.scenes.length && a.scenes.every(({ id, outdoors }, i) => id === b.scenes[i].id && outdoors === b.scenes[i].outdoors)))
  );
}
