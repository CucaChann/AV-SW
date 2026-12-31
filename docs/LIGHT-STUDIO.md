# Light Studio

A 3D lighting design program that runs in a web browser. It shows a room with
real fixtures in it, calculates the light they give, and turns the design into
schedules, power supplies and files for Blender, Unity and Unreal.

It needs no floor plan. Start from a furnished room or an empty one, set the
size, and place lights.

## Open it

| How | Command or place |
| --- | --- |
| While developing | `npm run dev`, then `http://localhost:5173/studio.html` |
| In the desktop app | **Light Studio (3D)** under Project Tools |
| As a website | `npm run build:site` writes `dist-site/`: plain files for any web host |
| On GitHub Pages | Turn on Pages (Settings, Pages, Source: GitHub Actions), then run the **Light Studio website** action |

Rooms are kept in the browser they were made in, and can be saved to a
`.studio.json` file. Nothing is sent anywhere.

## What it does

- **Rooms.** Seven furnished starter rooms and an empty one. Size, ceiling
  (flat, cove or floating), finishes, windows, millwork, kitchens, baths and
  furniture can all be changed. Shelves, coves, cabinets, mirrors and stairs
  have places for linear light built in.
- **Lights.** Search the catalog, pick the version, color temperature and
  finish, and click to place. Lights snap to rows and to each other. Accent
  lights aim where you click. Linear light follows the millwork or is drawn
  freely. Drop an `.ies` file on the room to give the selected light the
  maker's measured beam.
- **Light this room.** Lays out general, accent, wall-wash and linear light in
  one step, using the brands you choose.
- **Zones and scenes.** Each zone is one dimmer. Scenes set the level, and the
  white or color where the product allows it. Warm-dim products get warmer as
  they dim.
- **Light levels.** False color with a scale, a meter for single points, and
  the average at table height, in footcandles or lux.
- **Schedules and checks.** Fixture schedule, linear schedule with the columns
  QTL orders use, power supplies with output groups and voltage drop, loads per
  zone, and a list of problems. All save as CSV.
- **Export.** A zip for Blender with every light at its real output, color and
  beam; one `.glb` file for Unity, Unreal and viewers; pictures up to 4K.

## How the light is calculated

1. Every product version becomes a candela table (`src/studio/photometry/`).
   It comes from an IES file you load, or it is rebuilt from the beam angle,
   center candela and lumens in the product library.
2. Direct light is worked out at every point of the room with shadow rays, then
   it bounces between surfaces (`src/studio/light/`). This runs in web workers.
3. Each zone is kept separately, so dimming, scenes and colors change at once
   without calculating again.
4. The picture uses the same numbers as the light levels
   (`src/studio/engine/`).

Good for comparing options and showing a client. For code compliance or a sealed
drawing, a lighting professional should check it in dedicated software.

## Code

| Folder in `src/studio/` | Contents |
| --- | --- |
| `model/` | The room document, its schema, edits, undo and the starter rooms |
| `catalog/` | Turns the product library into fixtures that can be placed |
| `photometry/`, `light/` | Beams, color and the light calculation |
| `scene/` | Geometry of rooms, millwork and furniture |
| `engine/` | Drawing with three.js, cameras and the mouse tools |
| `layout/` | Automatic layouts, spacing and aiming |
| `report/` | Schedules, power supplies, loads and checks |
| `export/` | glTF, IES and the Blender kit |
| `ui/` | The interface |

Product facts are only read from `data/library/`. `report/` uses the same rule
engines as QTL Studio (`src/library/rules/`).

## Adding a brand

Add its products to `data/library/` with sources, as described in
`docs/PRODUCT-LIBRARY.md`. A family needs photometry rows: lumens, watts and
beam angle for each version. It then shows up in the studio by itself.

Some makers don't allow automated access to their site. Download their spec
sheets and IES files yourself. Until then, place a generic light and load the
IES file on it.

## Limits

- Product data is `proposed` until a person has compared it with the maker's
  documents. The studio says so on every product and schedule.
- Beams rebuilt from published numbers are close in the middle and less certain
  at the edges. Load the IES file where that matters.
- Finishes are typical ones, not measured samples of a specific material.
- One rectangular room at a time. Rooms aren't linked to `.avsw` projects or
  their floor plans yet.
- Unity and Unreal ignore linear lights in `.glb` files; the kit has a list of
  them.

Textures and furniture are from Poly Haven; see `public/studio/CREDITS.md`.
