import { describe, expect, it } from "vitest";
import { studioCatalog } from "../catalog";
import type { LightOption } from "../catalog/types";
import { alsoChanged, versionParts, withPart } from "./versionParts";

const family = (labels: string[]) => ({
  options: labels.map((label, i): LightOption => ({ id: String(i), label, distribution: "spot", form: "downlight", lumens: (i + 1) * 100 })),
});
const each = (...lists: string[][]) => lists.reduce<string[]>((all, list) => (all.length ? all.flatMap((a) => list.map((b) => `${a}, ${b}`)) : list), []);
const shown = (labels: string[]) => versionParts(family(labels))?.map(({ name, values }) => [name, ...values]) ?? null;

describe("the parts of a version", () => {
  it("are its size, its power and its lens, smallest first and high efficiency last", () => {
    expect(shown(each(["36 in", "18 in"], ["Diffused tube", "Woven tube"], ["3.0HE W/ft", "5 W/ft", "1.5 W/ft"]))).toEqual([
      ["Size", "18 in", "36 in"],
      ["Power", "1.5 W/ft", "5 W/ft", "3.0HE W/ft"],
      ["Optic", "Diffused tube", "Woven tube"],
    ]);
  });

  it("are read from names where the output and the beam stand together", () => {
    const labels = ["750 lm Spot (25°)", "750 lm Flood (40°)", "1,000 lm Narrow Spot (15°)", "1,000 lm Spot (25°)", "1,000 lm Flood (40°)", "1,000 lm Flood (40°), adjustable", "1,250 lm Flood (40°), adjustable"];
    expect(shown(labels)).toEqual([
      ["Output", "750 lm", "1,000 lm", "1,250 lm"],
      ["Optic", "Narrow Spot (15°)", "Spot (25°)", "Flood (40°)"],
      ["Aiming", "Standard", "Adjustable"],
    ]);
  });

  it("keep words apart that one version has both of, wherever they stand", () => {
    const labels = [...each(["3 W", "6 W"], ["Polar", "Diffused"]), ...each(["3 W", "6 W"], ["Asymmetric optic"], ["Polar", "Diffused"])];
    expect(shown(labels)).toEqual([
      ["Power", "3 W", "6 W"],
      ["Optic", "Polar", "Diffused"],
      ["Type", "Standard", "Asymmetric optic"],
    ]);
    expect(shown(each(["15° beam", "25° beam"], ["low glare (fixed)", "low glare (fixed, square)"], ["9 W", "12 W"]))?.[2]).toEqual(["Type", "Low glare (fixed)", "Low glare (fixed, square)"]);
  });

  it("call only the words about the beam the optic, also when something else stands before them", () => {
    expect(shown(each(["1\" head", "2\" head"], ["20° beam", "30° beam", "40° beam", "Wall wash"]))).toEqual([
      ["Optic", "20° beam", "30° beam", "40° beam", "Wall wash"],
      ["Type", "1\" head", "2\" head"],
    ]);
    expect(shown(each(["High Output", "Low Output"], ["Gold inside", "Black inside"], ["2700K", "3000K"]))).toEqual([
      ["Output", "Low Output", "High Output"],
      ["Type", "Gold inside", "Black inside"],
      ["Color", "2700K", "3000K"],
    ]);
  });

  it("leave out what is the same everywhere, and what follows from the rest", () => {
    expect(shown(each(["10° beam", "20° beam", "40° beam", "60° beam"], ["6 W", "11 W"], ["90+ CRI"]))?.map(([name]) => name)).toEqual(["Power", "Optic"]);
    const labels = ["500 lm spot, 28° beam", "500 lm flood, 47° beam", "800 lm spot, 29° beam", "800 lm flood, 49° beam", "900 lm spot, 30° beam", "900 lm flood, 50° beam", "950 lm spot, 31° beam"];
    expect(shown(labels)).toEqual([["Output", "500 lm", "800 lm", "900 lm", "950 lm"], ["Optic", "Spot", "Flood"]]);
  });

  it("are not used for a short list, for names that say only one thing, or when two versions sound alike", () => {
    expect(shown(each(["6 W", "11 W"], ["20° beam", "40° beam", "60° beam"]))).toBeNull();
    expect(shown(["A", "B", "C", "D", "E", "F", "G", "H"])).toBeNull();
    expect(shown([...each(["6 W", "11 W"], ["20° beam", "40° beam", "60° beam"]), "6 W, 20° beam"])).toBeNull();
  });
});

describe("choosing a part", () => {
  it("keeps the rest, or as much of it as is made", () => {
    const light = family(each(["18 in", "36 in", "84 in"], ["Diffused tube", "Woven tube"], ["5 W/ft", "7 W/ft"]).filter((label) => !(label.startsWith("84") && label.endsWith("7 W/ft"))));
    const parts = versionParts(light)!;
    const [size, power] = parts;
    const from = light.options.find(({ label }) => label === "36 in, Woven tube, 7 W/ft")!;
    expect(withPart(light, parts, from, size, "18 in").label).toBe("18 in, Woven tube, 7 W/ft");
    const longest = withPart(light, parts, from, size, "84 in");
    expect(longest.label).toBe("84 in, Woven tube, 5 W/ft");
    expect(alsoChanged(parts, size, from, longest)).toEqual(["5 W/ft"]);
    expect(withPart(light, parts, longest, power, "7 W/ft").label).toBe("36 in, Woven tube, 7 W/ft");
  });
});

describe("the whole catalog", () => {
  const { families } = studioCatalog();
  const split = families.flatMap((light) => {
    const parts = versionParts(light);
    return parts ? [{ light, parts }] : [];
  });

  it("gets to every version by choosing its parts one after the other, from any other version", () => {
    for (const { light, parts } of split) {
      const [first] = light.options;
      for (const wanted of light.options) {
        // Twice around: a part that had to give way the first time is put right the second.
        let now = first;
        for (const part of [...parts, ...parts, ...parts]) now = withPart(light, parts, now, part, part.of.get(wanted.id)!);
        expect(now.id, light.id).toBe(wanted.id);
      }
    }
  });

  it("shows few choices at a time, and has hardly a long list left", () => {
    for (const { light, parts } of split) {
      expect(parts.length, light.id).toBeLessThanOrEqual(5);
      for (const { values } of parts) expect(new Set(values).size, light.id).toBe(values.length);
      expect(parts.reduce((sum, { values }) => sum + values.length, 0), light.id).toBeLessThan(light.options.length + 4);
    }
    const long = families.filter(({ options }) => options.length > 12);
    const left = long.filter((light) => !split.some((item) => item.light === light));
    expect(left.length / long.length, left.map(({ id }) => id).join()).toBeLessThan(0.05);
  });
});
