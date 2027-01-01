import { describe, expect, it } from "vitest";
import { loadLibrary } from "./load";
import { isAiAgent, validateLibrary } from "./validate";

const proposed = { status: "proposed", proposedBy: "claude", proposedOn: "2026-09-25" };

function baseFile() {
  return {
    schemaVersion: 1,
    manufacturers: [{ id: "acme", name: "Acme" }],
    sources: [
      {
        id: "acme-sheet",
        kind: "spec-sheet",
        title: "Acme D600 spec sheet",
        publisher: "acme",
        url: "https://example.com/d600.pdf",
        accessedOn: "2026-09-20",
      },
    ],
    families: [
      {
        id: "acme-dimmers",
        manufacturerId: "acme",
        name: "Acme dimmers",
        category: "control.dimmer",
        source: { sourceId: "acme-sheet" },
        review: { ...proposed },
      },
    ],
    products: [
      {
        id: "acme-d600",
        manufacturerId: "acme",
        familyId: "acme-dimmers",
        model: "D600",
        name: "Acme 600 W dimmer",
        category: "control.dimmer",
        specs: {
          "dimming.ratedLoadIncandescentW": {
            value: 600,
            unit: "W",
            source: { sourceId: "acme-sheet", locator: "p. 2, Ratings" },
          },
        } as Record<string, unknown>,
        source: { sourceId: "acme-sheet" },
        review: { ...proposed } as Record<string, unknown>,
      },
    ],
    compatibility: [] as unknown[],
  };
}

function issuesFor(file: unknown, ...more: unknown[]) {
  const files = [file, ...more].map((data, i) => ({ path: `test-${i}.json`, data }));
  return validateLibrary(files).issues.map((issue) => issue.message);
}

describe("repository library data", () => {
  it("validates with no issues", () => {
    const { library, issues } = loadLibrary();
    expect(issues).toEqual([]);
    expect(library.manufacturers.map((m) => m.id)).toEqual(
      expect.arrayContaining(["lutron", "dmf", "savant"]),
    );
    expect(library.rules.map((r) => r.id)).toContain("dmf-dimmer-led-derating");
  });

  it("has no AI-verified records", () => {
    const { library } = loadLibrary();
    const records = [
      ...library.ecosystems,
      ...library.families,
      ...library.products,
      ...library.photometry,
      ...library.requirements,
      ...library.compatibility,
      ...library.alternatives,
      ...library.rules,
    ];
    for (const record of records) {
      if (record.review.status === "verified") {
        expect(isAiAgent(record.review.verifiedBy)).toBe(false);
      }
    }
  });
});

describe("validateLibrary", () => {
  it("accepts a well-formed file", () => {
    expect(issuesFor(baseFile())).toEqual([]);
  });

  it("reports schema errors with the file path", () => {
    const file = baseFile();
    delete (file.products[0] as Partial<(typeof file.products)[0]>).source;
    const { issues } = validateLibrary([{ path: "data/library/bad.json", data: file }]);
    expect(issues[0]).toMatchObject({ file: "data/library/bad.json", at: "products.0.source" });
  });

  it("rejects ids that are not kebab-case", () => {
    const file = baseFile();
    file.products[0].id = "Acme_D600";
    expect(issuesFor(file).join()).toMatch(/kebab-case/);
  });

  it("rejects unknown spec keys", () => {
    const file = baseFile();
    file.products[0].specs["dimming.maxWatts"] = {
      value: 600,
      unit: "W",
      source: { sourceId: "acme-sheet" },
    };
    expect(issuesFor(file)).toContain(
      'unknown spec "dimming.maxWatts"; add it to src/library/specs.ts first',
    );
  });

  it("rejects the wrong unit or type for a spec", () => {
    const wrongUnit = baseFile();
    wrongUnit.products[0].specs["dimming.ratedLoadIncandescentW"] = {
      value: 600,
      unit: "V",
      source: { sourceId: "acme-sheet" },
    };
    expect(issuesFor(wrongUnit).join()).toMatch(/must use unit W, got V/);

    const wrongType = baseFile();
    wrongType.products[0].specs["dimming.ratedLoadIncandescentW"] = {
      value: "600",
      unit: "W",
      source: { sourceId: "acme-sheet" },
    };
    expect(issuesFor(wrongType).join()).toMatch(/must be a number/);
  });

  it("rejects values outside a controlled vocabulary", () => {
    const file = baseFile();
    file.products[0].specs["dimming.methods"] = {
      value: ["forward-phase", "magic-dimming"],
      source: { sourceId: "acme-sheet" },
    };
    expect(issuesFor(file)).toContain('spec "dimming.methods" does not allow "magic-dimming"');
  });

  it("rejects references to undeclared sources", () => {
    const file = baseFile();
    file.products[0].source = { sourceId: "acme-missing" };
    expect(issuesFor(file)).toContain('unknown source "acme-missing"');
  });

  it("only lets a person verify a record", () => {
    const byAi = baseFile();
    byAi.products[0].review = {
      ...proposed,
      status: "verified",
      verifiedBy: "Claude Code",
      verifiedOn: "2026-09-26",
    };
    expect(issuesFor(byAi).join()).toMatch(/is an AI agent/);

    const byPerson = baseFile();
    byPerson.products[0].review = {
      ...proposed,
      status: "verified",
      verifiedBy: "Alex Reviewer",
      verifiedOn: "2026-09-26",
    };
    expect(issuesFor(byPerson)).toEqual([]);
  });

  it("knows AI agents by the names people write, with or without a version", () => {
    for (const name of ["Claude", "claude-opus", "Claude 4", "Claude4", "ChatGPT", "ChatGPT5", "GPT5", "gpt4o", "GPT-5.1", "Gemini", "Gemini 3", "OpenAI Codex", "Anthropic"]) {
      expect(isAiAgent(name), name).toBe(true);
    }
    for (const name of ["Alex Reviewer", "Claudette", "Claudia 2", "J. Copilotti", "Geminiani"]) {
      expect(isAiAgent(name), name).toBe(false);
    }
  });

  it("requires sources of verified records to have been read", () => {
    const file = baseFile();
    delete (file.sources[0] as Partial<(typeof file.sources)[0]>).accessedOn;
    file.products[0].review = {
      ...proposed,
      status: "verified",
      verifiedBy: "Alex Reviewer",
      verifiedOn: "2026-09-26",
    };
    expect(issuesFor(file)).toContain(
      'verified record cites source "acme-sheet" with no accessedOn date',
    );
  });

  it("rejects duplicate ids across files", () => {
    const again = { schemaVersion: 1, manufacturers: [{ id: "acme", name: "Acme again" }] };
    expect(issuesFor(baseFile(), again).join()).toMatch(/duplicate id/);
  });

  it("rejects a product whose family belongs to another manufacturer", () => {
    const file = baseFile();
    file.manufacturers.push({ id: "other", name: "Other" });
    file.products[0].manufacturerId = "other";
    expect(issuesFor(file)).toContain('family "acme-dimmers" belongs to "acme"');
  });

  it("requires conditions or rules on conditional compatibility", () => {
    const file = baseFile();
    file.compatibility.push({
      id: "acme-d600-with-acme",
      a: { productId: "acme-d600" },
      b: { manufacturerId: "acme" },
      relation: "conditional",
      source: { sourceId: "acme-sheet" },
      review: { ...proposed },
    });
    expect(issuesFor(file)).toContain("conditional compatibility needs conditions or ruleIds");
  });

  it("rejects a list that mixes in the wrong type, or a range written another way", () => {
    const file = baseFile();
    file.products[0].specs = {
      "led.cctOptionsK": { value: ["2700"], unit: "K", source: { sourceId: "acme-sheet" } },
      "led.warmDimRangesK": { value: ["3000K-1800K"], source: { sourceId: "acme-sheet" } },
    };
    expect(issuesFor(file)).toEqual([
      'spec "led.cctOptionsK" must be a number[]',
      'spec "led.warmDimRangesK" can\'t be written as "3000K-1800K"',
    ]);
  });

  it("rejects a color temperature range from high to low", () => {
    const file = baseFile();
    file.products[0].specs = { "led.tunableRangesK": { value: ["1800-4000", "5000-2700", "2700-2700"], source: { sourceId: "acme-sheet" } } };
    expect(issuesFor(file)).toEqual([
      'spec "led.tunableRangesK" can\'t be written as "5000-2700"',
      'spec "led.tunableRangesK" can\'t be written as "2700-2700"',
    ]);
  });
});

describe("published light output", () => {
  function lightingFile() {
    const measured = {
      lumens: 780,
      peakDeg: 0,
      peakCdPerLumen: 4.2,
      half: [12, 12],
      tenth: [22, 22],
      sideHalf: 12,
      sideTenth: 22,
      source: { sourceId: "acme-ies", locator: "D2-25.ies" },
    };
    return {
      schemaVersion: 1,
      manufacturers: [{ id: "acme", name: "Acme" }],
      sources: [
        {
          id: "acme-sheet",
          kind: "spec-sheet",
          title: "Acme D2 sheet",
          publisher: "acme",
          url: "https://example.com/d2.pdf",
        },
        {
          id: "acme-ies",
          kind: "photometric-file",
          title: "Acme D2 IES",
          publisher: "acme",
          url: "https://example.com/d2-ies.zip",
        },
      ],
      families: [
        {
          id: "acme-d2",
          manufacturerId: "acme",
          name: "D2",
          category: "lighting.downlight",
          mounting: "recessed-ceiling" as string | undefined,
          source: { sourceId: "acme-sheet" },
          review: { ...proposed },
        },
      ],
      photometry: [
        {
          id: "acme-d2-25",
          familyId: "acme-d2",
          label: "25°",
          distribution: "spot",
          beamAngleDeg: 25,
          lumens: 800,
          source: { sourceId: "acme-sheet" },
          measured,
          review: { ...proposed },
        } as Record<string, unknown>,
      ],
    };
  }

  it("accepts a row with the maker's measured beam", () => {
    expect(issuesFor(lightingFile())).toEqual([]);
  });

  it("needs a family that says how the light is mounted", () => {
    const unknown = lightingFile();
    unknown.photometry[0].familyId = "acme-d3";
    expect(issuesFor(unknown)).toContain('unknown family "acme-d3"');
    const unmounted = lightingFile();
    delete unmounted.families[0].mounting;
    expect(issuesFor(unmounted)).toContain('family "acme-d2" needs a mounting');
  });

  it("only takes a color range the family lists", () => {
    const file = lightingFile();
    file.photometry[0].cctRangeK = "1800-3000";
    expect(issuesFor(file).join()).toMatch(/not one of the ranges family "acme-d2" lists/);
    Object.assign(file.families[0], {
      specs: { "led.warmDimRangesK": { value: ["1800-3000"], source: { sourceId: "acme-sheet" } } },
    });
    expect(issuesFor(file)).toEqual([]);
    file.photometry[0].cctRangeK = "3000-1800";
    expect(issuesFor(file)).toContain('write ranges low to high: "1800-3000"');
  });

  it("only takes measured beams from the maker's photometric files", () => {
    const file = lightingFile();
    (file.photometry[0].measured as Record<string, unknown>).source = { sourceId: "acme-sheet" };
    expect(issuesFor(file)).toContain("measured values must cite a photometric-file source");
  });

  it("catches a beam whose edge lies inside its middle", () => {
    const file = lightingFile();
    (file.photometry[0].measured as Record<string, unknown>).tenth = [22, 9];
    expect(issuesFor(file).join()).toMatch(/farther out than half/);
    const sideways = lightingFile();
    (sideways.photometry[0].measured as Record<string, unknown>).sideTenth = 9;
    expect(issuesFor(sideways).join()).toMatch(/farther out than half/);
  });

  it("only takes a light loss from a row that prints its lumens", () => {
    const file = lightingFile();
    const { lumens: _lumens, measured: _measured, ...bare } = file.photometry[0];
    file.photometry.push({ ...bare, id: "acme-d2-25-louver", lightLoss: { pct: 30, fromId: "acme-d2-25" } });
    expect(issuesFor(file)).toEqual([]);
    file.photometry[1].lightLoss = { pct: 30, fromId: "acme-d2-25-louver" };
    expect(issuesFor(file).join()).toMatch(/lightLoss needs a row of the same family with printed lumens/);
  });

  it("won't take a total and a per-foot output together", () => {
    const file = lightingFile();
    file.photometry[0].lumensPerFt = 200;
    expect(issuesFor(file).join()).toMatch(/not both/);
  });

  const cited = { sourceId: "acme-sheet", locator: "p. 2" };
  const byFactor = { unit: "factor", values: [{ cctK: 2700, value: 0.93 }, { cctK: 3000, value: 1 }], source: cited };

  /** A wall washer that uses every field about ordering and using one version. */
  function detailedFile() {
    const file = lightingFile();
    const facts = {
      outputByCct: byFactor as Record<string, unknown>,
      wallWash: { setbackIn: 36, spacingIn: 36, tiltDeg: 15, source: cited } as Record<string, unknown>,
      supply: { text: "48 V DC power supply, sold separately", voltageV: 48, source: cited },
      orderingNotes: [{ text: "Needs a trim", source: cited }, { text: "220-240 V article", warning: true, source: { ...cited } }],
    };
    Object.assign(file.families[0], facts);
    Object.assign(file.photometry[0], {
      ...facts,
      distribution: "wall-wash",
      beamAngleDeg: undefined,
      cctK: 3000,
      packageCode: "9010D",
      dimmingMethods: { value: ["dali-2"], source: cited },
      notOfferedIn: { colorModes: ["warm-dim", "tunable-white"], cctK: [2400], source: cited },
    });
    return file as typeof file & { families: Array<Record<string, unknown>> };
  }

  it("takes what a sheet says about ordering and using one version", () => {
    expect(issuesFor(detailedFile())).toEqual([]);
  });

  it("follows the sources of those facts like any other", () => {
    const fields = ["outputByCct", "wallWash", "supply", "orderingNotes", "dimmingMethods", "notOfferedIn", "maxLengthIn"];
    for (const list of ["families", "photometry"] as const) {
      for (const field of fields.slice(0, list === "families" ? 4 : 7)) {
        const file = detailedFile();
        file.families[0].specs = { ...(file.families[0].specs as object), "linear.maxLengthIn": { value: 96, unit: "in", source: cited } };
        file.photometry[0].maxLengthIn = { value: 72, source: cited };
        const fact = structuredClone(file[list][0][field]) as { source: typeof cited } & Array<{ source: typeof cited }>;
        (Array.isArray(fact) ? fact[0] : fact).source.sourceId = "acme-missing";
        file[list][0][field] = fact;
        expect(issuesFor(file), `${list} ${field}`).toEqual(['unknown source "acme-missing"']);
      }
    }
    // A verified record needs every one of them to have been opened.
    const file = detailedFile();
    file.sources.push({ ...file.sources[0], id: "acme-guide" });
    Object.assign(file.sources[0], { accessedOn: "2026-09-20" });
    Object.assign(file.sources[1], { accessedOn: "2026-09-20" });
    file.photometry[0].supply = { text: "Remote driver, sold separately", source: { sourceId: "acme-guide" } };
    file.photometry[0].review = { ...proposed, status: "verified", verifiedBy: "Alex Reviewer", verifiedOn: "2026-09-26" };
    expect(issuesFor(file)).toEqual(['verified record cites source "acme-guide" with no accessedOn date']);
  });

  it("wants an output table to hold the color temperature the row was measured at", () => {
    const file = detailedFile();
    file.photometry[0].cctK = 3500;
    expect(issuesFor(file)).toEqual([
      "outputByCct needs an entry for the row's own color temperature, and for its CRI where the table has several",
      "outputByCct has no entry for the color temperature of any static white row",
    ]);
    // The family's table is a default: rows it doesn't fit keep their numbers, as long as it fits some.
    file.photometry.push({ ...file.photometry[0], id: "acme-d2-30k", cctK: 3000 });
    delete file.photometry[0].outputByCct;
    expect(issuesFor(file)).toEqual([]);
  });

  it("only takes an output table for static white, with each color temperature once", () => {
    const warm = detailedFile();
    Object.assign(warm.families[0], { outputByCct: undefined, specs: { "led.warmDimRangesK": { value: ["1800-3000"], source: cited } } });
    Object.assign(warm.photometry[0], { colorMode: "warm-dim", cctRangeK: "1800-3000", notOfferedIn: undefined });
    expect(issuesFor(warm)).toEqual(["outputByCct is for static white; other lights change color while they are on"]);
    const twice = detailedFile();
    twice.photometry[0].outputByCct = { ...byFactor, values: [...byFactor.values, { cctK: 2700, value: 0.95 }] };
    expect(issuesFor(twice)).toContain("give each color temperature once, or once for each CRI");
    const columns = detailedFile();
    columns.photometry[0].outputByCct = { ...byFactor, values: [{ cctK: 2700, cri: 80, value: 1.12 }, { cctK: 2700, cri: 90, value: 0.98 }, { cctK: 3000, cri: 90, value: 1 }] };
    expect(issuesFor(columns)).toEqual([]);
  });

  it("only takes a wall-wash layout where there is a wall washer", () => {
    const file = detailedFile();
    file.photometry[0].distribution = "spot";
    expect(issuesFor(file)).toEqual(["wallWash belongs to wall-wash rows", "wallWash needs a wall-wash row in the family"]);
    const empty = detailedFile();
    empty.photometry[0].wallWash = { source: cited };
    expect(issuesFor(empty)).toContain("give a setback, a spacing or a tilt");
  });

  it("only takes a greatest length for a version that isn't made as long as the others", () => {
    const file = detailedFile();
    file.photometry[0].maxLengthIn = { value: 72, source: cited };
    const wrong = ["maxLengthIn is for a row that isn't made as long as the family's linear.maxLengthIn"];
    expect(issuesFor(file)).toEqual(wrong);
    file.families[0].specs = { ...(file.families[0].specs as object), "linear.maxLengthIn": { value: 96, unit: "in", source: cited } };
    expect(issuesFor(file)).toEqual([]);
    file.photometry[0].maxLengthIn = { value: 96, source: cited };
    expect(issuesFor(file)).toEqual(wrong);
  });

  it("counts the cells of a bar where its length is given", () => {
    const file = detailedFile();
    file.photometry[0].cellCount = 8;
    expect(issuesFor(file)).toEqual(["cellCount goes with lengthIn; one number for the whole family is optics.cellCount"]);
    file.photometry[0].lengthIn = 5.875;
    expect(issuesFor(file)).toEqual([]);
  });

  it("wants a length of strip for each diameter of a ring, or for none", () => {
    const file = detailedFile();
    const { specs } = file.families[0];
    const withSpecs = (more: object) => {
      file.families[0].specs = { ...(specs as object), ...more };
      return issuesFor(file);
    };
    const rings = { "physical.ringDiametersIn": { value: [24, 36], unit: "in", source: cited } };
    const strips = (value: number[]) => ({ "linear.ringStripLengthsFt": { value, unit: "ft", source: cited } });
    const wrong = ["linear.ringStripLengthsFt needs one length for each of physical.ringDiametersIn"];
    expect(withSpecs(rings)).toEqual([]);
    expect(withSpecs({ ...rings, ...strips([7, 10]) })).toEqual([]);
    expect(withSpecs({ ...rings, ...strips([7]) })).toEqual(wrong);
    expect(withSpecs(strips([7]))).toEqual(wrong);
  });

  it("won't rule out what the row itself is", () => {
    const file = detailedFile();
    file.photometry[0].notOfferedIn = { colorModes: ["static-white"], cctK: [3000], source: cited };
    expect(issuesFor(file)).toEqual(['notOfferedIn rules out the row\'s own "static-white"', "notOfferedIn rules out the row's own 3000 K"]);
    file.photometry[0].notOfferedIn = { source: cited };
    expect(issuesFor(file)).toContain("name the color modes or color temperatures it isn't offered in");
  });
});
