# Light Studio

A 3D lighting design program that runs in a web browser. It turns a floor plan
or a single room into 3D, puts real fixtures in it, calculates the light they
give, and turns the design into schedules, power supplies and files for Blender,
Unity and Unreal.

This page says how it works and what its numbers are worth.
[LIGHT-STUDIO-GUIDE.md](LIGHT-STUDIO-GUIDE.md) says how to use it.

## Open it

| How | Command or place |
| --- | --- |
| While developing | `npm run dev`, then `http://localhost:5173/studio.html` |
| In the desktop app | **Light Studio (3D)** under Project Tools |
| As a website | `npm run build:site` writes `dist-site/`: plain files for any web host |
| On GitHub Pages | Turn on Pages (Settings, Pages, Source: GitHub Actions), then run the **Light Studio website** action |

Rooms are kept in the browser they were made in, and can be saved to a
`.studio.json` file. Nothing is sent anywhere, floor plans included.

## How a floor plan is read

`src/studio/plan/` opens DXF, PDF and pictures on the computer they are on,
without AI and without a server.

1. `read/` turns the file into lines, arcs, filled areas and words. Pictures are
   traced.
2. `detect/` finds walls (two parallel lines, layers, solid areas or single
   lines), then doors, windows and rooms, and guesses the size from the units,
   the scale in the title block, dimensions and door widths.
3. `edit.ts` changes the plan by hand. `model/fromPlan.ts` builds the home, with
   each kind of room (`roomKind.ts`) getting fitting finishes.

What comes out right, on 154 drawings of seven made-up homes that were drawn in
22 styles by our own tests:

| | Walls found / right | Rooms | Doors and windows | Corrections by hand |
| --- | --- | --- | --- | --- |
| DXF (63) | 99.7 / 99.5 % | 99.4 / 99.9 % | 97.9 / 98.3 % | 0.7 on average |
| PDF (56) | 99.9 / 99.7 % | 98.1 / 98.8 % | 98.5 / 99.3 % | 0.3 |
| Pictures (35) | 99.3 / 99.1 % | 96.2 / 98.3 % | 97.7 / 97.9 % | 2.2 |

119 of the 154 needed no correction at all, 7 needed more than five.

These are drawings the rules were written for. One real permit plan came out
right after repairs that were made for it. **Real drawings will do worse, and
nobody knows yet by how much.** Weakest are PDFs of building models with layered
walls, and small pictures or scans of large homes.

## How rooms are furnished

`layout/furnish/` puts furniture in rooms by what they are for, without AI: the
same plan always gives the same rooms. `plan/roomKind.ts` reads that from the
room's name. Each kind of room has a list of pieces in order of importance, and
each piece takes the best place that is free: a sofa facing the fireplace, a bed
with its head against a quiet wall. `scene/doorways.ts` keeps doors, their swing
and the ways between them clear.

Our tests furnish about 430 made-up rooms and five homes and look for anything
that goes through something else, floats, or blocks a door.

- In very large rooms (over about 850 sq ft) much floor stays empty.
- About one room in ten got no main piece, such as a sofa or a bed, because doors
  and glass took its walls.
- There are five pictures to hang, so they repeat in a large home.

When walls move later, `model/roomChange.ts` and `model/untangle.ts` take the
furniture along and keep pieces out of each other's way. In 150 such changes of
five furnished homes, 20 left something too close. A message names most of it.
Ways around the furniture that got too narrow aren't noticed.

## How the light is calculated

1. Every product version becomes a candela table (`photometry/`). It comes from
   an IES file you load, or is rebuilt from the beam angle, center candela and
   lumens in the product library. Of 309 versions compared with their printed
   center candela, 124 are within 1 %, 235 within 5 % and 290 within 10 %.
2. Direct light is worked out at every point of the room with shadow rays, then
   bounces between surfaces (`light/`). Strips, bars, rings, tubes and long rows
   of cells shine from their whole length, other lights from one point. The surface
   a light is built into gets none of its light, however the lamp leans. This runs
   in web workers, for the room the camera is in first. After a change, only lamps
   that shine on or past what changed are worked out again.
3. Each zone is kept separately, so dimming, scenes and colors change at once
   without calculating again.
4. Sun and sky (`daylight/`): the sun stands where it does at that place, day and
   time; clear sky from the SPECTRL2 model, overcast from the CIE formula, plus
   dusk, night and moonlight. Windows let it in through their glass.
5. The picture on screen uses the same numbers as the light levels (`engine/`),
   developed with the same film curve as Blender's AgX. Exposure and automatic
   white balance go by the rooms in view.
6. *Ray traced* (`trace/`, `rays/`) follows light paths from the camera through
   mirrors, glass and glossy surfaces, with lamps at their real size.

How it was checked: direct light agrees with Blender's Cycles within 0.1 %, light
through windows within about 0.1 % at 54 points, and the ray tracer with exact
sums within 0.2 %. Glowing rings and tubes are within 3 % of Blender at most
places. The sun's position is within about 0.01 degrees of a published solar
position algorithm.

Good for comparing options and showing a client. For code compliance or a sealed
drawing, a lighting professional should check it in dedicated software.

## Code

| Folder in `src/studio/` | Contents |
| --- | --- |
| `model/` | The document, its schema, edits, undo, starter rooms, homes from plans |
| `plan/` | Reading, correcting and laying out floor plans |
| `catalog/` | Turns the product library into fixtures that can be placed |
| `photometry/`, `light/`, `daylight/` | Beams, color, the light calculation, sun and sky |
| `scene/` | Geometry of rooms, millwork, fittings and furniture |
| `engine/` | Drawing with three.js, cameras, mouse tools, photos |
| `trace/`, `rays/` | Ray tracing, in WebAssembly with a JavaScript fallback |
| `layout/` | Automatic layouts, spacing and aiming |
| `report/` | Schedules, power supplies, loads and checks |
| `export/` | glTF, IES and the Blender kit |
| `ui/` | The interface |

Product facts are only read from `data/library/`. `report/` uses the rule engines
in `src/library/rules/`; QTL Studio still has its own sizing.

Three sets of tests guard the rooms: `scene/clipping.test.ts` fails when anything
in a starter room goes through something else, `scene/feet.test.ts` when a piece of
furniture doesn't stand on its feet, and those in `layout/furnish/` do the same for
rooms that the studio furnishes.

## Adding a brand

Add its products to `data/library/` with sources, as described in
[PRODUCT-LIBRARY.md](PRODUCT-LIBRARY.md). A family needs photometry rows: lumens,
watts and beam angle for each version. It then shows up in the studio by itself.

Some makers don't allow automated access to their site; USAI and Lutron's main
site are two of them. Download their spec sheets and IES files yourself. Until
then, place a generic light and load the IES file on it.

## Limits

- Product data is `proposed` until a person has compared it with the maker's
  documents. The studio says so on every product and schedule.
- Beams rebuilt from published numbers are close in the middle and less certain
  at the edges. Where a maker prints no beam, such as for most step lights, the
  studio shows a typical one and says so: light that falls to the floor, or an
  even glow behind an opal cover. Load the IES file where that matters.
- Lights are drawn at the size the library gives. Where a sheet prints none, such
  as for ceiling plates, brackets and the places of cells in a row, they get an
  everyday one. Nobody has compared them with photos of the products.
- The body of a light doesn't shade its own light in the quick picture and the
  light levels. Right beside a glowing ring, or exactly level with it, they can
  show up to half too much.
- Finishes are typical ones, not measured samples of a specific material. The
  small structure of cloth, plaster and wood was set by eye.
- The sky is a typical one over open land: trees and houses nearby aren't
  counted. It shows how a room feels through the day, but is no daylight study.
  Three of its formulas (light at dusk, light through glass at a slant, and the
  IES ones for partly cloudy and overcast skies) were written from memory,
  because the documents couldn't be opened.
- One floor at a time. Each room can have its own ceiling height, but no slope.
- Homes aren't linked to `.avsw` projects or their floor plans yet.
- Unity and Unreal ignore linear lights in `.glb` files; the Blender kit has a
  list of them. The kit was tried in Blender 5.3, the `.glb` in neither Unity nor
  Unreal.
- The finest textures, the small structure and moving flames are only in the
  studio, not in exported files.
- Tried in Chromium only, without a graphics card. Safari, Firefox, tablets and
  real graphics cards are untested.

Textures and furniture are from Poly Haven; see `public/studio/CREDITS.md`.
