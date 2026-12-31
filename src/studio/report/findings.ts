/** Things in a design to fix, to look at or to know about. */
import type { Citation } from "../catalog/types";
import type { Selection } from "../model/types";
import { controlText, groupBy, lightList, unique, wordList, zoneLabel } from "./format";
import type { FixtureFacts, ReportInput, RunFacts } from "./input";
import { productName } from "./product";

export type Severity =
  /** Won't work as drawn. */
  | "problem"
  /** Needs a decision or a second look. */
  | "check"
  /** Good to know. */
  | "info";

export type Finding = {
  /** Stays the same while the cause does, for list keys. */
  id: string;
  severity: Severity;
  title: string;
  detail: string;
  /** What to select to look at it; the first one when several are involved. */
  target: Selection;
  /** Marks of every light involved. */
  tags: string[];
  /** Where a limit in the detail was printed. */
  citations: Citation[];
  /** Rests on product data a person hasn't compared with the source yet. */
  unverified: boolean;
};

/** A fixture or a run, for findings that treat both the same way. */
export type LightFacts = (FixtureFacts & { kind: "fixture" }) | (RunFacts & { kind: "run" });

const lightId = (light: LightFacts) => (light.kind === "fixture" ? light.fixture.id : light.run.id);
const lightTag = (light: LightFacts) => (light.kind === "fixture" ? light.fixture.tag : light.run.tag);

export function allLights(input: ReportInput): LightFacts[] {
  return [
    ...input.fixtures.map((facts) => ({ ...facts, kind: "fixture" as const })),
    ...input.runs.map((facts) => ({ ...facts, kind: "run" as const })),
  ];
}

/** One finding about one or more lights; it points at the first of them. */
export function findingFor(
  lights: readonly LightFacts[],
  finding: Pick<Finding, "severity" | "title" | "detail"> & Partial<Pick<Finding, "citations" | "unverified">> & { topic: string },
): Finding {
  const { topic, severity, title, detail, citations = [], unverified = false } = finding;
  const [first] = lights;
  return {
    id: `${topic}:${lightId(first)}`,
    severity,
    title,
    detail,
    target: { kind: first.kind, id: lightId(first) },
    tags: unique(lights.map(lightTag)),
    citations,
    unverified,
  };
}

/** Marks for the start of a sentence. */
export const lightNames = (lights: readonly LightFacts[]) => lightList(lights.map(lightTag));

/** "it" or "them", for the advice at the end of a detail. */
export const them = (lights: readonly unknown[]) => (lights.length === 1 ? "it" : "them");

/** Zones whose control type isn't one the product comes with. */
export function controlFindings(input: ReportInput): Finding[] {
  const lights = allLights(input).filter(({ zone, product }) => {
    const { controls } = product.family;
    // An empty list means nobody recorded the control types, which proves nothing.
    return zone !== null && !product.missing && controls.length > 0 && !controls.includes(zone.control);
  });
  return groupBy(lights, ({ zone, product }) => JSON.stringify([zone?.id, product.family.id])).flatMap((group) => {
    const { zone, product } = group[0];
    if (!zone) return [];
    const listed = wordList(product.family.controls.map(controlText));
    return [
      findingFor(group, {
        topic: `control:${zone.id}`,
        // Placeholders have no data sheet, and most dimmable lights also work on a plain switch.
        severity: product.placeholder || zone.control === "switched" ? "check" : "problem",
        title: "Control type doesn't match",
        detail:
          `${zoneLabel(zone)} is set to ${controlText(zone.control)}. ${productName(product)} (${lightNames(group)}) lists ${listed}. ` +
          "Change the zone's control or the product.",
        unverified: product.unverified,
      }),
    ];
  });
}
