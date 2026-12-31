/** What shows through the windows: a soft, out-of-focus garden and sky for each time of day. */
import { BackSide, CanvasTexture, Mesh, MeshBasicMaterial, SphereGeometry, SRGBColorSpace } from "three";
import type { Exterior } from "../model/types";

type Look = {
  sky: Array<[number, string]>;
  hills: string[];
  ground: string;
  lamps?: { count: number; colors: string[] };
  sun?: string;
  /** Brightness relative to a white wall at normal exposure. */
  brightness: number;
};

const LOOKS: Record<Exterior, Look> = {
  night: {
    sky: [[0, "#070b14"], [0.6, "#0d1524"], [1, "#1a2434"]],
    hills: ["#0b1119", "#080d13", "#05080c"],
    ground: "#04070a",
    lamps: { count: 90, colors: ["#ffd7a0", "#ffc27a", "#fff0d8", "#ffb35c"] },
    brightness: 0.5,
  },
  dusk: {
    sky: [[0, "#1b2f52"], [0.45, "#3f5f8c"], [0.78, "#8a94ab"], [0.93, "#d6a68a"], [1, "#efb98c"]],
    hills: ["#3b465a", "#2a3444", "#1a222d"],
    ground: "#12181f",
    lamps: { count: 40, colors: ["#ffd9a8", "#ffc583"] },
    brightness: 0.8,
  },
  day: {
    sky: [[0, "#8fb4dc"], [0.6, "#bfd5ea"], [1, "#eaf0f4"]],
    hills: ["#a9bcc0", "#8aa392", "#6f8a6c"],
    ground: "#8c9b74",
    brightness: 2.4,
  },
  sun: {
    sky: [[0, "#6fa3dc"], [0.6, "#a9caea"], [1, "#f4efe2"]],
    hills: ["#b2c0b4", "#90a884", "#7d9563"],
    ground: "#a3a874",
    sun: "#fff6df",
    brightness: 3.2,
  },
};

function random(seed: number) {
  let state = seed;
  return () => {
    state = (state * 48271) % 2147483647;
    return state / 2147483647;
  };
}

function paint(look: Look) {
  const canvas = document.createElement("canvas");
  canvas.width = 2048;
  canvas.height = 1024;
  const c = canvas.getContext("2d");
  if (!c) return canvas;
  const horizon = 540;
  const sky = c.createLinearGradient(0, 0, 0, horizon);
  for (const [stop, color] of look.sky) sky.addColorStop(stop, color);
  c.fillStyle = sky;
  c.fillRect(0, 0, 2048, horizon);
  c.fillStyle = look.ground;
  c.fillRect(0, horizon - 2, 2048, 1024 - horizon + 2);
  const r = random(7919);
  if (look.sun) {
    const glow = c.createRadialGradient(1400, 330, 0, 1400, 330, 420);
    glow.addColorStop(0, look.sun);
    glow.addColorStop(1, "rgba(255,246,223,0)");
    c.globalAlpha = 0.7;
    c.fillStyle = glow;
    c.fillRect(900, 0, 1148, horizon);
    c.globalAlpha = 1;
  }

  // Layers of soft foliage, nearer ones taller and darker. The first and last
  // columns match so the picture wraps around.
  look.hills.forEach((color, layer) => {
    c.save();
    c.filter = `blur(${10 - layer * 2}px)`;
    c.fillStyle = color;
    const base = horizon + 8 + layer * 26;
    const height = 46 + layer * 62;
    const waves = Array.from({ length: 5 }, (_, k) => ({ f: (k + 1) * (layer + 2), a: r() / (k + 1.4), p: r() * 6.28 }));
    c.beginPath();
    c.moveTo(-60, 1024);
    for (let x = -60; x <= 2108; x += 12) {
      const angle = (x / 2048) * Math.PI * 2;
      const wave = waves.reduce((sum, w) => sum + w.a * Math.sin(angle * w.f + w.p), 0);
      c.lineTo(x, base - height * (0.55 + wave * 0.42));
    }
    c.lineTo(2108, 1024);
    c.closePath();
    c.fill();
    for (let i = 0; i < 26 + layer * 10; i += 1) {
      const x = r() * 2048;
      const size = (24 + r() * 58) * (0.7 + layer * 0.35);
      const y = base - height * (0.35 + r() * 0.5);
      for (const wrap of [-2048, 0, 2048]) {
        c.beginPath();
        c.ellipse(x + wrap, y, size * (0.7 + r() * 0.1), size, 0, 0, 6.3);
        c.fill();
      }
    }
    c.restore();
  });

  if (look.lamps) {
    for (let i = 0; i < look.lamps.count; i += 1) {
      const x = r() * 2048;
      const y = horizon - 40 + r() * 120;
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
  private look: Exterior | null = null;

  constructor() {
    this.mesh = new Mesh(new SphereGeometry(60, 48, 24), new MeshBasicMaterial({ side: BackSide, depthWrite: false }));
    this.mesh.name = "exterior";
    this.mesh.renderOrder = -10;
    this.mesh.position.y = 1.5;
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

  /** Scaled with exposure: outdoors is balanced against the room, as in a blended interior photo. */
  setExposure(exposure: number) {
    const value = LOOKS[this.look ?? "dusk"].brightness * 0.45 / Math.max(exposure, 1e-6);
    this.mesh.material.color.setRGB(value, value, value);
  }

  dispose() {
    this.mesh.geometry.dispose();
    this.mesh.material.dispose();
    for (const texture of this.textures.values()) texture.dispose();
  }
}
