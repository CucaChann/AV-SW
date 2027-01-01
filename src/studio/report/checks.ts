/**
 * What to look at before a design goes out. Only says what the design and the
 * product data can prove: a limit nobody recorded is never reported as broken.
 */
import { isPlasteredIn } from "../catalog/roles";
import { tiltLimit, type Catalog } from "../catalog/types";
import type { StudioDocument } from "../model/types";
import type { SceneGeometry } from "../scene/types";
import { blockedDoors } from "./blocked";
import { planDrivers, type DriverPlan } from "./driverPlan";
import {
  allLights,
  controlFindings,
  findingFor,
  lightNames,
  them,
  type Finding,
  type LightFacts,
  type Severity,
} from "./findings";
import { decimal, groupBy, lengthText, sentences, unique } from "./format";
import { reportInput, type ReportInput, type ReportOptions } from "./input";
import { uniqueCitations } from "./library";
import { mountingFindings } from "./mounting";
import { isFixedLength } from "./ordering";
import { pieceFindings } from "./pieces";
import { productName } from "./product";

const RANK: Record<Severity, number> = { problem: 0, check: 1, info: 2 };

/** Degrees a tilt may be over before it counts; aiming tools round. */
const TILT_SLACK = 0.05;

/** Length steps of an inch or two always leave a little dark at the end, inches; more than that shows. */
const DARK_END_IN = 2;

type FixtureLight = Extract<LightFacts, { kind: "fixture" }>;
type RunLight = Extract<LightFacts, { kind: "run" }>;
type Told = Parameters<typeof findingFor>[1];

/** One finding for every group of lights that have the same thing to say. */
function each<T extends LightFacts>(lights: T[], key: (light: T) => unknown, tell: (light: T, names: string, group: T[]) => Told): Finding[] {
  return groupBy(lights, (light) => JSON.stringify(key(light))).map((group) => findingFor(group, tell(group[0], lightNames(group), group)));
}

const choiceOf = (light: LightFacts) => (light.kind === "fixture" ? light.fixture.product : light.run.product);

/** What the library says nobody should miss: once for each product, with the lights it is about. */
const warningFindings = (lights: LightFacts[]) =>
  unique(lights.flatMap(({ product }) => product.warnings.map(({ text }) => text))).flatMap((text) => {
    const said = (light: LightFacts) => light.product.warnings.filter((warning) => warning.text === text);
    return each(
      lights.filter((light) => said(light).length > 0),
      ({ product: { family } }) => family.libraryId ?? family.id,
      (light, names) => ({
        topic: `order ${text}`,
        severity: "check",
        title: "Read before ordering",
        detail: sentences([`${names}, ${productName(light.product)}: ${text}`]),
        citations: said(light).map(({ citation }) => citation),
        unverified: light.product.unverified,
      }),
    );
  });

function productFindings(lights: LightFacts[]): Finding[] {
  const listed = lights.filter(({ product }) => !product.missing);
  // By product, not by option: asking the maker once is enough.
  const byFamily = (light: LightFacts) => choiceOf(light).familyId;
  return [
    ...each(
      lights.filter(({ product }) => product.missing),
      byFamily,
      (_, names) => ({
        topic: "missing",
        severity: "problem",
        title: "Product not in the catalog",
        detail: `${names}: this version's catalog doesn't have the product any more. Pick another one.`,
      }),
    ),
    ...each(
      listed.filter(({ product }) => product.optionMissing),
      byFamily,
      ({ product }, names) => ({
        topic: "option",
        severity: "check",
        title: "Option not in the catalog",
        detail: `${names}: the chosen ${productName(product)} option is gone, so ${product.option.label} is used. Pick one again.`,
      }),
    ),
    ...each(
      // The start of warm dimming comes with the product, and tunable light has no fixed color.
      listed.filter((light) => light.product.family.colorMode === "static" && light.product.option.unavailableCctK?.includes(choiceOf(light).cctK)),
      (light) => [byFamily(light), choiceOf(light).cctK],
      (light, names) => ({
        topic: "color",
        severity: "problem",
        title: "Color temperature not sold",
        detail:
          `${names}: the sheet doesn't offer ${productName(light.product)} in ${choiceOf(light).cctK} K in this version. ` +
          "Pick another color temperature or version.",
        unverified: light.product.unverified,
      }),
    ),
    ...warningFindings(listed),
    ...each(
      listed.filter(({ product }) => product.iesUnreadable),
      (light) => [choiceOf(light).iesId, light.product.placeholder],
      ({ product }, names) => ({
        topic: "ies",
        severity: "check",
        title: "IES file can't be read",
        detail: `${names}: ${product.placeholder ? "the typed-in" : "the catalog's"} numbers are used instead. Load the file again.`,
      }),
    ),
    ...each(
      listed.filter(({ product }) => !product.lumens),
      byFamily,
      ({ product }, names) => ({
        topic: "lumens",
        severity: "check",
        title: "Lumens missing",
        detail: product.placeholder
          ? `${names}: set to 0 lumens, so no light shows. Type in a number.`
          : `${names}: ${productName(product)} lists no lumens for the chosen option, so no light shows. Load an IES file or ask ${product.maker}.`,
        unverified: product.unverified,
      }),
    ),
    ...each(
      listed.filter(({ product }) => product.watts === null),
      byFamily,
      ({ product }, names) => ({
        topic: "watts",
        severity: "check",
        title: "Watts missing",
        detail: `${names}: ${productName(product)} lists no watts for the chosen option, so the connected load is too low. Ask ${product.maker}.`,
        unverified: product.unverified,
      }),
    ),
  ];
}

/** Without a printed limit the aiming tool uses one of its own, and going past that proves nothing. */
function printedTilt({ product }: FixtureLight) {
  const { degrees, printed } = tiltLimit(product);
  return printed ? degrees : Infinity;
}

function tiltFindings(fixtures: FixtureLight[]): Finding[] {
  return each(
    fixtures.filter((light) => !light.product.missing && light.fixture.tilt > printedTilt(light) + TILT_SLACK),
    (light) => [light.product.family.id, printedTilt(light)],
    (light, names, group) => {
      const { product } = light;
      const limit = printedTilt(light);
      const name = productName(product);
      return {
        topic: "tilt",
        // A placeholder's limit is a typical value, not a printed one.
        severity: product.placeholder ? "check" : "problem",
        title: limit > 0 ? "Tilted too far" : "This version doesn't tilt",
        detail:
          `${names}: tilted ${group.length > 1 ? "up to " : ""}${decimal(Math.max(...group.map(({ fixture }) => fixture.tilt)), 1)}°. ` +
          (limit > 0
            ? `${name} tilts ${decimal(limit, 1)}° at most. Move ${them(group)} closer to what ${group.length > 1 ? "they light" : "it lights"}.`
            : `${name} doesn't tilt in this version. Pick one that aims, or set the tilt to 0°.`),
        unverified: product.unverified,
      };
    },
  );
}

/** Runs that aren't alone on their edge, which is easy to miss because they draw on top of each other. */
const sharedEdges = (runs: RunLight[]) =>
  groupBy(
    runs.filter(({ run, detached }) => run.slotId !== null && !detached),
    ({ run }) => run.slotId ?? "",
  )
    .filter((group) => group.length > 1)
    .flat();

function runFindings(input: ReportInput, runs: RunLight[]): Finding[] {
  const { units } = input.document.view;
  const length = (inches: number) => lengthText(inches, units);
  const drawn = runs.filter(({ requestedIn }) => requestedIn > 0);
  const byFamily = ({ product }: RunLight) => product.family.id;
  // The pieces on the order when they are known. A run can be shortened to fit one, and length steps can take one more.
  const pieceCount = ({ piecesIn, minimumPieces }: RunLight) => piecesIn.length || (minimumPieces ?? 1);
  const darkEnd = ({ requestedIn, actualIn }: RunLight) => (actualIn === null ? 0 : requestedIn - actualIn);
  return [
    ...each(
      runs.filter(({ requestedIn }) => requestedIn <= 0),
      () => null,
      (_, names, group) => ({
        topic: "length",
        severity: "problem",
        title: "Run without length",
        detail: `${names}: start and end are the same point. Draw ${them(group)} again or remove ${them(group)}.`,
      }),
    ),
    ...each(
      drawn.filter(({ detached }) => detached),
      () => null,
      (_, names, group) => ({
        topic: "edge",
        severity: "check",
        title: "Edge is gone",
        detail: `${names}: mounted on an edge that no longer exists. Put ${them(group)} on another edge or remove ${them(group)}.`,
      }),
    ),
    ...each(
      runs.filter(({ run, detached, product }) => run.slotId !== null && !detached && !run.slotId.startsWith("room/") && isPlasteredIn(product.family)),
      byFamily,
      ({ product }, names) => ({
        topic: "drywall",
        severity: "check",
        title: "Made for drywall",
        detail: `${names}: ${productName(product)} is a channel that gets plastered into drywall. Pick another product for wood, stone or glass.`,
        unverified: product.unverified,
      }),
    ),
    ...each(
      drawn.filter(({ order: { shortest }, requestedIn }) => shortest !== null && requestedIn < shortest.value),
      (light) => [byFamily(light), light.order.shortest?.value],
      ({ product, order: { shortest } }, names) => ({
        topic: "short",
        severity: "problem",
        title: "Run is too short",
        detail:
          `${names}: the shortest ${productName(product)} in this version is ${length(shortest?.value ?? 0)}. ` +
          `Use a longer edge or another product, or ask ${product.maker}.`,
        citations: shortest ? [shortest.citation] : [],
        unverified: shortest !== null && !shortest.verified,
      }),
    ),
    ...each(
      drawn.filter((light) => light.order.longest !== null && pieceCount(light) > 1),
      (light) => [byFamily(light), light.order.longest?.value, pieceCount(light)],
      ({ product, order }, names, group) => {
        const { longest } = order;
        const piece = length(longest?.value ?? 0);
        const which = group.length > 1 ? "each run" : "the run";
        return {
          topic: "long",
          severity: "check",
          title: "Run needs more than one piece",
          detail:
            `${names}: ` +
            (isFixedLength(order)
              ? `${productName(product)} comes in pieces of ${piece} in this version, so ${which} takes ${pieceCount(group[0])}. `
              : `the longest ${productName(product)} in this version is ${piece}, so ${which} takes at least ${pieceCount(group[0])} pieces. `) +
            "Check where the joints land.",
          citations: longest ? [longest.citation] : [],
          unverified: longest !== null && !longest.verified,
        };
      },
    ),
    ...each(
      drawn.filter((light) => darkEnd(light) > DARK_END_IN),
      byFamily,
      ({ product }, names, group) => ({
        topic: "gap",
        severity: "check",
        title: "Run is shorter than drawn",
        detail:
          `${names}: ${productName(product)} doesn't come in the ${group.length > 1 ? "lengths" : "length"} drawn, so ` +
          `${group.length > 1 ? "up to " : ""}${length(Math.max(...group.map(darkEnd)))} stays dark. Pick another version or product if that shows.`,
        citations: uniqueCitations(group.flatMap(({ order }) => order.citations)),
        unverified: group.some(({ order }) => order.unverified),
      }),
    ),
    ...each(
      drawn.filter(({ placement }) => placement !== "full"),
      ({ requestedIn, actualIn, ledIn, placement }) => [actualIn ?? requestedIn, ledIn, placement],
      ({ requestedIn, actualIn, ledIn }, names) => ({
        topic: "lit",
        severity: "info",
        title: "LED is shorter than the channel",
        detail: `${names}: ${length(ledIn)} of LED in a ${length(actualIn ?? requestedIn)} channel. The rest stays dark.`,
      }),
    ),
    ...each(
      sharedEdges(runs),
      ({ run }) => run.slotId,
      ({ location, position }, names) => ({
        topic: "edge-shared",
        severity: "check",
        title: "More than one run on an edge",
        detail: `${names}: all on ${location}, ${position}. Keep one if that isn't meant.`,
      }),
    ),
  ];
}

/** Lights still waiting for a power supply. Placeholders are left to their own finding: the product comes first. */
function driverFindings(lights: LightFacts[], { groups }: DriverPlan): Finding[] {
  return groups.flatMap(({ status, runIds, fixtureIds, needs, zoneName, product, watts, notes, basis }) => {
    if (status !== "choose" && status !== "watts-missing") return [];
    const members = lights.filter((light) =>
      light.kind === "run" ? runIds.includes(light.run.id) && light.watts !== 0 : fixtureIds.includes(light.fixture.id),
    );
    if (members.length === 0 || members[0].product.placeholder || members[0].product.missing) return [];
    return [
      findingFor(members, {
        topic: "driver",
        severity: "check",
        title: "Power supply still to choose",
        detail:
          `${zoneName}: ${product} (${lightNames(members)}), ${status === "choose" ? `${decimal(watts, 1)} W` : "watts not known"}. ` +
          sentences(needs ? [needs, ...notes] : notes),
        ...basis,
      }),
    ];
  });
}

function placeholderFindings(lights: LightFacts[]): Finding[] {
  return each(
    lights.filter(({ product }) => product.placeholder),
    ({ product }) => product.family.id,
    ({ product }, names, group) => ({
      topic: "placeholder",
      severity: "info",
      title: "Placeholder product",
      detail:
        `${names}: ${product.name} stands in for a product still to be picked. Pick it before ordering.` +
        (group.some((light) => light.kind === "run" && light.watts !== 0) ? " It has no power supply until then." : ""),
    }),
  );
}

/** Lamps are ordered by themselves; the lights they go into are easily forgotten. */
const holderFindings = (lights: LightFacts[]): Finding[] =>
  each(
    lights.filter(({ product }) => product.holder !== null),
    ({ product }) => product.holder,
    ({ product }, names) => ({
      topic: "holder",
      severity: "info",
      title: "Only the lamp is chosen",
      detail: `${names}: the schedule lists ${productName(product)}. The ${product.holder} around it still has to be picked.`,
    }),
  );

export function findChecks(input: ReportInput, plan: DriverPlan = planDrivers(input)): Finding[] {
  const lights = allLights(input);
  const fixtures = lights.filter((light): light is FixtureLight => light.kind === "fixture");
  const runs = lights.filter((light): light is RunLight => light.kind === "run");
  const findings = [
    ...productFindings(lights),
    ...mountingFindings(input, lights),
    ...pieceFindings(input),
    ...blockedDoors(input),
    ...controlFindings(input),
    ...tiltFindings(fixtures),
    ...runFindings(input, runs),
    ...driverFindings(lights, plan),
    ...each(
      lights.filter(({ zone }) => zone === null),
      () => null,
      (_, names, group) => ({
        topic: "zone",
        severity: "check",
        title: "Not on a control zone",
        detail: `${names}: nothing dims or switches ${them(group)}. Pick a zone.`,
      }),
    ),
    ...placeholderFindings(lights),
    ...holderFindings(lights),
  ];
  return findings.sort((a, b) => RANK[a.severity] - RANK[b.severity]);
}

/** Everything in the design to fix, to look at or to know about, most serious first. */
export function checks(document: StudioDocument, scene: SceneGeometry, catalog: Catalog, options?: ReportOptions): Finding[] {
  return findChecks(reportInput(document, scene, catalog, options));
}
