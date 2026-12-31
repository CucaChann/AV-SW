/** What is on each zone, for the Controls panel. */
import { resolveProduct } from "../catalog/resolve";
import type { Catalog, LightFamily } from "../catalog/types";
import type { Fixture, LinearRun, Selection, StudioDocument } from "../model/types";
import { loadSummary } from "../report/loadSummary";
import type { SceneGeometry } from "../scene/types";

export type ZoneFacts = {
  lights: number;
  families: LightFamily[];
  /** Taken from the Loads report, so that a dimmer is sized by the same number in both places. */
  watts: number;
  /** Some of its lights have no watts listed, so the real load is higher. */
  incomplete: boolean;
  first: Selection;
};

export function zoneFacts(document: StudioDocument, scene: SceneGeometry, catalog: Catalog): Map<string, ZoneFacts> {
  const loads = new Map(loadSummary(document, scene, catalog).zones.map((load) => [load.zone?.id, load]));
  // Nothing is known about a product the catalog doesn't have, not even how it dims.
  const familyOf = ({ product }: Fixture | LinearRun) => (catalog.get(product.familyId) ? [resolveProduct(catalog, product, document.ies).family] : []);
  return new Map(
    document.zones.map(({ id }): [string, ZoneFacts] => {
      const lights = [...document.fixtures, ...document.runs].filter((item) => item.zoneId === id);
      const [first] = lights;
      const load = loads.get(id);
      return [
        id,
        {
          lights: lights.length,
          families: [...new Set(lights.flatMap(familyOf))],
          watts: load?.watts ?? 0,
          incomplete: (load?.unknown.length ?? 0) > 0,
          first: first ? { kind: "slotId" in first ? "run" : "fixture", id: first.id } : null,
        },
      ];
    }),
  );
}
