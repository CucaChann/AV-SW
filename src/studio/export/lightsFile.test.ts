import { describe, expect, it } from "vitest";
import { rowOf } from "../catalog/bodies";
import { BAR_ROW, BOX_ROW, TRIM_ROW } from "../catalog/testing/rows";
import { CEILING_RING, HOOP, LOOP, UPRIGHT } from "../catalog/testing/tubes";
import { createCatalog, type LightFamily } from "../catalog/types";
import { CUT_TONE, exposureFor } from "../engine/exposure";
import { DEFAULT_OUTDOORS, daylightAt, daylightOf } from "../daylight/daylight";
import { BANDS } from "../daylight/sky";
import { automaticWhiteBalance, GLASS_TRANSMITTANCE } from "../light/assemble";
import { cross } from "../light/lights";
import { activeScene, addFixtures, addIes, addRun, defaultChoice, updateFixture, updateRun } from "../model/operations";
import type { Moment, StudioDocument, Vec3 } from "../model/types";
import type { Rgb } from "../photometry/color";
import { buildScene } from "../scene/build";
import { shellOf } from "../scene/shell";
import { buildLightsFile, guessLuminance, type LightsFile } from "./lightsFile";
import OPEN_IN_BLENDER from "./open_in_blender.py?raw";
import { exportIesFiles } from "./sceneFiles";
import { bareRoom, catalog, choice, home, kitInput, template, withFixture } from "./testRoom";

const lightsOf = (document: StudioDocument) => buildLightsFile(kitInput(document));
const luminance = ([r, g, b]: Vec3) => 0.2126 * r + 0.7152 * g + 0.0722 * b;
const length = (v: Vec3) => Math.hypot(...v);

const IES = [
  "IESNA:LM-63-2002", "TILT=NONE",
  "1 -1 1 5 1 1 1 0 0 0", "1 1 20",
  "0 45 90 135 180", "0",
  "100 300 400 300 100",
].join("\n");

/** Every number in the file, so that nothing undefined or infinite slips through. */
function numbers(value: unknown): number[] {
  if (typeof value === "number") return [value];
  if (value && typeof value === "object") return Object.values(value).flatMap(numbers);
  return [];
}

describe("lights.json", () => {
  const document = template("great-room");
  const { plan } = kitInput(document);
  const lights = lightsOf(document);

  it("lists every fixture and run where the app has it", () => {
    expect(lights.fixtures.map(({ tag }) => tag)).toEqual(plan.fixtures.map(({ fixture }) => fixture.tag));
    expect(lights.runs.map(({ tag }) => tag)).toEqual(plan.runs.map(({ run }) => run.tag));
    lights.fixtures.forEach((entry, i) => {
      const placed = plan.fixtures[i];
      entry.position.forEach((value, k) => expect(value).toBeCloseTo(placed.position[k], 4));
      entry.axis.forEach((value, k) => expect(value).toBeCloseTo(placed.axis[k], 4));
      expect(entry.lumens).toBeCloseTo(placed.product.lumens, 1);
    });
    lights.runs.forEach((entry, i) => {
      const { litStart, litEnd, litLength, product } = plan.runs[i];
      entry.start.forEach((value, k) => expect(value).toBeCloseTo(litStart[k], 4));
      entry.end.forEach((value, k) => expect(value).toBeCloseTo(litEnd[k], 4));
      expect(entry.lumens).toBeCloseTo(product.lumensPerMeter * litLength, 1);
      expect(entry.lensWidth).toBeGreaterThan(0);
    });
  });

  it("gives directions of length 1 and colors of luminance 1", () => {
    for (const entry of [...lights.fixtures, ...lights.runs]) {
      expect(length(entry.axis)).toBeCloseTo(1, 4);
      expect(length(entry.front)).toBeCloseTo(1, 4);
      expect(entry.axis[0] * entry.front[0] + entry.axis[1] * entry.front[1] + entry.axis[2] * entry.front[2]).toBeCloseTo(0, 4);
      expect(luminance(entry.color)).toBeCloseTo(1, 3);
    }
  });

  it("has only real numbers, and survives being saved", () => {
    expect(numbers(lights).every(Number.isFinite)).toBe(true);
    expect(JSON.parse(JSON.stringify(lights))).toEqual(lights);
  });

  it("points at IES files that exist and says what they add up to", () => {
    const files = new Map(exportIesFiles(document, plan).files.map((item) => [`ies/${item.file}`, item]));
    for (const entry of [...lights.fixtures, ...lights.runs]) {
      const file = files.get(entry.ies?.file ?? "");
      expect(file?.lumens ?? 0).toBeCloseTo(entry.ies?.lumens ?? -1, 2);
      expect(file?.tags).toContain(entry.tag);
    }
  });

  it("carries all lighting scenes, with the one on screen first in the lists above", () => {
    expect(lights.scenes.map(({ name }) => name)).toEqual(document.scenes.map(({ name }) => name));
    expect(lights.scenes.filter(({ active }) => active).map(({ name }) => name)).toEqual([activeScene(document).name]);
    const active = lights.scenes.find((scene) => scene.active);
    for (const { id, level, cctK, color } of [...lights.fixtures, ...lights.runs]) expect(active?.lights[id]).toEqual({ level, cctK, color });
    for (const scene of lights.scenes) expect(Object.keys(scene.lights)).toHaveLength(plan.fixtures.length + plan.runs.length);
  });

  it("knows the zone levels of a scene that isn't on screen", () => {
    const [first] = document.fixtures;
    for (const scene of document.scenes) {
      const entry = lights.scenes.find(({ name }) => name === scene.name);
      expect(entry?.lights[`fixture/${first.id}`].level).toBeCloseTo(scene.zones[first.zoneId]?.level ?? 0, 3);
    }
  });
});

describe("lights.json details", () => {
  it("keeps the side an asymmetric run throws to", () => {
    const product = choice("generic-grazer");
    const { document, id } = addRun(bareRoom(), { product, start: [-1, 2.6, -1.5], end: [1, 2.6, -1.5], normal: [0, -1, 0] });
    for (const flip of [false, true]) {
      const turned = updateRun(document, id, { flip });
      const [entry] = lightsOf(turned).runs;
      const [light] = kitInput(turned).plan.lights;
      if (light.kind !== "line") throw new Error("A run should be a line of light");
      const along = [0, 1, 2].map((k) => (light.end[k] - light.start[k]) / 2) as Vec3;
      const side = cross(light.axis, along);
      cross(entry.axis, entry.front).forEach((value, k) => expect(value).toBeCloseTo(side[k], 4));
    }
  });

  it("sends plain frosted light without a file and measured light with one", () => {
    const linear = catalog.get("generic-linear") as LightFamily;
    const measured: LightFamily = {
      ...linear,
      id: "test-measured",
      options: [
        {
          ...linear.options[0],
          measured: { peakDeg: 0, peakCdPerLumen: 0.42, half: [48, 48], tenth: [74, 74], sideHalf: 55, sideTenth: 80 },
        },
      ],
    };
    const products = createCatalog([linear, measured]);
    const line = { start: [-1, 2.6, 0] as Vec3, end: [1, 2.6, 0] as Vec3 };
    const document = [linear.id, measured.id].reduce(
      (room, familyId) => addRun(room, { product: { ...choice(linear.id), familyId }, ...line }).document,
      bareRoom(),
    );
    expect(buildLightsFile(kitInput(document, products)).runs.map(({ diffuse }) => diffuse)).toEqual([true, false]);
  });

  it("lets a pendant that is a glowing tube shine by itself, and puts lamps around a ring that isn't one", () => {
    const products = createCatalog([HOOP, LOOP, UPRIGHT, catalog.get("generic-pendant-ring") as LightFamily]);
    const hang = (familyId: string) => ({ product: defaultChoice(products.get(familyId)!), mount: "pendant" as const, position: [0, 2.7, 0] as Vec3, normal: [0, -1, 0] as Vec3, drop: 1 });
    const document = addFixtures(bareRoom(), [HOOP.id, LOOP.id, UPRIGHT.id, "generic-pendant-ring"].map(hang)).document;
    const entries = buildLightsFile(kitInput(document, products)).fixtures;
    for (const [i, lit] of [Math.PI * 0.97, Math.PI * 0.97, 0.92].entries()) {
      const { luminance, places, strip, lumens } = entries[i];
      expect([places, strip]).toEqual([undefined, undefined]);
      // All of the light comes out of the tube, which the clasps of a ring cover a little of.
      const share = (luminance! * Math.PI * Math.PI * 0.03 * lit) / lumens;
      expect(share, entries[i].form).toBeGreaterThan(1);
      expect(share, entries[i].form).toBeLessThan(1.05);
    }
    const [, , , ring] = entries;
    expect(ring.luminance).toBeUndefined();
    expect(ring.places!.length).toBeGreaterThanOrEqual(6);
    for (const [x, y, z] of ring.places!) {
      expect(y).toBeCloseTo(1.7, 4);
      expect(Math.hypot(x, z)).toBeCloseTo(Math.hypot(ring.places![0][0], ring.places![0][2]), 4);
    }
    for (const axis of [0, 2]) expect(ring.places!.reduce((sum, place) => sum + place[axis], 0)).toBeCloseTo(0, 3);
  });

  it("lets the lens of a ring in the ceiling shine by itself", () => {
    const document = addFixtures(bareRoom(), [{ product: defaultChoice(CEILING_RING), mount: "ceiling", position: [0, 2.7, 0], normal: [0, -1, 0] }]).document;
    const [{ luminance, places, strip, opening, lumens }] = buildLightsFile(kitInput(document, createCatalog([CEILING_RING]))).fixtures;
    expect([places, strip, opening]).toEqual([undefined, undefined, null]);
    // A frosted lens sends pi times its luminance from every square metre, and this one is 14 mm wide around a circle of 986 mm.
    expect((luminance! * Math.PI * Math.PI * 0.986 * 0.014) / lumens).toBeCloseTo(1, 2);
  });

  it("gives a tube with an IES file lamps along it, because the file says where it shines", () => {
    const products = createCatalog([UPRIGHT]);
    const { document, id } = addIes(bareRoom(), { name: "tube.ies", text: IES });
    const product = { ...defaultChoice(UPRIGHT), iesId: id };
    const hung = addFixtures(document, [{ product, mount: "pendant", position: [0, 2.7, 0], normal: [0, -1, 0], drop: 1 }]).document;
    const [{ places, luminance, ies }] = buildLightsFile(kitInput(hung, products)).fixtures;
    expect(luminance).toBeUndefined();
    expect(ies).toBeTruthy();
    expect(places!.length).toBeGreaterThan(1);
    for (const [x, , z] of places!) expect([x, z]).toEqual([0, 0]);
    expect(places!.reduce((sum, [, y]) => sum + y, 0) / places!.length).toBeCloseTo(1.7, 3);
  });

  it("notes the opening a recessed fixture leaves in the ceiling", () => {
    const document = withFixture(withFixture(bareRoom(), "generic-downlight", {}, { position: [1, 2.7, -0.5] }), "generic-pendant-cone", {}, { mount: "pendant" });
    const [recessed, pendant] = lightsOf(document).fixtures;
    expect(recessed.opening?.center).toEqual([1, 2.7, -0.5]);
    expect(recessed.opening?.radius).toBeGreaterThan(0.01);
    expect(pendant.opening).toBeNull();
    // And that the ceiling around it gets none of its light.
    expect(recessed.horizon).toEqual([0, -1, 0]);
    expect(pendant.horizon).toBeUndefined();
  });

  it("knows how long a trim with several cells is, and how small its cells are", () => {
    const own = createCatalog([TRIM_ROW, BOX_ROW, BAR_ROW]);
    const entry = (family: LightFamily, heading = 0) => {
      const option = family.options[family.options.length - 1];
      const document = addFixtures(bareRoom(), [{ product: defaultChoice(family, option), mount: "ceiling", position: [0.4, 2.7, 0.3], normal: [0, -1, 0], heading }]).document;
      return { entry: buildLightsFile(kitInput(document, own)).fixtures[0], row: rowOf({ family, option })! };
    };
    const trim = entry(TRIM_ROW);
    // Far enough around it to close the whole opening from above.
    expect(trim.entry.opening!.radius).toBeGreaterThan(0.168 / 2 - trim.row.rim);
    expect(trim.entry.radius).toBeLessThan(trim.row.across / 2);
    expect(entry(BOX_ROW).entry.radius).toBeLessThan(0.05 / 2);
    // The long bar shines along its cells.
    const bar = entry(BAR_ROW).entry;
    expect(bar.position[1]).toBeLessThan(2.7);
    expect(bar.strip!.length).toBeGreaterThan(0.25);
    expect(Math.abs(bar.front[0])).toBe(1);
    expect(numbers(bar).every(Number.isFinite)).toBe(true);
  });

  it("keeps a recessed light clear of the edge of its opening", () => {
    for (const aperture of [0.02, 0.05, 0.1016, 0.15]) {
      const family: LightFamily = { ...(catalog.get("generic-downlight") as LightFamily), id: "generic-downlight", aperture };
      const document = withFixture(bareRoom(), "generic-downlight");
      const [{ radius, position, opening }] = buildLightsFile(kitInput(document, createCatalog([family]))).fixtures;
      const above = position[1] + radius * Math.sin((80 * Math.PI) / 180) - 2.7;
      expect(above * Math.tan((80 * Math.PI) / 180)).toBeLessThan(opening?.radius ?? 0);
    }
  });

  it("gives the brightest candela and the spread of a beam", () => {
    const [entry] = lightsOf(withFixture(bareRoom(), "generic-downlight", { lumens: 1000, beamDeg: 30 })).fixtures;
    const [{ product }] = kitInput(withFixture(bareRoom(), "generic-downlight", { lumens: 1000, beamDeg: 30 })).plan.fixtures;
    expect(entry.candela).toBeCloseTo(product.table.peak * 1000, 0);
    expect(entry.spreadDeg).toBeGreaterThan(30);
    expect(entry.spreadDeg).toBeLessThanOrEqual(180);
    const [globe] = lightsOf(withFixture(bareRoom(), "generic-pendant-globe", {}, { mount: "pendant" })).fixtures;
    expect(globe.spreadDeg).toBe(360);
  });

  it("puts sky and sun behind the windows, for each lighting scene at its own time", () => {
    const room = template("great-room");
    const lights = lightsOf(room);
    expect(lights.version).toBe(2);
    expect(lights.site).toEqual(room.site);
    expect(lights.windows).toHaveLength(room.elements.filter(({ kind }) => kind === "window").length);
    const [{ id, axis, center, width, height }] = lights.windows;
    // Into the room.
    expect(axis[0] * center[0] + axis[2] * center[2]).toBeLessThan(0);
    expect(width * height).toBeGreaterThan(1);

    const named = (name: string) => lights.scenes.find((scene) => scene.name === name)!;
    const total = (name: string) => BANDS.reduce((sum, band) => sum + named(name).windows[id][band].lux, 0);
    // Afternoon sun through windows that face southwest, and only the moon at half past two.
    expect(named("Afternoon").outdoors.time).toBe(17 * 60);
    expect(named("Afternoon").sun?.lux).toBeGreaterThan(5000);
    expect(named("Afternoon").sun?.axis[1]).toBeLessThan(0);
    expect(named("Evening").sun).toBeNull();
    expect(total("Afternoon")).toBeGreaterThan(total("Evening") * 100);
    expect(total("Evening")).toBeGreaterThan(total("Late night") * 10);

    // What the window gives is what reaches it from outside, less what the glass holds back.
    const { onGlass } = daylightOf(room, room.scenes.find(({ name }) => name === "Afternoon"));
    for (const band of BANDS) {
      const { lux, color } = named("Afternoon").windows[id][band];
      expect(lux / (onGlass(90)[band].lux * GLASS_TRANSMITTANCE)).toBeCloseTo(1, 3);
      expect(luminance(color)).toBeCloseTo(1, 3);
    }
  });

  it("gives the sun through the glass it strikes most squarely", () => {
    const room = template("great-room");
    const outdoors: Moment = { ...DEFAULT_OUTDOORS, time: 15 * 60 };
    const { sun } = lightsOf({ ...room, view: { ...room.view, outdoors } }).scenes[0];
    const { beam } = daylightAt(room.site, outdoors).sky;
    if (!sun || !beam) throw new Error("The sun should shine in");
    sun.axis.forEach((value, k) => expect(value).toBeCloseTo(-beam.toward[k], 4));
    // Clear glass lets almost all through up to about 45 degrees.
    expect(sun.lux / (beam.lux * GLASS_TRANSMITTANCE)).toBeGreaterThan(0.75);
    expect(sun.lux / (beam.lux * GLASS_TRANSMITTANCE)).toBeLessThanOrEqual(1.001);
    expect(luminance(sun.color)).toBeCloseTo(1, 3);
  });

  it("passes on the camera, the saved views and the exposure", () => {
    const document = template("gallery");
    const input = kitInput(document);
    const given = buildLightsFile({ ...input, exposure: 0.0123456789 });
    expect(given.camera).toEqual({ position: [0, 1.5, 1.8], target: [0, 1.2, -2], fov: 55, aspect: 1.6, outside: false, hides: [] });
    expect(given.views.map(({ name }) => name)).toEqual(document.views?.map(({ name }) => name));
    expect(given.exposure.fromApp).toBe(0.012346);
    const bare = buildLightsFile({ ...input, camera: { position: [0, 1, 2], target: [0, 1, 0], fov: 50 } });
    expect(bare.camera.aspect).toBeCloseTo(16 / 9, 3);
    for (const aspect of [0, NaN, Infinity]) expect(buildLightsFile({ ...input, camera: { ...input.camera, aspect } }).camera.aspect).toBeCloseTo(16 / 9, 3);
    expect(bare.exposure.fromApp).toBeNull();
  });

  it("asks for the view outside at each scene's time, and not at all in a room without windows", () => {
    const asked: number[] = [];
    const backdrop = ({ time }: Moment) => {
      asked.push(time);
      return { file: `${time}.jpg`, white: 5, color: [0.1, 0.2, 0.3] as Rgb };
    };
    const room = template("great-room");
    const { scenes } = buildLightsFile({ ...kitInput(room), backdrop });
    expect(scenes.map((scene) => scene.backdrop?.file)).toEqual(scenes.map(({ outdoors }) => `${outdoors.time}.jpg`));
    expect(new Set(asked).size).toBe(3);
    asked.length = 0;
    expect(buildLightsFile({ ...kitInput(bareRoom()), backdrop }).scenes[0].backdrop).toBeNull();
    expect(asked).toEqual([]);
  });

  it("says what is missing in plain words", () => {
    let document = bareRoom();
    for (const lumens of [0, 700, 0, 0, 0]) document = withFixture(document, "generic-downlight", { lumens });
    const { document: loaded, id } = addIes(document, { name: "broken.ies", text: "not an IES file" });
    const [, second] = loaded.fixtures;
    const { notes } = buildLightsFile({
      ...kitInput(updateFixture(loaded, second.id, { product: { ...second.product, iesId: id } })),
      missing: ["Side table", "Bowl"],
    });
    expect(notes).toEqual([
      "No lumens are known for D1, D3 to D5, so they stay dark.",
      "The IES file for D2 can't be read, so the catalog beam is used.",
      "This furniture could not be loaded and is left out: Side table, Bowl.",
    ]);
    expect(lightsOf(withFixture(bareRoom(), "generic-downlight", { lumens: 0 })).notes).toEqual(["No lumens are known for D1, so it stays dark."]);
    expect(lightsOf(withFixture(bareRoom(), "generic-downlight")).notes).toEqual([]);
  });

  it("keeps what a product's numbers rest on with the light itself", () => {
    const downlight = catalog.get("generic-downlight") as LightFamily;
    const real: LightFamily = {
      ...downlight,
      id: "test-real",
      review: "proposed",
      aperture: 0.1,
      options: [
        { id: "a", label: "25\u00b0", distribution: "spot", form: "downlight", beamDeg: 25, lumens: 600, watts: 9 },
        { id: "b", label: "25\u00b0, small", distribution: "spot", form: "downlight", beamDeg: 25, lumens: 600, watts: 9, aperture: 0.03 },
      ],
    };
    const products = createCatalog([real]);
    const document = real.options.reduce((room, option) => {
      const { generic: _, ...product } = choice(downlight.id);
      return addFixtures(room, [{ product: { ...product, familyId: real.id, optionId: option.id }, mount: "ceiling", position: [0, 2.7, 0], normal: [0, -1, 0] }]).document;
    }, bareRoom());
    const { fixtures, notes } = buildLightsFile(kitInput(document, products));
    expect(notes).toEqual([]);
    expect(fixtures[0].assumptions).toEqual(["Beam rebuilt from the beam angle alone; load the IES file for final numbers"]);
    // The opening of the version itself counts, not the one of its family.
    expect(fixtures[0].radius).toBeCloseTo(0.0165, 6);
    expect(fixtures[1].radius).toBeCloseTo(0.009, 6);
  });

  it("says for every view which walls to look through, in a room and in a home", () => {
    const seen = (document: StudioDocument, position: Vec3) => {
      const { camera, views } = buildLightsFile({ ...kitInput({ ...document, views: [{ id: "v", name: "Here", position, target: [0, 1, 0], fov: 50 }] }), camera: { position, target: [0, 1, 0], fov: 50 } });
      expect(views[0]).toMatchObject({ outside: camera.outside, hides: camera.hides });
      return camera;
    };
    const room = bareRoom();
    expect(seen(room, [0, 1.5, 1])).toMatchObject({ outside: false, hides: [] });
    expect(seen(room, [0, 1.5, 4])).toMatchObject({ outside: true, hides: ["south"] });
    expect(seen(room, [6, 5, -4])).toMatchObject({ outside: true, hides: ["ceiling", "north", "east"] });

    const document = home();
    const { spaces } = shellOf(document.room);
    const above = seen(document, [0, 9, 0]);
    expect(above).toMatchObject({ outside: true });
    expect(above.hides).toContain("ceiling");
    expect(seen(document, [spaces[0].middle[0], 1.5, spaces[0].middle[1]])).toMatchObject({ outside: false, hides: [] });
    // Every object that a view can hide goes by one of these names.
    const known = new Set(["ceiling", ...shellOf(document.room).faces.keys()]);
    for (const { hideBehind } of buildScene(document).meshes) if (hideBehind) expect(known).toContain(hideBehind);
    for (const name of above.hides) expect(known).toContain(name);
  });

  it("gives cut walls the same tone as the app in the script", () => {
    expect(OPEN_IN_BLENDER).toContain(`\nCUT_TONE = ${CUT_TONE}\n`);
  });

  it("exposes by the same rule as the app in the script", () => {
    const rule = /gain = ([\d.]+) \/ \(max\(([\d.]+), typical\) \*\* ([\d.]+) \* ([\d.]+)\*\*([\d.]+)\)/.exec(OPEN_IN_BLENDER);
    if (!rule) throw new Error("The script sets its exposure in another way now. It has to follow exposureFor.");
    const [gray, darkest, power, typical, rest] = rule.slice(1).map(Number);
    for (const luminance of [0.001, 0.01, 1, 9, 300]) {
      expect(exposureFor(luminance) / (gray / (Math.max(darkest, luminance) ** power * typical ** rest))).toBeCloseTo(1, 9);
    }
  });

  it("guesses a brighter picture for a darker room", () => {
    const surface = 2 * (5 * 4 + 5 * 2.7 + 4 * 2.7);
    const guess = (lumens: number) => exposureFor(guessLuminance(surface, lumens));
    expect(guess(1000)).toBeGreaterThan(guess(4000) * 2);
    // Not all the way, or a goodnight scene would look like daytime.
    expect(guess(1000)).toBeLessThan(guess(4000) * 4);
    expect(guess(0)).toBeLessThan(Infinity);
    // 6000 lm in 88.6 m2 of half-gray surfaces: 135 lux, 21.6 cd/m2 on average, and less in most places.
    expect(guessLuminance(surface, 6000)).toBeGreaterThan(21.6 * 0.4);
    expect(guessLuminance(surface, 6000)).toBeLessThan(21.6 * 0.7);
  });

  it("follows the light the app found on the surfaces, in every lighting scene", () => {
    const document = template("kitchen");
    const input = kitInput(document);
    // Half of the light has bounced off something warm.
    const averages = new Map(input.plan.layers.map(({ index }): [number, Rgb] => [index, [90, 70, 45]]));
    const lights = buildLightsFile({ ...input, averages });
    expect(lights.scenes.length).toBeGreaterThan(2);
    lights.scenes.forEach((entry, i) => {
      const daylight = daylightOf(document, document.scenes[i]);
      const wanted = automaticWhiteBalance(input.plan.layers, document.scenes[i], daylight, averages);
      expect(entry.whiteBalanceK).toBe(wanted);
      expect(wanted).toBeLessThan(automaticWhiteBalance(input.plan.layers, document.scenes[i], daylight));
    });
    // A white balance someone set by hand wins.
    const fixed = buildLightsFile({ ...input, averages, document: { ...document, view: { ...document.view, whiteBalanceK: 4000 } } });
    expect(fixed.scenes.map(({ whiteBalanceK }) => whiteBalanceK)).toEqual(fixed.scenes.map(() => 4000));
    // Twice the light is a darker picture by the app's rule; the lumens alone would not have noticed.
    const twice = buildLightsFile({ ...input, averages: new Map([...averages].map(([index, [r, g, b]]) => [index, [r * 2, g * 2, b * 2]])) });
    twice.scenes.forEach(({ exposureGuess }, i) => expect(lights.scenes[i].exposureGuess / exposureGuess).toBeCloseTo(2 ** 0.7, 2));
    // Before the room is solved there are no averages yet.
    expect(buildLightsFile({ ...input, averages: new Map() })).toEqual(buildLightsFile(input));
  });

  it("works for a room without lights", () => {
    const empty: LightsFile = lightsOf(bareRoom());
    expect([empty.fixtures, empty.runs, empty.windows]).toEqual([[], [], []]);
    expect(empty.scenes[0].exposureGuess).toBeGreaterThan(0);
  });
});
