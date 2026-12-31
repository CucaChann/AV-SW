/** What the pointer does in the 3D view: select, move, aim, place and measure. */
import { openingOf, tiltLimit, type Catalog } from "../catalog/types";
import { resolveProduct } from "../catalog/resolve";
import { zoneForNew } from "../layout/zoning";
import { aimAt, aimPoint } from "../light/aiming";
import { addElement, addFixtures, addRun, newId, updateElement, updateFixture, updateRun } from "../model/operations";
import {
  dragElement,
  dragFixture,
  elementSize,
  placeFixtureAt,
  planeHit,
  settleFurniture,
  wallDistances,
  type Guide,
  type Ray,
} from "../model/placement";
import type { StudioStore } from "../model/store";
import type { Element, Fixture, LinearRun, ProductChoice, Selection, Vec3 } from "../model/types";
import { formatIlluminance, formatLength } from "../model/units";
import { ceilingHeightAt, elementFrame, nearestWall, roomTop } from "../scene/frames";
import type { LightSlot } from "../scene/types";
import type { OverlayItem } from "./overlay";
import { pickSurface, type SurfaceHit } from "./picking";
import type { StudioEngine } from "./studioEngine";

export type NewElement = Omit<Element, "id">;

export type Tool =
  | { kind: "select" }
  | { kind: "fixture"; product: ProductChoice }
  | { kind: "run"; product: ProductChoice }
  /** `surface` pieces go on whatever is under the pointer: a table, a shelf or the floor. */
  | { kind: "element"; element: NewElement; mount: "wall" | "floor" | "surface" }
  | { kind: "meter" };

const ACCENT = "#ffb454";
const QUIET = "#ffffff";
const AIM = "#7fd3ff";
/** Movement in pixels before a press counts as a drag. */
const DRAG_START = 5;

type Press = { id: number; x: number; y: number; moved: boolean; touch: boolean };
type Drag =
  | { kind: "fixture"; fixture: Fixture; plane: Vec3; normal: Vec3; grab: Vec3 }
  | { kind: "element"; element: Element; plane: Vec3; normal: Vec3; grab: Vec3; size: { width: number; height: number; depth: number } }
  | { kind: "run"; run: LinearRun; grab: Vec3; normal: Vec3 }
  | { kind: "handle"; handle: string };

export type Reading = {
  id: string;
  hit: SurfaceHit;
  geometry: StudioEngine["geometry"];
  lux: number;
  /** Light measured at the very spot over what is drawn there, which comes from the nearest corners of the surface. */
  share: number;
};

/** A surface this close to where it was read before is still the same one. */
const SAME_SURFACE = 0.02;
/** Readings are measured once the light has been still for this long, milliseconds. */
const STILL = 150;

export class StudioTools {
  tool: Tool = { kind: "select" };
  /** Show marks next to every light. */
  labels = false;
  readings: Reading[] = [];

  onTool: (tool: Tool) => void = () => {};
  /** Something was placed; the interface can show its settings. */
  onPlaced: (selection: Selection) => void = () => {};

  private press: Press | null = null;
  private drag: Drag | null = null;
  private guides: Guide[] = [];
  private hover: Selection = null;
  private preview: OverlayItem[] = [];
  private slot: LightSlot | null = null;
  private runStart: { point: Vec3; normal: Vec3 } | null = null;
  private pointer: { x: number; y: number } | null = null;
  private hoverFrame = 0;
  private measureTimer = 0;
  private readonly root: HTMLElement;

  constructor(
    private readonly engine: StudioEngine,
    private readonly store: StudioStore,
    private readonly catalog: () => Catalog,
  ) {
    this.root = engine.canvas.parentElement!;
    // Capture, so a drag can claim the pointer before the camera controls see it.
    this.root.addEventListener("pointerdown", this.down, true);
    this.root.addEventListener("pointermove", this.move);
    this.root.addEventListener("pointerup", this.up);
    this.root.addEventListener("pointercancel", this.cancelPress);
    this.root.addEventListener("pointerleave", this.leave);
    engine.onLight = this.readAgain;
  }

  setTool(tool: Tool) {
    this.tool = tool;
    this.preview = [];
    this.slot = null;
    this.runStart = null;
    this.hover = null;
    this.engine.canvas.style.cursor = tool.kind === "select" ? "" : "crosshair";
    this.onTool(tool);
    this.refresh();
  }

  setLabels(labels: boolean) {
    this.labels = labels;
    this.refresh();
  }

  clearReadings() {
    this.readings = [];
    this.refresh();
  }

  /** Readings follow the light, and go when the surface they were on has moved. */
  private readAgain = () => {
    const { engine } = this;
    if (this.readings.length === 0) return;
    this.readings = this.readings.flatMap((reading) => {
      const hit = reading.geometry === engine.geometry ? reading.hit : this.findAgain(reading.hit);
      return hit ? [{ ...reading, hit, geometry: engine.geometry, lux: engine.luxAt(hit) * reading.share }] : [];
    });
    this.measureSoon();
    this.refresh();
  };

  private measureSoon() {
    window.clearTimeout(this.measureTimer);
    this.measureTimer = window.setTimeout(() => void this.measureReadings(), STILL);
  }

  private async measureReadings() {
    const { engine, readings } = this;
    if (readings.length === 0) return;
    const measured = await engine.measure(
      Float32Array.from(readings.flatMap(({ hit }) => this.lifted(hit))),
      Float32Array.from(readings.flatMap(({ hit }) => hit.normal)),
    );
    // When something changed meanwhile, another measurement is on its way.
    if (!measured || this.readings !== readings) return;
    this.readings = readings.map((reading, i) => {
      const drawn = engine.luxAt(reading.hit);
      return { ...reading, lux: measured[i], share: drawn > 0.01 ? measured[i] / drawn : 1 };
    });
    this.refresh();
  }

  private findAgain({ point, normal }: SurfaceHit) {
    const from = point.map((value, i) => value + normal[i] * SAME_SURFACE) as Vec3;
    const hit = pickSurface(this.engine.pickables, from, [-normal[0], -normal[1], -normal[2]]);
    return hit && hit.distance < SAME_SURFACE * 2 ? hit : null;
  }

  // ---------------------------------------------------------------- pointer

  private down = (event: PointerEvent) => {
    if (event.button !== 0 || !event.isPrimary) {
      this.press = null;
      return;
    }
    const target = event.target as HTMLElement;
    const handle = target.dataset.marker;
    if (target !== this.engine.canvas && !handle) return;
    this.press = { id: event.pointerId, x: event.clientX, y: event.clientY, moved: false, touch: event.pointerType !== "mouse" };
    if (this.tool.kind !== "select") return;
    const drag = handle ? ({ kind: "handle", handle } as Drag) : this.grab(event.clientX, event.clientY);
    if (!drag) return;
    this.drag = drag;
    this.engine.rig.setEnabled(false);
    this.root.setPointerCapture(event.pointerId);
  };

  /** Starts moving the selected object when the press lands on it. */
  private grab(x: number, y: number): Drag | null {
    const { selection, document } = this.store.getState();
    if (!selection || selection.kind === "surface") return null;
    if (selection.kind === "element") {
      const hit = this.engine.pick(x, y);
      const element = document.elements.find((item) => item.id === selection.id);
      if (!element || !hit || hit.owner.kind !== "element" || hit.owner.id !== element.id) return null;
      const normal: Vec3 = element.wall ? elementFrame(document.room, element).z : [0, 1, 0];
      return { kind: "element", element, plane: hit.point, normal, grab: hit.point, size: this.sizeOf(element) };
    }
    const light = this.engine.pickLight(x, y);
    if (!light || light.kind !== selection.kind || light.id !== selection.id) return null;
    if (light.kind === "run") {
      const run = document.runs.find((item) => item.id === light.id);
      // Runs attached to millwork move with it.
      if (!run || run.slotId) return null;
      const grab = planeHit(this.engine.ray(x, y), run.start, run.normal);
      return grab ? { kind: "run", run, grab, normal: run.normal } : null;
    }
    const placed = this.engine.plan?.fixtures.find((item) => item.fixture.id === light.id);
    if (!placed) return null;
    const grab = planeHit(this.engine.ray(x, y), placed.position, placed.fixture.normal);
    return grab ? { kind: "fixture", fixture: placed.fixture, plane: placed.position, normal: placed.fixture.normal, grab } : null;
  }

  private sizeOf(element: Element) {
    const { room } = this.store.document;
    if (element.kind !== "model") return elementSize(element, room);
    const box = this.localBox(element);
    return box ? { width: box.high[0] - box.low[0], height: box.high[1] - box.low[1], depth: box.high[2] - box.low[2] } : elementSize(element, room);
  }

  private move = (event: PointerEvent) => {
    const { press } = this;
    this.pointer = { x: event.clientX, y: event.clientY };
    if (press && press.id === event.pointerId) {
      if (!press.moved && Math.hypot(event.clientX - press.x, event.clientY - press.y) < DRAG_START) return;
      press.moved = true;
      if (this.drag) this.continueDrag(this.drag, event.clientX, event.clientY);
      return;
    }
    if (event.pointerType === "mouse" && event.buttons === 0) this.scheduleHover();
  };

  private scheduleHover() {
    if (this.hoverFrame) return;
    this.hoverFrame = requestAnimationFrame(() => {
      this.hoverFrame = 0;
      if (this.pointer) this.updateHover(this.pointer.x, this.pointer.y);
    });
  }

  private up = (event: PointerEvent) => {
    const { press, drag } = this;
    this.press = null;
    if (drag) {
      this.drag = null;
      this.guides = [];
      this.engine.rig.setEnabled(true);
      if (this.root.hasPointerCapture(event.pointerId)) this.root.releasePointerCapture(event.pointerId);
      this.store.settle();
    }
    if (!press || press.id !== event.pointerId) return;
    if (press.moved) {
      this.refresh();
      return;
    }
    if (event.target !== this.engine.canvas && !drag) return;
    this.click(event.clientX, event.clientY, event.shiftKey);
  };

  private cancelPress = () => {
    this.press = null;
    if (!this.drag) return;
    this.drag = null;
    this.guides = [];
    this.engine.rig.setEnabled(true);
    this.store.settle();
    this.refresh();
  };

  private leave = () => {
    this.pointer = null;
    if (this.hover || this.preview.length > 0) {
      this.hover = null;
      this.preview = [];
      this.refresh();
    }
  };

  private continueDrag(drag: Drag, x: number, y: number) {
    const ray = this.engine.ray(x, y);
    const { store } = this;
    switch (drag.kind) {
      case "fixture": {
        const point = planeHit(ray, drag.plane, drag.normal);
        if (!point) return;
        const { position } = drag.fixture;
        const moved: Vec3 = [position[0] + point[0] - drag.grab[0], position[1] + point[1] - drag.grab[1], position[2] + point[2] - drag.grab[2]];
        const { patch, guides } = dragFixture(store.document, drag.fixture, moved);
        this.guides = guides;
        store.change((doc) => updateFixture(doc, drag.fixture.id, patch), { key: `move/${drag.fixture.id}` });
        return;
      }
      case "element": {
        const point = planeHit(ray, drag.plane, drag.normal);
        if (!point) return;
        const delta: Vec3 = [point[0] - drag.grab[0], point[1] - drag.grab[1], point[2] - drag.grab[2]];
        const patch = dragElement(store.document.room, drag.element, delta, drag.size);
        store.change((doc) => updateElement(doc, drag.element.id, patch), { key: `move/${drag.element.id}` });
        return;
      }
      case "run": {
        const point = planeHit(ray, drag.grab, drag.normal);
        if (!point) return;
        const shift = (v: Vec3): Vec3 => [v[0] + point[0] - drag.grab[0], v[1] + point[1] - drag.grab[1], v[2] + point[2] - drag.grab[2]];
        store.change((doc) => updateRun(doc, drag.run.id, { start: shift(drag.run.start), end: shift(drag.run.end) }), { key: `move/${drag.run.id}` });
        return;
      }
      case "handle":
        this.dragHandle(drag.handle, ray, x, y);
    }
  }

  private dragHandle(handle: string, ray: Ray, x: number, y: number) {
    const { selection, document } = this.store.getState();
    if (!selection) return;
    if (handle === "aim" && selection.kind === "fixture") {
      const placed = this.engine.plan?.fixtures.find((item) => item.fixture.id === selection.id);
      const hit = this.engine.pick(x, y);
      if (!placed || !hit) return;
      const { tilt, heading } = aimAt(placed.position, placed.fixture.normal, hit.point);
      const limit = tiltLimit(placed.product).degrees;
      const tidy = Math.round(heading) % 360;
      this.store.change((doc) => updateFixture(doc, selection.id, { tilt: Math.round(Math.min(limit, tilt)), heading: tidy }), { key: `aim/${selection.id}` });
      return;
    }
    if (handle === "turn" && selection.kind === "element") {
      const element = document.elements.find((item) => item.id === selection.id);
      if (!element) return;
      const point = planeHit(ray, [0, element.elevation, 0], [0, 1, 0]);
      if (!point) return;
      const degrees = (Math.atan2(point[0] - element.x, point[2] - element.z) * 180) / Math.PI;
      const snapped = Math.round(degrees / 5) * 5;
      this.store.change((doc) => updateElement(doc, element.id, { rotation: (snapped + 360) % 360 }), { key: `turn/${element.id}` });
      return;
    }
    if ((handle === "start" || handle === "end") && selection.kind === "run") {
      const run = document.runs.find((item) => item.id === selection.id);
      if (!run || run.slotId) return;
      const point = planeHit(ray, run.start, run.normal);
      if (!point) return;
      // Ends slide along the run, so it stays straight.
      const other = handle === "start" ? run.end : run.start;
      const own = handle === "start" ? run.start : run.end;
      const d: Vec3 = [own[0] - other[0], own[1] - other[1], own[2] - other[2]];
      const l = Math.hypot(...d) || 1;
      const reach = Math.max(0.1, ((point[0] - other[0]) * d[0] + (point[1] - other[1]) * d[1] + (point[2] - other[2]) * d[2]) / l);
      const next = d.map((value, i) => other[i] + (value / l) * reach) as Vec3;
      this.store.change((doc) => updateRun(doc, run.id, handle === "start" ? { start: next } : { end: next }), { key: `stretch/${run.id}` });
    }
  }

  // ---------------------------------------------------------------- clicks

  private click(x: number, y: number, keepTool: boolean) {
    const { tool, store, engine } = this;
    switch (tool.kind) {
      case "select":
        store.select(this.find(x, y));
        this.refresh();
        return;
      case "meter": {
        const hit = engine.pick(x, y);
        if (hit) {
          this.readings = [...this.readings.slice(-11), { id: newId("m"), hit, geometry: engine.geometry, lux: engine.luxAt(hit), share: 1 }];
          this.measureSoon();
        }
        this.refresh();
        return;
      }
      case "fixture": {
        const placed = this.fixtureAt(tool.product, x, y);
        if (!placed) return;
        const { guides: _guides, ...item } = placed;
        const zone = zoneForNew(store.document, this.catalog(), tool.product);
        const { document, ids } = addFixtures(zone.document, [{ ...item, zoneId: zone.zoneId }]);
        store.change(() => document, { selection: { kind: "fixture", id: ids[0] } });
        this.onPlaced({ kind: "fixture", id: ids[0] });
        return;
      }
      case "run": {
        this.placeRun(tool.product, x, y);
        return;
      }
      case "element": {
        const element = this.elementAt(tool, x, y);
        if (!element) return;
        const { document, id } = addElement(store.document, element);
        store.change(() => document, { selection: { kind: "element", id } });
        this.onPlaced({ kind: "element", id });
        if (!keepTool) this.setTool({ kind: "select" });
      }
    }
  }

  private find(x: number, y: number): Selection {
    const light = this.engine.pickLight(x, y, this.press?.touch ? 26 : 14);
    if (light) return { kind: light.kind, id: light.id };
    const hit = this.engine.pick(x, y);
    if (!hit) return null;
    return hit.owner.kind === "element" ? { kind: "element", id: hit.owner.id } : { kind: "surface", id: hit.owner.id };
  }

  private fixtureAt(product: ProductChoice, x: number, y: number) {
    const { document } = this.store;
    const resolved = resolveProduct(this.catalog(), product, document.ies);
    const { form } = resolved.option;
    const place = (hit: { point: Vec3; normal: Vec3 }) => placeFixtureAt(document, resolved.family, resolved.option, product, hit);
    const hit = this.engine.pick(x, y);
    const direct = hit ? place(hit) : null;
    if (direct) return direct;
    // From above, or with the ceiling out of sight, ceiling fixtures go straight up from the pointer.
    const lamp = form === "sconce" || form === "picture" || form === "step" || form === "table-lamp" || form === "floor-lamp";
    if (lamp || !this.engine.isOutside) return null;
    const ray = this.engine.ray(x, y);
    const point = planeHit(ray, [0, document.room.height, 0], [0, -1, 0]);
    if (!point || Math.abs(point[0]) > document.room.width / 2 || Math.abs(point[2]) > document.room.depth / 2) return null;
    return place({ point: [point[0], ceilingHeightAt(document.room, point[0], point[2]), point[2]], normal: [0, -1, 0] });
  }

  private elementAt(tool: Extract<Tool, { kind: "element" }>, x: number, y: number): NewElement | null {
    const { room } = this.store.document;
    const { element, mount } = tool;
    const hit = this.engine.pick(x, y, mount === "surface" ? undefined : (mesh) => mesh.owner.kind === "surface");
    if (!hit) return null;
    if (mount !== "wall") {
      if (hit.normal[1] < 0.7) return null;
      const size = elementSize({ ...element, id: "" }, room);
      const base: Element = { ...element, id: "", x: 0, z: 0 };
      const at = dragElement(room, base, [hit.point[0], 0, hit.point[2]], size);
      if (mount === "surface") return { ...element, wall: null, x: at.x ?? hit.point[0], z: at.z ?? hit.point[2], elevation: hit.point[1] };
      const settled = element.kind === "model" ? settleFurniture(room, at.x ?? 0, at.z ?? 0, size.depth) : {};
      return { ...element, wall: null, ...at, ...settled };
    }
    if (Math.abs(hit.normal[1]) > 0.4) return null;
    const { wall, along } = nearestWall(room, hit.point[0], hit.point[2]);
    const size = elementSize({ ...element, id: "", wall }, room);
    const start: Element = { ...element, id: "", wall, along: 0 };
    const frame = elementFrame(room, start);
    const delta: Vec3 = [frame.x[0] * along, 0, frame.x[2] * along];
    return { ...element, wall, ...dragElement(room, start, delta, size) };
  }

  // ---------------------------------------------------------------- linear runs

  /** Free edge for linear light under the pointer. */
  private slotAt(x: number, y: number, reach: number): LightSlot | null {
    const { engine } = this;
    const box = engine.canvas.getBoundingClientRect();
    const px = x - box.left;
    const py = y - box.top;
    const used = new Set(this.store.document.runs.map((run) => run.slotId));
    let best: LightSlot | null = null;
    let nearest = reach;
    for (const slot of engine.geometry?.slots ?? []) {
      if (used.has(slot.id)) continue;
      const a = engine.project(slot.start);
      const b = engine.project(slot.end);
      if (!a || !b) continue;
      const l2 = (b.x - a.x) ** 2 + (b.y - a.y) ** 2;
      const t = l2 > 0 ? Math.min(1, Math.max(0, ((px - a.x) * (b.x - a.x) + (py - a.y) * (b.y - a.y)) / l2)) : 0;
      const pixels = Math.hypot(a.x + (b.x - a.x) * t - px, a.y + (b.y - a.y) * t - py);
      if (pixels < nearest) {
        nearest = pixels;
        best = slot;
      }
    }
    return best;
  }

  private placeRun(product: ProductChoice, x: number, y: number) {
    const { store, engine } = this;
    if (!this.runStart) {
      const slot = this.slotAt(x, y, this.press?.touch ? 34 : 22);
      if (slot) {
        const zone = zoneForNew(store.document, this.catalog(), product, slot);
        const { document, id } = addRun(zone.document, { product, slot, zoneId: zone.zoneId });
        store.change(() => document, { selection: { kind: "run", id } });
        this.onPlaced({ kind: "run", id });
        return;
      }
      const hit = engine.pick(x, y);
      if (hit) this.runStart = { point: hit.point, normal: hit.normal };
      this.refresh();
      return;
    }
    const end = this.runEnd(x, y);
    const { point: start, normal } = this.runStart;
    this.runStart = null;
    this.preview = [];
    if (!end || Math.hypot(end[0] - start[0], end[1] - start[1], end[2] - start[2]) < 0.05) {
      this.refresh();
      return;
    }
    const lift = (p: Vec3): Vec3 => [p[0] + normal[0] * 0.012, p[1] + normal[1] * 0.012, p[2] + normal[2] * 0.012];
    const zone = zoneForNew(store.document, this.catalog(), product);
    const { document, id } = addRun(zone.document, { product, start: lift(start), end: lift(end), normal, zoneId: zone.zoneId });
    store.change(() => document, { selection: { kind: "run", id } });
    this.onPlaced({ kind: "run", id });
  }

  /** Second point of a drawn run, held to the room's axes. */
  private runEnd(x: number, y: number): Vec3 | null {
    if (!this.runStart) return null;
    const { point: start, normal } = this.runStart;
    const end = planeHit(this.engine.ray(x, y), start, normal);
    if (!end) return null;
    const d = [end[0] - start[0], end[1] - start[1], end[2] - start[2]];
    const main = d.reduce((best, value, axis) => (Math.abs(value) > Math.abs(d[best]) ? axis : best), 0);
    const length = Math.round(d[main] / 0.0254) * 0.0254;
    const result: Vec3 = [...start];
    result[main] += length;
    return result;
  }

  // ---------------------------------------------------------------- hover and overlay

  private updateHover(x: number, y: number) {
    const { tool, engine } = this;
    const { document } = this.store;
    this.preview = [];
    if (tool.kind === "select") {
      const found = this.find(x, y);
      const hover = found && found.kind !== "surface" ? found : null;
      const changed = hover?.kind !== this.hover?.kind || hover?.id !== this.hover?.id;
      this.hover = hover;
      engine.canvas.style.cursor = hover ? (this.isSelected(hover) ? "move" : "pointer") : "";
      if (changed) this.refresh();
      return;
    }
    if (tool.kind === "fixture") {
      const placed = this.fixtureAt(tool.product, x, y);
      if (placed) {
        const resolved = resolveProduct(this.catalog(), tool.product, document.ies);
        const radius = Math.max(0.04, openingOf(resolved) / 2 + 0.02);
        this.preview.push({ kind: "ring", center: placed.position, normal: placed.normal, radius, color: ACCENT, width: 3 });
        this.preview.push(...placed.guides.map((points) => ({ kind: "line" as const, points, color: AIM, width: 1.5, dashed: true })));
        if (placed.normal[1] < -0.7) this.preview.push(...this.dimensions(placed.position));
      }
    } else if (tool.kind === "run") {
      if (this.runStart) {
        const end = this.runEnd(x, y);
        if (end) {
          const { point: start } = this.runStart;
          this.preview.push({ kind: "line", points: [start, end], color: ACCENT, width: 4 });
          const length = Math.hypot(end[0] - start[0], end[1] - start[1], end[2] - start[2]);
          this.preview.push({ kind: "label", id: "length", position: end, text: formatLength(length, document.view.units), tone: "accent" });
        }
      } else {
        this.slot = this.slotAt(x, y, 22);
        if (this.slot) {
          this.preview.push({ kind: "line", points: [this.slot.start, this.slot.end], color: ACCENT, width: 5 });
          const middle = this.slot.start.map((value, i) => (value + this.slot!.end[i]) / 2) as Vec3;
          const length = Math.hypot(...this.slot.start.map((value, i) => value - this.slot!.end[i]));
          this.preview.push({ kind: "label", id: "slot", position: middle, text: `${this.slot.label}  ${formatLength(length, document.view.units)}`, tone: "accent" });
        }
      }
    } else if (tool.kind === "element") {
      const element = this.elementAt(tool, x, y);
      if (element) this.preview.push(...this.boxOf({ ...element, id: "" }, elementSize({ ...element, id: "" }, document.room), ACCENT));
    } else {
      const hit = engine.pick(x, y);
      if (hit) {
        this.preview.push({ kind: "ring", center: this.lifted(hit), normal: hit.normal, radius: 0.05, color: ACCENT });
        this.preview.push({ kind: "label", id: "lux", position: this.lifted(hit), text: formatIlluminance(engine.luxAt(hit), document.view.units), tone: "accent", above: true });
      }
    }
    this.refresh();
  }

  private lifted(hit: SurfaceHit): Vec3 {
    return [hit.point[0] + hit.normal[0] * 0.004, hit.point[1] + hit.normal[1] * 0.004, hit.point[2] + hit.normal[2] * 0.004];
  }

  private isSelected(item: Selection) {
    const { selection } = this.store.getState();
    return selection !== null && item !== null && selection.kind === item.kind && selection.id === item.id;
  }

  /** Rebuilds everything drawn over the picture. Call after any change to the document, selection or tool. */
  refresh() {
    const { selection, document } = this.store.getState();
    const { engine } = this;
    const items: OverlayItem[] = [];
    if (this.labels) {
      for (const placed of engine.plan?.fixtures ?? []) items.push({ kind: "label", id: placed.fixture.id, position: placed.position, text: placed.fixture.tag, tone: "quiet" });
      for (const placed of engine.plan?.runs ?? []) {
        const middle = placed.start.map((value, i) => (value + placed.end[i]) / 2) as Vec3;
        items.push({ kind: "label", id: placed.run.id, position: middle, text: placed.run.tag, tone: "quiet" });
      }
    }
    if (this.tool.kind === "run" && !this.runStart) {
      const used = new Set(document.runs.map((run) => run.slotId));
      for (const slot of engine.geometry?.slots ?? []) {
        if (!used.has(slot.id) && slot !== this.slot) items.push({ kind: "line", points: [slot.start, slot.end], color: AIM, width: 2 });
      }
    }
    if (this.hover && !this.isSelected(this.hover)) items.push(...this.outline(this.hover, QUIET, false));
    if (selection) items.push(...this.outline(selection, ACCENT, true));
    items.push(...this.guides.map((points) => ({ kind: "line" as const, points, color: AIM, width: 1.5, dashed: true })));
    for (const { id, hit, lux } of this.readings) {
      items.push({ kind: "ring", center: hit.point, normal: hit.normal, radius: 0.03, color: QUIET });
      items.push({ kind: "label", id, position: hit.point, text: formatIlluminance(lux, document.view.units), above: true });
    }
    items.push(...this.preview);
    engine.setOverlay(items);
  }

  private outline(item: NonNullable<Selection>, color: string, selected: boolean): OverlayItem[] {
    const { engine } = this;
    const { document } = this.store;
    if (item.kind === "surface") return [];
    if (item.kind === "element") {
      const element = document.elements.find((entry) => entry.id === item.id);
      const box = element && this.localBox(element);
      if (!element || !box) return [];
      const lines = this.frameLines(element, box.low, box.high, color, selected ? 2 : 1.5);
      if (selected && !element.wall && this.tool.kind === "select") {
        const frame = elementFrame(document.room, element);
        const reach = box.high[2] + 0.28;
        const at = (z: number): Vec3 => [frame.origin[0] + frame.z[0] * z, frame.origin[1] + 0.02, frame.origin[2] + frame.z[2] * z];
        lines.push({ kind: "line", points: [at(box.high[2]), at(reach)], color, width: 2 });
        lines.push({ kind: "handle", id: "turn", position: at(reach), label: "Turn", tone: "accent" });
      }
      return lines;
    }
    if (item.kind === "run") {
      const placed = engine.plan?.runs.find((entry) => entry.run.id === item.id);
      if (!placed) return [];
      const items: OverlayItem[] = [{ kind: "line", points: [placed.start, placed.end], color, width: selected ? 4 : 3 }];
      if (selected) {
        items.push({ kind: "label", id: "run-length", position: placed.start.map((value, i) => (value + placed.end[i]) / 2) as Vec3, text: `${placed.run.tag}  ${formatLength(placed.length, document.view.units)}`, tone: "accent" });
        if (!placed.run.slotId && this.tool.kind === "select") {
          items.push({ kind: "handle", id: "start", position: placed.start, label: "Start", tone: "accent" });
          items.push({ kind: "handle", id: "end", position: placed.end, label: "End", tone: "accent" });
        }
      }
      return items;
    }
    const placed = engine.plan?.fixtures.find((entry) => entry.fixture.id === item.id);
    if (!placed) return [];
    const { fixture, product, position, axis } = placed;
    const radius = Math.max(0.045, openingOf(product) / 2 + 0.025);
    const items: OverlayItem[] = [{ kind: "ring", center: position, normal: fixture.normal, radius, color, width: selected ? 3 : 2 }];
    if (!selected) return items;
    const reach = this.beamReach(position, axis);
    if (product.beamDeg !== null) items.push({ kind: "beam", apex: position, axis, angle: product.beamDeg, length: reach, color });
    if (tiltLimit(product).degrees > 0 && this.tool.kind === "select") {
      const target = position.map((value, i) => value + axis[i] * reach) as Vec3;
      items.push({ kind: "line", points: [position, target], color: AIM, width: 1.5, dashed: true });
      items.push({ kind: "handle", id: "aim", position: target, label: "Aim", tone: "aim" });
    }
    if (fixture.normal[1] < -0.7) items.push(...this.dimensions(fixture.position));
    return items;
  }

  /** How far a beam travels before it lands on something. */
  private beamReach(position: Vec3, axis: Vec3) {
    const { room } = this.store.document;
    const start = position.map((value, i) => value + axis[i] * 0.03) as Vec3;
    const hit = pickSurface(this.engine.pickables, start, axis);
    if (hit) return hit.distance + 0.03;
    const end = aimPoint(position, axis, { width: room.width, depth: room.depth, top: roomTop(room) });
    return Math.max(0.3, Math.hypot(end[0] - position[0], end[1] - position[1], end[2] - position[2]));
  }

  private dimensions(point: Vec3): OverlayItem[] {
    const { room, view } = this.store.document;
    return wallDistances(room, [point[0], point[1] - 0.01, point[2]]).flatMap(({ wall, distance, from, to }): OverlayItem[] => [
      { kind: "line", points: [from, to], color: QUIET, width: 1 },
      { kind: "label", id: `to-${wall}`, position: from.map((value, i) => (value + to[i]) / 2) as Vec3, text: formatLength(distance, view.units) },
    ]);
  }

  /** Bounds of an element in its own axes, from the meshes on screen. */
  private localBox(element: Element): { low: Vec3; high: Vec3 } | null {
    const frame = elementFrame(this.store.document.room, element);
    const low: Vec3 = [Infinity, Infinity, Infinity];
    const high: Vec3 = [-Infinity, -Infinity, -Infinity];
    for (const { positions } of this.engine.meshesOf(element.id)) {
      for (let i = 0; i < positions.length; i += 3) {
        const d = [positions[i] - frame.origin[0], positions[i + 1] - frame.origin[1], positions[i + 2] - frame.origin[2]];
        for (const [axis, v] of [frame.x, frame.y, frame.z].entries()) {
          const value = d[0] * v[0] + d[1] * v[1] + d[2] * v[2];
          if (value < low[axis]) low[axis] = value;
          if (value > high[axis]) high[axis] = value;
        }
      }
    }
    return low[0] <= high[0] ? { low, high } : null;
  }

  private boxOf(element: Element, size: { width: number; height: number; depth: number }, color: string) {
    const depth: [number, number] = element.wall ? [0, size.depth] : [-size.depth / 2, size.depth / 2];
    return this.frameLines(element, [-size.width / 2, 0, depth[0]], [size.width / 2, size.height, depth[1]], color, 2);
  }

  private frameLines(element: Element, low: Vec3, high: Vec3, color: string, width: number): OverlayItem[] {
    const frame = elementFrame(this.store.document.room, element);
    const pad = 0.006;
    const at = (x: number, y: number, z: number): Vec3 =>
      [0, 1, 2].map((i) => frame.origin[i] + frame.x[i] * x + frame.y[i] * y + frame.z[i] * z) as Vec3;
    const corners = (y: number): Vec3[] => [
      at(low[0] - pad, y, low[2] - pad),
      at(high[0] + pad, y, low[2] - pad),
      at(high[0] + pad, y, high[2] + pad),
      at(low[0] - pad, y, high[2] + pad),
    ];
    const bottom = corners(low[1] - pad);
    const top = corners(high[1] + pad);
    return [
      { kind: "line", points: bottom, closed: true, color, width },
      { kind: "line", points: top, closed: true, color, width },
      ...bottom.map((point, i): OverlayItem => ({ kind: "line", points: [point, top[i]], color, width })),
    ];
  }

  /** Moves the selection by whole steps, for the arrow keys. Directions are as seen on screen. */
  nudge(right: number, up: number, step = 0.0254) {
    const { selection, document } = this.store.getState();
    if (!selection || selection.kind === "surface") return;
    const { position, target } = this.engine.rig.pose();
    const dx = target[0] - position[0];
    const dz = target[2] - position[2];
    // Whichever room axis is closest to "away from the viewer".
    const plan = this.engine.rig.mode === "plan";
    const forward: Vec3 = plan ? [0, 0, -1] : Math.abs(dx) > Math.abs(dz) ? [Math.sign(dx), 0, 0] : [0, 0, Math.sign(dz) || -1];
    const side: Vec3 = [-forward[2], 0, forward[0]];
    const delta: Vec3 = [(side[0] * right + forward[0] * up) * step, 0, (side[2] * right + forward[2] * up) * step];
    if (selection.kind === "element") {
      const element = document.elements.find((item) => item.id === selection.id);
      if (!element) return;
      const wallDelta: Vec3 = element.wall ? [side[0] * right * step, up * step, side[2] * right * step] : delta;
      this.store.change((doc) => updateElement(doc, element.id, nudged(element, wallDelta, document.room, this.sizeOf(element))));
    } else if (selection.kind === "fixture") {
      const fixture = document.fixtures.find((item) => item.id === selection.id);
      if (!fixture) return;
      const vertical = Math.abs(fixture.normal[1]) < 0.7;
      const move: Vec3 = vertical ? [side[0] * right * step, up * step, side[2] * right * step] : delta;
      const n = fixture.normal;
      const off = move[0] * n[0] + move[1] * n[1] + move[2] * n[2];
      const next = fixture.position.map((value, i) => value + move[i] - n[i] * off) as Vec3;
      if (!vertical) next[1] = fixture.normal[1] < 0 ? ceilingHeightAt(document.room, next[0], next[2]) : fixture.position[1];
      this.store.change((doc) => updateFixture(doc, fixture.id, { position: next }));
    }
  }

  dispose() {
    cancelAnimationFrame(this.hoverFrame);
    window.clearTimeout(this.measureTimer);
    this.root.removeEventListener("pointerdown", this.down, true);
    this.root.removeEventListener("pointermove", this.move);
    this.root.removeEventListener("pointerup", this.up);
    this.root.removeEventListener("pointercancel", this.cancelPress);
    this.root.removeEventListener("pointerleave", this.leave);
  }
}

/** Arrow keys move by exactly one step, without snapping back. */
function nudged(element: Element, delta: Vec3, room: Parameters<typeof dragElement>[0], size: Parameters<typeof dragElement>[3]) {
  if (!element.wall) {
    const limitX = Math.max(0, room.width / 2 - 0.1);
    const limitZ = Math.max(0, room.depth / 2 - 0.1);
    return {
      x: Math.min(limitX, Math.max(-limitX, element.x + delta[0])),
      z: Math.min(limitZ, Math.max(-limitZ, element.z + delta[2])),
    };
  }
  const { x } = elementFrame(room, element);
  const along = element.along + delta[0] * x[0] + delta[2] * x[2];
  const top = Math.max(0, roomTop(room) - size.height);
  return { along, elevation: Math.min(top, Math.max(0, element.elevation + delta[1])) };
}
