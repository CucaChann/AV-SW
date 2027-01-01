# Roadmap

## V0.0 — Hybrid desktop foundation — current
- Migrate the UI from Next.js to React + Vite
- Add Tauri desktop shell
- Keep browser development mode
- Add native Windows PDF selection
- Add local SQLite foundation
- Preserve PDF pan/zoom/page navigation
- Define local/cloud storage boundary

## V0.1 — Drawing intelligence and real local project workflow
- PDF + DXF import
- DXF layer/entity analysis
- DXF room-label detection
- First-draft recommendation generation
- Interactive system workspaces (Lighting, Lutron, QTL, Shades, Network, Audio, Video, Infrastructure)
- Preliminary BOM generation from drawing analysis and design rules
- Retrofit / Upgrade mode with Add / Replace / Reuse / Verify scope
- Editable existing-conditions survey
- Survey-aware retrofit delta BOM
- BOM CSV export
- DWG import planned after DXF pipeline stabilizes
- New Project (done: `.avsw` project files)
- Open Project (done)
- Recent Projects (done)
- Local project metadata in SQLite
- Import/reference floorplan
- Autosave project state (done: recovery copy of the open project)
- Reopen project after application restart (done)
- Manual scale calibration (done: calibrate from a known dimension or pick an architectural scale; DXF uses its own units)
- Project/revision selector

## V0.2 — Editable design layer
- Design overlay (done: SVG over the drawing; React-Konva not needed so far)
- Layer selector (done: eight design layers, each can be hidden or locked)
- Device library (started: generic device types per layer; product models come from the library)
- Place/move/rotate/delete symbols (done, with undo/redo)
- Device properties (done: tag, room, brand, model, notes, cable type and count)
- Manual room assignment (done: pre-filled from the nearest DXF room label)
- Persist design objects (done: saved in the `.avsw` project file)

## V0.3 — Structured design data
- Product library (v1 schema, validator and review workflow started; see `docs/PRODUCT-LIBRARY.md`)
- Product-to-symbol relationships
- Automatic schedules (started: device schedule from the plan)
- BOM generation (started: placed devices replace preliminary lines)
- Cable/drop schedule (started: cable runs drawn on the plan, with allowances)
- QTL run length and wattage calculation (started: plan lines become QTL runs; catalog length limits and split suggestion)
- Basic compatibility validation

## Light Studio: lighting design in 3D (started; see `docs/LIGHT-STUDIO.md`)
- Rooms with millwork, furniture and realistic finishes (done)
- Whole floors from a DXF, PDF or picture of a plan, corrected by hand (done; needs trying on real drawings)
- Calculated light from product photometry or IES files, zones and scenes (done)
- Daylight, dusk and night by place, date and time; ray-traced pictures (done)
- Schedules, power supplies and checks from the 3D design (done)
- Blender and `.glb` export (done), website build (done)
- Verify the lighting product data with the makers' documents (needs a person)
- Several floors in one home, with stairs between them
- Shades that follow scenes and daylight
- Rooms saved inside `.avsw` projects, with their lights in the project BOM
- Keypads and processors for the zones of a room

## V0.4 — Design assistance
- Room recognition assistance
- Lighting recommendations
- UniFi AP candidate placement
- Speaker recommendations
- Lutron control recommendations
- QTL run recommendations

## V0.5 — Design Check
- Missing power/data/wiring checks
- PoE budget checks
- Amplification checks
- Lutron load/control checks
- QTL driver checks
- Coordination conflicts

## V0.6 — Revision intelligence
- Drawing revision comparison
- Quote/BOM mismatch detection
- Stale vendor quote warnings
- TBD/approval tracking

## V0.7 — Vendor quote ingestion
- Parse Lutron/QTL/Leon/other vendor quote PDFs
- Match vendor line items to design objects
- Flag mismatches

## V0.8 — Cloud product knowledge
- Shared manufacturer catalog
- Product/document versioning
- On-demand document download
- Pin for offline
- Make project available offline
- Optional project backup/sync

## V1.0
Professional desktop-first design, coordination, validation, scheduling, and quoting platform.
