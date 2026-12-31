import { describe, expect, it } from "vitest";
import { createCatalog, type LightFamily } from "../catalog/types";
import type { StudioDocument } from "../model/types";
import { inches } from "../model/units";
import { loadSummary } from "./loadSummary";
import { catalog, choose, emptyRoom, KURV, sceneOf, TEST_SPOT, TestRoom } from "./testRoom";

const summary = (document: StudioDocument) => loadSummary(document, sceneOf(document), catalog);

const downlight = choose("generic-downlight", { generic: { beamDeg: 40, lumens: 750, watts: 9 } });
const kurv = choose("qtl-qcap-kurv");

describe("connected load", () => {
  it("is all zeros for an empty room", () => {
    expect(summary(emptyRoom())).toEqual({
      zones: [],
      total: { fixtureCount: 0, fixtureWatts: 0, runCount: 0, runLength: 0, runWatts: 0, watts: 0, unknown: [], placeholders: [] },
      floorArea: 50,
      wattsPerSquareMeter: 0,
      wattsPerSquareFoot: 0,
      findings: [],
      unverified: false,
      units: "imperial",
    });
  });

  it("adds up each zone and the room", () => {
    const room = new TestRoom();
    const lights = room.zone("Downlights");
    const cove = room.zone("Cove", "0-10v");
    room.zone("Spare", "switched");
    for (let i = 0; i < 4; i += 1) room.fixture(lights, downlight, i, 0);
    room.run(cove, kurv, 96);
    room.run(cove, kurv, 48);
    room.fixture(cove, downlight, -1, 0);
    const { zones, total, floorArea, wattsPerSquareMeter, wattsPerSquareFoot, findings } = summary(room.document);

    // Downlights: 4 x 9 = 36 W. Cove: 9 W + (8 ft + 4 ft) x 5 W/ft = 9 + 60 = 69 W. Empty zones stay listed.
    expect(zones.map((zone) => [zone.zoneName, zone.zone?.control, zone.fixtureCount, zone.fixtureWatts, zone.runCount, zone.runWatts, zone.watts])).toEqual([
      ["Downlights", "phase", 4, 36, 0, 0, 36],
      ["Cove", "0-10v", 1, 9, 2, 60, 69],
      ["Spare", "switched", 0, 0, 0, 0, 0],
    ]);
    // 96 + 48 = 144 in of channel.
    expect(zones[1].runLength).toBeCloseTo(inches(144), 9);
    expect(total).toMatchObject({ fixtureCount: 5, fixtureWatts: 45, runCount: 2, runWatts: 60, watts: 105, unknown: [] });
    // 105 W / 50 m2 = 2.1 W/m2. 50 m2 = 538.196 ft2, so 0.1951 W/ft2.
    expect(floorArea).toBe(50);
    expect(wattsPerSquareMeter).toBeCloseTo(2.1, 9);
    expect(wattsPerSquareFoot).toBeCloseTo(105 / 538.1955, 6);
    expect(findings).toEqual([]);
  });

  it("counts the LED that is ordered, not the channel that is drawn", () => {
    const room = new TestRoom();
    // 72.98 in of channel is ordered as 72 in: 6 ft x 5 = 30 W. The second run has 36 in of LED: 15 W.
    const cove = room.zone("Cove");
    room.run(cove, kurv, 72.98);
    room.run(cove, kurv, 48, { led: "centered", ledLength: inches(36) });
    const { total } = summary(room.document);
    expect(total.runWatts).toBeCloseTo(45, 9);
    expect(total.runLength).toBeCloseTo(inches(72.98 + 48), 9);
  });

  it("names lights whose watts nobody listed", () => {
    const room = new TestRoom();
    const zone = room.zone("Art", "0-10v");
    room.fixture(zone, choose("test-spot", { optionId: "bare" }), 0, 0);
    room.fixture(zone, choose("test-spot"), 1, 0);
    expect(summary(room.document).total).toMatchObject({ fixtureCount: 2, fixtureWatts: 12.4, watts: 12.4, unknown: ["D1"] });
    room.run(zone, kurv, 48);
    const unlisted: LightFamily = { ...KURV, options: [{ ...KURV.options[0], wattsPerFt: undefined }] };
    const { total } = loadSummary(room.document, sceneOf(room.document), createCatalog([TEST_SPOT, unlisted]));
    expect(total).toMatchObject({ runCount: 1, runWatts: 0, watts: 12.4, unknown: ["D1", "L1"] });
  });

  it("tells typed-in and unchecked watts apart from the rest", () => {
    const room = new TestRoom();
    const zone = room.zone("Zone 1", "0-10v");
    room.fixture(zone, choose("test-spot"), 0, 0);
    // The test spot's data counts as checked by a person.
    expect(summary(room.document)).toMatchObject({ unverified: false, total: { placeholders: [] } });
    room.fixture(zone, downlight, 1, 0);
    room.run(zone, choose("generic-linear"), 48);
    expect(summary(room.document)).toMatchObject({ unverified: false, total: { placeholders: ["D2", "L1"] } });
    room.run(zone, kurv, 48);
    expect(summary(room.document)).toMatchObject({ unverified: true, total: { placeholders: ["D2", "L1"] } });
  });

  it("keeps lights without a zone in the total", () => {
    const room = new TestRoom();
    room.zone("Zone 1");
    room.fixture("deleted-zone", downlight, 0, 0);
    const { zones, total } = summary(room.document);
    expect(zones.map((zone) => [zone.zoneName, zone.zone, zone.watts])).toEqual([
      ["Zone 1", room.document.zones[0], 0],
      ["No zone", null, 9],
    ]);
    expect(total.watts).toBe(9);
  });

  it("explains control types that don't match", () => {
    const room = new TestRoom();
    const bar = room.zone("Bar", "dali");
    room.run(bar, kurv, 48);
    room.run(bar, kurv, 48);
    room.run(room.zone("Cove", "phase"), kurv, 48);
    const { findings } = summary(room.document);
    expect(findings).toHaveLength(1);
    expect(findings[0]).toMatchObject({
      severity: "problem",
      title: "Control type doesn't match",
      detail:
        "Bar is set to DALI. QTL Q-CAP KURV (L1, L2) lists phase dimming, 0-10V and on/off switching. Change the zone's control or the product.",
      tags: ["L1", "L2"],
      target: { kind: "run", id: room.document.runs[0].id },
    });
  });
});
