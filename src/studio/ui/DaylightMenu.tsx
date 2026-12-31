/** Time of day, date, sky, place and compass direction of the room. */
import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import { daylightAt, outdoorsOf } from "../daylight/daylight";
import { lookOf, namedTimes, SKY_NAMES, windowsFace } from "../daylight/moments";
import { placeLabel, PLACES } from "../daylight/places";
import { DAYS, formatClock, formatDay, sunAt, SUNSET, sunTimes } from "../daylight/sun";
import { activeScene, atMoment, setSceneOutdoors } from "../model/operations";
import type { Moment, Site, StudioDocument } from "../model/types";
import { formatRoughIlluminance } from "../model/units";
import { luminanceOf } from "../photometry/color";
import { compassName, wallFrame } from "../scene/frames";
import { hasPlan, shellOf } from "../scene/shell";
import { useStudio, useStudioState } from "./context";
import { IconButton, Menu, NumberInput, Section, Segmented, Select, Slider, Toggle } from "./controls";
import { Icon, type IconName } from "./icons";

const LOOKS: Record<ReturnType<typeof lookOf>, IconName> = { day: "sun", cloudy: "cloud", twilight: "dusk", night: "moon" };

const SKIES = (["clear", "partly", "overcast"] as const).map((value) => ({ value, label: SKY_NAMES[value] }));

/** Equinoxes and solstices: between them lies everything the sun can do. */
const SEASONS = [79, 172, 265, 355];

/** Nobody measures light fainter than this. */
const DARK_LUX = 0.1;

/** The whole day in this many seconds. */
const DAY_SECONDS = 30;
const MINUTES = 1440;

export function DaylightMenu() {
  const { document } = useStudioState();
  const { site, view } = document;
  const moment = outdoorsOf(document);
  const metric = view.units === "metric";
  return (
    <Menu
      panel
      stays
      label="Time of day and sky"
      button={
        <>
          <Icon name={LOOKS[lookOf(site, moment)]} />
          <span className="st-clock">{formatClock(moment.time, metric)}</span>
        </>
      }
    >
      {() => <DaylightPanel />}
    </Menu>
  );
}

function DaylightPanel() {
  const { store } = useStudio();
  const { document } = useStudioState();
  const { site, view } = document;
  const scene = activeScene(document);
  const moment = outdoorsOf(document);
  const metric = view.units === "metric";
  const clock = (time: number) => formatClock(time, metric);

  /** Changes the time the scene shows: its own, which belongs to the design, or the room's, which is only a way of looking. */
  const set = (patch: Partial<Moment>, dragging = false) => {
    const update = (doc: StudioDocument) => atMoment(doc, patch);
    if (activeScene(store.document).outdoors) store.change(update, dragging ? { key: "outdoors" } : {});
    else store.adjust(update, dragging);
  };
  const settle = () => store.settle();
  const [playing, setPlaying] = usePlayback(moment.time, (time) => set({ time }, true), settle);

  const { rise, set: sunset } = sunTimes(site, moment.day);
  const named = namedTimes(site, moment.day);
  const near = named.find(({ time }) => Math.abs(time - moment.time) < 6);
  const sun = sunAt(site, moment);
  const outside = luminanceOf(daylightAt(site, moment).sky.daylight);
  const jump = (time: number) => {
    setPlaying(false);
    set({ time });
  };

  return (
    <div className="st-daylight">
      <div className="st-field">
        <span>
          Time <b>{clock(moment.time)}</b>
        </span>
        <div className="st-timeline">
          <IconButton icon={playing ? "pause" : "play"} label={playing ? "Stop" : "Play the day"} onClick={() => setPlaying(!playing)} />
          <div>
            <Slider
              value={moment.time}
              min={0}
              max={MINUTES - 1}
              step={5}
              track={dayTrack(site, moment.day)}
              onChange={(time) => {
                setPlaying(false);
                set({ time }, true);
              }}
              onSettle={settle}
              label="Time of day"
              valueText={clock(moment.time)}
            />
            <Marks
              marks={[
                ...(rise === null ? [] : [{ at: rise / (MINUTES - 1), label: clock(rise), title: "Sunrise", onClick: () => jump(rise) }]),
                ...(sunset === null ? [] : [{ at: sunset / (MINUTES - 1), label: clock(sunset), title: "Sunset", onClick: () => jump(sunset) }]),
              ]}
            />
          </div>
        </div>
        <div className="st-chips" role="group" aria-label="Times of day">
          {named.map(({ id, label, time }) => (
            <button key={id} type="button" className={near?.id === id ? "is-active" : ""} title={clock(time)} onClick={() => jump(time)}>
              {label}
            </button>
          ))}
        </div>
      </div>

      <div className="st-field">
        <span>
          Date <b>{formatDay(moment.day)}</b>
        </span>
        <div>
          <Slider value={moment.day} min={1} max={DAYS} step={1} onChange={(day) => set({ day }, true)} onSettle={settle} label="Date" valueText={formatDay(moment.day)} />
          <Marks marks={SEASONS.map((day) => ({ at: (day - 1) / (DAYS - 1), label: formatDay(day), title: `Go to ${formatDay(day)}`, onClick: () => set({ day }) }))} />
        </div>
      </div>

      <div className="st-field">
        <span>Sky</span>
        <Segmented wide value={moment.sky} options={SKIES} onChange={(sky) => set({ sky })} label="Sky" />
      </div>
      <Toggle checked={moment.moon} onChange={(moon) => set({ moon })} label="Full moon at night" />
      <Toggle
        checked={scene.outdoors !== undefined}
        onChange={(own) => store.change((doc) => setSceneOutdoors(doc, scene.id, own ? moment : null))}
        label={`Keep this time and sky for ${scene.name}`}
      />
      <p className="st-note">
        {sun.altitude > SUNSET
          ? `The sun stands ${Math.max(0, Math.round(sun.altitude))}° high in the ${compassName(sun.azimuth)}. `
          : `The sun is down${moment.moon && sun.altitude < -1 ? " and the moon is up" : ""}. `}
        {outside > DARK_LUX ? `About ${formatRoughIlluminance(outside, view.units)} outdoors.` : "It is dark outdoors."}
      </p>

      <Section title="Place and direction" open={false}>
        <Place site={site} onChange={(patch) => store.change((doc) => ({ ...doc, site: { ...doc.site, ...patch } }))} />
        <Direction document={document} moment={moment} />
      </Section>
    </div>
  );
}

/** Lets the time run. It starts where the clock is and stops after a day. */
function usePlayback(time: number, onTime: (time: number) => void, onStop: () => void): [boolean, (playing: boolean) => void] {
  const [playing, setPlaying] = useState(false);
  const latest = useRef({ time, onTime, onStop });
  latest.current = { time, onTime, onStop };
  useEffect(() => {
    if (!playing) return;
    let frame = 0;
    let before = performance.now();
    let at = latest.current.time;
    let left = MINUTES;
    const step = (now: number) => {
      // Slow computers skip ahead rather than fall behind, but never by more than a quarter of an hour.
      const passed = Math.min(15, ((now - before) / 1000 / DAY_SECONDS) * MINUTES, left);
      before = now;
      left -= passed;
      at = (at + passed) % MINUTES;
      latest.current.onTime(Math.floor(at));
      if (left > 0) frame = requestAnimationFrame(step);
      else setPlaying(false);
    };
    frame = requestAnimationFrame(step);
    return () => {
      cancelAnimationFrame(frame);
      latest.current.onStop();
    };
  }, [playing]);
  return [playing, setPlaying];
}

/** Places on a slider that can be clicked. */
function Marks({ marks }: { marks: Array<{ at: number; label: string; title: string; onClick(): void }> }) {
  return (
    <div className="st-marks">
      {marks.map(({ at, label, title, onClick }) => (
        <button key={title} type="button" title={title} style={{ "--at": at } as React.CSSProperties} onClick={onClick}>
          {label}
        </button>
      ))}
    </div>
  );
}

/** Rough color of the sky by the height of the sun, for the track of the time slider. */
const SKY_COLORS: Array<[height: number, color: [number, number, number]]> = [
  [-14, [22, 27, 45]],
  [-7, [45, 58, 104]],
  [-3, [122, 96, 128]],
  [0, [226, 138, 84]],
  [6, [240, 190, 128]],
  [16, [150, 193, 228]],
  [60, [112, 172, 226]],
];

function dayTrack(site: Site, day: number) {
  const stops: string[] = [];
  for (let time = 0; time <= MINUTES; time += 30) {
    const { altitude } = sunAt(site, { day, time });
    const above = SKY_COLORS.findIndex(([height]) => height > altitude);
    const [low, high] = above === 0 ? [SKY_COLORS[0], SKY_COLORS[0]] : above < 0 ? [SKY_COLORS[SKY_COLORS.length - 1], SKY_COLORS[SKY_COLORS.length - 1]] : [SKY_COLORS[above - 1], SKY_COLORS[above]];
    const t = high[0] > low[0] ? (altitude - low[0]) / (high[0] - low[0]) : 0;
    stops.push(`rgb(${low[1].map((value, i) => Math.round(value + (high[1][i] - value) * t)).join(" ")})`);
  }
  return `linear-gradient(90deg, ${stops.join(", ")})`;
}

const OTHER = "other";

/** Every time zone the browser knows; older ones can't list them. */
const timeZones = () => (Intl as { supportedValuesOf?(key: "timeZone"): string[] }).supportedValuesOf?.("timeZone") ?? [];

function Place({ site, onChange }: { site: Site; onChange(patch: Partial<Site>): void }) {
  const at = PLACES.findIndex((place) => place.name === site.name && place.latitude === site.latitude && place.longitude === site.longitude && place.timeZone === site.timeZone);
  return (
    <>
      <Select
        label="Place"
        value={at < 0 ? OTHER : String(at)}
        onChange={(value) => {
          if (value === OTHER) onChange({ name: "Other place" });
          else {
            const { name, latitude, longitude, timeZone } = PLACES[Number(value)];
            onChange({ name, latitude, longitude, timeZone });
          }
        }}
      >
        <option value={OTHER}>Other place</option>
        {PLACES.map((place, index) => (
          <option key={index} value={index}>
            {placeLabel(place)}
          </option>
        ))}
      </Select>
      {at < 0 ? (
        <>
          <div className="st-row">
            <label className="st-field">
              <span>Latitude</span>
              <NumberInput value={site.latitude} min={-89} max={89} step={0.01} suffix="°" label="Latitude, south of the equator negative" onCommit={(latitude) => onChange({ latitude })} />
            </label>
            <label className="st-field">
              <span>Longitude</span>
              <NumberInput value={site.longitude} min={-180} max={180} step={0.01} suffix="°" label="Longitude, west of Greenwich negative" onCommit={(longitude) => onChange({ longitude })} />
            </label>
          </div>
          <label className="st-field">
            <span>Time zone</span>
            <Select value={site.timeZone} onChange={(timeZone) => onChange({ timeZone })}>
              {[...new Set([site.timeZone, ...timeZones()])].map((zone) => (
                <option key={zone} value={zone}>
                  {zone.replace(/_/g, " ")}
                </option>
              ))}
            </Select>
          </label>
        </>
      ) : null}
    </>
  );
}

/** "north, east and south". */
const listOf = (names: string[]) => (names.length > 1 ? `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}` : names.join(""));

const RADIUS = 62;
const CENTER = 78;

/** The room from above with the way of the sun around it. Turning the letters turns the room. */
function Direction({ document, moment }: { document: StudioDocument; moment: Moment }) {
  const { store } = useStudio();
  const { site, room } = document;
  const [grip, setGrip] = useState<number | null>(null);
  const turnTo = (turn: number, dragging = false) =>
    store.change((doc) => ({ ...doc, site: { ...doc.site, turn: ((Math.round(turn) % 360) + 360) % 360 } }), dragging ? { key: "turn" } : {});

  const angleAt = (event: PointerEvent<SVGSVGElement>) => {
    const box = event.currentTarget.getBoundingClientRect();
    return (Math.atan2(event.clientX - box.left - box.width / 2, -(event.clientY - box.top - box.height / 2)) * 180) / Math.PI;
  };
  const onKeyDown = (event: KeyboardEvent) => {
    const step = { ArrowLeft: -5, ArrowDown: -5, ArrowRight: 5, ArrowUp: 5 }[event.key];
    if (!step) return;
    event.preventDefault();
    event.stopPropagation();
    turnTo(site.turn + (event.shiftKey ? step / 5 : step));
  };

  /** A compass direction and a height above the horizon on the picture; straight up is the middle. */
  const place = (azimuth: number, altitude: number) => {
    const angle = ((azimuth - site.turn) * Math.PI) / 180;
    const r = RADIUS * (1 - Math.max(0, altitude) / 90);
    return [CENTER + Math.sin(angle) * r, CENTER - Math.cos(angle) * r];
  };
  const way: string[] = [];
  let up = false;
  for (let time = 0; time <= MINUTES; time += 10) {
    const { altitude, azimuth } = sunAt(site, { day: moment.day, time });
    if (altitude > SUNSET) way.push(`${up ? "L" : "M"}${place(azimuth, altitude).map((value) => value.toFixed(1)).join(" ")}`);
    up = altitude > SUNSET;
  }
  const sun = sunAt(site, moment);
  const [sunX, sunY] = place(sun.azimuth, sun.altitude);

  const { spaces, bounds } = shellOf(room);
  const size = 46 / Math.max(bounds.right - bounds.left, bounds.bottom - bounds.top);
  const [midX, midZ] = [(bounds.left + bounds.right) / 2, (bounds.top + bounds.bottom) / 2];
  const onPicture = (x: number, z: number) => `${CENTER + (x - midX) * size} ${CENTER + (z - midZ) * size}`;
  const outline = spaces.map((space) => `M${space.outline.map(([x, z]) => onPicture(x, z)).join("L")}Z`).join("");
  const home = hasPlan(room);
  const facing = windowsFace(document);
  return (
    <div className="st-direction">
      <svg
        viewBox={`0 0 ${CENTER * 2} ${CENTER * 2}`}
        role="slider"
        tabIndex={0}
        aria-label={home ? "Direction the top of the plan faces" : "Direction the north wall faces"}
        aria-valuemin={0}
        aria-valuemax={359}
        aria-valuenow={site.turn}
        aria-valuetext={`${site.turn}°, ${compassName(site.turn)}`}
        onKeyDown={onKeyDown}
        onPointerDown={(event) => {
          event.currentTarget.setPointerCapture(event.pointerId);
          setGrip(angleAt(event) + site.turn);
        }}
        onPointerMove={(event) => grip !== null && turnTo(grip - angleAt(event), true)}
        onPointerUp={() => {
          setGrip(null);
          store.settle();
        }}
        onPointerCancel={() => {
          setGrip(null);
          store.settle();
        }}
      >
        <circle className="is-horizon" cx={CENTER} cy={CENTER} r={RADIUS} />
        {["N", "E", "S", "W"].map((letter, index) => {
          const angle = ((index * 90 - site.turn) * Math.PI) / 180;
          return (
            <text key={letter} className={index === 0 ? "is-north" : ""} x={CENTER + Math.sin(angle) * (RADIUS + 9)} y={CENTER - Math.cos(angle) * (RADIUS + 9)}>
              {letter}
            </text>
          );
        })}
        <path className="is-way" d={way.join("")} />
        <path className="is-room" d={outline} />
        {document.elements.map((element) => {
          if (element.kind !== "window" || !element.wall) return null;
          const { origin, x } = wallFrame(room, element.wall, element.along);
          const half = (element.params.width || 1) / 2;
          const end = (side: number) => onPicture(origin[0] + x[0] * half * side, origin[2] + x[2] * half * side);
          return <path key={element.id} className="is-glass" d={`M${end(-1)}L${end(1)}`} />;
        })}
        <circle className={sun.altitude > SUNSET ? "is-sun" : "is-sun is-down"} cx={sunX} cy={sunY} r="5" />
      </svg>
      <div>
        <label className="st-field">
          <span>{home ? "Top of the plan faces" : "North wall faces"}</span>
          <NumberInput value={site.turn} min={0} max={359} suffix="°" label="Direction in degrees" onCommit={(turn) => turnTo(turn)} />
        </label>
        <p className="st-note">{facing.length > 0 ? `Windows face ${listOf(facing)}.` : "There are no windows."} Drag the letters to turn the {home ? "home" : "room"}.</p>
      </div>
    </div>
  );
}
