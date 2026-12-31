/**
 * A sheet to look at and to work on: drag, wheel and pinch move and zoom it, and
 * what isn't that goes to the tool in use. The view lives in CSS variables, so
 * that moving it draws nothing anew.
 */
import { useCallback, useEffect, useMemo, useRef, type RefObject } from "react";
import type { Bounds } from "../../plan/geometry";
import type { Point } from "../../plan/types";
import { fitView, fromScreen, onScreen, pinched, zoomAt, type Size, type View, type Zoom } from "./view";

export type Press = {
  /** Pixels in the sheet's window. */
  at: Point;
  /** The same place in the units of what is shown. */
  place: Point;
  touch: boolean;
  /** Alt is held: exactly here, without help. */
  free: boolean;
  /** How far around the place counts as hit, in the units of what is shown. */
  reach: number;
};

/** What happens while something is dragged. A press that doesn't move is a tap: nothing of this is called but `cancel`. */
export type Drag = { move(press: Press): void; end(press: Press): void; cancel?(): void };

export type SurfaceActions = {
  /** What a press starts to drag; null moves the sheet. */
  press(press: Press): Drag | null;
  tap(press: Press): void;
  /** Null when the pointer leaves. */
  hover?(press: Press | null): void;
};

export type Surface = {
  root: RefObject<HTMLDivElement | null>;
  view(): View;
  size(): Size;
  fit(bounds?: Bounds): void;
  zoom(factor: number): void;
  pan(x: number, y: number): void;
  /** Whether a tool holds something right now. */
  holds(): boolean;
  /** Puts it back; the pointer does nothing more until it is pressed again. */
  letGo(): void;
};

const MARGIN = 48;

export type SurfaceOptions = {
  bounds(): Bounds;
  zoom: Zoom;
  actions: SurfaceActions;
  /** After each change, at most once per frame. */
  onView?(view: View): void;
  /** The place that has to stay in sight when a panel makes the window smaller. */
  keep?(): Point | null;
};

export function useSurface(options: SurfaceOptions): Surface {
  const root = useRef<HTMLDivElement>(null);
  const latest = useRef(options);
  latest.current = options;
  const held = useRef<Pick<Surface, "holds" | "letGo">>({ holds: () => false, letGo: () => {} });
  const state = useRef<{ view: View; size: Size; fitted: boolean; frame: number }>({ view: { scale: 1, x: 0, y: 0 }, size: { width: 0, height: 0 }, fitted: false, frame: 0 });

  const show = useCallback((view: View) => {
    state.current.view = view;
    if (state.current.frame) return;
    state.current.frame = requestAnimationFrame(() => {
      state.current.frame = 0;
      const { view: now } = state.current;
      const style = root.current?.style;
      style?.setProperty("--x", `${now.x}px`);
      style?.setProperty("--y", `${now.y}px`);
      style?.setProperty("--s", String(now.scale));
      latest.current.onView?.(now);
    });
  }, []);

  const surface = useMemo<Surface>(
    () => ({
      root,
      view: () => state.current.view,
      size: () => state.current.size,
      fit(bounds = latest.current.bounds()) {
        const { size } = state.current;
        show(fitView(bounds, size, Math.min(MARGIN, size.width / 12), latest.current.zoom));
      },
      zoom(factor) {
        const { width, height } = state.current.size;
        show(zoomAt(state.current.view, [width / 2, height / 2], factor, latest.current.zoom));
      },
      pan(x, y) {
        const { view } = state.current;
        show({ ...view, x: view.x + x, y: view.y + y });
      },
      holds: () => held.current.holds(),
      letGo: () => held.current.letGo(),
    }),
    [show],
  );

  useEffect(() => {
    const element = root.current!;
    const watch = new ResizeObserver(() => {
      const { width, height } = element.getBoundingClientRect();
      const was = state.current.size;
      state.current.size = { width, height };
      if (width === 0 || height === 0) return;
      if (!state.current.fitted) {
        state.current.fitted = true;
        surface.fit();
        return;
      }
      surface.pan((width - was.width) / 2, (height - was.height) / 2);
      const kept = latest.current.keep?.();
      if (!kept) return;
      const inside = (value: number, size: number) => Math.max(Math.min(MARGIN, size / 3), Math.min(size - Math.min(MARGIN * 1.5, size / 3), value));
      const [x, y] = onScreen(state.current.view, kept);
      surface.pan(inside(x, width) - x, inside(y, height) - y);
    });
    watch.observe(element);
    return () => {
      watch.disconnect();
      cancelAnimationFrame(state.current.frame);
      state.current.frame = 0;
    };
  }, [surface]);

  useEffect(() => {
    const element = root.current!;
    const fingers = new Map<number, Point>();
    let drag: { from: Press; moved: boolean; action: Drag | null } | null = null;
    let pinching = false;
    let space = false;
    held.current = {
      holds: () => Boolean(drag?.action),
      letGo() {
        drag?.action?.cancel?.();
        drag = null;
      },
    };

    const where = (event: PointerEvent | WheelEvent): Point => {
      const box = element.getBoundingClientRect();
      return [event.clientX - box.left, event.clientY - box.top];
    };
    const pressOf = (event: PointerEvent): Press => {
      const at = where(event);
      const { view } = state.current;
      const touch = event.pointerType === "touch";
      return { at, place: fromScreen(view, at), touch, free: event.altKey, reach: (touch ? 22 : 10) / view.scale };
    };
    const ours = (event: Event) => !(event.target as Element).closest("[data-over]");

    const down = (event: PointerEvent) => {
      if (!ours(event) || event.button > 2) return;
      // A field that is being typed in keeps what was typed.
      if (window.document.activeElement instanceof HTMLElement && window.document.activeElement !== element) window.document.activeElement.blur();
      // The frame around what has the focus is for people who got there with the keyboard.
      element.dataset.pointed = "";
      element.focus({ preventScroll: true });
      element.setPointerCapture(event.pointerId);
      event.preventDefault();
      fingers.set(event.pointerId, where(event));
      if (fingers.size > 1) {
        held.current.letGo();
        pinching = true;
        return;
      }
      const press = pressOf(event);
      drag = { from: press, moved: false, action: event.button > 0 || space ? null : latest.current.actions.press(press) };
    };
    const move = (event: PointerEvent) => {
      const was = fingers.get(event.pointerId);
      if (!was) {
        if (event.pointerType !== "touch") latest.current.actions.hover?.(ours(event) ? pressOf(event) : null);
        return;
      }
      const at = where(event);
      if (pinching) {
        const others = [...fingers].filter(([id]) => id !== event.pointerId);
        if (others.length > 0) show(pinched(state.current.view, [was, others[0][1]], [at, others[0][1]], latest.current.zoom));
        fingers.set(event.pointerId, at);
        return;
      }
      fingers.set(event.pointerId, at);
      if (!drag) return;
      const { from } = drag;
      if (!drag.moved && Math.hypot(at[0] - from.at[0], at[1] - from.at[1]) < (from.touch ? 8 : 4)) return;
      const started = !drag.moved;
      drag.moved = true;
      if (drag.action) drag.action.move(pressOf(event));
      else {
        const start = started ? from.at : was;
        surface.pan(at[0] - start[0], at[1] - start[1]);
      }
    };
    const up = (event: PointerEvent) => {
      if (!fingers.delete(event.pointerId)) return;
      if (pinching) {
        // The finger that stays doesn't start anything new.
        if (fingers.size === 0) pinching = false;
        return;
      }
      const last = drag;
      drag = null;
      if (!last) return;
      if (event.type === "pointercancel") last.action?.cancel?.();
      else if (last.moved) last.action?.end(pressOf(event));
      else {
        last.action?.cancel?.();
        if (event.button <= 0) latest.current.actions.tap(pressOf(event));
      }
    };
    const leave = () => {
      if (fingers.size === 0) latest.current.actions.hover?.(null);
    };
    const wheel = (event: WheelEvent) => {
      if (!ours(event)) return;
      event.preventDefault();
      const lines = event.deltaMode === 1 ? 24 : 1;
      if (event.shiftKey && !event.ctrlKey) return surface.pan(-(event.deltaX || event.deltaY) * lines, 0);
      const amount = Math.max(-160, Math.min(160, event.deltaY * lines));
      show(zoomAt(state.current.view, where(event), Math.exp(-amount * (event.ctrlKey ? 0.01 : 0.0022)), latest.current.zoom));
    };
    const key = (event: KeyboardEvent) => {
      if (event.key === "Tab") delete element.dataset.pointed;
      if (event.code !== "Space") return;
      const typing = event.target instanceof HTMLElement && event.target.closest("input, select, textarea, button");
      if (event.type === "keydown" && !typing) {
        space = true;
        event.preventDefault();
      }
      if (event.type === "keyup") space = false;
      element.toggleAttribute("data-moving", space);
    };
    const menu = (event: Event) => event.preventDefault();
    // A finger is done when it lifts. The click that follows would hit what has moved there since.
    const lifted = (event: TouchEvent) => {
      if (ours(event) && event.cancelable) event.preventDefault();
    };

    element.addEventListener("pointerdown", down);
    element.addEventListener("pointermove", move);
    element.addEventListener("pointerup", up);
    element.addEventListener("pointercancel", up);
    element.addEventListener("pointerleave", leave);
    element.addEventListener("wheel", wheel, { passive: false });
    element.addEventListener("contextmenu", menu);
    element.addEventListener("touchend", lifted, { passive: false });
    window.addEventListener("keydown", key);
    window.addEventListener("keyup", key);
    return () => {
      element.removeEventListener("pointerdown", down);
      element.removeEventListener("pointermove", move);
      element.removeEventListener("pointerup", up);
      element.removeEventListener("pointercancel", up);
      element.removeEventListener("pointerleave", leave);
      element.removeEventListener("wheel", wheel);
      element.removeEventListener("contextmenu", menu);
      element.removeEventListener("touchend", lifted);
      window.removeEventListener("keydown", key);
      window.removeEventListener("keyup", key);
    };
  }, [show, surface]);

  return surface;
}
