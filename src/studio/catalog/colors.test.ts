import { describe, expect, it } from "vitest";
import { TEMPLATES } from "../model/templates";
import type { ProductChoice } from "../model/types";
import { inColor, inVersion, namedColor } from "./colors";
import { studioCatalog } from "./index";
import type { LightFamily } from "./types";

const family = {
  id: "bar",
  colorMode: "static",
  cctOptions: [2700, 3000, 4000],
  options: [
    { id: "narrow-27", label: "24° beam, 10 W, 2700K" },
    { id: "narrow-30", label: "24° beam, 10 W, 3000K" },
    { id: "wide-30", label: "40° beam, 10 W, 3000K" },
    { id: "any", label: "60° beam" },
  ],
} as LightFamily;
const choice: ProductChoice = { familyId: "bar", optionId: "narrow-27", cctK: 2700, finish: "White" };

describe("colors in version names", () => {
  it("switches to the version that goes with the color", () => {
    expect(inColor(family, choice, 3000)).toMatchObject({ optionId: "narrow-30", cctK: 3000, finish: "White" });
  });

  it("keeps the version when the maker lists no twin, or when it comes in every color", () => {
    expect(inColor(family, choice, 4000)).toMatchObject({ optionId: "narrow-27", cctK: 4000 });
    expect(inColor(family, { ...choice, optionId: "any" }, 3000)).toMatchObject({ optionId: "any", cctK: 3000 });
  });

  it("takes the color from the version picked", () => {
    expect(inVersion(family, choice, "wide-30")).toMatchObject({ optionId: "wide-30", cctK: 3000 });
    expect(inVersion(family, choice, "any")).toMatchObject({ optionId: "any", cctK: 2700 });
  });

  it("leaves ranges in the names of warm-dim versions alone", () => {
    const warm = { ...family, colorMode: "warm-dim", options: [{ id: "w", label: "Warm dim 3000-1800K" }] } as LightFamily;
    expect(namedColor(warm, warm.options[0])).toBeNull();
  });

  it("matches every light in the starter rooms", () => {
    const catalog = studioCatalog();
    for (const template of TEMPLATES) {
      const { fixtures, runs } = template.build(catalog);
      for (const { tag, product } of [...fixtures, ...runs]) {
        const line = catalog.get(product.familyId)!;
        const named = namedColor(line, line.options.find((option) => option.id === product.optionId) ?? line.options[0]);
        if (named) expect(product.cctK, `${template.id} ${tag}`).toBe(named);
      }
    }
  });
});
