import { describe, expect, it } from "vitest";
import { layerSort } from "./layers";
import { isName, namesOf, sayName, withoutSizes } from "./names";
import type { Word } from "./ready";

/** Lines of text under each other, 0.2 m high. */
const lines = (...texts: string[]): Word[] => texts.map((text, i) => ({ text, at: [0, i * 0.3], width: text.length * 0.12, height: 0.2, turn: 0 }));

describe("names of rooms", () => {
  it.each([
    [["KITCHEN"], ["Kitchen"]],
    [["PRIMARY", "BEDROOM"], ["Primary bedroom"]],
    [["BEDROOM 1", "12'-0\" x 11'-6\""], ["Bedroom 1"]],
    [["BEDROOM 2 12'-0\" X 11'-6\"", "9'-0\" CLG."], ["Bedroom 2"]],
    [["WC"], ["WC"]],
    [["GREAT ROOM", "412 SQ. FT.", "HARDWOOD FLOOR"], ["Great room"]],
    [["Primary Suite"], ["Primary Suite"]],
    [["KÜCHE", "14,5 m²"], ["Küche"]],
    [["REF.", "D/W", "KITCHEN"], ["Kitchen"]],
    [["104", "OFFICE"], ["Office"]],
    [["12'-0\" x 11'-6\"", "+0'-0\""], []],
    [["SCALE: 1/4\" = 1'-0\""], []],
    [["VAULT"], ["Vault"]],
    [["W.I.C.", "8'1 x 3'4"], ["W.I.C."]],
    [["2 CAR GARAGE", "WALL BETWEEN GARAGE AND", "HOUSE, ALSO ON BEARING WALLS"], ["2 car garage"]],
  ])("%s", (texts, names) => expect(namesOf(lines(...texts))).toEqual(names));

  it("go on in the next line, however far below it is, when the first one only begins a name", () => {
    const apart = (...texts: string[]) => lines(...texts).map((line, i): Word => ({ ...line, at: [0, i * 0.6] }));
    expect(namesOf(apart("BUTLER'S", "PANTRY"))).toEqual(["Butler's pantry"]);
    expect(namesOf(apart("PRIMARY", "CLOSET", "15'-7\" x 17'-6\""))).toEqual(["Primary closet"]);
    expect(namesOf(apart("GREAT", "ROOM"))).toEqual(["Great room"]);
    // Two rooms that are one space.
    expect(namesOf(apart("KITCHEN", "LIVING ROOM"))).toEqual(["Kitchen", "Living room"]);
  });

  it("are two where two labels stand apart", () => {
    const [kitchen] = lines("KITCHEN");
    expect(namesOf([kitchen, { ...lines("LIVING", "ROOM")[0], at: [4, 0] }, { ...lines("LIVING", "ROOM")[1], at: [4, 0.3] }])).toEqual(["Kitchen", "Living room"]);
  });

  it("don't come from what is written about the attic", () => {
    const [hall] = lines("HALL");
    expect(namesOf([hall, ...lines("GAS FURNACE IN", "ATTIC").map((line): Word => ({ ...line, at: [0, line.at[1] + 2] }))])).toEqual(["Hall"]);
    expect(["ATTIC ACCESS", "PROVIDE 20 MIN. DOOR"].filter(isName)).toEqual([]);
  });

  it("are written in small letters, except for short forms", () => {
    expect(["PRIMARY BEDROOM", "AV RACK", "WIC", "W.I.C.", "Powder room"].map(sayName)).toEqual(["Primary bedroom", "AV rack", "WIC", "W.I.C.", "Powder room"]);
    expect(withoutSizes("DEN 10'-6\" x 9'")).toBe("DEN");
    expect(["1/8", "R-19", "UP", "12'-0\"", "SEE NOTE 4"].filter(isName)).toEqual([]);
  });
});

describe("layers", () => {
  it.each([
    ["A-WALL", "wall"], ["A-WALL-FULL", "wall"], ["WALLS", "wall"], ["Wände", "wall"], ["MUROS", "wall"], ["mur porteur", "wall"], ["Partitions", "wall"], ["2ND FLOOR WALLS", "wall"], ["A-WALL-DIMS", "other"], ["A-FLOR", "other"], ["A-DOOR", "door"], ["DOORS", "door"], ["Türen", "door"], ["A-GLAZ", "window"], ["WINDOWS", "window"], ["Fenster", "window"],
    ["A-FURN", "other"], ["A-ANNO-DIMS", "other"], ["DIMENSIONS", "other"], ["TEXT", "other"], ["S-GRID", "other"], ["A-CLNG", "other"], ["E-LITE", "other"], ["P-FIXT", "other"], ["A-WALL-PATT", "wall"],
    ["0", "unknown"], ["Layer1", "unknown"], ["", "unknown"], ["ARCH", "unknown"],
  ])("%s", (name, sort) => expect(layerSort(name)).toBe(sort));
});
