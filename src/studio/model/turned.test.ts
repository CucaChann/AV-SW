import { describe, expect, it } from "vitest";
import { furnish } from "../layout/furnish";
import { faultsOf } from "../layout/furnish/testing/check";
import { emptyDraft, moveWall, scalePlan, settle, turnPlan } from "../plan/edit";
import { HOUSES } from "../plan/testing/houses";
import type { PlanDraft } from "../plan/types";
import { roomOf } from "../scene/roomOf";
import { isOpening, openingsOf, startFromPlan } from "./fromPlan";
import { addRun } from "./operations";
import { updatePlan } from "./roomChange";
import { wayOf } from "./turned";
import type { StudioDocument, Vec3 } from "./types";

const plans = Object.entries(HOUSES).map(([name, house]) => [name, settle(emptyDraft(), house)] as const);

describe("a plan as a whole", () => {
  it.each(plans)("tells how the %s was turned and resized", (_, draft) => {
    for (const turn of [90, 180, 270]) expect(wayOf(draft.plan, turnPlan(draft, turn).plan)).toMatchObject({ quarters: turn / 90, factor: 1 });
    for (const factor of [0.5, 0.97, 1.004, 1.1, 2.54]) expect(wayOf(draft.plan, scalePlan(draft, factor).plan)).toMatchObject({ quarters: 0, factor: expect.closeTo(factor, 3) });
    const { place } = wayOf(draft.plan, scalePlan(turnPlan(draft, 90), 1.2).plan)!;
    for (const { id, x, z } of draft.plan.corners) {
      const now = scalePlan(turnPlan(draft, 90), 1.2).plan.corners.find((corner) => corner.id === id)!;
      expect(Math.hypot(place([x, z])[0] - now.x, place([x, z])[1] - now.z)).toBeLessThan(0.005);
    }
  });

  it.each(plans)("isn't turned or resized in the %s when one wall moves", (_, draft) => {
    expect(wayOf(draft.plan, draft.plan)).toBeNull();
    for (const { id } of draft.plan.walls) {
      for (const by of [1, 0.05, -1]) expect([id, by, wayOf(draft.plan, moveWall(draft, id, by).plan)]).toEqual([id, by, null]);
      expect([id, wayOf(draft.plan, moveWall(turnPlan(draft, 90), id, 1).plan)]).toEqual([id, expect.objectContaining({ quarters: 1, factor: 1 })]);
    }
  });
});

describe("a furnished home", () => {
  const empty = startFromPlan(HOUSES.flat, { name: "Flat", height: 2.8 });
  const furnished = furnish(empty, {}).document;
  const [sofa] = furnished.elements.filter(({ name }) => name.startsWith("Sofa"));
  const light = { tag: "D1", product: { familyId: "generic", optionId: "generic-downlight", cctK: 3000, finish: "" }, tilt: 20, heading: 90, drop: 0, zoneId: furnished.zones[0].id, notes: "" };
  const home: StudioDocument = {
    ...furnished,
    site: { ...furnished.site, turn: 30 },
    fixtures: [{ ...light, id: "over", mount: "ceiling", position: [sofa.x + 0.5, 2.8, sofa.z], normal: [0, -1, 0] }],
    views: [{ id: "v", name: "Sofa", position: [sofa.x, 1.5, sofa.z + 1], target: [sofa.x, 1, sofa.z], fov: 50 }],
  };
  const draftOf = ({ room, elements }: StudioDocument): PlanDraft => ({ plan: room.plan!, openings: openingsOf({ room, elements }) });
  const bare = (document: StudioDocument) => ({ ...document, elements: document.elements.filter(isOpening) });
  const roomsOf = ({ room, elements }: StudioDocument) => elements.filter((element) => !isOpening(element)).map((element) => [element.name, roomOf(room, element).id]);

  it("turns with its plan, with everything in the same place of its room", () => {
    const next = updatePlan(home, turnPlan(draftOf(home), 90));
    expect(roomsOf(next)).toEqual(roomsOf(home));
    expect(faultsOf(bare(next), next)).toEqual([]);
    const now = next.elements.find(({ id }) => id === sofa.id)!;
    expect(now.rotation).toBeCloseTo((sofa.rotation + 270) % 360, 6);
    // What was to the east is to the south now, and a light that looked east looks south.
    expect(next.fixtures[0].position).toEqual([expect.closeTo(now.x, 4), 2.8, expect.closeTo(now.z + 0.5, 4)]);
    expect(next.fixtures[0].heading).toBe(180);
    expect(next.views![0]).toMatchObject({ position: [expect.closeTo(now.x - 1, 4), 1.5, expect.closeTo(now.z, 4)], target: [expect.closeTo(now.x, 4), 1, expect.closeTo(now.z, 4)] });
    // The sun still comes in by the same windows, unless up was north all along.
    expect(next.site.turn).toBe(300);
    expect(updatePlan({ ...home, site: { ...home.site, turn: 0 } }, turnPlan(draftOf(home), 90)).site.turn).toBe(0);
  });

  it("is as it was after four turns", () => {
    const around = [1, 2, 3, 4].reduce((document) => updatePlan(document, turnPlan(draftOf(document), 90)), home);
    const placeOf = ({ id, wall, along, x, z, rotation }: StudioDocument["elements"][number]) => ({ id, wall, ...(wall ? { along: expect.closeTo(along, 2) } : { x: expect.closeTo(x, 2), z: expect.closeTo(z, 2), rotation: expect.closeTo(rotation, 4) }) });
    expect(around.elements).toMatchObject(home.elements.map(placeOf));
  });

  it("grows with its plan: sets of furniture keep their distances, and rooms their furniture", () => {
    const next = updatePlan(home, scalePlan(draftOf(home), 1.1));
    expect(roomsOf(next)).toEqual(roomsOf(home));
    expect(faultsOf(bare(next), next)).toEqual([]);
    const [table, rug] = ["Coffee table", "Rug, Living"].map((name) => home.elements.find((element) => element.name.startsWith(name))!);
    for (const piece of [table, rug]) {
      const [now, to] = [piece, sofa].map(({ id }) => next.elements.find((element) => element.id === id)!);
      expect([now.x - to.x, now.z - to.z]).toEqual([expect.closeTo(piece.x - sofa.x, 4), expect.closeTo(piece.z - sofa.z, 4)]);
    }
  });

  it("has its lights over the middle of the table still when it grew", () => {
    const { id, x, z } = home.elements.find(({ name }) => name.startsWith("Coffee table"))!;
    const pendant = { ...light, id: "pendant", mount: "pendant" as const, position: [x, 2.8, z] as Vec3, normal: [0, -1, 0] as Vec3, drop: 1 };
    const over = { ...home, fixtures: [pendant] };
    const withLine = addRun(over, { product: light.product, start: [x - 0.3, 1.6, z], end: [x + 0.3, 1.6, z], normal: [0, -1, 0], zoneId: light.zoneId }).document;
    const next = updatePlan(withLine, scalePlan(draftOf(home), 1.1));
    const now = next.elements.find((element) => element.id === id)!;
    expect(Math.hypot(now.x - x, now.z - z)).toBeGreaterThan(0.1);
    expect(next.fixtures[0].position).toEqual([expect.closeTo(now.x, 4), 2.8, expect.closeTo(now.z, 4)]);
    const { start, end } = next.runs[0];
    expect([(start[0] + end[0]) / 2, start[1], (start[2] + end[2]) / 2]).toEqual([expect.closeTo(now.x, 4), 1.6, expect.closeTo(now.z, 4)]);
  });
});
