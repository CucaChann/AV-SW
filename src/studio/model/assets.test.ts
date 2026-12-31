import { existsSync, readdirSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { GENERIC_FAMILIES } from "../catalog/generic";
import { createCatalog } from "../catalog/types";
import { TEXTURE_DATA } from "../scene/finishes";
import { TEMPLATES } from "./templates";

const root = resolve(__dirname, "../../../public/studio");
const catalog = createCatalog(GENERIC_FAMILIES);

describe("files the starter rooms need", () => {
  it.each(TEMPLATES.map((item) => [item.id, item] as const))("%s has all its furniture", (_, template) => {
    const wanted = template.build(catalog).elements.flatMap((item) => (item.modelId ? [item.modelId] : []));
    const missing = [...new Set(wanted)].filter((id) => !existsSync(`${root}/models/${id}.glb`));
    expect(missing).toEqual([]);
  });

  it("every texture a finish uses is there", () => {
    const folders = readdirSync(`${root}/textures`);
    const missing = Object.keys(TEXTURE_DATA).filter((id) => !folders.includes(id));
    expect(missing).toEqual([]);
  });
});
