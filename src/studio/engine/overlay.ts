/** Editing aids drawn over the picture: outlines, beam cones, handles and labels. */
import { Scene, Vector2, Vector3, type Camera, type WebGLRenderer } from "three";
import { LineMaterial } from "three/examples/jsm/lines/LineMaterial.js";
import { LineSegments2 } from "three/examples/jsm/lines/LineSegments2.js";
import { LineSegmentsGeometry } from "three/examples/jsm/lines/LineSegmentsGeometry.js";
import type { Vec3 } from "../model/types";

export type OverlayItem =
  | { kind: "line"; points: Vec3[]; color: string; width?: number; closed?: boolean; dashed?: boolean }
  | { kind: "ring"; center: Vec3; normal: Vec3; radius: number; color: string; width?: number }
  /** Outline of a beam: `angle` is the full beam angle in degrees. */
  | { kind: "beam"; apex: Vec3; axis: Vec3; angle: number; length: number; color: string }
  | { kind: "handle"; id: string; position: Vec3; label: string; tone?: "accent" | "aim" }
  | { kind: "label"; id: string; position: Vec3; text: string; tone?: "accent" | "quiet" | "warning"; /** Clear of the spot it belongs to. */ above?: boolean };

const a = new Vector3();
const b = new Vector3();
const n = new Vector3();

/** Two directions perpendicular to `normal`. */
function basis(normal: Vec3) {
  n.fromArray(normal).normalize();
  a.set(0, 1, 0);
  if (Math.abs(n.y) > 0.9) a.set(1, 0, 0);
  a.cross(n).normalize();
  b.crossVectors(n, a);
}

function circle(center: Vec3, normal: Vec3, radius: number, segments = 48): Vec3[] {
  basis(normal);
  return Array.from({ length: segments }, (_, i) => {
    const t = (i / segments) * Math.PI * 2;
    const c = Math.cos(t) * radius;
    const s = Math.sin(t) * radius;
    return [center[0] + a.x * c + b.x * s, center[1] + a.y * c + b.y * s, center[2] + a.z * c + b.z * s];
  });
}

type Group = { color: string; width: number; dashed: boolean; segments: number[] };

export class Overlay {
  private scene = new Scene();
  private lines: LineSegments2[] = [];
  private markers = new Map<string, { element: HTMLElement; position: Vector3 }>();
  private size = new Vector2(1, 1);
  private version = 0;

  /** `layer` is an element covering the canvas; markers are placed in it. */
  constructor(private readonly layer: HTMLElement) {}

  setSize(width: number, height: number) {
    this.size.set(width, height);
    for (const line of this.lines) line.material.resolution.copy(this.size);
  }

  set(items: OverlayItem[]) {
    this.version += 1;
    const groups = new Map<string, Group>();
    const add = (points: Vec3[], closed: boolean, color: string, width: number, dashed: boolean) => {
      const key = `${color}|${width}|${dashed}`;
      let group = groups.get(key);
      if (!group) {
        group = { color, width, dashed, segments: [] };
        groups.set(key, group);
      }
      const last = closed ? points.length : points.length - 1;
      for (let i = 0; i < last; i += 1) group.segments.push(...points[i], ...points[(i + 1) % points.length]);
    };
    const seen = new Set<string>();
    for (const item of items) {
      switch (item.kind) {
        case "line":
          add(item.points, item.closed === true, item.color, item.width ?? 2, item.dashed === true);
          break;
        case "ring":
          add(circle(item.center, item.normal, item.radius), true, item.color, item.width ?? 2, false);
          break;
        case "beam": {
          const r = Math.tan((Math.min(150, item.angle) * Math.PI) / 360) * item.length;
          const end: Vec3 = [item.apex[0] + item.axis[0] * item.length, item.apex[1] + item.axis[1] * item.length, item.apex[2] + item.axis[2] * item.length];
          const rim = circle(end, item.axis, r, 40);
          add(rim, true, item.color, 1.5, false);
          for (const index of [0, 10, 20, 30]) add([item.apex, rim[index]], false, item.color, 1.25, false);
          break;
        }
        case "handle":
        case "label":
          seen.add(`${item.kind}/${item.id}`);
          this.marker(item);
          break;
      }
    }
    for (const [key, marker] of this.markers) {
      if (seen.has(key)) continue;
      marker.element.remove();
      this.markers.delete(key);
    }

    for (const line of this.lines) {
      this.scene.remove(line);
      line.geometry.dispose();
      line.material.dispose();
    }
    this.lines = [...groups.values()].map((group) => {
      const geometry = new LineSegmentsGeometry().setPositions(group.segments);
      const material = new LineMaterial({ color: group.color, linewidth: group.width, dashed: group.dashed, dashSize: 0.06, gapSize: 0.045, transparent: true, depthTest: false });
      material.resolution.copy(this.size);
      const line = new LineSegments2(geometry, material);
      if (group.dashed) line.computeLineDistances();
      line.frustumCulled = false;
      this.scene.add(line);
      return line;
    });
  }

  private marker(item: Extract<OverlayItem, { kind: "handle" | "label" }>) {
    const key = `${item.kind}/${item.id}`;
    let marker = this.markers.get(key);
    if (!marker) {
      const element = document.createElement("div");
      element.dataset.marker = item.id;
      this.layer.append(element);
      marker = { element, position: new Vector3() };
      this.markers.set(key, marker);
    }
    marker.position.fromArray(item.position);
    const className = `studio-marker studio-${item.kind}${item.tone ? ` is-${item.tone}` : ""}${item.kind === "label" && item.above ? " is-above" : ""}`;
    if (marker.element.className !== className) marker.element.className = className;
    const text = item.kind === "label" ? item.text : "";
    if (marker.element.textContent !== text) marker.element.textContent = text;
    if (item.kind === "handle") marker.element.title = item.label;
  }

  get empty() {
    return this.lines.length === 0 && this.markers.size === 0;
  }

  render(renderer: WebGLRenderer, camera: Camera) {
    if (this.lines.length > 0) {
      const { autoClear } = renderer;
      renderer.autoClear = false;
      renderer.render(this.scene, camera);
      renderer.autoClear = autoClear;
    }
    for (const { element, position } of this.markers.values()) {
      a.copy(position).project(camera);
      const shown = a.z > -1 && a.z < 1 && Math.abs(a.x) < 1.05 && Math.abs(a.y) < 1.05;
      element.style.display = shown ? "" : "none";
      if (shown) element.style.transform = `translate(${((a.x + 1) / 2) * this.size.x}px, ${((1 - a.y) / 2) * this.size.y}px) translate(-50%, -50%)`;
    }
  }

  dispose() {
    this.set([]);
  }
}
