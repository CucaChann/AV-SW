/** Settings of whatever is selected, floating over the picture so the view doesn't move. */
import { useState, type ReactNode } from "react";
import { sameChange, sameVersion } from "../catalog/colors";
import { resolveProduct } from "../catalog/resolve";
import { tiltLimit, type Catalog } from "../catalog/types";
import { lightArt, lightEdges, productForJob, washWall } from "../layout/apply";
import { landing } from "../layout/landing";
import { ART_AIMING_DEG } from "../layout/rules";
import { placeFixture } from "../light/assemble";
import { anchorRuns, canReplace, duplicateSelection, moveElement, moveToWall, removeSelection, replaceProduct, updateElement, updateFixture, updateRoom, updateRun, WALL_LABELS } from "../model/operations";
import { elementSize, holdPiece, pieceRange, slideTo } from "../model/placement";
import type { Element, Fixture, LedPlacement, LinearRun, ProductChoice, SurfaceId, Vec3, WallId } from "../model/types";
import { WALLS } from "../model/types";
import { formatAbout, formatIlluminance, formatLength } from "../model/units";
import { getElementDefinition } from "../scene/elements";
import { paramValue, type ParamSpec } from "../scene/elements/builder";
import { getFinish } from "../scene/finishes";
import { ceilingHeightAt, roomTop, wallLength } from "../scene/frames";
import { getFurniture } from "../scene/furniture";
import { useGeometry, useStudio, useStudioState } from "./context";
import { Button, CommitInput, Field, IconButton, LengthInput, NumberInput, Section, Segmented, Select, Slider, Toggle } from "./controls";
import { FinishPicker } from "./FinishPicker";
import { ProductFields } from "./ProductFields";

export function Inspector() {
  const { document, selection } = useStudioState();
  if (!selection) return null;
  switch (selection.kind) {
    case "fixture": {
      const fixture = document.fixtures.find((item) => item.id === selection.id);
      return fixture ? <FixtureInspector key={fixture.id} fixture={fixture} /> : null;
    }
    case "run": {
      const run = document.runs.find((item) => item.id === selection.id);
      return run ? <RunInspector key={run.id} run={run} /> : null;
    }
    case "element": {
      const element = document.elements.find((item) => item.id === selection.id);
      return element ? <ElementInspector key={element.id} element={element} /> : null;
    }
    case "surface":
      return <SurfaceInspector key={selection.id} id={selection.id} />;
  }
}

function Shell({ kicker, title, copies, removable = true, children }: { kicker: string; title: ReactNode; copies?: boolean; removable?: boolean; children: ReactNode }) {
  const { store } = useStudio();
  const { selection } = useStudioState();
  return (
    <aside className="st-inspector" aria-label={`${kicker} settings`}>
      <header>
        <div>
          <small>{kicker}</small>
          <h2>{title}</h2>
        </div>
        {copies ? (
          <IconButton
            icon="copy"
            label="Duplicate (Ctrl+D)"
            onClick={() => {
              const next = duplicateSelection(store.document, selection);
              store.change(() => next.document, { selection: next.selection });
            }}
          />
        ) : null}
        {removable ? <IconButton icon="trash" label="Delete (Del)" onClick={() => store.change((doc) => removeSelection(doc, selection))} /> : null}
        <IconButton icon="close" label="Close (Esc)" onClick={() => store.select(null)} />
      </header>
      <div className="st-inspector-body">{children}</div>
    </aside>
  );
}

const productTitle = (catalog: Catalog, product: ProductChoice) => {
  const family = catalog.get(product.familyId);
  if (!family) return "Unknown product";
  return family.review === "generic" ? family.name : `${family.brand} ${family.name}`;
};

/** Product settings for one light, or for every light that is the same. */
function ProductSection({ item }: { item: Fixture | LinearRun }) {
  const { store, catalog, openPanel, setTool, notify } = useStudio();
  const { document } = useStudioState();
  const [together, setTogether] = useState(false);
  const linear = "slotId" in item;
  const alike = [...document.fixtures, ...document.runs].filter(({ product }) => sameVersion(product, item.product));
  const change = (after: ProductChoice) => {
    const before = item.product;
    if (!canReplace(item, after, catalog)) return notify(`That can't be mounted where ${item.tag} is`);
    const lights = together ? alike : [item];
    store.change((doc) => replaceProduct(doc, lights.map(({ id }) => id), (own) => sameChange(catalog, own, before, after), catalog));
    if (!sameVersion(before, after) && lights.some(({ product }) => product.iesId)) notify("The IES file was for the other version, so this one uses catalog numbers");
  };
  return (
    <>
      {alike.length > 1 ? <Toggle checked={together} onChange={setTogether} label={`Change all ${alike.length} like this together`} /> : null}
      <ProductFields compact choice={item.product} onChange={change} />
      <div className="st-inline">
        <Button
          icon="swap"
          onClick={() => {
            setTool({ kind: "select" });
            openPanel(linear ? "linear" : "lights");
          }}
        >
          Swap product
        </Button>
        <Button icon="plus" onClick={() => setTool({ kind: linear ? "run" : "fixture", product: item.product })}>
          Place more
        </Button>
      </div>
    </>
  );
}

function ZoneField({ value, onChange }: { value: string; onChange(zoneId: string): void }) {
  const { document } = useStudioState();
  return (
    <Field label="Zone">
      <Select value={value} onChange={onChange}>
        {document.zones.map((zone) => (
          <option key={zone.id} value={zone.id}>
            {zone.name}
          </option>
        ))}
      </Select>
    </Field>
  );
}

const NotesField = ({ value, onCommit }: { value: string; onCommit(notes: string): void }) => (
  <Field label="Notes for the schedule">
    <CommitInput value={value} placeholder="Optional" onCommit={(text) => onCommit(text.trim())} />
  </Field>
);

function FixtureInspector({ fixture }: { fixture: Fixture }) {
  const { store, catalog } = useStudio();
  const { document } = useStudioState();
  const { room, view } = document;
  const { units } = view;
  const set = (patch: Partial<Fixture>, key?: string) => store.change((doc) => updateFixture(doc, fixture.id, patch), key ? { key: `${key}/${fixture.id}` } : {});
  const product = resolveProduct(catalog, fixture.product, document.ies);
  const limit = tiltLimit(product);
  const spot = landing(room, placeFixture(fixture, product, 0));
  const [x, y, z] = fixture.position;
  const vertical = Math.abs(fixture.normal[1]) < 0.7;
  // On an east or west wall only z is free, on the others only x.
  const freeX = !vertical || Math.abs(fixture.normal[0]) < 0.7;
  const freeZ = !vertical || Math.abs(fixture.normal[2]) < 0.7;
  const move = (nx: number, nz: number) => set({ position: slideTo(room, fixture, nx, nz) });
  return (
    <Shell kicker={fixture.tag} title={productTitle(catalog, fixture.product)} copies>
      <ProductSection item={fixture} />
      <ZoneField value={fixture.zoneId} onChange={(zoneId) => set({ zoneId })} />
      {limit.degrees > 0 || product.option.distribution === "wall-wash" ? (
        <Section title="Aim">
          {limit.degrees > 0 ? (
            <div className="st-field">
              <span>
                Tilt <b>{Math.round(fixture.tilt)}°</b>
              </span>
              <Slider value={fixture.tilt} min={0} max={limit.degrees} step={1} onChange={(tilt) => set({ tilt }, "tilt")} onSettle={() => store.settle()} label="Tilt" valueText={`${Math.round(fixture.tilt)} degrees`} />
            </div>
          ) : null}
          <div className="st-field">
            <span>
              {product.option.distribution === "wall-wash" ? "Faces" : "Turn"} <b>{Math.round(fixture.heading)}°</b>
            </span>
            <Slider value={fixture.heading} min={0} max={360} step={5} onChange={(heading) => set({ heading: heading % 360 }, "heading")} onSettle={() => store.settle()} label="Turn" valueText={`${Math.round(fixture.heading)} degrees`} />
          </div>
          <p className="st-note">
            {limit.degrees > 0 ? "Or drag the blue handle onto what it should light." : "Drag the handle in the picture to turn it."}
            {limit.printed || limit.degrees === 0 ? "" : ` The sheet doesn't print a tilt limit, so ${limit.degrees}° is assumed.`}
          </p>
        </Section>
      ) : null}
      {spot ? (
        <dl className="st-facts">
          <div>
            <dt>Beam center on the {spot.surface}</dt>
            <dd>{formatIlluminance(spot.lux, units)}</dd>
          </div>
          <div>
            <dt>Beam width there</dt>
            <dd>{formatLength(spot.width, units)}</dd>
          </div>
          <div>
            <dt>Distance</dt>
            <dd>{formatLength(spot.distance, units)}</dd>
          </div>
        </dl>
      ) : null}
      <Section title="Position">
        <div className="st-row">
          {freeX ? (
            <Field label="From west wall">
              <LengthInput value={x + room.width / 2} units={units} min={0.03} max={room.width - 0.03} onCommit={(value) => move(value - room.width / 2, z)} />
            </Field>
          ) : null}
          {freeZ ? (
            <Field label="From north wall">
              <LengthInput value={z + room.depth / 2} units={units} min={0.03} max={room.depth - 0.03} onCommit={(value) => move(x, value - room.depth / 2)} />
            </Field>
          ) : null}
          {vertical ? (
            <Field label="Height">
              <LengthInput value={y} units={units} min={0.05} max={roomTop(room) - 0.05} onCommit={(height) => set({ position: [x, height, z] })} />
            </Field>
          ) : null}
          {fixture.mount === "pendant" ? (
            <Field label="Hangs down">
              <LengthInput value={fixture.drop} units={units} min={0.1} max={Math.max(0.2, y - 0.3)} onCommit={(drop) => set({ drop })} />
            </Field>
          ) : null}
        </div>
      </Section>
      <NotesField value={fixture.notes} onCommit={(notes) => set({ notes })} />
    </Shell>
  );
}

const LED_PLACES: ReadonlyArray<{ value: LedPlacement; label: string }> = [
  { value: "full", label: "Full" },
  { value: "start", label: "Start" },
  { value: "centered", label: "Center" },
  { value: "end", label: "End" },
];

function RunInspector({ run }: { run: LinearRun }) {
  const { store, catalog } = useStudio();
  const { document } = useStudioState();
  const { slots } = useGeometry();
  const { units } = document.view;
  const set = (patch: Partial<LinearRun>, key?: string) => store.change((doc) => updateRun(doc, run.id, patch), key ? { key: `${key}/${run.id}` } : {});
  const slot = run.slotId ? slots.find((item) => item.id === run.slotId) : undefined;
  const start = slot?.start ?? run.start;
  const end = slot?.end ?? run.end;
  const length = Math.hypot(end[0] - start[0], end[1] - start[1], end[2] - start[2]);
  const lit = run.led === "full" || run.ledLength === null ? length : Math.min(length, run.ledLength);
  const product = resolveProduct(catalog, run.product, document.ies);
  const watts = product.wattsPerMeter * lit;
  const asymmetric = product.option.distribution === "wall-wash" || (product.option.measured?.peakDeg ?? 0) > 3;
  const owner = slot && (document.elements.find((element) => element.id === slot.ownerId)?.name ?? "Ceiling");
  const resize = (next: number) => {
    const scale = next / length;
    set({ end: start.map((value, i) => value + (end[i] - value) * scale) as Vec3 });
  };
  return (
    <Shell kicker={run.tag} title={productTitle(catalog, run.product)} copies={!run.slotId}>
      <ProductSection item={run} />
      <ZoneField value={run.zoneId} onChange={(zoneId) => set({ zoneId })} />
      <Section title="Length">
        {slot ? (
          <p className="st-note">
            {owner}, {slot.label.toLowerCase()}: <b>{formatLength(length, units)}</b>. It follows this edge, so it can't be moved or copied by itself.
          </p>
        ) : (
          <Field label="Channel length" hint={run.slotId ? "The edge this was on is gone, so the run stays where it was." : undefined}>
            <LengthInput value={length} units={units} min={0.05} max={20} onCommit={resize} />
          </Field>
        )}
        <div className="st-field">
          <span>Lit part</span>
          <Segmented wide value={run.led} options={LED_PLACES} label="Lit part" onChange={(led) => set({ led, ledLength: led === "full" ? null : (run.ledLength ?? length * 0.75) })} />
        </div>
        {run.led !== "full" ? (
          <Field label="Lit length">
            <LengthInput value={lit} units={units} min={0.02} max={length} onCommit={(ledLength) => set({ ledLength })} />
          </Field>
        ) : null}
      </Section>
      <Section title="Aim">
        <div className="st-field">
          <span>
            Lean <b>{Math.round(run.roll)}°</b>
          </span>
          <Slider value={run.roll} min={-90} max={90} step={5} onChange={(roll) => set({ roll }, "roll")} onSettle={() => store.settle()} label="Lean" valueText={`${Math.round(run.roll)} degrees`} />
        </div>
        {asymmetric ? <Toggle checked={run.flip === true} onChange={(flip) => set({ flip })} label="Turned around, to throw the other way" /> : null}
      </Section>
      <dl className="st-facts">
        <div>
          <dt>Light</dt>
          <dd>{product.lumensPerMeter > 0 ? `${Math.round(product.lumensPerMeter * lit).toLocaleString("en-US")} lm` : "not printed"}</dd>
        </div>
        <div>
          <dt>Power</dt>
          <dd>{watts > 0 ? `${watts.toFixed(1)} W` : "not printed"}</dd>
        </div>
      </dl>
      <NotesField value={run.notes} onCommit={(notes) => set({ notes })} />
    </Shell>
  );
}

function ParamField({ spec, value, onChange }: { spec: ParamSpec; value: number; onChange(value: number): void }) {
  const { units } = useStudioState().document.view;
  switch (spec.kind) {
    case "length":
      return (
        <Field label={spec.label}>
          <LengthInput value={value} units={units} min={spec.min} max={spec.max} onCommit={onChange} />
        </Field>
      );
    case "count":
      return (
        <Field label={spec.label}>
          <NumberInput value={value} min={spec.min} max={spec.max} onCommit={(next) => onChange(Math.round(next))} />
        </Field>
      );
    case "toggle":
      return <Toggle checked={value > 0.5} onChange={(on) => onChange(on ? 1 : 0)} label={spec.label} />;
    case "choice":
      return (
        <Field label={spec.label}>
          <Select value={String(value)} onChange={(next) => onChange(Number(next))}>
            {spec.options?.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </Select>
        </Field>
      );
  }
}

function ElementInspector({ element }: { element: Element }) {
  const { store, catalog, notify } = useStudio();
  const { document } = useStudioState();
  const { slots } = useGeometry();
  const { room, runs, view } = document;
  const { units } = view;
  const definition = getElementDefinition(element.kind);
  const model = getFurniture(element.modelId);
  const set = (patch: Partial<Element>) => store.change((doc) => updateElement(doc, element.id, patch));
  // On the ceiling there can be a step in the way.
  const held = (patch: Partial<Element>) => (element.ceiling ? holdPiece(room, { ...element, ...patch }) : patch);
  const move = (patch: Partial<Element>) => store.change((doc) => moveElement(doc, element.id, held(patch)));
  const size = elementSize(element, room);
  const range = pieceRange(room, element, size);
  // Positions are shown from a wall or a corner, and kept from the middle.
  const middle = element.wall ? wallLength(room, element.wall) / 2 : 0;
  const lengths = definition?.params.filter((spec) => spec.kind !== "toggle") ?? [];
  const toggles = definition?.params.filter((spec) => spec.kind === "toggle") ?? [];
  const free = slots.filter((slot) => slot.ownerId === element.id && !runs.some((run) => run.slotId === slot.id));
  const raises = definition ? definition.hangs : model?.mount !== "floor";
  /** Whether its height is given to its middle, which then stays where it is when the size changes. */
  const centered = definition?.heightToMiddle === true;
  const lift = centered ? size.height / 2 : 0;
  const isArt = element.kind === "art" || model?.group === "Art";
  const scale = element.params.scale > 0 ? element.params.scale : 1;
  /** Drapery and wall panels are made for tall rooms and stop at the ceiling, so their height here is what's left of it. */
  const shown = (spec: ParamSpec) => {
    const value = definition ? paramValue(definition, element, spec.key) : spec.default;
    return spec.key === "height" ? Math.min(value, size.height) : value;
  };
  const setParam = (key: string) => (value: number) => {
    const params = { ...element.params, [key]: value };
    const elevation = centered ? Math.max(0, element.elevation + lift - elementSize({ ...element, params }, room).height / 2) : element.elevation;
    store.change((doc) => moveElement(anchorRuns(doc, slots), element.id, held({ params, elevation })));
  };
  /** What a switch was mounted on stays behind. */
  const toWall = (wall: WallId) =>
    store.change((doc) => moveToWall(centered ? updateElement(doc, element.id, { params: { ...element.params, offset: 0 } }) : doc, element.id, wall));
  const turn = (degrees: number) => move({ rotation: (Math.round(degrees) + 360) % 360 });

  const light = () => {
    const result = lightEdges(store.document, catalog, free, slots);
    store.change(() => result.document);
    notify(`${result.ids.length} linear ${result.ids.length === 1 ? "run" : "runs"} added`);
  };
  const lightPiece = () => {
    const result = lightArt(store.document, catalog, productForJob(store.document, catalog, "accent"), [element]);
    store.change(() => result.document);
    notify(`${result.ids.length === 1 ? "One light" : "Two lights"} ${result.how}`, ART_AIMING_DEG.citation);
  };

  return (
    <Shell kicker={definition?.label ?? model?.group ?? "Object"} title={element.name} copies>
      <Field label="Name">
        <CommitInput value={element.name} onCommit={(name) => (name.trim() ? set({ name: name.trim() }) : false)} />
      </Field>
      {free.length > 0 || (isArt && element.wall) ? (
        <div className="st-inline">
          {free.length > 0 ? (
            <Button icon="linear" onClick={light}>
              Light its {free.length === 1 ? "edge" : `${free.length} edges`}
            </Button>
          ) : null}
          {isArt && element.wall ? (
            <Button icon="target" onClick={lightPiece}>
              Light this piece
            </Button>
          ) : null}
        </div>
      ) : null}
      {definition && lengths.length > 0 ? (
        <Section title="Size">
          <div className="st-row">
            {lengths.map((spec) => (
              <ParamField key={spec.key} spec={spec} value={shown(spec)} onChange={setParam(spec.key)} />
            ))}
          </div>
          {toggles.map((spec) => (
            <ParamField key={spec.key} spec={spec} value={shown(spec)} onChange={setParam(spec.key)} />
          ))}
        </Section>
      ) : (
        toggles.map((spec) => <ParamField key={spec.key} spec={spec} value={shown(spec)} onChange={setParam(spec.key)} />)
      )}
      {element.kind === "model" ? (
        <Section title="Size">
          <Field label="Scale" hint={`${formatLength(size.width, units)} wide, ${formatLength(size.depth, units)} deep, ${formatLength(size.height, units)} high`}>
            <NumberInput value={scale * 100} min={25} max={300} suffix="%" onCommit={(percent) => setParam("scale")(percent / 100)} />
          </Field>
        </Section>
      ) : null}
      {definition && definition.finishes.length > 0 ? (
        <Section title="Finishes">
          {definition.finishes.map((spec) => (
            <FinishPicker key={spec.key} label={spec.label} value={element.finishes[spec.key] ?? spec.default} uses={spec.uses} onChange={(finish) => set({ finishes: { ...element.finishes, [spec.key]: finish } })} />
          ))}
        </Section>
      ) : null}
      <Section title="Position">
        <div className="st-row">
          {element.wall ? (
            <>
              <Field label="Wall">
                <Select value={element.wall} onChange={(wall) => toWall(wall as WallId)}>
                  {WALLS.map((wall) => (
                    <option key={wall} value={wall}>
                      {WALL_LABELS[wall]}
                    </option>
                  ))}
                </Select>
              </Field>
              <Field label="Middle from left corner">
                <LengthInput value={element.along + middle} units={units} min={middle - range.along} max={middle + range.along} onCommit={(value) => move({ along: value - middle })} />
              </Field>
            </>
          ) : (
            <>
              <Field label="Middle from west wall">
                <LengthInput value={element.x + room.width / 2} units={units} min={room.width / 2 - range.x} max={room.width / 2 + range.x} onCommit={(value) => move({ x: value - room.width / 2 })} />
              </Field>
              <Field label="Middle from north wall">
                <LengthInput value={element.z + room.depth / 2} units={units} min={room.depth / 2 - range.z} max={room.depth / 2 + range.z} onCommit={(value) => move({ z: value - room.depth / 2 })} />
              </Field>
            </>
          )}
          {raises ? (
            <Field label={centered ? "Middle above floor" : "Bottom above floor"}>
              <LengthInput value={element.elevation + lift} units={units} min={lift} max={range.elevation + lift} onCommit={(height) => move({ elevation: height - lift })} />
            </Field>
          ) : null}
          {element.wall ? null : (
            <Field label="Turned">
              <NumberInput value={element.rotation} min={-360} max={360} suffix="°" onCommit={turn} />
            </Field>
          )}
        </div>
        {element.wall ? null : (
          <Button icon="redo" onClick={() => turn(element.rotation + 90)}>
            Turn 90°
          </Button>
        )}
        {element.ceiling ? <p className="st-note">On the ceiling, {formatLength(ceilingHeightAt(room, element.x, element.z), units)} above the floor.</p> : null}
      </Section>
    </Shell>
  );
}

const SURFACE_USES: Record<SurfaceId, "floor" | "ceiling" | "wall"> = { floor: "floor", ceiling: "ceiling", north: "wall", east: "wall", south: "wall", west: "wall" };

function SurfaceInspector({ id }: { id: SurfaceId }) {
  const { store, catalog, notify, openPanel } = useStudio();
  const { document } = useStudioState();
  const { room, view } = document;
  const use = SURFACE_USES[id];
  const title = id === "floor" ? "Floor" : id === "ceiling" ? "Ceiling" : WALL_LABELS[id];
  const { reflectance } = getFinish(room.finishes[id]);
  // Weighted the way the eye sees brightness.
  const reflects = Math.round((0.2126 * reflectance[0] + 0.7152 * reflectance[1] + 0.0722 * reflectance[2]) * 100);
  const paint = (surfaces: SurfaceId[], finish: string) =>
    store.change((doc) => updateRoom(doc, { finishes: { ...doc.room.finishes, ...Object.fromEntries(surfaces.map((surface) => [surface, finish])) } }));
  const wash = (wall: WallId) => {
    const { document: next, ids, spacing, setback, citation } = washWall(store.document, catalog, productForJob(store.document, catalog, "wash"), wall);
    store.change(() => next);
    notify(`${ids.length} wall washers, ${formatAbout(spacing, view.units)} apart and ${formatAbout(setback, view.units)} off the wall`, citation);
  };
  return (
    <Shell kicker="Surface" title={title} removable={false}>
      <FinishPicker label="Finish" value={room.finishes[id]} uses={[use]} onChange={(finish) => paint([id], finish)} />
      <p className="st-note">Reflects about {reflects}% of the light that reaches it.</p>
      {use === "wall" ? (
        <div className="st-inline">
          <Button icon="downlight" onClick={() => wash(id as WallId)}>
            Wash this wall
          </Button>
          <Button onClick={() => paint([...WALLS], room.finishes[id])}>Use on all walls</Button>
        </div>
      ) : null}
      <Button icon="room" onClick={() => openPanel("room")}>
        Room settings
      </Button>
    </Shell>
  );
}
