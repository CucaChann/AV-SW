# Product Library (v1)

The product library holds manufacturer facts, the relationships between
products, and the deterministic rules that check designs. It is the source the
design checks, BOM and recommendations read from, so every value in it must be
traceable to a manufacturer document.

`docs/PRODUCT-DATABASE.md` lists the fields we eventually want. This document
describes what is implemented and how to add to it.

## Where it lives

| Path | What |
| --- | --- |
| `data/library/*.json` | Library data, one file per manufacturer (plus `manufacturers.json`) |
| `src/library/schema.ts` | Record shapes (zod), checked when files load |
| `src/library/specs.ts` | Spec keys, their types and units (controlled vocabulary) |
| `src/library/validate.ts` | Cross-record checks: references, units, sources, review rules |
| `src/library/rules/` | Deterministic rule engines, one per rule `kind` |
| `src/library/*.test.ts` | Tests; they also validate every file in `data/library/` |

Run `npm run validate:library` to check the data. CI runs it on every pull request.

**Why JSON files in git for now:** both AIs and people change the library through
pull requests. Changes show up as readable diffs, CI blocks bad data, and git keeps
the history. Later milestones load the same records into SQLite for the desktop
app (offline cache) and into the cloud catalog (V0.8). The schema carries over;
only the storage changes.

## Record types

| Record | Meaning | Example |
| --- | --- | --- |
| `manufacturers` | Who makes it | Lutron, DMF, Savant |
| `sources` | A page or document that facts come from, declared once | DMF "Next Generation Dimming" page |
| `ecosystems` | A control platform that products belong to | HomeWorks QSX |
| `families` | A product line; specs shared by every model | Palladiom keypads, DMF DRD2 |
| `products` | One orderable model, exactly as printed | (none yet; see "Next steps") |
| `photometry` | One light output a maker publishes for a family: beam, watts, color, lumens | Ketra D2R, 25° low glare, 1061 lm |
| `requirements` | What an item needs to work, and what satisfies it | Palladiom keypads need a HomeWorks QSX processor |
| `compatibility` | Whether two items work together, with conditions and the rules that must pass | DMF DRD2 on Lutron dimming, conditional |
| `alternatives` | What can stand in for an item, and the trade-offs | (none yet) |
| `rules` | Parameters for a deterministic check implemented in `src/library/rules/` | Dimmer LED derating, 50% |

Relationships point at items with a **selector**: any combination of
`manufacturerId`, `ecosystemId`, `familyId` and `productId`, where every field
given must match. That lets a relationship cover one model, a whole family, or
everything from a manufacturer.

### Light output (`photometry`)

A lighting family says how it mounts (`mounting`) and lists what every version
shares. Each output the maker publishes is its own `photometry` row, with the
numbers exactly as printed. What a sheet doesn't print is left out.

- `distribution` is the shape of the light: `spot` (a round beam of any width,
  including soft domes), `wall-wash`, `linear-diffuse`, `linear-optic` or `omni`.
- `colorMode` says how its color can change. Warm-dim and tunable rows name the
  range in `cctRangeK`, written from low to high ("1800-3000"). It must be one
  of the ranges the family lists.
- `lightLoss` is for lenses and extrusions whose sheet only prints the share of
  light they take. It names the bare product's row, and `lightOutput()` in
  `src/library/query.ts` works out the rest and says where the number came from.
- `measured` holds the real beam read from the maker's IES file: where it is
  brightest, and where it falls to half and to a tenth. That is enough to draw
  the light in 3D. `measured.source` names the file, so the numbers can be
  checked; `notes` says when a file fits the optic but not the exact output.
- **IES files are not stored here.** They belong to the makers. Families link to
  the maker's download (`photometricFiles`), and Light Studio can open a file
  you download yourself.
- A row that cites only a `photometric-file` source is a version the maker tested
  but doesn't print on the sheet.

### Size and shape of a light

Light Studio draws a light at the size its family lists. `physical.widthIn` is
the width that shows (also the diameter of a ring and the length of a hanging
bar) and `physical.heightIn` the height of the body. Pendants can also list
`physical.shadeSizesIn`, `physical.housingWidthIn` (the housing above a shade),
`physical.diffuserHeightIn` (a lower part that glows), `physical.cordStemIn` (a
stem at the end of the cable) and `physical.suspensionLengthsIn` (the cables and
stems they come with). Where a maker also cuts them to length,
`physical.longestCableIn` and `physical.longestStemIn` say how long. Without
those two, a stem counts as one that comes only in the lengths listed. A size
that is left out is drawn as an everyday one and never shown as if the maker had
printed it.

Most pendants and wall lights are drawn as cylinders. Others are recognized by
the label of their row:

| `mounting` | The label says | Drawn as |
| --- | --- | --- |
| `pendant` | "wide shade", with the word used in `physical.shadeSizesIn` | Cylinder with that shade |
| `pendant` | "ring" | Ring on three cables |
| `pendant` | "glass ball" or "glass globe" | Glass ball |
| `pendant` | Anything else, and the row has `lengthIn` | Bar on two cables that shines along its length |
| `wall` | "up and down" | Box with a lens at each end; round if the description says so |
| `wall` | "glass ball" or "glass globe" | Glass ball |
| `wall` | "opal glass" | Glowing panel in a frame |

"Up and down" on a wall light, and "half up and half down" on a ring, also mean
that half of the lumens go each way. A label with "square" makes the body square.

Some lights have several small light cells, or several lamps, in a row. For these
`physical.widthIn` is the long side and `physical.shortSideIn` the short one, and
`optics.cellCount` says how many there are. A bar for a track gives the length on
each row (`lengthIn`), and its own `cellCount` when a longer bar has more cells.
`optics.rotationDeg` tells lamps that turn in their frame from fixed cells, and
`physical.headDiameterIn` stands for separate heads on one plate. Cells that
nobody counted are drawn as close together as their size allows.

Light by the foot is drawn from end to end, unless it comes in one piece. A family
with `physical.ringDiametersIn` comes as rings, one version for each size: in the
ceiling when its mounting is `linear-recessed`, otherwise on cables. A pendant whose
description says "hangs upright" does that, as a ring or as a straight tube. The
lumens of a size are those of a foot times the feet of light in it. So are the
watts, unless the sheet sizes its power supplies by the feet of strip in each ring.
Those go in `linear.ringStripLengthsFt`, one for each diameter.

### Ordering, dimming and placing a version

A sheet says more about a light than its numbers. The fields below are optional.
Those with a `source` cite the page they were read on, like a spec does. A fact
on a family counts for all of its rows, and a row's own takes its place. Only
`orderingNotes` add up: the family's notes come first, then the row's.

| Field | Goes on | Holds |
| --- | --- | --- |
| `orderCode` | row | The code or pattern that orders this version, complete as printed |
| `packageCode` | row | The part of the code that names this output |
| `orderingNotes` | family, row | What a person has to know before ordering |
| `supply` | family, row | The power supply to order with it |
| `dimmingMethods` | row | The dimming this version takes |
| `outputByCct` | family, row | Lumens and CRI in other color temperatures |
| `notOfferedIn` | row | Light sources and color temperatures it isn't sold in |
| `wallWash` | family, row | Where to put a wall washer |
| `aiming` | row | `"fixed"` for a track light that can't be aimed |

**Order codes.** `orderCode` is for a code or pattern someone can order by, such
as `11460341`, Modular's number for one head in one color and beam. Many sheets
only print the parts of a code. Then the part that names this output goes in
`packageCode`, and `orderCode` stays empty. Schedules must never show a package as
an order code. Length rules find a linear light by its package, so a row can have
both. The name of an IES file is not an order code.

```json
"packageCode": "7WDC"
```

**Before ordering.** `orderingNotes` are for the person who orders. Each note is
one fact in plain words that says what to do or what won't work: "Order the
housing, the LED module and the trim; each has its own code", "LED load only,
driver not included", "Not dimmable". `"warning": true` is for a note that makes
the order useless when nobody reads it, such as the wrong voltage: it belongs
among the checks, not only in a footnote. Remarks about the numbers stay in
`notes`, and remarks for the person who checks the record in `review.notes`.

```json
"orderingNotes": [
  {
    "text": "220-240 V article, not for 120 V",
    "warning": true,
    "source": {
      "sourceId": "delta-light-boxy-r-web",
      "locator": "Product table, row 10746 9220 B-B",
      "excerpt": "Voltage 220-240V"
    }
  }
]
```

**Power supply.** `supply` is for a fixture that doesn't run from the line.
`text` says what to buy. `voltageV` is its output voltage, when the sheet prints
one. Write "sold separately" only if the sheet says so. Linear light doesn't need
this field: Light Studio plans its power supplies run by run.

```json
"supply": {
  "text": "48 V DC remote power supply, sold separately",
  "voltageV": 48,
  "source": {
    "sourceId": "pureedge-mtc48-2026",
    "locator": "p.1, Power supply and dimming",
    "excerpt": "POWER SUPPLY AND DIMMING (SOLD SEPARATELY) 2 x 96W 48VDC, Remote Power"
  }
}
```

**Dimming.** The family's `dimming.methods` lists everything its sheet offers.
Where all tunable versions take fewer, the family says so in its specs:

```json
"dimming.tunableMethods": {
  "value": ["dali-2"],
  "source": {
    "sourceId": "dmf-x-dl-v122425",
    "locator": "p. 2, footnote 8 (Tunable White)",
    "excerpt": "Only available in 1000 lm, DALI-2 dimming; Not available in Narrow Spot beam spread or with Hexcell Louvers. Not compatible with AWN option."
  }
}
```

`dimmingMethods` on a row counts for that row alone and replaces both lists.
`["non-dimming"]` is for a version that only switches on and off. Light Studio
puts a new light on a zone that its own version can dim on, and checks the zone's
control against the same list.

```json
"dimmingMethods": {
  "value": ["0-10v", "forward-phase", "reverse-phase"],
  "source": {
    "sourceId": "dmf-x-dl-v122425",
    "locator": "p. 2, footnote 11 (DALI-2)",
    "excerpt": "Only available in 1000 lm with Tunable White CCT, 1000 lm Warm Dim or 1250 lm with static CCT."
  }
}
```

**Other color temperatures.** `outputByCct` is the maker's table for static
white. Copy all of it, also the color temperature the row was measured at,
because the others are worked out from that one. `unit` is `factor` for a table
of multipliers, else `lm` or `lm/ft`.

```json
"lumensPerFt": 496,
"cctK": 3000,
"cri": 95,
"outputByCct": {
  "unit": "lm/ft",
  "values": [
    { "cctK": 2400, "value": 413, "cri": 90 },
    { "cctK": 2700, "value": 454, "cri": 95 },
    { "cctK": 3000, "value": 496, "cri": 95 },
    { "cctK": 3500, "value": 568, "cri": 85 },
    { "cctK": 4000, "value": 617, "cri": 85 }
  ],
  "source": {
    "sourceId": "pureedge-rvww2-2024",
    "locator": "p.2 lumen table, 7.5W columns",
    "excerpt": "7w (7.5 watts) … 24K 27K 30K 35K 40K … 413 454 496 568 617 … 90+ 95+ 95+ 85+ 85+"
  }
}
```

- The studio multiplies the row's lumens and candela by the table's value for
  the chosen color, divided by its value for the row's own color. With factors
  of 1 at 3000 K and 0.93 at 2700 K, 1061 lm become 987 lm.
- `cri` is the CRI in that color, if the table prints it. When a table has one
  column for 80 CRI and one for 90, enter each value with its `cri`. A row then
  reads the column of its own `cri`.
- A table on the family serves every static white row that was measured at one of
  its color temperatures.
- When one row stands for every color temperature, leave the color temperature
  out of its `label`. Light Studio ties a version called "24° beam, 3000K" to
  that color.
- Without a table the numbers stay as measured, and the schedules say at which
  color temperature that was.

**Not sold like that.** `notOfferedIn` names the light sources (`colorModes`) and
color temperatures (`cctK`) that the family comes in, but not with this optic or
output.

```json
"notOfferedIn": {
  "colorModes": ["warm-dim", "tunable-white"],
  "source": {
    "sourceId": "visual-comfort-el3-fixed-sheet",
    "locator": "p.2, footnote 5",
    "excerpt": "10° optic has a unique LED module not available with warm dim or tunable white."
  }
}
```

It matters most for a light source that has no row yet. Light Studio still offers
every range in `led.warmDimRangesK` and `led.tunableRangesK`. It borrows the beam
and lumens of the closest rows and says that the library has no output for that
light source yet. It never borrows an order code, a CRI or a row's ordering
notes, and it leaves out the rows whose `notOfferedIn` names the light source.
As soon as the range has a row of its own, only its own rows are offered.

**Wall washers.** `wallWash` is the layout the sheet recommends: `setbackIn` from
the wall, `spacingIn` from center to center, and `tiltDeg` toward the wall. Enter
the ones that are printed. "Wash the wall" uses all three, and a wall washer
placed by hand starts at the printed tilt. Without a printed distance, the
studio's general rule counts: as far apart as from the wall, starting at 36 in.

```json
"wallWash": {
  "setbackIn": 36,
  "spacingIn": 36,
  "tiltDeg": 15,
  "source": {
    "sourceId": "lucifer-ctm2-ww-2025",
    "locator": "p.5, Spacing and tilt",
    "excerpt": "Recommended fixture spacing is 36” on center with 36” setback from wall plane with 15° tilt."
  }
}
```

**Track lights that don't aim.** Light Studio lets every track light tilt unless
its row says that it is fixed.

```json
"aiming": "fixed"
```

The validator also refuses facts that can't be right, such as a table without the
row's own color temperature, a wall-wash layout on another kind of light, or a
row that rules out its own light source.

### Conventions for entering lights

- **One family** is one body on one mounting. The same head on track and on a
  ceiling plate makes two families.
- **Mounting:** lights that hang from 48 V track are `pendant`, and
  half-recessed ones `recessed-ceiling`.
- **Zoom heads** get two rows, one for each printed end.
- **White that is switched on the light** and has a single lumen value gets no
  `cctK`, and a note that says so.
- **Plates and glasses** that change the output get a row each.
- **Light up and down:** the lumens are those of the whole light.
- **Sizes:** for an in-ground light the visible face, for a step light its plate,
  for a pendant the body without its cable. Depth has no key yet; it goes in
  `notes`.
- **No printed beam:** the row may stand, with a note. Light Studio then shows a
  wide, even beam, or light falling to the floor for a step light. A step light
  that glows needs the word "opal" in its description.
- **Locators** start with the page. What was read from a drawing or a picture
  says "(read by eye)" and has no excerpt.
- **Light sold by the foot** has no `supply`, even when it hangs. An ordering note
  says that its power supply is bought separately. Rings and upright tubes are
  counted by the piece, so they have one where it isn't part of them.
- **Words count.** An automatic layout starts with plain lights. It keeps those for
  later whose name, description or label says, for example, "remodel", "pinhole",
  "half-recessed", "for sloped ceilings", "flexible", "mud-in", "plaster-in" or
  "black louver". A linear light that is made for grazing should say so. The words
  are in `src/studio/catalog/roles.ts`.

## Data rules

1. **Every value has a source.** Specs are `{ value, unit, source }`, and every
   record has a `source`. A `sourceRef` names a declared source and can add a
   `locator` (page, table, section) and an `excerpt`.
2. **Excerpts are verbatim.** Copy text exactly from the source, or leave
   `excerpt` out. Never paraphrase inside `excerpt`.
3. **No invented values.** If a value isn't in a source you have read, leave it
   out and say so in `review.notes`. An empty field is correct; a guessed one is
   a defect.
4. **Specs use registered keys.** Keys, types, units and allowed values come from
   `src/library/specs.ts`. To add one, add it there in the same pull request.
5. **Every record is `proposed` or `verified`.**
   - `proposed`: entered by an AI or a person, not yet checked against the source.
   - `verified`: a person checked every value against the cited source.
     `verifiedBy` must be a person (the validator rejects AI agent names), and
     every source the record cites needs an `accessedOn` date.
6. **No dealer pricing or dealer-portal documents** without confirming the dealer
   agreement allows it. Rep price lists go under `price-list` sources.
7. **No client information.** Project quotes and client documents never go in
   `data/library/`; this repository is public.

## Review workflow

```
AI or person reads a spec sheet
  → adds records with status "proposed" on its own branch
  → opens a pull request (CI validates the data)
  → a person opens each cited source and checks every value
  → sets the source's accessedOn, sets review to "verified"
     with verifiedBy / verifiedOn, and merges
```

The app and rules engines can read `proposed` data, but results built on it are
marked unverified (see below) and must not be issued as final.

## How rules use the data

Rules own compatibility and capacity decisions; AI text never overrides them.
Each rule `kind` has an engine in `src/library/rules/` that takes library records
and returns a result with:

- the numbers (capacity, load, max units, pass/fail),
- an explanation a designer can read,
- the source references it relied on, and
- `verified: true` only if the rule and every record it read are verified.

## Worked example: DMF DRD2 on a Lutron dimmer

Data (`data/library/dmf.json`):

- Compatibility `dmf-drd2-with-lutron-dimming`: DRD2 works with Lutron dimming,
  **conditionally**. It must pass rule `dmf-dimmer-led-derating`, and the specific
  dimmer should be confirmed against DMF's compatibility documentation.
- Rule `dmf-dimmer-led-derating` (kind `dimmer-led-capacity`): a dimmer with no
  published LED rating is held to `0.5` × its rated load.

Engine (`src/library/rules/dimmerLedCapacity.ts`), for a dimmer rated 600 W
(incandescent) with no LED rating, driving modules drawing 12.5 W each:

```
capacity  = 600 W × 0.5 = 300 W        (basis: derated-incandescent-rating)
max units = floor(300 / 12.5) = 24
24 modules → 300.0 W  ✓ within capacity
25 modules → 312.5 W  ✗ over capacity
```

If the dimmer publishes an LED rating (for example 250 W), the engine uses that
rating instead and does not derate. If either the rating or the module wattage is
missing, the result is "cannot check", not a guess.

The 600 W dimmer and 12.5 W module above are **test inputs**
(`src/library/rules/dimmerLedCapacity.test.ts`), not library records. Real models
get added with their spec-sheet sources.

## Current state of the data

Everything in `data/library/` is `proposed` and needs a person to verify it.

**Lighting, proposed by Claude in December 2026 and January 2027** from the makers'
public sheets, pages and IES files: 616 product families with 7,537 light outputs
from 1,892 sources. The first 578 outputs were read once. Of those added later,
a second reader compared nearly all with their documents; only the rows that this
second reader added were read once.

| File | Families | Light outputs | With a measured beam | Covers |
| --- | --- | --- | --- | --- |
| `lutron.json` | 31 | 385 | 62 | Ketra D2, D2R, D3, D4R, G2, LS0 Lightbar Slim, lamps and track heads; Rania D2, D2R, lamps and tape; Lumaris tape and downlight; Orluna DE1, DE2, CE1, CE2 and PE1; Finiré Prime and Finiré 3 in |
| `dmf.json` | 50 | 803 | 803 | True 1; X, M, H, S and C Series; M Series Multiples, Non-IC and Classic; cylinders, shade pendants and coastal lights; 0.5 in Concealed Linear |
| `qtl.json` | 88 | 2,110 | 2,094 | MICRO 5, ESSENTIALS, VERS (also suspended), BOOM, OPTI, PERI, QUOVA, POSH, Q-CAP, Q-WAY and LUCY; LED strips in static white, warm dim and tunable white; two power supplies |
| `lucifer.json` | 64 | 1,373 | 1,311 | Atomos Renew, 0, 1 and 2 Series, Fraxion and High Flux; cylinders, Squilinder, Stellr and Stellaris; monopoints, track heads, sconces and step lights |
| `pureedge.json` | 81 | 917 | 520 | TruLine, TruCirque, Reveal, Verge, Veil, Luca, Cirrus, Nova, Zipp, Pipeline, Tie Stix, Glide, Solina and Flow Pipe; light channels and strips, indoors and outdoors; MicroTrack 48V, T24 track and Vanishing Point heads |
| `visual-comfort.json` | 49 | 750 | 572 | ELEMENT 1 to 4 in, Point, Rail and Track; ENTRA and ENCL 2 and 3 in with their cylinders; REFLECTIONS, VERSE, Exo pendants and the Tellium head |
| `delta-light.json` | 122 | 416 | 14 | Recessed lights (Artuur, Carree, Deep Ringo, Entero, iMax, Nime, Mini Reo, Partou, Haloscan, Dot.com, Minigrid, Microgrid, Spy); ceiling, track and pendant lights; rings; wall, step and in-ground lights, many for outdoors |
| `modular.json` | 34 | 290 | none | Smart Kup, Lotis and Cake; Nyto, Minude and Medard; Extruded Stripped; Pista 48V; Duell and Trapz wall lights |
| `wac.json` | 86 | 375 | none | FQ, Aether, Ocularc, Volta, Pop-In, Ion and Lotos; Tube and Cube; track heads and monopoints; step, in-ground, deck and hardscape lights; under-cabinet strip |
| `csl.json` | 6 | 76 | none | ECO 3 in and Forme 3 in |
| `nora.json` | 5 | 42 | none | Iolite 1, 2 and 4 in |

A measured beam comes from the maker's IES file. All other rows have the beam
angle and candela that the sheet prints.

What to know when checking them:

- Excerpts were compared word for word with the downloaded documents. Numbers
  from drawings and from tables that are pictures were read by eye. Their
  locator says "(read by eye)" or "(image)"; most of them are QTL's.
- Lutron labels its Ketra, Rania and Orluna beam tables as simulated. Its tape
  and Lightbar files are simulations, too.
- Lucifer prints lumens with the soft focus lens. Its narrow optics measure wider
  than their names: a 15° optic mostly 17 to 26°.
- QTL's lumens are for the satin finish. Warm dim and tunable white are one
  two-white strip there; the power supply decides which of the two it is.
- Visual Comfort's 48 V heads print one lumen value for each beam and no watts.
- Delta Light values are only in where its US page and its international table
  say the same. Article numbers in the notes are international ones, not US
  order codes.
- Modular has one US article number for every finish, color and beam. The links
  to its IES files come from its product pages. Their server wasn't reachable, so
  nobody has opened them.
- WAC, CSL and Nora were read from a dealer's copies of their sheets, because
  the makers' own sites weren't reachable. Some are old: the WAC Volta sheets are
  from 2017 to 2019.
- **USAI is missing on purpose.** Its site refuses automated reading, so its
  sheets need a person to download them.

**Doubts to settle with the maker first.** Every record lists its own in
`review.notes`; these would change an order or a design:

- *Lucifer:* the listing of Cylinder 1, 2 and 3 on cable or stem says wet
  locations, the order table sells dry and damp only.
- *PureEdge:* the watts of the High Output Strip, Solina 360, the warm dim Lazer
  Strip and the brightest Flex Neon don't agree with their own lumens per watt.
  Ask before sizing a power supply.
- *QTL:* LUCY is announced as coming soon and has no order codes. Order codes of
  other lines were put together from the order tables. For profiles filled with
  polyurethane, and for VERS-DROP at 3.0 W/ft, the sheet and the test report are
  up to 50% apart; the rows have the tested value. Limits for hot places are only
  in where they are 105 °F or lower.
- *DMF:* the 950 lm setting of the H Series may be about 5% too bright here.
- *Delta Light:* Backspace II is printed as 35 and as 335 mm; the lumens of
  Spy 66 Clip at 28.8 W and of Artuur S at 2700 K don't fit the rest.
- *WAC:* 855 lm at 3500 K for the square Aether 3.5 in wall wash looks like a
  misprint.
- *CSL:* the 10° optic of ECO measures about 20°, and the sheet doesn't say which
  optic belongs to its wall wash.
- *Nora:* the Iolite 4 in gimbal is rated for wet places in 2018 and for damp
  ones in 2025.

**Left out**, because the sheets print no lumens or no beam, contradict
themselves, or don't fit the schema yet:

- Lights whose color changes (RGB, RGBW), garden lights on stakes, bollards, and
  fixtures with two different beams or with several lights in one frame.
- Delta Light's profiles made to measure, and most decorative lights that take a
  lamp.
- QTL's FLEX lines, whose sheets contradict their tests, and SLIM-FLAT and
  LATO-ENCAPSULATED, which have no test.
- ELEMENT 4 in Pro fixed, ENCL 4 in and the ENTRA 3 in wall wash cylinder:
  their pages print rounded names such as "1400 LMS", not lumens.
- WAC's tape and its up-and-down cylinders, and CSL and Nora lines other than
  those above.

**Earlier records:**

- **Lutron controls:** the HomeWorks QSX ecosystem, families for processors,
  Palladiom keypads and Sivoia QS shades, and one requirement (Palladiom needs a
  HomeWorks QSX processor). No model numbers or numeric specs yet.
- **DMF DRD2:** conditional compatibility with Lutron and Savant dimming, and the
  50% derating rule. These claims were captured in a claude.ai research session;
  nobody has read the page directly since.
- **QTL power supplies, proposed by ChatGPT:** QZ-PRO-PH/0-10V and QZ-ND, with
  rules for output grouping and voltage-drop targets, plus the first KURV and
  VERS-FLUSH ordering rules. Claude added light output and specs to those two
  families without changing ChatGPT's values.

## Next steps

1. Verify the records against their sources and flip them to `verified`, starting
   with the families you specify most.
2. Add Lutron control models (processors, Palladiom keypads, Sivoia QS, and the
   dimmers/modules that drive lighting loads), with `dimming.*` ratings from spec
   sheets.
3. Add USAI from sheets and IES files a person downloads, and the IES files of
   Modular, Delta Light, WAC, CSL and Nora in place of their printed angles.
4. Make Savant a full ecosystem (it currently exists only as a manufacturer).
5. Make room in the schema for what doesn't fit: light in color (QTL's RGB and
   RGBW strips, the last part of the legacy catalog in `src/lib/qtlCatalog.ts`),
   two beams or several lights in one fixture, bollards and lights on stakes, and
   the share of light that goes up.
6. Wire QTL Studio to the library rule engines after the floor-plan/QTL bridge
   lands, so UI code no longer performs product-capacity math.
7. Show library records and rule results in the Library & Validation view.
8. Publish a JSON Schema generated from `schema.ts`, so editors validate data as
   it's typed.
