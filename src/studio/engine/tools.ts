/** What the pointer does in the 3D view: select, move, aim, place and measure. */
import { extentOf, lineOf, outlineOf, rowOf, type Row } from "../catalog/bodies";
import { FORMS, isHangingLine } from "../catalog/forms";
import { tiltLimit, type Catalog } from "../catalog/types";
import { resolveProduct } from "../catalog/resolve";
import { zoneForNew } from "../layout/zoning";
import { aimedAt, aimFixture } from "../light/aiming";
import { dropOf, fixtureAxes, openingFaces } from "../light/assemble";
import { cross, dot, normalize } from "../light/lights";
import { atHeight, cablesOf, hangLine, hangRange, lineFrom, lineTo, moveLine, settleLine, type Line } from "../model/hanging";
import { addElement, addFixtures, addRun, moveElement, newId, updateFixture, updateRun } from "../model/operations";
import {
  CHANNEL_LIFT,
  dragElement,
  dragFixture,
  dragOnCeiling,
  dropRange,
  elementSize,
  holdPiece,
  movedTo,
  nudgeElement,
  nudgeFixture,
  placeFixtureAt,
  planeHit,
  roomAhead,
  settleFurniture,
  slideRun,
  toGrid,
  wallDistances,
  type Guide,
  type Look,
  type Move,
  type Ray,
} from "../model/placement";
import { loadOf, type Load } from "../model/standing";
import type { StudioStore } from "../model/store";
import type { Element, Fixture, LinearRun, ProductChoice, Selection, Vec3, WallId } from "../model/types";
import { formatIlluminance, formatLength } from "../model/units";
import { getElementDefinition } from "../scene/elements";
import type { ElementSize } from "../scene/elements/builder";
import { ceilingHeightAt, elementFrame, headingToVector, nearestWall, roomTop, wallFrame } from "../scene/frames";
import { isIn, shellOf, spaceAt } from "../scene/shell";
import type { LightSlot } from "../scene/types";
import type { OverlayItem } from "./overlay";
import { pickSurface, type Pickable, type SurfaceHit } from "./picking";
import type { StudioEngine } from "./studioEngine";

export type NewElement = Omit<Element, "id">;

export type Tool =
  | { kind: "select" }
  | { kind: "fixture"; product: ProductChoice }
  | { kind: "run"; product: ProductChoice }
  /** `surface` pieces go on whatever is under the pointer: a table, a shelf or the floor. */
  | { kind: "element"; element: NewElement; mount: "wall" | "floor" | "ceiling" | "surface" }
  | { kind: "meter" };

const ACCENT = "#ffb454";
const QUIET = "#ffffff";
const AIM = "#7fd3ff";
/** Movement in pixels before a press counts as a drag. */
const DRAG_START = 5;
/** From the lower edge of what hangs to the handle that sets its height, metres. */
const HANDLE_BELOW = 0.12;

/** Rectangle around a light with several cells in a row, so far below what it is mounted on. */
function aroundRow({ position, normal, heading = 0 }: Pick<Fixture, "position" | "normal"> & { heading?: number }, { kind, length, width, across }: Row, below = 0): Vec3[] {
  const { axis, front } = fixtureAxes({ normal, tilt: 0, heading });
  const side = cross(front, axis);
  const [long, short] = [length / 2 + 0.02, (kind === "heads" ? Math.max(width, across) : width) / 2 + 0.02];
  return [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([u, v]) => position.map((value, i) => value + normal[i] * below + side[i] * long * u + front[i] * short * v) as Vec3);
}

type Press = { id: number; x: number; y: number; moved: boolean; touch: boolean };
type Drag =
  | { kind: "fixture"; fixture: Fixture; look: Look; plane: Vec3; normal: Vec3; grab: Vec3 }
  | { kind: "element"; element: Element; load: Load; plane: Vec3; normal: Vec3; grab: Vec3; size: ElementSize }
  /** `hangs` is what a line on cables looks like. */
  | { kind: "run"; run: LinearRun; grab: Vec3; normal: Vec3; hangs: Look | null }
  /** `load` is what turns along with the selected piece. */
  | { kind: "handle"; handle: string; load: Load | null };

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
/** Switches and speakers go this far off a wall at most, on what is built in front of it, metres. */
const FARTHEST = 1;
/** Where to look for what a device is on: its middle and close to its corners. */
const SAMPLES: Array<[number, number]> = [[0, 0], [-0.8, -0.8], [0.8, -0.8], [0.8, 0.8], [-0.8, 0.8]];
/** Stone and tufting stand out by up to this much, metres. A plate lies on what stands out. */
const RELIEF = 0.02;
/** Clicking this close to the usual height of a switch or an outlet puts it at that height, metres. */
const USUAL = 0.3;

type Spot = { x: number; y: number };

/** How far a point is from an outline, and whether it is inside. */
function toOutline(point: Spot, outline: Spot[]) {
  let distance = Infinity;
  let left = 0;
  outline.forEach((from, i) => {
    const to = outline[(i + 1) % outline.length];
    const [dx, dy] = [to.x - from.x, to.y - from.y];
    const [px, py] = [point.x - from.x, point.y - from.y];
    const t = Math.min(1, Math.max(0, (px * dx + py * dy) / (dx * dx + dy * dy || 1)));
    distance = Math.min(distance, Math.hypot(px - dx * t, py - dy * t));
    left += Math.sign(dx * py - dy * px);
  });
  return { distance, inside: Math.abs(left) === outline.length };
}

const middleOf = ({ start, end }: Line) => start.map((value, i) => (value + end[i]) / 2) as Vec3;
const lengthOf = ({ start, end }: Line) => Math.hypot(end[0] - start[0], end[1] - start[1], end[2] - start[2]);

const isDevice = ({ kind }: Pick<Element, "kind">) => getElementDefinition(kind)?.group === "Devices";

/** Whether switches and speakers can be mounted on something: millwork, a backsplash, a chimney breast. */
function holdsDevices({ kind, wall }: Element) {
  const group = getElementDefinition(kind)?.group;
  return wall !== null && kind !== "art" && kind !== "display" && (group === "Millwork" || group === "Kitchen and bath" || group === "Features");
}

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
    const drag = handle ? this.grabHandle(handle) : this.grab(event.clientX, event.clientY);
    if (!drag) return;
    this.drag = drag;
    this.engine.rig.setEnabled(false);
    this.root.setPointerCapture(event.pointerId);
  };

  private grabHandle(handle: string): Drag {
    const { selection, document } = this.store.getState();
    const element = selection?.kind === "element" ? document.elements.find((item) => item.id === selection.id) : undefined;
    return { kind: "handle", handle, load: element ? loadOf(document, element) : null };
  }

  /** Starts moving the selected object when the press lands on it. */
  private grab(x: number, y: number): Drag | null {
    const { selection, document } = this.store.getState();
    if (!selection || selection.kind === "surface") return null;
    if (selection.kind === "element") {
      const hit = this.engine.pick(x, y);
      const element = document.elements.find((item) => item.id === selection.id);
      if (!element) return null;
      const frame = elementFrame(document.room, element);
      const normal: Vec3 = element.wall ? frame.z : [0, 1, 0];
      const onIt = hit?.owner.kind === "element" && hit.owner.id === element.id;
      const beside = !onIt && this.deviceAt(x, y, hit)?.id === element.id;
      const point = onIt ? hit.point : beside ? planeHit(this.engine.ray(x, y), frame.origin, normal) : null;
      return point && { kind: "element", element, load: loadOf(document, element), plane: point, normal, grab: point, size: this.sizeOf(element) };
    }
    const light = this.engine.pickLight(x, y);
    if (!light || light.kind !== selection.kind || light.id !== selection.id) return null;
    if (light.kind === "run") {
      const run = document.runs.find((item) => item.id === light.id);
      // Runs attached to millwork move with it.
      if (!run || run.slotId) return null;
      const grab = planeHit(this.engine.ray(x, y), run.start, run.normal);
      return grab ? { kind: "run", run, grab, normal: run.normal, hangs: this.hangs(run.product) } : null;
    }
    const placed = this.engine.plan?.fixtures.find((item) => item.fixture.id === light.id);
    if (!placed) return null;
    const grab = planeHit(this.engine.ray(x, y), placed.position, placed.fixture.normal);
    return grab ? { kind: "fixture", fixture: placed.fixture, look: placed.product, plane: placed.position, normal: placed.fixture.normal, grab } : null;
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
        const { patch, guides } = dragFixture(store.document, drag.fixture, moved, drag.look);
        this.guides = guides;
        store.change((doc) => updateFixture(doc, drag.fixture.id, patch), { key: `move/${drag.fixture.id}` });
        return;
      }
      case "element": {
        const point = planeHit(ray, drag.plane, drag.normal);
        if (!point) return;
        const delta: Vec3 = [point[0] - drag.grab[0], point[1] - drag.grab[1], point[2] - drag.grab[2]];
        const { move, guides } = drag.element.ceiling
          ? dragOnCeiling(store.document, drag.element, delta, drag.size)
          : { move: dragElement(store.document.room, drag.element, delta, drag.size), guides: [] };
        this.guides = guides;
        const patch = this.onItsBacking(drag.element, move, drag.size);
        store.change((doc) => moveElement(doc, drag.element.id, patch, drag.load), { key: `move/${drag.element.id}` });
        return;
      }
      case "run": {
        const point = planeHit(ray, drag.grab, drag.normal);
        if (!point) return;
        const delta: Vec3 = [point[0] - drag.grab[0], point[1] - drag.grab[1], point[2] - drag.grab[2]];
        const { line, guides } = drag.hangs ? moveLine(store.document, drag.run, delta, drag.hangs, true) : { line: slideRun(store.document.room, drag.run, delta), guides: [] };
        this.guides = guides;
        store.change((doc) => updateRun(doc, drag.run.id, line), { key: `move/${drag.run.id}` });
        return;
      }
      case "handle":
        this.dragHandle(drag, ray, x, y);
    }
  }

  private dragHandle({ handle, load }: Extract<Drag, { kind: "handle" }>, ray: Ray, x: number, y: number) {
    const { selection, document } = this.store.getState();
    if (!selection) return;
    if (handle === "aim" && selection.kind === "fixture") {
      const placed = this.engine.plan?.fixtures.find((item) => item.fixture.id === selection.id);
      const hit = this.engine.pick(x, y);
      if (!placed || !hit) return;
      const { tilt, heading } = aimFixture(placed, hit.point);
      const limit = tiltLimit(placed.product).degrees;
      const tidy = Math.round(heading) % 360;
      this.store.change((doc) => updateFixture(doc, selection.id, { tilt: Math.round(Math.min(limit, tilt)), heading: tidy }), { key: `aim/${selection.id}` });
      return;
    }
    /** The height that someone points at, up and down in the upright plane through a place that faces the viewer. */
    const pointedAt = (place: Vec3) => {
      const { position, target } = this.engine.rig.pose();
      const point = planeHit(ray, place, normalize([position[0] - target[0], 0, position[2] - target[2]]));
      return point && toGrid(point[1] + HANDLE_BELOW);
    };
    if (handle === "height" && selection.kind === "run") {
      const run = document.runs.find((item) => item.id === selection.id);
      const look = run && this.hangs(run.product);
      const edge = look && pointedAt(middleOf(run));
      if (edge === null || edge === undefined || !look) return;
      const [low, high] = hangRange(document, run, look);
      const y = Math.min(high, Math.max(low, edge + lineOf(look).before));
      this.store.change((doc) => updateRun(doc, run.id, atHeight(run, y)), { key: `height/${run.id}` });
      return;
    }
    if (handle === "height" && selection.kind === "fixture") {
      const placed = this.engine.plan?.fixtures.find((item) => item.fixture.id === selection.id);
      const edge = placed && pointedAt(placed.position);
      if (!placed || edge === null || edge === undefined) return;
      const { fixture, product } = placed;
      const [least, most] = dropRange(document, fixture.position, product, fixture.heading);
      const drop = Math.min(most, Math.max(least, fixture.position[1] - edge - extentOf(product).below));
      this.store.change((doc) => updateFixture(doc, selection.id, { drop }), { key: `height/${selection.id}` });
      return;
    }
    if (handle === "turn" && selection.kind === "element" && load) {
      const element = document.elements.find((item) => item.id === selection.id);
      if (!element) return;
      const point = planeHit(ray, elementFrame(document.room, element).origin, [0, 1, 0]);
      if (!point) return;
      const degrees = (Math.atan2(point[0] - element.x, point[2] - element.z) * 180) / Math.PI;
      const snapped = Math.round(degrees / 5) * 5;
      const rotation = (snapped + 360) % 360;
      const patch = element.ceiling ? holdPiece(document.room, { ...element, rotation }) : { rotation };
      this.store.change((doc) => moveElement(doc, element.id, patch, load), { key: `turn/${element.id}` });
      return;
    }
    if ((handle === "start" || handle === "end") && selection.kind === "run") {
      const run = document.runs.find((item) => item.id === selection.id);
      if (!run || run.slotId) return;
      // In the plane of the handles, which is as far out as the profile is deep.
      const placed = this.engine.plan?.runs.find((item) => item.run.id === run.id);
      const point = planeHit(ray, (placed ?? run).start, run.normal);
      if (!point) return;
      // Ends slide along the run, so it stays straight.
      const other = handle === "start" ? run.end : run.start;
      const own = handle === "start" ? run.start : run.end;
      const d: Vec3 = [own[0] - other[0], own[1] - other[1], own[2] - other[2]];
      const l = Math.hypot(...d) || 1;
      const way = d.map((value) => value / l) as Vec3;
      const wanted = (point[0] - other[0]) * way[0] + (point[1] - other[1]) * way[1] + (point[2] - other[2]) * way[2];
      const reach = Math.max(0.1, Math.min(wanted, roomAhead(document.room, other, run.normal, way)));
      const next = way.map((value, i) => other[i] + value * reach) as Vec3;
      const line = handle === "start" ? { start: next, end: run.end } : { start: run.start, end: next };
      const look = this.hangs(run.product);
      this.store.change((doc) => updateRun(doc, run.id, look ? settleLine(doc, line, look) : line), { key: `stretch/${run.id}` });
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
        const zone = zoneForNew(store.document, this.catalog(), tool.product, null, item);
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
        const placed = this.elementAt(tool, x, y);
        if (!placed) return;
        const { document, id } = addElement(store.document, placed.element);
        store.change(() => document, { selection: { kind: "element", id } });
        this.onPlaced({ kind: "element", id });
        if (!keepTool) this.setTool({ kind: "select" });
      }
    }
  }

  private find(x: number, y: number): Selection {
    const light = this.engine.pickLight(x, y, this.press?.touch ? 26 : 14);
    const hit = this.engine.pick(x, y);
    const device = this.deviceAt(x, y, hit);
    // Between a light and a speaker next to it, the closer one is meant.
    if (device && (!light || light.distance > device.pixels)) return { kind: "element", id: device.id };
    if (light) return { kind: light.kind, id: light.id };
    if (!hit) return null;
    return hit.owner.kind === "element" ? { kind: "element", id: hit.owner.id } : { kind: "surface", id: hit.owner.id };
  }

  /**
   * The switch or speaker under the pointer, or a few pixels from it: from across
   * the room it isn't much larger than that. On the plan, and once it is selected,
   * what is on the ceiling is outlined, and can be picked though the ceiling isn't
   * drawn.
   */
  private deviceAt(x: number, y: number, hit: SurfaceHit | null): { id: string; pixels: number } | null {
    const { engine } = this;
    const { room, elements } = this.store.document;
    const devices = elements.filter(isDevice);
    const direct = hit?.owner.kind === "element" ? hit.owner.id : null;
    if (devices.some(({ id }) => id === direct)) return { id: direct!, pixels: 0 };
    if (devices.length === 0) return null;
    const box = engine.canvas.getBoundingClientRect();
    let best: { id: string; pixels: number } | null = null;
    for (const device of devices) {
      const { width, height, depth } = elementSize(device, room);
      const { origin, x: right, y: up, z: front } = elementFrame(room, device);
      const [across, away] = [right, device.wall ? up : front];
      const tall = device.wall ? height : depth;
      const start = device.wall ? 0 : -0.5;
      const onPage = (a: number, b: number) => {
        const at = engine.project(origin.map((value, k) => value + across[k] * width * a + away[k] * tall * (b + start)) as Vec3);
        return at && { x: at.x + box.left, y: at.y + box.top };
      };
      const corners = [onPage(-0.5, 0), onPage(0.5, 0), onPage(0.5, 1), onPage(-0.5, 1)];
      const middle = onPage(0, 0.5);
      if (!middle || !corners.every((corner) => corner !== null)) continue;
      const { distance, inside } = toOutline({ x, y }, corners);
      const unseen = () => !engine.meshesOf(device.id).some(({ visible }) => visible);
      const outlined = device.ceiling === true && (engine.rig.mode === "plan" || (this.isSelected({ kind: "element", id: device.id }) && unseen()));
      // Something else is in front of it there.
      if (inside && !outlined) continue;
      const pixels = inside ? 0 : distance;
      if (pixels > (this.press?.touch ? 18 : 6) || (best && best.pixels <= pixels)) continue;
      // Not through a sofa or a wall.
      const seen = outlined ? null : engine.pick(middle.x, middle.y);
      if (outlined || (seen?.owner.kind === "element" && seen.owner.id === device.id)) best = { id: device.id, pixels };
    }
    return best;
  }

  private fixtureAt(product: ProductChoice, x: number, y: number) {
    const { document } = this.store;
    const resolved = resolveProduct(this.catalog(), product, document.ies);
    const place = (hit: { point: Vec3; normal: Vec3 }) => placeFixtureAt(document, resolved.family, resolved.option, product, hit);
    const hit = this.engine.pick(x, y);
    const direct = hit ? place(hit) : null;
    if (direct) return direct;
    const { mount } = FORMS[resolved.option.form];
    // People point at the table that a pendant is for, or at what is on it.
    const over = mount === "pendant" && hit && this.hasAbove(hit) ? this.ceilingOver(hit.point) : null;
    const point = over ?? (mount === "ceiling" || mount === "pendant" ? this.ceilingFromOutside(x, y) : null);
    return point && place({ point, normal: [0, -1, 0] });
  }

  /** Whether whoever points at this can mean the ceiling above it: a level surface, or any side of a piece that stands free, such as a bowl. */
  private hasAbove({ normal, owner }: SurfaceHit) {
    return normal[1] > 0.7 || (owner.kind === "element" && this.store.document.elements.some(({ id, wall }) => id === owner.id && wall === null));
  }

  private ceilingOver([x, , z]: Vec3): Vec3 | null {
    const { room } = this.store.document;
    return spaceAt(room, x, z) && [x, ceilingHeightAt(room, x, z), z];
  }

  /** From above, or with the ceiling out of sight, what goes on the ceiling goes straight up from the pointer. */
  private ceilingFromOutside(x: number, y: number): Vec3 | null {
    if (!this.engine.isOutside) return null;
    const { room } = this.store.document;
    const ray = this.engine.ray(x, y);
    // Rooms of a home can have ceilings of different heights; the highest one under the pointer is the one in sight.
    const under = shellOf(room).spaces.flatMap((space) => {
      const point = planeHit(ray, [0, space.height, 0], [0, -1, 0]);
      return point && isIn(space, [point[0], point[2]]) ? [point] : [];
    });
    if (under.length === 0) return null;
    const [px, , pz] = under.reduce((a, b) => (b[1] > a[1] ? b : a));
    return [px, ceilingHeightAt(room, px, pz), pz];
  }

  private elementAt({ element, mount }: Extract<Tool, { kind: "element" }>, x: number, y: number): { element: NewElement; guides: Guide[] } | null {
    const { document } = this.store;
    const { room } = document;
    const surfaces = (mesh: Pickable) => mesh.owner.kind === "surface";
    const base: Element = { ...element, id: "", along: 0, x: 0, z: 0 };
    const size = elementSize(base, room);
    if (mount === "ceiling") {
      const hit = this.engine.pick(x, y, surfaces);
      const point = hit && hit.normal[1] < -0.7 ? hit.point : this.ceilingFromOutside(x, y);
      if (!point) return null;
      const { move, guides } = dragOnCeiling(document, base, point, size);
      return { element: { ...element, wall: null, ceiling: true, ...move }, guides };
    }
    if (mount === "wall") {
      const placed = isDevice(element) ? this.deviceOnWall(base, size, x, y) : this.pieceOnWall(base, size, x, y);
      return placed && { element: { ...element, ...placed }, guides: [] };
    }
    const hit = this.engine.pick(x, y, mount === "surface" ? undefined : surfaces);
    if (!hit || hit.normal[1] < 0.7) return null;
    const at = dragElement(room, base, [hit.point[0], 0, hit.point[2]], size);
    if (mount === "surface") return { element: { ...element, wall: null, x: at.x ?? hit.point[0], z: at.z ?? hit.point[2], elevation: hit.point[1] }, guides: [] };
    const settled = element.kind === "model" ? settleFurniture(room, at.x ?? 0, at.z ?? 0, size.depth) : {};
    return { element: { ...element, wall: null, ...at, ...settled }, guides: [] };
  }

  private pieceOnWall(base: Element, size: ElementSize, x: number, y: number): (Move & { wall: WallId }) | null {
    const { room } = this.store.document;
    const hit = this.engine.pick(x, y, (mesh) => mesh.owner.kind === "surface");
    if (!hit || Math.abs(hit.normal[1]) > 0.4) return null;
    const { wall, along } = nearestWall(room, hit.point[0], hit.point[2]);
    const { x: right } = wallFrame(room, wall);
    return { wall, ...dragElement(room, { ...base, wall }, [right[0] * along, 0, right[2] * along], size) };
  }

  /** Switches and outlets go at their usual height when the click is near it, and on what is built in front of the wall. */
  private deviceOnWall(base: Element, size: ElementSize, x: number, y: number): (Move & { wall: WallId }) | null {
    const { room, elements } = this.store.document;
    const hit = this.engine.pick(x, y, (mesh) => mesh.owner.kind === "surface" || elements.some((item) => item.id === mesh.owner.id && holdsDevices(item)));
    if (!hit) return null;
    const owner = elements.find((item) => item.id === hit.owner.id);
    const wall = owner?.wall ?? nearestWall(room, hit.point[0], hit.point[2]).wall;
    const { origin, x: right, z: out } = wallFrame(room, wall);
    if (hit.normal[0] * out[0] + hit.normal[2] * out[2] < 0.9) return null;
    const along = (hit.point[0] - origin[0]) * right[0] + (hit.point[2] - origin[2]) * right[2];
    const pointed = toGrid(hit.point[1]) - size.height / 2;
    const start: Element = { ...base, wall, elevation: Math.abs(pointed - base.elevation) < USUAL ? base.elevation : pointed };
    return { wall, ...this.onItsBacking(start, dragElement(room, start, [right[0] * along, 0, right[2] * along], size), size) };
  }

  /** A switch or a speaker that moves along a wall goes on what is built in front of the wall there. */
  private onItsBacking(device: Element, move: Move, size: ElementSize): Move {
    const { wall } = device;
    if (!wall || !isDevice(device)) return move;
    const { room, elements } = this.store.document;
    const { origin, x: right, z: out } = wallFrame(room, wall, move.along ?? device.along);
    const holders = this.engine.pickables.filter(
      ({ owner }) => (owner.kind === "surface" ? owner.id === wall : elements.some((item) => item.id === owner.id && item.wall === wall && holdsDevices(item))),
    );
    const middle = (move.elevation ?? device.elevation) + size.height / 2;
    const depthAt = ([a, b]: [number, number]) => {
      const [side, y] = [(a * size.width) / 2, middle + (b * size.height) / 2];
      const from: Vec3 = [origin[0] + right[0] * side + out[0] * FARTHEST, y, origin[2] + right[2] * side + out[2] * FARTHEST];
      const hit = pickSurface(holders, from, [-out[0], 0, -out[2]]);
      return hit ? Math.max(0, FARTHEST - hit.distance) : 0;
    };
    // What most of it is on, whatever a faucet or a handle does in front of a part of it.
    const depths = SAMPLES.map(depthAt).sort((a, b) => a - b);
    const offset = Math.max(...depths.filter((depth) => depth < depths[2] + RELIEF));
    return { ...move, params: { ...device.params, offset: Math.round(offset * 1e4) / 1e4 } };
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

  /** What a product looks like when it is a line of light on cables, else null. */
  private hangs(product: ProductChoice): Look | null {
    const look = resolveProduct(this.catalog(), product, this.store.document.ies);
    return isHangingLine(look.option) ? look : null;
  }

  /** The place that someone points at for something that hangs: on the ceiling, or on the table or the floor below. */
  private placeUnder(x: number, y: number): Vec3 | null {
    const hit = this.engine.pick(x, y);
    const inside = hit && (hit.normal[1] < -0.7 || this.hasAbove(hit)) && spaceAt(this.store.document.room, hit.point[0], hit.point[2]);
    return inside ? hit.point : this.ceilingFromOutside(x, y);
  }

  /** The first end of a line on cables. It stays at the height that was pointed at, so that the other end is found in the same plane. */
  private hangingStart(x: number, y: number): Vec3 | null {
    const point = this.placeUnder(x, y);
    if (!point) return null;
    const [px, pz] = lineFrom(this.store.document, [point[0], point[2]]);
    return [px, point[1], pz];
  }

  /** The line on cables from the first click to the pointer. */
  private hangingTo(look: Look, x: number, y: number): Line | null {
    if (!this.runStart) return null;
    const { document } = this.store;
    const { point: start } = this.runStart;
    // Whoever clicked on the ceiling first can still point at the table.
    const point = planeHit(this.engine.ray(x, y), start, [0, 1, 0]) ?? this.placeUnder(x, y);
    if (!point) return null;
    const [ex, ez] = lineTo(document, [start[0], start[2]], [point[0], point[2]]);
    return hangLine(document, { start, end: [ex, start[1], ez] }, look);
  }

  private addLine(product: ProductChoice, line: Line, normal: Vec3) {
    const { store } = this;
    const zone = zoneForNew(store.document, this.catalog(), product, null, line);
    const { document, id } = addRun(zone.document, { product, ...line, normal, zoneId: zone.zoneId });
    store.change(() => document, { selection: { kind: "run", id } });
    this.onPlaced({ kind: "run", id });
  }

  private placeHanging(product: ProductChoice, look: Look, x: number, y: number) {
    const line = this.hangingTo(look, x, y);
    const point = this.runStart ? null : this.hangingStart(x, y);
    this.runStart = point && { point, normal: [0, 1, 0] };
    this.preview = [];
    if (line && lengthOf(line) >= 0.05) this.addLine(product, line, [0, -1, 0]);
    else this.refresh();
  }

  private placeRun(product: ProductChoice, x: number, y: number) {
    const look = this.hangs(product);
    if (look) return this.placeHanging(product, look, x, y);
    const { store, engine } = this;
    if (!this.runStart) {
      const slot = this.slotAt(x, y, this.press?.touch ? 34 : 22);
      if (slot) {
        const zone = zoneForNew(store.document, this.catalog(), product, slot, slot);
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
    const lift = (p: Vec3) => p.map((value, i) => value + normal[i] * CHANNEL_LIFT) as Vec3;
    this.addLine(product, { start: lift(start), end: lift(end) }, normal);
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
        const radius = Math.max(0.04, outlineOf(resolved) + 0.02);
        const row = rowOf(resolved);
        this.preview.push(
          row
            ? { kind: "line", points: aroundRow(placed, row), closed: true, color: ACCENT, width: 3 }
            : { kind: "ring", center: placed.position, normal: placed.normal, radius, color: ACCENT, width: 3 },
        );
        if (placed.drop) {
          // Where it will hang, and how high that is.
          const [px, py, pz] = placed.position;
          const edge = py - placed.drop - extentOf(resolved).below;
          const low: Vec3 = [px, edge, pz];
          this.preview.push({ kind: "line", points: [placed.position, low], color: ACCENT, width: 2 });
          const { radius: half } = extentOf(resolved);
          const [ux, , uz] = headingToVector(placed.heading ?? 0);
          const { form } = resolved.option;
          this.preview.push(
            form === "pendant-loop"
              ? { kind: "ring", center: [px, edge + half, pz], normal: [-uz, 0, ux], radius: half, color: ACCENT, width: 3 }
              : FORMS[form].turns
                ? { kind: "line", points: [-half, half].map((by): Vec3 => [px + ux * by, edge, pz + uz * by]), color: ACCENT, width: 4 }
                : { kind: "ring", center: low, normal: placed.normal, radius: half, color: ACCENT, width: 3 },
          );
          this.preview.push({ kind: "label", id: "height", position: low, text: `${formatLength(edge, document.view.units)} up`, tone: "accent" });
        }
        this.preview.push(...placed.guides.map((points) => ({ kind: "line" as const, points, color: AIM, width: 1.5, dashed: true })));
        if (placed.normal[1] < -0.7) this.preview.push(...this.dimensions(placed.position));
      }
    } else if (tool.kind === "run") {
      const look = this.hangs(tool.product);
      if (look) this.previewHanging(look, x, y);
      else if (this.runStart) {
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
      const placed = this.elementAt(tool, x, y);
      if (placed) {
        const element: Element = { ...placed.element, id: "" };
        this.preview.push(...this.boxOf(element, elementSize(element, document.room), ACCENT));
        this.preview.push(...placed.guides.map((points) => ({ kind: "line" as const, points, color: AIM, width: 1.5, dashed: true })));
        if (element.ceiling) this.preview.push(...this.dimensions(elementFrame(document.room, element).origin));
      }
    } else {
      const hit = engine.pick(x, y);
      if (hit) {
        this.preview.push({ kind: "ring", center: this.lifted(hit), normal: hit.normal, radius: 0.05, color: ACCENT });
        this.preview.push({ kind: "label", id: "lux", position: this.lifted(hit), text: formatIlluminance(engine.luxAt(hit), document.view.units), tone: "accent", above: true });
      }
    }
    this.refresh();
  }

  /** Where a line on cables will hang, and how high that is. */
  private previewHanging(look: Look, x: number, y: number) {
    const { document } = this.store;
    const { units } = document.view;
    const line = this.hangingTo(look, x, y);
    const start = this.runStart ? null : this.hangingStart(x, y);
    const shown = line ?? (start && hangLine(document, { start, end: start }, look));
    if (!shown) return;
    const middle = middleOf(shown);
    const up = { kind: "label" as const, id: "height", position: middle, text: `${formatLength(middle[1] - lineOf(look).before, units)} up`, tone: "accent" as const };
    if (!line) {
      const top: Vec3 = [middle[0], ceilingHeightAt(document.room, middle[0], middle[2]), middle[2]];
      this.preview.push({ kind: "ring", center: middle, normal: [0, 1, 0], radius: 0.05, color: ACCENT, width: 3 }, { kind: "line", points: [top, middle], color: ACCENT, width: 2 }, up);
      return;
    }
    this.preview.push(
      { kind: "line", points: [line.start, line.end], color: ACCENT, width: 4 },
      ...cablesOf(document.room, line, look).map(({ foot, top }) => ({ kind: "line" as const, points: [foot, top], color: ACCENT, width: 1.5 })),
      up,
      { kind: "label", id: "length", position: line.end, text: formatLength(lengthOf(line), units), tone: "accent" },
    );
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
    if (this.tool.kind === "run" && !this.runStart && !this.hangs(this.tool.product)) {
      const used = new Set(document.runs.map((run) => run.slotId));
      for (const slot of engine.geometry?.slots ?? []) {
        if (!used.has(slot.id) && slot !== this.slot) items.push({ kind: "line", points: [slot.start, slot.end], color: AIM, width: 2 });
      }
    }
    // On the plan nobody sees the ceiling, so what is on it is drawn like the lights.
    if (engine.rig.mode === "plan") {
      for (const { id, ceiling } of document.elements) if (ceiling && id !== selection?.id) items.push(...this.outline({ kind: "element", id }, QUIET, false));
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
        const y = frame.origin[1] + (element.ceiling ? -0.02 : 0.02);
        const at = (z: number): Vec3 => [frame.origin[0] + frame.z[0] * z, y, frame.origin[2] + frame.z[2] * z];
        lines.push({ kind: "line", points: [at(box.high[2]), at(reach)], color, width: 2 });
        lines.push({ kind: "handle", id: "turn", position: at(reach), label: "Turn", tone: "accent" });
        if (element.ceiling) lines.push(...this.dimensions(frame.origin));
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
          if (placed.cables && engine.rig.mode !== "plan") {
            const [mx, my, mz] = middleOf(placed);
            items.push({ kind: "handle", id: "height", position: [mx, my - lineOf(placed.product).before - HANDLE_BELOW, mz], label: "Height", tone: "accent" });
          }
        }
      }
      return items;
    }
    const placed = engine.plan?.fixtures.find((entry) => entry.fixture.id === item.id);
    if (!placed) return [];
    const { fixture, product, position, axis } = placed;
    const hangs = fixture.mount === "pendant";
    const radius = hangs ? extentOf(product).radius + 0.02 : Math.max(0.045, outlineOf(product) + 0.025);
    const row = rowOf(product);
    const below = dot(position.map((value, i) => value - fixture.position[i]) as Vec3, fixture.normal);
    const items: OverlayItem[] = row
      ? [{ kind: "line", points: aroundRow(fixture, row, below), closed: true, color, width: selected ? 3 : 2 }]
      : placed.ends
      ? [{ kind: "line", points: placed.ends, color, width: selected ? 5 : 3 }]
      : [{ kind: "ring", center: position, normal: placed.ring ? normalize(cross(...placed.ring)) : openingFaces(placed), radius, color, width: selected ? 3 : 2 }];
    if (!selected) return items;
    const reach = this.beamReach(position, axis);
    if (product.beamDeg !== null) items.push({ kind: "beam", apex: position, axis, angle: product.beamDeg, length: reach, color });
    if (tiltLimit(product).degrees > 0 && this.tool.kind === "select") {
      const target = position.map((value, i) => value + axis[i] * reach) as Vec3;
      items.push({ kind: "line", points: [position, target], color: AIM, width: 1.5, dashed: true });
      items.push({ kind: "handle", id: "aim", position: target, label: "Aim", tone: "aim" });
    }
    if (hangs && this.tool.kind === "select" && engine.rig.mode !== "plan") {
      const edge = fixture.position[1] - dropOf(fixture, product) - extentOf(product).below;
      items.push({ kind: "handle", id: "height", position: [fixture.position[0], edge - HANDLE_BELOW, fixture.position[2]], label: "Height", tone: "accent" });
    }
    if (fixture.normal[1] < -0.7) items.push(...this.dimensions(fixture.position));
    return items;
  }

  /** What a beam meets first. Walls and ceilings count that are out of sight from here. */
  beamHit(position: Vec3, axis: Vec3): SurfaceHit | null {
    const start = position.map((value, i) => value + axis[i] * 0.03) as Vec3;
    return pickSurface(this.engine.pickables.map((mesh) => ({ ...mesh, visible: true })), start, axis);
  }

  /** How far a beam travels before it lands on something. */
  private beamReach(position: Vec3, axis: Vec3) {
    const { room } = this.store.document;
    const hit = this.beamHit(position, axis);
    if (hit) return hit.distance + 0.03;
    const { point: end } = aimedAt(room, position, axis);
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

  private boxOf(element: Element, size: ElementSize, color: string) {
    const depth: [number, number] = element.wall ? [0, size.depth] : [-size.depth / 2, size.depth / 2];
    const [bottom, top] = element.ceiling ? [-size.height, 0] : [0, size.height];
    return this.frameLines(element, [-size.width / 2, bottom, depth[0]], [size.width / 2, top, depth[1]], color, 2);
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
    // On a wall the up arrow means up.
    const onWall: Vec3 = [side[0] * right * step, up * step, side[2] * right * step];
    // However long an arrow key is held, it is one move and one step to undo.
    const key = `nudge/${selection.id}`;
    if (selection.kind === "element") {
      const element = document.elements.find((item) => item.id === selection.id);
      if (!element) return;
      const size = this.sizeOf(element);
      const patch = this.onItsBacking(element, nudgeElement(document.room, element, element.wall ? onWall : delta, size), size);
      this.store.change((doc) => moveElement(doc, element.id, patch), { key });
    } else if (selection.kind === "fixture") {
      const fixture = document.fixtures.find((item) => item.id === selection.id);
      if (!fixture) return;
      const move = Math.abs(fixture.normal[1]) < 0.7 ? onWall : delta;
      const look = this.engine.plan?.fixtures.find((item) => item.fixture.id === fixture.id)?.product;
      this.store.change((doc) => updateFixture(doc, fixture.id, movedTo(doc, fixture, nudgeFixture(doc.room, fixture, move, look), look)), { key });
    } else {
      const run = document.runs.find((item) => item.id === selection.id);
      // Runs attached to millwork move with it.
      if (!run || run.slotId) return;
      const move = Math.abs(run.normal[1]) < 0.7 ? onWall : delta;
      const look = this.hangs(run.product);
      this.store.change((doc) => updateRun(doc, run.id, look ? moveLine(doc, run, move, look).line : slideRun(doc.room, run, move)), { key });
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
