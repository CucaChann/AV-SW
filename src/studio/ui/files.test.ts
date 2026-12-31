import { describe, expect, it } from "vitest";
import { GENERIC_FAMILIES } from "../catalog/generic";
import { createCatalog } from "../catalog/types";
import { StudioFileError } from "../model/schema";
import { TEMPLATES } from "../model/templates";
import { readRoom, roomFile, slug } from "./files";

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
