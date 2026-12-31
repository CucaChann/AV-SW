import { describe, expect, it } from "vitest";
import { buildScene } from "../scene/build";
import { createNamer, elementGroup, materialName, meshName, paneName, readable, soundJson } from "./names";
import { bareRoom, home } from "./testRoom";

describe("names", () => {
  it("calls surfaces what people call them", () => {
    const { room } = bareRoom();
    const surface = (id: string) => meshName({ id, owner: { kind: "surface", id: "ceiling" } }, undefined, room);
    expect(surface("room/north")).toBe("North wall");
    expect(surface("room/north-baseboard")).toBe("North baseboard");
    expect(surface("room/floor")).toBe("Floor");
    expect(surface("room/soffit")).toBe("Ceiling border");
    expect(surface("room/something-new")).toBe("Something new");
  });

  it("puts the room before its surfaces in a home", () => {
    const document = home();
    const names = buildScene(document).meshes.flatMap((mesh) => (mesh.owner.kind === "surface" ? [meshName(mesh, undefined, document.room)] : []));
    expect(names).toEqual(expect.arrayContaining(["Bedroom 1, floor", "Bedroom 1, north wall", "Bedroom 1, north wall, baseboard", "Bedroom 1, ceiling", "Living room, cove lip", "Living room, raised ceiling", "Living room, ceiling border", "Wall tops"]));
    // Two walls on one side of a room are counted, so no name comes twice.
    expect(new Set(names).size).toBe(names.length);
    expect(names.filter((name) => /\//.test(name))).toEqual([]);
  });

  it("puts the piece before its part", () => {
    const { room } = bareRoom();
    const part = (id: string, name?: string) => meshName({ id, owner: { kind: "element", id: "e3" } }, name === undefined ? undefined : { name }, room);
    expect(part("e3/shelves", "Bookcase, left")).toBe("Bookcase, left shelves");
    expect(part("e3/decor-book-cream", "Bookcase")).toBe("Bookcase book cream");
    expect(part("e3/mirror-frame", "Round mirror")).toBe("Round mirror frame");
    expect(part("e3/shelves")).toBe("Shelves");
    expect(part("e3/shelves", "  ")).toBe("Shelves");
  });

  it("doesn't say window twice", () => {
    expect(paneName({ kind: "window" }, { name: "Window" })).toBe("Window glass");
    expect(paneName({ kind: "window" }, { name: "Garden view" })).toBe("Garden view window glass");
    expect(paneName({ kind: "mirror" }, { name: "Mirror" })).toBe("Mirror");
  });

  it("sorts pieces into folders", () => {
    expect(elementGroup({ kind: "window" })).toBe("Room");
    expect(elementGroup({ kind: "keypad" })).toBe("Room");
    expect(elementGroup({ kind: "bookcase" })).toBe("Millwork");
    expect(elementGroup({ kind: "art" })).toBe("Furniture");
    expect(elementGroup({ kind: "from-a-newer-version" })).toBe("Furniture");
  });

  it("numbers repeats, also when only the capitals differ", () => {
    const unique = createNamer();
    expect([unique("Chair"), unique("Chair"), unique("chair"), unique("Chair 2"), unique("  ")]).toEqual([
      "Chair",
      "Chair 2",
      "chair 3",
      "Chair 2 2",
      "Object",
    ]);
  });

  it("replaces half an emoji in JSON, and nothing else", () => {
    const [half, other] = ["Den \ud83d", "\ude00 den"];
    const whole = { name: "Den \ud83d\ude00 \u591c", path: "C:\\new\\ud83d", quote: '"\\"', control: "\u0000\n" };
    const text = JSON.stringify({ half, other, whole, [half]: 1 });
    const repaired = soundJson(text);
    expect(JSON.parse(repaired)).toEqual({ half: "Den \ufffd", other: "\ufffd den", whole, "Den \ufffd": 1 });
    expect(new TextEncoder().encode(repaired)).toHaveLength(new TextEncoder().encode(text).length);
  });

  it("names materials by their label in the app", () => {
    expect(materialName("oak-wide-plank")).toBe("Natural oak, wide plank");
    expect(readable("boucle_ivory-soft")).toBe("Boucle ivory soft");
  });
});
