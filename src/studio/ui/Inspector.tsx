/** Settings of whatever is selected, floating over the picture so the view doesn't move. */
import { useEffect, useReducer, useState, type ReactNode } from "react";
import { extentOf, lieOf, lineOf } from "../catalog/bodies";
import { sameChange, sameVersion } from "../catalog/colors";
import { canLean, isHangingLine } from "../catalog/forms";
import { resolveProduct, type ResolvedProduct } from "../catalog/resolve";
import { tiltLimit, type Catalog } from "../catalog/types";
import { lightArt, lightEdges, productForJob, washWall } from "../layout/apply";
import { landing } from "../layout/landing";
import { ART_AIMING_DEG } from "../layout/rules";
import { dropOf, placeFixture } from "../light/assemble";
import { atHeight, cableLength, cablesOf, hangRange, lowEnough, settleLine, type Line } from "../model/hanging";
import { anchorRuns, canReplace, duplicateSelection, moveElement, moveToWall, removeSelection, replaceProduct, updateElement, updateFixture, updateRun } from "../model/operations";
import { dropRange, elementSize, fitAt, holdPiece, movedTo, pieceRange, roomAhead, wallRange } from "../model/placement";
import { updateRoom } from "../model/roomChange";
import type { Element, Fixture, LedPlacement, LinearRun, ProductChoice, Room, SurfaceId, Vec3, WallId } from "../model/types";
import { formatAbout, formatIlluminance, formatLength, type UnitSystem } from "../model/units";
import { wallsAround } from "../model/within";
import { zonesByRoom, zoneTitle } from "../model/zones";
import type { Point } from "../plan/types";
import { getElementDefinition } from "../scene/elements";
import { paramValue, type ParamSpec } from "../scene/elements/builder";
import { getFinish } from "../scene/finishes";
import { capitalize } from "../report/format";
import { closestStem } from "../report/heights";
import { ceilingHeightAt, faceOf, roomTop, wallBehind, wallHeight, wallLength } from "../scene/frames";
import { getFurniture } from "../scene/furniture";
import { finishOf, kindOfSurface, leadsTo, openSpace, painted, shellOf, surfacesOf, type Face } from "../scene/shell";
import { surfaceName } from "../scene/surfaceNames";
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
  const { store, catalog } = useStudio();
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
              const next = duplicateSelection(store.document, selection, catalog);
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
    if (!canReplace(document, item, after, catalog)) return notify(`That can't be mounted where ${item.tag} is`);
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
  const groups = zonesByRoom(document).map(({ id, name, zones }) => {
    const options = zones.map((zone) => (
      <option key={zone.id} value={zone.id}>
        {/* Closed, the list shows nothing but this. */}
        {zoneTitle(document.room, zone)}
      </option>
    ));
    return name ? (
      <optgroup key={id} label={name}>
        {options}
      </optgroup>
    ) : (
      options
    );
  });
  return (
    <Field label="Zone">
      <Select value={value} onChange={onChange}>
        {groups}
      </Select>
    </Field>
  );
}

const NotesField = ({ value, onCommit }: { value: string; onCommit(notes: string): void }) => (
  <Field label="Notes for the schedule">
    <CommitInput value={value} placeholder="Optional" onCommit={(text) => onCommit(text.trim())} />
  </Field>
);

/** Where something is on a wall that runs at an angle on the plan. */
function AlongWall({ wall: { a, right, length }, at: [x, z], units, onMove }: { wall: Face; at: Point; units: UnitSystem; onMove: (to: Point) => void }) {
  const from = (x - a[0]) * right[0] + (z - a[1]) * right[1];
  return (
    <Field label="From left corner">
      <LengthInput value={from} units={units} min={0.03} max={length - 0.03} onCommit={(value) => onMove([x + right[0] * (value - from), z + right[1] * (value - from)])} />
    </Field>
  );
}

function FixtureInspector({ fixture }: { fixture: Fixture }) {
  const { store, catalog, tools } = useStudio();
  const { document } = useStudioState();
  const { room, view } = document;
  const { units } = view;
  const set = (patch: Partial<Fixture>, key?: string) => store.change((doc) => updateFixture(doc, fixture.id, patch), key ? { key: `${key}/${fixture.id}` } : {});
  const product = resolveProduct(catalog, fixture.product, document.ies);
  const limit = tiltLimit(product);
  const long = lieOf(product) !== null;
  const aims = limit.degrees > 0 || product.option.distribution === "wall-wash";
  const placed = placeFixture(fixture, product, 0);
  const spot = landing(room, placed, tools?.beamHit(placed.position, placed.axis));
  // The view takes up another room or other furniture right after this panel, so this counts once more then.
  const [, again] = useReducer((count: number) => count + 1, 0);
  useEffect(again, [room, document.elements]);
  const [x, y, z] = fixture.position;
  const vertical = Math.abs(fixture.normal[1]) < 0.7;
  // On an east or west wall only z is free, on a north or south wall only x. On others it moves both ways at once.
  const [acrossX, acrossZ] = [Math.abs(fixture.normal[0]) < 0.02, Math.abs(fixture.normal[2]) < 0.02];
  const freeX = !vertical || acrossX;
  const freeZ = !vertical || acrossZ;
  const wall = vertical && !freeX && !freeZ ? wallBehind(room, fixture.position, fixture.normal) : null;
  const around = wallsAround(room, [x, z]);
  const [low, high] = wallRange(vertical ? wallHeight(room, wallBehind(room, fixture.position, fixture.normal)) : roomTop(room), product);
  const move = (nx: number, nz: number) => set(movedTo(document, fixture, fitAt(room, fixture, nx, nz, product), product));
  // A long one that turns can come over something taller.
  const turn = (heading: number) => {
    const turned = { ...fixture, heading };
    set({ heading, ...(long ? movedTo(document, turned, fitAt(room, turned, x, z, product), product) : {}) }, "heading");
  };
  return (
    <Shell kicker={fixture.tag} title={productTitle(catalog, fixture.product)} copies>
      <ProductSection item={fixture} />
      <ZoneField value={fixture.zoneId} onChange={(zoneId) => set({ zoneId })} />
      {aims || long ? (
        <Section title={aims ? "Aim" : "Direction"}>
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
            <Slider value={fixture.heading} min={0} max={360} step={5} onChange={(heading) => turn(heading % 360)} onSettle={() => store.settle()} label="Turn" valueText={`${Math.round(fixture.heading)} degrees`} />
          </div>
          {limit.degrees > 0 ? (
            <p className="st-note">
              Or drag the blue handle onto what it should light.
              {limit.printed ? "" : ` The sheet doesn't print a tilt limit, so ${limit.degrees}° is assumed.`}
            </p>
          ) : null}
        </Section>
      ) : null}
      {spot ? (
        <dl className="st-facts">
          <div>
            <dt>Beam center {spot.surface ? `on the ${spot.surface}` : "where it lands"}</dt>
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
              <LengthInput value={around.west.distance} units={units} min={0.03} max={around.west.distance + around.east.distance - 0.03} onCommit={(value) => move(x + value - around.west.distance, z)} />
            </Field>
          ) : null}
          {freeZ ? (
            <Field label="From north wall">
              <LengthInput value={around.north.distance} units={units} min={0.03} max={around.north.distance + around.south.distance - 0.03} onCommit={(value) => move(x, z + value - around.north.distance)} />
            </Field>
          ) : null}
          {wall ? <AlongWall wall={faceOf(room, wall)} at={[x, z]} units={units} onMove={([nx, nz]) => move(nx, nz)} /> : null}
          {vertical ? (
            <Field label="Height">
              <LengthInput value={y} units={units} min={low} max={high} onCommit={(height) => set({ position: [x, height, z] })} />
            </Field>
          ) : null}
        </div>
        {fixture.mount === "pendant" ? <PendantHeight fixture={fixture} product={product} onDrop={(drop) => set({ drop })} /> : null}
      </Section>
      <NotesField value={fixture.notes} onCommit={(notes) => set({ notes })} />
    </Shell>
  );
}

const TooLong = ({ holds, longest, units }: { holds: "cable" | "stem"; longest: number; units: UnitSystem }) => (
  <p className="st-note is-warning">
    The longest {holds} the maker lists is {formatLength(longest, units)}. Hang it higher, or ask for a longer one.
  </p>
);

/** How low a line of light hangs, or how long its cables are, which comes to the same. */
function LineHeight({ run, product, onHang }: { run: LinearRun; product: ResolvedProduct; onHang(line: Line): void }) {
  const { document } = useStudioState();
  const { units } = document.view;
  const { before } = lineOf(product);
  const [low, high] = hangRange(document, run, product);
  const y = lowEnough(document.room, run, product);
  const cable = cableLength(cablesOf(document.room, atHeight(run, y), product));
  const longest = product.option.longestDrop?.length;
  return (
    <>
      <div className="st-row">
        <Field label="Lower edge above floor">
          <LengthInput value={y - before} units={units} min={low - before} max={high - before} onCommit={(edge) => onHang(atHeight(run, edge + before))} />
        </Field>
        <Field label="Cable length">
          <LengthInput value={cable} units={units} min={cable + y - high} max={cable + y - low} onCommit={(length) => onHang(atHeight(run, y + cable - length))} />
        </Field>
      </div>
      {longest && cable > longest + 0.002 ? <TooLong holds="cable" longest={longest} units={units} /> : null}
    </>
  );
}

/** How high a pendant hangs, both as people ask for it and as it is ordered. */
function PendantHeight({ fixture, product, onDrop }: { fixture: Fixture; product: ResolvedProduct; onDrop(drop: number): void }) {
  const { document } = useStudioState();
  const { units } = document.view;
  const { above, below } = extentOf(product);
  const [least, most] = dropRange(document, fixture.position, product, fixture.heading);
  const drop = dropOf(fixture, product);
  const top = fixture.position[1];
  const holds = product.option.hangsOn === "stem" ? "stem" : "cable";
  const { longestDrop: longest, stems } = product.option;
  const tooLong = longest && drop - above > longest.length + 0.002;
  const closest = tooLong ? null : closestStem({ fixture, product });
  return (
    <>
      <div className="st-row">
        <Field label="Lower edge above floor">
          <LengthInput value={top - drop - below} units={units} min={top - most - below} max={top - least - below} onCommit={(edge) => onDrop(top - edge - below)} />
        </Field>
        <Field label={`${capitalize(holds)} length`}>
          <LengthInput value={drop - above} units={units} min={least - above} max={most - above} onCommit={(length) => onDrop(length + above)} />
        </Field>
      </div>
      {tooLong ? <TooLong holds={holds} longest={longest.length} units={units} /> : null}
      {stems ? (
        <p className={closest === null ? "st-note" : "st-note is-warning"}>
          Comes with stems of {stems.text}.{closest === null ? "" : ` The closest is ${formatLength(closest, units)}.`}
        </p>
      ) : null}
    </>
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
  const hangs = isHangingLine(product.option);
  const leans = !hangs && canLean(product);
  const way = end.map((value, i) => (value - start[i]) / (length || 1)) as Vec3;
  const resize = (next: number) => {
    const line = { start, end: start.map((value, i) => value + way[i] * next) as Vec3 };
    set(hangs ? settleLine(document, line, product) : { end: line.end });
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
            <LengthInput value={length} units={units} min={0.05} max={Math.max(0.05, Math.min(20, roomAhead(document.room, start, run.normal, way)))} onCommit={resize} />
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
      {hangs ? (
        <Section title="Height">
          <LineHeight run={run} product={product} onHang={set} />
        </Section>
      ) : null}
      {asymmetric || leans ? (
        <Section title="Aim">
          {leans ? (
            <div className="st-field">
              <span>
                Lean <b>{Math.round(run.roll)}°</b>
              </span>
              <Slider value={run.roll} min={-90} max={90} step={5} onChange={(roll) => set({ roll }, "roll")} onSettle={() => store.settle()} label="Lean" valueText={`${Math.round(run.roll)} degrees`} />
            </div>
          ) : null}
          {asymmetric ? <Toggle checked={run.flip === true} onChange={(flip) => set({ flip })} label="Turned around, to throw the other way" /> : null}
        </Section>
      ) : null}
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

/** The walls of the room that a wall is in, and of what that room is open to. */
function wallsNear(room: Room, wall: WallId): WallId[] {
  const space = shellOf(room).spaces.find(({ faces }) => faces.some(({ id }) => id === wall));
  return space ? openSpace(room, space).flatMap(({ faces }) => faces.map(({ id }) => id)) : [wall];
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
  const [fromWest, fromNorth] = [element.x - range.around.west.distance, element.z - range.around.north.distance];
  const between = leadsTo(room, element) !== null;
  const params = definition?.params.filter(({ betweenRooms }) => betweenRooms === undefined || betweenRooms === between) ?? [];
  const lengths = params.filter((spec) => spec.kind !== "toggle");
  const toggles = params.filter((spec) => spec.kind === "toggle");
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
                  {wallsNear(room, element.wall).map((wall) => (
                    <option key={wall} value={wall}>
                      {surfaceName(room, wall)}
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
                <LengthInput value={element.x - fromWest} units={units} min={range.x[0] - fromWest} max={range.x[1] - fromWest} onCommit={(value) => move({ x: value + fromWest })} />
              </Field>
              <Field label="Middle from north wall">
                <LengthInput value={element.z - fromNorth} units={units} min={range.z[0] - fromNorth} max={range.z[1] - fromNorth} onCommit={(value) => move({ z: value + fromNorth })} />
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

function SurfaceInspector({ id }: { id: SurfaceId }) {
  const { store, catalog, notify, openPanel } = useStudio();
  const { document } = useStudioState();
  const { room } = document;
  const use = kindOfSurface(id);
  const finish = finishOf(room, id);
  const { reflectance } = getFinish(finish);
  // Weighted the way the eye sees brightness.
  const reflects = Math.round((0.2126 * reflectance[0] + 0.7152 * reflectance[1] + 0.0722 * reflectance[2]) * 100);
  const paint = (surfaces: SurfaceId[], next: string) => store.change((doc) => updateRoom(doc, { finishes: painted(doc.room, surfaces, next) }));
  const wash = (wall: WallId) => {
    const { document: next, ids, how, citation } = washWall(store.document, catalog, productForJob(store.document, catalog, "wash"), wall);
    if (ids.length === 0) return notify("There is no room for a row there");
    store.change(() => next);
    notify(`${ids.length} ${ids.length === 1 ? "wall washer" : "wall washers"}, ${how}`, citation);
  };
  const space = shellOf(room).spaces.find(({ id: own, faces }) => (use === "wall" ? faces.some((face) => face.id === id) : id === (own ? `${use}/${own}` : use)));
  const everywhere = use === "wall" ? "all walls" : use === "floor" ? "all floors" : "all ceilings";
  return (
    <Shell kicker="Surface" title={surfaceName(room, id)} removable={false}>
      <FinishPicker label="Finish" value={finish} uses={[use]} onChange={(next) => paint([id], next)} />
      <p className="st-note">Reflects about {reflects}% of the light that reaches it.</p>
      <div className="st-inline">
        {use === "wall" ? (
          <Button icon="downlight" onClick={() => wash(id)}>
            Wash this wall
          </Button>
        ) : null}
        {use === "wall" && space ? <Button onClick={() => paint(space.faces.map((face) => face.id), finish)}>{room.plan ? "Use in this room" : "Use on all walls"}</Button> : null}
        {room.plan ? <Button onClick={() => paint(surfacesOf(room, use), finish)}>Use on {everywhere}</Button> : null}
      </div>
      <Button icon="room" onClick={() => openPanel("room")}>
        Room settings
      </Button>
    </Shell>
  );
}
