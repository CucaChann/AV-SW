import { describe, expect, it } from "vitest";
import { studioCatalog } from "../catalog";
import { createCatalog, type LightFamily, type LightOption } from "../catalog/types";
import { addFixtures, addIes, addRun, defaultChoice, updateFixture } from "../model/operations";
import type { StudioDocument } from "../model/types";
import { buildTable, linearOpticTable, sampleTable, wallWashTable, type DistributionTable } from "../photometry/distribution";
import { parseIes, writeIes } from "../photometry/ies";
import { exportIesFiles, productLabel, safeFileName, uniqueFileNames } from "./sceneFiles";
import { bareRoom, choice, kitInput, template, withFixture } from "./testRoom";

const exported = (document: StudioDocument) => exportIesFiles(document, kitInput(document).plan);
const RAD = Math.PI / 180;

/** The same light in a file that counts its planes from another side. */
const spin = (table: DistributionTable, degrees: number) =>
  buildTable((gamma, c) => sampleTable(table, gamma, c - degrees * RAD), 24, 90);

/** Changes numbers in the two rows after TILT, counted from the first. */
function edit(text: string, fields: Record<number, string>) {
  const lines = text.split("\n");
  const at = lines.findIndex((line) => line.startsWith("TILT"));
  const numbers = `${lines[at + 1]} ${lines[at + 2]}`.split(" ").map((value, i) => fields[i] ?? value);
  lines.splice(at + 1, 2, numbers.slice(0, 10).join(" "), numbers.slice(10).join(" "));
  return lines.join("\n");
}

function withLoaded(text: string, name = "Washer.ies") {
  const room = withFixture(bareRoom(), "generic-wall-washer");
  const { document, id } = addIes(room, { name, text });
  const [fixture] = document.fixtures;
  return updateFixture(document, fixture.id, { product: { ...fixture.product, iesId: id } });
}

function withLoadedRun(text: string) {
  const { document, id } = addIes(bareRoom(), { name: "Cove.ies", text });
  const product = { ...choice("generic-grazer"), iesId: id };
  return addRun(document, { product, start: [-1, 2.6, -1], end: [1, 2.6, -1], normal: [0, -1, 0] }).document;
}

describe("file names", () => {
  it("keeps good names as they are", () => {
    expect(safeFileName("Great room, evening")).toBe("Great room, evening");
    expect(safeFileName("Küche 25°")).toBe("Küche 25°");
    expect(safeFileName("Rania D2.IES", { extension: ".ies" })).toBe("Rania D2.ies");
  });

  it("takes out what Windows and Macs don't allow", () => {
    expect(safeFileName('a/b\\c:d*e?f"g<h>i|j')).toBe("a-b-c-d-e-f-g-h-i-j");
    expect(safeFileName("  .hidden. . ")).toBe("hidden");
    expect(safeFileName("tab\there\u0000\u202e")).toBe("tabhere");
    expect(safeFileName("../../etc/passwd")).toBe("-..-etc-passwd");
  });

  it("avoids device names", () => {
    expect(safeFileName("CON")).toBe("CON file");
    expect(safeFileName("nul.v2", { extension: ".ies" })).toBe("nul-v2 file.ies");
    expect(safeFileName("Lpt1", { extension: ".ies" })).toBe("Lpt1 file.ies");
    expect(safeFileName("Console")).toBe("Console");
  });

  it("falls back when nothing is left, and shortens long names", () => {
    expect(safeFileName("???", { fallback: "room" })).toBe("room");
    expect(safeFileName("", { extension: ".zip" })).toBe("file.zip");
    expect(safeFileName("x".repeat(300), { extension: ".ies" })).toHaveLength(84);
    // Emoji and other pairs are never cut in half.
    expect(new Set(safeFileName("💡".repeat(100)))).toEqual(new Set(["💡"]));
  });

  it("can stick to plain letters", () => {
    expect(safeFileName("Café 25° α", { ascii: true })).toBe("Cafe 25- -");
  });

  it("numbers names that would overwrite each other", () => {
    const unique = uniqueFileNames();
    expect([unique("Beam.ies"), unique("beam.IES"), unique("Beam.ies"), unique("notes")]).toEqual(["Beam.ies", "beam 2.IES", "Beam 3.ies", "notes"]);
  });
});

describe("product labels", () => {
  const family = { name: "Rania", brand: "Lutron", review: "proposed" } as LightFamily;
  const option = { id: "a", label: "25 degree", distribution: "spot", form: "downlight" } as const;

  it("names the maker once and the option for real products", () => {
    expect(productLabel({ family, option })).toBe("Lutron Rania, 25 degree");
    expect(productLabel({ family: { ...family, name: "Lutron Rania" }, option })).toBe("Lutron Rania, 25 degree");
    expect(productLabel({ family: { ...family, brand: "Generic", name: "Downlight", review: "generic" }, option })).toBe("Generic Downlight");
  });
});

describe("IES file names and notes", () => {
  const maker = (label: string, extra: Partial<LightOption> = {}): LightFamily => ({
    id: "test-real",
    brand: "Maker",
    manufacturer: "Maker",
    name: "X Series Round Downlight (3 in, formerly designated 2 in)",
    description: "",
    group: "Recessed",
    colorMode: "static",
    cctOptions: [3000],
    controls: [],
    finishes: [],
    review: "proposed",
    options: [{ id: "a", label, distribution: "spot", form: "downlight", beamDeg: 25, lumens: 859, watts: 9, ...extra }],
  });
  const only = (family: LightFamily) => {
    const products = createCatalog([family]);
    const { document } = addFixtures(bareRoom(), [
      { product: { familyId: family.id, optionId: "a", cctK: 3000, finish: "" }, mount: "ceiling", position: [0, 2.7, 0], normal: [0, -1, 0] },
    ]);
    return exportIesFiles(document, kitInput(document, products).plan).files[0];
  };

  it("spell signs out and end with the lumens", () => {
    expect(only({ ...maker("25\u00b0 low glare, 13 W"), name: '3" Downlight' }).file).toBe("Maker 3 in Downlight, 25 deg low glare, 13 W, 859 lm.ies");
    const [{ file }] = exported(withFixture(bareRoom(), "generic-downlight", { lumens: 750, beamDeg: 40 })).files;
    expect(file).toBe("Generic Downlight, 40 deg, 750 lm.ies");
  });

  it("get shorter without losing the lumens or cutting a word in half", () => {
    expect(only(maker("1000 lm Wide Flood (50\u00b0), warm dim 3000K-1800K")).file).toBe(
      "Maker X Series Round Downlight, 1000 lm Wide Flood, warm dim 3000K-1800K, 859 lm.ies",
    );
    const { file } = only(maker("1000 lm General Ambient module in a wall wash trim for sloped ceilings, warm dim"));
    expect(file).toBe("Maker X Series Round Downlight, 1000 lm General Ambient module in a wall wash trim for, 859 lm.ies");
    expect(file.length).toBeLessThanOrEqual(104);
  });

  it("say where the beam comes from", () => {
    expect(only(maker("25\u00b0")).text).toContain("[OTHER] Beam rebuilt from the beam angle alone; load the IES file for final numbers.\n");
    const measured = { peakDeg: 0, peakCdPerLumen: 4, half: [12.5, 12.5], tenth: [24, 24], sideHalf: 12.5, sideTenth: 24 } satisfies LightOption["measured"];
    expect(only(maker("25\u00b0", { measured })).text).toContain("[OTHER] Beam rebuilt from angles measured in the maker's IES file.\n");
    const [{ text }] = exported(withFixture(bareRoom(), "generic-downlight")).files;
    expect(text).toContain("[OTHER] Drawn from typical numbers, not measured.\n");
    const long = only(maker("25\u00b0", { assumptions: Array.from({ length: 12 }, (_, i) => `This is remark number ${i + 1} about the numbers`) })).text;
    for (const line of long.split("\n")) expect(line.length).toBeLessThanOrEqual(254);
  });
});

describe("the product library", () => {
  it("gives every product line a file that reads back", () => {
    const products = studioCatalog();
    const lines = products.families.filter(({ options }) => options.length > 0);
    const isRun = ({ options }: LightFamily) => options[0].form === "linear";
    const { document: lit } = addFixtures(
      bareRoom(),
      lines.filter((family) => !isRun(family)).map((family) => ({ product: defaultChoice(family), mount: "ceiling", position: [0, 2.7, 0], normal: [0, -1, 0] })),
    );
    const document = lines
      .filter(isRun)
      .reduce((room, family) => addRun(room, { product: defaultChoice(family), start: [-1, 1, 0], end: [1, 1, 0], normal: [0, -1, 0] }).document, lit);
    const { files } = exportIesFiles(document, kitInput(document, products).plan);
    expect(files.length).toBeGreaterThan(50);
    expect(new Set(files.map(({ file }) => file.toLowerCase())).size).toBe(files.length);
    for (const { file, text, lumens } of files) {
      expect(file).toMatch(/^[\x20-\x7e]+, [1-9]\d* lm( per m)?( \d+)?\.ies$/);
      expect(file.length).toBeLessThanOrEqual(108);
      expect(Math.max(...text.split("\n").map((line) => line.length)), file).toBeLessThanOrEqual(254);
      expect(parseIes(text).lumens / lumens, file).toBeCloseTo(1, 1);
    }
    // More than a thousand files, and the library keeps growing.
  }, 240_000);
});

describe("IES files", () => {
  it("writes one file per product and output, with the right lumens", () => {
    let document = withFixture(bareRoom(), "generic-downlight", { lumens: 750 });
    document = withFixture(document, "generic-downlight", { lumens: 750 }, { position: [1, 2.7, 0] });
    document = withFixture(document, "generic-downlight", { lumens: 500 });
    document = withFixture(document, "generic-downlight", { lumens: 750, beamDeg: 25 });
    const { files, byLight } = exported(document);
    expect(files.map(({ lumens, tags }) => [lumens, tags])).toEqual([
      [750, ["D1", "D2"]],
      [500, ["D3"]],
      [750, ["D4"]],
    ]);
    expect(new Set(files.map(({ file }) => file)).size).toBe(3);
    for (const { text, lumens } of files) expect(parseIes(text).lumens / lumens).toBeCloseTo(1, 2);
    expect(byLight.get(`fixture/${document.fixtures[1].id}`)).toBe(files[0]);
  });

  it("describes a metre of linear light", () => {
    const document = addRun(bareRoom(), { product: choice("generic-linear"), start: [0, 1, 0], end: [2.5, 1, 0] }).document;
    const { files } = exported(document);
    const [{ product }] = kitInput(document).plan.runs;
    expect(files).toHaveLength(1);
    expect(files[0]).toMatchObject({ meters: 1, turnDeg: 0, source: "written" });
    expect(files[0].lumens).toBeCloseTo(product.lumensPerMeter, 6);
    expect(files[0].file).toContain("per m");
  });

  it("covers every lit fixture and run of a finished room", () => {
    const document = template("great-room");
    const { files, byLight } = exported(document);
    const { plan } = kitInput(document);
    for (const { fixture, product } of plan.fixtures) expect(byLight.has(`fixture/${fixture.id}`)).toBe(product.lumens > 0);
    for (const { run } of plan.runs) expect(byLight.has(`run/${run.id}`)).toBe(true);
    for (const { file } of files) expect(safeFileName(file, { ascii: true, maxLength: 104 })).toBe(file);
  });

  it("leaves out products without lumens", () => {
    expect(exported(withFixture(bareRoom(), "generic-downlight", { lumens: 0 })).files).toEqual([]);
  });
});

describe("loaded IES files", () => {
  const washer = writeIes(spin(wallWashTable(), 90), { lumens: 900, name: "Washer" });

  it("go along unchanged, with the side they face", () => {
    const text = edit(washer, { 2: "2", 10: "0.9", 11: "0.8" });
    const [entry] = exported(withLoaded(text)).files;
    expect(entry).toMatchObject({ file: "Washer.ies", text, source: "loaded" });
    expect(entry.turnDeg).toBeCloseTo(90, 0);
    // Blender multiplies by the "future use" field as well, so its total is lower than the app's.
    expect(entry.lumens / (parseIes(text).lumens * 0.8)).toBeCloseTo(1, 6);
  });

  it.each([
    ["a count written with a point", edit(washer, { 0: "1.0" })],
    ["a factor of 0 in the unused field", edit(washer, { 11: "0" })],
    ["TILT in small letters", washer.replace("TILT=NONE", "tilt=none")],
    ["a space before the equals sign", washer.replace("TILT=NONE", "TILT = NONE")],
  ])("are written again when Blender would misread %s", (_, text) => {
    const document = withLoaded(text);
    const [entry] = exported(document).files;
    const [{ product }] = kitInput(document).plan.fixtures;
    expect(entry).toMatchObject({ file: "Washer.ies", source: "written", turnDeg: 0 });
    expect(entry.lumens).toBe(product.lumens);
    expect(parseIes(entry.text).lumens / product.lumens).toBeCloseTo(1, 2);
    // The new file leans toward its own 0 plane.
    expect(Math.cos(parseIes(entry.text).frontDeg * RAD)).toBeCloseTo(1, 3);
  });

  it("of linear lights say which way the run goes", () => {
    const lean = linearOpticTable(40, 20);
    // The luminous opening is 1 m long, or 1 m wide when tested the other way.
    const lengthwise = edit(writeIes(lean, { lumens: 1200, name: "Cove" }), { 8: "1" });
    const crosswise = edit(writeIes(spin(lean, 90), { lumens: 1200, name: "Cove" }), { 7: "1" });
    expect(exported(withLoadedRun(lengthwise)).files[0]).toMatchObject({ source: "loaded", turnDeg: 0, meters: 1 });
    expect(exported(withLoadedRun(crosswise)).files[0]).toMatchObject({ source: "loaded", turnDeg: 90, meters: 1 });
  });

  it("of cove lights tested shining up are turned over", () => {
    const lean = linearOpticTable(40, 20);
    const upward = buildTable((gamma, c) => sampleTable(lean, Math.PI - gamma, -c), 72, 90);
    const document = withLoadedRun(edit(writeIes(upward, { lumens: 1200, name: "Cove" }), { 8: "1" }));
    const [entry] = exported(document).files;
    expect(entry).toMatchObject({ source: "written", turnDeg: 0 });
    // Straight out of the lens there is light again, and none behind it.
    const written = parseIes(entry.text);
    expect(written.centerCandela).toBeGreaterThan(written.maxCandela * 0.3);
    expect(written.candela.every((plane) => plane[plane.length - 1] === 0)).toBe(true);
  });
});
