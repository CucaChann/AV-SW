/**
 * Which power supply feeds which run of linear light, and which fixtures are
 * sold without the supply they need.
 *
 * Lights on different zones never share a supply. Whether a set of runs fits a
 * supply is decided by the library's capacity rules, never here; without a rule
 * for the product the plan says how many watts there are and who to ask.
 */
import { isVerified } from "../../library/query";
import {
  evaluatePowerSupplyOutputGrouping,
  type PowerSupplyGroupingResult,
} from "../../library/rules/powerSupplyOutputGrouping";
import { evaluateVoltageDropGuidance } from "../../library/rules/voltageDropGuidance";
import type { Compatibility, Family, Library, PowerSupplyOutputGroupingRule, VoltageDropGuidanceRule } from "../../library/schema";
import type { DIMMING_METHODS } from "../../library/specs";
import type { Catalog, Citation, CitedText, ColorMode } from "../catalog/types";
import type { ControlType, StudioDocument, Zone } from "../model/types";
import type { UnitSystem } from "../model/units";
import type { SceneGeometry } from "../scene/types";
import { controlText, groupBy, lightList, unique, zoneLabel } from "./format";
import { reportInput, type FixtureFacts, type ReportInput, type ReportOptions, type RunFacts } from "./input";
import { citationOf, libraryFamily, pairingsOf, rulesFor, uniqueCitations } from "./library";
import { fullName, productName } from "./product";

/** What the maker's guidance asks for between supply and light, at full output. */
export type VoltageDrop = {
  currentA: number;
  /** Voltage the current was worked out at: the guidance counts less than nominal on a dimmer. */
  calculationV: number;
  maxDropV: number;
  percent: number;
  nominalV: number;
};

export type DriverLoad = {
  runId: string;
  tag: string;
  /** Piece of a run whose pieces are fed separately, counted from its start; null for the whole run. */
  piece: number | null;
  ledIn: number;
  watts: number;
};

export type DriverOutput = { number: number; loads: DriverLoad[]; watts: number; voltageDrop: VoltageDrop | null };

export type DriverSupply = {
  /** PS1, PS2 ... */
  mark: string;
  brand: string;
  model: string;
  capacityW: number;
  outputCount: number;
  maxPerOutputW: number;
  /** Outputs in use. */
  outputs: DriverOutput[];
  watts: number;
};

export type DriverStatus =
  /** Supplies picked by the library's rules. */
  | "sized"
  /** No rule covers it: a person chooses with the maker. */
  | "choose"
  /** The maker names the supply and asks for one for each light. */
  | "one-each"
  /** The watts of a run aren't known, so nothing can be sized. */
  | "watts-missing"
  /** Draws no power, like the stand-in for a gas fire. */
  | "no-load";

/** The lights of one zone that can share a supply: linear light of one product family, or fixtures sold without the same one. */
export type DriverGroup = {
  zone: Zone | null;
  zoneName: string;
  product: string;
  /** Who to ask about it. */
  maker: string;
  /** What to buy for the fixtures, in the library's words; empty for linear light. */
  needs: string;
  /** Linear light or fixtures, never both. */
  runIds: string[];
  fixtureIds: string[];
  tags: string[];
  /** null for fixtures. */
  ledIn: number | null;
  /** Without the lights in `unknown`. */
  watts: number;
  /** Marks of lights whose watts aren't known. */
  unknown: string[];
  status: DriverStatus;
  supplies: DriverSupply[];
  /** For everything in the group on one cable; each output of a sized supply has its own. null while some watts aren't known. */
  voltageDrop: VoltageDrop | null;
  notes: string[];
  /** Library records behind the supplies, or behind the note that says why there are none. */
  basis: { citations: Citation[]; unverified: boolean };
  /** The same documents and the one behind the voltage drop. */
  citations: Citation[];
  /** Uses numbers a person hasn't compared with the source yet. */
  unverified: boolean;
};

export type DriverPlan = {
  groups: DriverGroup[];
  /** Part of every supply left unused, percent. */
  reservePct: number;
  units: UnitSystem;
};

type DimmingMethod = (typeof DIMMING_METHODS)[number];

/** Control types in the library's words, which are the ones data sheets print. Any of them will do. */
const DIMMING_METHODS_FOR: Record<ControlType, readonly DimmingMethod[]> = {
  phase: ["phase"],
  "0-10v": ["0-10v"],
  dali: ["dali-2", "dali"],
  "lutron-ecosystem": ["lutron-ecosystem"],
  "lutron-ketra": ["lutron-clear-connect-x"],
  dmx: ["dmx"],
  switched: ["non-dimming"],
};

const total = (values: number[]) => values.reduce((sum, value) => sum + value, 0);

/** One supply and what is on it, as the rule engine accepted it. */
type Filled = { loads: DriverLoad[]; result: PowerSupplyGroupingResult };
type Fit = (loads: DriverLoad[]) => Filled | null;

const wholeRun = ({ run, ledIn, watts }: RunFacts): DriverLoad => ({ runId: run.id, tag: run.tag, piece: null, ledIn, watts: watts ?? 0 });

/** A long run is several fixtures end to end, and each of them can have its own feed. */
function pieceLoads(facts: RunFacts): DriverLoad[] {
  const { run, cuts, product } = facts;
  if (!cuts || cuts.length < 2) return [wholeRun(facts)];
  return cuts.map(({ piece, ledIn }) => ({ runId: run.id, tag: run.tag, piece, ledIn, watts: ((product.watts ?? 0) * ledIn) / 12 }));
}

/**
 * Worth asking the engine about: it tries every arrangement before it refuses a
 * supply that is nearly full, which is slow when a zone has many small runs.
 */
function mayHaveRoom({ result }: Filled, load: DriverLoad, largestW: number) {
  const { selectedCapacityW, outputCount, maxPerOutputW, channelsW, designReservePct } = result;
  if (selectedCapacityW === null || outputCount === null || maxPerOutputW === null || channelsW === null) return false;
  if (selectedCapacityW < largestW || channelsW.length < outputCount) return true;
  // Watts added up in another order can land a hair over an output they fill exactly. The engine has the last word.
  const usableW = maxPerOutputW * (1 - designReservePct / 100) + 1e-6;
  return channelsW.some((channel) => total(channel) + load.watts <= usableW);
}

/**
 * Puts loads on one supply if one is enough, otherwise largest first on the
 * first supply with room. That can use a supply more than the best possible
 * split, but never overloads one. null when a single load fits nowhere.
 */
function fillSupplies(loads: DriverLoad[], fit: Fit, largestW: number): Filled[] | null {
  const together = fit(loads);
  if (together) return [together];
  const supplies: Filled[] = [];
  for (const load of [...loads].sort((a, b) => b.watts - a.watts)) {
    let done = false;
    for (let i = 0; i < supplies.length && !done; i += 1) {
      const filled = mayHaveRoom(supplies[i], load, largestW) ? fit([...supplies[i].loads, load]) : null;
      if (filled) {
        supplies[i] = filled;
        done = true;
      }
    }
    if (done) continue;
    const alone = fit([load]);
    if (!alone) return null;
    supplies.push(alone);
  }
  return supplies;
}

/** The engine answers in watts per output; this finds the runs those watts belong to, in schedule order. */
function outputsOf({ loads, result }: Filled, sequence: DriverLoad[], drop: (watts: number) => VoltageDrop | null): DriverOutput[] {
  const waiting = sequence.filter((load) => loads.includes(load));
  return (result.channelsW ?? []).map((channel, index) => {
    const mine = channel.flatMap((watts) => waiting.splice(waiting.findIndex((load) => load.watts === watts), 1));
    const watts = total(channel);
    return {
      number: index + 1,
      loads: mine.sort((a, b) => sequence.indexOf(a) - sequence.indexOf(b)),
      watts,
      voltageDrop: drop(watts),
    };
  });
}

/** A supply that may feed the light, a rule for what it carries, and a way to dim it. */
type Candidate = { supply: Family; rule: PowerSupplyOutputGroupingRule; method: DimmingMethod; pairings: Compatibility[] };

/**
 * Supplies that may feed a fixture family: the same maker's, unless the library
 * says how the two go together.
 */
function suppliesFor(library: Library, load: Family, methods: readonly DimmingMethod[]): Candidate[] {
  return library.families
    .filter((supply) => supply.category === "lighting.power-supply")
    .map((supply) => ({ supply, pairings: pairingsOf(library, load, supply) }))
    .filter(({ supply, pairings }) =>
      pairings.length > 0 ? pairings.every(({ relation }) => relation !== "incompatible") : supply.manufacturerId === load.manufacturerId,
    )
    .flatMap(({ supply, pairings }) =>
      rulesFor(library, "power-supply-output-grouping", supply).flatMap((rule) => methods.map((method) => ({ supply, rule, method, pairings }))),
    );
}

/** What the library asks of a pairing, with the rules it names that aren't checked here. */
function pairingNotes({ rules }: Library, { pairings, rule }: Candidate) {
  const named = pairings.flatMap(({ ruleIds }) => ruleIds);
  const open = rules.filter(({ id }) => id !== rule.id && named.includes(id));
  return [...unique(pairings.flatMap(({ conditions }) => conditions)), ...open.map(({ title }) => `Still to check: ${title}`)];
}

type Sizing = {
  /** null when a person has to choose. */
  candidate: Candidate | null;
  filled: Filled[];
  /** The loads in schedule order. */
  sequence: DriverLoad[];
  notes: string[];
  /** Answers of the rule engine that the supplies, or the note, rest on. */
  results: PowerSupplyGroupingResult[];
};

const choose = (note: string, results: PowerSupplyGroupingResult[] = []): Sizing => ({
  candidate: null,
  filled: [],
  sequence: [],
  notes: [note],
  results,
});

const COLOR_WORDS: Record<Exclude<ColorMode, "static">, string> = {
  "warm-dim": "Warm-dim",
  tunable: "Tunable",
  "full-color": "Color-changing",
};

function sizeSupplies(input: ReportInput, runs: RunFacts[], load: Family | null, voltage: VoltageDropGuidanceRule | undefined): Sizing {
  const { library, driverReservePct } = input;
  const { zone, product } = runs[0];
  const { maker } = product;
  if (product.missing) return choose("The product isn't in the catalog, so its power supply can't be chosen here");
  if (product.placeholder) return choose("Placeholder product. Choose the power supply once the real product is picked");
  if (!zone) return choose("Not on a zone, so the control type isn't known");
  // The library's supply rules only count watts, and light that changes color can take more than that.
  const { colorMode } = product.family;
  if (colorMode !== "static") return choose(`${COLOR_WORDS[colorMode]} light can need its own supply and control. Choose them with ${maker}`);

  const candidates = load && voltage ? suppliesFor(library, load, DIMMING_METHODS_FOR[zone.control]) : [];
  // Some linear light has its supply built in, so this can't say that it needs one.
  if (candidates.length === 0 || !voltage) return choose(`The library has no power supply for it. Ask ${maker} which one it needs, if any`);

  const evaluate = ({ rule, supply, method }: Candidate, loads: DriverLoad[]) =>
    evaluatePowerSupplyOutputGrouping({
      rule,
      loadsW: loads.map((item) => item.watts),
      voltageV: voltage.params.nominalVoltageV,
      powerSupply: supply,
      dimmingMethod: method,
      designReservePct: driverReservePct,
    });
  const asked = candidates.map((candidate) => ({ candidate, result: evaluate(candidate, [wholeRun(runs[0])]) }));
  const suitable = asked.filter(({ result }) => result.compatible);
  if (suitable.length === 0) {
    return choose(
      `The library has no ${maker} supply for this light that lists ${controlText(zone.control)}. Choose one with ${maker}`,
      asked.map(({ result }) => result),
    );
  }

  const attempts = suitable.map(({ candidate, result }) => {
    const fit: Fit = (loads) => {
      const answer = evaluate(candidate, loads);
      return answer.fits ? { loads, result: answer } : null;
    };
    const carries = (item: DriverLoad) => fit([item]) !== null;
    const feeds = runs.map((facts) => {
      const whole = wholeRun(facts);
      return { tag: facts.run.tag, loads: carries(whole) ? [whole] : pieceLoads(facts) };
    });
    const sequence = feeds.flatMap(({ loads }) => loads);
    const largestW = Math.max(...candidate.rule.params.configurations.map((item) => item.totalCapacityW));
    return {
      candidate,
      result,
      sequence,
      filled: fillSupplies(sequence, fit, largestW),
      split: feeds.filter(({ loads }) => loads.length > 1).map(({ tag }) => tag),
      tooBig: feeds.filter(({ loads }) => !loads.every(carries)).map(({ tag }) => tag),
    };
  });
  const plans = attempts.flatMap(({ filled, ...attempt }) => (filled ? [{ ...attempt, filled }] : []));
  if (plans.length === 0) {
    // Of several supplies, the one that carries the most runs says best what is in the way.
    const { tooBig, result } = attempts.reduce((a, b) => (b.tooBig.length < a.tooBig.length ? b : a));
    const reserve = driverReservePct > 0 ? ` with ${driverReservePct}% kept free` : "";
    return choose(
      `${lightList(tooBig)} ${tooBig.length > 1 ? "are each" : "is"} more than one supply output can carry${reserve}. Choose the power supply with ${maker}`,
      [result],
    );
  }

  const capacity = (filled: Filled[]) => total(filled.map(({ result }) => result.selectedCapacityW ?? 0));
  const best = plans.reduce((a, b) =>
    b.filled.length < a.filled.length || (b.filled.length === a.filled.length && capacity(b.filled) < capacity(a.filled)) ? b : a,
  );
  const { supply, pairings } = best.candidate;
  return {
    candidate: best.candidate,
    filled: best.filled,
    sequence: best.sequence,
    notes: [
      ...(best.split.length > 0 ? [`${lightList(best.split)}: more than one output can carry, so each piece has its own feed`] : []),
      ...(pairings.length > 0
        ? pairingNotes(library, best.candidate)
        : [`The library doesn't list which supplies suit ${productName(product)}. Confirm ${supply.name} with ${maker}`]),
      ...(driverReservePct > 0 ? [`${driverReservePct}% of every supply is kept free, as set for this project`] : []),
    ],
    results: best.filled.map(({ result }) => result),
  };
}

function planGroup(input: ReportInput, runs: RunFacts[], nextMark: () => string): DriverGroup {
  const { library } = input;
  const { zone, product } = runs[0];
  const record = libraryFamily(library, product.family);
  const voltage = record ? rulesFor(library, "voltage-drop-guidance", record)[0] : undefined;
  // The guidance doesn't say which dimmers its lower voltage is for. Using it on every
  // dimmed zone gives the higher current, which is the safe side when sizing cable.
  const dimmerMode = zone !== null && zone.control !== "switched";
  const drop = (watts: number): VoltageDrop | null => {
    if (!voltage || watts <= 0) return null;
    const result = evaluateVoltageDropGuidance({ rule: voltage, loadWatts: watts, dimmerMode });
    return {
      currentA: result.currentA,
      calculationV: result.calculationVoltageV,
      maxDropV: result.maxDropV,
      percent: result.targetDropPercent,
      nominalV: result.nominalVoltageV,
    };
  };

  const loaded = runs.filter((facts) => facts.watts !== 0);
  const unknown = loaded.filter((facts) => facts.watts === null).map((facts) => facts.run.tag);
  const watts = total(runs.map((facts) => facts.watts ?? 0));
  const status = loaded.length === 0 ? "no-load" : unknown.length > 0 ? "watts-missing" : null;
  const sizing: Sizing =
    status === "no-load"
      ? choose("Draws no power")
      : status === "watts-missing"
        ? choose(`No watts are listed for ${lightList(unknown)}, so the supply can't be sized`)
        : sizeSupplies(input, loaded, record, voltage);
  const { candidate, results } = sizing;
  const maker = candidate && library.manufacturers.find((item) => item.id === candidate.supply.manufacturerId);
  const pairings = candidate?.pairings ?? [];
  const basis = {
    citations: uniqueCitations([
      ...results.flatMap((result) => result.sources.map((source) => citationOf(library, source))),
      ...pairings.map((pairing) => citationOf(library, pairing.source)),
    ]),
    unverified: results.some((result) => !result.verified) || pairings.some((pairing) => !isVerified(pairing)),
  };
  // A current without the runs nobody has watts for would be too low to pick a cable by.
  const voltageDrop = status === "watts-missing" ? null : drop(watts);

  return {
    zone,
    zoneName: zoneLabel(zone),
    product: fullName(product),
    maker: product.maker,
    needs: "",
    runIds: runs.map((facts) => facts.run.id),
    fixtureIds: [],
    tags: runs.map((facts) => facts.run.tag),
    ledIn: total(runs.map((facts) => facts.ledIn)),
    watts,
    unknown,
    status: status ?? (candidate ? "sized" : "choose"),
    supplies: candidate
      ? sizing.filled.map((filled) => ({
          mark: nextMark(),
          brand: candidate.supply.brand ?? maker?.brands[0] ?? maker?.name ?? "",
          model: candidate.supply.name,
          capacityW: filled.result.selectedCapacityW ?? 0,
          outputCount: filled.result.outputCount ?? 0,
          maxPerOutputW: filled.result.maxPerOutputW ?? 0,
          outputs: outputsOf(filled, sizing.sequence, drop),
          watts: total(filled.loads.map((load) => load.watts)),
        }))
      : [],
    voltageDrop,
    notes: sizing.notes,
    basis,
    citations: uniqueCitations([...basis.citations, ...(voltage && voltageDrop ? [citationOf(library, voltage.source)] : [])]),
    unverified:
      runs.some((facts) => facts.product.unverified) ||
      basis.unverified ||
      (voltage !== undefined && voltageDrop !== null && !isVerified(voltage)),
  };
}

type Unpowered = FixtureFacts & { supply: CitedText & { perLight?: boolean } };

/** The library says what such fixtures need, but mostly not how many of them one supply carries, so a person sizes it. */
function askGroup(fixtures: Unpowered[], reservePct: number): DriverGroup {
  const { zone, product, supply } = fixtures[0];
  const unknown = fixtures.filter((facts) => facts.product.watts === null).map((facts) => facts.fixture.tag);
  const ask = [
    ...(unknown.length > 0 ? [`No watts are listed for ${lightList(unknown)}, so the supply can't be sized`] : []),
    ...(zone ? [] : ["Not on a zone, so the control type isn't known"]),
    `Ask ${product.maker} which model ${zone ? `works with ${controlText(zone.control)}` : "fits"} and how many are needed`,
    ...(reservePct > 0 ? [`Keep ${reservePct}% of its capacity free, as set for this project`] : []),
  ];
  const basis = {
    citations: uniqueCitations(fixtures.map((facts) => facts.supply.citation)),
    unverified: fixtures.some((facts) => facts.product.unverified),
  };
  return {
    zone,
    zoneName: zoneLabel(zone),
    product: unique(fixtures.map((facts) => fullName(facts.product))).join(", "),
    maker: product.maker,
    needs: supply.text,
    runIds: [],
    fixtureIds: fixtures.map((facts) => facts.fixture.id),
    tags: fixtures.map((facts) => facts.fixture.tag),
    ledIn: null,
    watts: total(fixtures.map((facts) => facts.product.watts ?? 0)),
    unknown,
    status: supply.perLight ? "one-each" : unknown.length > 0 ? "watts-missing" : "choose",
    supplies: [],
    voltageDrop: null,
    notes: supply.perLight ? [] : ask,
    basis,
    citations: basis.citations,
    unverified: basis.unverified,
  };
}

export function planDrivers(input: ReportInput): DriverPlan {
  const { zones, view } = input.document;
  const order = new Map(zones.map((zone, index) => [zone.id, index]));
  const place = ({ zone }: { zone: Zone | null }) => (zone ? order.get(zone.id) ?? zones.length : zones.length);
  let count = 0;
  const nextMark = () => {
    count += 1;
    return `PS${count}`;
  };
  // Outputs and whites of one family can share a supply; another product may need another supply.
  const linear = groupBy(input.runs, ({ zone, run }) => JSON.stringify([zone?.id ?? null, run.product.familyId]))
    .sort(([a], [b]) => place(a) - place(b))
    .map((runs) => planGroup(input, runs, nextMark));
  // Heads of several kinds can hang on one track, so fixtures go by what has to be bought.
  const unpowered = input.fixtures.flatMap((facts) => (facts.product.option.supply ? [{ ...facts, supply: facts.product.option.supply }] : []));
  const asks = groupBy(unpowered, ({ zone, product, supply }) => JSON.stringify([zone?.id ?? null, product.maker, supply.text])).map((fixtures) =>
    askGroup(fixtures, input.driverReservePct),
  );
  return {
    groups: [...linear, ...asks].sort((a, b) => place(a) - place(b)),
    reservePct: input.driverReservePct,
    units: view.units,
  };
}

/** Power supplies to buy, zone by zone. */
export function driverPlan(document: StudioDocument, scene: SceneGeometry, catalog: Catalog, options?: ReportOptions): DriverPlan {
  return planDrivers(reportInput(document, scene, catalog, options));
}
