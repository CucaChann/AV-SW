/** Lines of light for tests: two that hang on cables, and one for millwork. */
import { inches } from "../../model/units";
import type { LightFamily, LightOption } from "../types";

const citation = { title: "Test sheet", url: "https://example.com/line.pdf", locator: "p.2" };

const line = (id: string, profile: LightFamily["profile"], option: Partial<LightOption>): LightFamily => ({
  id,
  brand: "Acme",
  manufacturer: "Acme",
  name: id,
  description: "",
  group: "Linear",
  colorMode: "static",
  cctOptions: [3000],
  controls: ["phase"],
  finishes: [],
  review: "proposed",
  profile,
  options: [{ id: "o", label: "Version", distribution: "linear-diffuse", form: "linear", lumensPerFt: 400, wattsPerFt: 5, ...option }],
});

const onCables = { hangsOn: "cable", longestDrop: { length: inches(60), text: "Up to 60 in", citation } } as const;

/** A profile with a lens on its underside. */
export const HANGING_BAR = line("hanging-bar", { width: 0.03, height: 0.05 }, onCables);
/** A tube that glows to all sides. */
export const HANGING_TUBE = line("hanging-tube", { width: 0.04, height: 0.04 }, { ...onCables, distribution: "omni" });
export const SHELF_LIGHT = line("shelf-light", { width: 0.016, height: 0.01 }, {});
