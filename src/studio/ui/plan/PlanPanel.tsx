/** Beside the plan: what is picked, or the whole floor. */
import { useId, type KeyboardEvent, type ReactNode } from "react";
import { feet, formatAbout, formatArea, formatLength, inches, type UnitSystem } from "../../model/units";
import { canRemoveCorner, freeStretches, moveOpening, removeCorner, setLength, setOpening, setRoom, setWall } from "../../plan/edit";
import { distance, dot2, minus, toward } from "../../plan/geometry";
import { OPENINGS } from "../../plan/openings";
import type { PlacedRoom } from "../../plan/rooms";
import { wallEnds } from "../../plan/tidy";
import type { OpeningKind, PlanDraft, PlanWall, Point } from "../../plan/types";
import { Button, CommitInput, Field, IconButton, LengthInput, Section, Segmented, Select, Slider, Toggle } from "../controls";
import { aroundRoom, besides, ceilingOver } from "./aroundRoom";
import type { Check } from "./checks";
import { PlanIcon } from "./icons";
import { roomSize } from "./PlanCanvas";
import type { Picked } from "./pick";

/** Nine feet, metres. */
export const USUAL_CEILING = 2.7432;
const USUAL_NAMES = ["Living room", "Great room", "Kitchen", "Dining room", "Primary bedroom", "Bedroom", "Primary bath", "Bath", "Powder room", "Hall", "Entry", "Closet", "Pantry", "Laundry", "Office", "Mudroom", "Media room", "Gym", "Stairs", "Garage"];
export const THICKNESSES: Record<UnitSystem, number[]> = { imperial: [4.5, 6.5, 8, 10, 12].map(inches), metric: [0.1, 0.15, 0.2, 0.25, 0.3] };

/** Limits of the fields in numbers that people can read, metres. */
const LIMITS: Record<UnitSystem, { wall: [number, number]; thick: [number, number]; opening: number; high: number; ceiling: [number, number] }> = {
  imperial: { wall: [inches(2), feet(600)], thick: [inches(1), feet(3)], opening: inches(8), high: inches(4), ceiling: [feet(6), feet(30)] },
  metric: { wall: [0.05, 200], thick: [0.02, 1], opening: 0.2, high: 0.1, ceiling: [1.8, 9] },
};

export type Change = (change: (draft: PlanDraft) => PlanDraft) => void;

type PartProps = { draft: PlanDraft; rooms: readonly PlacedRoom[]; units: UnitSystem; onChange: Change; /** Null for no selection. */ onPick(picked: Picked | null): void; onRemove(): void };

/** A finger taps, and has no keys to hold. */
const onTouch = () => window.matchMedia("(pointer: coarse)").matches;
const click = () => (onTouch() ? "Tap" : "Click");

/** What people call the ends of a wall on the screen. */
export function endNames([a, b]: [Point, Point]): [string, string] {
  const [x, z] = minus(b, a);
  if (Math.abs(x) >= Math.abs(z)) return x >= 0 ? ["Left", "Right"] : ["Right", "Left"];
  return z >= 0 ? ["Top", "Bottom"] : ["Bottom", "Top"];
}

const between = ([one, two]: [string, string]) => (one === two ? (one === "Outside" ? "Outside" : `Inside ${one}`) : `Between ${one === "Outside" ? "outside" : one} and ${two === "Outside" ? "outside" : two}`);

function Head({ title, detail, children, onClose }: { title: string; detail?: string; children?: ReactNode; onClose?(): void }) {
  return (
    <header className="pl-panel-head">
      <div>
        <h2 tabIndex={-1}>{title}</h2>
        {detail ? <small>{detail}</small> : null}
      </div>
      {children}
      {onClose ? <IconButton icon="close" label="Close" onClick={onClose} /> : null}
    </header>
  );
}

export function WallPart({ draft, rooms, units, onChange, onPick, onRemove, wall, stays, onStays, onSplit, onAdd }: PartProps & { wall: PlanWall; stays: "from" | "to"; onStays(stays: "from" | "to"): void; onSplit(): void; onAdd(kind: OpeningKind): void }) {
  const ends = wallEnds(draft, wall);
  if (!ends) return null;
  const length = distance(...ends);
  const names = endNames(ends);
  const d = toward(...ends);
  // The clear length counts for people who measured in the room: it can be typed where the room takes up the whole wall.
  const clear = rooms.flatMap(({ room, area }) =>
    area.sides.flatMap(({ a, b, walls }) => {
      if (wall.open || !walls.includes(wall.id)) return [];
      const [from, to] = [a, b].map((p) => dot2(minus(p, ends[0]), d)).sort((x, y) => x - y);
      return from < 0.5 && length - to < 0.5 && to - from > 0.3 ? [{ id: room.id, name: room.name, length: distance(a, b) }] : [];
    }),
  );
  return (
    <>
      <Head title={wall.open ? "Dividing line" : "Wall"} detail={between(besides(draft, rooms, wall, length / 2))} onClose={() => onPick(null)} />
      <div className="pl-panel-body">
        <div className="st-row">
          <Field label="Length">
            <LengthInput value={length} units={units} min={LIMITS[units].wall[0]} max={LIMITS[units].wall[1]} label="Length" onCommit={(meters) => onChange((now) => setLength(now, wall.id, meters, stays))} />
          </Field>
          {wall.open ? null : (
            <Field label="Thickness">
              <LengthInput value={wall.thickness} units={units} min={LIMITS[units].thick[0]} max={LIMITS[units].thick[1]} label="Thickness" onCommit={(thickness) => onChange((now) => setWall(now, wall.id, { thickness }))} />
            </Field>
          )}
        </div>
        {wall.open ? null : <Thicknesses units={units} value={wall.thickness} onChange={(thickness) => onChange((now) => setWall(now, wall.id, { thickness }))} />}
        {clear.map((side) => (
          <Field key={side.id} label={`Clear length in ${side.name}`}>
            <LengthInput value={side.length} units={units} min={LIMITS[units].wall[0]} max={LIMITS[units].wall[1]} label={`Clear length in ${side.name}`} onCommit={(meters) => onChange((now) => setLength(now, wall.id, length + meters - side.length, stays))} />
          </Field>
        ))}
        <p className="st-note">Length is measured between the middles of the walls it meets.</p>
        <div className="st-field">
          <span>When the length changes</span>
          <Segmented wide label="When the length changes" value={stays} options={names.map((name, i) => ({ value: (["from", "to"] as const)[i], label: `${name} stays` })).sort((one, two) => (/Left|Top/.test(one.label) ? -1 : /Left|Top/.test(two.label) ? 1 : 0))} onChange={onStays} />
        </div>
        <Toggle label="Only a line between two rooms, no wall" checked={wall.open === true} onChange={(open) => onChange((now) => setWall(now, wall.id, { open }))} />
        <div className="pl-buttons">
          {wall.open ? null : (
            <>
              <Tool icon="door" label="Add a door" onClick={() => onAdd("door")} />
              <Tool icon="window" label="Add a window" onClick={() => onAdd("window")} />
            </>
          )}
          <Tool icon="split" label="Split in two" onClick={onSplit} />
          <Button icon="trash" onClick={onRemove}>
            Delete
          </Button>
        </div>
      </div>
    </>
  );
}

/** Thicknesses that walls often have, under the field for it. */
const Thicknesses = ({ units, value, onChange }: { units: UnitSystem; value: number; onChange(thickness: number): void }) => (
  <div className="st-field">
    <small>Usual thicknesses</small>
    <div className="st-chips pl-thick" role="group" aria-label="Usual thicknesses">
      {THICKNESSES[units].map((usual) => (
        <button key={usual} type="button" className={Math.abs(usual - value) < 0.001 ? "is-active" : ""} onClick={() => onChange(usual)}>
          {formatLength(usual, units)}
        </button>
      ))}
    </div>
  </div>
);

/** A button with one of the plan's own icons. */
export const Tool = ({ icon, label, onClick, disabled }: { icon: Parameters<typeof PlanIcon>[0]["name"]; label: string; onClick(): void; disabled?: boolean }) => (
  <button type="button" className="st-button" onClick={onClick} disabled={disabled}>
    <PlanIcon name={icon} size={16} />
    {label}
  </button>
);

export function OpeningPart({ draft, rooms, units, onChange, onPick, onRemove, id, ceiling }: PartProps & { id: string; ceiling: number }) {
  const opening = draft.openings.find((item) => item.id === id);
  const wall = draft.plan.walls.find((item) => item.id === opening?.wallId);
  const ends = wall && wallEnds(draft, wall);
  if (!opening || !wall || !ends) return null;
  const names = endNames(ends);
  const sides = besides(draft, rooms, wall, opening.at);
  const swings = opening.kind === "door" || opening.kind === "double-door";
  // Counted from the left or from the top, whichever way the wall was drawn.
  const first = /Left|Top/.test(names[0]);
  const length = distance(...ends);
  const free = freeStretches(draft, wall.id, id).find(([from, to]) => opening.at > from - 0.001 && opening.at < to + 0.001);
  const widest = free ? free[1] - free[0] : length;
  const start = first ? opening.at - opening.width / 2 : length - opening.at - opening.width / 2;
  const change = (part: Parameters<typeof setOpening>[2]) => onChange((now) => setOpening(now, id, part));
  const ordered = <T,>(list: [T, T]): [T, T] => (first ? list : [list[1], list[0]]);
  return (
    <>
      <Head title={OPENINGS[opening.kind].label} detail={between(sides)} onClose={() => onPick(null)} />
      <div className="pl-panel-body">
        <Field label="Kind">
          <Select label="Kind" value={opening.kind} onChange={(kind) => change({ kind: kind as OpeningKind })}>
            {(Object.keys(OPENINGS) as OpeningKind[]).map((kind) => (
              <option key={kind} value={kind}>
                {OPENINGS[kind].label}
              </option>
            ))}
          </Select>
        </Field>
        <div className="st-row">
          <Field label="Width">
            <LengthInput value={opening.width} units={units} min={LIMITS[units].opening} max={Math.max(LIMITS[units].opening, widest)} label="Width" onCommit={(width) => change({ width })} />
          </Field>
          <Field label={`From the ${first ? names[0] : names[1]} end`.replace(/the (\w)/, (_, letter: string) => `the ${letter.toLowerCase()}`)}>
            <LengthInput value={start} units={units} max={length} label="Distance to the end of the wall" onCommit={(meters) => onChange((now) => moveOpening(now, id, first ? meters + opening.width / 2 : length - meters - opening.width / 2))} />
          </Field>
        </div>
        <div className="st-row">
          <Field label={opening.kind === "window" ? "Bottom above floor" : "Step above floor"}>
            <LengthInput value={opening.sill} units={units} max={Math.max(0, opening.head - LIMITS[units].high)} label="Bottom above the floor" onCommit={(sill) => change({ sill })} />
          </Field>
          <Field label="Top above floor">
            <LengthInput value={opening.head} units={units} min={opening.sill + LIMITS[units].high} max={ceilingOver(draft, rooms, wall, opening.at, ceiling)} label="Top above the floor" onCommit={(head) => change({ head })} />
          </Field>
        </div>
        {opening.kind === "door" ? (
          <div className="st-field">
            <span>Hinges</span>
            <Segmented wide label="Hinges" value={opening.hinge ?? "from"} options={ordered([{ value: "from" as const, label: names[0] }, { value: "to" as const, label: names[1] }])} onChange={(hinge) => change({ hinge })} />
          </div>
        ) : null}
        {swings ? (
          <div className="st-field">
            <span>Opens into</span>
            <Segmented
              wide
              label="Opens into"
              value={opening.opens ?? "right"}
              options={[
                { value: "left" as const, label: sides[0] === sides[1] ? "This side" : sides[0] },
                { value: "right" as const, label: sides[0] === sides[1] ? "The other side" : sides[1] },
              ]}
              onChange={(opens) => change({ opens })}
            />
          </div>
        ) : null}
        <div className="pl-buttons">
          <Button icon="trash" onClick={onRemove}>
            Delete
          </Button>
        </div>
      </div>
    </>
  );
}

/** "Bedroom", or "Bedroom 3" when two others have that name. */
export function freeName(name: string, taken: readonly string[]) {
  if (!taken.includes(name)) return name;
  let number = 2;
  while (taken.includes(`${name} ${number}`)) number += 1;
  return `${name} ${number}`;
}

const STEPS: Record<string, number | undefined> = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 };

/** Names to choose from. One stop for the Tab key: the arrow keys go from name to name. */
function UsualNames({ value, onPick }: { value: string; onPick(name: string): void }) {
  const first = Math.max(0, USUAL_NAMES.indexOf(value));
  const go = (event: KeyboardEvent<HTMLDivElement>) => {
    const step = STEPS[event.key];
    if (!step) return;
    // The plan would move too.
    event.preventDefault();
    event.stopPropagation();
    const names = [...event.currentTarget.querySelectorAll("button")];
    const at = names.findIndex((name) => name === document.activeElement);
    names[(at + step + names.length) % names.length]?.focus();
  };
  return (
    <div className="st-chips pl-names" role="toolbar" aria-label="Usual names" onKeyDown={go}>
      {USUAL_NAMES.map((name, i) => (
        <button key={name} type="button" tabIndex={i === first ? 0 : -1} className={value === name ? "is-active" : ""} onClick={() => onPick(name)}>
          {name}
        </button>
      ))}
    </div>
  );
}

export function RoomPart({ draft, rooms, units, onChange, onPick, placed, ceiling }: PartProps & { placed: PlacedRoom; ceiling: number }) {
  const { room } = placed;
  const id = useId();
  const size = roomSize(placed, units);
  const others = draft.plan.rooms.filter((item) => item.id !== room.id).map(({ name }) => name);
  return (
    <>
      <Head title={room.name} detail={[size.sides, size.area].filter(Boolean).join(", ")} onClose={() => onPick(null)} />
      <div className="pl-panel-body">
        <Field label="Name">
          <CommitInput key={room.id} value={room.name} label="Name" onCommit={(name) => (name.trim() ? onChange((now) => setRoom(now, room.id, { name })) : false)} />
        </Field>
        <UsualNames value={room.name} onPick={(name) => onChange((now) => setRoom(now, room.id, { name: freeName(name, others) }))} />
        <Field label="Ceiling height" hint={room.height === undefined ? "Same as the whole floor" : undefined}>
          <LengthInput value={room.height ?? ceiling} units={units} min={LIMITS[units].ceiling[0]} max={LIMITS[units].ceiling[1]} label="Ceiling height" onCommit={(height) => onChange((now) => setRoom(now, room.id, { height: Math.abs(height - ceiling) < 0.0005 ? null : height }))} />
        </Field>
        {room.height !== undefined ? (
          <button type="button" className="st-link" onClick={() => onChange((now) => setRoom(now, room.id, { height: null }))}>
            Use the height of the floor, {formatLength(ceiling, units)}
          </button>
        ) : null}
        <div className="st-field">
          <Toggle label="Shaft or closed space" checked={room.shaft === true} onChange={(shaft) => onChange((now) => setRoom(now, room.id, { shaft }))} />
          <small id={id}>Nobody goes in there, so it isn't built or lit.</small>
        </div>
        <Section title="Walls, doors and windows">
          <ul className="pl-rooms">
            {aroundRoom(draft, rooms, placed).map(({ picked, text, length }) => (
              <li key={picked.id}>
                <button type="button" className={picked.kind === "opening" ? "is-in-wall" : ""} onClick={() => onPick(picked)}>
                  <span>{text}</span>
                  <small>{formatAbout(length, units)}</small>
                </button>
              </li>
            ))}
          </ul>
        </Section>
      </div>
    </>
  );
}

export function CornerPart({ draft, onChange, onPick, id }: PartProps & { id: string }) {
  const count = draft.plan.walls.filter(({ from, to }) => from === id || to === id).length;
  const removable = canRemoveCorner(draft.plan, id);
  return (
    <>
      <Head title="Corner" detail={count === 1 ? "End of one wall" : `${count} walls meet here`} onClose={() => onPick(null)} />
      <div className="pl-panel-body">
        <p className="st-note">Drag it to another place. The walls follow.</p>
        {removable ? (
          <div className="pl-buttons">
            <Button
              icon="trash"
              onClick={() => {
                onChange((now) => removeCorner(now, id));
                onPick(null);
              }}
            >
              Make one straight wall
            </Button>
          </div>
        ) : null}
      </div>
    </>
  );
}

export type FloorPartProps = {
  rooms: readonly PlacedRoom[];
  units: UnitSystem;
  onUnits(units: UnitSystem): void;
  ceiling: number;
  onCeiling(height: number): void;
  checks: readonly Check[];
  onCheck(check: Check): void;
  notes: readonly string[];
  onNote(note: string): void;
  onDismiss(note: string): void;
  onPick(picked: Picked): void;
  strength: number;
  onStrength: ((strength: number) => void) | null;
  onTurn(): void;
  onMeasure(): void;
};

export function FloorPart({ rooms, units, onUnits, ceiling, onCeiling, checks, onCheck, notes, onNote, onDismiss, onPick, strength, onStrength, onTurn, onMeasure }: FloorPartProps) {
  const total = rooms.filter(({ room }) => !room.shaft).reduce((sum, { area }) => sum + area.size, 0);
  const floor = formatArea(total, units);
  return (
    <>
      <Head title="The floor" detail={rooms.length === 0 ? "No rooms yet" : `${rooms.length === 1 ? "1 room" : `${rooms.length} rooms`}, ${floor}`} />
      <div className="pl-panel-body">
        <Field label="Ceiling height">
          <LengthInput value={ceiling} units={units} min={LIMITS[units].ceiling[0]} max={LIMITS[units].ceiling[1]} label="Ceiling height of the floor" onCommit={onCeiling} />
        </Field>
        {onStrength ? (
          <div className="st-field">
            <span>
              Drawing<b>{Math.round(strength * 100)}%</b>
            </span>
            <Slider label="How strong the drawing shows" value={strength} min={0} max={1} step={0.05} valueText={`${Math.round(strength * 100)}%`} onChange={onStrength} />
          </div>
        ) : null}
        {checks.length + notes.length > 0 ? (
          <Section title={`To check (${checks.length + notes.length})`}>
            <ul className="pl-checks">
              {checks.map((check) => (
                <li key={check.text}>
                  <button type="button" onClick={() => onCheck(check)}>
                    {check.text}
                  </button>
                  <IconButton icon="check" label="Checked" onClick={() => onDismiss(check.text)} />
                </li>
              ))}
              {notes.map((note) => (
                <li key={note}>
                  <button type="button" onClick={() => onNote(note)}>
                    {note}
                  </button>
                  <IconButton icon="check" label="Checked" onClick={() => onDismiss(note)} />
                </li>
              ))}
            </ul>
          </Section>
        ) : null}
        {rooms.length > 0 ? (
          <Section title="Rooms">
            <ul className="pl-rooms">
              {rooms.map((placed) => {
                const size = roomSize(placed, units);
                return (
                  <li key={placed.room.id}>
                    <button type="button" onClick={() => onPick({ kind: "room", id: placed.room.id })}>
                      <span>{placed.room.name}</span>
                      <small>{placed.room.shaft ? "Closed" : (size.sides ?? size.area)}</small>
                    </button>
                  </li>
                );
              })}
            </ul>
          </Section>
        ) : null}
        <Section title="Whole plan">
          <div className="pl-buttons">
            <Tool icon="turn" label="Turn" onClick={onTurn} />
            <Tool icon="measure" label="Fix the size" onClick={onMeasure} />
          </div>
          <Units units={units} onUnits={onUnits} />
        </Section>
      </div>
    </>
  );
}

/** Shows a measured distance, and lets the plan be made larger or smaller with it. */
export function MeasurePart({ measured, units, onSize, onClose }: { measured: number | null; units: UnitSystem; onSize(meters: number): void; onClose(): void }) {
  return (
    <>
      <Head title="Measure" detail={measured === null ? `${click()} two places` : formatAbout(measured, units)} onClose={onClose} />
      <div className="pl-panel-body">
        {measured === null ? (
          <p className="st-note">{click()} both ends of what you want to measure.</p>
        ) : (
          <>
            <Field label="Real distance" hint="Type another distance here only if the whole plan has the wrong size. Everything becomes larger or smaller with it.">
              <LengthInput key={measured} value={measured} units={units} min={0.05} max={300} label="Real distance" onCommit={onSize} />
            </Field>
          </>
        )}
      </div>
    </>
  );
}

export const Units = ({ units, onUnits }: { units: UnitSystem; onUnits(units: UnitSystem): void }) => (
  <Segmented wide label="Units" value={units} options={[{ value: "imperial", label: "Feet and inches" }, { value: "metric", label: "Meters" }]} onChange={onUnits} />
);

type WallToolPartProps = { units: UnitSystem; onUnits(units: UnitSystem): void; thickness: number; onThickness(thickness: number): void; divider: boolean; onClose(): void };

/** Settings of the tool that is in use. */
export function WallToolPart({ units, onUnits, thickness, onThickness, divider, onClose }: WallToolPartProps) {
  return (
    <>
      <Head title={divider ? "New dividing line" : "New wall"} detail={`${click()} from corner to corner`} onClose={onClose} />
      <div className="pl-panel-body">
        {divider ? (
          <p className="st-note">A line tells two rooms apart where there is no wall, as between an open kitchen and the living room.</p>
        ) : (
          <>
            <Field label="Thickness">
              <LengthInput value={thickness} units={units} min={LIMITS[units].thick[0]} max={LIMITS[units].thick[1]} label="Thickness" onCommit={onThickness} />
            </Field>
            <Thicknesses units={units} value={thickness} onChange={onThickness} />
          </>
        )}
        <Units units={units} onUnits={onUnits} />
        {onTouch() ? (
          <p className="st-note">{divider ? "Tap the last corner twice to end." : "To make a wall exact, select it afterwards and type its length."}</p>
        ) : (
          <>
            {divider ? null : <p className="st-note">Type a length while you draw to make a wall exact. It goes from the middle of one wall to the middle of the next.</p>}
            <p className="st-note">Hold Alt to place a corner anywhere. Esc or a double click ends.</p>
            <p className="st-note">With the keyboard: go to the start with the arrow keys and press Enter. Then press an arrow key, type the length and press Enter.</p>
          </>
        )}
      </div>
    </>
  );
}
