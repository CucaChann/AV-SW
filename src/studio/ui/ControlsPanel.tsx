/** Zones and scenes: what dims together, and how bright each group is in each scene. */
import { useState } from "react";
import type { ColorMode, LightFamily } from "../catalog/types";
import { resolveProduct } from "../catalog/resolve";
import { warmDimCct } from "../light/assemble";
import { outdoorsOf } from "../daylight/daylight";
import { momentText } from "../daylight/moments";
import { activeScene, addScene, addZone, removeScene, removeZone, setSceneOutdoors, setZoneInScene, updateZone } from "../model/operations";
import type { ControlType, LightingScene, StudioDocument, Zone, ZoneSetting } from "../model/types";
import { capitalize, controlText } from "../report/format";
import { useStudio, useStudioState } from "./context";
import { Button, CommitInput, Field, IconButton, Select, Slider, Toggle } from "./controls";
import { Icon } from "./icons";
import { cctRamp } from "./marks";

const CONTROLS: ControlType[] = ["phase", "0-10v", "dali", "lutron-ecosystem", "lutron-ketra", "dmx", "switched"];

/** Dimmers move by how bright light looks; the eye sees roughly the square root of the output. */
const asSeen = (level: number) => Math.sqrt(level);
const asOutput = (seen: number) => Math.round(seen * seen * 1e4) / 1e4;

type ZoneFacts = { lights: number; families: LightFamily[]; watts: number; first: { kind: "fixture" | "run"; id: string } | null };

function useZoneFacts(document: StudioDocument): Map<string, ZoneFacts> {
  const { catalog } = useStudio();
  const facts = new Map<string, ZoneFacts>(document.zones.map((zone) => [zone.id, { lights: 0, families: [], watts: 0, first: null }]));
  const add = (item: StudioDocument["fixtures"][number] | StudioDocument["runs"][number], kind: "fixture" | "run") => {
    const zone = facts.get(item.zoneId);
    if (!zone) return;
    const product = resolveProduct(catalog, item.product, document.ies);
    zone.lights += 1;
    zone.first ??= { kind, id: item.id };
    if (!zone.families.includes(product.family)) zone.families.push(product.family);
    if ("start" in item) {
      const length = item.ledLength ?? Math.hypot(item.end[0] - item.start[0], item.end[1] - item.start[1], item.end[2] - item.start[2]);
      zone.watts += product.wattsPerMeter * length;
    } else zone.watts += product.watts;
  };
  for (const fixture of document.fixtures) add(fixture, "fixture");
  for (const run of document.runs) add(run, "run");
  return facts;
}

export function ControlsPanel() {
  const { store } = useStudio();
  const { document } = useStudioState();
  const facts = useZoneFacts(document);
  const scene = activeScene(document);
  const setAll = (level: number) =>
    store.change((doc) => doc.zones.reduce((next, zone) => setZoneInScene(next, scene.id, zone.id, { level }), doc));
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
      <ul className="st-zones">
        {document.zones.map((zone) => (
          <ZoneRow key={zone.id} zone={zone} scene={scene} facts={facts.get(zone.id)!} only={document.zones.length === 1} />
        ))}
      </ul>
      <Button wide icon="plus" onClick={() => store.change((doc) => addZone(doc, `Zone ${doc.zones.length + 1}`).document)}>
        Add a zone
      </Button>
      <p className="st-note">A zone is everything on one dimmer. To move a light to another zone, select it and pick the zone in its settings.</p>
    </div>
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
  const unlisted = facts.families.filter((item) => item.controls.length > 0 && !item.controls.includes(zone.control));

  return (
    <li className={`st-zone${open ? " is-open" : ""}`}>
      <div className="st-zone-head">
        <button type="button" className="st-zone-open" aria-expanded={open} onClick={() => setOpen(!open)} title={open ? "Hide settings" : "Show settings"}>
          <Icon name="chevron" size={14} />
          <b>{zone.name}</b>
          <small>
            {facts.lights === 0 ? "empty" : `${facts.lights} ${facts.lights === 1 ? "light" : "lights"}`}
            {facts.watts > 0 ? `, ${Math.round(facts.watts)} W` : ""}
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
              {unlisted.map((item) => `${item.brand} ${item.name}`).join(" and ")} {unlisted.length === 1 ? "isn't" : "aren't"} listed for {controlText(zone.control)}.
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
                const fallback = store.document.zones.find((item) => item.id !== zone.id);
                store.change((doc) => removeZone(doc, zone.id));
                if (facts.lights > 0 && fallback) notify(`Its lights moved to ${fallback.name}`);
              }}
            />
          </div>
        </div>
      ) : null}
    </li>
  );
}
