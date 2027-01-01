/** Small pictures drawn from data: beam shapes, color temperatures and finishes. */
import { memo, useMemo, type CSSProperties } from "react";
import { resolveProduct } from "../catalog/resolve";
import type { Catalog, LightFamily, LightOption } from "../catalog/types";
import { cctToCss } from "../photometry/color";
import { sampleTable, type DistributionTable } from "../photometry/distribution";
import { getFinish } from "../scene/finishes";

/**
 * Outline of the light in a square of 30, and where in it the source stands. Aims down; washers throw to the right.
 * A beam that goes down has the whole height for itself, light to all sides gets less.
 */
export function beamOutline(table: DistributionTable, linear: boolean) {
  const steps = 72;
  const points = Array.from({ length: steps * 2 + 1 }, (_, i) => {
    const angle = ((i - steps) / steps) * Math.PI;
    // The front of a fixture faces the wall it washes; a line of light is cut across its length.
    const side = linear ? (angle > 0 ? Math.PI / 2 : -Math.PI / 2 + Math.PI * 2) : angle > 0 ? 0 : Math.PI;
    const value = sampleTable(table, Math.abs(angle), side);
    return { x: Math.sin(angle) * value, y: Math.cos(angle) * value, value };
  });
  const peak = Math.max(...points.map(({ value }) => value), 1e-9);
  const up = Math.max(0, ...points.map(({ y }) => -y)) / peak;
  const down = Math.max(0, ...points.map(({ y }) => y)) / peak;
  const side = Math.max(...points.map(({ x }) => Math.abs(x))) / peak;
  const scale = Math.min(24, 26 / Math.max(up + down, 1e-9), 14 / Math.max(side, 1e-9));
  const source = Math.max(4, 2 + up * scale);
  return { source, points: points.map(({ x, y }) => [15 + (x / peak) * scale, source + (y / peak) * scale] as const) };
}

/** The shape of the light a product throws. */
export const BeamMark = memo(function BeamMark({ catalog, family, option, size = 30 }: { catalog: Catalog; family: LightFamily; option: LightOption; size?: number }) {
  const { source, points } = useMemo(() => {
    const generic = family.review === "generic" ? { beamDeg: option.beamDeg ?? 120, lumens: 1, watts: 1 } : undefined;
    const { table } = resolveProduct(catalog, { familyId: family.id, optionId: option.id, cctK: 3000, finish: "", ...(generic ? { generic } : {}) });
    return beamOutline(table, option.form === "linear");
  }, [catalog, family, option]);
  return (
    <svg className="st-beam" width={size} height={size} viewBox="0 0 30 30" aria-hidden="true">
      <path d={`M${points.map(([x, y]) => `${x.toFixed(1)} ${y.toFixed(1)}`).join("L")}Z`} />
      <path className="is-source" d={`M11.5 ${(source - 0.4).toFixed(1)}h7`} />
    </svg>
  );
});

export const CctDot = ({ cctK, active }: { cctK: number; active?: boolean }) => <i className={`st-cct${active ? " is-active" : ""}`} style={{ background: cctToCss(cctK) }} />;

/** CSS gradient across a range of color temperatures, for slider tracks. */
export const cctRamp = (low: number, high: number) =>
  `linear-gradient(90deg, ${Array.from({ length: 9 }, (_, i) => cctToCss(low + ((high - low) * i) / 8)).join(", ")})`;

/** CSS background that shows a finish: its photo when it isn't tinted, else its color. */
export function finishStyle(id: string, base: string): CSSProperties {
  const finish = getFinish(id);
  const photo = finish.texture && !finish.tint ? `url("${base}textures/${finish.texture}/color.webp") center / 150%` : "";
  if (photo) return { background: photo };
  if (finish.metalness > 0.5) return { background: `linear-gradient(135deg, ${finish.color} 20%, #fff8 48%, ${finish.color} 70%)` };
  return { background: finish.color };
}
