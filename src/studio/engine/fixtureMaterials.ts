/** What lamps are made of, and the parts that glow. */
import {
  Color,
  DataTexture,
  DoubleSide,
  LinearFilter,
  MeshBasicMaterial,
  MeshStandardMaterial,
  RepeatWrapping,
  LinearMipmapLinearFilter,
  type Material,
} from "three";
import { MICRO_MIDDLE, MICRO_SIZE, MICRO_STEP, MICRO_TILE, microPicture, type Micro } from "../scene/micro";
import { TURNED_AWAY } from "../trace/room";
import { DETAIL_COLOR, DETAIL_NORMAL, DETAIL_PARS, DETAIL_ROUGHNESS, type DetailPictures, type DetailUniforms, setDetails } from "./detail";

type Look = { color: string; metalness: number; roughness: number; micro?: Micro };

const SATIN: Micro = { kind: "brushed", slope: 0.02, rough: 0.14, tone: 0.02 };
const LACQUER: Micro = { kind: "grit", slope: 0.02, rough: 0.03, tone: 0.012 };

/**
 * The first that fits the name of a finish; anything unrecognized is white. Lacquers are just too dull for the ray
 * tracer to send mirror rays: the few that find the lens right beside them would leave white specks.
 */
const FINISHES: Array<[RegExp, Look]> = [
  [/black/i, { color: "#191919", metalness: 0.2, roughness: 0.53, micro: LACQUER }],
  [/bronze/i, { color: "#4b3a2b", metalness: 0.8, roughness: 0.42, micro: SATIN }],
  [/brass|gold/i, { color: "#cdb07a", metalness: 1, roughness: 0.27, micro: SATIN }],
  [/copper/i, { color: "#b9795a", metalness: 1, roughness: 0.28, micro: SATIN }],
  [/champagne/i, { color: "#cbbba0", metalness: 1, roughness: 0.34, micro: SATIN }],
  [/graphite|anthracite/i, { color: "#434448", metalness: 0.7, roughness: 0.42, micro: LACQUER }],
  [/nickel|alumin|silver|chrome|steel|satin/i, { color: "#c4c3bf", metalness: 1, roughness: 0.32, micro: SATIN }],
];
const WHITE: Look = { color: "#efeeea", metalness: 0, roughness: 0.53, micro: LACQUER };

/** Parts that every lamp has in the same color, whatever its finish. */
const PARTS = {
  ceramic: { color: "#cfc4b2", metalness: 0, roughness: 0.32, micro: { kind: "grit", slope: 0.012, rough: 0.12, tone: 0.02 } },
  cord: { color: "#24211e", metalness: 0, roughness: 0.82, micro: { kind: "weave", slope: 0.2, rough: 0.02, tone: 0.16 } },
  /** Inside of tracks and housings. */
  hollow: { color: "#101010", metalness: 0, roughness: 0.75 },
  trimming: { color: "#ddd3c1", metalness: 0, roughness: 0.9, micro: { kind: "weave", slope: 0.16, rough: 0.02, tone: 0.07 } },
  steel: { color: "#a9a8a4", metalness: 1, roughness: 0.38 },
} as const satisfies Record<string, Look>;
export type PartName = keyof typeof PARTS;

const REFLECTORS = {
  /** Black baffle: only next to the lamp does it catch some of its light. */
  dark: { color: "#0c0c0c", metalness: 0, roughness: 0.62, glow: 0.008 },
  satin: { color: "#9a9995", metalness: 0.35, roughness: 0.6, glow: 0.035 },
  white: { color: "#eeece6", metalness: 0, roughness: 0.65, glow: 0.05 },
} as const;
export type ReflectorName = keyof typeof REFLECTORS;

const made = new Map<string, MeshStandardMaterial>();
const reflectors = new Set<ReflectorMaterial>();

function material(key: string, look: Look, vertexColors = false) {
  let known = made.get(key);
  if (!known) {
    const { color, metalness, roughness, micro } = look;
    known = new MeshStandardMaterial({ color, metalness, roughness, vertexColors, side: DoubleSide });
    known.name = `fixture-${key}`;
    if (micro) detail(known, micro);
    made.set(key, known);
  }
  return known;
}

/** Body material for a finish name, `shaded` for parts whose corners have shades of their own. */
export function bodyMaterial(finish: string, shaded = false): MeshStandardMaterial {
  const look = FINISHES.find(([pattern]) => pattern.test(finish))?.[1] ?? WHITE;
  return material(`${look === WHITE ? "white" : look.color}${shaded ? "-shaded" : ""}`, look, shaded);
}

export const partMaterial = (name: PartName) => material(name, PARTS[name]);

export const isDark = (finish: string) => /black|bronze|graphite|anthracite/i.test(finish);

/** What the parts of a fixture are called in exported rooms, by the names of their materials: the part, and what it is made of. */
const NAMES: Array<[RegExp, string, string]> = [
  [/ceramic/, "base", "Lamp base"],
  [/cone-dark/, "reflector", "Fixture baffle"],
  [/cone-white/, "reflector", "Fixture reflector white"],
  [/cone/, "reflector", "Fixture reflector"],
  [/cord/, "cord", "Lamp cord"],
  [/hollow/, "inside", "Fixture inside"],
  [/trimming/, "shade trim", "Shade trim"],
  [/steel/, "shade carrier", "Fixture steel"],
];

export function partNames(source: Material, finish: string): { part: string; material: string } {
  // Only channels have shades of their own.
  const [what, usual] = source.vertexColors ? ["Channel", "aluminum"] : ["Fixture", "white"];
  const [, part, material] = NAMES.find(([pattern]) => pattern.test(source.name)) ?? [null, "body", `${what} ${finish.trim().toLowerCase() || usual}`];
  return { part, material };
}

/** The same for a linear light, where only the channel has shades of its own, and the steel is what it hangs on. */
export function runPart(source: Material): string {
  const { part } = partNames(source, "");
  return source.vertexColors ? "channel" : ({ body: "mounts", "shade carrier": "cable" } as Record<string, string>)[part] ?? part;
}

/** Every body material made so far, so the engine can give them the room's reflections. */
export function fixtureMaterials(): MeshStandardMaterial[] {
  return [...made.values(), ...reflectors];
}

/** Brightness from 0 to 1 along v: with it, a corner's v is the share of the glow that shows there. */
let ramp: DataTexture | null = null;
function glowRamp() {
  if (!ramp) {
    const steps = 64;
    ramp = new DataTexture(Uint8Array.from({ length: steps * 4 }, (_, i) => (i % 4 === 3 ? 255 : Math.round((Math.floor(i / 4) / (steps - 1)) * 255))), 1, steps);
    ramp.magFilter = LinearFilter;
    ramp.minFilter = LinearFilter;
    ramp.needsUpdate = true;
  }
  return ramp;
}

/**
 * Inside of a lamp: lit by the room like everything else, and by its own lamp.
 * It takes the color of the lens, which the engine sets, so it dims along.
 */
export class ReflectorMaterial extends MeshStandardMaterial {
  constructor(
    readonly kind: ReflectorName,
    lens: MeshBasicMaterial | null,
  ) {
    const { color, metalness, roughness, glow } = REFLECTORS[kind];
    super({ color, metalness, roughness, side: DoubleSide });
    this.name = `fixture-cone-${kind}`;
    if (!lens) return;
    this.emissive = lens.color;
    this.emissiveIntensity = glow;
    this.emissiveMap = glowRamp();
    reflectors.add(this);
  }

  /** Exported rooms have their own lights, so the copies don't glow; all lamps of a kind share one. */
  override clone(): this {
    return plainReflector(this.kind) as this;
  }

  override dispose() {
    reflectors.delete(this);
    super.dispose();
  }
}

const plain = new Map<ReflectorName, ReflectorMaterial>();
function plainReflector(kind: ReflectorName) {
  let known = plain.get(kind);
  if (!known) plain.set(kind, (known = new ReflectorMaterial(kind, null)));
  return known;
}

/** Share of the lamp's brightness on a corner whose v is `v`; 0 for parts that don't glow. */
export const glowOf = (part: Material, v: number) => (part instanceof ReflectorMaterial && part.emissiveMap ? part.emissiveIntensity * v : 0);

/** Small structure of the bodies. The pictures belong to an engine, so they come later than the materials. */
const details = new Map<MeshStandardMaterial, { micro: Micro; uniforms: Partial<DetailUniforms> }>();
let pictures: DetailPictures | null = null;

export function dressFixtures(from: DetailPictures | null) {
  pictures = from;
  for (const [item, { micro, uniforms }] of details) {
    if (pictures) Object.assign(uniforms, pictures.uniforms({ micro }));
    item.needsUpdate = true;
  }
}

function detail(item: MeshStandardMaterial, micro: Micro) {
  const uniforms: Partial<DetailUniforms> = pictures ? pictures.uniforms({ micro }) : {};
  details.set(item, { micro, uniforms });
  setDetails(item, { micro, metres: 1 });
  item.onBeforeCompile = (shader) => {
    if (!pictures) return;
    Object.assign(shader.uniforms, uniforms);
    shader.defines = { ...shader.defines, USE_UV: "", STUDIO_DETAIL: "" };
    shader.fragmentShader = shader.fragmentShader
      .replace("#include <common>", `#include <common>\n${DETAIL_PARS}`)
      .replace("#include <map_fragment>", `#include <map_fragment>\n${DETAIL_COLOR}`)
      .replace("#include <roughnessmap_fragment>", `#include <roughnessmap_fragment>\n${DETAIL_ROUGHNESS}`)
      .replace("#include <clearcoat_normal_fragment_maps>", `#include <clearcoat_normal_fragment_maps>\n${DETAIL_NORMAL}`);
  };
  item.customProgramCacheKey = () => `fixture-detail-${pictures !== null}`;
}

// What glows

/** Threads of a shade, seen against the bulb: 1 at the lightest. */
let threads: DataTexture | null = null;
const THREADS = 0.11;
function weave() {
  if (!threads) {
    const picture = microPicture("weave");
    const data = new Uint8Array(picture.length);
    for (let i = 0; i < picture.length; i += 4) {
      const tone = Math.min(1, 1 - THREADS * 1.4 + (picture[i + 3] - MICRO_MIDDLE) * MICRO_STEP * THREADS);
      data.fill(Math.round(tone * 255), i, i + 3);
      data[i + 3] = 255;
    }
    threads = new DataTexture(data, MICRO_SIZE, MICRO_SIZE);
    threads.wrapS = threads.wrapT = RepeatWrapping;
    threads.magFilter = LinearFilter;
    threads.minFilter = LinearMipmapLinearFilter;
    threads.generateMipmaps = true;
    threads.anisotropy = 4;
    threads.needsUpdate = true;
  }
  return threads;
}

export const lensMaterial = () => new MeshBasicMaterial({ color: new Color(1, 1, 1), side: DoubleSide, vertexColors: true });

/** Opal glass, or cloth when it goes `around` for so many metres and is `tall`. */
export function shadeMaterial(cloth?: { around: number; tall: number }) {
  const material = lensMaterial();
  material.onBeforeCompile = (shader) => {
    shader.uniforms.tThreads = { value: cloth ? weave() : null };
    shader.uniforms.uCloth = { value: cloth ? [cloth.around / MICRO_TILE.weave[0], cloth.tall / MICRO_TILE.weave[1]] : [0, 0] };
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", "#include <common>\nvarying vec3 vFacing;\nvarying vec3 vAway;\nvarying vec2 vCloth;\nuniform vec2 uCloth;")
      .replace("#include <project_vertex>", "#include <project_vertex>\nvFacing = normalMatrix * normal;\nvAway = -mvPosition.xyz;\nvCloth = uv * uCloth;");
    shader.fragmentShader = shader.fragmentShader
      .replace("#include <common>", "#include <common>\nvarying vec3 vFacing;\nvarying vec3 vAway;\nvarying vec2 vCloth;\nuniform sampler2D tThreads;")
      .replace(
        "#include <color_fragment>",
        `#include <color_fragment>\ndiffuseColor.rgb *= mix(${(1 - TURNED_AWAY).toFixed(3)}, 1.0, abs(dot(normalize(vFacing), normalize(vAway))));${cloth ? `\ndiffuseColor.rgb *= texture2D(tThreads, vCloth).rgb * ${(1 / (1 - THREADS * 1.4)).toFixed(4)};` : ""}`,
      );
  };
  material.customProgramCacheKey = () => (cloth ? "fixture-cloth" : "fixture-opal");
  return material;
}
