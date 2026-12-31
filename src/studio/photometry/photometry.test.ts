import { describe, expect, it } from "vitest";
import { cctToRgb, luminanceOf, planckianXy } from "./color";
import {
  angleAtFraction,
  beamExponent,
  beamTable,
  lambertTable,
  linearOpticTable,
  omniTable,
  sampleTable,
  shadeTable,
  tableLumens,
  wallWashTable,
} from "./distribution";
import { candelaAt, IesError, parseIes, writeIes } from "./ies";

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

describe("beam shapes", () => {
  it("all carry exactly one lumen", () => {
    const tables = [
      beamTable({ beamDeg: 10 }),
      beamTable({ beamDeg: 40 }),
      beamTable({ beamDeg: 120 }),
      wallWashTable(),
      lambertTable(),
      linearOpticTable(30, 20),
      omniTable(),
      shadeTable(),
    ];
    for (const table of tables) expect(tableLumens(table)).toBeCloseTo(1, 3);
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

  it("explains what is wrong with files it can't use", () => {
    expect(() => parseIes("hello")).toThrow(IesError);
    expect(() => parseIes(lambertIes({ type: 2 }))).toThrow(/Type C/);
    expect(() => parseIes(lambertIes().split("\r\n").slice(0, -1).join("\n"))).toThrow(/cut short/);
    expect(() => parseIes(lambertIes().replace("TILT=NONE", "TILT=lamp.tlt"))).toThrow(/TILT file/);
  });
});
