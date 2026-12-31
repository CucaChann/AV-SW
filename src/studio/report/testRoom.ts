/** A plain room and a few products for the report tests. */
import { GENERIC_FAMILIES } from "../catalog/generic";
import { createCatalog, type LightFamily } from "../catalog/types";
import { DEFAULT_OUTDOORS, DEFAULT_SITE } from "../daylight/daylight";
import { addFixtures, addRun, addZone, defaultChoice, updateFixture, updateRun, type NewFixture } from "../model/operations";
import type { ControlType, Fixture, LinearRun, ProductChoice, StudioDocument } from "../model/types";
import { inches } from "../model/units";
import { buildScene } from "../scene/build";
import type { SceneGeometry } from "../scene/types";

const linear = { distribution: "linear-diffuse", form: "linear" } as const;

const REPORTS = "https://www.qtl.lighting/Customer-Content/www/products/Files";

/** Lumens, watts and CRI as printed in QTL's photometric reports; order codes put together the way its data sheets do. */
export const KURV: LightFamily = {
  id: "qtl-qcap-kurv",
  brand: "QTL",
  manufacturer: "Q-Tran Inc. DBA QTL",
  name: "Q-CAP KURV",
  description: "Flexible linear light.",
  group: "Linear",
  colorMode: "static",
  cctOptions: [2200, 2400, 2700, 3000, 3500, 4000],
  controls: ["phase", "0-10v", "switched"],
  finishes: [],
  review: "proposed",
  options: [
    {
      ...linear,
      id: "qtl-qcap-kurv-5w-etl",
      label: "5.0 W/ft, Encapsulated Translucent",
      lumensPerFt: 277,
      wattsPerFt: 5,
      measuredCctK: 3000,
      cri: 96.4,
      lens: "Encapsulated Translucent",
      orderCode: "KURV-SW-WSC-DRY-30-5.0-ENC/TL",
      citation: { title: "KURV-SW photometric reports", url: `${REPORTS}/KURV-SW.pdf`, locator: "p.172" },
    },
    {
      ...linear,
      id: "qtl-qcap-kurv-6he-etl",
      label: "6.0HE W/ft, Encapsulated Translucent",
      lumensPerFt: 515,
      wattsPerFt: 6,
      measuredCctK: 3000,
      cri: 95.9,
      lens: "Encapsulated Translucent",
      orderCode: "KURV-SW-WSC-DRY-30-6.0HE-ENC/TL",
      citation: { title: "KURV-SW photometric reports", url: `${REPORTS}/KURV-SW.pdf`, locator: "p.69" },
    },
  ],
};

export const VERS: LightFamily = {
  ...KURV,
  id: "qtl-vers-flush-02",
  name: "VERS-FLUSH (02)",
  description: "Recessed linear profile.",
  cctOptions: [1800, 2200, 2400, 2700, 3000, 3500, 4000],
  finishes: ["Satin", "Black", "Bronze", "White"],
  options: [
    {
      ...linear,
      id: "qtl-vers-flush-02-5w-df",
      label: "5.0 W/ft, Diffused",
      lumensPerFt: 392,
      wattsPerFt: 5,
      measuredCctK: 3000,
      cri: 98.3,
      lens: "Diffused",
      orderCode: "VERS-02-SW-5.0-30-DRY-DF-ST",
      citation: { title: "VERS-02-SW photometric reports", url: `${REPORTS}/VERS-02-SW.pdf`, locator: "p.41" },
    },
  ],
};

/** Made up for the tests, so limits and gaps can be tried that no real sheet has. */
export const TEST_SPOT: LightFamily = {
  id: "test-spot",
  brand: "Test brand",
  manufacturer: "Test brand",
  name: "Test spot",
  description: "For tests.",
  group: "Recessed",
  colorMode: "static",
  cctOptions: [2700, 3000],
  maxTilt: 30,
  controls: ["0-10v"],
  finishes: ["White", "Black"],
  review: "verified",
  options: [
    {
      id: "narrow",
      label: "20°",
      distribution: "spot",
      form: "adjustable",
      beamDeg: 20,
      fieldDeg: 40,
      lumens: 810,
      watts: 12.4,
      cri: 95,
      orderCode: "TS-20",
      measuredCctK: 3000,
      citation: { title: "Test sheet", url: "https://example.com/sheet.pdf", locator: "p.1" },
    },
    // A sheet that prints neither lumens nor watts.
    { id: "bare", label: "Bare", distribution: "spot", form: "adjustable", beamDeg: 20, fieldDeg: 40 },
  ],
};

/** Made up too: a light bar that is only sold in one length. */
export const TEST_BAR: LightFamily = {
  ...TEST_SPOT,
  id: "test-bar",
  name: "Test bar",
  group: "Linear",
  options: [
    {
      ...linear,
      id: "25",
      label: "25 in bar",
      lumensPerFt: 240,
      wattsPerFt: 4,
      orderCode: "TB-25",
      pieceLength: inches(25.04),
      citation: { title: "Test sheet", url: "https://example.com/sheet.pdf", locator: "p.2" },
      assumptions: ["Sold as one 25.04 in piece; its output is spread over that length"],
    },
  ],
};

export const catalog = createCatalog([...GENERIC_FAMILIES, KURV, VERS, TEST_SPOT, TEST_BAR]);

/** 10 x 5 m with a flat ceiling at 2.7 m: 50 m2 of floor, and long runs fit. */
export const emptyRoom = (): StudioDocument => ({
  version: 1,
  id: "test",
  name: "Test room",
  room: {
    width: 10,
    depth: 5,
    height: 2.7,
    ceiling: { type: "flat" },
    finishes: {
      floor: "oak-wide-plank",
      ceiling: "paint-white",
      north: "paint-white",
      east: "paint-white",
      south: "paint-white",
      west: "paint-white",
    },
    baseboard: false,
  },
  elements: [],
  fixtures: [],
  runs: [],
  zones: [],
  scenes: [],
  activeSceneId: "",
  site: DEFAULT_SITE,
  view: { outdoors: { ...DEFAULT_OUTDOORS, time: 22 * 60 }, exposure: 0, whiteBalanceK: null, units: "imperial", workPlane: 0.76 },
  ies: [],
});

const scenes = new Map<string, SceneGeometry>();

/** Most tests share one plain room, so every different room is only built once. */
export function sceneOf({ room, elements }: StudioDocument): SceneGeometry {
  const key = JSON.stringify([room, elements]);
  const scene = scenes.get(key) ?? buildScene({ room, elements });
  scenes.set(key, scene);
  return scene;
}

/** Product choice for a catalog id, first option and 3000 K unless told otherwise. */
export function choose(familyId: string, change: Partial<ProductChoice> = {}): ProductChoice {
  const family = catalog.get(familyId);
  if (!family) throw new Error(`No ${familyId} in the test catalog`);
  return { ...defaultChoice(family), ...change };
}

/** Builds a design step by step; marks run D1, D2 ... and L1, L2 ... in the order things are added. */
export class TestRoom {
  constructor(public document: StudioDocument = emptyRoom()) {}

  zone(name: string, control: ControlType = "phase") {
    const added = addZone(this.document, name, control);
    this.document = added.document;
    return added.id;
  }

  /** On the ceiling at (x, z) unless told otherwise. */
  fixture(zoneId: string, product: ProductChoice, x: number, z: number, change: Partial<NewFixture & Pick<Fixture, "notes" | "tag">> = {}) {
    const { notes, tag, ...rest } = change;
    const added = addFixtures(this.document, [
      { product, mount: "ceiling", position: [x, this.document.room.height, z], normal: [0, -1, 0], zoneId, ...rest },
    ]);
    const patch = { ...(notes === undefined ? {} : { notes }), ...(tag === undefined ? {} : { tag }) };
    this.document = updateFixture(added.document, added.ids[0], patch);
    return added.ids[0];
  }

  /** Free run along the room, west to east, centred, just under the ceiling. */
  run(zoneId: string, product: ProductChoice, lengthIn: number, change: Partial<Omit<LinearRun, "id">> = {}) {
    const half = inches(lengthIn) / 2;
    const z = -2 + this.document.runs.length * 0.1;
    const added = addRun(this.document, { product, start: [-half, 2.6, z], end: [half, 2.6, z], normal: [0, 1, 0], zoneId });
    this.document = updateRun(added.document, added.id, change);
    return added.id;
  }
}
