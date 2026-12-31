/** Zones and scenes: what dims together, and how bright each group is in each scene. */
import { useMemo, useState } from "react";
import type { ColorMode } from "../catalog/types";
import { outdoorsOf } from "../daylight/daylight";
import { momentText } from "../daylight/moments";
import { warmDimCct } from "../light/assemble";
import { activeScene, addScene, addZone, removeScene, removeZone, setSceneOutdoors, setZoneInScene, updateZone, zoneInstead } from "../model/operations";
import type { ControlType, LightingScene, StudioDocument, Zone, ZoneSetting } from "../model/types";
import { zonesByRoom, zoneTitle } from "../model/zones";
import { capitalize, controlText, decimal } from "../report/format";
import { hasPlan } from "../scene/shell";
import { useGeometry, useRoom, useStudio, useStudioState } from "./context";
import { Button, CommitInput, Field, IconButton, Section, Select, Slider, Toggle } from "./controls";
import { Icon } from "./icons";
import { cctRamp } from "./marks";
import { zoneFacts, type ZoneFacts } from "./zoneFacts";

const CONTROLS: ControlType[] = ["phase", "0-10v", "dali", "lutron-ecosystem", "lutron-ketra", "dmx", "switched"];

/** Dimmers move by how bright light looks; the eye sees roughly the square root of the output. */
const asSeen = (level: number) => Math.sqrt(level);
const asOutput = (seen: number) => Math.round(seen * seen * 1e4) / 1e4;

function useZoneFacts(document: StudioDocument) {
  const { catalog } = useStudio();
  const geometry = useGeometry();
  const { fixtures, runs, zones, ies } = document;
  // Levels and colors change nothing here, so a slider that moves doesn't add everything up again.
  return useMemo(() => zoneFacts(document, geometry, catalog), [fixtures, runs, zones, ies, geometry, catalog]);
}

export function ControlsPanel() {
  const { store } = useStudio();
  const { document } = useStudioState();
  const facts = useZoneFacts(document);
  const scene = activeScene(document);
  const here = useRoom();
  const home = hasPlan(document.room);
  const setAll = (level: number, zones: readonly Zone[] = document.zones) =>
    store.change((doc) => zones.reduce((next, zone) => setZoneInScene(next, scene.id, zone.id, { level }), doc));
  const list = (zones: readonly Zone[]) => (
    <ul className="st-zones">
      {zones.map((zone) => (
        <ZoneRow key={zone.id} zone={zone} scene={scene} facts={facts.get(zone.id)!} only={document.zones.length === 1} />
      ))}
    </ul>
  );
  return (
    <div className="st-panel-body">
      <SceneList document={document} scene={scene} />
      <div className="st-levels-head">
        <h3>Levels in {scene.name}</h3>
        <span>
          <button type="button" className="st-link" onClick={() => setAll(1)}>
            All on
          </button>
          <button type="button" className="st-link" onClick={() => setAll(0)}>
            All off
          </button>
        </span>
      </div>
      {home
        ? zonesByRoom(document).map(({ id, name, zones }) => (
            // The room the camera goes into opens by itself.
            <Section key={`${id}/${id === here.id}`} title={name || "Whole home"} open={id === here.id || !id} actions={<RoomLevel zones={zones} scene={scene} onSet={(level) => setAll(level, zones)} />}>
              {list(zones)}
            </Section>
          ))
        : list(document.zones)}
      <Button wide icon="plus" onClick={() => store.change((doc) => addZone(doc, `Zone ${doc.zones.length + 1}`, "phase", here.id || undefined).document)}>
        {home ? `Add a zone in ${here.name}` : "Add a zone"}
      </Button>
      <p className="st-note">A zone is everything on one dimmer. To move a light to another zone, select it and pick the zone in its settings.</p>
    </div>
  );
}

/** One switch for a room, next to its name. */
function RoomLevel({ zones, scene, onSet }: { zones: readonly Zone[]; scene: LightingScene; onSet(level: number): void }) {
  const on = zones.some(({ id }) => (scene.zones[id]?.level ?? 0) > 0);
  return (
    <button type="button" className="st-link" onClick={() => onSet(on ? 0 : 1)}>
      {on ? "Turn off" : "Turn on"}
    </button>
  );
}

function SceneList({ document, scene }: { document: StudioDocument; scene: LightingScene }) {
  const { store } = useStudio();
  const rename = (name: string) => {
    if (!name.trim()) return false;
    store.change((doc) => ({ ...doc, scenes: doc.scenes.map((item) => (item.id === scene.id ? { ...item, name: name.trim() } : item)) }));
  };
  const nextName = () => {
    const names = new Set(document.scenes.map((item) => item.name));
    for (let i = document.scenes.length + 1; ; i += 1) if (!names.has(`Scene ${i}`)) return `Scene ${i}`;
  };
  return (
    <>
      <div className="st-scenes" role="radiogroup" aria-label="Scene to edit">
        {document.scenes.map((item) => (
          <button
            key={item.id}
            type="button"
            role="radio"
            aria-checked={item.id === scene.id}
            className={item.id === scene.id ? "is-active" : ""}
            onClick={() => store.adjust((doc) => ({ ...doc, activeSceneId: item.id }))}
          >
            {item.name}
          </button>
        ))}
        <button type="button" onClick={() => store.change((doc) => addScene(doc, nextName()))} aria-label="Add a scene that starts like this one" title="Add a scene that starts like this one">
          <Icon name="plus" size={14} />
        </button>
      </div>
      <div className="st-inline">
        <CommitInput key={scene.id} value={scene.name} label="Scene name" onCommit={rename} />
        <IconButton icon="trash" label={`Delete ${scene.name}`} disabled={document.scenes.length < 2} onClick={() => store.change((doc) => removeScene(doc, scene.id))} />
      </div>
      <Toggle
        checked={scene.outdoors !== undefined}
        onChange={(own) => store.change((doc) => setSceneOutdoors(doc, scene.id, own ? outdoorsOf(doc) : null))}
        label={scene.outdoors ? `Always at ${momentText(scene.outdoors, document.view.units === "metric")}` : "Has its own time and sky"}
      />
    </>
  );
}

const colorRank: ColorMode[] = ["static", "warm-dim", "tunable", "full-color"];

function ZoneRow({ zone, scene, facts, only }: { zone: Zone; scene: LightingScene; facts: ZoneFacts; only: boolean }) {
  const { store, notify } = useStudio();
  const [open, setOpen] = useState(false);
  const setting: ZoneSetting = scene.zones[zone.id] ?? { level: 0, cctK: null, color: null };
  const set = (patch: Partial<ZoneSetting>, key?: string) => store.change((doc) => setZoneInScene(doc, scene.id, zone.id, patch), key ? { key: `${key}/${zone.id}` } : {});
  const settle = () => store.settle();
  const percent = Math.round(asSeen(setting.level) * 100);

  // The most capable product decides which controls to show; the others ignore what they can't do.
  const [family] = [...facts.families].sort((a, b) => colorRank.indexOf(b.colorMode) - colorRank.indexOf(a.colorMode));
  const mode = family?.colorMode ?? "static";
  const range = family?.cctRange ?? [1800, 6500];
  // The light sources of one product share its name.
  const unlisted = [
    ...new Set(facts.families.filter(({ controls }) => controls.length > 0 && !controls.includes(zone.control)).map((item) => `${item.brand} ${item.name}`)),
  ];

  return (
    <li className={`st-zone${open ? " is-open" : ""}`}>
      <div className="st-zone-head">
        <button type="button" className="st-zone-open" aria-expanded={open} onClick={() => setOpen(!open)} title={open ? "Hide settings" : "Show settings"}>
          <Icon name="chevron" size={14} />
          <b>{zone.name}</b>
          <small>
            {facts.lights === 0 ? "empty" : `${facts.lights} ${facts.lights === 1 ? "light" : "lights"}`}
            {facts.watts > 0 ? `, ${facts.incomplete ? "at least " : ""}${decimal(facts.watts, 1)} W` : ""}
          </small>
        </button>
        <output>{percent === 0 ? "Off" : `${percent}%`}</output>
      </div>
      {zone.control === "switched" ? (
        <label className="st-toggle">
          <input type="checkbox" role="switch" checked={setting.level > 0} onChange={(event) => set({ level: event.target.checked ? 1 : 0 })} />
          <span aria-hidden="true" />
          {setting.level > 0 ? "On" : "Off"}
        </label>
      ) : (
        <Slider
          value={asSeen(setting.level)}
          min={0}
          max={1}
          step={0.01}
          onChange={(seen) => set({ level: asOutput(seen) }, "level")}
          onSettle={settle}
          label={`${zone.name} brightness`}
          valueText={`${percent}%`}
        />
      )}
      {mode === "tunable" || mode === "full-color" ? (
        <div className="st-zone-color">
          {mode === "full-color" ? (
            <>
              <label className={`st-colorwell${setting.color ? " is-active" : ""}`} title="Pick a color">
                <input type="color" value={setting.color ?? "#ff8a3c"} aria-label={`${zone.name} color`} onChange={(event) => set({ color: event.target.value }, "color")} onBlur={settle} />
                <i style={{ background: setting.color ?? "conic-gradient(#f55, #fd5, #5f7, #5cf, #75f, #f5c, #f55)" }} />
              </label>
              {setting.color ? (
                <button type="button" className="st-link" onClick={() => set({ color: null })}>
                  Back to white
                </button>
              ) : null}
            </>
          ) : null}
          {setting.color ? null : (
            <>
              <Slider
                value={setting.cctK ?? Math.min(range[1], Math.max(range[0], 3000))}
                min={range[0]}
                max={range[1]}
                step={50}
                track={cctRamp(range[0], range[1])}
                onChange={(cctK) => set({ cctK }, "cct")}
                onSettle={settle}
                label={`${zone.name} color temperature`}
                valueText={`${setting.cctK ?? 3000} K`}
              />
              <output>{setting.cctK ?? Math.min(range[1], Math.max(range[0], 3000))} K</output>
            </>
          )}
        </div>
      ) : mode === "warm-dim" && family?.cctRange && setting.level > 0 ? (
        <small className="st-zone-warm">About {Math.round(warmDimCct(family.cctRange, setting.level) / 50) * 50} K at this level</small>
      ) : null}
      {open ? (
        <div className="st-zone-body">
          <Field label="Zone name">
            <CommitInput value={zone.name} onCommit={(name) => (name.trim() ? store.change((doc) => updateZone(doc, zone.id, { name: name.trim() })) : false)} />
          </Field>
          <Field label="Dimming">
            <Select value={zone.control} onChange={(control) => store.change((doc) => updateZone(doc, zone.id, { control: control as ControlType }))}>
              {CONTROLS.map((control) => (
                <option key={control} value={control}>
                  {capitalize(controlText(control))}
                </option>
              ))}
            </Select>
          </Field>
          {unlisted.length > 0 ? (
            <p className="st-note is-warning">
              {unlisted.join(" and ")} {unlisted.length === 1 ? "isn't" : "aren't"} listed for {controlText(zone.control)}.
            </p>
          ) : null}
          <div className="st-inline">
            <Button disabled={!facts.first} icon="search" onClick={() => store.select(facts.first)}>
              Find its lights
            </Button>
            <IconButton
              icon="trash"
              label={`Delete ${zone.name}`}
              disabled={only}
              onClick={() => {
                const instead = zoneInstead(store.document, zone.id);
                store.change((doc) => removeZone(doc, zone.id));
                if (facts.lights > 0 && instead) notify(`Its lights moved to ${zoneTitle(store.document.room, instead)}`);
              }}
            />
          </div>
        </div>
      ) : null}
    </li>
  );
}
