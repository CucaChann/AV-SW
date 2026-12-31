import { describe, expect, it } from "vitest";
import { savedMessage } from "./ExportDialog";

describe("message after saving an export", () => {
  it("names the furniture that isn't in the file", () => {
    expect(savedMessage({ name: "den.glb", missing: [] })).toBe("den.glb saved");
    expect(savedMessage({ name: "den.glb", missing: ["Side table", "Bowl"] })).toBe("den.glb saved without Side table and Bowl. The furniture files couldn't be loaded.");
    expect(savedMessage({ name: "den.glb", missing: ["A", "B", "C", "D"] })).toContain("without 4 pieces of furniture.");
  });
});
