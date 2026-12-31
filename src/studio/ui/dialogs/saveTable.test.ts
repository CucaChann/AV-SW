import { afterEach, describe, expect, it } from "vitest";
import { findingsTable, toCsv } from "../../report";
import type { SaveFile } from "../files";
import { saveTable } from "./ReportsDialog";

const host = globalThis as { studioSaveFile?: SaveFile };
const table = findingsTable([]);

afterEach(() => {
  delete host.studioSaveFile;
});

describe("saving a schedule", () => {
  it("names the file after the room and the table", async () => {
    const saved: Array<{ name: string; text: string }> = [];
    host.studioSaveFile = async (name, data) => {
      saved.push({ name, text: await data.text() });
      return true;
    };
    expect(await saveTable("Great room", table)).toEqual({ done: "Checks saved" });
    expect(saved.map(({ name }) => name)).toEqual(["great-room-checks.csv"]);
    expect(toCsv(table)).toContain(saved[0].text);
  });

  it("says nothing when the person stops", async () => {
    host.studioSaveFile = async () => false;
    expect(await saveTable("Great room", table)).toEqual({});
  });

  it("says so when the file can't be written, like one that is still open in Excel", async () => {
    host.studioSaveFile = async () => {
      throw new Error("The process cannot access the file because it is being used by another process. (os error 32)");
    };
    expect(await saveTable("Great room", table)).toEqual({
      problem: "The table couldn't be saved there. Close it in other programs or pick another name.",
    });
  });
});
