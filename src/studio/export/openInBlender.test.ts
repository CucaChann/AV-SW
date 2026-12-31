/**
 * Runs parts of open_in_blender.py in plain Python, with a stand-in for
 * Blender. Skipped where Python isn't installed.
 */
import { spawnSync } from "node:child_process";
import { describe, expect, it } from "vitest";
import EXTERIOR from "../engine/exterior.ts?raw";
import OPEN_IN_BLENDER from "./open_in_blender.py?raw";

const python = ["python3", "python"].find((name) => spawnSync(name, ["-c", "import json"]).status === 0);

const STAND_IN = `
import json, sys, types
from types import SimpleNamespace as Thing

class Scene(dict):
    """Blender's scenes have settings and keep extra values like a dictionary."""
    def __init__(self, cycles=True):
        self.render = Thing(resolution_x=0, resolution_y=0)
        if cycles:
            self.cycles = Thing(samples=0)

given = json.load(sys.stdin)
bpy = types.ModuleType("bpy")
mathutils = types.ModuleType("mathutils")
mathutils.Matrix = mathutils.Vector = tuple
sys.modules.update(bpy=bpy, mathutils=mathutils)
kit = {"__name__": "kit"}
exec(compile(given["script"], "open_in_blender.py", "exec"), kit)
result = None
`;

/** Runs Python lines after the script has been read; what they put in \`result\` comes back. */
function run<T>(lines: string, options: { script?: string; values?: unknown } = {}): T {
  const { script = OPEN_IN_BLENDER, values = null } = options;
  const { status, stdout, stderr } = spawnSync(python ?? "python3", ["-c", `${STAND_IN}\n${lines}\nprint(json.dumps(result))`], {
    input: JSON.stringify({ script, values }),
    encoding: "utf8",
    env: { ...process.env, PYTHONIOENCODING: "utf-8", PYTHONUTF8: "1" },
  });
  if (status !== 0) throw new Error(stderr);
  return JSON.parse(stdout) as T;
}

describe.skipIf(!python)("open_in_blender.py in plain Python", () => {
  it("takes Windows folders and names as they are", () => {
    const wanted = { FOLDER: "C:\\Users\\new\\temp\\kit", VIEW: "Bar \\ north", LIGHTING_SCENE: "100% {warm}" };
    const script = Object.entries(wanted).reduce((text, [name, value]) => {
      expect(text).toContain(`\n${name} = r""`);
      return text.replace(`\n${name} = r""`, () => `\n${name} = r"${value}"`);
    }, OPEN_IN_BLENDER);
    expect(run(`result = {name: kit[name] for name in ("FOLDER", "VIEW", "LIGHTING_SCENE")}`, { script })).toEqual(wanted);
  });

  it("finds scenes and views by name, whatever the capitals and quotes", () => {
    const names = ['Say "hi" \\ later', "evening", "Evening", "Tom\u2019s desk", "\u591c"];
    const wanted: Array<[string, string | null]> = [
      ["Evening", "Evening"],
      ["EVENING ", "evening"],
      ["say hi \\ later", 'Say "hi" \\ later'],
      ["Tom's desk", "Tom\u2019s desk"],
      ["Toms desk", "Tom\u2019s desk"],
      ["\u591c", "\u591c"],
      ["Morning", null],
    ];
    const [found, notes] = run<[Array<string | null>, string[]]>(
      `items = [{"name": name} for name in given["values"]["names"]]
found = [kit["by_name"](items, name, "view") for name in given["values"]["asked"]]
result = [[item and item["name"] for item in found], kit["notes"]]`,
      { values: { names, asked: wanted.map(([asked]) => asked) } },
    );
    expect(found).toEqual(wanted.map(([, name]) => name));
    expect(notes).toEqual([`There is no view called "Morning". You can use: ${names.join(", ")}.`]);
  });

  it("applies new samples and width on the next run and keeps what was changed in Blender", () => {
    const runs = run<number[][]>(`
scene, data, result = Scene(), {"camera": {"aspect": 1.6}}, []
def go(samples, width):
    kit.update(SAMPLES=samples, WIDTH=width)
    kit["set_quality"](scene, data)
    result.append([scene.cycles.samples, scene.render.resolution_x, scene.render.resolution_y])
go(256, 1920)
go(64, 1000)
scene.cycles.samples, scene.render.resolution_x = 777, 1234
go(64, 1000)
go(128, 1000)
# A Blender without Cycles has no samples to set.
kit["set_quality"](Scene(cycles=False), data)`);
    expect(runs).toEqual([[256, 1920, 1200], [64, 1000, 624], [777, 1234, 624], [128, 1234, 624]]);
  });

  it("goes from one lighting scene to another as the app would", () => {
    const scenes = [{ active: true, exposureGuess: 0.02 }, { active: false, exposureGuess: 0.05 }];
    const gains = run<number[]>(
      `data = {"scenes": given["values"], "exposure": {"fromApp": 0.013, "stops": 1}}
result = [kit["picture_gain"](None, data, lighting) for lighting in data["scenes"]]`,
      { values: scenes },
    );
    expect(gains[0]).toBeCloseTo(0.013, 9);
    expect(gains[1]).toBeCloseTo(0.0325, 9);
  });

  it("says so when nothing but the moon gives light", () => {
    const lit = run<boolean[]>(`
class Ob(dict):
    def __init__(self, energy, **values):
        super().__init__(values)
        self.type, self.data = "LIGHT", Thing(energy=energy)
dusk, moon, off, on = Ob(0.3, studio_daylight="sky", lux=80.0), Ob(0.001, studio_daylight="sky", lux=0.2), Ob(0), Ob(20)
body = Thing(type="MESH")
rooms = [[body, dusk], [body, moon], [body, moon, off], [body, moon, on], [body]]
result = [kit["is_lit"](Thing(objects=objects)) for objects in rooms]`);
    expect(lit).toEqual([true, false, false, true, false]);
  });

  it("sets the sun and every window to the time of a lighting scene", () => {
    const window = (lux: number[]) => Object.fromEntries(["ground", "low", "high"].map((band, i) => [band, { lux: lux[i], color: [0.5 + i, 1, 1.5] }]));
    const day = { windows: { "window/1": window([100, 200, 700]) }, sun: { axis: [0, -0.6, 0.8], lux: 6830, color: [1.2, 1, 0.6] } };
    const night = { windows: { "window/1": window([0, 0, 0]) }, sun: null };
    const made = run<Array<[number, number[], number[], number, number, number]>>(`
class Ob(dict):
    def __init__(self, light, **values):
        super().__init__(values)
        self.type, self.data = "LIGHT", light
        self.matrix_world = Thing(translation=Thing(copy=lambda: (0, 0, 3)))
names = [part + ", " + band for band in ("ground", "low", "high") for part in ("Share", "Color")]
tree = Thing(nodes={name: Thing(outputs=[Thing(default_value=None)]) for name in names})
sky = Ob(Thing(energy=0, size=2.0, size_y=1.5, color=None, node_tree=tree), studio_daylight="sky", studio_window="window/1")
sun = Ob(Thing(energy=0, color=None), studio_daylight="sun")
kit["aimed"] = lambda axis, across, position: Thing(translation=Thing(copy=lambda: position), axis=axis)
result = []
for engine in ("CYCLES", "BLENDER_EEVEE"):
    scene = Thing(objects=[sky, sun], render=Thing(engine=engine))
    for lighting in given["values"]:
        kit["set_daylight"](scene, lighting)
        shares = [tree.nodes["Share, " + band].outputs[0].default_value for band in ("ground", "low", "high")]
        result.append([sky.data.energy, sky.data.color, shares, sky["lux"], sun.data.energy, sun["lux"]])`, { values: [day, night] });
    const watts = (1000 * 2 * 1.5) / 683;
    expect(made[0][0]).toBeCloseTo(watts, 9);
    expect(made[0].slice(1)).toEqual([[1, 1, 1], [0.1, 0.2, 0.7], 1000, 10, 6830]);
    expect(made[1]).toEqual([0, [1, 1, 1], [0, 0, 0], 0, 0, 0]);
    // Eevee doesn't know nodes in lamps, so the lamp itself has the color of all parts together.
    made[2][1].forEach((value, k) => expect(value).toBeCloseTo([0.5 * 0.1 + 1.5 * 0.2 + 2.5 * 0.7, 1, 1.5][k], 9));
  });

  it("shows the view outside as bright as the app does", () => {
    const [, bright, dark, equal] = /BRIGHT_BALANCE = ([\d.]+);\nconst DARK_BALANCE = ([\d.]+);\nconst EQUAL = ([\d.]+);/.exec(EXTERIOR)!.map(Number);
    const pairs = [[9000, 0.0005], [20, 0.02], [0.03, 0.4], [0, 0.02]];
    const shown = run<number[]>(`result = [kit["shown_outside"](white, gain) for white, gain in given["values"]]`, { values: pairs });
    pairs.forEach(([white, gain], i) => {
      const real = Math.max(1e-9, white * gain) / 0.45;
      expect(shown[i] / (equal * 0.45 * real ** (real > 1 ? bright : dark))).toBeCloseTo(1, 9);
    });
  });

  it("makes up a plain view when there is no picture", () => {
    const part = (lux: number, color: number[]) => ({ lux, color });
    const windows = { "window/1": { ground: part(100, [1, 1, 1]), low: part(100, [0.4, 1, 2.8]), high: part(100, [0.4, 1, 2.8]) } };
    const [view, none] = run<Array<{ file: string; white: number; color: number[] }>>(
      `data = {"windowBrightness": {"ground": 1, "low": 1, "high": 1}}
result = [kit["plain_view"](data, {"windows": windows}) for windows in given["values"]]`,
      { values: [windows, {}] },
    );
    // Nine tenths of the light outside is shown, in its own color.
    expect(view.white).toBeCloseTo(180, 0);
    expect(view.color[2]).toBeGreaterThan(view.color[0]);
    expect(none).toEqual({ file: "", white: 0, color: [0, 0, 0] });
  });

  it("closes the ceiling above recessed fixtures for the sun only", () => {
    const [blockers, state, corners] = run<[Array<string | null>, string, number[][]]>(`
class Group:
    def __init__(self, name):
        self.name, self.collection_objects = name, []
        self.objects = Thing(link=lambda ob: self.collection_objects.append(Thing(light_linking=Thing(link_state="INCLUDE"), ob=ob)))
class Mesh:
    def from_pydata(self, corners, edges, faces):
        self.corners = corners
bpy.data = Thing(
    meshes=Thing(new=lambda name: Mesh()),
    objects=Thing(new=lambda name, mesh: Thing(name=name, data=mesh)),
    collections=Thing(new=Group),
)
def lamp(kind, own=None):
    return Thing(type="LIGHT", data=Thing(type=kind), light_linking=Thing(blocker_collection=own and Group(own)))
lamps = [lamp("SPOT"), lamp("AREA"), lamp("POINT", "P1 parts"), lamp("SUN")]
daylight = Group("Daylight")
scene = Thing(objects=lamps + [Thing(type="MESH")])
kit["close_openings"](scene, daylight, [{"opening": {"center": [1, 2.7, -3], "radius": 0.04}}, {"opening": None}])
[lids] = daylight.collection_objects
[ignored] = lamps[0].light_linking.blocker_collection.collection_objects
assert ignored.ob is lids.ob
lists = [ob.light_linking.blocker_collection for ob in lamps]
result = [[one and one.name for one in lists], ignored.light_linking.link_state, lids.ob.data.corners]`);
    expect(blockers).toEqual(["Ceiling openings", "Ceiling openings", "P1 parts", null]);
    // Everything blocks those lamps, except the lids.
    expect(state).toBe("EXCLUDE");
    expect(corners).toHaveLength(4);
    for (const [x, y, z] of corners) {
      expect(Math.abs(x - 1)).toBeCloseTo(0.06, 9);
      expect(Math.abs(y - 3)).toBeCloseTo(0.06, 9);
      expect(z).toBeGreaterThan(2.7);
    }
  });
});
