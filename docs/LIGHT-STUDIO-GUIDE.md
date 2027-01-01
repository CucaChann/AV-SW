# Light Studio: how to use it

For everyone who designs or shows lighting with it. How it works inside, and
what its numbers can and can't be used for, is in
[LIGHT-STUDIO.md](LIGHT-STUDIO.md).

## Start from a floor plan

On the start screen, choose a file or drop it anywhere on the page. A plan can
also be dropped on a room that is open.

- **DXF**, or a **PDF saved straight from the drawing program**: best. Plans
  with solid black walls come out best of all.
- **A picture** (PNG, JPEG, WebP) or a scanned page in a PDF: works, with more
  to correct by hand.
- DWG, Revit and SketchUp files can't be read. Save them as DXF or PDF first.

The file stays on your computer.

1. **Page.** With more than one page, pick the floor you want.
2. **How large is it?** Compare the size shown with a dimension you know, such
   as the width of the building or of the marked door. Units in DXF files are
   often wrong. *Measure it yourself*: click one wall face, then the face of the
   wall across from it, and type the distance. A number on its own is taken as feet
   or inches, whichever is closer to what was measured; add ' or " to be sure.
   *Frame the plan* when the sheet shows more than one plan. A home can be up to
   656 ft (200 m) long.
3. **Correct it.** Go through *To check* on the side. A click on a line takes you
   there; fix it, delete it, or tick it off.
4. **Build in 3D.**

Things that help while correcting:

- Drag with *Delete* to wipe away leftovers. One undo brings all of them back.
- *Divide* splits an open kitchen and living room into two rooms. Each room gets
  its own dimmers.
- To draw a wall to the inch: *Wall*, click where it starts, point the way it
  goes, type the length, press Enter. Lengths run from the middle of a wall to
  the middle of the next. Hold Alt to place it freely.
- On a tablet, draw by taps and type the length in the panel afterwards.
- Doors that lead outdoors can open inward or outward.
- Keys: V select, W wall, L divide, D door, N window, P passage, M measure,
  X delete, F fit, arrows, Delete, Ctrl Z.

**Pictures of plans** need solid black or gray walls and enough sharpness: about
20 pixels per foot, 70 with hatched walls. Photograph them straight from above. A
plan held a little at an angle is made square.
Letters in pictures aren't read, so rooms come in as "Room 1", "Room 2"; click a
room to give it a name. What a room is for decides how it is lit and furnished.

What to look out for:

- Openings wider than about 20 feet can be missing. Draw the wall across, or put
  a passage in.
- Closet and pocket doors come in as open passages.
- Garage doors are known by their written size or by the name of the room. In a
  picture, click the opening and choose *Garage door*.
- Where a drawing shows walls as single lines, their thickness is a guess.
- Curved walls become short straight pieces.
- Layers that are switched off in the file aren't read.

The plan can be changed later: *Room*, then *Change walls, doors and windows*.

- What hangs on a wall or stands at it moves with that wall. Kitchens, closets and
  bookcases get shorter where they have to.
- Furniture keeps out of each other's way and out of doorways, and what belongs
  together goes together: a bed with its nightstands, an island with its stools and
  the lights over it. A message names what has no room any more.
- Taking a room out takes its furniture and lights with it, and a message says how
  many. Undo brings them back. A room that is joined to the next one keeps
  everything.
- *Turn* and *Fix the size* take furniture, lights, saved views and the compass
  along. Furniture keeps its size; only built-ins get longer or shorter.

## Furnish it

A plan comes in as empty rooms. *Furnish every room* puts in kitchens, baths,
beds, sofas, rugs, drapery, art and small things, room by room, and keeps doors,
windows and ways through clear.

- It goes by the room's name: "Primary bath", "Kitchen / dining" (gets both),
  "M.BR", "W.I.C.". For "Room 7", say what it is for in the list, or it stays
  empty.
- *Raise the ceilings of living rooms and the main bedroom* adds a cove for light.
- Garages, stairs and outdoor areas stay empty. So may a room with doors or glass
  on every wall, and a note says so.
- Rooms that are furnished already stay as they are, unless you choose something
  for them. Then the lights in and on the old furniture go with it. Keypads and
  other devices always stay.
- Everything placed is an ordinary piece: move it, change it or delete it. One
  undo takes all of it back. What stands on a table or a sideboard goes with it.

Furnish first and light afterward, or the other way round. Rooms without windows
are dark until they have lights, even by day.

## Start from a room

Seven furnished rooms and an empty one. Everything in them can be changed: size,
ceiling (flat, cove or floating), finishes, windows, millwork, furniture.

## Light it

**In one step.** *Light the rooms* (or *Light this room*) lays out recessed,
accent and linear light with the brands you choose, for one room or all of them.
It starts with DMF and QTL, and remembers what you chose last. It says what it
placed and why. A white, warm-dim, tunable or full-color source can be asked for;
where a brand has none, it says so. It takes each brand's plain lights first: round
ones that sit flush in the ceiling, and straight profiles with a flat lens. All of
them have a CRI of 90 or more, and warm dim starts at 3000 K. Lights keep clear of
speakers, detectors, sprinklers and other devices in the ceiling, and none go above
tall closets and bookcases. Washing a wall with light is a step of its own: click
the wall, or choose *Lay out a group* at a product.

The brands are Lutron's (Ketra, Rania, Lumaris, Orluna, Finiré), DMF, QTL, Lucifer,
PureEdge, Visual Comfort's (Element, Entra, Essence, Reflections, Verse), Delta Light,
Modular, WAC, CSL and Nora. [PRODUCT-LIBRARY.md](PRODUCT-LIBRARY.md) says what each
of them covers and what is still missing.

**By hand.**

- *Lights* (L): search the catalog, pick the version, color temperature and trim,
  and click to place. The list starts with the brands you chose last. A light with
  many versions lets you pick size, power and lens one by one. Lights snap to rows
  and to each other. Accent lights turn toward the nearest wall; drag the handle to
  aim them.
- *Pendants*: click the ceiling, or the table or island they hang over. They
  start about 3 ft above a table, else about 7 ft above the floor. Change that
  with *Lower edge above floor* or the *Height* handle. Long ones turn with
  *Turn*. Glowing rings and upright tubes come in the sizes their maker sells.
- *Rings in the ceiling* are placed with one click, too. Their size is the first
  thing to choose. They stay clear of walls and of the edges of a tray.
- *Lights with several cells in a row*, such as double trims and bars for a track,
  lie along the nearest wall. Turn them under *Aim* or *Direction*.
- *Wall lights* go where you click. *Step lights* go low on a wall or on the side
  of a stair, *in-ground lights* into the floor.
- *Screw-in lamps* such as Ketra's: choose the lamp and what it *Goes into*. Or
  place a table lamp, pendant or sconce and set its *Lamp*.
- *Swap product* puts another light in the place of the selected one.
- *Linear* (K): click a shelf, cove, cabinet, mirror or stair that has a place
  for it, or draw it freely on a surface.
- *Linear light on cables*: click where it starts, on the ceiling or on the table
  or island it hangs over, then where it ends. Set how low it hangs with the
  *Height* handle, *Lower edge above floor* or *Cable length*.
- The search in *Lights* finds linear light too, and the other way around.
- With a light selected, the panel shows how bright the middle of its beam is where
  it lands, how wide the beam is there and how far away that is. Over a table or an
  island it counts to that.
- Drop the maker's `.ies` file on the room to give the selected light its
  measured beam. It belongs to that one version of the light.

**Zones and scenes** (Z). A zone is one dimmer. Scenes set how bright each zone
is, and the white or color where the product can change it. Warm-dim lights get
warmer as they dim. A new light joins a zone it can be dimmed with.

## Day and night

The button with the time sets time, date, sky, place and the direction the
house faces. *Play the day* runs from morning to night. A scene can keep its own
time and sky: *Keep this time and sky for* that scene.

## Look at it

- *Orbit*, *Walk* and *Plan*. In a home, the first button over the picture takes
  you into any room or back to the whole floor. It reads *Whole floor*, or the name
  of the room you are in. Walls between you and the rooms are hidden, along with
  what hangs on them and the lights in it. *Plan* shows every piece.
- The room you are in gets its light first, then the others. Scenes and dimmers
  work all the while. Brightness and white balance follow you from room to room, as
  a camera's do.
- *Picture* is quick. *Ray traced* adds exact reflections, soft shadows and glass
  while the view stands still. It starts when the light of the whole home is ready,
  which can take minutes in a large one. If it ever stops with a message, choose it
  again.
- *Light levels* shows false color with a scale. *Meter* (M) reads single points,
  and the average at table height is shown for the room. Feet and footcandles or
  meters and lux: under *More*.
- *More* also has *Best picture*, *Balanced* and *Fast* for slower computers. The
  view stays where it is.

## Pictures

*Photo* takes this view, every saved view, every scene, or a whole day from
morning to night. *Ray traced* looks best and takes longest. Pictures can go on
one sheet, or two can be compared side by side.

## Schedules

*Schedules* has fixtures, linear light, power supplies, loads, devices, and a
list of things to check. All of them save as CSV, and print with Ctrl P (Cmd P
on a Mac) while the one you want is open.

- Every number has its source. *Read before ordering* notes come from the maker's
  sheet.
- *Spare capacity* is what power supplies keep in reserve.
- "At least" stands before a load when a light in it has no published watts.
- *Checks* lists what can't stay as it is: a light on a ceiling device or over a
  window, a channel made for drywall on a piece of wood, a piece that reaches past
  its wall or stands in the way of a door.
- An order code that says "package" is only the first part of the full code.

Confirm every product with its maker before you order. Nobody has checked the
product data against the makers' documents yet.

## Blender, Unity and Unreal

*Export* writes:

- **Blender scene**: a zip. Open the script inside in Blender's Scripting tab and
  run it. Every light arrives with its output, color and beam, every lighting
  scene and saved view is there, and F12 renders it.
- **3D file for Unity, Unreal and viewers**: one `.glb`. These programs ignore
  linear lights in it; the Blender zip has a list of them.
- **Room file**: to open again here, or to pass on.

## Keep your work

Rooms are kept in this browser, on this computer. *Save to a file* (Ctrl S)
makes a copy that can be moved or sent. A plan is saved once it is built in 3D,
not while you are still correcting it. It then stands under *Your rooms* on the
start screen.

## Keys

V select · L lights · K linear · F furnish · R room · Z zones and scenes ·
M meter · 1 to 9 scenes · P plan and back · W walk (then W A S D) · arrows move
1 in, with Shift 1 ft · Delete · Ctrl D duplicate · Ctrl Z undo · Ctrl S save ·
Esc stop placing
