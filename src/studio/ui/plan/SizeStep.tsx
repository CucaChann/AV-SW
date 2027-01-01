/** Sets the size of a drawing: the best guess and why, other guesses, or a distance that is measured by hand. */
import { useEffect, useMemo, useRef, useState } from "react";
import { LONGEST } from "../../model/fromPlan";
import { formatAbout, formatLength, parseLength, type UnitSystem } from "../../model/units";
import type { Found, ScaleGuess } from "../../plan/detect";
import { distance, type Bounds } from "../../plan/geometry";
import { toSheet } from "../../plan/lay";
import { wallBars } from "../../plan/outline";
import type { Sheet } from "../../plan/read";
import type { Point } from "../../plan/types";
import { Button, CommitInput, Field, IconButton } from "../controls";
import { arrive } from "./arrive";
import { askPlan } from "./find";
import { PlanIcon } from "./icons";
import { Drawing, Fixed } from "./PlanCanvas";
import { Units } from "./PlanPanel";
import { buildingOn, doorIn, doorOf, edgesOf, onLines, type Door } from "./size";
import { LineIndex } from "./snap";
import { lineOf } from "./symbols";
import { useSurface, type Drag, type Press } from "./useSurface";

export type Sized = { meters: number; within: Bounds | null; /** What was found at this size already. */ found: Found | null };

/** What was chosen here, to come back to it. */
export type Choices = { choice: number | "measured"; ruler: Ruler | null; frame: Bounds | null };

export type SizeStepProps = {
  sheet: Sheet;
  guesses: readonly ScaleGuess[];
  choices?: Choices;
  units: UnitSystem;
  onUnits(units: UnitSystem): void;
  onUse(sized: Sized, choices: Choices): void;
  onBack(): void;
};

type Mode = "look" | "measure" | "frame";
type Ruler = { a: Point; b: Point; /** What it really is; null until it was typed. */ meters: number | null };

/** From here on a guess can be used without asking. */
const SURE = 0.8;
/** The plan is looked for a moment after the size was changed. */
const WAIT = 200;
/** A sheet shows no more than this around the longest home, metres. */
const WIDEST_SHEET = LONGEST * 10;

/** What two areas have in common. */
const shared = (one: Bounds, two: Bounds): Bounds => ({
  left: Math.max(one.left, two.left),
  right: Math.min(one.right, two.right),
  top: Math.max(one.top, two.top),
  bottom: Math.min(one.bottom, two.bottom),
});

/** Looks for the walls at a size, to show what it means; the answer is used again when it is chosen. */
function useFound(sheet: Sheet, meters: number | null, within: Bounds | null) {
  const [state, setState] = useState<{ key: string; found: Found | null } | null>(null);
  const key = JSON.stringify([meters, within]);
  useEffect(() => {
    if (meters === null) return;
    let stop = () => {};
    const timer = window.setTimeout(() => {
      const asked = askPlan(sheet, { meters, ...(within ? { within } : {}) });
      stop = asked.stop;
      asked.answer.then(
        (found) => setState({ key, found }),
        () => setState({ key, found: null }),
      );
    }, WAIT);
    return () => {
      window.clearTimeout(timer);
      stop();
    };
  }, [sheet, key]);
  return { found: state?.key === key ? state.found : null, busy: meters !== null && state?.key !== key };
}

export function SizeStep({ sheet, guesses, choices, units, onUnits, onUse, onBack }: SizeStepProps) {
  const [choice, setChoice] = useState<number | "measured">(choices?.choice ?? (guesses.length > 0 ? 0 : "measured"));
  const [ruler, setRuler] = useState<Ruler | null>(choices?.ruler ?? null);
  const [frame, setFrame] = useState<Bounds | null>(choices?.frame ?? null);
  const [mode, setMode] = useState<Mode>(guesses.length > 0 || choices ? "look" : "measure");
  const [start, setStart] = useState<Point | null>(null);
  const [aim, setAim] = useState<Point | null>(null);

  const measured = ruler?.meters ? ruler.meters / distance(ruler.a, ruler.b) : null;
  const meters = choice === "measured" ? measured : (guesses[choice]?.meters ?? null);
  // Both stay while another size is tried, so that the sizes can be compared.
  const known = useRef<{ building: Bounds; door: Door | null } | null>(null);
  const longest = ({ left, right, top, bottom }: Bounds) => Math.max(right - left, bottom - top) * (meters ?? 0);
  const around = frame ?? sheet.bounds;
  const before = known.current ? longest(shared(known.current.building, around)) > LONGEST : false;
  const crowded = longest(around) > WIDEST_SHEET;
  // On something as large as a town, walls are looked for in vain, and for minutes.
  const { found, busy } = useFound(sheet, before || crowded ? null : meters, frame);
  const building = useMemo(() => (found ? buildingOn(found) : null), [found]);
  if (found && building && known.current?.building !== building) known.current = { building, door: doorIn(found) ?? known.current?.door ?? null };
  const area = building ?? known.current?.building ?? around;
  const tooLong = before || (building !== null && longest(building) > LONGEST);
  const tooLarge = tooLong || crowded;
  const drawn = useMemo(() => doorOf(sheet, building ?? frame ?? undefined), [sheet, building, frame]);
  const door = known.current?.door ?? drawn;
  const walls = useMemo(() => {
    if (!found) return "";
    const put = toSheet(found.laid);
    return wallBars(found.draft.plan).map(({ corners }) => lineOf(corners.map(put), true)).join("");
  }, [found]);
  const index = useMemo(() => new LineIndex(edgesOf(sheet), Math.max(1e-6, (sheet.bounds.right - sheet.bounds.left) / 60)), [sheet]);
  const plain = useMemo(() => (sheet.picture ? "" : sheet.lines.slice(0, 20000).map(({ a, b }) => lineOf([a, b])).join("")), [sheet]);
  const { left, right, top, bottom } = sheet.bounds;
  const width = Math.max(right - left, bottom - top, 1e-6);

  const exact = (press: Press, other?: Point | null) => (press.free ? press.place : onLines(press.place, index, press.reach * 0.8, other));
  const finish = (a: Point, b: Point) => {
    setStart(null);
    if (distance(a, b) <= width / 5000) return;
    setRuler({ a, b, meters: null });
    setChoice("measured");
    setMode("look");
  };
  const press = (from: Press): Drag | null => {
    if (mode === "frame") {
      const [x, y] = from.place;
      const box = ([p, q]: Point): Bounds => ({ left: Math.min(x, p), right: Math.max(x, p), top: Math.min(y, q), bottom: Math.max(y, q) });
      const was = frame;
      return {
        move: (next) => setFrame(box(next.place)),
        end: (next) => {
          const drawn = box(next.place);
          const large = Math.min(drawn.right - drawn.left, drawn.bottom - drawn.top) > width / 60;
          setFrame(large ? drawn : was);
          if (large) setMode("look");
        },
        cancel: () => setFrame(was),
      };
    }
    // The ends of what was measured can be put right at any time.
    if (ruler) {
      const end = (["a", "b"] as const).find((name) => distance(ruler[name], from.place) < from.reach);
      if (end) return { move: (next) => setRuler({ ...ruler, [end]: exact(next, ruler[end === "a" ? "b" : "a"]) }), end: () => {}, cancel: () => setRuler(ruler) };
    }
    if (mode !== "measure") return null;
    const a = start ?? exact(from);
    return {
      move(next) {
        setStart(a);
        setAim(exact(next, a));
      },
      end: (next) => finish(a, exact(next, a)),
      cancel: () => {},
    };
  };
  const surface = useSurface({
    bounds: () => frame ?? sheet.bounds,
    zoom: { least: 150 / width, most: 60000 / width },
    actions: {
      press,
      tap(at) {
        if (mode !== "measure") return;
        const place = exact(at, start);
        if (start) finish(start, place);
        else {
          setStart(place);
          setAim(place);
        }
      },
      hover: (at) => setAim(at && mode === "measure" ? exact(at, start) : null),
    },
  });
  useEffect(() => {
    const escape = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || (event.target instanceof Element && event.target.closest("input"))) return;
      if (start) setStart(null);
      else setMode("look");
    };
    window.addEventListener("keydown", escape);
    return () => window.removeEventListener("keydown", escape);
  }, [start]);

  // Until the building is found for the first time there is no size to tell, and the one of the sheet would only confuse.
  const waiting = busy && known.current === null;
  const sizeAt = (scale: number) => (waiting ? "…" : `${formatAbout((area.right - area.left) * scale, units)} × ${formatAbout((area.bottom - area.top) * scale, units)}`);
  const what = known.current || waiting ? "Building" : frame ? "Inside the frame" : "Whole sheet";
  const doorWidth = door && meters !== null ? distance(door.a, door.b) * meters : null;
  const odd = doorWidth !== null && (doorWidth < 0.5 || doorWidth > 1.4);
  const measuring = mode === "measure";
  const touch = window.matchMedia("(pointer: coarse)").matches;
  const click = touch ? "Tap" : "Click";
  const hint = mode === "frame" ? "Drag a frame around the plan" : measuring ? (start ? `${click} the other end` : `${click} one end of something you know the length of`) : "";

  return (
    <section className="pl-steps pl-size" aria-label="Size of the drawing">
      <header className="st-topbar pl-top">
        <IconButton icon="back" label="Back" onClick={onBack} />
        <h1 ref={arrive} tabIndex={-1}>
          Set the size
        </h1>
        <small>{sheet.name}</small>
        <span className="st-spacer" />
        <Button primary disabled={meters === null || tooLarge} onClick={() => meters !== null && onUse({ meters, within: frame, found }, { choice, ruler, frame })}>
          Use this size
        </Button>
      </header>
      <div className={`pl-surface is-paper is-${mode}`} ref={surface.root} tabIndex={0} role="application" aria-label="Drawing">
        {sheet.picture ? <Drawing image={sheet.picture.image} place={{ x: (left + right) / 2, z: (top + bottom) / 2, width: right - left, depth: bottom - top, turn: 0 }} strength={1} /> : null}
        <svg className="pl-plan" aria-hidden="true">
          <g className="pl-world">
            {plain ? (
              <>
                <rect className="pl-page" x={left} y={top} width={right - left} height={bottom - top} />
                <path className="pl-ink" d={plain} />
              </>
            ) : null}
            <path className="pl-found" d={walls} />
            {frame ? <path className="pl-outside" fillRule="evenodd" d={`M${left - width * 9} ${top - width * 9}h${width * 20}v${width * 20}h${-width * 20}ZM${frame.left} ${frame.top}H${frame.right}V${frame.bottom}H${frame.left}Z`} /> : null}
            {building && meters !== null ? (
              <>
                <Dimension a={[building.left, building.top]} b={[building.right, building.top]} text={formatAbout((building.right - building.left) * meters, units)} away={-26} />
                <Dimension a={[building.left, building.bottom]} b={[building.left, building.top]} text={formatAbout((building.bottom - building.top) * meters, units)} away={-26} />
              </>
            ) : null}
            {door && doorWidth !== null ? <Dimension a={door.a} b={door.b} text={formatLength(Math.round(doorWidth / 0.0127) * 0.0127, units)} away={18} strong /> : null}
            {ruler ? <Dimension a={ruler.a} b={ruler.b} text={ruler.meters ? formatLength(ruler.meters, units) : "?"} away={0} strong ends={touch ? 12 : 7} /> : null}
            {start && aim ? <Dimension a={start} b={aim} text="" away={0} strong /> : null}
            {/* A finger leaves nothing behind: the first place has to be seen until the second one is set. */}
            {start ? (
              <Fixed at={start} className="pl-start">
                <circle r={touch ? 9 : 5} />
              </Fixed>
            ) : null}
            {measuring && aim ? (
              <Fixed at={aim} className="pl-snap">
                <path d="M-9 0H9M0 -9V9" />
              </Fixed>
            ) : null}
          </g>
        </svg>
        {hint ? (
          <div className="st-hint pl-hint" data-over>
            <span>{hint}</span>
            {guesses.length > 0 || ruler || mode === "frame" ? (
              <Button
                onClick={() => {
                  setMode("look");
                  setStart(null);
                }}
              >
                Cancel
              </Button>
            ) : null}
          </div>
        ) : null}
        <div className="pl-view" data-over role="group" aria-label="View">
          <IconButton icon="plus" label="Zoom in" onClick={() => surface.zoom(1.5)} />
          <IconButton icon="minus" label="Zoom out" onClick={() => surface.zoom(1 / 1.5)} />
          <button type="button" className="st-iconbutton" aria-label="Show the whole sheet" title="Show the whole sheet" onClick={() => surface.fit(sheet.bounds)}>
            <PlanIcon name="fit" />
          </button>
        </div>
      </div>
      <aside className="pl-panel is-open" aria-label="Size">
        <div className="pl-panel-body">
          <h2>How large is it?</h2>
          {guesses.length === 0 ? <p className="st-note">This drawing doesn't say how large it is. Measure something you know, like a wall with its length written next to it.</p> : null}
          <div className="pl-guesses" role="radiogroup" aria-label="Size of the drawing">
            {guesses.map((guess, i) => (
              <button key={i} type="button" role="radio" aria-checked={choice === i} className={choice === i ? "is-active" : ""} onClick={() => setChoice(i)}>
                <b>{sizeAt(guess.meters)}</b>
                <small>{guess.because}</small>
                {i === 0 && guess.trust < SURE ? <small className="is-doubt">Not certain. Compare it with something you know.</small> : null}
              </button>
            ))}
            <button
              type="button"
              role="radio"
              aria-checked={choice === "measured"}
              className={choice === "measured" ? "is-active" : ""}
              onClick={() => {
                setChoice("measured");
                if (!ruler?.meters) {
                  setRuler(null);
                  setMode("measure");
                }
              }}
            >
              <b>{measured ? sizeAt(measured) : "Measure it yourself"}</b>
              <small>{measured ? "Measured by you" : `${click} two places and type the real distance`}</small>
            </button>
          </div>
          {choice === "measured" && ruler ? (
            <div className="pl-measured" ref={ruler.meters === null ? ask : null}>
              <Field label="How long is this in reality?">
                <CommitInput
                  key={ruler.meters === null ? "new" : "known"}
                  value={ruler.meters ? formatLength(ruler.meters, units) : ""}
                  label="Real distance"
                  placeholder={units === "imperial" ? `12'-6"` : "3.80 m"}
                  onCommit={(text) => {
                    const real = parseLength(text, units);
                    if (real === null || real < 0.05 || real > 500) return units === "imperial" ? `Type a length like 12'6 or 150"` : "Type a length like 3.8 or 380 cm";
                    setRuler({ ...ruler, meters: real });
                  }}
                />
              </Field>
              <small className="st-note">Not quite the right places? Zoom in and drag the ends.</small>
              <button
                type="button"
                className="st-link"
                onClick={() => {
                  setRuler(null);
                  setMode("measure");
                }}
              >
                Measure something else
              </button>
            </div>
          ) : null}
          {meters !== null ? (
            <dl className="st-facts" aria-live="polite">
              <div>
                <dt>{what}</dt>
                <dd>{sizeAt(meters)}</dd>
              </div>
              {doorWidth !== null ? (
                <div className={odd ? "is-odd" : ""}>
                  <dt>The marked door</dt>
                  <dd>{formatLength(Math.round(doorWidth / 0.0127) * 0.0127, units)} wide</dd>
                </div>
              ) : null}
            </dl>
          ) : null}
          {tooLong ? <p className="st-note pl-result is-warning">A home can be {formatAbout(LONGEST, units, true)} long at most, so this size can't be right. Choose another one or measure.</p> : null}
          {crowded && !tooLong ? <p className="st-note pl-result is-warning">At this size the drawing is too large to find a home in it. Choose another one or measure. If it is right, frame the plan.</p> : null}
          {building && !odd && !tooLarge && door ? <p className="st-note pl-result">The walls that were found are orange. If the building or the door has the wrong size, choose another one or measure.</p> : null}
          {building && !door ? <p className="st-note pl-result is-warning">No doors were found. Check that this page is the plan, and that the building has the right size.</p> : null}
          {odd && !tooLarge ? <p className="st-note pl-result is-warning">Doors are usually between {units === "imperial" ? `2'-0" and 4'-0"` : "60 and 120 cm"} wide, so this size is probably wrong.</p> : null}
          {meters !== null && !busy && !building && !tooLarge ? <p className="st-note pl-result is-warning">No walls were found at this size. Try another one, or go on and draw them over the drawing.</p> : null}
          {busy && !odd ? (
            <p className="st-note pl-result" role="status">
              Looking for walls at this size…
            </p>
          ) : null}
          <hr />
          <div className="st-field">
            <span>Is there more on the sheet than the plan?</span>
            <div className="pl-buttons">
              <button
                type="button"
                className={`st-button${mode === "frame" ? " is-active" : ""}`}
                aria-pressed={mode === "frame"}
                onClick={() => {
                  setMode(mode === "frame" ? "look" : "frame");
                  setStart(null);
                }}
              >
                <PlanIcon name="frame" size={16} />
                {frame ? "New frame" : "Frame the plan"}
              </button>
              {frame ? (
                <Button
                  onClick={() => {
                    setFrame(null);
                    known.current = null;
                  }}
                >
                  Whole sheet
                </Button>
              ) : null}
            </div>
          </div>
          <Units units={units} onUnits={onUnits} />
        </div>
      </aside>
    </section>
  );
}

/** The distance is typed right after it was measured. */
const ask = (part: HTMLElement | null) => part?.querySelector("input")?.focus();

/** A line with ticks and its length, a few pixels beside what it measures. */
function Dimension({ a, b, text, away, strong, ends = 0 }: { a: Point; b: Point; text: string; away: number; strong?: boolean; ends?: number }) {
  const length = distance(a, b);
  if (length === 0) return null;
  const [dx, dy] = [(b[0] - a[0]) / length, (b[1] - a[1]) / length];
  const turn = (Math.atan2(dy, dx) * 180) / Math.PI;
  const flipped = turn > 90.5 || turn < -89.5;
  const off = `translate(0 ${away})`;
  return (
    <g className={`pl-dimension${strong ? " is-strong" : ""}`}>
      {[a, b].map((at, i) => (
        <Fixed key={i} at={at}>
          <g transform={`rotate(${turn}) ${off}`}>
            <path d="M0 -6V6" />
            {ends > 0 ? <circle r={ends} transform={`translate(0 ${-away})`} /> : null}
          </g>
        </Fixed>
      ))}
      {/* The line itself grows with the drawing, its distance from it doesn't. */}
      <g transform={`translate(${a[0]} ${a[1]}) rotate(${turn})`}>
        <g className="pl-beside" style={{ transform: `translate(0px, calc(${away}px / var(--s, 1)))` }}>
          <path d={`M0 0H${length}`} />
        </g>
      </g>
      {text ? (
        <Fixed at={[(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]} className="pl-tag">
          <g transform={`rotate(${flipped ? turn + 180 : turn}) translate(0 ${(flipped ? -away : away) + (away > 0 !== flipped || (away === 0 && !flipped) ? (away === 0 ? -16 : 14) : -14)})`}>
            <rect x={-text.length * 3.7 - 6} y={-9} width={text.length * 7.4 + 12} height={18} rx={5} />
            <text y={4}>{text}</text>
          </g>
        </Fixed>
      ) : null}
    </g>
  );
}
