/** Size, ceiling and finishes of the room itself, or of each room of a home. */
import { WALL_LABELS } from "../model/operations";
import { updateEveryRoom, updatePlanRoom, updateRoom } from "../model/roomChange";
import { WALLS, type CeilingSpec, type Room, type SurfaceId } from "../model/types";
import { formatArea, inches, type UnitSystem } from "../model/units";
import { boundsOf } from "../plan/geometry";
import { finishOf, hasPlan, painted, shellOf, surfacesOf } from "../scene/shell";
import { surfacePart } from "../scene/surfaceNames";
import { useRoom, useStudio, useStudioState } from "./context";
import { Button, CommitInput, Field, LengthInput, Section, Segmented, Select, Toggle } from "./controls";
import { FinishPicker } from "./FinishPicker";

const CEILINGS: Record<CeilingSpec["type"], CeilingSpec> = {
  flat: { type: "flat" },
  tray: { type: "tray", border: inches(36), rise: inches(11), trough: inches(6), lip: inches(3) },
  floating: { type: "floating", gap: inches(6), drop: inches(6) },
};

type CeilingField = { key: string; label: string; min: number; max: number };
const CEILING_FIELDS: Record<CeilingSpec["type"], CeilingField[]> = {
  flat: [],
  tray: [
    { key: "border", label: "Border width", min: 0.3, max: 2.5 },
    { key: "rise", label: "Raised by", min: 0.12, max: 0.8 },
    { key: "trough", label: "Light trough", min: 0.08, max: 0.4 },
    { key: "lip", label: "Lip height", min: 0.03, max: 0.2 },
  ],
  floating: [
    { key: "gap", label: "Gap to walls", min: 0.08, max: 0.6 },
    { key: "drop", label: "Hangs down by", min: 0.08, max: 0.5 },
  ],
};

/** Which ceiling, and its measures. `narrow` is the shorter side of the room. */
function CeilingFields({ ceiling, narrow, units, onChange }: { ceiling: CeilingSpec; narrow: number; units: UnitSystem; onChange(ceiling: CeilingSpec): void }) {
  return (
    <>
      <Segmented
        wide
        label="Ceiling type"
        value={ceiling.type}
        options={[
          { value: "flat", label: "Flat" },
          { value: "tray", label: "Cove" },
          { value: "floating", label: "Floating" },
        ]}
        onChange={(type) => type !== ceiling.type && onChange(CEILINGS[type])}
      />
      {CEILING_FIELDS[ceiling.type].length > 0 ? (
        <div className="st-row">
          {CEILING_FIELDS[ceiling.type].map(({ key, label, min, max }) => (
            <Field key={key} label={label}>
              <LengthInput
                value={(ceiling as unknown as Record<string, number>)[key]}
                units={units}
                min={min}
                // The two borders can't meet in the middle.
                max={key === "border" ? Math.max(min, Math.min(max, narrow / 2 - 0.4)) : max}
                onCommit={(value) => onChange({ ...ceiling, [key]: value } as CeilingSpec)}
              />
            </Field>
          ))}
        </div>
      ) : null}
    </>
  );
}

export function RoomPanel() {
  const { room } = useStudioState().document;
  return hasPlan(room) ? <HomePanel /> : <OneRoomPanel />;
}

/** The room of a home the camera is in or that was picked, then what all rooms share. */
function HomePanel() {
  const { store, catalog, openDialog, workOn } = useStudio();
  const { document } = useStudioState();
  const here = useRoom();
  const { room, view } = document;
  const { units } = view;
  const { spaces } = shellOf(room);
  const own = room.plan?.rooms.find(({ id }) => id === here.id);
  const paint = (surfaces: SurfaceId[], finish: string) => store.change((doc) => updateRoom(doc, { finishes: painted(doc.room, surfaces, finish) }));
  const change = (patch: Parameters<typeof updatePlanRoom>[2]) => store.change((doc) => updatePlanRoom(doc, here.id, patch, catalog));
  const all = (patch: Parameters<typeof updateEveryRoom>[1]) => store.change((doc) => updateEveryRoom(doc, patch, catalog));
  const walls = here.faces.map(({ id }) => id);
  const mixed = (surfaces: SurfaceId[]) => new Set(surfaces.map((id) => finishOf(room, id))).size > 1;
  const { left, right, top, bottom } = boundsOf(here.outline);
  const wanted = own?.ceiling ?? room.ceiling;
  /** One picker for a kind of surface in all rooms. */
  const everywhere = (kind: "floor" | "wall" | "ceiling", label: string) => {
    const surfaces = surfacesOf(room, kind);
    return surfaces.length > 0 ? (
      <FinishPicker label={mixed(surfaces) ? `${label}, now mixed` : label} value={finishOf(room, surfaces[0])} uses={[kind]} onChange={(finish) => paint(surfaces, finish)} />
    ) : null;
  };
  return (
    <div className="st-panel-body">
      <Button wide icon="plan" onClick={() => openDialog("plan")}>
        Change walls, doors and windows
      </Button>
      <Field label="Room" hint={`${formatArea(here.size, units)} of floor`}>
        <Select value={here.id} onChange={workOn}>
          {spaces.map(({ id, name }) => (
            <option key={id} value={id}>
              {name}
            </option>
          ))}
        </Select>
      </Field>
      <Section key={here.id} title={here.name}>
        <div className="st-row">
          <Field label="Name">
            <CommitInput value={own?.name ?? here.name} onCommit={(name) => (name.trim() ? change({ name: name.trim() }) : false)} />
          </Field>
          <Field label="Height">
            <LengthInput value={here.height} units={units} min={2} max={7} onCommit={(height) => change({ height })} />
          </Field>
        </div>
        <CeilingFields ceiling={wanted} narrow={Math.min(right - left, bottom - top)} units={units} onChange={(ceiling) => change({ ceiling })} />
        {wanted.type !== here.ceiling.type ? <p className="st-note">This room is too narrow or has too many corners for that ceiling, so it stays flat.</p> : null}
        <FinishPicker label="Ceiling" value={finishOf(room, `ceiling/${here.id}`)} uses={["ceiling"]} onChange={(finish) => paint([`ceiling/${here.id}`], finish)} />
        <FinishPicker label="Floor" value={finishOf(room, `floor/${here.id}`)} uses={["floor"]} onChange={(finish) => paint([`floor/${here.id}`], finish)} />
        {walls.length > 0 ? (
          <FinishPicker label={mixed(walls) ? "All walls, now mixed" : "All walls"} value={finishOf(room, walls[0])} uses={["wall"]} onChange={(finish) => paint(walls, finish)} />
        ) : null}
        <Section title="One wall at a time" open={false}>
          {walls.map((id) => (
            <FinishPicker key={id} label={surfacePart(room, id)} value={finishOf(room, id)} uses={["wall"]} onChange={(finish) => paint([id], finish)} />
          ))}
        </Section>
      </Section>
      <Section title="Every room" open={false}>
        <Field label="Height">
          <LengthInput value={room.height} units={units} min={2} max={7} onCommit={(height) => all({ height })} />
        </Field>
        <CeilingFields ceiling={room.ceiling} narrow={Infinity} units={units} onChange={(ceiling) => all({ ceiling })} />
        {everywhere("ceiling", "All ceilings")}
        {everywhere("floor", "All floors")}
        {everywhere("wall", "All walls")}
        <Toggle checked={room.baseboard} onChange={(baseboard) => store.change((doc) => updateRoom(doc, { baseboard }))} label="Baseboards" />
      </Section>
    </div>
  );
}

function OneRoomPanel() {
  const { store, catalog } = useStudio();
  const { document } = useStudioState();
  const { room, view } = document;
  const { units } = view;
  const change = (patch: Partial<Room>) => store.change((doc) => updateRoom(doc, patch, catalog));
  const paint = (surfaces: SurfaceId[], finish: string) => change({ finishes: { ...room.finishes, ...Object.fromEntries(surfaces.map((id) => [id, finish])) } });
  const { ceiling } = room;
  const oneWallFinish = WALLS.every((wall) => room.finishes[wall] === room.finishes.north);
  return (
    <div className="st-panel-body">
      <Section title="Size">
        <div className="st-row">
          <Field label="Width">
            <LengthInput value={room.width} units={units} min={1.2} max={20} onCommit={(width) => change({ width })} />
          </Field>
          <Field label="Depth">
            <LengthInput value={room.depth} units={units} min={1.2} max={20} onCommit={(depth) => change({ depth })} />
          </Field>
          <Field label="Height">
            <LengthInput value={room.height} units={units} min={2} max={7} onCommit={(height) => change({ height })} />
          </Field>
        </div>
      </Section>
      <Section title="Ceiling">
        <CeilingFields ceiling={ceiling} narrow={Math.min(room.width, room.depth)} units={units} onChange={(next) => change({ ceiling: next })} />
        <FinishPicker label="Ceiling" value={room.finishes.ceiling} uses={["ceiling"]} onChange={(finish) => paint(["ceiling"], finish)} />
      </Section>
      <Section title="Walls and floor">
        <FinishPicker label="Floor" value={room.finishes.floor} uses={["floor"]} onChange={(finish) => paint(["floor"], finish)} />
        <FinishPicker label={oneWallFinish ? "All walls" : "All walls, now mixed"} value={room.finishes.north} uses={["wall"]} onChange={(finish) => paint([...WALLS], finish)} />
        <Section title="One wall at a time" open={!oneWallFinish}>
          {WALLS.map((wall) => (
            <FinishPicker key={wall} label={WALL_LABELS[wall]} value={room.finishes[wall]} uses={["wall"]} onChange={(finish) => paint([wall], finish)} />
          ))}
        </Section>
        <Toggle checked={room.baseboard} onChange={(baseboard) => change({ baseboard })} label="Baseboard" />
      </Section>
    </div>
  );
}
