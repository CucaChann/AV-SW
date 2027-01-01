/** Camera with three ways to look around: orbit, walk and plan. */
import { MOUSE, OrthographicCamera, PerspectiveCamera, TOUCH, Vector3, type Camera } from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import type { Room, Vec3 } from "../model/types";
import type { Point } from "../plan/types";
import { ceilingHeightAt } from "../scene/frames";
import { lensFor } from "../scene/roomView";
import { shellOf } from "../scene/shell";
import type { Opening } from "../scene/types";
import { Paths } from "./walking";

export type CameraMode = "orbit" | "walk" | "plan";
export type CameraPose = { position: Vec3; target: Vec3; fov: number };

/** What a camera sees, as text to compare. A camera at rest still flickers in the last decimals, which doesn't count. */
export function viewKey(camera: Camera) {
  camera.updateMatrixWorld();
  return [...camera.matrixWorld.elements, ...camera.projectionMatrix.elements].map((value) => Math.round(value * 1e5)).join(" ");
}

const EYE_HEIGHT = 1.6;
const WALK_SPEED = 1.9;

type Flight = { from: CameraPose; to: CameraPose; elapsed: number; seconds: number };

export class CameraRig {
  readonly perspective = new PerspectiveCamera(52, 1, 0.06, 140);
  readonly orthographic = new OrthographicCamera(-5, 5, 5, -5, 0.1, 100);
  mode: CameraMode = "orbit";
  private orbit: OrbitControls;
  private plan: OrbitControls;
  private flight: Flight | null = null;
  private keys = new Set<string>();
  private pad = { x: 0, z: 0 };
  private yaw = 0;
  private pitch = 0;
  private look: { id: number; x: number; y: number } | null = null;
  private room: Room | null = null;
  private paths: Paths | null = null;
  private aspect = 1;
  /** Angle that was asked for. A tall picture is shown with a wider one. */
  private lens = 52;
  private enabled = true;

  constructor(
    private readonly element: HTMLElement,
    private readonly onChange: () => void,
  ) {
    this.orbit = new OrbitControls(this.perspective, element);
    this.orbit.enableDamping = true;
    this.orbit.dampingFactor = 0.12;
    this.orbit.minDistance = 0.3;
    this.orbit.maxDistance = 45;
    this.orbit.maxPolarAngle = Math.PI * 0.93;
    this.orbit.zoomToCursor = true;
    this.orbit.addEventListener("change", onChange);
    this.plan = new OrbitControls(this.orthographic, element);
    this.plan.enableRotate = false;
    this.plan.enableDamping = true;
    this.plan.dampingFactor = 0.16;
    this.plan.zoomToCursor = true;
    this.plan.minZoom = 0.4;
    this.plan.maxZoom = 14;
    this.plan.mouseButtons = { LEFT: MOUSE.PAN, MIDDLE: MOUSE.DOLLY, RIGHT: MOUSE.PAN };
    this.plan.touches = { ONE: TOUCH.PAN, TWO: TOUCH.DOLLY_PAN };
    this.plan.enabled = false;
    this.plan.addEventListener("change", onChange);
    element.addEventListener("pointerdown", this.startLook);
    element.addEventListener("pointermove", this.moveLook);
    element.addEventListener("pointerup", this.endLook);
    element.addEventListener("pointercancel", this.endLook);
    element.addEventListener("wheel", this.wheel, { passive: false });
  }

  get camera() {
    return this.mode === "plan" ? this.orthographic : this.perspective;
  }

  /** On its way to another view. */
  get isFlying() {
    return this.flight !== null;
  }

  /** Turned off while a tool drags something. */
  setEnabled(enabled: boolean) {
    this.enabled = enabled;
    this.orbit.enabled = enabled && this.mode === "orbit";
    this.plan.enabled = enabled && this.mode === "plan";
    if (!enabled) this.look = null;
  }

  setRoom(room: Room) {
    this.room = room;
    this.paths = new Paths(room, []);
    this.orthographic.near = 0.1;
    this.orthographic.far = 40;
    this.fitPlan(false);
  }

  /** Doorways, for walking from room to room. */
  setOpenings(openings: readonly Opening[]) {
    if (this.room) this.paths = new Paths(this.room, openings);
  }

  setAspect(aspect: number) {
    this.aspect = aspect;
    this.perspective.aspect = aspect;
    this.fitLens();
    this.fitPlan(false);
  }

  /** A tall phone screen needs a wider vertical angle to show the same width. */
  private fitLens() {
    this.perspective.fov = lensFor(this.lens, this.aspect);
    this.perspective.updateProjectionMatrix();
  }

  /** Frames the whole room from above. `reset` also recentres it. */
  fitPlan(reset: boolean) {
    if (!this.room) return;
    const { left, right, top, bottom } = shellOf(this.room).bounds;
    const [x, z] = [(left + right) / 2, (top + bottom) / 2];
    const half = Math.max(((bottom - top) / 2) * 1.16, (((right - left) / 2) * 1.12) / this.aspect);
    const camera = this.orthographic;
    camera.left = -half * this.aspect;
    camera.right = half * this.aspect;
    camera.top = half;
    camera.bottom = -half;
    if (reset) {
      camera.zoom = 1;
      this.plan.target.set(x, 0, z);
      camera.position.set(x, 20, z);
      // North stays up: a camera looking straight down needs its up vector told.
      camera.up.set(0, 0, -1);
      camera.lookAt(x, 0, z);
    }
    camera.updateProjectionMatrix();
  }

  setMode(mode: CameraMode) {
    if (mode === this.mode) return;
    const pose = this.pose();
    this.mode = mode;
    this.flight = null;
    if (mode === "plan") this.fitPlan(true);
    if (mode === "walk" && this.paths) {
      // Step inside at eye height, looking the same way.
      const [x, z] = this.paths.nearest([pose.position[0], pose.position[2]]);
      const dx = pose.target[0] - x;
      const dz = pose.target[2] - z;
      const l = Math.hypot(dx, dz) || 1;
      this.flyTo({ position: [x, EYE_HEIGHT, z], target: [x + dx / l, EYE_HEIGHT - 0.06, z + dz / l], fov: Math.max(pose.fov, 60) }, 0.7);
    }
    this.setEnabled(this.enabled);
    this.onChange();
  }

  pose(): CameraPose {
    const p = this.perspective.position;
    const t = this.mode === "walk" ? new Vector3(0, 0, -1).applyQuaternion(this.perspective.quaternion).add(p) : this.orbit.target;
    return { position: [p.x, p.y, p.z], target: [t.x, t.y, t.z], fov: this.lens };
  }

  /** Goes on from where another camera is, looking around the same way. */
  follow(other: CameraRig) {
    this.flight = null;
    this.mode = other.mode;
    this.apply(other.pose());
    if (this.mode === "plan") {
      this.fitPlan(true);
      this.plan.target.copy(other.plan.target);
      this.orthographic.position.copy(other.orthographic.position);
      this.orthographic.zoom = other.orthographic.zoom;
      this.orthographic.updateProjectionMatrix();
    }
    this.setEnabled(this.enabled);
    this.onChange();
  }

  jumpTo(pose: CameraPose) {
    this.flight = null;
    this.apply(pose);
    this.onChange();
  }

  flyTo(pose: CameraPose, seconds = 0.9) {
    this.flight = { from: this.pose(), to: pose, elapsed: 0, seconds };
    this.onChange();
  }

  private apply({ position, target, fov }: CameraPose) {
    this.lens = fov;
    this.fitLens();
    this.perspective.position.set(...position);
    this.perspective.up.set(0, 1, 0);
    this.orbit.target.set(...target);
    this.perspective.lookAt(...target);
    this.perspective.updateMatrixWorld();
    const direction = new Vector3(...target).sub(this.perspective.position).normalize();
    this.yaw = Math.atan2(-direction.x, -direction.z);
    this.pitch = Math.asin(Math.min(1, Math.max(-1, direction.y)));
  }

  /** Held arrow or WASD keys. */
  setKey(code: string, down: boolean) {
    if (down) this.keys.add(code);
    else this.keys.delete(code);
    this.onChange();
  }

  releaseKeys() {
    this.keys.clear();
    this.pad = { x: 0, z: 0 };
  }

  /** On-screen walking control: -1 to 1 sideways and forward. */
  setPad(x: number, z: number) {
    this.pad = { x, z };
    this.onChange();
  }

  /** Advances motion; true while something still moves. */
  update(seconds: number): boolean {
    if (this.flight) {
      const flight = this.flight;
      flight.elapsed += seconds;
      const t = Math.min(1, flight.elapsed / flight.seconds);
      const k = t * t * (3 - 2 * t);
      const mix = (a: Vec3, b: Vec3): Vec3 => [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k];
      this.apply({
        position: mix(flight.from.position, flight.to.position),
        target: mix(flight.from.target, flight.to.target),
        fov: flight.from.fov + (flight.to.fov - flight.from.fov) * k,
      });
      if (t >= 1) this.flight = null;
      return true;
    }
    if (this.mode === "walk") return this.walk(seconds);
    const controls = this.mode === "plan" ? this.plan : this.orbit;
    return controls.enabled ? controls.update(seconds) : false;
  }

  private walk(seconds: number) {
    const held = (...codes: string[]) => (codes.some((code) => this.keys.has(code)) ? 1 : 0);
    const forward = held("KeyW", "ArrowUp") - held("KeyS", "ArrowDown") + this.pad.z;
    const side = held("KeyD", "ArrowRight") - held("KeyA", "ArrowLeft") + this.pad.x;
    if (forward === 0 && side === 0) return false;
    const reach = (WALK_SPEED * (this.keys.has("ShiftLeft") ? 2 : 1) * Math.min(seconds, 0.1)) / Math.max(1, Math.hypot(forward, side));
    this.step(forward * reach, side * reach);
    return true;
  }

  private step(forward: number, side: number) {
    const p = this.perspective.position;
    const from: Point = [p.x, p.z];
    p.x += -Math.sin(this.yaw) * forward + Math.cos(this.yaw) * side;
    p.z += -Math.cos(this.yaw) * forward - Math.sin(this.yaw) * side;
    if (this.room && this.paths) {
      [p.x, p.z] = this.paths.step(from, [p.x, p.z]);
      p.y = Math.min(ceilingHeightAt(this.room, p.x, p.z) - 0.1, p.y);
    }
    this.perspective.updateMatrixWorld();
  }

  private startLook = (event: PointerEvent) => {
    if (this.mode !== "walk" || !this.enabled || this.look) return;
    this.look = { id: event.pointerId, x: event.clientX, y: event.clientY };
  };

  private moveLook = (event: PointerEvent) => {
    if (!this.look || event.pointerId !== this.look.id || !this.enabled) return;
    const scale = (this.perspective.fov / Math.max(200, this.element.clientHeight)) * (Math.PI / 180);
    this.yaw += (event.clientX - this.look.x) * scale;
    this.pitch = Math.min(1.35, Math.max(-1.35, this.pitch + (event.clientY - this.look.y) * scale));
    this.look = { id: this.look.id, x: event.clientX, y: event.clientY };
    this.perspective.rotation.set(this.pitch, this.yaw, 0, "YXZ");
    this.perspective.updateMatrixWorld();
    this.onChange();
  };

  private endLook = (event: PointerEvent) => {
    if (this.look?.id === event.pointerId) this.look = null;
  };

  private wheel = (event: WheelEvent) => {
    if (this.mode !== "walk" || !this.enabled) return;
    event.preventDefault();
    this.step(Math.max(-0.5, Math.min(0.5, -event.deltaY * 0.003)), 0);
    this.onChange();
  };

  dispose() {
    this.orbit.dispose();
    this.plan.dispose();
    this.element.removeEventListener("pointerdown", this.startLook);
    this.element.removeEventListener("pointermove", this.moveLook);
    this.element.removeEventListener("pointerup", this.endLook);
    this.element.removeEventListener("pointercancel", this.endLook);
    this.element.removeEventListener("wheel", this.wheel);
  }
}
