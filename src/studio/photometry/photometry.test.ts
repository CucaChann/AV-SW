import { describe, expect, it } from "vitest";
import { cctToRgb, luminanceOf, planckianXy, rgbToCct } from "./color";
import {
  angleAtFraction,
  beamExponent,
  beamTable,
  lambertTable,
  linearOpticTable,
  measuredTable,
  omniTable,
  sampleTable,
  shadeTable,
  tableLumens,
  wallWashTable,
  type DistributionTable,
  type MeasuredBeam,
  tubeTable,
} from "./distribution";
import { candelaAt, IesError, parseIes, writeIes } from "./ies";

/** Leans 20 degrees to the front. */
const LEANING: MeasuredBeam = { peakDeg: 20, peakCdPerLumen: 1, half: [22, 24], tenth: [45, 44], sideHalf: 30, sideTenth: 60 };

describe("light color", () => {
  it("matches published black-body chromaticities", () => {
    // CIE 15 Planckian locus points.
    const known: Array<[number, number, number]> = [
      [2700, 0.4599, 0.4106],
      [4000, 0.3805, 0.3768],
      [6500, 0.3135, 0.3237],
    ];
    for (const [cct, x, y] of known) {
      const [px, py] = planckianXy(cct);
      expect(px).toBeCloseTo(x, 2);
      expect(py).toBeCloseTo(y, 2);
    }
  });

  it("never changes the number of lumens", () => {
    for (const cct of [1400, 1800, 2700, 3000, 4000, 6500, 10000]) {
      expect(luminanceOf(cctToRgb(cct, 3500))).toBeCloseTo(1, 5);
    }
  });

  it("is neutral at the camera's white balance, warm below it and cool above it", () => {
    const neutral = cctToRgb(3000, 3000);
    expect(Math.max(...neutral) - Math.min(...neutral)).toBeLessThan(0.02);
    const warm = cctToRgb(2700, 4000);
    expect(warm[0]).toBeGreaterThan(warm[2]);
    const cool = cctToRgb(6500, 4000);
    expect(cool[2]).toBeGreaterThan(cool[0]);
  });
});

describe("color temperature of a color", () => {
  it("finds back the lamp a white came from", () => {
    for (const cct of [2000, 2200, 2700, 3000, 3500, 4000, 5000, 6500]) {
      expect(Math.abs(rgbToCct(cctToRgb(cct)) / cct - 1)).toBeLessThan(0.01);
    }
  });

  it("reads light bounced off wood as warmer than the lamp", () => {
    const lamp = cctToRgb(3000);
    expect(rgbToCct([lamp[0] * 0.5, lamp[1] * 0.33, lamp[2] * 0.19])).toBeLessThan(2500);
    expect(rgbToCct([0, 0, 0])).toBe(6504);
  });
});

describe("beam shapes", () => {
  it("all carry exactly one lumen", () => {
    const tables = [
      beamTable({ beamDeg: 10 }),
      beamTable({ beamDeg: 40 }),
      beamTable({ beamDeg: 120 }),
      wallWashTable(),
      lambertTable(),
      linearOpticTable(30, 20),
      measuredTable(LEANING),
      measuredTable(LEANING, true),
      omniTable(),
      shadeTable(),
      tubeTable(),
    ];
    for (const table of tables) expect(tableLumens(table)).toBeCloseTo(1, 3);
  });

  it("lets a tube shine to all sides, and not at all along itself", () => {
    const table = tubeTable();
    const rad = Math.PI / 180;
    // For a body that is equally bright from everywhere, what counts is how much of it can be seen.
    const most = 1 / Math.PI ** 2;
    for (const c of [90, 270]) for (const g of [0, 40, 90, 140, 180]) expect(sampleTable(table, g * rad, c * rad), `${c} ${g}`).toBeCloseTo(most, 3);
    for (const c of [0, 180]) for (const g of [0, 30, 60, 90, 150]) expect(sampleTable(table, g * rad, c * rad), `${c} ${g}`).toBeCloseTo(most * Math.abs(Math.cos(g * rad)), 3);
  });

  it("reproduces the published beam angle", () => {
    for (const beamDeg of [10, 15, 25, 40, 60, 90]) {
      expect(angleAtFraction(beamTable({ beamDeg }), 0.5)!).toBeCloseTo(beamDeg, 0);
    }
  });

  it("uses a published field angle when there is one", () => {
    const table = beamTable({ beamDeg: 30, fieldDeg: 50 });
    expect(angleAtFraction(table, 0.5)!).toBeCloseTo(30, 0);
    expect(Math.abs(angleAtFraction(table, 0.1)! - 50)).toBeLessThan(1);
  });

  it("keeps a narrow lens narrow along the whole run", () => {
    const lens = linearOpticTable(10);
    const measured = measuredTable({ peakDeg: 0, peakCdPerLumen: 5.5, half: [5, 5], tenth: [9.2, 9.2], sideHalf: 30, sideTenth: 50 }, true);
    for (const table of [lens, measured]) {
      for (const along of [0, 30, 55]) {
        /** Share of the light in the middle of the blade, `across` degrees to its side. */
        const beside = (across: number) => {
          const [a, x] = [(along * Math.PI) / 180, (across * Math.PI) / 180];
          return sampleTable(table, Math.acos(Math.cos(x) * Math.cos(a)), Math.atan2(Math.sin(x) * Math.cos(a), Math.sin(a))) / sampleTable(table, a, 0);
        };
        expect(Math.abs(beside(5) - 0.5)).toBeLessThan(0.03);
        // Twice as far out a sixteenth is left. Coarse planes smear this out along the run.
        expect(Math.abs(beside(10) - 0.0625)).toBeLessThan(0.015);
      }
    }
  });

  it("fits center-beam candela to the published lumens", () => {
    const table = beamTable({ beamDeg: 25, centerBeamCd: 3800, lumens: 900 });
    expect(table.cdPerLumen[0] * 900).toBeCloseTo(3800, -1);
    expect(angleAtFraction(table, 0.5)!).toBeCloseTo(25, 0);
    expect(beamExponent({ beamDeg: 25 })).toBe(2);
  });

  it("treats 120 degrees as a plain diffuse emitter", () => {
    const diffuse = lambertTable();
    const wide = beamTable({ beamDeg: 120 });
    for (const gamma of [0, 0.4, 0.9, 1.3]) {
      expect(sampleTable(wide, gamma, 0)).toBeCloseTo(sampleTable(diffuse, gamma, 0), 2);
    }
  });

  it("sends a wall washer's light toward the wall", () => {
    const table = wallWashTable();
    const toWall = sampleTable(table, 0.5, 0);
    const away = sampleTable(table, 0.5, Math.PI);
    expect(toWall).toBeGreaterThan(away * 4);
  });
});

describe("beams rebuilt from measured numbers", () => {
  /** Candela per lumen at a lean toward the front, in the plane of the lean. */
  const inPlane = (table: DistributionTable, degrees: number, frontDeg = 0) =>
    sampleTable(table, (Math.abs(degrees) * Math.PI) / 180, ((degrees < 0 ? frontDeg + 180 : frontDeg) * Math.PI) / 180);

  it("keeps the measured peak, half and tenth angles", () => {
    const table = measuredTable(LEANING);
    const peak = inPlane(table, 20);
    for (const [degrees, fraction] of [[-2, 0.5], [44, 0.5], [-25, 0.1], [64, 0.1]]) {
      expect(inPlane(table, degrees) / peak).toBeGreaterThan(fraction - 0.03);
      expect(inPlane(table, degrees) / peak).toBeLessThan(fraction + 0.05);
    }
  });

  it("keeps center candela true to the lumens, narrow beams included", () => {
    // 15 degree spot that spills a fifth of its light outside the beam.
    const spot: MeasuredBeam = { peakDeg: 0, peakCdPerLumen: 7.5, half: [8.6, 8.6], tenth: [16.1, 16.1], sideHalf: 8.6, sideTenth: 16.1 };
    const table = measuredTable(spot);
    expect(Math.abs(table.cdPerLumen[0] / 7.5 - 1)).toBeLessThan(0.03);
    expect(Math.abs(angleAtFraction(table, 0.5)! - 17.2)).toBeLessThan(0.6);
    expect(table.cPlanes).toBe(1);
  });

  it("follows a plain diffuse emitter", () => {
    const table = measuredTable({ peakDeg: 0, peakCdPerLumen: 1 / Math.PI, half: [60, 60], tenth: [84.3, 84.3], sideHalf: 60, sideTenth: 84.3 });
    for (const gamma of [0, 0.5, 1, 1.3]) expect(sampleTable(table, gamma, 0)).toBeCloseTo(sampleTable(lambertTable(), gamma, 0), 2);
  });

  it("turns linear light so the lean is across the run", () => {
    const table = measuredTable(LEANING, true);
    expect(inPlane(table, 20, 90)).toBeGreaterThan(inPlane(table, -20, 90) * 4);
    // Both ends of a run look the same.
    expect(inPlane(table, 30, 0)).toBeCloseTo(inPlane(table, -30, 0), 5);
  });

  it("lights the ceiling too when a glowing body hangs", () => {
    /** Share of the lumens within so many degrees from straight down. */
    const within = (table: DistributionTable, degrees: number) => {
      const steps = 2000;
      let flux = 0;
      for (let i = 0; i < steps; i += 1) {
        const gamma = (((i + 0.5) / steps) * degrees * Math.PI) / 180;
        flux += sampleTable(table, gamma, 0) * Math.sin(gamma) * 2 * Math.PI * ((degrees * Math.PI) / 180 / steps);
      }
      return flux;
    };
    // A pendant with a glowing lower part. Its test report: 206 cd of 504 lm straight down, 18% within 30 degrees, 40% within 60, 70% below the horizon.
    const glow: MeasuredBeam = { peakDeg: 0, peakCdPerLumen: 0.421, half: [19.5, 19.5], tenth: [120, 120], sideHalf: 19.5, sideTenth: 120 };
    const hung = measuredTable(glow, false, true);
    expect(tableLumens(hung)).toBeCloseTo(1, 3);
    expect(Math.abs(sampleTable(hung, 0, 0) / 0.421 - 1)).toBeLessThan(0.03);
    for (const [degrees, share] of [[30, 0.18], [60, 0.4], [90, 0.7]]) expect(Math.abs(within(hung, degrees) - share)).toBeLessThan(0.05);
    // In a ceiling nothing goes up, and a beam stays a beam where it hangs.
    expect(within(measuredTable(glow), 90)).toBeCloseTo(1, 2);
    expect(measuredTable(LEANING, false, true)).toEqual(measuredTable(LEANING));
  });
});

/** Diffuse emitter, 1000 cd straight down: exactly 1000 pi lumens. */
function lambertIes(options: { lumens?: string; multiplier?: number; horizontal?: number[]; type?: number } = {}) {
  const vertical = Array.from({ length: 19 }, (_, i) => i * 5);
  const horizontal = options.horizontal ?? [0];
  const row = vertical.map((g) => (1000 * Math.cos((g * Math.PI) / 180)).toFixed(3)).join(" ");
  return [
    "IESNA:LM-63-2002",
    "[TEST] SAMPLE",
    "[MANUFAC] Test Lighting",
    "[MORE] of New York",
    "[LUMCAT] ABC-1",
    "TILT=NONE",
    `1 ${options.lumens ?? "-1"} ${options.multiplier ?? 1} ${vertical.length} ${horizontal.length} ${options.type ?? 1} 1 0.2 0.2 0`,
    "1 1 14.5",
    vertical.join(" "),
    horizontal.join(" "),
    ...horizontal.map(() => row),
  ].join("\r\n");
}

describe("IES files", () => {
  it("reads a symmetric file and integrates its lumens", () => {
    const file = parseIes(lambertIes());
    expect(file.keywords.MANUFAC).toBe("Test Lighting of New York");
    expect(file.keywords.LUMCAT).toBe("ABC-1");
    expect(file.inputWatts).toBe(14.5);
    expect(file.ratedLumens).toBeNull();
    expect(Math.abs(file.lumens / (1000 * Math.PI) - 1)).toBeLessThan(0.005);
    expect(file.asymmetric).toBe(false);
    expect(file.beamDeg!).toBeCloseTo(120, 0);
    expect(file.centerCandela).toBe(1000);
    expect(file.opening.width).toBeCloseTo(0.061, 3);
  });

  it("applies the candela multiplier", () => {
    expect(parseIes(lambertIes({ multiplier: 2.5 })).maxCandela).toBe(2500);
  });

  it("mirrors quarter and half files all the way around", () => {
    const vertical = [0, 45, 90];
    const build = (horizontal: number[], rows: number[][]) =>
      [
        "IESNA:LM-63-1995",
        "TILT=NONE",
        `1 -1 1 3 ${horizontal.length} 1 2 0 0 0`,
        "1 1 10",
        vertical.join(" "),
        horizontal.join(" "),
        ...rows.map((row) => row.join(" ")),
      ].join("\n");
    const quarter = parseIes(build([0, 90], [[100, 80, 0], [100, 20, 0]]));
    for (const c of [0, 180]) expect(candelaAt(quarter, 45, c)).toBeCloseTo(80);
    for (const c of [90, 270]) expect(candelaAt(quarter, 45, c)).toBeCloseTo(20);
    expect(quarter.asymmetric).toBe(false);

    const half = parseIes(build([0, 90, 180], [[100, 90, 0], [100, 40, 0], [100, 5, 0]]));
    expect(candelaAt(half, 45, 270)).toBeCloseTo(40);
    expect(candelaAt(half, 45, 315)).toBeCloseTo(candelaAt(half, 45, 45));
    // It leans toward 0 degrees, so that side becomes the front (the wall).
    expect(half.asymmetric).toBe(true);
    expect(half.frontDeg).toBeCloseTo(0, 0);
    expect(sampleTable(half.table, Math.PI / 4, 0)).toBeGreaterThan(sampleTable(half.table, Math.PI / 4, Math.PI) * 5);
  });

  it("turns a file that leans sideways so its front faces the wall", () => {
    const horizontal = [0, 90, 180, 270, 360];
    const rows = [[100, 40, 0], [100, 5, 0], [100, 40, 0], [100, 95, 0], [100, 40, 0]];
    const file = parseIes(
      ["TILT=NONE", "1 -1 1 3 5 1 2 0 0 0", "1 1 10", "0 45 90", horizontal.join(" "), ...rows.map((r) => r.join(" "))].join("\n"),
    );
    expect(file.frontDeg).toBeCloseTo(270, 0);
    const front = sampleTable(file.table, Math.PI / 4, 0);
    expect(front).toBeGreaterThan(sampleTable(file.table, Math.PI / 4, Math.PI) * 5);
  });

  /** Linear sample whose light leans, given in the maker's own directions. */
  const linearIes = (candela: (gammaDeg: number, cDeg: number) => number, width: number, length: number) => {
    const vertical = Array.from({ length: 37 }, (_, i) => i * 5);
    const horizontal = Array.from({ length: 25 }, (_, i) => i * 15);
    return [
      "IESNA:LM-63-2002",
      "TILT=NONE",
      `1 -1 1 ${vertical.length} ${horizontal.length} 1 1 ${width} ${length} 0`,
      "1 1 5",
      vertical.join(" "),
      horizontal.join(" "),
      ...horizontal.map((c) => vertical.map((g) => candela(g, c).toFixed(2)).join(" ")),
    ].join("\n");
  };
  const rad = Math.PI / 180;
  /** 300 cd toward `front`, leaning 30 degrees off straight down (or up). */
  const leaning = (front: number, up = false) => (g: number, c: number) => {
    const down = Math.cos(g * rad) * (up ? -1 : 1);
    const facing = down * Math.cos(30 * rad) + Math.sin(g * rad) * Math.cos((c - front) * rad) * Math.sin(30 * rad);
    return 300 * Math.max(0, facing) ** 8;
  };

  it("finds which way a linear sample runs, however its maker measured it", () => {
    const across = (table: DistributionTable, c: number) => sampleTable(table, 30 * rad, c * rad);
    // The lens throws toward 0, 90 or 270 in these files; the run is always across that.
    for (const front of [0, 90, 180, 270]) {
      const file = parseIes(linearIes(leaning(front), 0.1, 1));
      expect(across(file.tableAlong, 90)).toBeGreaterThan(across(file.tableAlong, 270) * 5);
      expect(across(file.tableAlong, 0)).toBeCloseTo(across(file.tableAlong, 180), 3);
      expect(file.linearBeam.peakDeg).toBeCloseTo(30, 0);
    }
    // No lean: the longer side of the opening is the run, whatever it is called.
    const oval = (along: number) => (g: number, c: number) =>
      g < 90 ? 300 * Math.cos(g * rad) * Math.exp(-(((g * Math.sin((c - along) * rad)) / 15) ** 2)) : 0;
    for (const file of [parseIes(linearIes(oval(0), 0.1, 1)), parseIes(linearIes(oval(90), 1, 0.1))]) {
      expect(across(file.tableAlong, 0)).toBeGreaterThan(across(file.tableAlong, 90) * 5);
      expect(file.linearBeam.half[1]).toBeLessThan(file.linearBeam.sideHalf / 2);
    }
  });

  it("turns over cove lights measured shining up", () => {
    const file = parseIes(linearIes(leaning(90, true), 0.1, 1));
    const front = sampleTable(file.tableAlong, 30 * rad, 90 * rad);
    expect(front).toBeGreaterThan(sampleTable(file.tableAlong, 30 * rad, 270 * rad) * 5);
    expect(sampleTable(file.tableAlong, 150 * rad, 90 * rad)).toBeLessThan(front / 20);
    expect(file.linearBeam.peakDeg).toBeCloseTo(30, 0);
  });

  it("round-trips through the writer", () => {
    const table = beamTable({ beamDeg: 25 });
    const file = parseIes(writeIes(table, { lumens: 900, watts: 12, name: "25 degree beam" }));
    expect(Math.abs(file.lumens / 900 - 1)).toBeLessThan(0.02);
    expect(Math.abs(file.beamDeg! - 25)).toBeLessThan(1);
    expect(file.inputWatts).toBe(12);
    const wash = parseIes(writeIes(wallWashTable(), { lumens: 650, name: "wall wash" }));
    expect(wash.asymmetric).toBe(true);
    expect(Math.abs(wash.lumens / 650 - 1)).toBeLessThan(0.03);
  });

  it("keeps the detail of a file with fine planes", () => {
    const lens = linearOpticTable(10);
    const { table, lumens } = parseIes(writeIes(lens, { lumens: 1000, name: "10 degree lens" }));
    expect(Math.abs(lumens / 1000 - 1)).toBeLessThan(0.01);
    let worst = 0;
    for (let gamma = 0; gamma < 1.5; gamma += 0.05) {
      for (let c = 0; c < 6.28; c += 0.11) worst = Math.max(worst, Math.abs(sampleTable(table, gamma, c) - sampleTable(lens, gamma, c)));
    }
    expect(worst / lens.peak).toBeLessThan(0.03);
  });

  it("explains what is wrong with files it can't use", () => {
    expect(() => parseIes("hello")).toThrow(IesError);
    expect(() => parseIes(lambertIes({ type: 2 }))).toThrow(/Type C/);
    expect(() => parseIes(lambertIes().split("\r\n").slice(0, -1).join("\n"))).toThrow(/cut short/);
    expect(() => parseIes(lambertIes().replace("TILT=NONE", "TILT=lamp.tlt"))).toThrow(/TILT file/);
    const [head, body] = lambertIes().split("TILT=NONE");
    expect(() => parseIes(`${head}TILT=NONE${body.replace(/(\d)\.(\d)/g, "$1,$2")}`)).toThrow(/commas as decimal points/);
  });
});
