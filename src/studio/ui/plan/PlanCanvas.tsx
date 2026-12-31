/** A plan as it is drawn on the screen: rooms, walls, doors and windows over the faded drawing. */
import { memo, useMemo, type CSSProperties, type ReactNode } from "react";
import { formatAbout, formatArea, type UnitSystem } from "../../model/units";
import { boundsOf } from "../../plan/geometry";
import { wallBars } from "../../plan/outline";
import { pointsOf, type PlacedRoom } from "../../plan/rooms";
import { wallEnds } from "../../plan/tidy";
import type { PlanDraft, PlanOpening, PlanUnderlay, Point } from "../../plan/types";
import { placeAround } from "./aroundRoom";
import type { Picked } from "./pick";
import { lineOf, symbolOf } from "./symbols";

/** Something that keeps its size on the screen, at a place in the plan. */
export const Fixed = ({ at: [x, z], children, className = "" }: { at: Point; children: ReactNode; className?: string }) => (
  <g transform={`translate(${x} ${z})`}>
    <g className={`pl-fixed ${className}`}>{children}</g>
  </g>
);

/** Width of the picture before it is zoomed, so that it stays sharp. */
const BASE = 1600;

export const Drawing = memo(function Drawing({ image, place: { x, z, width, depth, turn }, strength }: { image: string; place: Omit<PlanUnderlay, "image" | "name">; strength: number }) {
  return (
    <div className="pl-world pl-drawing" style={{ opacity: strength }}>
      <img src={image} alt="" draggable={false} style={{ width: BASE, height: (BASE * depth) / width, transform: `translate(${x}px, ${z}px) rotate(${turn}deg) scale(${width / BASE}) translate(-50%, -50%)` }} />
    </div>
  );
});

const roomPath = ({ area }: PlacedRoom) => [area.sides, ...area.holes].map((sides) => lineOf(pointsOf(sides), true)).join("");

/** Clear size between the walls; the area alone where a room isn't close to a rectangle. */
export function roomSize({ area }: PlacedRoom, units: UnitSystem): { sides: string | null; area: string } {
  const { left, right, top, bottom } = boundsOf(pointsOf(area.sides));
  const floor = formatArea(area.size, units);
  const plain = area.size / ((right - left) * (bottom - top)) > 0.93;
  return { sides: plain ? `${formatAbout(right - left, units)} × ${formatAbout(bottom - top, units)}` : null, area: floor };
}

const Room = memo(function Room({ placed, tint, state }: { placed: PlacedRoom; tint: number; state: string }) {
  return <path className={`pl-room is-tint-${tint % 6} ${state}`} d={roomPath(placed)} fillRule="evenodd" />;
});

const Opening = memo(function Opening({ opening, ax, az, bx, bz, thickness, state }: { opening: PlanOpening; ax: number; az: number; bx: number; bz: number; thickness: number; state: string }) {
  const { gap, path, swing } = symbolOf(opening, [[ax, az], [bx, bz]], thickness);
  return (
    <g className={`pl-opening is-${opening.kind} ${state}`}>
      <path className="pl-gap" d={lineOf(gap, true)} />
      {swing ? <path className="pl-swing" d={swing} /> : null}
      <path className="pl-lines" d={path} />
    </g>
  );
});

export type PlanCanvasProps = {
  draft: PlanDraft;
  rooms: readonly PlacedRoom[];
  units: UnitSystem;
  /** Pixels for one metre, roughly: names go where they don't fit. */
  scale: number;
  picked: Picked | null;
  hovered: Picked | null;
  /** The tool in use removes what is hovered. */
  removing?: boolean;
  /** What will be removed with it. */
  going?: readonly Picked[];
  /** Under everything else, and over it. */
  under?: ReactNode;
  children?: ReactNode;
};

export function PlanCanvas({ draft, rooms, units, scale, picked, hovered, removing, going = [], under, children }: PlanCanvasProps) {
  const { plan, openings } = draft;
  const bars = useMemo(() => wallBars(plan), [plan.corners, plan.walls]);
  const walls = useMemo(() => bars.map(({ corners }) => lineOf(corners, true)).join(""), [bars]);
  const ends = useMemo(() => new Map(plan.walls.flatMap((wall) => {
    const both = wallEnds({ plan }, wall);
    return both ? [[wall.id, { both, thickness: wall.thickness }] as const] : [];
  })), [plan.corners, plan.walls]);
  const dividers = plan.walls.filter(({ open }) => open);
  const stateOf = (kind: Picked["kind"], id: string) => {
    const is = (other: Picked | null) => other?.kind === kind && other.id === id;
    return `${is(picked) ? "is-picked " : ""}${going.some(is) || (removing && is(hovered)) ? "is-going" : is(hovered) ? "is-hovered" : ""}`;
  };
  /** Walls that stand out are drawn once more over the others. */
  const marked = [hovered, picked, ...going].filter((item): item is Picked => item?.kind === "wall" && !plan.walls.find(({ id }) => id === item.id)?.open);
  return (
    <svg className="pl-plan" aria-hidden="true">
      <g className="pl-world">
        {under}
        {rooms.map((placed, i) => (
          <Room key={placed.room.id} placed={placed} tint={i} state={`${stateOf("room", placed.room.id)}${placed.room.shaft ? " is-shaft" : ""}`} />
        ))}
        {dividers.map(({ id }) => {
          const line = ends.get(id);
          return line ? <path key={id} className={`pl-divider ${stateOf("wall", id)}`} d={lineOf(line.both)} /> : null;
        })}
        <path className="pl-walls" d={walls} />
        {marked.map(({ id }, i) => (
          <path key={i} className={`pl-wall ${stateOf("wall", id)}`} d={bars.filter(({ wallId }) => wallId === id).map(({ corners }) => lineOf(corners, true)).join("")} />
        ))}
        {openings.map((opening) => {
          const wall = ends.get(opening.wallId);
          if (!wall) return null;
          const [[ax, az], [bx, bz]] = wall.both;
          return <Opening key={opening.id} opening={opening} ax={ax} az={az} bx={bx} bz={bz} thickness={wall.thickness} state={stateOf("opening", opening.id)} />;
        })}
        {rooms.map((placed) => (
          <Label key={placed.room.id} placed={placed} units={units} scale={scale} picked={picked?.kind === "room" && picked.id === placed.room.id} />
        ))}
        {children}
      </g>
    </svg>
  );
}

/** Rough width of a text in pixels. */
const wide = (text: string, size: number) => text.length * size * 0.54;
/** Sizes of the letters, large ones first. */
const LETTERS = [13, 10.5];

/** A long name in two lines, as even as its words allow. */
function halves(name: string): string[] {
  const words = name.split(" ");
  const cuts = words.slice(1).map((_, i) => [words.slice(0, i + 1).join(" "), words.slice(i + 1).join(" ")]);
  const longest = (lines: string[]) => Math.max(...lines.map((line) => line.length));
  return cuts.reduce((best, cut) => (longest(cut) < longest(best) ? cut : best), [name]);
}

/** The start of a name that is too long for its room. */
const shortened = (name: string, letters: number, width: number) => {
  const count = Math.floor(width / (letters * 0.54)) - 1;
  return name.length <= count ? name : `${name.slice(0, count).trimEnd()}…`;
};
/** Fewer letters than this say nothing; a room that is picked shows as much. */
const FEWEST = 6;

const Label = memo(function Label({ placed, units, scale, picked }: { placed: PlacedRoom; units: UnitSystem; scale: number; picked: boolean }) {
  const { room, area } = placed;
  const clear = useMemo(() => placeAround([area.sides, ...area.holes].map(pointsOf), [room.x, room.z]), [area, room.x, room.z]);
  // Less the edge around the letters: names of narrow rooms next to each other would cover one another.
  const [width, height] = [clear.width * scale - 6, clear.height * scale];
  const size = roomSize(placed, units);
  const second = room.shaft ? "Closed" : (size.sides ?? size.area);
  // Small rooms get two lines and smaller letters before they lose their name.
  const ways = [[room.name], halves(room.name)].flatMap((lines) => LETTERS.map((letters) => ({ lines, letters })));
  const fits = ({ lines, letters }: (typeof ways)[number]) => Math.max(...lines.map((line) => wide(line, letters))) < width && lines.length * letters * 1.2 < height;
  const small = LETTERS[LETTERS.length - 1];
  const least = picked ? Math.max(width, wide("m".repeat(FEWEST * 3), small)) : width;
  const cut = { lines: [shortened(room.name, small, least)], letters: small };
  const way = ways.find(fits) ?? (picked || (cut.lines[0].length > FEWEST && small * 1.2 < height) ? cut : null);
  if (!way) return null;
  const { lines, letters } = way;
  const both = wide(second, 11) < width && (lines.length * letters + 11) * 1.25 < height;
  const line = letters * 1.2;
  const high = lines.length * line + (both ? 15 : 0);
  const across = Math.max(...lines.map((text) => wide(text, letters)), both ? wide(second, 11) : 0) + 10;
  return (
    <Fixed at={[room.x, room.z]} className={`pl-label${picked ? " is-picked" : ""}`}>
      <rect x={-across / 2} y={-high / 2 - 2} width={across} height={high + 4} rx={5} />
      {lines.map((text, i) => (
        <text key={i} y={-high / 2 + line * (i + 0.8)} style={{ fontSize: letters } as CSSProperties}>
          {text}
        </text>
      ))}
      {both ? (
        <text className="is-size" y={high / 2 - 3.5}>
          {second}
        </text>
      ) : null}
    </Fixed>
  );
});
