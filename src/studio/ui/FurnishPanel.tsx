/** Windows, millwork, furniture, art and devices to put in the room. */
import { useMemo, useState } from "react";
import type { NewElement, Tool } from "../engine/tools";
import { ELEMENTS, getElementDefinition } from "../scene/elements";
import { FURNITURE } from "../scene/furniture";
import { roomOf } from "../scene/roomOf";
import { hasPlan } from "../scene/shell";
import { useRoom, useStudio, useStudioState } from "./context";
import { Button, Section, Select } from "./controls";
import { Icon } from "./icons";

type Offer = { id: string; name: string; group: string; alsoCalled?: string; tool: Extract<Tool, { kind: "element" }> };

const blank = { along: 0, x: 0, z: 0, rotation: 0, elevation: 0, params: {}, finishes: {}, wall: null } satisfies Partial<NewElement>;

const OFFERS: Offer[] = [
  ...ELEMENTS.map((definition): Offer => ({
    id: definition.kind,
    name: definition.label,
    group: definition.group,
    alsoCalled: definition.alsoCalled,
    tool: {
      kind: "element",
      mount: definition.mount,
      element: {
        ...blank,
        kind: definition.kind,
        name: definition.label,
        elevation: definition.defaultElevation ?? 0,
        ...(definition.mount === "ceiling" ? { ceiling: true } : {}),
      },
    },
  })),
  ...FURNITURE.map((model): Offer => ({
    id: model.id,
    name: model.name,
    group: model.group,
    tool: {
      kind: "element",
      mount: model.mount,
      element: {
        ...blank,
        kind: "model",
        modelId: model.id,
        name: model.name,
        ...(model.mount === "wall" ? { elevation: 1.2, params: { offset: model.size[2] / 2 + 0.005 } } : {}),
      },
    },
  })),
];

const GROUPS = [...new Set(OFFERS.map((offer) => offer.group))];

export function FurnishPanel() {
  const { base, tool, setTool, openDialog } = useStudio();
  const home = hasPlan(useStudioState().document.room);
  const [text, setText] = useState("");
  const [group, setGroup] = useState("");
  const words = text.toLowerCase().split(/\s+/).filter(Boolean);
  const offers = OFFERS.filter(({ id }) => home || !getElementDefinition(id)?.betweenRooms);
  const found = offers.filter((offer) => (!group || offer.group === group) && words.every((word) => `${offer.name} ${offer.group} ${offer.alsoCalled ?? ""}`.toLowerCase().includes(word)));
  const placing = tool.kind === "element" ? (tool.element.modelId ?? tool.element.kind) : null;
  return (
    <div className="st-panel-body">
      <Button wide icon="wand" onClick={() => openDialog("furnish")}>
        {home ? "Furnish the rooms" : "Furnish this room"}
      </Button>
      <div className="st-search">
        <Icon name="search" size={16} />
        <input type="search" value={text} placeholder="Search furniture, millwork, devices" aria-label="Search furniture, millwork and devices" onChange={(event) => setText(event.target.value)} />
      </div>
      <div className="st-filters">
        <Select value={group} onChange={setGroup} label="Type">
          <option value="">Everything</option>
          {GROUPS.map((item) => (
            <option key={item}>{item}</option>
          ))}
        </Select>
      </div>
      <PiecesInRoom />
      {GROUPS.filter((name) => found.some((offer) => offer.group === name)).map((name) => (
        <section key={name} className="st-shelf">
          <h3>{name}</h3>
          <ul>
            {found
              .filter((offer) => offer.group === name)
              .map((offer) => (
                <li key={offer.id}>
                  <button type="button" className={placing === offer.id ? "is-active" : ""} aria-pressed={placing === offer.id} onClick={() => setTool(placing === offer.id ? { kind: "select" } : offer.tool)}>
                    <img src={`${base}thumbs/${offer.id}.webp`} alt="" loading="lazy" width={120} height={90} onError={(event) => (event.currentTarget.style.visibility = "hidden")} />
                    {offer.name}
                  </button>
                </li>
              ))}
          </ul>
        </section>
      ))}
      {found.length === 0 ? <p className="st-empty">Nothing matches. Try fewer words.</p> : null}
    </div>
  );
}

function PiecesInRoom() {
  const { store } = useStudio();
  const { document, selection } = useStudioState();
  const { elements, room } = document;
  const here = useRoom();
  const sorted = useMemo(
    () => elements.filter((element) => roomOf(room, element).id === here.id).sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true })),
    [elements, room, here],
  );
  if (sorted.length === 0) return null;
  return (
    <Section title={`In ${here.name || "this room"} (${sorted.length})`} open={false}>
      <ul className="st-inroom">
        {sorted.map((element) => (
          <li key={element.id}>
            <button type="button" className={selection?.kind === "element" && selection.id === element.id ? "is-active" : ""} onClick={() => store.select({ kind: "element", id: element.id })}>
              <span>{element.name}</span>
            </button>
          </li>
        ))}
      </ul>
    </Section>
  );
}
