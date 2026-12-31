/**
 * Runs parts of open_in_blender.py in plain Python, with a stand-in for
 * Blender. Skipped where Python isn't installed.
 */
import { spawnSync } from "node:child_process";
import { describe, expect, it } from "vitest";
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
sky, off, on = Ob(0.3, studio_daylight="sky"), Ob(0), Ob(20)
body = Thing(type="MESH")
rooms = [([body, sky], "dusk"), ([body, sky], "night"), ([body, sky, off], "night"), ([body, sky, on], "night"), ([body], "clear")]
result = [kit["is_lit"](Thing(objects=objects), {"exterior": exterior}) for objects, exterior in rooms]`);
    expect(lit).toEqual([true, false, false, true, false]);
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
