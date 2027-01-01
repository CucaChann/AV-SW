/** Picks a product for a job: the light a layout asks for, by what it has to do. */
import type { ControlType, ProductChoice } from "../model/types";
import { defaultChoice } from "../model/operations";
import type { MeasuredBeam } from "../photometry/distribution";
import { groupBy, unique, wordList } from "../report/format";
import { isHangingLine } from "./forms";
import { chosenVersion } from "./resolve";
import { isSquare, openingOf, tiltLimit, type Catalog, type ColorMode, type FixtureForm, type LightFamily, type LightOption } from "./types";

export type LayoutRole = "general" | "accent" | "wash" | "track" | "cove" | "shelf" | "counter" | "path" | "grazer";

/** Brands to prefer by kind of light; missing or "" for no preference. */
export type BrandChoice = {
  recessed?: string;
  track?: string;
  linear?: string;
  /** Linear lenses that graze, when the linear brand makes none. */
  grazer?: string;
  /** Light source to use wherever the brand makes it. */
  color?: ColorMode;
};

type RoleSpec = {
  brand: (brands: BrandChoice) => string | undefined;
  forms: FixtureForm[];
  distributions: LightOption["distribution"][];
  beamDeg?: number;
  /** Lumens, or lumens per foot for linear. */
  output: number;
  /** The fixture has to aim, at least this many degrees off straight down. */
  aims?: number;
  /** Sits under a shelf, tread or cabinet, where a wide profile shows. */
  slim?: boolean;
  /** Sits on cabinets or a bookcase. */
  onMillwork?: boolean;
  /** What a light made for this job says of itself, and one made for the opposite. */
  made?: RegExp;
  not?: RegExp;
  fallback: { familyId: string; beamDeg?: number; output: number; watts: number };
};

/** What a layout knows about the light it wants; `tilt` is how far it has to lean, degrees, and `used` holds the products already in the room. */
export type LightTarget = { beamDeg?: number; output?: number; tilt?: number; onMillwork?: boolean; used?: readonly ProductChoice[] };

const recessed = (brands: BrandChoice) => brands.recessed;
const linear = (brands: BrandChoice) => brands.linear;

/** A light that leans less than this hardly reaches a wall, degrees. */
const AIMS = 20;

const ROLES: Record<LayoutRole, RoleSpec> = {
  general: { brand: recessed, forms: ["downlight", "adjustable"], distributions: ["spot"], beamDeg: 40, output: 800, fallback: { familyId: "generic-downlight", beamDeg: 40, output: 800, watts: 10 } },
  accent: { brand: recessed, forms: ["adjustable"], distributions: ["spot"], beamDeg: 25, output: 750, aims: AIMS, fallback: { familyId: "generic-adjustable", beamDeg: 24, output: 750, watts: 10 } },
  wash: { brand: recessed, forms: ["wall-washer"], distributions: ["wall-wash"], output: 750, not: /\bgraz/i, fallback: { familyId: "generic-wall-washer", output: 750, watts: 10 } },
  track: { brand: (brands) => brands.track, forms: ["track"], distributions: ["spot"], beamDeg: 25, output: 750, aims: AIMS, fallback: { familyId: "generic-track", beamDeg: 24, output: 700, watts: 9 } },
  cove: { brand: linear, forms: ["linear"], distributions: ["linear-diffuse"], output: 230, fallback: { familyId: "generic-linear", output: 230, watts: 2.9 } },
  shelf: { brand: linear, forms: ["linear"], distributions: ["linear-diffuse"], output: 130, slim: true, fallback: { familyId: "generic-linear", output: 130, watts: 1.6 } },
  counter: { brand: linear, forms: ["linear"], distributions: ["linear-diffuse"], output: 260, slim: true, fallback: { familyId: "generic-linear", output: 260, watts: 3.2 } },
  path: { brand: linear, forms: ["linear"], distributions: ["linear-diffuse"], output: 80, slim: true, fallback: { familyId: "generic-linear", output: 70, watts: 1 } },
  grazer: { brand: (brands) => brands.grazer || brands.linear, forms: ["linear"], distributions: ["linear-optic"], beamDeg: 30, output: 350, made: /\bgraz/i, fallback: { familyId: "generic-grazer", beamDeg: 30, output: 350, watts: 5 } },
};

/**
 * What a first layout doesn't start from while there is something plainer, by
 * the words the library describes it with. All of it is still there to choose.
 */
const SPECIAL: ReadonlyArray<{ words: RegExp; cost: number }> = [
  // Rooms here start from an open ceiling; versions for a finished one trade output for that.
  { words: /\b(remodel|remodeler|retrofit|existing ceilings?)\b/i, cost: 0.2 },
  // A brand may have nothing else that is close in beam and output, and every room here starts flat.
  { words: /\bdownlight for sloped ceilings\b/i, cost: 1.5 },
  // Housings that have to stay clear of insulation, trims with a look of their own, several heads in one frame.
  { words: /\bnon-ic\b/i, cost: 0.3 },
  { words: /\b(pinhole|hyperbolic|decorative)\b/i, cost: 0.3 },
  { words: /\b(each head|each LED module|two adjustable)\b/i, cost: 0.8 },
  // Lights that hang out of their hole, and several small ones in a row.
  { words: /\b(half-recessed|semi-recessed|hangs out of|swings out)\b/i, cost: 0.4 },
  { words: /\b(cells|lights) in a row\b/i, cost: 0.4 },
  // On a straight edge that people look at: a rigid profile with one flat lens, not a bending line, bare tape, or light to several sides.
  { words: /\bflexible\b/i, cost: 0.4 },
  { words: /\b(bare LED strip|bare strip|closet rod|handrail)\b/i, cost: 0.4 },
  { words: /\b(three sides|two-sided|corner profile|corner channel|to one side)\b/i, cost: 0.4 },
  { words: /\b(groove|mud-in)\b/i, cost: 0.2 },
  // Lines of light that are built into drywall, where a cove, a shelf or a tread is already there.
  { words: /\bplaster-in (ceiling )?(channels?|ring|slot)\b|\bperimeter slot\b/i, cost: 0.8 },
  // Lenses and louvers against glare, and profiles cast solid for wet places.
  { words: /\b(batwing|prismatic|(white|black|crosswise|lengthwise) louver)\b/i, cost: 0.2 },
  { words: /\b(encapsulated|filled with polyurethane)\b/i, cost: 0.3 },
];

/** Widest profile that still disappears under a shelf edge, metres. */
const SLIM = 0.026;

/** The white every layer of a first layout starts from, kelvin. */
const START_CCT = 3000;

/** A channel that is set into drywall and covered with compound, which wood and stone don't take. By the words of the library again. */
export const isPlasteredIn = ({ group, description }: Pick<LightFamily, "group" | "description">) => group === "Linear" && /\b(plaster-in|mud-in)\b/i.test(description);

/** Distance between two quantities on a scale where doubling always counts the same. */
const steps = (a: number, b: number) => Math.abs(Math.log2(a / b));

const across = ({ half }: MeasuredBeam) => half[0] + half[1];

/** How far an option is from the job; null when it can't do it at all. Lower is better. */
function misfit(role: RoleSpec, family: LightFamily, option: LightOption): number | null {
  if (!role.forms.includes(option.form) || !role.distributions.includes(option.distribution)) return null;
  // A lamp needs someone else's light around it, and that is for a person to choose.
  if (family.lamp) return null;
  // Track bars come in one length; built-in light has to follow the millwork, and doesn't hang in the open.
  if (option.pieceLength || isHangingLine(option)) return null;
  if (role.aims && tiltLimit({ family, option }).degrees < role.aims) return null;
  if ((role.slim || role.onMillwork) && isPlasteredIn(family)) return null;
  const output = option.form === "linear" ? option.lumensPerFt : option.lumens;
  if (!output) return null;
  let value = steps(output, role.output);
  if (role.beamDeg) {
    if (!option.beamDeg) return null;
    value += steps(option.beamDeg, role.beamDeg) * 2;
  }
  // Aimable fixtures cost more; keep them for the jobs that need to aim.
  if (!role.aims && option.form === "adjustable") value += 0.15;
  if (role.slim && (family.profile?.width ?? 0) > SLIM) value += 0.5;
  const said = `${family.name}\n${family.description}\n${option.label}`;
  for (const { words, cost } of SPECIAL) if (words.test(said)) value += cost;
  if (role.not?.test(said)) value += 0.4;
  if (role.made && !role.made.test(said)) value += 0.4;
  if (option.square) value += 0.4;
  // A picture can only be as good as what is known of the beam.
  if (option.form === "linear" && !option.beamDeg && !option.measured) value += 0.1;
  // An oval beam is for one direction, a grid of lights needs the same in both.
  if (option.distribution === "spot" && option.measured) value += Math.max(0, steps(across(option.measured), 2 * option.measured.sideHalf) - 0.2);
  // Static white unless asked otherwise.
  if (family.colorMode !== "static") value += 0.35;
  // Side by side, two whites show, and so does poor color on art and skin.
  if (family.cctOptions.length > 0 && !family.cctOptions.includes(START_CCT)) value += 0.5;
  if (option.cri !== undefined && option.cri < 90) value += 0.5;
  return value;
}

export function brandsFor(catalog: Catalog, kind: "recessed" | "track" | "linear" | "grazer") {
  const roles: LayoutRole[] = kind === "linear" ? ["cove", "shelf"] : kind === "recessed" ? ["general", "accent"] : [kind];
  const brands = catalog.families
    .filter(
      (family) =>
        family.review !== "generic" && family.options.some((option) => roles.some((role) => misfit(ROLES[role], family, option) !== null)),
    )
    .map((family) => family.brand);
  return [...new Set(brands)].sort();
}

/** What stands in for a light source a brand doesn't make. The same order for every job, so a room gets one stand-in and not a mix. */
const STAND_INS: ColorMode[] = ["static", "warm-dim", "tunable", "full-color"];

/** Closest product in the preferred brand, or null when it makes none for the job. */
export function brandProduct(role: LayoutRole, catalog: Catalog, brands: BrandChoice, target: LightTarget = {}): ProductChoice | null {
  const own = ROLES[role];
  const spec = {
    ...own,
    onMillwork: target.onMillwork,
    beamDeg: target.beamDeg ?? own.beamDeg,
    output: target.output ?? own.output,
    aims: own.aims && Math.max(own.aims, target.tilt ?? 0),
  };
  const brand = spec.brand(brands);
  if (!brand) return null;
  const lines = catalog.families.filter((family) => family.brand === brand && family.review !== "generic");
  const used = (target.used ?? []).flatMap((choice) => chosenVersion(catalog, choice) ?? []);
  if (!brands.color) return closest(spec, lines, used);
  for (const color of [brands.color, ...STAND_INS]) {
    const choice = closest(spec, lines.filter((family) => family.colorMode === color), used);
    if (choice) return choice;
  }
  return null;
}

type Version = { family: LightFamily; option: LightOption };

/** Of one line, or from one maker with the same opening in the ceiling. */
const match = (a: Version, b: Version) =>
  (a.family.libraryId ?? a.family.id) === (b.family.libraryId ?? b.family.id) ||
  ([a, b].every(({ family }) => family.group === "Recessed") && a.family.brand === b.family.brand && openingOf(a) === openingOf(b) && isSquare(a) === isSquare(b));

function closest(spec: RoleSpec, lines: LightFamily[], used: readonly Version[]): ProductChoice | null {
  let best: { family: LightFamily; option: LightOption; value: number } | null = null;
  for (const family of lines) {
    for (const option of family.options) {
      const fit = misfit(spec, family, option);
      if (fit === null) continue;
      // Matching trims and spares: stay with what the room already has unless another is clearly closer. In a ceiling it shows more than under a shelf.
      const other = used.length > 0 && !used.some((version) => match(version, { family, option }));
      const value = fit + (other ? (option.form === "linear" ? 0.3 : 0.6) : 0);
      if (!best || value < best.value) best = { family, option, value };
    }
  }
  return best && defaultChoice(best.family, best.option);
}

/** Best match in the preferred brand, or a generic light with the numbers the job needs. */
export function productFor(role: LayoutRole, catalog: Catalog, brands: BrandChoice = {}, target: LightTarget = {}): ProductChoice {
  const product = brandProduct(role, catalog, brands, target);
  if (product) return product;
  const { familyId, beamDeg, output, watts } = ROLES[role].fallback;
  const family = catalog.get(familyId);
  if (!family) throw new Error(`The catalog has no ${familyId}`);
  const choice = defaultChoice(family);
  return { ...choice, generic: { beamDeg: target.beamDeg ?? beamDeg ?? choice.generic?.beamDeg ?? 120, lumens: output, watts } };
}

const LIGHT_SOURCES: Record<ColorMode, string> = { static: "static white", "warm-dim": "warm dim", tunable: "tunable white", "full-color": "full color" };

/** A layer of light in the room, and what was picked for it. */
export type PickedLayer = { layer: string; role: LayoutRole; family: LightFamily };

/** What to tell someone whose brands don't make what they asked for: which layers of light got a placeholder, or another light source. */
export function standInNotes(layers: readonly PickedLayer[], brands: BrandChoice = {}): string[] {
  const { color } = brands;
  const names = (group: readonly PickedLayer[]) => wordList(unique(group.map(({ layer }) => layer.toLowerCase())));
  const wanted = ({ role }: PickedLayer) => ROLES[role].brand(brands) ?? "";
  const missing = layers.filter((picked) => picked.family.review === "generic" && wanted(picked));
  const others = layers.filter(({ family }) => color && family.review !== "generic" && family.colorMode !== color);
  return [
    ...groupBy(missing, wanted).map((group) => `${wanted(group[0])}: the library has nothing for ${names(group)}, so placeholders are used`),
    ...groupBy(others, ({ family }) => JSON.stringify([family.brand, family.colorMode])).map((group) => {
      const { brand, colorMode } = group[0].family;
      return `${brand}: the library has no ${LIGHT_SOURCES[color!]} for ${names(group)}, so ${LIGHT_SOURCES[colorMode]} is used`;
    }),
  ];
}

const CONTROL_ORDER: ControlType[] = ["lutron-ketra", "phase", "0-10v", "lutron-ecosystem", "dali", "dmx", "switched"];

/** Dimming that every product in a zone takes, preferring what a home system uses; null when they have nothing in common. */
export function commonControl(families: LightFamily[]): ControlType | null {
  // A sheet that doesn't list its dimming can't rule anything out.
  const known = families.filter((family) => family.controls.length > 0);
  if (known.length === 0) return null;
  return CONTROL_ORDER.find((type) => known.every((family) => family.controls.includes(type))) ?? null;
}
