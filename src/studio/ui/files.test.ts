import { afterEach, describe, expect, it, vi } from "vitest";
import { GENERIC_FAMILIES } from "../catalog/generic";
import { createCatalog } from "../catalog/types";
import { StudioFileError } from "../model/schema";
import { TEMPLATES } from "../model/templates";
import { forgetRoom, iesProblem, keepPicture, keepRoom, keptRoom, keptRooms, readRoom, roomFile, slug, watchRooms } from "./files";

describe("room files", () => {
  const room = TEMPLATES[0].build(createCatalog(GENERIC_FAMILIES));

  it("opens what it saved", async () => {
    const file = roomFile({ ...room, name: "Señor's Den, 2nd floor" });
    expect(file.name).toBe("senor-s-den-2nd-floor.studio.json");
    expect(readRoom(await file.data.text())).toEqual({ ...room, name: "Señor's Den, 2nd floor" });
  });

  it("leaves out loaded IES files that no light uses", async () => {
    const file = roomFile({ ...room, ies: [{ id: "ies-1", name: "spare.ies", text: "IESNA:LM-63-2002" }] });
    expect(readRoom(await file.data.text()).ies).toEqual([]);
  });

  it("explains files that aren't rooms", () => {
    expect(() => readRoom("not json")).toThrow(StudioFileError);
    expect(() => readRoom("{}")).toThrow(StudioFileError);
  });

  it("explains IES files that can't be used", () => {
    expect(iesProblem({ name: "notes.ies", text: "hello" })).toMatch(/^notes\.ies: ./);
    expect(iesProblem({ name: "spot.ies", text: `IESNA:LM-63-2002\nTILT=NONE\n1 1000 1 3 1 1 2 0 0 0\n1 1 10\n0 45 90\n0\n500 100 0\n` })).toBe("");
  });

  it("opens again with every IES file it takes in", async () => {
    // The same light, measured at more and more angles across the beam.
    const fine = (planes: number) => {
      const angles = Array.from({ length: 721 }, (_, i) => i / 4).join(" ");
      const turns = Array.from({ length: planes }, (_, i) => (i * 360) / (planes - 1)).map((turn) => turn.toFixed(2)).join(" ");
      return `IESNA:LM-63-2002\nTILT=NONE\n1 1000 1 721 ${planes} 1 2 0 0 0\n1 1 10\n${angles}\n${turns}\n${`${"512.25 ".repeat(721)}\n`.repeat(planes)}`;
    };
    const [taken, refused] = [{ name: "fine.ies", text: fine(361) }, { name: "finer.ies", text: fine(451) }];
    expect(iesProblem(taken)).toBe("");
    expect(iesProblem(refused)).toBe("finer.ies is too large. IES files can be up to 2 MB.");
    const [first, ...fixtures] = room.fixtures;
    const lit = { ...room, fixtures: [{ ...first, product: { ...first.product, iesId: "ies-1" } }, ...fixtures], ies: [{ id: "ies-1", ...taken }] };
    expect(readRoom(await roomFile(lit).data.text()).ies).toEqual(lit.ies);
  });

  it("always has a usable file name", () => {
    expect(slug("***")).toBe("room");
    expect(slug("a".repeat(200)).length).toBe(60);
  });
});

describe("rooms kept in the browser", () => {
  const build = (name: string) => ({ ...TEMPLATES[0].build(createCatalog(GENERIC_FAMILIES)), name });
  const storage = (limit = Infinity) => {
    const items = new Map<string, string>();
    vi.stubGlobal("localStorage", {
      getItem: (key: string) => items.get(key) ?? null,
      removeItem: (key: string) => void items.delete(key),
      setItem: (key: string, value: string) => {
        if (value.length > limit) throw new DOMException("full", "QuotaExceededError");
        items.set(key, value);
      },
    });
    return items;
  };
  afterEach(() => vi.unstubAllGlobals());

  it("lists the latest first and opens each one", () => {
    storage();
    const [a, b] = [{ ...build("Den"), id: "a" }, { ...build("Library"), id: "b" }];
    vi.spyOn(Date, "now").mockReturnValueOnce(1000).mockReturnValueOnce(2000).mockReturnValueOnce(3000);
    keepRoom(a);
    keepPicture("a", "data:picture");
    keepRoom(b);
    expect(keptRooms().map((room) => room.name)).toEqual(["Library", "Den"]);
    keepRoom({ ...a, name: "Study" });
    expect(keptRooms()[0]).toEqual({ id: "a", name: "Study", savedAt: 3000, picture: "data:picture" });
    expect(keptRoom("a")?.name).toBe("Study");
    forgetRoom("a");
    expect(keptRooms().map((room) => room.id)).toEqual(["b"]);
    expect(keptRoom("a")).toBeNull();
    vi.restoreAllMocks();
  });

  it("never drops a room on its own", () => {
    storage();
    const room = build("Room");
    for (let i = 0; i < 40; i += 1) keepRoom({ ...room, id: `room-${i}` });
    expect(keptRooms()).toHaveLength(40);
    expect(keptRoom("room-0")?.id).toBe("room-0");
  });

  it("adds a picture later without changing the order, and tells whoever is listening", () => {
    storage();
    const heard = vi.fn();
    const stop = watchRooms(heard);
    vi.spyOn(Date, "now").mockReturnValueOnce(1000).mockReturnValueOnce(2000);
    keepRoom({ ...build("Den"), id: "a" });
    keepRoom({ ...build("Library"), id: "b" });
    keepPicture("a", "data:picture");
    keepPicture("unknown", "data:picture");
    expect(keptRooms().map(({ id, picture }) => [id, picture])).toEqual([["b", undefined], ["a", "data:picture"]]);
    expect(heard).toHaveBeenCalledTimes(4);
    stop();
    forgetRoom("a");
    expect(heard).toHaveBeenCalledTimes(4);
    vi.restoreAllMocks();
  });

  it("hears about rooms kept in another tab", () => {
    storage();
    vi.stubGlobal("window", new EventTarget());
    const heard = vi.fn();
    const stop = watchRooms(heard);
    const elsewhere = (key: string | null) => window.dispatchEvent(Object.assign(new Event("storage"), { key }));
    elsewhere("avsw-studio-rooms");
    elsewhere("avsw-studio-quality");
    elsewhere(null);
    expect(heard).toHaveBeenCalledTimes(2);
    stop();
    elsewhere("avsw-studio-rooms");
    expect(heard).toHaveBeenCalledTimes(2);
  });

  it("leaves nothing behind when only the room fits and not its place in the list", () => {
    const items = storage();
    const setItem = (key: string, value: string) => {
      if (key === "avsw-studio-rooms") throw new DOMException("full", "QuotaExceededError");
      items.set(key, value);
    };
    vi.stubGlobal("localStorage", { ...localStorage, setItem });
    expect(keepRoom(build("Den"))).toBe(false);
    expect(items.size).toBe(0);
  });

  it("says when it couldn't keep a room, and survives damaged data", () => {
    storage(10);
    expect(keepRoom(build("Den"))).toBe(false);
    const items = storage();
    items.set("avsw-studio-rooms", "{]");
    expect(keptRooms()).toEqual([]);
    vi.stubGlobal("localStorage", undefined);
    expect(keptRooms()).toEqual([]);
    expect(keepRoom(build("Den"))).toBe(false);
    expect(() => forgetRoom("x")).not.toThrow();
  });
});
