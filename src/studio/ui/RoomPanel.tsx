/** Size, ceiling and finishes of the room itself. */
import { WALL_LABELS } from "../model/operations";
import { updateRoom } from "../model/roomChange";
import { WALLS, type CeilingSpec, type Room, type SurfaceId } from "../model/types";
import { inches } from "../model/units";
import { useStudio, useStudioState } from "./context";
import { Field, LengthInput, Section, Segmented, Toggle } from "./controls";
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

export function RoomPanel() {
  const { store } = useStudio();
  const { document } = useStudioState();
  const { room, view } = document;
  const { units } = view;
  const change = (patch: Partial<Room>) => store.change((doc) => updateRoom(doc, patch));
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
        <Segmented
          wide
          label="Ceiling type"
          value={ceiling.type}
          options={[
            { value: "flat", label: "Flat" },
            { value: "tray", label: "Cove" },
            { value: "floating", label: "Floating" },
          ]}
          onChange={(type) => type !== ceiling.type && change({ ceiling: CEILINGS[type] })}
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
                  max={key === "border" ? Math.min(max, Math.min(room.width, room.depth) / 2 - 0.4) : max}
                  onCommit={(value) => change({ ceiling: { ...ceiling, [key]: value } as CeilingSpec })}
                />
              </Field>
            ))}
          </div>
        ) : null}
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
