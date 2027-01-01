/** Corrects a plan: what was found in a drawing, or one that is drawn on an empty sheet. */
import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { cantBuild, tooLarge } from "../../model/fromPlan";
import { newId } from "../../model/operations";
import { formatAbout, formatLength, METERS_PER_FOOT, METERS_PER_INCH, parseLength, type UnitSystem } from "../../model/units";
import { addOpening, addWall, freeStretches, loose, moveCorner, moveOpening, moveWall, removeAll, removeCorner, removeOpening, removeWall, resizeOpening, roomsOf, scalePlan, settle, SHORTEST_WALL, splitWall, THICKNESS, turnPlan } from "../../plan/edit";
import { along, boundsOf, distance, distanceToSegment, dot2, inward, minus, toward, type Bounds } from "../../plan/geometry";
import { toPlan, type Laid } from "../../plan/lay";
import { wallBars } from "../../plan/outline";
import { placeRooms, pointsOf } from "../../plan/rooms";
import { wallEnds } from "../../plan/tidy";
import type { SheetText } from "../../plan/read";
import type { OpeningKind, PlanDraft, Point } from "../../plan/types";
import { Button, CommitInput, Dialog, IconButton } from "../controls";
import { fieldNeeds } from "../shortcuts";
import { beside, besides } from "./aroundRoom";
import { checksOf, isChecked, looseEnds } from "./checks";
import { begin, record, redo, rest, undo } from "./history";
import { PlanIcon, type PlanIconName } from "./icons";
import { Drawing, Fixed, PlanCanvas } from "./PlanCanvas";
import { CornerPart, FloorPart, MeasurePart, OpeningPart, RoomPart, THICKNESSES, USUAL_CEILING, WallPart, WallToolPart, type Change } from "./PlanPanel";
import { nearestWall, pickAt, samePick, type Picked } from "./pick";
import { lostOpenings, withKnownNames, type Written } from "./roomNames";
import { doorAt, jambsAt, LineIndex, snap, snapAcross, squared, thicknessAlong, type Segment, type Snapped, type Swing } from "./snap";
import { lineOf } from "./symbols";
import { useSurface, type Drag, type Press } from "./useSurface";
import { fromScreen, type View } from "./view";
import "./plan.css";

/** The lines of the drawing in its own units, to help the pointer to exact places. */
export type DrawnLines = { segments: Segment[]; /** Door swings among others: angles in degrees. */ arcs?: ReadonlyArray<{ center: Point; radius: number; from: number; to: number }>; /** What is written in it: names of rooms among others. */ texts?: readonly SheetText[]; bounds: Bounds; laid: Laid };
export type FinishedPlan = { draft: PlanDraft; name: string; /** Ceiling height of the floor, metres. */ height: number };

export type PlanEditorProps = {
  draft: PlanDraft;
  name?: string;
  /** Ceiling height of the floor, metres. */
  height?: number;
  units?: UnitSystem;
  onUnits?(units: UnitSystem): void;
  /** What was noticed while the drawing was read. */
  notes?: readonly string[];
  /** A sharper picture than the one that is kept with the plan. */
  picture?: string;
  lines?: DrawnLines;
  doneLabel?: string;
  /** Something was done on the plan before: leaving asks first. */
  worked?: boolean;
  onDone(plan: FinishedPlan): void;
  onCancel(): void;
  /** Tells every change once it is on the screen, to come back to it when something fails. */
  onKeep?(plan: FinishedPlan): void;
};

type ToolId = "select" | "wall" | "divider" | "door" | "window" | "passage" | "measure" | "erase";

const TOOLS: ReadonlyArray<{ id: ToolId; label: string; key: string; icon: PlanIconName; hint: string }> = [
  { id: "select", label: "Select", key: "V", icon: "select", hint: "" },
  { id: "wall", label: "Wall", key: "W", icon: "wall", hint: "Click where a wall starts" },
  { id: "divider", label: "Divide", key: "L", icon: "divider", hint: "Click where the line between two rooms starts" },
  { id: "door", label: "Door", key: "D", icon: "door", hint: "Click a wall to put a door in" },
  { id: "window", label: "Window", key: "N", icon: "window", hint: "Click a wall to put a window in" },
  { id: "passage", label: "Passage", key: "P", icon: "passage", hint: "Click a wall to open it up" },
  { id: "measure", label: "Measure", key: "M", icon: "measure", hint: "Click both ends of what you want to measure" },
  { id: "erase", label: "Delete", key: "X", icon: "erase", hint: "Click what should go, or drag across it" },
];
const OPENING_TOOLS: Partial<Record<ToolId, OpeningKind>> = { door: "door", window: "window", passage: "passage" };
const ZOOM = { least: 4, most: 2400 };
const ARROWS: Record<string, Point> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };

/** A line that is being drawn or measured. */
type Pen = { from: Point | null; to: Snapped | null };
const NO_PEN: Pen = { from: null, to: null };
/** The second click of a double click comes within this, milliseconds. */
const DOUBLE = 450;

const prepared = (draft: PlanDraft) => settle(draft, { ...draft, plan: { ...draft.plan } });

const removed = (draft: PlanDraft, { kind, id }: Picked) => (kind === "wall" ? removeWall(draft, id) : kind === "opening" ? removeOpening(draft, id) : kind === "corner" ? removeCorner(draft, id) : draft);

/** Rooms follow while something is dragged, but only as often as the computer can take it. */
function useRooms(draft: PlanDraft, dragging: boolean) {
  const [during, setDuring] = useState<ReturnType<typeof placeRooms> | null>(null);
  const still = useRef<ReturnType<typeof placeRooms> | null>(null);
  const last = useRef({ at: 0, took: 0 });
  if (!dragging || !still.current) still.current = roomsOf(draft.plan);
  useEffect(() => {
    if (!dragging) return setDuring(null);
    const timer = window.setTimeout(
      () => {
        const start = performance.now();
        setDuring(placeRooms(draft.plan));
        last.current = { at: performance.now(), took: performance.now() - start };
      },
      Math.max(0, last.current.at + last.current.took * 4 - performance.now()),
    );
    return () => window.clearTimeout(timer);
  }, [draft.plan, dragging]);
  return dragging ? (during ?? still.current) : still.current;
}

/** Where a thing is in the plan. */
function placeOf(draft: PlanDraft, { kind, id }: Picked): Point | null {
  const { corners, rooms, walls } = draft.plan;
  const spot = kind === "corner" ? corners.find((item) => item.id === id) : kind === "room" ? rooms.find((item) => item.id === id) : undefined;
  if (spot) return [spot.x, spot.z];
  const opening = kind === "opening" ? draft.openings.find((item) => item.id === id) : undefined;
  const wall = walls.find((item) => item.id === (opening?.wallId ?? id));
  const ends = wall && wallEnds(draft, wall);
  return ends ? along(ends[0], toward(...ends), opening?.at ?? distance(...ends) / 2) : null;
}

/** The thickness most inside walls have. */
function usualThickness({ plan }: PlanDraft) {
  const list = plan.walls.filter(({ open }) => !open).map(({ thickness }) => thickness).sort((a, b) => a - b);
  return list[Math.floor(list.length / 3)] ?? THICKNESS.usual;
}

export function PlanEditor({ draft: given, name: givenName = "Floor plan", height: givenHeight = USUAL_CEILING, units: givenUnits = "imperial", onUnits, notes: givenNotes = [], picture, lines, doneLabel = "Build in 3D", worked = false, onDone, onCancel, onKeep }: PlanEditorProps) {
  const [history, setHistory] = useState(() => begin(prepared(given)));
  const [live, setLive] = useState<PlanDraft | null>(null);
  const [choice, setPicked] = useState<Picked | null>(null);
  const [hovered, setHovered] = useState<Picked | null>(null);
  /** Under the eraser until it is lifted. */
  const [going, setGoing] = useState<readonly Picked[]>([]);
  const [tool, showTool] = useState<ToolId>(given.plan.walls.length === 0 ? "wall" : "select");
  const [pen, setPen] = useState<Pen>(NO_PEN);
  const [ruler, setRuler] = useState<Segment | null>(null);
  const [typed, setTyped] = useState<string | null>(null);
  const [thickness, setThickness] = useState(() => usualThickness(given));
  const [stays, setStays] = useState<"from" | "to">("from");
  const [name, setName] = useState(givenName);
  const [ceiling, setCeiling] = useState(givenHeight);
  const [units, showUnits] = useState(givenUnits);
  const [strength, setStrength] = useState(0.45);
  const [read] = useState(() => givenNotes.filter((note) => !isChecked(note)));
  /** What the user has looked at and found right. */
  const [seen, setSeen] = useState<readonly string[]>([]);
  const [scale, setScale] = useState(60);
  const [message, setMessage] = useState("");
  const [leaving, setLeaving] = useState(false);
  /** On small screens the panel hides until it is wanted. */
  const [sheet, setSheet] = useState(false);

  const now = history.now;
  const shown = live ?? now;
  const { rooms } = useRooms(shown, live !== null && live.plan !== now.plan);
  const { underlay } = shown.plan;
  const image = underlay && (picture ?? underlay.image);
  const picked = useMemo(() => {
    const { corners, walls, rooms } = now.plan;
    const list: Record<Picked["kind"], ReadonlyArray<{ id: string }>> = { corner: corners, wall: walls, room: rooms, opening: now.openings };
    return choice && list[choice.kind].some(({ id }) => id === choice.id) ? choice : null;
  }, [choice, now]);

  useEffect(() => {
    if (!message) return;
    const timer = window.setTimeout(() => setMessage(""), 5000);
    return () => window.clearTimeout(timer);
  }, [message]);

  /* ---------------------------------------------------------------- view */

  const boundsNow = (): Bounds => {
    const { corners } = now.plan;
    if (corners.length > 1) return boundsOf(corners.map(({ x, z }) => [x, z] as Point));
    if (underlay) {
      const far = Math.hypot(underlay.width, underlay.depth) / 2;
      const flat = Math.abs(underlay.turn % 90) < 1;
      const [w, d] = !flat ? [far, far] : Math.abs(underlay.turn % 180) < 1 ? [underlay.width / 2, underlay.depth / 2] : [underlay.depth / 2, underlay.width / 2];
      return { left: underlay.x - w, right: underlay.x + w, top: underlay.z - d, bottom: underlay.z + d };
    }
    return { left: -7, right: 7, top: -5, bottom: 5 };
  };
  const resting = useRef(0);
  const surface = useSurface({
    bounds: boundsNow,
    zoom: ZOOM,
    // Names are laid out anew when zooming has come to rest.
    onView: ({ scale: next }: View) => {
      window.clearTimeout(resting.current);
      resting.current = window.setTimeout(() => setScale((was) => (Math.abs(Math.log(next / was)) < 0.04 ? was : next)), 90);
    },
    actions: { press: (press) => press_(press), tap: (press) => tap(press), hover: (press) => hover(press) },
    keep: () => (picked ? placeOf(now, picked) : null),
  });
  const inSight = ({ left, right, top, bottom }: Bounds) => {
    const { width, height } = surface.size();
    const { scale: s, x, y } = surface.view();
    return left * s + x > 0 && right * s + x < width && top * s + y > 0 && bottom * s + y < height;
  };
  /** Shows a part of the plan if it is out of sight or tiny. */
  const reveal = (box: Bounds, close = false) => {
    if (close || !inSight(box)) surface.fit(box);
  };
  const around = ([x, z]: Point, far: number): Bounds => ({ left: x - far, right: x + far, top: z - far, bottom: z + far });

  /* ---------------------------------------------------------------- changes */

  const commit = (next: PlanDraft, mark: string | null = null, told = lostOpenings(now, next)) => {
    setMessage(told);
    setHistory((was) => record(was, withKnownNames(was.past, was.now, next, words), mark));
  };
  const change: Change = (make) => {
    setMessage(lostOpenings(now, make(now)));
    setHistory((was) => record(was, withKnownNames(was.past, was.now, make(was.now), words)));
  };
  const goBack = (way: typeof undo) => {
    setHistory(way);
    setMessage("");
  };
  const pick = (next: Picked | null) => {
    setPicked(next);
    setSheet(next !== null);
  };
  const setTool = (next: ToolId) => {
    showTool(next);
    setPen(NO_PEN);
    setRuler(null);
    setTyped(null);
    setLive(null);
    setHovered(null);
    if (next !== "select") pick(null);
  };
  const remove = (item: Picked) => {
    if (item.kind === "room") return setMessage("A room goes when its walls do. Delete one of them instead.");
    const next = removed(now, item);
    if (next === now) return setMessage("More than two walls meet here. Delete one of them instead.");
    commit(next, null, "");
    if (samePick(item, picked)) pick(null);
    setHovered(null);
  };

  /* ---------------------------------------------------------------- exact places */

  const step = units === "imperial" ? METERS_PER_INCH : 0.01;
  const { index, swings, words } = useMemo((): { index: LineIndex | null; swings: Swing[]; words: Written[] } => {
    if (!lines) return { index: null, swings: [], words: [] };
    const { bounds, laid } = lines;
    const middle: Point = [(bounds.left + bounds.right) / 2, (bounds.top + bounds.bottom) / 2];
    const put = underlay ? toPlan({ meters: underlay.width / (bounds.right - bounds.left), origin: middle, turn: underlay.turn }) : toPlan(laid);
    const [x, z] = underlay ? [underlay.x, underlay.z] : [0, 0];
    const place = (p: Point): Point => {
      const [px, pz] = put(p);
      return [px + x, pz + z];
    };
    const middleOf = ({ center: [cx, cy], radius, from, to }: NonNullable<DrawnLines["arcs"]>[number]): Point => {
      const angle = ((from + to) * Math.PI) / 360;
      return [cx + radius * Math.cos(angle), cy + radius * Math.sin(angle)];
    };
    const quarters = (lines.arcs ?? []).filter(({ from, to }) => Math.abs(Math.abs(to - from) - 90) < 20);
    // Words are read the way the sheet lay when it was opened, however the plan was turned since.
    const upright = toPlan(laid);
    return {
      index: new LineIndex(lines.segments.map(([a, b]) => [place(a), place(b)] as const)),
      swings: quarters.map((arc) => ({ center: place(arc.center), middle: place(middleOf(arc)) })),
      words: (lines.texts ?? []).map(({ text, at, width, height, turn }) => ({ word: { text, at: upright(at), width: width * laid.meters, height: height * laid.meters, turn: turn + laid.turn }, at: place(at) })),
    };
  }, [lines, underlay?.x, underlay?.z, underlay?.width, underlay?.turn]);
  const targets = useMemo(() => ({ corners: now.plan.corners.map(({ id, x, z }) => ({ id, at: [x, z] as Point })), walls: now.plan.walls.flatMap((wall) => {
    const ends = wallEnds(now, wall);
    return ends ? [{ wall, ends }] : [];
  }) }), [now]);
  /** What is measured starts and ends at the faces of walls, as with a tape. */
  const faces = useMemo(() => {
    if (tool !== "measure") return null;
    const outlines = [...rooms.flatMap(({ area }) => [area.sides, ...area.holes].map(pointsOf)), ...wallBars(now.plan).map(({ corners }) => corners)];
    return { corners: outlines.flat(), walls: outlines.flatMap((points) => points.map((p, i) => [p, points[(i + 1) % points.length]] as const)) };
  }, [tool, rooms, now.plan]);
  const exact = (press: Press, from: Point[] = [], but?: string): Snapped => {
    if (press.free) return { at: press.place, on: "free", guides: [] };
    if (faces) return snap(press.place, { ...faces, lines: null, from, reach: press.reach });
    return snap(press.place, {
      corners: targets.corners.filter(({ id }) => id !== but).map(({ at }) => at),
      walls: targets.walls.filter(({ wall }) => wall.from !== but && wall.to !== but).map(({ ends }) => ends),
      lines: index,
      from,
      reach: press.reach,
      step,
    });
  };

  /* ---------------------------------------------------------------- selecting and dragging */

  /** Shows what a drag does, and keeps it when it ends. */
  const dragging = (item: Picked | null, make: (press: Press) => PlanDraft): Drag => {
    const start = now;
    let last = start;
    return {
      move(press) {
        if (item) setPicked(item);
        setHovered(null);
        last = make(press);
        setLive(last);
      },
      end() {
        setLive(null);
        setPen(NO_PEN);
        commit(settle(start, last));
        if (item) setSheet(true);
      },
      cancel() {
        setLive(null);
        setPen(NO_PEN);
      },
    };
  };
  const dragCorner = (id: string, from: Press): Drag | null => {
    const corner = now.plan.corners.find((item) => item.id === id);
    if (!corner) return null;
    const off = minus([corner.x, corner.z], from.place);
    const far = targets.walls.filter(({ wall }) => wall.from === id || wall.to === id).map(({ wall, ends }) => ends[wall.from === id ? 1 : 0]);
    return dragging({ kind: "corner", id }, (press) => {
      const to = exact({ ...press, place: [press.place[0] + off[0], press.place[1] + off[1]] }, far, id);
      setPen({ from: null, to });
      return loose.moveCorner(now, id, to.at);
    });
  };
  const dragWall = (id: string, from: Press): Drag | null => {
    const line = targets.walls.find(({ wall }) => wall.id === id);
    if (!line) return null;
    const [a, b] = line.ends;
    const d = toward(a, b);
    const n = inward(d);
    const half = line.wall.open ? 0 : line.wall.thickness / 2;
    const level = ([p, q]: Segment) => Math.abs(dot2(toward(p, q), n)) < 0.01;
    const others = targets.walls.filter(({ wall, ends }) => wall.id !== id && level(ends)).map(({ ends }) => dot2(minus(ends[0], a), n));
    return dragging({ kind: "wall", id }, (press) => {
      const across = dot2(minus(press.place, from.place), n);
      if (press.free) return loose.moveWall(now, id, across);
      // The faces of the wall go onto the lines of the drawing.
      const drawn = index?.near(press.place, press.reach + half).filter(level).flatMap(([p]) => [dot2(minus(p, a), n) - half, dot2(minus(p, a), n) + half]) ?? [];
      const to = snapAcross(across, [0, ...others, ...drawn], press.reach * 0.7);
      return loose.moveWall(now, id, to === across ? Math.round(across / step) * step : to);
    });
  };
  const dragOpening = (id: string, from: Press): Drag | null => {
    const opening = now.openings.find((item) => item.id === id);
    const line = targets.walls.find(({ wall }) => wall.id === opening?.wallId);
    if (!opening || !line) return null;
    const along_ = (place: Point) => dot2(minus(place, line.ends[0]), toward(...line.ends));
    const off = opening.at - along_(from.place);
    return dragging({ kind: "opening", id }, (press) => {
      const near = nearestWall(now, press.place, press.reach * 2, false);
      const away = Math.abs(dot2(minus(press.place, line.ends[0]), inward(toward(...line.ends))));
      if (near && near.wall !== line.wall && away > Math.max(0.35, press.reach * 2.5)) return moveOpening(now, id, near.at, near.wall.id);
      const at = along_(press.place) + off;
      return moveOpening(now, id, press.free ? at : Math.round((at - opening.width / 2) / step) * step + opening.width / 2);
    });
  };
  /** The sides of the picked opening, to make it wider or narrower. */
  const handles = useMemo(() => {
    const opening = picked?.kind === "opening" ? shown.openings.find(({ id }) => id === picked.id) : undefined;
    const wall = shown.plan.walls.find(({ id }) => id === opening?.wallId);
    const ends = wall && wallEnds(shown, wall);
    if (!opening || !ends) return [];
    const d = toward(...ends);
    return (["from", "to"] as const).map((side) => ({ side, id: opening.id, a: ends[0], d, at: along(ends[0], d, opening.at + (side === "from" ? -0.5 : 0.5) * opening.width) }));
  }, [picked, shown]);

  /** What the eraser takes away at a place: never a room, and a wall instead of its corner. */
  const erasable = ({ place, reach }: Press): Picked | null => {
    const item = pickAt(now, rooms, place, reach);
    return item?.kind === "room" ? null : item?.kind === "corner" ? pickAt(now, rooms, place, reach, "wall") : item;
  };
  /** Everything the eraser is dragged across goes at once. */
  const erasing = (start: Press): Drag => {
    const going = new Map<string, Picked>();
    let last = start.place;
    return {
      move(press) {
        // A quick hand skips places between two moves: thin walls there count too.
        const [d, far] = [toward(last, press.place), distance(last, press.place)];
        const steps = Math.min(60, Math.ceil(far / press.reach) + 1);
        for (let i = 0; i <= steps; i += 1) {
          const item = erasable({ ...press, place: along(last, d, (far * i) / steps), reach: press.reach / 2 });
          if (item) going.set(item.id, item);
        }
        last = press.place;
        setHovered(null);
        setGoing([...going.values()]);
      },
      end() {
        setGoing([]);
        commit(removeAll(now, new Set(going.keys())), null, "");
      },
      cancel: () => setGoing([]),
    };
  };
  const press_ = (press: Press): Drag | null => {
    if (tool === "erase") return erasing(press);
    if (tool !== "select" && !OPENING_TOOLS[tool]) return drawing(press);
    const handle = handles.filter(({ at }) => distance(at, press.place) < press.reach).sort((one, two) => distance(one.at, press.place) - distance(two.at, press.place))[0];
    if (handle) {
      const { id, side, a, d } = handle;
      const other = dot2(minus(handles.find((item) => item.side !== side)!.at, a), d);
      return dragging({ kind: "opening", id }, (next) => {
        const at = dot2(minus(next.place, a), d);
        return resizeOpening(now, id, side, next.free ? at : other + Math.round((at - other) / step) * step);
      });
    }
    if (tool !== "select") {
      const there = pickAt(now, rooms, press.place, press.reach, "opening");
      return there && samePick(there, picked) ? dragOpening(there.id, press) : drawing(press);
    }
    const item = pickAt(now, rooms, press.place, press.reach);
    if (!item || item.kind === "room") return null;
    // A finger moves the sheet more often than a wall: it has to pick the thing first.
    if (press.touch && !samePick(item, picked)) {
      const wall = picked?.kind === "wall" ? now.plan.walls.find(({ id }) => id === picked.id) : undefined;
      if (item.kind !== "corner" || (wall?.from !== item.id && wall?.to !== item.id)) return null;
    }
    return item.kind === "corner" ? dragCorner(item.id, press) : item.kind === "wall" ? dragWall(item.id, press) : dragOpening(item.id, press);
  };
  const tap = (press: Press) => {
    if (tool === "select") return pick(pickAt(now, rooms, press.place, press.reach));
    if (tool === "erase") {
      const item = erasable(press);
      return item ? remove(item) : undefined;
    }
    if (OPENING_TOOLS[tool]) {
      const there = pickAt(now, rooms, press.place, press.reach, "opening");
      return there ? pick(there) : putOpening(press);
    }
    place(exact(press, pen.from ? [pen.from] : []));
  };
  const hover = (press: Press | null) => {
    pointer.current = press;
    if (!press) {
      setHovered(null);
      if (OPENING_TOOLS[tool]) setLive(null);
      if (!pen.from) setPen(NO_PEN);
      return;
    }
    if (tool === "select" || tool === "erase") {
      const wanted = tool === "erase" ? erasable(press) : pickAt(now, rooms, press.place, press.reach);
      return samePick(wanted, hovered) ? undefined : setHovered(wanted);
    }
    if (OPENING_TOOLS[tool]) {
      const there = pickAt(now, rooms, press.place, press.reach, "opening");
      if (!there) return showOpening(press);
      setLive(null);
      return samePick(there, hovered) ? undefined : setHovered(there);
    }
    if (typed === null) setPen({ from: pen.from, to: exact(press, pen.from ? [pen.from] : []) });
  };

  /* ---------------------------------------------------------------- drawing walls and measuring */

  /** As thick as it is drawn, where the drawing shows a wall there. */
  const thicknessOf = (from: Point, to: Point) => {
    const drawn = index && tool === "wall" ? thicknessAlong(index, from, to) : null;
    return drawn === null ? thickness : Math.round(drawn / (step / 2)) * (step / 2);
  };
  /** Where the pointer was last, and where and when a run of walls ended. */
  const pointer = useRef<Press | null>(null);
  const ended = useRef<{ at: Point; time: number }>({ at: [0, 0], time: -DOUBLE });
  /** Sets the next corner of a run of walls, or the end of what is measured. */
  const place = (to: Snapped, from = pen.from) => {
    setTyped(null);
    const time = performance.now();
    if (!from) {
      // The run was closed by the first click of a double click: the second one is not a new start.
      if (time - ended.current.time < DOUBLE && distance(ended.current.at, to.at) < 0.3) return;
      setRuler(null);
      return setPen({ from: to.at, to });
    }
    if (distance(from, to.at) < SHORTEST_WALL) return setPen(NO_PEN);
    if (tool === "measure") {
      setRuler([from, to.at]);
      setSheet(true);
      return setPen(NO_PEN);
    }
    const wide = thicknessOf(from, to.at);
    const next = addWall(now, from, to.at, { open: tool === "divider", thickness: wide });
    commit(next);
    if (next === now) setMessage("There is a wall here already");
    if (tool === "wall") setThickness(wide);
    // At another wall the run is complete, and the next one starts somewhere else.
    if (to.on === "corner" || to.on === "wall" || targets.walls.some(({ ends: [a, b] }) => distanceToSegment(a, b, to.at) < 0.01)) {
      ended.current = { at: to.at, time };
      return setPen(NO_PEN);
    }
    // A length that is typed can lead past the edge of the screen.
    if (inSight(around(to.at, 0))) return setPen({ from: to.at, to: pointer.current ? exact(pointer.current, [to.at]) : to });
    surface.fit(boundsOf(next.plan.corners.map(({ x, z }) => [x, z])));
    setPen({ from: to.at, to });
  };
  /** Without a pointer: arrows move the place where a line starts, and then say where it goes. */
  const steer = (arrow: Point, far: number) => {
    if (pen.from) return setPen({ from: pen.from, to: { at: along(pen.from, arrow, length || 1), on: "free", guides: [] } });
    const { width, height } = surface.size();
    const [x, z] = pen.to?.at ?? fromScreen(surface.view(), [width / 2, height / 2]).map((value) => Math.round(value / step) * step);
    const to = exact({ at: [0, 0], place: [x + arrow[0] * far, z + arrow[1] * far], touch: false, free: false, reach: step / 2 });
    setPen({ from: null, to });
    return to;
  };
  const drawing = (press: Press): Drag => {
    if (OPENING_TOOLS[tool]) return { move: showOpening, end: putOpening, cancel: () => setLive(null) };
    // Pressing in one place and letting go in another draws the line between them.
    const from = pen.from ?? exact(press).at;
    const was = pen;
    return { move: (next) => setPen({ from, to: exact(next, [from]) }), end: (next) => place(exact(next, [from]), from), cancel: () => setPen(was) };
  };
  const length = pen.from && pen.to ? distance(pen.from, pen.to.at) : 0;
  /** A line whose length is typed is meant to be straight, unless it leads to a corner. */
  const startTyping = (text: string) => {
    const { from, to } = pen;
    if (from && to && to.on !== "corner" && length > 0) setPen({ from, to: { ...to, at: squared(from, to.at) } });
    setTyped(text);
  };
  const typeLength = (text: string) => {
    const meters = parseLength(text, units);
    if (!pen.from || !pen.to) return setTyped(null);
    if (length === 0) return setMessage("Point to where the wall goes first, or press an arrow key");
    if (meters === null || meters < SHORTEST_WALL) return setMessage(units === "imperial" ? `Type a length like 12'6 or 150"` : "Type a length like 3.8 or 380 cm");
    place({ at: along(pen.from, toward(pen.from, pen.to.at), meters), on: "free", guides: [] });
    surface.root.current?.focus({ preventScroll: true });
  };

  /* ---------------------------------------------------------------- doors and windows */

  const openingAt = (press: Press, id: string): PlanDraft | null => {
    const kind = OPENING_TOOLS[tool];
    const near = kind && nearestWall(now, press.place, Math.max(press.reach * 2, 0.4), false);
    if (!kind || !near) return null;
    const [a, b] = near.ends;
    const long = distance(a, b);
    const right = dot2(minus(press.place, a), inward(toward(a, b))) > 0;
    const drawn = index && !press.free ? jambsAt(index, near.ends, near.at, near.wall.thickness) : null;
    const shown = drawn && kind === "door" ? doorAt(swings, near.ends, drawn.at, drawn.width) : { kind };
    // As it is drawn, or hinged at the nearer end of the wall and opening to where the pointer is.
    const swing = { hinge: near.at < long / 2 ? ("from" as const) : ("to" as const), opens: right ? ("right" as const) : ("left" as const) };
    const swings_ = shown.kind === "door" || shown.kind === "double-door";
    const { kind: found, ...sides } = shown;
    const next = addOpening(now, near.wall.id, found, drawn?.at ?? near.at, { id, ...(drawn ? { width: drawn.width } : {}), ...(swings_ ? { ...swing, ...sides } : {}) });
    return next === now ? null : next;
  };
  const showOpening = (press: Press) => {
    const next = openingAt(press, "new");
    setLive(next);
    setHovered(next ? { kind: "opening", id: "new" } : null);
  };
  const putOpening = (press: Press) => {
    const id = newId("opening");
    const next = openingAt(press, id);
    setLive(null);
    setHovered(null);
    if (!next) return setMessage(now.plan.walls.length === 0 ? "Draw a wall first" : "Click on a wall that has room for it");
    commit(next);
    pick({ kind: "opening", id });
  };

  /* ---------------------------------------------------------------- keys */

  const nudge = (arrow: Point, far: number) => {
    if (!picked || picked.kind === "room") return surface.pan(-arrow[0] * 60, -arrow[1] * 60);
    const by: Point = [arrow[0] * far, arrow[1] * far];
    const mark = `${picked.kind} ${picked.id}`;
    if (picked.kind === "corner") {
      const corner = now.plan.corners.find(({ id }) => id === picked.id);
      if (corner) commit(moveCorner(now, picked.id, [corner.x + by[0], corner.z + by[1]]), mark);
      return;
    }
    const opening = now.openings.find(({ id }) => id === picked.id);
    const line = targets.walls.find(({ wall }) => wall.id === (opening?.wallId ?? picked.id));
    if (!line) return;
    const d = toward(...line.ends);
    const part = dot2(by, opening ? d : inward(d));
    // An arrow along a wall can't move it, and one across it can't move its doors.
    if (Math.abs(part) < far * 0.3) return;
    const by_ = Math.sign(part) * far;
    commit(opening ? moveOpening(now, opening.id, opening.at + by_) : moveWall(now, picked.id, by_), mark);
  };
  const keys = (event: KeyboardEvent) => {
    if (leaving || event.defaultPrevented) return;
    const field = event.target instanceof HTMLElement ? event.target.closest<HTMLInputElement>("input, select, textarea, dialog") : null;
    if (field && (field.tagName === "DIALOG" || fieldNeeds(field, event))) return;
    const key = event.key.toLowerCase();
    const done = () => event.preventDefault();
    // What is held can only be put back: another key would change it under the hand.
    if (surface.holds()) {
      if (key !== "escape") return;
      surface.letGo();
      return done();
    }
    const draws = tool === "wall" || tool === "divider" || tool === "measure";
    if (event.ctrlKey || event.metaKey) {
      if (key === "z" || key === "y") {
        goBack(key === "y" || event.shiftKey ? redo : undo);
        done();
      }
      return;
    }
    if (event.altKey) return;
    if (ARROWS[event.key]) {
      const far = event.shiftKey ? (units === "imperial" ? METERS_PER_FOOT : 0.1) : step;
      if (draws) steer(ARROWS[event.key], far);
      else nudge(ARROWS[event.key], far);
      return done();
    }
    if (key === "escape") {
      if (pen.from) setPen(NO_PEN);
      else if (tool !== "select") setTool("select");
      else pick(null);
      return done();
    }
    if (key === "enter" && draws && field === null && !(event.target instanceof HTMLButtonElement)) {
      const start = pen.from ? null : (pen.to ?? steer([0, 0], 0));
      if (start) place(start);
      else setPen(NO_PEN);
      return done();
    }
    if ((key === "delete" || key === "backspace") && picked) {
      remove(picked);
      return done();
    }
    if (pen.from && tool !== "measure" && /^[\d.']$/.test(key)) {
      startTyping(key);
      return done();
    }
    if (key === "+" || key === "=") surface.zoom(1.25);
    else if (key === "-") surface.zoom(0.8);
    else if (key === "f" || key === "0") surface.fit();
    else {
      const next = TOOLS.find((item) => item.key.toLowerCase() === key);
      if (!next) return;
      setTool(next.id);
    }
    done();
  };
  useEffect(() => surface.root.current?.focus({ preventScroll: true }), []);
  useEffect(() => {
    onKeep?.({ draft: now, name, height: ceiling });
  }, [now, name, ceiling]);
  const touched = worked || history.past.length > 0 || name !== givenName || ceiling !== givenHeight;
  // Closing the page would lose the plan: the browser asks first.
  useEffect(() => {
    if (!touched) return;
    const closing = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", closing);
    return () => window.removeEventListener("beforeunload", closing);
  }, [touched]);
  const latestKeys = useRef(keys);
  latestKeys.current = keys;
  useEffect(() => {
    const down = (event: KeyboardEvent) => latestKeys.current(event);
    // However long an arrow is held, the move is one step to undo.
    const up = (event: KeyboardEvent) => ARROWS[event.key] && setHistory(rest);
    window.addEventListener("keydown", down);
    window.addEventListener("keyup", up);
    return () => {
      window.removeEventListener("keydown", down);
      window.removeEventListener("keyup", up);
    };
  }, []);

  /** What was chosen in the panel replaces the button that was pressed: the focus goes on to the title of the new part. */
  const panel = useRef<HTMLElement>(null);
  useEffect(() => {
    if (window.document.activeElement === window.document.body) panel.current?.querySelector("h2")?.focus({ preventScroll: true });
  }, [picked?.id]);

  /** Enter and Esc end typing: the keys belong to the plan again. A field that refused what was typed keeps them. */
  const leaveField = ({ key, target }: { key: string; target: EventTarget }) => {
    if ((key !== "Enter" && key !== "Escape") || !(target instanceof HTMLInputElement) || !target.closest(".st-input")) return;
    window.setTimeout(() => {
      if (target.getAttribute("aria-invalid") !== "true" && window.document.activeElement === target) surface.root.current?.focus({ preventScroll: true });
    }, 0);
  };

  /* ---------------------------------------------------------------- what is on the screen */

  const checks = useMemo(() => checksOf(now, roomsOf(now.plan).rooms, ceiling).filter(({ text }) => !seen.includes(text)), [now, seen, ceiling]);
  const notes = useMemo(() => read.filter((note) => !seen.includes(note)), [read, seen]);
  const ends = useMemo(() => looseEnds(now), [now]);
  const touch = useMemo(() => window.matchMedia("(pointer: coarse)").matches, []);
  const say = (text: string) => (touch ? text.replace(/^Click/, "Tap") : text);
  const active = TOOLS.find(({ id }) => id === tool)!;
  const hint = pen.from && tool !== "measure" ? `Click the next corner${touch ? "" : ", or type a length"}` : pen.from ? "Click the other end" : active.hint;
  const wall = picked?.kind === "wall" ? shown.plan.walls.find(({ id }) => id === picked.id) : undefined;
  const placed = picked?.kind === "room" ? rooms.find(({ room }) => room.id === picked.id) : undefined;
  const parts = { draft: shown, rooms, units, onChange: change, onPick: pick, onRemove: () => picked && remove(picked) };
  const setUnits = (next: UnitSystem) => {
    showUnits(next);
    onUnits?.(next);
    // The first walls get a thickness that is usual there.
    if (now.plan.walls.length === 0) setThickness(THICKNESSES[next][0]);
  };
  const finish = () => {
    const no = cantBuild(now, units);
    if (no) setMessage(no);
    else onDone({ draft: now, name, height: ceiling });
  };
  // A long list of rooms isn't made anew for every move of the pointer.
  const floor = useMemo(
    () => (
      <FloorPart
        rooms={rooms}
        units={units}
        onUnits={setUnits}
        ceiling={ceiling}
        onCeiling={setCeiling}
        checks={checks}
        onCheck={({ at, picked: item }) => {
          if (item) pick(item);
          reveal(around(at, 2.5), true);
        }}
        notes={notes}
        onNote={(note) => {
          // A note that names a room leads there.
          const said = note.toLowerCase();
          const room = rooms.filter(({ room: { name } }) => name.toLowerCase().split(", ").every((part) => said.includes(part))).sort((one, two) => two.room.name.length - one.room.name.length)[0];
          if (room) reveal(boundsOf(room.area.sides.map(({ a }) => a)), true);
          else surface.fit();
        }}
        onDismiss={(text) => setSeen([...seen, text])}
        onPick={(item) => {
          pick(item);
          const room = rooms.find(({ room }) => room.id === item.id);
          if (room) reveal(boundsOf(room.area.sides.map(({ a }) => a)));
        }}
        strength={strength}
        onStrength={image ? setStrength : null}
        onTurn={() => {
          commit(turnPlan(now, 90));
          window.setTimeout(() => surface.fit(), 50);
        }}
        onMeasure={() => setTool("measure")}
      />
    ),
    [rooms, units, ceiling, checks, notes, seen, strength, image, now],
  );
  const wallLine = wall && wallEnds(shown, wall);
  const spoken = !picked ? "" : wall && wallLine ? `Wall, ${formatAbout(distance(...wallLine), units)}, ${besides(shown, rooms, wall, distance(...wallLine) / 2).join(" and ")}` : placed ? placed.room.name : picked.kind === "corner" ? "Corner" : "Opening";
  const cornerMarks = wall ? [wall.from, wall.to] : [];
  const marks = shown.plan.corners.filter(({ id }) => cornerMarks.includes(id) || (picked?.kind === "corner" && picked.id === id) || (hovered?.kind === "corner" && hovered.id === id));

  return (
    <section className="pl-editor" aria-label="Floor plan" onDrop={(event) => event.dataTransfer.files.length > 0 && setMessage("Go back first to open another drawing")}>
      <header className="st-topbar pl-top">
        <IconButton icon="back" label="Back" onClick={() => (touched ? setLeaving(true) : onCancel())} />
        <div className="st-roomname">
          <CommitInput value={name} label="Name of the floor" onCommit={(text) => (text.trim() ? setName(text.trim()) : false)} />
        </div>
        <IconButton icon="undo" label="Undo (Ctrl+Z)" disabled={history.past.length === 0} onClick={() => goBack(undo)} />
        <IconButton icon="redo" label="Redo (Ctrl+Shift+Z)" disabled={history.future.length === 0} onClick={() => goBack(redo)} />
        <span className="st-spacer" />
        <Button primary icon="room" onClick={finish}>
          {doneLabel}
        </Button>
      </header>
      <nav className="st-rail pl-rail" aria-label="Tools">
        {TOOLS.map((item) => (
          <button key={item.id} type="button" className={tool === item.id ? "is-active" : ""} aria-pressed={tool === item.id} title={`${item.label} (${item.key})`} onClick={() => setTool(item.id)}>
            <PlanIcon name={item.icon} />
            <span>{item.label}</span>
          </button>
        ))}
      </nav>
      <div className={`pl-surface is-${tool}${live && tool === "select" ? " is-dragging" : ""}${hovered && hovered.kind !== "room" ? " is-over-item" : ""}`} ref={surface.root} tabIndex={0} role="application" aria-label={tool === "wall" || tool === "divider" ? "Floor plan. Arrow keys move the start of a wall, Enter sets it. Then an arrow key and a length draw the wall." : "Floor plan. Arrow keys move what is picked, or the view."}>
        {image && underlay ? <Drawing image={image} place={underlay} strength={strength} /> : null}
        <PlanCanvas draft={shown} rooms={rooms} units={units} scale={scale} picked={picked} hovered={hovered} going={going} removing={tool === "erase"} under={<Grid units={units} scale={scale} />}>
          {live ? null : ends.map(({ corner, at }) => (
            <Fixed key={corner} at={at}>
              <circle className="pl-loose" r={7} />
            </Fixed>
          ))}
          {wallLine ? <LengthTag line={wallLine} thickness={wall.thickness} units={units} /> : null}
          {marks.map(({ id, x, z }) => (
            <Fixed key={id} at={[x, z]}>
              <circle className={`pl-handle${picked?.kind === "corner" && picked.id === id ? " is-picked" : ""}`} r={touch ? 9 : 6} />
            </Fixed>
          ))}
          {handles.map(({ side, at }) => (
            <Fixed key={side} at={at}>
              <rect className="pl-handle" x={touch ? -8 : -5} y={touch ? -8 : -5} width={touch ? 16 : 10} height={touch ? 16 : 10} rx={2} />
            </Fixed>
          ))}
          {pen.from && pen.to && length > 0.001 ? <PenLine from={pen.from} to={pen.to.at} thickness={tool === "wall" ? thicknessOf(pen.from, pen.to.at) : 0} units={units} tag={typed === null} /> : null}
          {pen.to ? <SnapMark snapped={pen.to} /> : null}
          {ruler ? <PenLine from={ruler[0]} to={ruler[1]} thickness={0} units={units} tag ends /> : null}
        </PlanCanvas>
        {typed !== null && pen.from && pen.to ? (
          <div className="pl-typed" data-over style={{ "--px": (pen.from[0] + pen.to.at[0]) / 2, "--pz": (pen.from[1] + pen.to.at[1]) / 2 } as CSSProperties}>
            <input
              autoFocus
              value={typed}
              aria-label="Length"
              onChange={(event) => setTyped(event.target.value)}
              onBlur={() => setTyped(null)}
              onKeyDown={(event) => {
                if (event.key === "Enter") typeLength(typed);
                else if (event.key === "Escape") {
                  setTyped(null);
                  surface.root.current?.focus({ preventScroll: true });
                } else return;
                event.preventDefault();
                event.stopPropagation();
              }}
            />
          </div>
        ) : null}
        {hint ? (
          <div className="st-hint pl-hint" data-over>
            <span>{say(hint)}</span>
            <Button onClick={() => (pen.from ? setPen(NO_PEN) : setTool("select"))}>{pen.from ? "Finish" : "Done"}</Button>
          </div>
        ) : null}
        <div className="pl-view" data-over role="group" aria-label="View">
          <button type="button" className="st-iconbutton pl-sheet-button" aria-label="Rooms and settings" aria-expanded={sheet} onClick={() => setSheet(!sheet)}>
            <PlanIcon name="list" />
            {checks.length + notes.length > 0 ? <b>{checks.length + notes.length}</b> : null}
          </button>
          <IconButton icon="plus" label="Zoom in (+)" onClick={() => surface.zoom(1.4)} />
          <IconButton icon="minus" label="Zoom out (-)" onClick={() => surface.zoom(1 / 1.4)} />
          <button type="button" className="st-iconbutton" aria-label="Show everything (F)" title="Show everything (F)" onClick={() => surface.fit()}>
            <PlanIcon name="fit" />
          </button>
        </div>
        {message ? (
          <div className="st-message" role="status" data-over>
            <span>{message}</span>
            <IconButton icon="close" label="Dismiss" onClick={() => setMessage("")} />
          </div>
        ) : null}
        <p className="pl-spoken" role="status">
          {spoken}
        </p>
      </div>
      <aside className={`pl-panel${sheet ? " is-open" : ""}`} aria-label="Details" ref={panel} onKeyDown={leaveField}>
        {wall ? (
          <WallPart
            {...parts}
            wall={wall}
            stays={stays}
            onStays={setStays}
            onAdd={(kind) => {
              const id = newId("opening");
              const [from, to] = freeStretches(now, wall.id).sort((one, two) => two[1] - two[0] - (one[1] - one[0]))[0] ?? [0, 0];
              // A door opens into the smaller room, and never to the outside.
              const [left, right] = beside(now, rooms, wall, (from + to) / 2);
              const opens = !right || (left && left.area.size < right.area.size) ? "left" : "right";
              const next = addOpening(now, wall.id, kind, (from + to) / 2, { id, ...(kind === "door" ? { opens } : {}) });
              if (next === now) return setMessage("There is no room for it in this wall");
              commit(next);
              pick({ kind: "opening", id });
            }}
            onSplit={() => {
              const next = wallLine ? splitWall(now, wall.id, distance(...wallLine) / 2) : now;
              commit(next);
              if (next === now) setMessage("There is no room for a cut between its doors and windows");
            }}
          />
        ) : picked?.kind === "opening" ? (
          <OpeningPart {...parts} id={picked.id} ceiling={ceiling} />
        ) : placed ? (
          <RoomPart {...parts} placed={placed} ceiling={ceiling} />
        ) : picked?.kind === "corner" ? (
          <CornerPart {...parts} id={picked.id} />
        ) : tool === "measure" ? (
          <MeasurePart
            measured={ruler ? distance(...ruler) : null}
            units={units}
            onClose={() => setTool("select")}
            onSize={(meters) => {
              const next = ruler ? scalePlan(now, meters / distance(...ruler)) : now;
              const no = tooLarge(next.plan, units);
              if (no) return no;
              commit(next);
              setTool("select");
              setMessage(`The plan is now measured by ${formatLength(meters, units)}`);
              window.setTimeout(() => surface.fit(), 50);
            }}
          />
        ) : tool === "wall" || tool === "divider" ? (
          <WallToolPart units={units} onUnits={setUnits} thickness={thickness} onThickness={setThickness} divider={tool === "divider"} onClose={() => setTool("select")} />
        ) : (
          floor
        )}
      </aside>
      {leaving ? (
        <Dialog
          title="Leave without building?"
          onClose={() => setLeaving(false)}
          footer={
            <>
              <Button onClick={onCancel}>Leave</Button>
              <Button primary onClick={() => setLeaving(false)}>
                Keep working
              </Button>
            </>
          }
        >
          <p>Your changes to this plan are lost when you leave.</p>
        </Dialog>
      ) : null}
    </section>
  );
}

/** A quiet grid: feet or metres, and coarser when zoomed out. */
function Grid({ units, scale }: { units: UnitSystem; scale: number }) {
  const unit = units === "imperial" ? METERS_PER_FOOT : 1;
  const cell = [1, 2, 5, 10, 20, 50].map((count) => count * unit).find((size) => size * scale >= 22) ?? 100 * unit;
  return (
    <>
      <defs>
        <pattern id="pl-grid" width={cell} height={cell} patternUnits="userSpaceOnUse">
          <path d={`M0 0H${cell}M0 0V${cell}`} strokeWidth={2 / scale} />
        </pattern>
      </defs>
      <rect className="pl-grid" x={-cell * 200} y={-cell * 200} width={cell * 400} height={cell * 400} />
    </>
  );
}

/** Angle to write along a line: never upside down, and from below on upright ones. */
const reading = ([x, z]: Point) => {
  const degrees = (Math.atan2(z, x) * 180) / Math.PI;
  return degrees > 89.5 ? degrees - 180 : degrees < -90.5 ? degrees + 180 : degrees;
};

function LengthTag({ line: [a, b], thickness, units }: { line: readonly [Point, Point]; thickness: number; units: UnitSystem }) {
  const d = toward(a, b);
  const angle = reading(d);
  // Above the wall as it is read.
  const up = inward([Math.cos((angle * Math.PI) / 180), Math.sin((angle * Math.PI) / 180)]);
  const at = along([(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], up, -thickness / 2);
  const text = formatLength(distance(a, b), units);
  return (
    <Fixed at={at} className="pl-tag">
      <g transform={`rotate(${angle}) translate(0 -14)`}>
        <rect x={-text.length * 3.7 - 6} y={-9} width={text.length * 7.4 + 12} height={18} rx={5} />
        <text y={4}>{text}</text>
      </g>
    </Fixed>
  );
}

/** The wall or the distance between two places while it is drawn. */
function PenLine({ from, to, thickness, units, tag, ends }: { from: Point; to: Point; thickness: number; units: UnitSystem; tag: boolean; ends?: boolean }) {
  const side = inward(toward(from, to));
  const half = thickness / 2;
  return (
    <g className="pl-pen">
      {thickness > 0 ? <path className="is-wall" d={lineOf([along(from, side, -half), along(to, side, -half), along(to, side, half), along(from, side, half)], true)} /> : null}
      <path className="is-middle" d={lineOf([from, to])} />
      {ends
        ? [from, to].map((at, i) => (
            <Fixed key={i} at={at}>
              <circle r={4} />
            </Fixed>
          ))
        : null}
      {tag ? <LengthTag line={[from, to]} thickness={thickness} units={units} /> : null}
    </g>
  );
}

function SnapMark({ snapped: { at, on, guides } }: { snapped: Snapped }) {
  return (
    <g className={`pl-snap is-${on}`}>
      {guides.map((guide, i) => (
        <path key={i} d={lineOf(guide)} />
      ))}
      <Fixed at={at}>{on === "corner" ? <circle r={7} /> : on === "free" ? <path d="M-6 0H6M0 -6V6" /> : <rect x={-5} y={-5} width={10} height={10} />}</Fixed>
    </g>
  );
}
