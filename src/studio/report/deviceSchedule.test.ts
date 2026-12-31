import { describe, expect, it } from "vitest";
import type { Element, StudioDocument } from "../model/types";
import { inches, toInches } from "../model/units";
import { DEVICES } from "../scene/elements/devices";
import { roundTo } from "./format";
import { deviceSchedule, deviceScheduleTable, toCsv } from "./index";
import { emptyRoom } from "./testRoom";

const room = emptyRoom();
let next = 0;
const device = (kind: string, place: Partial<Element> = {}): Element => ({
  id: `d${(next += 1)}`,
  kind,
  name: DEVICES.find((item) => item.kind === kind)!.label,
  wall: null,
  along: 0,
  x: 0,
  z: 0,
  rotation: 0,
  elevation: 0,
  params: {},
  finishes: {},
  ...place,
});
const withDevices = (...elements: Element[]): StudioDocument => ({ ...room, elements });
/** Lower edge of a plate whose middle is this high. */
const middle = (height: number) => inches(height - 2.25);
const table = (document: StudioDocument) => deviceScheduleTable(deviceSchedule(document));

describe("device schedule", () => {
  it("counts the same thing at the same height on the same wall once", () => {
    const { rows, quantity } = deviceSchedule(
      withDevices(
        device("outlet", { wall: "south", elevation: middle(16) }),
        device("outlet", { wall: "north", elevation: middle(16), along: -1 }),
        device("keypad", { wall: "north", elevation: middle(48), name: "By the door" }),
        device("outlet", { wall: "north", elevation: middle(16), along: 1 }),
        device("outlet", { wall: "north", elevation: middle(44), params: { offset: 0.01, gangs: 2 } }),
        device("outlet", { wall: "north", elevation: middle(16), finishes: { plate: "metal-brass" } }),
        device("speaker-ceiling", { ceiling: true }),
      ),
    );
    expect(quantity).toBe(7);
    expect(rows.map(({ device: what, quantity: many, place, heightIn, finish }) => [what, many, place, heightIn, finish])).toEqual([
      ["Keypad", 1, "North wall", 48, "White"],
      ["Outlet", 2, "North wall", 16, "White"],
      ["Outlet", 1, "North wall", 44, "White"],
      ["Outlet", 1, "North wall", 16, "Brushed brass, White"],
      ["Outlet", 1, "South wall", 16, "White"],
      ["In-ceiling speaker", 1, "Ceiling", roundTo(toInches(room.room.height), 3), "White"],
    ]);
    expect(rows[0].names).toEqual(["By the door"]);
    expect(rows[1].ids).toHaveLength(2);
  });

  it("says what each one is set to", () => {
    const details = (...elements: Element[]) => deviceSchedule(withDevices(...elements)).rows.map((row) => row.details);
    expect(details(device("keypad", { wall: "north" }))).toEqual(["4 buttons in a column, 1 column, 1 gang, engraved"]);
    expect(details(device("keypad", { wall: "north", params: { buttons: 1, columns: 2, gangs: 2, marks: 0 } }))).toEqual(["1 button in a column, 2 columns, 2 gangs"]);
    expect(details(device("light-switch", { wall: "east" }), device("speaker-ceiling", { ceiling: true, params: { shape: 1, cone: 8 } }))).toEqual(["Dimmer, 1 gang", 'Square, 8"']);
    expect(details(device("data-plate", { wall: "north" }), device("data-plate", { wall: "north", params: { style: 1, ports: 1 } }))).toEqual(["USB, 2 ports", "Data, 1 port"]);
    // What it shows is no reason to order another one.
    expect(details(device("thermostat", { wall: "north" }), device("thermostat", { wall: "north", params: { shows: 0 } }))).toEqual(["Round"]);
    expect(details(device("air-diffuser", { ceiling: true, params: { length: inches(72), slots: 1 } }))[0]).toMatch(/^Length 6'.*, 1 slot$/);
  });

  it("measures to the ceiling where the device is, in a tray too", () => {
    const tray = { ...room.room, height: 3, ceiling: { type: "tray", border: 0.8, rise: 0.25, trough: 0.15, lip: 0.06 } as const };
    const document = { ...withDevices(device("smoke-detector", { ceiling: true }), device("smoke-detector", { ceiling: true, x: tray.width / 2 - 0.4 })), room: tray };
    expect(deviceSchedule(document).rows.map(({ heightIn }) => heightIn * 25.4).map(Math.round)).toEqual([3250, 3000]);
  });

  it("prints in the units of the room and adds up", () => {
    const document = withDevices(device("keypad", { wall: "north", elevation: middle(48) }), device("keypad", { wall: "north", elevation: middle(48) }));
    const imperial = table(document);
    expect(imperial.columns.map(({ label }) => label)).toEqual(["Device", "Details", "Finish", "Qty", "Height (in)", "On", "Names"]);
    expect(imperial.rows[0].slice(3, 6)).toEqual(["2", '48"', "North wall"]);
    expect(imperial.total?.slice(0, 5)).toEqual(["Total", "", "", "2", ""]);
    const metric = table({ ...document, view: { ...document.view, units: "metric" } });
    expect(metric.columns[4].label).toBe("Height (mm)");
    expect(metric.rows[0][4]).toBe("1219");
    expect(toCsv(imperial)).toContain("Keypad,");
  });

  it("leaves furniture and lights out, and says so when there is nothing", () => {
    const { rows, empty } = table(withDevices({ ...device("keypad"), kind: "rug", name: "Rug" }));
    expect(rows).toEqual([]);
    expect(empty).toMatch(/no keypads/);
  });
});
