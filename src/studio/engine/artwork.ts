/** Original abstract artwork, painted at run time so no image rights are involved. */
import { BINDINGS_SIZE, paintBindings } from "./bindings";

type Painter = (context: CanvasRenderingContext2D, size: number, random: () => number) => void;

function seeded(seed: number) {
  let state = seed;
  return () => {
    state = (state * 48271) % 2147483647;
    return state / 2147483647;
  };
}

/** Fine speckle so large flat areas read as paint or paper instead of plastic. */
function grain(context: CanvasRenderingContext2D, size: number, random: () => number, strength: number) {
  const image = context.getImageData(0, 0, size, size);
  for (let i = 0; i < image.data.length; i += 4) {
    const shift = (random() - 0.5) * strength;
    image.data[i] += shift;
    image.data[i + 1] += shift;
    image.data[i + 2] += shift;
  }
  context.putImageData(image, 0, 0);
}

/** Many translucent dry-brush strokes in one direction. */
function strokes(
  context: CanvasRenderingContext2D,
  random: () => number,
  box: { x: number; y: number; w: number; h: number },
  colors: string[],
  count: number,
  thickness: number,
) {
  for (let i = 0; i < count; i += 1) {
    context.globalAlpha = 0.06 + random() * 0.16;
    context.strokeStyle = colors[Math.floor(random() * colors.length)];
    context.lineWidth = thickness * (0.3 + random());
    context.lineCap = "round";
    const y = box.y + random() * box.h;
    const x = box.x + random() * box.w * 0.4;
    context.beginPath();
    context.moveTo(x, y);
    context.bezierCurveTo(
      x + box.w * 0.25,
      y + (random() - 0.5) * thickness * 1.6,
      x + box.w * 0.45,
      y + (random() - 0.5) * thickness * 1.6,
      x + box.w * (0.55 + random() * 0.4),
      y + (random() - 0.5) * thickness,
    );
    context.stroke();
  }
  context.globalAlpha = 1;
}

const PAINTERS: Record<string, Painter> = {
  "art-horizon": (c, s, random) => {
    c.fillStyle = "#d9cdb8";
    c.fillRect(0, 0, s, s);
    strokes(c, random, { x: 0, y: 0, w: s, h: s * 0.45 }, ["#e8dfce", "#cdbda2", "#e2d3b9"], 260, s * 0.05);
    strokes(c, random, { x: 0, y: s * 0.44, w: s, h: s * 0.1 }, ["#8d6f52", "#6e543d", "#a8825c"], 180, s * 0.02);
    strokes(c, random, { x: 0, y: s * 0.55, w: s, h: s * 0.45 }, ["#7c6a58", "#53493f", "#93806a", "#3c3733"], 320, s * 0.05);
    strokes(c, random, { x: s * 0.1, y: s * 0.47, w: s * 0.8, h: s * 0.03 }, ["#f3e7cf"], 30, s * 0.008);
    grain(c, s, random, 14);
  },
  "art-arcs": (c, s, random) => {
    c.fillStyle = "#e9e2d4";
    c.fillRect(0, 0, s, s);
    const arc = (x: number, y: number, r: number, color: string, from: number, to: number) => {
      c.fillStyle = color;
      c.beginPath();
      c.moveTo(x, y);
      c.arc(x, y, r, from, to);
      c.closePath();
      c.fill();
    };
    arc(s * 0.36, s * 0.62, s * 0.3, "#b4694a", Math.PI, Math.PI * 2);
    arc(s * 0.62, s * 0.62, s * 0.23, "#2f3b43", 0, Math.PI);
    arc(s * 0.66, s * 0.36, s * 0.13, "#d2a35b", 0, Math.PI * 2);
    c.strokeStyle = "#2b2926";
    c.lineWidth = s * 0.006;
    c.beginPath();
    c.moveTo(s * 0.12, s * 0.62);
    c.lineTo(s * 0.9, s * 0.62);
    c.stroke();
    grain(c, s, random, 16);
  },
  "art-field": (c, s, random) => {
    c.fillStyle = "#6e2f22";
    c.fillRect(0, 0, s, s);
    strokes(c, random, { x: 0, y: 0, w: s, h: s }, ["#7d3526", "#5c251b", "#8b3f2b"], 300, s * 0.06);
    c.globalAlpha = 0.95;
    strokes(c, random, { x: s * 0.06, y: s * 0.08, w: s * 0.88, h: s * 0.44 }, ["#c4683c", "#b85a33", "#d27a47"], 420, s * 0.05);
    strokes(c, random, { x: s * 0.06, y: s * 0.62, w: s * 0.88, h: s * 0.28 }, ["#2c1a1c", "#3a2024", "#231417"], 340, s * 0.05);
    grain(c, s, random, 12);
  },
  "art-ink": (c, s, random) => {
    c.fillStyle = "#ece7dc";
    c.fillRect(0, 0, s, s);
    c.strokeStyle = "#1f1d1b";
    c.lineCap = "round";
    for (let k = 0; k < 5; k += 1) {
      const x = s * (0.2 + random() * 0.6);
      const y = s * (0.2 + random() * 0.6);
      const bend = () => (random() - 0.5) * s * 0.7;
      // A wide stroke made of bristles that run dry toward the end.
      const end = [x + bend(), y + bend()];
      const mid = [x + bend(), y + bend()];
      for (let b = 0; b < 46; b += 1) {
        const ox = (random() - 0.5) * s * 0.06;
        const oy = (random() - 0.5) * s * 0.06;
        c.globalAlpha = 0.12 + random() * 0.5;
        c.lineWidth = s * (0.001 + random() * 0.004);
        c.beginPath();
        c.moveTo(x + ox, y + oy);
        c.quadraticCurveTo(mid[0] + ox, mid[1] + oy, x + ox + (end[0] - x) * (0.6 + random() * 0.4), y + oy + (end[1] - y) * (0.6 + random() * 0.4));
        c.stroke();
      }
    }
    c.globalAlpha = 1;
    c.fillStyle = "#a23b2a";
    c.fillRect(s * 0.82, s * 0.84, s * 0.05, s * 0.05);
    grain(c, s, random, 14);
  },
  "art-blocks": (c, s, random) => {
    c.fillStyle = "#dcd5c7";
    c.fillRect(0, 0, s, s);
    const blocks: Array<[number, number, number, number, string]> = [
      [0.1, 0.1, 0.34, 0.5, "#54636e"],
      [0.46, 0.1, 0.44, 0.24, "#c9b18b"],
      [0.46, 0.36, 0.2, 0.24, "#2f3437"],
      [0.68, 0.36, 0.22, 0.54, "#8b9aa0"],
      [0.1, 0.62, 0.56, 0.28, "#a4704f"],
    ];
    for (const [x, y, w, h, color] of blocks) {
      c.fillStyle = color;
      c.fillRect(x * s, y * s, w * s, h * s);
      strokes(c, random, { x: x * s, y: y * s, w: w * s, h: h * s }, ["#ffffff", "#000000"], 26, s * 0.02);
    }
    grain(c, s, random, 14);
  },
  books: paintBindings,
};

export function isArtwork(finishId: string) {
  return finishId in PAINTERS;
}

/** Paints one artwork; the same id always gives the same picture. */
export function paintArtwork(finishId: string, size = finishId === "books" ? BINDINGS_SIZE : 768): HTMLCanvasElement {
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const context = canvas.getContext("2d", { willReadFrequently: true });
  const seed = [...finishId].reduce((sum, letter) => (sum * 31 + letter.charCodeAt(0)) % 2147483000, 7) + 1;
  if (context) PAINTERS[finishId]?.(context, size, seeded(seed));
  return canvas;
}
