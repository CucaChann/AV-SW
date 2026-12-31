/**
 * Lamps that screw into lights of other makers. A design can say "this lamp, in
 * a table lamp" long before the table lamp is chosen: the lamp gives the light,
 * the color and what to order, a generic light gives the shape around it.
 */
import type { ProductChoice } from "../model/types";
import { GENERIC_FAMILIES } from "./generic";
import type { Catalog, LightFamily, LightOption } from "./types";

/** Lights that people buy for their looks: the shade makes the shape of the light. */
const SHADED = ["generic-table-lamp", "generic-floor-lamp", "generic-sconce", "generic-pendant-globe", "generic-pendant-cone"];
/** Plain housings around a lamp that has a beam of its own. */
const HOUSINGS = ["generic-downlight", "generic-adjustable", "generic-surface", "generic-track", "generic-pendant-cylinder", "generic-wall-cylinder"];

/** What each stand-in is called in a sentence. */
const CALLED: Record<string, string> = {
  "generic-table-lamp": "table lamp",
  "generic-floor-lamp": "floor lamp",
  "generic-sconce": "sconce",
  "generic-pendant-globe": "globe pendant",
  "generic-pendant-cone": "pendant with a metal shade",
  "generic-downlight": "recessed can",
  "generic-adjustable": "adjustable recessed can",
  "generic-surface": "surface cylinder",
  "generic-track": "track head",
  "generic-pendant-cylinder": "pendant cylinder",
  "generic-wall-cylinder": "wall cylinder",
};

/** Whether the lamp keeps its own beam, whatever it is in. */
const hasBeam = ({ beamDeg, measured, shapeOf }: LightOption) => shapeOf === undefined && (beamDeg !== undefined || measured !== undefined);

export const withArticle = (name: string) => `${/^[aeiou]/.test(name) ? "an" : "a"} ${name}`;

/** The lights a lamp can go into; the first one until someone chooses. */
export const holdersFor = (option: LightOption): readonly string[] => (hasBeam(option) ? HOUSINGS : SHADED);

/** Whether a generic light can carry a real lamp. */
export const takesLamps = (family: Pick<LightFamily, "id">) => family.id in CALLED;

export const holderName = (familyId: string) => CALLED[familyId] ?? "light";

const firstFinish = (familyId: string) => GENERIC_FAMILIES.find(({ id }) => id === familyId)?.finishes[0] ?? "";

/** The light around a lamp until someone chooses another; nothing for what isn't a lamp. */
export function firstHolder({ lamp }: Pick<LightFamily, "lamp">, option: LightOption): Pick<ProductChoice, "holder"> {
  const [familyId] = holdersFor(option);
  return lamp ? { holder: { familyId, finish: firstFinish(familyId) } } : {};
}

/** What nobody should miss about a lamp in a light that isn't chosen yet. */
export const aboutHolder = (option: LightOption, familyId: string) =>
  hasBeam(option)
    ? `Shown in ${withArticle(holderName(familyId))} that isn't chosen yet; one that covers part of the lamp takes some of the light`
    : `Lumens are those of the bare lamp; the ${holderName(familyId)} around it isn't chosen yet and takes some of them away`;

/** Every lamp that can go into a generic light. */
export const lampsFor = (catalog: Catalog, holderId: string): Version[] =>
  catalog.families.flatMap((family) => (family.lamp ? family.options.filter((option) => holdersFor(option).includes(holderId)).map((option) => ({ family, option })) : []));

type Version = { family: LightFamily; option: LightOption };

const made = new WeakMap<LightOption, Map<string, Version>>();

/** A lamp in what it is screwed into. Always the same objects for the same pair, because lists of products compare them. */
function inHolder(lamp: Version, holder: LightFamily): Version {
  const known = made.get(lamp.option) ?? new Map<string, Version>();
  made.set(lamp.option, known);
  let version = known.get(holder.id);
  if (!version) {
    const [around] = holder.options;
    const beam = hasBeam(lamp.option);
    const { width = 0 } = lamp.family.size ?? {};
    // A lamp as wide as a hand needs a can or a cylinder around it that is wider.
    const aperture = beam ? Math.max(holder.aperture ?? 0, width) : holder.aperture;
    version = {
      family: { ...lamp.family, aperture, maxTilt: holder.maxTilt, size: beam ? undefined : holder.size },
      option: {
        ...lamp.option,
        form: around.form,
        ...(beam ? {} : { distribution: around.distribution, beamDeg: around.beamDeg, shapeOf: holderName(holder.id) }),
        hangsOn: around.hangsOn,
        assumptions: [
          ...(lamp.option.assumptions ?? []),
          aboutHolder(lamp.option, holder.id),
        ],
      },
    };
    known.set(holder.id, version);
  }
  return version;
}

/** The light a lamp is in, by what was chosen; null for everything that isn't a lamp. */
export function holderOf(catalog: Catalog, { family, option }: Version, { holder }: Pick<ProductChoice, "holder">): LightFamily | null {
  if (!family.lamp) return null;
  const fits = holdersFor(option);
  const id = holder && fits.includes(holder.familyId) ? holder.familyId : fits[0];
  return catalog.get(id) ?? null;
}

/** A version as it is placed: lamps in the light around them, everything else as it is. */
export function asPlaced(catalog: Catalog, version: Version, choice: Pick<ProductChoice, "holder">): Version {
  const holder = holderOf(catalog, version, choice);
  return holder ? inHolder(version, holder) : version;
}

/** Finish of what one sees: a lamp has one of its own inside a brass sconce. */
export const shownFinish = ({ holder, finish }: ProductChoice) => holder?.finish ?? finish;
