/** "Furnish the rooms": what each room is for, then furniture that suits it, with ways and doors kept clear. */
import { useMemo, useState } from "react";
import { furnish } from "../../layout/furnish";
import { emptyRooms, isFurniture } from "../../model/emptyRooms";
import { assignRooms } from "../../model/roomChange";
import type { StudioDocument } from "../../model/types";
import { roomOf } from "../../scene/roomOf";
import { hasPlan, shellOf } from "../../scene/shell";
import { useStudio, useStudioState } from "../context";
import { Button, Dialog, Select, Toggle } from "../controls";
import { chosenRooms, KEEP, saysItself, USES, type Choice } from "./roomUses";

/** Rooms and how many pieces of furniture each has. */
function furnitureIn({ room, elements }: StudioDocument) {
  const count = new Map(shellOf(room).spaces.map(({ id }) => [id, 0]));
  for (const element of elements.filter(isFurniture)) {
    const { id } = roomOf(room, element);
    count.set(id, (count.get(id) ?? 0) + 1);
  }
  return count;
}

export function FurnishDialog({ onClose }: { onClose(): void }) {
  const { store, setTool, openDialog } = useStudio();
  const { document } = useStudioState();
  const { room } = document;
  const home = hasPlan(room);
  const { spaces } = shellOf(room);
  const pieces = useMemo(() => furnitureIn(document), [document]);
  const [choices, setChoices] = useState<Record<string, Choice>>({});
  const [coves, setCoves] = useState(true);
  const [done, setDone] = useState<{ pieces: number; rooms: number; notes: string[] } | null>(null);

  const rooms = spaces.map(({ id, name, use }) => ({ id, name: id ? name : document.name, use, pieces: pieces.get(id) ?? 0 }));
  const chosen = chosenRooms(rooms, choices);
  const replaced = chosen.reduce((sum, { pieces: count }) => sum + count, 0);
  const lit = document.fixtures.length + document.runs.length > 0;

  const run = () => {
    const ids = chosen.map(({ id }) => id);
    const uses = Object.fromEntries(chosen.flatMap(({ id, use }) => (use ? [[id, use]] : [])));
    const before = emptyRooms(assignRooms(store.document, uses), new Set(ids));
    const result = furnish(before, { rooms: ids, kinds: uses, coves });
    const added = result.document.elements.slice(before.elements.length);
    setTool({ kind: "select" });
    store.change(() => result.document, { selection: null });
    setDone({ pieces: added.length, rooms: new Set(added.map((element) => roomOf(result.document.room, element).id)).size, notes: result.notes });
  };

  if (done) {
    return (
      <Dialog
        title={home ? "Furnished" : "The room is furnished"}
        onClose={onClose}
        footer={
          <>
            <Button
              key="undo"
              icon="undo"
              onClick={() => {
                store.undo();
                onClose();
              }}
            >
              Undo it
            </Button>
            <Button key="done" primary={lit} autoFocus={lit} onClick={onClose}>
              {home ? "See the home" : "See the room"}
            </Button>
            {lit ? null : (
              <Button key="light" primary autoFocus icon="wand" onClick={() => openDialog("auto")}>
                {home ? "Light every room" : "Light this room"}
              </Button>
            )}
          </>
        }
      >
        <p>
          {home
            ? `${done.pieces} pieces in ${done.rooms} ${done.rooms === 1 ? "room" : "rooms"}, with doors, windows and ways through kept clear.`
            : `${done.pieces} pieces, with doors, windows and ways through kept clear.`}
        </p>
        {done.notes.length > 0 ? (
          <ul className="st-notes">
            {done.notes.map((note) => (
              <li key={note}>{note}</li>
            ))}
          </ul>
        ) : null}
        <p className="st-note">This is a starting point. Click any piece to move, change or delete it.</p>
      </Dialog>
    );
  }
  return (
    <Dialog
      title={home ? "Furnish the rooms" : "Furnish this room"}
      onClose={onClose}
      footer={
        <Button key="place" primary icon="sofa" disabled={chosen.length === 0} onClick={run}>
          {replaced > 0 ? "Replace the furniture" : home ? "Furnish the rooms" : "Furnish the room"}
        </Button>
      }
    >
      <p>
        {home
          ? "Fills each room with what it is for: furniture, cabinets, baths, art and curtains. Say what a room is for where its name doesn't."
          : "Fills the room with what it is for: furniture, cabinets, art and curtains."}
      </p>
      <ul className="st-uses">
        {rooms.map((one) => {
          const own = saysItself(one);
          return (
            <li key={one.id}>
              <span>{home ? one.name : "What is it for?"}</span>
              <Select label={home ? `What ${one.name} is for` : "What the room is for"} value={choices[one.id] ?? (one.pieces > 0 ? KEEP : "")} onChange={(choice) => setChoices({ ...choices, [one.id]: choice as Choice })}>
                {one.pieces > 0 ? <option value={KEEP}>Stays as it is</option> : null}
                <option value="">{own ?? "Choose"}</option>
                {USES.filter(({ label }) => label !== own).map(({ use, label }) => (
                  <option key={use} value={use}>
                    {label}
                  </option>
                ))}
                {one.pieces > 0 ? null : <option value={KEEP}>Leave empty</option>}
              </Select>
            </li>
          );
        })}
      </ul>
      <Toggle checked={coves} onChange={setCoves} label={home ? "Raise the ceilings of living rooms and the main bedroom, with a cove for light" : "Raise the ceiling of a living room or bedroom, with a cove for light"} />
      {replaced > 0 ? (
        <p className="st-note is-warning">
          {`The ${replaced === 1 ? "piece" : `${replaced} pieces`} of furniture there now will be replaced, with the lights in and on ${replaced === 1 ? "it" : "them"}. You can undo it.`}
        </p>
      ) : null}
    </Dialog>
  );
}
