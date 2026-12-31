import { describe, expect, it } from "vitest";
import { studioCatalog } from "../catalog";
import { sourcesOf } from "./ProductFields";

describe("the sources of a version", () => {
  const options = studioCatalog().families.flatMap((family) => family.options);

  it("names each of its documents once, also when one place gives the output and the beam", () => {
    const shared = options.filter(({ citation, measuredCitation }) => citation && measuredCitation && citation.url === measuredCitation.url && citation.locator === measuredCitation.locator);
    expect(shared.length).toBeGreaterThan(0);
    for (const option of shared) expect(sourcesOf(option)).toEqual([option.citation]);
  });

  it("leaves none out", () => {
    for (const option of options) {
      const urls = sourcesOf(option).map(({ url }) => url);
      for (const citation of [option.citation, option.measuredCitation]) if (citation) expect(urls).toContain(citation.url);
    }
  });
});
