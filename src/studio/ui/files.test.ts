import { afterEach, describe, expect, it, vi } from "vitest";
import { GENERIC_FAMILIES } from "../catalog/generic";
import { createCatalog } from "../catalog/types";
import { StudioFileError } from "../model/schema";
import { TEMPLATES } from "../model/templates";
import { forgetRoom, keepPicture, keepRoom, keptRoom, keptRooms, readRoom, roomFile, slug, watchRooms } from "./files";

describe("room files", () => {
  const room = TEMPLATES[0].build(createCatalog(GENERIC_FAMILIES));

  it("opens what it saved", async () => {
    const file = roomFile({ ...room, name: "Señor's Den, 2nd floor" });
    expect(file.name).toBe("senor-s-den-2nd-floor.studio.json");
    expect(readRoom(await file.data.text())).toEqual({ ...room, name: "Señor's Den, 2nd floor" });
  });

  it("explains files that aren't rooms", () => {
    expect(() => readRoom("not json")).toThrow(StudioFileError);
    expect(() => readRoom("{}")).toThrow(StudioFileError);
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
