import { describe, expect, it } from "vitest";
import { bundledLibrary } from "../../library/load";
import type { Compatibility, Library } from "../../library/schema";
import { GENERIC_FAMILIES } from "../catalog/generic";
import { createCatalog, type LightFamily } from "../catalog/types";
import { parseStudioDocument } from "../model/schema";
import { StudioStore } from "../model/store";
import { TEMPLATES } from "../model/templates";
import type { ControlType, StudioDocument } from "../model/types";
import { driverPlan } from "./driverPlan";
import { driverPlanTable } from "./tables";
import { findChecks } from "./checks";
import { reportInput, type ReportOptions } from "./input";
import { catalog, choose, emptyRoom, KURV, sceneOf, TEST_SPOT, TestRoom, VERS } from "./testRoom";

const plan = (document: StudioDocument, options?: ReportOptions, own = catalog) =>
  driverPlan(document, sceneOf(document), own, options).groups;

const kurv = choose("qtl-qcap-kurv");
const kurvHe = choose("qtl-qcap-kurv", { optionId: "qtl-qcap-kurv-6he-etl" });

/** Runs of one product on one zone. */
function zoneOf(lengths: number[], control: ControlType = "phase", product = kurv) {
  const room = new TestRoom();
  const zone = room.zone("Cove", control);
  for (const length of lengths) room.run(zone, product, length);
  return room.document;
}

describe("power supplies from QTL's rules", () => {
  it("is empty for an empty room", () => {
    expect(driverPlan(emptyRoom(), sceneOf(emptyRoom()), catalog)).toEqual({ groups: [], reservePct: 0, units: "imperial" });
  });

  it("feeds the pieces of a long run from separate outputs", () => {
    // 240 in = 20 ft x 5 W/ft = 100 W. One output carries 96 W at most, so the two 120 in pieces
    // (10 ft x 5 = 50 W each) get one output each. 100 W is over 96 W, so the 192 W supply.
    const [group] = plan(zoneOf([240]));
    expect(group).toMatchObject({ zoneName: "Cove", product: "QTL Q-CAP KURV", status: "sized", watts: 100, unknown: [], unverified: true });
    expect(group.supplies).toHaveLength(1);
    const [supply] = group.supplies;
    expect(supply).toMatchObject({ mark: "PS1", brand: "QTL", model: "QZ-PRO-PH/0-10V", capacityW: 192, outputCount: 2, maxPerOutputW: 96, watts: 100 });
    expect(supply.outputs.map((output) => [output.number, output.watts, output.loads.map((load) => [load.tag, load.piece, load.ledIn])])).toEqual([
      [1, 50, [["L1", 1, 120]]],
      [2, 50, [["L1", 2, 120]]],
    ]);
    // What QTL's sheet says about the pair comes with it.
    const pair = bundledLibrary().compatibility.find(({ a, b }) => a.familyId === "qtl-qcap-kurv" && b.familyId === "qtl-qz-pro-ph-010");
    expect(group.notes).toEqual(["L1: more than one output can carry, so each piece has its own feed", ...(pair?.conditions ?? ["No record"])]);
    // QTL's voltage drop page counts 91.7% of 24 V on a dimmer: 50 W / 22.008 V = 2.272 A. 3% of 24 V = 0.72 V.
    expect(supply.outputs[0].voltageDrop).toEqual({ currentA: 2.272, calculationV: 22.008, maxDropV: 0.72, percent: 3, nominalV: 24 });
    // Everything on one cable: 100 / 22.008 = 4.544 A.
    expect(group.voltageDrop?.currentA).toBe(4.544);
  });

  it("puts a zone on the smallest supply that carries it", () => {
    // 3 x 48 in = 3 x 4 ft x 5 W/ft = 60 W, exactly the 60 W supply.
    const [group] = plan(zoneOf([48, 48, 48]));
    expect(group.supplies.map((supply) => [supply.capacityW, supply.watts, supply.outputs.length])).toEqual([[60, 60, 1]]);
    expect(group.supplies[0].outputs[0].loads.map((load) => load.tag)).toEqual(["L1", "L2", "L3"]);
    expect(group.supplies[0].outputs[0].loads.every((load) => load.piece === null)).toBe(true);
    // One inch more on one of them: 60.42 W, so 96 W.
    expect(plan(zoneOf([48, 48, 49]))[0].supplies[0].capacityW).toBe(96);
  });

  it("uses the watts of the version that was picked", () => {
    // 240 in of the 6.0HE version: 20 ft x 6 = 120 W, 60 W a piece.
    const [group] = plan(zoneOf([240], "phase", kurvHe));
    expect(group.supplies[0].outputs.map((output) => output.watts)).toEqual([60, 60]);
    expect(group.supplies[0].capacityW).toBe(192);
  });

  it("starts another supply when one is full", () => {
    // 4 x 191 in = 4 x 79.58 W. Two don't share a 96 W output, and the largest supply has three outputs:
    // three runs on 288 W and the fourth on its own 96 W.
    const [group] = plan(zoneOf([191, 191, 191, 191]));
    expect(group.supplies.map((supply) => [supply.mark, supply.capacityW, supply.outputs.length])).toEqual([
      ["PS1", 288, 3],
      ["PS2", 96, 1],
    ]);
    expect(group.supplies[1].outputs[0].watts).toBeCloseTo((191 / 12) * 5, 9);
  });

  it("never shares a supply between zones", () => {
    const room = new TestRoom();
    const first = room.zone("Bar");
    const second = room.zone("Cove");
    room.run(second, kurv, 48);
    room.run(first, kurv, 48);
    const groups = plan(room.document);
    // In the order of the zones. 48 in = 20 W, so 30 W each.
    expect(groups.map((group) => [group.zoneName, group.tags, group.supplies.map((supply) => [supply.mark, supply.capacityW])])).toEqual([
      ["Bar", ["L2"], [["PS1", 30]]],
      ["Cove", ["L1"], [["PS2", 30]]],
    ]);
  });

  it("keeps product families apart but not the outputs of one family", () => {
    const room = new TestRoom();
    const zone = room.zone("Cove");
    room.run(zone, kurv, 48);
    room.run(zone, choose("qtl-vers-flush-02"), 48);
    room.run(zone, kurvHe, 48);
    // KURV: 4 ft x 5 + 4 ft x 6 = 44 W -> 60 W. VERS-FLUSH: 20 W -> 30 W.
    expect(plan(room.document).map((group) => [group.product, group.tags, group.watts, group.supplies[0].capacityW])).toEqual([
      ["QTL Q-CAP KURV", ["L1", "L3"], 44, 60],
      ["QTL VERS-FLUSH (02)", ["L2"], 20, 30],
    ]);
  });

  it("picks the supply by the zone's control", () => {
    const model = (control: ControlType) => plan(zoneOf([48], control))[0].supplies.map((supply) => supply.model);
    expect(model("phase")).toEqual(["QZ-PRO-PH/0-10V"]);
    expect(model("0-10v")).toEqual(["QZ-PRO-PH/0-10V"]);
    expect(model("switched")).toEqual(["QZ-ND"]);
    // On a plain switch nothing lowers the voltage: 20 W / 24 V = 0.833 A.
    expect(plan(zoneOf([48], "switched"))[0].supplies[0].outputs[0].voltageDrop?.currentA).toBe(0.833);
  });

  it("asks for help where no supply lists the control", () => {
    for (const [control, words] of [["dali", "DALI"], ["lutron-ecosystem", "Lutron EcoSystem"], ["lutron-ketra", "Lutron Clear Connect Type X"], ["dmx", "DMX"]] as const) {
      const [group] = plan(zoneOf([48], control));
      expect(group).toMatchObject({ status: "choose", supplies: [], watts: 20 });
      expect(group.notes).toEqual([`The library has no QTL supply for this light that lists ${words}. Choose one with QTL`]);
      // The cable guidance still applies.
      expect(group.voltageDrop?.maxDropV).toBe(0.72);
    }
  });

  it("asks for help with a run that no output can carry and that can't be split", () => {
    // VERS-FLUSH, 240 in: 100 W, and the pieces aren't known.
    const [group] = plan(zoneOf([240], "phase", choose("qtl-vers-flush-02")));
    expect(group).toMatchObject({ status: "choose", supplies: [], watts: 100 });
    expect(group.notes).toEqual(["L1 is more than one supply output can carry. Choose the power supply with QTL"]);
  });

  it("names the runs that are in the way, not the longest one", () => {
    // 383 in of the 5 W/ft version is 160 W but comes in three pieces of at most 128 in = 53.3 W. 190 in of the
    // 6.0HE version is one piece of 95 W, and 15% kept free leaves 81.6 W of an output.
    const room = new TestRoom();
    const zone = room.zone("Cove");
    room.run(zone, kurv, 383);
    room.run(zone, kurvHe, 190);
    const note = (document = room.document) => plan(document, { driverReservePct: 15 })[0].notes[0];
    expect(note()).toMatch(/^L2 is more than one supply output can carry with 15% kept free\./);
    room.run(zone, kurvHe, 188);
    expect(note()).toMatch(/^L2, L3 are each more than one supply output can carry/);
    room.run(zone, kurvHe, 190, { tag: "" });
    expect(note()).toMatch(/^L2, L3 and 1 unmarked light are each more than/);
  });

  it("fills outputs to the brim before it starts another supply", () => {
    // 4 W/ft: 145 + 72 + 71 in = 288 in = 24 ft = 96 W, exactly one output. Six of each fill six outputs, so two supplies.
    const strip: LightFamily = { ...VERS, options: [{ ...VERS.options[0], wattsPerFt: 4 }] };
    const lengths = [145, 72, 71].flatMap((length) => Array.from({ length: 6 }, () => length));
    const [group] = plan(zoneOf(lengths, "phase", choose("qtl-vers-flush-02")), {}, createCatalog([strip]));
    expect(group.watts).toBeCloseTo(576, 6);
    expect(group.supplies.map((supply) => [supply.capacityW, supply.outputs.length])).toEqual([[288, 3], [288, 3]]);
  });

  it("leaves color-changing light to the maker", () => {
    const tunable: LightFamily = { ...KURV, colorMode: "tunable", cctRange: [1800, 6500] };
    const [group] = plan(zoneOf([48]), {}, createCatalog([tunable]));
    expect(group).toMatchObject({ status: "choose", supplies: [] });
    expect(group.notes).toEqual(["Tunable light can need its own supply and control. Choose them with QTL"]);
  });

  it("keeps the reserve a project asks for", () => {
    // 62 in = 25.83 W fits 30 W. With 20% kept free 30 W only gives 24 W, so 60 W.
    expect(plan(zoneOf([62]))[0].supplies[0].capacityW).toBe(30);
    const [group] = plan(zoneOf([62]), { driverReservePct: 20 });
    expect(group.supplies[0].capacityW).toBe(60);
    expect(group.notes).toContain("20% of every supply is kept free, as set for this project");
    // 190 in of the 6.0HE version is 95 W. That fits a 96 W output, but not with 15% kept free (81.6 W).
    expect(plan(zoneOf([190], "phase", kurvHe))[0].status).toBe("sized");
    const [tight] = plan(zoneOf([190], "phase", kurvHe), { driverReservePct: 15 });
    expect(tight.notes).toEqual(["L1 is more than one supply output can carry with 15% kept free. Choose the power supply with QTL"]);
  });

  it("asks to confirm a supply the library doesn't pair with the light", () => {
    const [group] = plan(zoneOf([48]), { library: { ...bundledLibrary(), compatibility: [] } });
    expect(group.status).toBe("sized");
    expect(group.notes).toEqual(["The library doesn't list which supplies suit QTL Q-CAP KURV. Confirm QZ-PRO-PH/0-10V with QTL"]);
  });

  it("follows what the library says about a pairing", () => {
    const library = bundledLibrary();
    const pair = (relation: Compatibility["relation"], conditions: string[]): Library => ({
      ...library,
      compatibility: [
        {
          id: "test-pair",
          a: { familyId: "qtl-qcap-kurv" },
          b: { familyId: "qtl-qz-pro-ph-010" },
          relation,
          conditions,
          ruleIds: [],
          source: { sourceId: library.sources[0].id, locator: "Test" },
          review: { status: "proposed", proposedBy: "test", proposedOn: "2026-01-01" },
        },
      ],
    });
    const works = plan(zoneOf([48]), { library: pair("conditional", ["Test condition"]) })[0];
    expect(works.status).toBe("sized");
    expect(works.notes).toEqual(["Test condition"]);
    const never = plan(zoneOf([48]), { library: pair("incompatible", []) })[0];
    expect(never).toMatchObject({ status: "choose", supplies: [] });
  });

  it("counts every record about a pairing, and says what it doesn't check", () => {
    const library = bundledLibrary();
    const record = (change: Partial<Compatibility>): Compatibility => ({
      id: "test-pair",
      a: { familyId: "qtl-qcap-kurv" },
      b: { familyId: "qtl-qz-pro-ph-010" },
      relation: "compatible",
      conditions: [],
      ruleIds: [],
      source: { sourceId: library.sources[0].id, locator: "Test" },
      review: { status: "proposed", proposedBy: "test", proposedOn: "2026-01-01" },
      ...change,
    });
    const group = (...compatibility: Compatibility[]) => plan(zoneOf([48]), { library: { ...library, compatibility } })[0];
    const brand = { a: { manufacturerId: "qtl" }, b: { manufacturerId: "qtl" } };
    // "All of the brand works together" doesn't undo "but not these two", whichever comes first.
    const never = record({ relation: "incompatible" });
    expect(group(record(brand), never).supplies).toEqual([]);
    expect(group(never, record(brand)).supplies).toEqual([]);
    // Every condition counts. A rule named by the record is only done when it is the one that sized the supply.
    const conditional = record({ relation: "conditional", ruleIds: ["qtl-qz-pro-output-grouping", "qtl-24v-voltage-drop-guidance"] });
    const works = group(record({ ...brand, relation: "conditional", conditions: ["Dry places only"] }), conditional);
    expect(works.notes).toEqual(["Dry places only", "Still to check: QTL 24V voltage-drop design target"]);
  });

  it("knows the ways a data sheet names a control type", () => {
    const library = bundledLibrary();
    const listing = (methods: string[]): Library => ({
      ...library,
      families: library.families.map((family) =>
        family.id === "qtl-qz-pro-ph-010"
          ? { ...family, brand: "Test brand", specs: { ...family.specs, "dimming.methods": { ...family.specs["dimming.methods"], value: methods } } }
          : family,
      ),
    });
    const group = (control: ControlType, methods: string[]) => plan(zoneOf([48], control), { library: listing(methods) })[0];
    expect(group("dali", ["dali"]).status).toBe("sized");
    expect(group("dali", ["dali-2"]).status).toBe("sized");
    expect(group("lutron-ketra", ["lutron-clear-connect-x"]).status).toBe("sized");
    expect(group("dali", ["0-10v"]).status).toBe("choose");
    // Sold under another name than the maker's own.
    expect(group("dali", ["dali"]).supplies[0].brand).toBe("Test brand");
  });

  it("cites the documents it used", () => {
    const { citations } = plan(zoneOf([48]))[0];
    const titles = citations.map((citation) => citation.title);
    expect(titles).toEqual(
      expect.arrayContaining([
        "QZ-PRO-PH/0-10V Master Ordering Guide Set",
        "QZ-PRO-PH/0-10V 24V DC Power Supply - 30W-288W",
        "How to Fix Voltage Drop Between Power Supply and Fixture",
      ]),
    );
    // The page of the light's own sheet that lists the supply.
    expect(citations.map(({ locator }) => locator)).toContain("p.8, Compatible power supplies, Phase and 0-10V rows");
  });

  it("cites what a refusal rests on, too", () => {
    // The 96 W limit and the control types come from records nobody has checked, whether a supply is picked or not.
    const limit = plan(zoneOf([240], "phase", choose("qtl-vers-flush-02")))[0];
    expect(limit.basis.unverified).toBe(true);
    expect(limit.basis.citations.map(({ title }) => title)).toContain("QZ-PRO-PH/0-10V Master Ordering Guide Set");
    // Voltage drop has nothing to do with the refusal, so only the whole group cites it.
    const drop = "How to Fix Voltage Drop Between Power Supply and Fixture";
    expect(limit.basis.citations.map(({ title }) => title)).not.toContain(drop);
    expect(limit.citations.map(({ title }) => title)).toContain(drop);
    const control = plan(zoneOf([48], "dmx"))[0].basis.citations.map(({ title, locator }) => `${title}, ${locator}`);
    expect(control).toContain("QZ-PRO-PH/0-10V 24V DC Power Supply - 30W-288W, Page 2 > PH/010 Dimming");
    expect(control).toContain("QZ-ND 24V DC Power Supply - 30W-288W, Technical Information > Dimming Protocol");
  });

  it("never overloads an output and feeds every run once", () => {
    let seed = 11;
    const random = () => {
      seed = (seed * 16807) % 2147483647;
      return seed / 2147483647;
    };
    for (let trial = 0; trial < 25; trial += 1) {
      const lengths = Array.from({ length: 1 + Math.floor(random() * 14) }, () => 12 + Math.floor(random() * 371));
      // The 5 W/ft version leaves room for a reserve: its longest piece is 191 / 12 x 5 = 79.6 W.
      const reserve = trial % 4 === 1 ? 15 : 0;
      const [group] = plan(zoneOf(lengths, "phase", trial % 2 ? kurv : kurvHe), { driverReservePct: reserve });
      expect(group.status).toBe("sized");
      for (const supply of group.supplies) {
        expect(supply.watts).toBeLessThanOrEqual(supply.capacityW * (1 - reserve / 100) + 1e-6);
        expect(supply.outputs.length).toBeLessThanOrEqual(supply.outputCount);
        for (const output of supply.outputs) {
          expect(output.watts).toBeLessThanOrEqual(supply.maxPerOutputW * (1 - reserve / 100) + 1e-6);
          expect(output.loads.reduce((sum, load) => sum + load.watts, 0)).toBeCloseTo(output.watts, 6);
        }
      }
      const loads = group.supplies.flatMap((supply) => supply.outputs.flatMap((output) => output.loads));
      expect(new Set(loads.map((load) => `${load.runId}/${load.piece}`)).size).toBe(loads.length);
      expect(new Set(loads.map((load) => load.runId)).size).toBe(lengths.length);
      expect(loads.reduce((sum, load) => sum + load.watts, 0)).toBeCloseTo(group.watts, 6);
      expect(loads.reduce((sum, load) => sum + load.ledIn, 0)).toBeCloseTo(group.ledIn ?? NaN, 2);
    }
  });
});

describe("power supplies without a rule", () => {
  it("reports the watts and waits for the real product", () => {
    // 96 in = 8 ft x 2.5 W/ft = 20 W.
    const [group] = plan(zoneOf([96], "phase", choose("generic-linear")));
    expect(group).toMatchObject({ status: "choose", supplies: [], watts: 20, maker: "the manufacturer", voltageDrop: null, citations: [], unverified: false });
    expect(group.notes).toEqual(["Placeholder product. Choose the power supply once the real product is picked"]);
  });

  it("sends a real product without a rule to its maker", () => {
    const strip: LightFamily = { ...KURV, id: "test-strip", brand: "Test brand", manufacturer: "Test brand", name: "Test strip" };
    const [group] = plan(zoneOf([48], "phase", { ...kurv, familyId: "test-strip" }), {}, createCatalog([strip]));
    expect(group).toMatchObject({ status: "choose", watts: 20, voltageDrop: null });
    // It may have its supply built in, so this doesn't say that it needs one.
    expect(group.notes).toEqual(["The library has no power supply for it. Ask Test brand which one it needs, if any"]);
    // The 20 W themselves come from a catalog entry nobody has checked.
    expect(group).toMatchObject({ unverified: true, basis: { citations: [], unverified: false } });
  });

  it("doesn't size what it doesn't know the watts of", () => {
    const unlisted: LightFamily = { ...KURV, options: [{ ...KURV.options[0], wattsPerFt: undefined }, KURV.options[1]] };
    const room = new TestRoom();
    const zone = room.zone("Cove");
    room.run(zone, kurv, 48);
    room.run(zone, kurvHe, 48);
    const [group] = plan(room.document, {}, createCatalog([unlisted]));
    // Only the second run counts: 4 ft x 6 = 24 W.
    expect(group).toMatchObject({ status: "watts-missing", supplies: [], watts: 24, unknown: ["L1"] });
    expect(group.notes).toEqual(["No watts are listed for L1, so the supply can't be sized"]);
    // 24 W alone would give a current that is too low for the cable.
    expect(group.voltageDrop).toBeNull();
    room.run(zone, kurv, 48, { tag: "" });
    expect(plan(room.document, {}, createCatalog([unlisted]))[0].notes[0]).toMatch(/^No watts are listed for L1 and 1 unmarked light, /);
  });

  it("needs no supply for light that draws no power", () => {
    const [group] = plan(zoneOf([48], "switched", choose("generic-flame")));
    expect(group).toMatchObject({ status: "no-load", supplies: [], watts: 0, notes: ["Draws no power"] });
  });

  it("can't size a run that isn't on a zone", () => {
    const room = new TestRoom();
    room.zone("Cove");
    room.run("deleted-zone", kurv, 48);
    const [group] = plan(room.document);
    expect(group).toMatchObject({ zone: null, zoneName: "No zone", status: "choose", basis: { citations: [], unverified: false } });
    expect(group.notes).toEqual(["Not on a zone, so the control type isn't known"]);
  });
});

describe("fixtures that don't run from the line", () => {
  const cite = (locator: string) => ({ title: "Test sheet", url: "https://example.com/sheet.pdf", locator });
  const track = { text: "48 V DC power supply for the track", voltageV: 48, citation: cite("p.8") };
  const driver = { text: "Constant-current driver, 350 mA, sold separately", citation: cite("p.9") };
  const [narrow, bare] = TEST_SPOT.options;
  const own = createCatalog([
    { ...TEST_SPOT, options: [narrow, { ...narrow, id: "head", supply: track }, { ...narrow, id: "small", watts: 5, supply: driver }, { ...bare, supply: track }] },
    { ...TEST_SPOT, id: "test-pendant", name: "Test pendant", options: [{ ...narrow, id: "pendant", supply: { ...track, citation: cite("p.4") } }] },
    { ...TEST_SPOT, id: "other-spot", brand: "Another brand", options: [{ ...narrow, id: "other", supply: track }] },
    KURV,
  ]);
  const head = choose("test-spot", { optionId: "head" });

  it("have their supply on the list, although the library can't size it", () => {
    const room = new TestRoom();
    const [art, hall] = [room.zone("Art", "0-10v"), room.zone("Hall", "phase")];
    for (const [zone, product] of [[hall, head], [art, head], [art, choose("test-spot", { optionId: "small" })], [art, head], [art, choose("test-spot")]] as const) {
      room.fixture(zone, product, room.document.fixtures.length, 0);
    }
    room.run(art, kurv, 48);
    const groups = plan(room.document, undefined, own);
    // By zone, and by what has to be bought. D5 runs from the line.
    expect(groups.map((group) => [group.zoneName, group.product, group.tags, group.needs, group.watts, group.status])).toEqual([
      ["Art", "QTL Q-CAP KURV", ["L1"], "", 20, "sized"],
      ["Art", "Test brand Test spot", ["D2", "D4"], "48 V DC power supply for the track", 24.8, "choose"],
      ["Art", "Test brand Test spot", ["D3"], "Constant-current driver, 350 mA, sold separately", 5, "choose"],
      ["Hall", "Test brand Test spot", ["D1"], "48 V DC power supply for the track", 12.4, "choose"],
    ]);
    expect(groups[1]).toMatchObject({ runIds: [], ledIn: null, supplies: [], voltageDrop: null, unknown: [], unverified: false });
    expect(groups[1].fixtureIds).toEqual([room.document.fixtures[1].id, room.document.fixtures[3].id]);
    expect(groups[1].citations).toEqual([track.citation]);
    expect(groups.map(({ notes }) => notes).slice(1)).toEqual([
      ["Ask Test brand which model works with 0-10V and how many are needed"],
      ["Ask Test brand which model works with 0-10V and how many are needed"],
      ["Ask Test brand which model works with phase dimming and how many are needed"],
    ]);
  });

  it("share a row when the same thing has to be bought from the same maker", () => {
    const room = new TestRoom();
    const zone = room.zone("Art", "0-10v");
    room.fixture(zone, head, 0, 0);
    room.fixture(zone, { ...head, familyId: "other-spot", optionId: "other" }, 1, 0);
    // Another head for the same track.
    room.fixture(zone, { ...head, familyId: "test-pendant", optionId: "pendant" }, 2, 0);
    const [together, other] = plan(room.document, undefined, own);
    expect(together).toMatchObject({ product: "Test brand Test spot, Test brand Test pendant", tags: ["D1", "D3"], watts: 24.8, citations: [cite("p.8"), cite("p.4")] });
    expect(other).toMatchObject({ product: "Another brand Test spot", maker: "Another brand", tags: ["D2"] });
  });

  it("are counted when each light takes one", () => {
    const own = createCatalog([{ ...TEST_SPOT, options: [{ ...bare, supply: { ...driver, perLight: true } }] }]);
    const room = new TestRoom();
    const zone = room.zone("Art", "0-10v");
    for (let x = 0; x < 3; x += 1) room.fixture(zone, choose("test-spot", { optionId: "bare" }), x, 0);
    const design = { ...room.document, driverReservePct: 20 };
    const [group] = plan(design, undefined, own);
    // Nothing to size, so nobody has to know the watts.
    expect(group).toMatchObject({ status: "one-each", needs: driver.text, tags: ["D1", "D2", "D3"], notes: [], citations: [driver.citation] });
    const { columns, rows } = driverPlanTable(driverPlan(design, sceneOf(design), own));
    expect(columns.slice(0, 2).map(({ label }, i) => [label, rows[0][i]])).toEqual([
      ["Power supply", "3 needed"],
      ["Model", driver.text],
    ]);
    // Bought without a decision, so nobody is asked for one.
    expect(findChecks(reportInput(design, sceneOf(design), own)).map(({ title }) => title)).not.toContain("Power supply still to choose");
  });

  it("say what is still open: watts, the zone and the spare capacity", () => {
    const room = new TestRoom();
    room.fixture(room.zone("Art", "0-10v"), choose("test-spot", { optionId: "bare" }), 0, 0);
    room.fixture("deleted-zone", head, 1, 0);
    const [unlisted, loose] = plan({ ...room.document, driverReservePct: 20 }, undefined, own);
    expect(unlisted).toMatchObject({ status: "watts-missing", unknown: ["D1"], watts: 0 });
    expect(unlisted.notes).toEqual([
      "No watts are listed for D1, so the supply can't be sized",
      "Ask Test brand which model works with 0-10V and how many are needed",
      "Keep 20% of its capacity free, as set for this project",
    ]);
    expect(loose).toMatchObject({ zone: null, status: "choose", watts: 12.4 });
    expect(loose.notes).toEqual([
      "Not on a zone, so the control type isn't known",
      "Ask Test brand which model fits and how many are needed",
      "Keep 20% of its capacity free, as set for this project",
    ]);
  });
});

describe("spare capacity kept with the room", () => {
  const room = TEMPLATES.find(({ id }) => id === "empty")!.build(createCatalog(GENERIC_FAMILIES));
  const reopened = (document: object) => parseStudioDocument(JSON.parse(JSON.stringify(document)));

  it("counts in every plan of the room", () => {
    // 62 in = 25.83 W fits 30 W, but not the 24 W that 20% spare leaves of it.
    const document = { ...zoneOf([62]), driverReservePct: 20 };
    expect(plan(document)[0].supplies[0].capacityW).toBe(60);
    // Whoever asks for a report can still try another number.
    expect(plan(document, { driverReservePct: 0 })[0].supplies[0].capacityW).toBe(30);
  });

  it("is saved with the room, and older rooms open without it", () => {
    expect(reopened({ ...room, driverReservePct: 20 }).driverReservePct).toBe(20);
    expect(reopened(room)).toEqual(room);
    expect(room).not.toHaveProperty("driverReservePct");
    for (const driverReservePct of [-1, 81]) expect(() => reopened({ ...room, driverReservePct })).toThrow(/driverReservePct/);
  });

  it("can be undone", () => {
    const store = new StudioStore(room);
    store.change((document) => ({ ...document, driverReservePct: 20 }));
    store.undo();
    expect(store.document.driverReservePct).toBeUndefined();
    store.redo();
    expect(store.document.driverReservePct).toBe(20);
  });
});
