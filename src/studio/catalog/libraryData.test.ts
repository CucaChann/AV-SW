/**
 * What the makers' sheets print, seen through the studio. Each test holds a
 * mistake somebody could order from: a number, a code or a dimming type that
 * belongs to another version.
 */
import { describe, expect, it } from "vitest";
import { bundledLibrary } from "../../library/load";
import { lightOutput } from "../../library/query";
import { defaultChoice } from "../model/operations";
import { inches } from "../model/units";
import { resolveProduct } from "./resolve";
import type { LightOption } from "./types";
import { studioCatalog } from ".";

const library = bundledLibrary();
const catalog = studioCatalog();

const rowsOf = (familyId: string) => library.photometry.filter((row) => row.familyId === familyId);

/** A version as the schedule sees it, in the color temperature somebody chose. */
const chosen = (familyId: string, optionId: string, cctK = 3000) =>
  resolveProduct(catalog, { ...defaultChoice(catalog.get(familyId)!), optionId, cctK });

/** Every version of a line, all its light sources included. */
const versionsOf = (libraryId: string) => catalog.families.filter((light) => light.libraryId === libraryId).flatMap((light) => light.options);

const borrows = ({ assumptions = [] }: LightOption) => assumptions.some((note) => note.startsWith("The library has no output for this light source yet"));

it("names the supply of every fixture that runs from low voltage", () => {
  const low = library.families.filter((family) => /^(?:24|48) V/.test(String(family.specs["electrical.inputVoltage"]?.value)) && family.category !== "lighting.linear");
  expect(low.length).toBeGreaterThan(1);
  for (const family of low) for (const option of versionsOf(family.id)) expect(option.supply, option.id).toBeDefined();
});

describe("DMF", () => {
  const recessed = ["dmf-x-series-downlight", "dmf-x-series-adjustable", "dmf-m-series-downlight", "dmf-m-series-adjustable"];

  it("has the printed numbers of every module, warm dim and tunable white included", () => {
    for (const familyId of recessed) {
      expect(versionsOf(familyId).filter(borrows), familyId).toEqual([]);
      for (const row of rowsOf(familyId)) {
        expect(lightOutput(library, row).basis, row.id).toBe("printed");
        expect(row, row.id).toMatchObject({ cctK: 3000, cri: 93, centerBeamCd: expect.any(Number) });
      }
    }
    const numbers = (id: string) => {
      const row = library.photometry.find((item) => item.id === id)!;
      return [row.lumens, row.centerBeamCd, row.inputPowerW];
    };
    expect(numbers("dmf-x-dl-1000lm-spot-tunable-t2")).toEqual([991, 2422, 14.5]);
    expect(numbers("dmf-x-adj-750lm-flood-tunable-t1")).toEqual([546, 1148, 12.5]);
    expect(numbers("dmf-m-dl-1000lm-wide-flood-warm-dim")).toEqual([826, 848, 12.5]);
    expect(numbers("dmf-m-adj-750lm-flood-tunable-t2")).toEqual([841, 1175, 12.5]);
  });

  it("takes DALI-2 only in the modules that are made with it", () => {
    const dali = (familyId: string) =>
      new Set(
        catalog
          .get(familyId)!
          .options.filter((option) => chosen(familyId, option.id).family.controls.includes("dali"))
          .map((option) => option.label.split(" ").slice(0, 2).join(" ")),
      );
    expect(dali("dmf-x-series-downlight")).toEqual(new Set(["1250 lm"]));
    expect(dali("dmf-x-series-wall-wash")).toEqual(new Set(["1250 lm"]));
    expect(dali("dmf-x-series-adjustable")).toEqual(new Set(["1000 lm"]));
    expect(dali("dmf-m-series-downlight")).toEqual(new Set(["1250 lm"]));
    expect(dali("dmf-m-series-wall-wash")).toEqual(new Set(["1250 lm"]));
    expect(dali("dmf-m-series-adjustable")).toEqual(new Set(["1000 lm"]));
    for (const light of catalog.families.filter((item) => item.brand === "DMF" && item.colorMode === "tunable")) {
      expect(light.controls, light.id).toEqual(["dali"]);
    }
  });

  it("gives less light in 2400 K, and none where the sheet doesn't offer it", () => {
    expect(chosen("dmf-m-series-downlight", "dmf-m-dl-1000lm-flood", 2400).lumens).toBeCloseTo(939 * 0.8, 6);
    expect(chosen("dmf-x-series-adjustable", "dmf-x-adj-1000lm-flood", 2400).lumens).toBeCloseTo(978 * 0.9, 6);
    expect(chosen("dmf-x-series-wall-wash", "dmf-x-ww-1000lm-wide-flood", 2700).lumens).toBeCloseTo(918.6 * 0.93, 6);
    expect(chosen("dmf-x-series-adjustable", "dmf-x-adj-500lm-ultra-narrow-spot").family.cctOptions).toEqual([2700, 3000, 3500, 4000]);
    expect(chosen("dmf-m-series-downlight", "dmf-m-dl-1500lm-flood").family.cctOptions).toEqual([2700, 3000, 3500, 4000]);
  });

  it("names every module, and leaves the letter for the dimming to whoever knows the zone", () => {
    const color = (label: string) => (/warm dim/.test(label) ? "3W" : /4000K-1800K/.test(label) ? "T1" : /6500K-2700K/.test(label) ? "T2" : "30");
    for (const familyId of [...recessed, "dmf-x-series-wall-wash", "dmf-m-series-wall-wash"]) {
      for (const row of rowsOf(familyId)) {
        const [, hundreds, light] = /^(?:XM[AD]|DRD[24]M)(\d\d)9(\d\d|3W|T[12])(?:UN|NS|SP|FL|WF|LS|GA)$/.exec(row.packageCode!)!;
        expect([Number(hundreds), light], row.id).toEqual([Math.floor(parseInt(row.label) / 100), color(row.label)]);
        expect(row.orderCode, row.id).toBeUndefined();
      }
      const notes = catalog.get(familyId)!.options[0].orderingNotes?.map((note) => note.text).join(". ");
      expect(notes, familyId).toMatch(/each has its own code.*27 for 2700 K.*D for DALI-2/);
    }
    // The same module is a downlight until it gets this trim.
    expect(chosen("dmf-x-series-wall-wash", "dmf-x-ww-1000lm-wide-flood").option).toMatchObject({
      packageCode: chosen("dmf-x-series-downlight", "dmf-x-dl-1000lm-wide-flood").option.packageCode,
      orderingNotes: expect.arrayContaining([expect.objectContaining({ text: "The trim makes it a wall washer. Its code starts with X2TRDW" })]),
    });
  });
});

describe("PureEdge", () => {
  const rows = library.photometry.filter((row) => row.id.startsWith("pureedge-"));

  it("names the package of every version, and no IES file or package as an order code", () => {
    for (const row of rows) expect([row.packageCode, row.orderCode], row.id).toEqual([expect.any(String), undefined]);
    // Every zoom setting is the same head.
    const zoom = rows.filter((row) => row.id.startsWith("pureedge-mt48-pop-zoom-"));
    expect(new Set(zoom.map((row) => row.packageCode))).toEqual(new Set(["MT48-POZ-15W-NSFL"]));
    for (const row of rows) {
      const [howToOrder] = library.families.find((family) => family.id === row.familyId)!.orderingNotes!;
      expect(howToOrder.text, row.familyId).toMatch(/^The full code adds .*, for example \S+$/);
    }
  });

  it("follows the printed lumens from color to color", () => {
    const perFoot = (familyId: string, optionId: string, cctK: number) => chosen(familyId, optionId, cctK).option.lumensPerFt;
    expect(perFoot("pureedge-truline-5a", "pureedge-tl5a-7wdc-30k", 2400)).toBeCloseTo(509, 6);
    expect(perFoot("pureedge-truline-5a", "pureedge-tl5a-2wdc-27k", 4000)).toBeCloseTo(227, 6);
    expect(perFoot("pureedge-reveal-cove", "pureedge-reveal-cove-10wdc-30k", 3500)).toBeCloseTo(638, 6);
    const lumens = (familyId: string, optionId: string, cctK: number) => chosen(familyId, optionId, cctK).lumens;
    expect(lumens("pureedge-mt48-pico", "pureedge-mt48-pico-24-30k", 3500)).toBeCloseTo(1107, 6);
    expect(lumens("pureedge-mt48-pico-zoom", "pureedge-mt48-pico-zoom-50-30k", 4000)).toBeCloseTo(908, 6);
    expect(lumens("pureedge-mt48-pop", "pureedge-mt48-pop-50-30k", 2700)).toBeCloseTo(1790, 6);
    expect(lumens("pureedge-mt48-pop", "pureedge-mt48-pop-zoom-50-30k", 4000)).toBeCloseTo(1285, 6);
  });

  it("has the printed lumens of the light bars with a louver", () => {
    const numbers = (id: string) => {
      const row = library.photometry.find((item) => item.id === id)!;
      return [lightOutput(library, row).basis, row.lumens, row.cri];
    };
    expect(numbers("pureedge-mt48-lbl-6w12-30k")).toEqual(["printed", 129, 90]);
    expect(numbers("pureedge-mt48-lbl-11w24-30k")).toEqual(["printed", 258, 90]);
    expect(numbers("pureedge-mt48-lbh-6w12-30k")).toEqual(["printed", 168, 90]);
    expect(numbers("pureedge-mt48-lbh-11w24-30k")).toEqual(["printed", 336, 90]);
  });

  it("says what a track head needs besides itself", () => {
    for (const familyId of ["pureedge-mt48-pico", "pureedge-mt48-pico-zoom", "pureedge-mt48-pop", "pureedge-mt48-bar-wall-wash"]) {
      for (const option of versionsOf(familyId)) {
        expect(option.supply, option.id).toMatchObject({ text: "48 V DC remote power supply, sold separately", voltageV: 48 });
        expect(option.orderingNotes?.map((note) => note.text), option.id).toContain("Order the MicroTrack and its power feed too; each has its own code");
      }
    }
  });

  it("places wall washers the way the sheets say", () => {
    const [bar] = versionsOf("pureedge-mt48-bar-wall-wash");
    expect(bar).toMatchObject({ aims: false, wallWash: { setback: inches(20), spacing: inches(16) } });
    const [plasterIn] = versionsOf("pureedge-reveal-wall-wash-2");
    expect(plasterIn.wallWash).toMatchObject({ setback: inches(24) });
  });
});

describe("Modular", () => {
  it("puts each Minude article on the dimming it is made for", () => {
    const minude = "modular-minude-track-48v-adjustable-45";
    const controls = Object.fromEntries(versionsOf(minude).map(({ id, orderCode }) => [orderCode, chosen(minude, id).family.controls]));
    expect(controls).toEqual({ "11460184": ["dali"], "11460341": ["dali"], "11460232": ["0-10v"], "13711232": ["0-10v"] });
  });

  it("names the driver for every LED that comes without one", () => {
    for (const familyId of ["modular-smart-kup-recessed-adjustable-3-2", "modular-smart-lotis-asy-recessed-48"]) {
      for (const option of versionsOf(familyId)) {
        expect(option.supply?.text, option.id).toMatch(/^Constant-current driver, \d+ mA, [\d.]+ to [\d.]+ V$/);
        const current = /\d+ mA/.exec(option.label)?.[0];
        if (current) expect(option.supply?.text, option.id).toContain(` ${current},`);
        expect(option.orderingNotes?.map((note) => note.text), option.id).toContain("The watts are for the LED alone. The driver adds its own loss");
      }
    }
    for (const familyId of ["modular-minude-track-48v-adjustable-45", "modular-pista-linear-spots-track-48v"]) {
      for (const option of versionsOf(familyId)) expect(option.supply?.voltageV, option.id).toBe(48);
    }
  });
});

describe("Delta Light", () => {
  const nime = "delta-light-nime-ii-trimless";

  it("offers DALI only on the Nime output that has it", () => {
    for (const { id, watts } of versionsOf(nime)) {
      expect(chosen(nime, id).family.controls.includes("dali"), id).toBe(watts === 10);
    }
  });

  it("follows the printed lumens to 3500 K", () => {
    const lumens = (familyId: string, optionId: string) => chosen(familyId, optionId, 3500).lumens;
    expect(lumens("delta-light-spy-39", "delta-light-spy-39-ms-20-7w-3000k")).toBeCloseTo(681, 6);
    expect(lumens("delta-light-spy-39", "delta-light-spy-39-md-40-10w-2700k")).toBeCloseTo(914, 6);
    expect(lumens("delta-light-artuur", "delta-light-artuur-r-dn-ls-50x105-3000k")).toBeCloseTo(633, 6);
    expect(lumens("delta-light-artuur", "delta-light-artuur-s-ww-3000k")).toBeCloseTo(917, 6);
    // The Nime prints the same lumens for every color.
    const { option, assumptions } = chosen(nime, `${nime}-md-35-10w`, 2700);
    expect(option.lumens).toBe(420);
    expect(assumptions).toContain("Lumens at 2700 K are worked out from the ones at 3000 K with the maker's table");
  });

  it("names the output of the US versions, and shows the sheet's example code as an example", () => {
    for (const familyId of [nime, "delta-light-spy-39", "delta-light-artuur"]) {
      for (const option of versionsOf(familyId)) {
        expect([option.orderCode, option.packageCode], option.id).toEqual([undefined, expect.any(String)]);
        expect(option.orderingNotes?.[0].text, option.id).toMatch(/^The full code adds .* for example \S+$/);
      }
    }
    const { option } = chosen("delta-light-spy-39", "delta-light-spy-39-ms-20-10w-3000k");
    expect(option.packageCode).toBe("HP30MSA");
    expect(option.orderingNotes?.[0].text).toMatch(/for example SPY39-HP30MSA-/);
  });

  it("says that the Nime II Wallwash needs a driver and may not be sold in the US", () => {
    for (const option of versionsOf("delta-light-nime-ii-wallwash")) {
      expect(option.supply?.text).toBe("Constant-current driver, 350 to 700 mA, sold separately");
      expect(option.orderingNotes?.[0]).toMatchObject({ text: expect.stringMatching(/international catalog/), warning: true });
    }
  });

  it("keeps the 220-240 V Boxy R to the colors it is made in", () => {
    const colors = (optionId: string) => chosen("delta-light-boxy-r", optionId).family.cctOptions;
    expect(colors("delta-light-boxy-r-40-6-9w-3000k")).toEqual([2700, 3000]);
    expect(colors("delta-light-boxy-r-33-9-9w-3000k")).toEqual([2700, 3000, 3500]);
  });
});

describe("QTL", () => {
  const rows = library.photometry.filter((row) => row.familyId.startsWith("qtl-"));
  // The pendants among them aren't in the studio, so their notes are only in the library.
  const placed = new Set(rows.filter((row) => versionsOf(row.familyId).length > 0));
  const notesOf = (familyId: string, optionId: string) => versionsOf(familyId).find((option) => option.id === optionId)?.orderingNotes?.map((note) => note.text) ?? [];
  const notesFor = (row: (typeof rows)[number]) => (placed.has(row) ? notesOf(row.familyId, row.id) : (row.orderingNotes?.map((note) => note.text) ?? []));

  it("says so when the test report measured other watts than the sheet sells", () => {
    // "All data has +/- 5% tolerance" on every sheet.
    const off = rows.filter((row) => {
      const measured = /Power: ([\d.]+) W\/ft/.exec(row.source.excerpt ?? "")?.[1];
      return measured !== undefined && Math.abs(Number(measured) / row.wattsPerFt! - 1) > 0.0501;
    });
    expect(off).toHaveLength(221);
    for (const row of off) {
      const measured = /Power: ([\d.]+) W\/ft/.exec(row.source.excerpt!)![1];
      const note = row.orderingNotes?.find((item) => item.text.includes(`the test report measured ${measured} W/ft`));
      // The row cites the report, so the note cites the sheet that sells it with other watts.
      expect(note?.source, row.id).toMatchObject({ sourceId: expect.stringMatching(/-spec$/), excerpt: expect.stringMatching(/\d ?W/) });
      const sold = /(?:Sold as|The code says) ([\d.]+)/.exec(note!.text)![1];
      expect(Number(sold), row.id).toBe(row.wattsPerFt);
    }
  });

  it("follows the tested lumens from color to color", () => {
    const at = (familyId: string, optionId: string, cctK: number) => {
      const { option } = chosen(familyId, optionId, cctK);
      return [option.lumensPerFt, option.cri];
    };
    expect(at("qtl-qcap-kurv", "qtl-qcap-kurv-1-5w-etl", 2700)).toEqual([expect.closeTo(103, 6), 97]);
    expect(at("qtl-qcap-kurv", "qtl-qcap-kurv-6he-etl", 4000)).toEqual([expect.closeTo(445, 6), 97.1]);
    expect(at("qtl-qcap-wala", "qtl-qcap-wala-4w-ecl", 2400)).toEqual([expect.closeTo(259, 6), 92.8]);
    expect(at("qtl-pop-flat-01", "qtl-pop-flat-01-4w-df", 2700)).toEqual([expect.closeTo(171, 6), 97.6]);
    // The strips have a row for 3000 K and one for 2700 K; both know the other colors.
    expect(at("qtl-sw24", "qtl-sw24-1-5w-30k", 2700)).toEqual([163, 96.8]);
    expect(at("qtl-sw24", "qtl-sw24-5w-27k", 2200)).toEqual([expect.closeTo(380, 6), 95.6]);
    // QUOVA prints one multiplier per color for all of its outputs.
    expect(at("qtl-quova-standalone", "qtl-quova-standalone-6he-24deg", 2700)).toEqual([expect.closeTo(571 * 0.99, 6), 95]);
  });

  it("lets a profile follow the strip inside it, and says what a dark finish costs in light", () => {
    // Static white only: the guide has no value for the warm dim and tunable strips, and doesn't list VERS-DROP (10)
    // or the louvers of VERS-NANO-LOUVER (11). OPTI and the encapsulated ESSENTIALS stray further; their families say so.
    // The suspended VERS profiles repeat these rows; the next test holds them to it.
    const profiles = rows.filter((row) => row.colorMode === "static-white" && /^(VERS-0\d-(?!SK)|AK1|TH1|VV1|LL2|TO1|FL1|LT1|WE1)/.test(row.orderCode!));
    expect(profiles).toHaveLength(264);
    // QTL's guide: "Bare LED Lumens x Extrusion Finish/Lens Value = Delivered Lumens", give or take 5%.
    const off = profiles.filter((row) => {
      const note = row.orderingNotes?.find((item) => item.text.startsWith("The lumens are for the satin finish"));
      const [satin, black] = /([\d.]+) ([\d.]+) (?:[\d.]+|N\/A)$/.exec(note?.source.excerpt ?? "")!.slice(1).map(Number);
      const less = Math.round(100 * (1 - black / satin));
      expect(note?.text, row.id).toMatch(less ? new RegExp(`gives? ${less}% less light$`) : /give the same light$/);
      const strip = row.outputByCct!.values.find((entry) => entry.cctK === row.cctK)!.value;
      return Math.abs(row.lumensPerFt! / (strip * satin) - 1) > 0.05;
    });
    // These were tested up to 11% away from the guide; their families say so.
    expect(off.map((row) => row.id).sort()).toEqual([
      "qtl-thin-flat-01-1-5he-df",
      "qtl-thin-flat-01-1-5he-fr",
      "qtl-thin-flat-01-1-5he-pr",
      "qtl-thin-flat-01-3he-df",
      "qtl-thin-flat-01-3he-fr",
      "qtl-thin-flat-01-3he-pr",
      "qtl-vers-asymmetric-09-9he-asym",
      "qtl-vers-encapsulated-06-1-5he-cl",
      "qtl-vers-encapsulated-06-1-5he-tl",
      "qtl-vers-encapsulated-06-1-5w-cl",
      "qtl-vers-encapsulated-06-1-5w-tl",
      "qtl-vers-encapsulated-06-3he-cl",
      "qtl-vers-encapsulated-06-3he-tl",
      "qtl-vers-encapsulated-06-3w-cl",
      "qtl-vers-encapsulated-06-4w-tl",
      "qtl-vers-grazer-04-1-5he-25d",
      "qtl-vers-grazer-04-9he-25d",
      "qtl-vers-insert-08-1-5he-bat",
      "qtl-vers-insert-08-9he-bat",
      "qtl-vers-insert-08-9he-gc",
      "qtl-vers-louver-07-1-5w-df",
      "qtl-vers-louver-07-3w-df",
      "qtl-vers-louver-07-4w-df",
      "qtl-vers-louver-07-5w-df",
      "qtl-vers-optics-05-1-5he-40d",
      "qtl-vers-optics-05-9he-40d",
      "qtl-vers-proud-01-9he-df",
    ]);

    const at = (familyId: string, optionId: string, cctK: number) => {
      const { option } = chosen(familyId, optionId, cctK);
      return [option.lumensPerFt, option.cri];
    };
    expect(at("qtl-vers-flush-02", "qtl-vers-flush-02-3w-df", 2700)).toEqual([expect.closeTo((256 * 287) / 300, 6), 97]);
    expect(at("qtl-vers-grazer-04", "qtl-vers-grazer-04-6he-gzr", 2700)).toEqual([expect.closeTo((751 * 710) / 771, 6), 97]);
    expect(at("qtl-vers-flush-02", "qtl-vers-flush-02-3he-df", 3500)).toEqual([expect.closeTo((355 * 468) / 407, 6), 97.2]);
    expect(at("qtl-thin-flat-01", "qtl-thin-flat-01-4w-fr", 2200)).toEqual([expect.closeTo((325 * 314) / 373, 6), 95.5]);
  });

  it("gives the suspended VERS profiles, and LALO-FLAT with a button or a sensor, the light of the plain profile", () => {
    // QTL tests a lens once and prints the same lumens on both sheets, so a correction belongs in both rows.
    const light = (row: (typeof rows)[number]) => {
      const { lumensPerFt, wattsPerFt, cctK, cctRangeK, cri, beamAngleDeg, lens, distribution, outputByCct } = row;
      return { lumensPerFt, wattsPerFt, cctK, cctRangeK, cri, beamAngleDeg, lens, distribution, outputByCct };
    };
    const suspended = rows.filter((row) => row.familyId.includes("-sk-"));
    expect(new Set(suspended.map((row) => row.familyId)).size).toBe(10);
    const alone = suspended.filter((row) => {
      const twin = rows.find((other) => other.id === row.id.replace("-sk-", "-"));
      if (twin) expect(light(row), row.id).toEqual(light(twin));
      expect(row.orderCode, row.id).toMatch(/^VERS-\d\d-SK-/);
      return !twin;
    });
    // The sheet of VERS-DROP (10) prints a wrong column for 3.0 W/ft, so its polar lens has no row there.
    expect(alone.map((row) => row.id)).toEqual(["qtl-vers-drop-sk-10-3w-pr"]);
    for (const kind of ["-dimmer", "-occupancy"]) {
      const built = rows.filter((row) => row.familyId === `qtl-lalo-flat${kind}-01`);
      expect(built).toHaveLength(24);
      for (const row of built) expect(light(row), row.id).toEqual(light(rows.find((other) => other.id === row.id.replace(kind, ""))!));
    }
  });

  it("makes warm dim and tunable white from one strip with two whites, by the supply it is sold with", () => {
    const twoWhites = rows.filter((row) => row.colorMode !== "static-white" && /DW-/.test(row.orderCode!));
    expect(twoWhites.length).toBeGreaterThan(500);
    for (const row of twoWhites) {
      const [low, high] = row.cctRangeK!.split("-").map(Number);
      const light = row.colorMode === "warm-dim" ? "warm dim" : "tunable white";
      expect(notesFor(row).join(), row.id).toContain(`Needs a QTL supply made for ${light}`);
      expect(row.orderCode, row.id).toMatch(new RegExp(`-${low / 100}/${high / 100}(-|$)`));
      // Warm dim dims down from its upper color; QTL tested a tunable strip end by end.
      if (row.colorMode === "warm-dim") expect(row.cctK, row.id).toBe(high);
      else expect([low, high], row.id).toContain(row.cctK);
    }
    // The same profile, strip and lens: more light at the 3000 K end than at the 2700 K end.
    const lumens = (id: string) => rows.find((row) => row.id === id)!.lumensPerFt!;
    expect([lumens("qtl-vers-flush-02-2-5he-df-wd"), lumens("qtl-vers-flush-02-2-5he-df-tw")]).toEqual([234, 224]);
    expect(notesOf("qtl-vers-proud-01", "qtl-vers-proud-01-4he-df-tw")).toContain("Only sold for dry places (DRY)");
  });

  it("has the codes of the order tables, not the names of the tested samples", () => {
    // LUCY is still to come: QTL has published no code for it.
    const coded = rows.filter((row) => row.familyId !== "qtl-lucy");
    for (const row of coded) expect(row.orderCode, row.id).toMatch(/^(?!.*(-ST$|-ST-|°))\S+$/);
    const code = (id: string) => rows.find((row) => row.id === id)!.orderCode;
    expect(code("qtl-vers-flush-02-1-5w-df")).toBe("VERS-02-SW-1.5-30-DRY-DF-N/A");
    expect(code("qtl-alta-flat-01-4w-fr")).toBe("ALTA-01-SW-4.0-30-DRY-FR");
    expect(code("qtl-arka-flat-01-1-5w-df")).toBe("AK1SW-1.5-30-DRY-STD-DF");
    expect(code("qtl-quova-standalone-9he-24deg")).toBe("QV-P-STAND-SW-9.0HE-30-DRY-ASYM-N/A");
    // The sheets of the Q-WAY handrail lights print no complete code.
    for (const id of new Set(coded.map((row) => row.familyId).filter((family) => !family.startsWith("qtl-q-way-")))) {
      const [fullCode] = library.families.find((family) => family.id === id)!.orderingNotes!;
      expect(fullCode.text, id).toMatch(/^The full code adds .*, for example \S+$/);
      expect(fullCode.source.excerpt, id).toBe(`Sample Part Number: ${fullCode.text.split(" ").pop()}`);
    }
  });

  it("warns that LUCY isn't out yet", () => {
    const spots = rows.filter((row) => row.familyId === "qtl-lucy");
    expect(spots.map((row) => [row.beamAngleDeg, row.lumens])).toEqual([[20, 1005], [30, 1199], [40, 1210], [50, 1165], [60, 902]]);
    for (const row of spots) {
      expect(row.orderCode, row.id).toBeUndefined();
      const warnings = chosen("qtl-lucy", row.id).option.orderingNotes?.filter((note) => note.warning);
      expect(warnings?.map((note) => note.text), row.id).toEqual([expect.stringMatching(/^QTL's site says LUCY is coming soon/)]);
    }
  });

  it("names the places a version isn't sold or allowed for", () => {
    const closetLimit = (row: (typeof rows)[number]) => {
      const note = notesFor(row).find((text) => text.startsWith("Not for the storage area of a clothes closet"));
      return note && Number(/up to ([\d.]+) W\/ft there$/.exec(note)![1]);
    };
    const limits = new Map(rows.flatMap((row) => { const limit = closetLimit(row); return limit ? [[row.familyId, limit] as const] : []; }));
    expect(new Set(limits.values())).toEqual(new Set([2, 4]));
    for (const row of rows) {
      const notes = notesFor(row);
      if (/-9\.0HE-/.test(row.orderCode!) && row.familyId.includes("-vers-")) expect(notes, row.id).toContain("Only sold for dry places (DRY)");
      // Where a sheet prints the limit for closets, every version above it says so, and no other.
      const limit = limits.get(row.familyId);
      if (limit === undefined) continue;
      expect(closetLimit(row), row.id).toBe(row.wattsPerFt! > limit ? limit : undefined);
      // The sheets for two whites of these series leave closets out.
      if (row.colorMode !== "static-white" && row.wattsPerFt! <= limit && /^(VERS|OPTI|OP1|OP2|ALTA|ATOM|POP|SLITE|KICKER|TILT)/.test(row.orderCode!)) {
        expect(notes, row.id).toContain("Only the static white sheet rates this profile for clothes closets. Ask QTL before you put this version in the storage area of one");
      }
    }
    expect(notesOf("qtl-alta-flat-01", "qtl-alta-flat-01-4w-df")).toContain("Not for the storage area of a clothes closet. QTL allows up to 2.0 W/ft there");
    expect(notesOf("qtl-vers-flush-02", "qtl-vers-flush-02-5w-df")).toContain("Not for the storage area of a clothes closet. QTL allows up to 4.0 W/ft there");
    expect(notesOf("qtl-thin-flat-01", "qtl-thin-flat-01-3he-df")).toContain("Not sold for wet places (WET)");
    expect(notesOf("qtl-qcap-kurv", "qtl-qcap-kurv-3w-etl").join()).toMatch(/\(WSC\), which is only for indirect coves/);
  });

  it("says how hot a place may get where the strongest strips go", () => {
    const limitOf = (row: (typeof rows)[number]) => {
      const note = row.orderingNotes?.find((item) => item.text.startsWith("Only for places up to "));
      const limit = note && /^Only for places up to (\d+) °F/.exec(note.text)![1];
      if (limit) expect(note.source.excerpt, row.id).toMatch(new RegExp(`\\b${limit}(°F)?$`));
      return limit && Number(limit);
    };
    // The sheets of QUOVA, PERI and BOOM and of OPTI's double row print no such table.
    const strongest = rows.filter((row) => /[-/]9\.0/.test(row.orderCode ?? "") && !/^(QV-|PERI-|BOOM01-|OP1SWDR-)/.test(row.orderCode!));
    expect(strongest).toHaveLength(86);
    for (const row of strongest) expect([85, 95, 100, 105], row.id).toContain(limitOf(row));
    // Encapsulated profiles reach the same heat at 5 or 6 W/ft.
    const light = (id: string) => limitOf(rows.find((row) => row.id === id)!);
    expect([light("qtl-embd-encapsulated-03-5w-tl"), light("qtl-vers-encapsulated-06-6he-cl"), light("qtl-vers-encapsulated-06-3w-cl")]).toEqual([95, 105, undefined]);
    // A DALI or DMX supply drives a strip with two whites with twice the watts.
    expect(notesOf("qtl-flur-flat-01", "qtl-flur-flat-01-4he-df-tw")).toContain("With a DALI or DMX supply it is only for places up to 100 °F");
  });
});

describe("Lutron", () => {
  const rows = library.photometry.filter((row) => row.familyId.startsWith("lutron-"));
  const version = (row: { familyId: string; id: string }) => versionsOf(row.familyId).find((option) => option.id === row.id)!;
  const notesOf = (familyId: string, id: string) => version({ familyId, id }).orderingNotes?.map((note) => note.text) ?? [];

  it("sets a wall washer out by its own placement guide", () => {
    const washers = rows.filter((row) => row.distribution === "wall-wash");
    expect(washers).toHaveLength(12);
    for (const row of washers) {
      const { wallWash } = version(row);
      expect(wallWash, row.id).toMatchObject({ setback: inches(36), spacing: inches(36) });
      expect(wallWash?.citation.excerpt, row.id).toMatch(/^PLACEMENT GUIDE FOR MULTIPLE/);
    }
  });

  it("says what to order with the LED module of a remodel light", () => {
    for (const familyId of ["lutron-ketra-d2r", "lutron-rania-d2r"]) {
      for (const option of versionsOf(familyId)) {
        expect(option.supply?.text, option.id).toBe("Lutron power supply D2R-PS-120 for 120 V, one for each light");
        expect(option.orderingNotes?.[0].text, option.id).toBe("The code is for the LED module. Order the ceiling mount and the trim too; each has its own code");
        expect(option.orderingNotes?.filter((note) => note.warning).map((note) => note.text), option.id).toEqual([
          expect.stringMatching(/^Not IC rated: keep all insulation in the ceiling 8 in \(203 mm\) away/),
        ]);
      }
    }
  });

  it("names the output and leaves the sheet's example code to a note", () => {
    const parts = (familyId: string) => rows.filter((row) => row.familyId === familyId);
    for (const familyId of ["lutron-ketra-d2", "lutron-ketra-d3", "lutron-rania-d2"]) {
      for (const row of parts(familyId)) {
        expect(row.orderCode, row.id).toBeUndefined();
        const [, watts, beam] = /^(\d\d)GT(\d\d[LH]|WWW?)$/.exec(row.packageCode!)!;
        expect(Number(watts), row.id).toBe(row.inputPowerW);
        if (row.distribution !== "wall-wash") expect(beam, row.id).toBe(`${row.beamAngleDeg}${row.label.includes("low glare") ? "L" : "H"}`);
      }
    }
    for (const row of parts("lutron-ketra-g2-linear")) {
      expect(row.orderCode, row.id).toBeUndefined();
      expect(Number(/^(\d\d)GT(GR|W?FL|NFL)$/.exec(row.packageCode!)![1]) * 100, row.id).toBe(row.lumensPerFt);
    }
    for (const row of parts("lutron-ketra-ls0-lightbar-slim")) {
      expect(row.orderCode, row.id).toBeUndefined();
      expect(Number(/^(UL|HO|LR)(\d+)$/.exec(row.packageCode!)![2]), row.id).toBe(row.lumensPerFt);
    }
    // The example is the 15° low glare one, whatever beam the note stands at.
    expect(notesOf("lutron-ketra-d2", "lutron-ketra-d2-fixed-40-low-glare")).toContain(
      "The full housing code adds system, shape, ceiling and voltage, for example HW-D2FSFXSQFN18GT15L11IXXXX for 15° low glare",
    );
  });

  it("names the parts a tape light can't do without", () => {
    const bare = notesOf("lutron-lumaris-tape-tunable-white", "lutron-lumaris-tape-tunable-white-bare").join(". ");
    for (const part of ["controller", "power interface", "LU-CK1-TW", "LU-WK1-TW"]) expect(bare).toContain(part);
    const color = notesOf("lutron-lumaris-tape-rgb-tunable-white", "lutron-lumaris-tape-rgb-tunable-white-bare").join(". ");
    for (const part of ["multi-channel wireless controller", "power interface", "LU-CK1-6W", "LU-WK1-6W"]) expect(color).toContain(part);
    for (const profile of ["sr1", "sr2", "sr3", "45s", "45t", "rr1", "mi1"]) {
      const optionId = `lutron-lumaris-tape-tunable-white-${profile}`;
      expect(notesOf("lutron-lumaris-tape-tunable-white", optionId).join(), optionId).toContain(`LU-${profile.toUpperCase()}-K`);
    }
    expect(notesOf("lutron-ketra-ls0-lightbar-slim", "lutron-ketra-ls0-lightbar-slim-long-run")).toContain("One X96 feeds up to 24 ft and 8 pieces");
  });
});
