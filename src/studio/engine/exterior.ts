/** What shows through the windows: a soft, out-of-focus garden and sky for each time of day. */
import { BackSide, CanvasTexture, Mesh, MeshBasicMaterial, SphereGeometry, SRGBColorSpace } from "three";
import type { Exterior } from "../model/types";
import type { TraceOutside } from "../trace/room";
import { outsideOf } from "./traceRoom";

type Look = {
  sky: Array<[number, string]>;
  clouds?: string;
  sun?: string;
  /** Far hills, then the woods in front of them, dark to light. */
  hills: string;
  woods: string[];
  /** Garden trees and hedge, dark to light. */
  leaves: string[];
  trunk: string;
  /** From the horizon to the house. */
  lawn: [string, string];
  terrace: string;
  lamps?: { count: number; colors: string[] };
  /** Brightness relative to a white wall at normal exposure. */
  brightness: number;
};

// Greens are grayer than leaves really are: outdoors is overexposed in an interior photo, and pales.
const LOOKS: Record<Exterior, Look> = {
  night: {
    sky: [[0, "#070b14"], [0.6, "#0d1524"], [1, "#1d2839"]],
    hills: "#0e1520",
    woods: ["#080c12", "#0b1118"],
    leaves: ["#040608", "#070b0f", "#0b1015"],
    trunk: "#040506",
    lawn: ["#070b0e", "#040608"],
    terrace: "#0a0d11",
    lamps: { count: 90, colors: ["#ffd7a0", "#ffc27a", "#fff0d8", "#ffb35c"] },
    brightness: 0.5,
  },
  dusk: {
    sky: [[0, "#1b2f52"], [0.45, "#3f5f8c"], [0.78, "#8a94ab"], [0.93, "#d6a68a"], [1, "#efb98c"]],
    clouds: "#c79a94",
    hills: "#5a6379",
    woods: ["#2f3a4b", "#3b475a"],
    leaves: ["#121820", "#1b242e", "#27323d"],
    trunk: "#10151b",
    lawn: ["#2c3840", "#1a2228"],
    terrace: "#2b323c",
    lamps: { count: 40, colors: ["#ffd9a8", "#ffc583"] },
    brightness: 0.8,
  },
  day: {
    sky: [[0, "#8fb4dc"], [0.6, "#c3d7ea"], [1, "#eef2f4"]],
    clouds: "#ffffff",
    hills: "#b9c6ca",
    woods: ["#8c9d8c", "#a3b1a0"],
    leaves: ["#56654c", "#73835f", "#93a17b", "#b3bd9a"],
    trunk: "#6d6558",
    lawn: ["#aeb78f", "#94a076"],
    terrace: "#cfcabf",
    brightness: 2.4,
  },
  sun: {
    sky: [[0, "#6fa3dc"], [0.6, "#adcceb"], [1, "#f5f1e6"]],
    clouds: "#fffdf6",
    sun: "#fff6df",
    hills: "#c0c9c0",
    woods: ["#94a486", "#b2bd9a"],
    leaves: ["#55653f", "#7a8b57", "#a4b178", "#d0d3a0"],
    trunk: "#75695a",
    lawn: ["#c3c794", "#a5ae78"],
    terrace: "#e2dac8",
    brightness: 3.2,
  },
};

const WIDTH = 2048;
const HEIGHT = 1024;
/** The picture is wrapped around a sphere of this radius, its middle this high, metres. */
const RADIUS = 60;
const MIDDLE = 1.5;
/** A touch below eye level, as seen from a raised ground floor. */
const HORIZON = 524;
/** Pixels per degree. */
const DEGREE = WIDTH / 360;

function random(seed: number) {
  let state = seed;
  return () => {
    state = (state * 48271) % 2147483647;
    return state / 2147483647;
  };
}

function blankCanvas(width: number, height: number) {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  return canvas;
}

/** Sky and garden, all the way around: the left and right edges meet. */
function paintGarden(look: Look, c: CanvasRenderingContext2D) {
  const r = random(7919);
  const between = (from: number, to: number) => from + (to - from) * r();
  const gradient = (y0: number, y1: number, stops: Array<[number, string]>) => {
    const fill = c.createLinearGradient(0, y0, 0, y1);
    for (const [stop, color] of stops) fill.addColorStop(stop, color);
    return fill;
  };
  const blob = (x: number, y: number, rx: number, ry: number, color: string) => {
    c.fillStyle = color;
    for (const wrap of [-WIDTH, 0, WIDTH]) {
      if (x + wrap + rx < 0 || x + wrap - rx > WIDTH) continue;
      c.beginPath();
      c.ellipse(x + wrap, y, rx, ry, 0, 0, 6.3);
      c.fill();
    }
  };
  /** A rolling outline that joins up with itself. */
  const ridge = (base: number, height: number, color: string, waves: number) => {
    const parts = Array.from({ length: 5 }, (_, k) => ({ f: waves * (k + 1) + Math.floor(r() * 3), a: 1 / (k + 1.5), p: r() * 6.28 }));
    c.fillStyle = color;
    c.beginPath();
    c.moveTo(0, HEIGHT);
    for (let x = 0; x <= WIDTH; x += 8) {
      const angle = (x / WIDTH) * Math.PI * 2;
      c.lineTo(x, base - height * (0.6 + 0.3 * parts.reduce((sum, w) => sum + w.a * Math.sin(angle * w.f + w.p), 0)));
    }
    c.lineTo(WIDTH, HEIGHT);
    c.fill();
  };
  /** Leaves catch the light on top and to one side; the underside of every clump stays dark. */
  const crown = (x: number, y: number, w: number, h: number, lobes: number) => {
    const { leaves } = look;
    const clumps = Array.from({ length: lobes }, () => {
      const angle = r() * 6.283;
      const out = Math.sqrt(r()) * 0.34;
      return { x: x + Math.cos(angle) * out * w, y: y + Math.sin(angle) * out * h, w: w * between(0.32, 0.56), h: h * between(0.26, 0.46) };
    }).sort((a, b) => b.y - a.y);
    for (const clump of clumps) {
      const count = Math.round(26 + clump.w * 0.9);
      for (let i = 0; i < count; i += 1) {
        const angle = r() * 6.283;
        const out = Math.sqrt(r());
        const dx = Math.cos(angle) * out;
        const dy = Math.sin(angle) * out;
        const tone = 0.42 - dy * 0.36 + dx * 0.12 + between(-0.26, 0.26);
        const size = between(1.6, 5.2);
        blob(clump.x + dx * clump.w * 0.5, clump.y + dy * clump.h * 0.5, size * 1.2, size, leaves[Math.min(leaves.length - 1, Math.max(0, Math.floor(tone * leaves.length)))]);
      }
    }
  };

  c.fillStyle = gradient(0, HORIZON, look.sky);
  c.fillRect(0, 0, WIDTH, HORIZON + 2);
  if (look.sun) {
    const glow = c.createRadialGradient(1400, 330, 0, 1400, 330, 420);
    glow.addColorStop(0, look.sun);
    glow.addColorStop(1, `${look.sun}00`);
    c.globalAlpha = 0.7;
    c.fillStyle = glow;
    c.fillRect(980, 0, 840, HORIZON);
    c.globalAlpha = 1;
  }
  if (look.clouds) {
    c.globalAlpha = 0.09;
    for (let i = 0; i < 16; i += 1) {
      const x = r() * WIDTH;
      const y = HORIZON - between(8, 46) * DEGREE;
      for (let k = 0; k < 12; k += 1) blob(x + between(-90, 90), y + between(-9, 9), between(26, 90), between(6, 17), look.clouds);
    }
    c.globalAlpha = 1;
  }

  ridge(HORIZON + 4, 5 * DEGREE, look.hills, 3);
  ridge(HORIZON + 6, 4.4 * DEGREE, look.woods[0], 7);
  for (let i = 0; i < 240; i += 1) {
    const size = between(4, 12);
    blob(r() * WIDTH, HORIZON - between(-0.4, 3.4) * DEGREE, size, size * 0.8, look.woods[r() < 0.6 ? 0 : 1]);
  }

  c.fillStyle = gradient(HORIZON, HORIZON + 24 * DEGREE, [[0, look.lawn[0]], [1, look.lawn[1]]]);
  c.fillRect(0, HORIZON, WIDTH, HEIGHT - HORIZON);
  // Mown lawn is never one color: long soft patches, thinner toward the horizon.
  c.globalAlpha = 0.1;
  for (let i = 0; i < 240; i += 1) {
    const down = between(0.02, 1) ** 1.6;
    blob(r() * WIDTH, HORIZON + down * 24 * DEGREE, 30 + 130 * down, 2 + 14 * down, look.leaves[r() < 0.5 ? 0 : look.leaves.length - 1]);
  }
  c.globalAlpha = 1;

  // Trees in rows, far to near, with sky between them.
  for (const { trees, low, high } of [{ trees: 34, low: 5, high: 10 }, { trees: 19, low: 9, high: 17 }, { trees: 7, low: 18, high: 27 }]) {
    for (let i = 0; i < trees; i += 1) {
      const x = ((i + between(0.05, 0.95)) / trees) * WIDTH;
      const height = between(low, high) * DEGREE;
      const foot = HORIZON + (0.8 + height / DEGREE / 5.5) * DEGREE;
      const width = height * between(0.55, 1.05);
      c.globalAlpha = 0.24;
      blob(x + width * 0.1, foot, width * 0.6, height * 0.035, look.leaves[0]);
      c.globalAlpha = 1;
      c.fillStyle = look.trunk;
      for (const wrap of [-WIDTH, 0, WIDTH]) c.fillRect(x + wrap - height * 0.014, foot - height * 0.45, height * 0.028, height * 0.45);
      crown(x, foot - height * 0.62, width, height * 0.76, 6 + Math.round(height / 14));
    }
  }
  // Shrubs along the garden's edge.
  for (let x = 0; x < WIDTH; x += 22) if (Math.sin((x / WIDTH) * 6.283 * 4 + 1) > -0.5) crown(x, HORIZON + between(2.2, 3.4) * DEGREE, between(34, 60), between(2.6, 5) * DEGREE, 2);

  // The terrace the windows open onto.
  c.fillStyle = gradient(HORIZON + 21 * DEGREE, HORIZON + 23 * DEGREE, [[0, `${look.terrace}00`], [1, look.terrace]]);
  c.fillRect(0, HORIZON + 21 * DEGREE, WIDTH, HEIGHT);
}

function paint(look: Look) {
  const canvas = blankCanvas(WIDTH, HEIGHT);
  const garden = blankCanvas(WIDTH, HEIGHT);
  const small = blankCanvas(WIDTH / 4, HEIGHT / 4);
  const c = canvas.getContext("2d");
  const g = garden.getContext("2d");
  const s = small.getContext("2d");
  if (!c || !g || !s) return canvas;
  paintGarden(look, g);
  // Out of focus. Shrinking and enlarging blurs in every browser; canvas filters don't.
  s.imageSmoothingQuality = "high";
  s.drawImage(garden, 0, 0, small.width, small.height);
  c.imageSmoothingQuality = "high";
  c.drawImage(small, 0, 0, WIDTH, HEIGHT);

  if (look.lamps) {
    const r = random(104729);
    for (let i = 0; i < look.lamps.count; i += 1) {
      const x = r() * WIDTH;
      const y = HORIZON - 34 + r() * 110;
      const size = 4 + r() * 11;
      const color = look.lamps.colors[Math.floor(r() * look.lamps.colors.length)];
      c.globalAlpha = 0.16 + r() * 0.5;
      const disc = c.createRadialGradient(x, y, size * 0.6, x, y, size);
      disc.addColorStop(0, color);
      disc.addColorStop(1, `${color}00`);
      c.fillStyle = disc;
      c.fillRect(x - size, y - size, size * 2, size * 2);
    }
    c.globalAlpha = 1;
  }
  return canvas;
}

export class ExteriorView {
  readonly mesh: Mesh<SphereGeometry, MeshBasicMaterial>;
  private textures = new Map<Exterior, CanvasTexture>();
  private outsides = new Map<Exterior, TraceOutside | null>();
  private look: Exterior | null = null;

  constructor() {
    this.mesh = new Mesh(new SphereGeometry(RADIUS, 48, 24), new MeshBasicMaterial({ side: BackSide, depthWrite: false }));
    this.mesh.name = "exterior";
    this.mesh.renderOrder = -10;
    this.mesh.position.y = MIDDLE;
  }

  set(exterior: Exterior) {
    if (this.look === exterior) return;
    this.look = exterior;
    let texture = this.textures.get(exterior);
    if (!texture) {
      texture = new CanvasTexture(paint(LOOKS[exterior]));
      texture.colorSpace = SRGBColorSpace;
      this.textures.set(exterior, texture);
    }
    this.mesh.material.map = texture;
    this.mesh.material.needsUpdate = true;
  }

  /** Brightness of white outside, cd/m2. Outdoors is balanced against the room, as in a blended interior photo. */
  brightness(exposure: number) {
    return (LOOKS[this.look ?? "dusk"].brightness * 0.45) / Math.max(exposure, 1e-6);
  }

  setExposure(exposure: number) {
    const value = this.brightness(exposure);
    this.mesh.material.color.setRGB(value, value, value);
  }

  /** The same picture for the ray tracer. */
  surroundings(): TraceOutside | null {
    const { look } = this;
    const image = look && (this.textures.get(look)?.image as HTMLCanvasElement | undefined);
    if (!look || !image) return null;
    let outside = this.outsides.get(look);
    if (outside === undefined) {
      outside = outsideOf(image, RADIUS, MIDDLE);
      this.outsides.set(look, outside);
    }
    return outside;
  }

  dispose() {
    this.mesh.geometry.dispose();
    this.mesh.material.dispose();
    for (const texture of this.textures.values()) texture.dispose();
  }
}
