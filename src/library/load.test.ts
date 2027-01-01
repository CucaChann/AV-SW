import { expect, it } from "vitest";
import { bundledLibrary, loadLibrary } from "./load";
import { trustedLibrary, validateLibrary } from "./validate";

it("bundles a library that passes every check, and reads it as the schema does", () => {
  const { library, issues } = loadLibrary();
  expect(issues).toEqual([]);
  const bundled = bundledLibrary();
  for (const key of Object.keys(library) as Array<keyof typeof library>) expect(bundled[key], key).toEqual(library[key]);
});

it("fills in what records leave out", () => {
  const review = { status: "proposed", proposedBy: "claude", proposedOn: "2027-01-01" };
  const source = { sourceId: "sheet" };
  const file = {
    path: "data/library/made-up.json",
    data: {
      schemaVersion: 1,
      manufacturers: [{ id: "maker", name: "Maker" }],
      sources: [{ id: "sheet", kind: "spec-sheet", title: "Sheet", publisher: "maker", url: "https://example.com/sheet.pdf" }],
      families: [{ id: "family", manufacturerId: "maker", name: "Family", category: "lighting.fixture", source, review }],
      products: [{ id: "product", manufacturerId: "maker", familyId: "family", model: "P1", name: "Product", category: "lighting.fixture", source, review }],
      requirements: [{ id: "needs", subject: { familyId: "family" }, kind: "power", description: "Needs power", source, review }],
      compatibility: [{ id: "goes", a: { familyId: "family" }, b: { productId: "product" }, relation: "compatible", source, review }],
      alternatives: [{ id: "instead", original: { familyId: "family" }, alternative: { productId: "product" }, kind: "upgrade", source, review }],
    },
  };
  const { library, issues } = validateLibrary([file]);
  expect(issues).toEqual([]);
  expect(library.products[0].lifecycle).toBe("unknown");
  expect(trustedLibrary([file])).toEqual(library);
});
