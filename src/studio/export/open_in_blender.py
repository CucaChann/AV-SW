# Opens the room in this folder in Blender, lit with the real light output of
# every fixture. Works in Blender 4.2 and newer.
#
# In Blender: Scripting tab, Open, choose this file, then Run Script.
# From a terminal: blender --python open_in_blender.py
#
# How the light is worked out
#   Blender's lamps are set in watts of light, and lighting people use lumens.
#   One watt is 683 lumens at the color the eye sees best, and this script uses
#   that one number for every light: watts = lumens / 683. Light colors are
#   scaled to a luminance of 1, so a warm and a cool lamp with the same lumens
#   light a white wall equally. The picture then holds real values: a rendered
#   value x 683 is luminance in cd/m2, and on a matte surface
#   lux = value x 683 x pi / reflectance.
#   Beam shapes come from the IES files. Their candela are scaled so that a
#   lamp gives exactly its lumens, whatever total the file itself adds up to.

import json
import math
import os
import sys
import tempfile
import warnings
import zlib

import bpy
from mathutils import Matrix, Vector

# Change these, then run the script again. ------------------------------------
# Names and folders go between the quotes. Leave out quotes that are part of a name
# and a backslash at the end.

LIGHTING_SCENE = r""  # A lighting scene by name. Empty: the one that was on when you exported.
VIEW = r""            # A saved view by name. Empty: the view you exported from.
SAMPLES = 256         # Higher is cleaner and slower.
WIDTH = 1920          # Width of the picture in pixels.
FOLDER = r""          # Only needed when the script can't find scene.glb by itself.

# -----------------------------------------------------------------------------

LUMENS_PER_WATT = 683.0
# Blender turns candela in an IES file into watts with its own fixed number.
# Dividing it out again leaves the plain shape of the beam.
IES_SCALE = 177.83
LUMA = (0.2126, 0.7152, 0.0722)
MARK = "light_studio_kit"
UNFINISHED = "unfinished"

# How bright walls that are cut for the view from above are in the picture. The app has the same number.
CUT_TONE = 0.085

# Windows give less light than this, in lux, when only the moon is out: too little for a picture.
MOONLIGHT = 1.0

notes = []


def note(text):
    """Something the user should know at the end."""
    if text not in notes:
        notes.append(text)


# Finding the files -----------------------------------------------------------


def find_folder(given=""):
    """Folder with lights.json: next to this script, wherever it is run from."""
    places = [given, FOLDER]
    # The text editor remembers the file on disk; __file__ doesn't exist there.
    text = getattr(getattr(bpy.context, "space_data", None), "text", None)
    if text is not None:
        places.append(text.filepath)
    places.append(globals().get("__file__", ""))
    places.extend(item.filepath for item in bpy.data.texts)
    places.append(bpy.data.filepath)
    for place in places:
        if not place:
            continue
        path = os.path.abspath(bpy.path.abspath(place))
        folder = path if os.path.isdir(path) else os.path.dirname(path)
        if os.path.isfile(os.path.join(folder, "lights.json")):
            return folder
    return None


def read_kit(folder):
    with open(os.path.join(folder, "lights.json"), encoding="utf-8") as file:
        data = json.load(file)
    for number, item in enumerate(data["scenes"]):
        item["number"] = number
    mark = 0
    for name in ("scene.glb", "lights.json"):
        with open(os.path.join(folder, name), "rb") as file:
            mark = zlib.crc32(file.read(), mark)
    return data, format(mark, "08x")


def plain(name):
    """A name without what people type differently or have to leave out."""
    return "".join(letter for letter in name.lower() if letter not in "\"'\\\u2018\u2019\u201c\u201d").strip()


def by_name(items, name, what):
    """Item with a name, forgiving about capitals and quotes; None when there is no such item."""
    for same in (str, plain):
        for item in items:
            if same(item["name"]) == same(name):
                return item
    if name:
        known = ", ".join(item["name"] for item in items) or "none"
        note('There is no %s called "%s". You can use: %s.' % (what, name, known))
    return None


# Small helpers ---------------------------------------------------------------


def to_blender(v):
    """The room is measured x east, y up, z south; Blender has z up and y north."""
    return Vector((v[0], -v[2], v[1]))


def attempt(owner, name, *values):
    """Sets the first value this version of Blender knows. Returns whether one worked."""
    for value in values:
        try:
            setattr(owner, name, value)
            return True
        except (AttributeError, TypeError, ValueError):
            continue
    return False


def for_cycles(owner, name, value):
    """A setting of Cycles, which nothing has when Cycles is switched off."""
    settings = getattr(owner, "cycles", None)
    return settings is not None and attempt(settings, name, value)


class Nodes:
    """Builds a shader from nothing, laying the nodes out from left to right."""

    def __init__(self, owner):
        with warnings.catch_warnings():
            # Newer versions always use nodes and warn when they are switched on.
            warnings.simplefilter("ignore")
            if owner.node_tree is None or not owner.use_nodes:
                owner.use_nodes = True
        self.tree = owner.node_tree
        self.tree.nodes.clear()
        self.count = 0

    def add(self, kind, inputs=None, label="", **settings):
        node = self.tree.nodes.new(kind)
        node.location = (self.count * 190, -120 * (self.count % 3))
        self.count += 1
        if label:
            node.label = node.name = label
        for name, value in settings.items():
            setattr(node, name, value)
        for name, value in (inputs or {}).items():
            if isinstance(value, bpy.types.NodeSocket):
                self.tree.links.new(value, node.inputs[name])
            else:
                node.inputs[name].default_value = value
        return node

    def math(self, operation, *values):
        return self.add("ShaderNodeMath", dict(enumerate(values)), operation=operation).outputs[0]

    def value(self, label, start):
        node = self.add("ShaderNodeValue", label=label)
        node.outputs[0].default_value = start
        return node.outputs[0]


def aimed(axis, front, position):
    """Placement of a light that shines along `axis` with its 0 degree plane toward `front`."""
    a = to_blender(axis).normalized()
    f = to_blender(front)
    f = (f - a * f.dot(a)).normalized()
    s = a.cross(f)
    # Blender's lights shine along -z, and its IES files start their count at -y.
    placement = Matrix((-s, -f, -a)).transposed().to_4x4()
    placement.translation = position
    return placement


# IES files -------------------------------------------------------------------


class IesFiles:
    """Keeps the text of every IES file inside the .blend, so it can be moved around alone."""

    def __init__(self, folder):
        self.folder = folder
        self.texts = {}
        self.present = os.path.isdir(os.path.join(folder, "ies"))

    def get(self, reference):
        if not reference:
            return None
        if not self.present:
            note("The ies folder is missing, so beams have a plain round shape.")
            return None
        name = reference["file"]
        if name not in self.texts:
            self.texts[name] = None
            try:
                with open(os.path.join(self.folder, *name.split("/")), encoding="utf-8", errors="replace") as file:
                    content = file.read()
                text = bpy.data.texts.new(os.path.basename(name))
                text.write(content)
                self.texts[name] = text
            except OSError:
                note("%s is missing. Fixtures that use it have a plain round beam." % name)
        return self.texts[name]


def beam_strength(nodes, text, lumens, direction, flat):
    """Strength that gives a light the beam of an IES file and leaves its lumens alone."""
    scale = IES_SCALE / lumens / (4.0 if flat else 1.0)
    beam = nodes.add("ShaderNodeTexIES", {"Vector": direction, "Strength": scale}, mode="INTERNAL", ies=text).outputs[0]
    if not flat:
        return beam
    # A flat light already dims toward its edge as the cosine; the file includes that.
    z = nodes.add("ShaderNodeSeparateXYZ", {0: direction}).outputs[2]
    return nodes.math("DIVIDE", beam, nodes.math("MAXIMUM", nodes.math("ABSOLUTE", z), 0.001))


def shape_beam(light, text, lumens, horizon=None):
    """
    Gives a light the beam of an IES file. A built-in light has its lens behind the
    surface around it: nothing goes back past that `horizon`, however a lamp leans.
    """
    nodes = Nodes(light)
    toward = nodes.add("ShaderNodeNewGeometry").outputs["Incoming"]
    turned = nodes.add("ShaderNodeVectorTransform", {0: toward}, vector_type="NORMAL", convert_from="WORLD", convert_to="OBJECT")
    strength = beam_strength(nodes, text, lumens, turned.outputs[0], light.type == "AREA")
    if horizon is not None:
        ahead = nodes.add("ShaderNodeVectorMath", {0: toward, 1: to_blender(horizon)}, operation="DOT_PRODUCT").outputs["Value"]
        strength = nodes.math("MULTIPLY", strength, nodes.math("GREATER_THAN", ahead, 0.0))
    emission = nodes.add("ShaderNodeEmission", {"Strength": strength})
    nodes.add("ShaderNodeOutputLight", {"Surface": emission.outputs[0]})


# Light units -----------------------------------------------------------------


def quick_render(scene, width, height, samples):
    """Renders a small picture and returns its pixels as (r, g, b), in watts per m2 and steradian."""
    render, settings, cycles = scene.render, scene.render.image_settings, scene.cycles
    folder = tempfile.mkdtemp(prefix="light-studio-")
    path = os.path.join(folder, "check.exr")
    changes = [
        (render, "resolution_x", width),
        (render, "resolution_y", height),
        (render, "resolution_percentage", 100),
        (render, "use_compositing", False),
        (render, "use_sequencer", False),
        (render, "filepath", path),
        (settings, "media_type", "IMAGE"),
        (settings, "file_format", "OPEN_EXR"),
        (settings, "color_mode", "RGB"),
        (settings, "color_depth", "32"),
        (cycles, "device", "CPU"),  # Graphics cards first spend minutes preparing.
        (cycles, "samples", samples),
        (cycles, "use_adaptive_sampling", False),
        (cycles, "use_denoising", False),
    ]
    before = [(owner, name, getattr(owner, name)) for owner, name, _ in changes if hasattr(owner, name)]
    try:
        for owner, name, value in changes:
            if hasattr(owner, name):
                setattr(owner, name, value)
        bpy.ops.render.render(write_still=True, scene=scene.name)
        image = bpy.data.images.load(path)
        values = list(image.pixels)
        step = image.channels
        bpy.data.images.remove(image)
        return [tuple(values[i : i + 3]) for i in range(0, len(values), step)]
    finally:
        # The file format decides which color depths exist, so it goes back first.
        for owner, name, value in before:
            attempt(owner, name, value)
        try:
            os.remove(path)
        except OSError:
            pass
        try:
            os.rmdir(folder)
        except OSError:
            pass


# Light output of each kind of lamp for 1 watt, measured in this version.
light_units = {"SPOT": 1.0, "AREA": 1.0, "AREA_IES": 1.0}

EVEN_IES = "IESNA:LM-63-2002\nTILT=NONE\n1 1000 1 2 1 1 2 0 0 0\n1 1 10\n0 180\n0\n100 100\n"


def measure_light_units():
    """
    Lights a white card with 1 watt from 1 m away and reads the result. What a
    watt means has differed between versions, by a quarter for flat lights, so
    this checks instead of assuming.
    """
    scene = bpy.data.scenes.new("Light check")
    made = []

    def keep(item):
        made.append(item)
        return item

    try:
        attempt(scene.render, "engine", "CYCLES")
        scene.cycles.max_bounces = 0
        mesh = keep(bpy.data.meshes.new("Card"))
        mesh.from_pydata([(-0.05, -0.05, 0), (0.05, -0.05, 0), (0.05, 0.05, 0), (-0.05, 0.05, 0)], [], [(0, 1, 2, 3)])
        white = keep(bpy.data.materials.new("Card"))
        nodes = Nodes(white)
        diffuse = nodes.add("ShaderNodeBsdfDiffuse", {"Color": (1, 1, 1, 1), "Roughness": 0.0})
        nodes.add("ShaderNodeOutputMaterial", {"Surface": diffuse.outputs[0]})
        mesh.materials.append(white)
        scene.collection.objects.link(keep(bpy.data.objects.new("Card", mesh)))
        camera = keep(bpy.data.cameras.new("Card"))
        camera.type = "ORTHO"
        camera.ortho_scale = 0.05
        viewer = keep(bpy.data.objects.new("Card camera", camera))
        viewer.location = (0, 0, 0.5)
        scene.collection.objects.link(viewer)
        scene.camera = viewer
        text = keep(bpy.data.texts.new("Even light"))
        text.write(EVEN_IES)

        for kind in light_units:
            light = keep(bpy.data.lights.new("Check", kind.split("_")[0]))
            light.energy = 1.0
            if kind == "SPOT":
                light.spot_size = math.pi
                light.spot_blend = 0.0
                light.shadow_soft_size = 0.005
            else:
                light.shape = "RECTANGLE"
                light.size = light.size_y = 0.02
            if kind != "AREA":
                shape_beam(light, text, 4 * math.pi * 100)
            lamp = keep(bpy.data.objects.new("Check", light))
            lamp.location = (0, 0, 1)
            scene.collection.objects.link(lamp)
            pixels = quick_render(scene, 8, 8, 64)
            scene.collection.objects.unlink(lamp)
            seen = sum(pixel[1] for pixel in pixels) / len(pixels) * math.pi
            # Straight below: 1 / pi for a matte flat light, 1 / 4 pi for one that shines the same everywhere.
            share = seen * (math.pi if kind == "AREA" else 4 * math.pi)
            if 0.5 < share < 2 and abs(share - 1) > 0.02:
                light_units[kind] = share
            elif not 0.5 < share < 2:
                note("The light check gave an unexpected result, so brightness may be off.")
    except Exception as error:
        note("Light output could not be checked in this version (%s), so brightness may be off." % error)
    finally:
        bpy.data.scenes.remove(scene)
        for item in reversed(made):
            try:
                bpy.data.batch_remove([item])
            except (ReferenceError, RuntimeError):
                pass
    print("Light check, watts out per watt in: " + ", ".join("%s %.3f" % pair for pair in light_units.items()))


# Room ------------------------------------------------------------------------


def untouched(scene):
    """True for the scene Blender starts with, or one this script didn't finish."""
    if scene.get(MARK) == UNFINISHED or not scene.objects:
        return True
    if bpy.data.filepath or {ob.name for ob in scene.objects} - {"Cube", "Light", "Camera"}:
        return False
    cube = scene.objects.get("Cube")
    return cube is None or (len(cube.data.vertices) == 8 and not cube.modifiers)


def prepare_scene(name):
    """An empty scene to build in. Anything you have open stays as it is."""
    scene = bpy.context.scene
    if untouched(scene):
        for ob in list(scene.objects):
            data = ob.data
            bpy.data.objects.remove(ob, do_unlink=True)
            if data is not None and data.users == 0:
                bpy.data.batch_remove([data])
        for collection in list(scene.collection.children):
            bpy.data.collections.remove(collection)
        scene.name = name
    else:
        scene = bpy.data.scenes.new(name)
        note("Your open work is untouched. The room is in its own scene, %s." % scene.name)
    scene[MARK] = UNFINISHED
    show_scene(scene)
    return scene


def show_scene(scene):
    # While Blender is still starting up there may be no current window yet.
    window = bpy.context.window or next(iter(bpy.context.window_manager.windows), None)
    if window is not None:
        window.scene = scene


def import_room(folder):
    import addon_utils

    if not addon_utils.check("io_scene_gltf2")[1]:
        addon_utils.enable("io_scene_gltf2")
    before = set(bpy.data.objects)
    bpy.ops.import_scene.gltf(filepath=os.path.join(folder, "scene.glb"))
    objects = [ob for ob in bpy.data.objects if ob not in before]
    # The file's own lights are for programs without IES files. Better ones follow.
    for ob in [ob for ob in objects if ob.type == "LIGHT"]:
        for child in ob.children_recursive:
            objects.remove(child)
            bpy.data.objects.remove(child, do_unlink=True)
        objects.remove(ob)
        light = ob.data
        bpy.data.objects.remove(ob, do_unlink=True)
        if light.users == 0:
            bpy.data.lights.remove(light)
    return objects


def new_collection(scene, name):
    collection = bpy.data.collections.new(name)
    scene.collection.children.link(collection)
    return collection


def move_to(ob, collection):
    for other in list(ob.users_collection):
        other.objects.unlink(ob)
    collection.objects.link(ob)


def sort_objects(scene, objects):
    """Turns the file's top folders (Room, Millwork, Fixtures...) into collections."""
    scene.view_layers[0].update()
    collections = {}
    for ob in [ob for ob in objects if ob.get("studio_group")]:
        name = ob["studio_group"]
        collection = collections[name] = new_collection(scene, name)
        for child in ob.children_recursive:
            move_to(child, collection)
        for child in ob.children:
            place = child.matrix_world.copy()
            child.parent = None
            child.matrix_world = place
        objects.remove(ob)
        bpy.data.objects.remove(ob, do_unlink=True)
    for ob in objects:
        if ob.type == "EMPTY":
            ob.empty_display_size = 0.05
    return collections


def fix_panes(objects):
    """Clear glass that lets light through as it is, and mirrors without blur."""
    done = set()
    for ob in objects:
        kind = ob.get("studio_kind")
        if kind not in ("glass", "mirror") or not ob.data.materials:
            continue
        if kind == "glass":
            # The light through a window is already the light behind the glass.
            ob.visible_shadow = False
        material = ob.data.materials[0]
        if material.name in done:
            continue
        done.add(material.name)
        if kind == "mirror":
            for node in material.node_tree.nodes:
                if node.type == "BSDF_PRINCIPLED":
                    node.inputs["Roughness"].default_value = 0.0
            continue
        nodes = Nodes(material)
        back = nodes.add("ShaderNodeNewGeometry").outputs["Backfacing"]
        # Seen from behind, Blender takes the pane for the inside of solid glass.
        index = nodes.math("ADD", 1.5, nodes.math("MULTIPLY", back, 1 / 1.5 - 1.5))
        once = nodes.add("ShaderNodeFresnel", {"IOR": index}).outputs[0]
        # A pane has two faces, and both reflect.
        twice = nodes.math("DIVIDE", nodes.math("MULTIPLY", once, 2.0), nodes.math("ADD", once, 1.0))
        clear = nodes.add("ShaderNodeBsdfTransparent")
        shine = nodes.add("ShaderNodeBsdfAnisotropic", {"Color": (1, 1, 1, 1), "Roughness": 0.0})
        mix = nodes.add("ShaderNodeMixShader", {0: twice, 1: clear.outputs[0], 2: shine.outputs[0]})
        nodes.add("ShaderNodeOutputMaterial", {"Surface": mix.outputs[0]})


def paint_cuts(objects):
    """Walls that are cut to look in from above get one even gray, as on a drawing. It lights nothing."""
    for ob in objects:
        if ob.get("studio_kind") != "cut" or not ob.data.materials:
            continue
        nodes = Nodes(ob.data.materials[0])
        tone = nodes.add("ShaderNodeEmission", {"Color": (1.0, 0.92, 0.82, 1.0), "Strength": nodes.value("Tone", 0.0)})
        nodes.add("ShaderNodeOutputMaterial", {"Surface": tone.outputs[0]})
        for_cycles(ob.data.materials[0], "emission_sampling", "NONE")
        ob.visible_diffuse = ob.visible_glossy = ob.visible_shadow = False


# Lights ----------------------------------------------------------------------


def link_light(collection, name, light, placement, parent=None):
    lamp = bpy.data.objects.new(name, light)
    collection.objects.link(lamp)
    if parent is not None:
        # Moving the fixture then takes its light along.
        lamp.parent = parent
        lamp.matrix_parent_inverse = parent.matrix_world.inverted()
    lamp.matrix_world = placement
    lamp.visible_camera = False
    return lamp


def describe(lamp, entry, watts_scale):
    lamp["studio_id"] = entry["id"]
    lamp["watts_at_full"] = watts_scale
    for name in ("tag", "product", "zone", "lumens"):
        if entry.get(name) not in ("", None):
            lamp[name] = entry[name]
    if entry["assumptions"]:
        lamp["assumptions"] = ". ".join(entry["assumptions"])


def file_turn(entry, text):
    """Degrees between the 0 plane of an IES file and the fixture's front; some files count from another side."""
    return entry["ies"]["turnDeg"] if text is not None else 0.0


def turned_front(entry, degrees):
    axis, front = Vector(entry["axis"]), Vector(entry["front"])
    turn = math.radians(degrees)
    return front * math.cos(turn) - axis.cross(front) * math.sin(turn)


def add_fixture_light(collection, entry, files, parent):
    wide = entry["spreadDeg"] > 180
    light = bpy.data.lights.new(entry["tag"] or entry["product"], "POINT" if wide else "SPOT")
    light.shadow_soft_size = entry["radius"]
    watts = entry["lumens"] / LUMENS_PER_WATT / light_units["SPOT"]
    text = files.get(entry["ies"])
    if text is not None:
        shape_beam(light, text, entry["ies"]["lumens"], entry.get("horizon"))
        if not wide:
            # The cone only saves Blender from looking where the beam doesn't go.
            light.spot_size = min(math.pi, math.radians(entry["spreadDeg"] + 2))
            light.spot_blend = 0.0
    elif not wide:
        # A plain cone cuts light away instead of gathering it. This one fades from
        # the middle out and gets the watts that keep the lumens and the center right.
        share = min(1.0, entry["lumens"] / (math.pi * entry["candela"]))
        light.spot_size = 2 * math.acos(1 - share)
        light.spot_blend = 1.0
        watts *= 4 / share
    placement = aimed(entry["axis"], turned_front(entry, file_turn(entry, text)), to_blender(entry["position"]))
    lamp = link_light(collection, "%s light" % (entry["tag"] or entry["product"]), light, placement, parent)
    describe(lamp, entry, watts)
    if entry["lens"] and entry["lens"]["even"]:
        # The shade or globe around this lamp is what shows up in reflections.
        lamp.visible_glossy = False
    return lamp


def add_run_light(collection, entry, files, parent):
    light = bpy.data.lights.new(entry["tag"] or entry["product"], "AREA")
    light.shape = "RECTANGLE"
    text = None if entry["diffuse"] else files.get(entry["ies"])
    if text is not None:
        shape_beam(light, text, entry["ies"]["lumens"], entry.get("horizon"))
    # The beam turns together with the rectangle. For a file measured across the
    # run, a quarter turn puts the beam right and swapping the sides the rectangle.
    turn = file_turn(entry, text)
    across = round(turn / 90) % 2 == 1
    light.size = entry["litLength" if across else "lensWidth"]
    light.size_y = entry["lensWidth" if across else "litLength"]
    # Just in front of the lens.
    position = to_blender(entry["position"]) + to_blender(entry["axis"]).normalized() * 0.0015
    placement = aimed(entry["axis"], turned_front(entry, turn), position)
    lamp = link_light(collection, "%s light" % (entry["tag"] or entry["product"]), light, placement, parent)
    unit = light_units["AREA" if text is None else "AREA_IES"]
    describe(lamp, entry, entry["lumens"] / LUMENS_PER_WATT / unit)
    return lamp


# These sit in the ceiling, a wall or the floor, so nothing is lost when they cast no shadow.
BUILT_IN = {"downlight", "adjustable", "wall-washer", "step", "in-ground"}

# Blender keeps 64 lists of what may block a light. One is for all other lights
# and one for the ceiling openings. A light past that limit would be stuck
# inside its own fixture.
MAX_LISTS = 60


def leave_out(parts):
    """Makes a list of blockers mean the opposite: everything blocks the light except these."""
    for item in parts.collection_objects:
        item.light_linking.link_state = "EXCLUDE"


def let_light_out(lamps):
    """
    A fixture's own parts never block its light: the lumens are for the whole
    fixture. In a room with very many fixtures some share a list, and then
    don't shade each other either. `lamps` holds (lamps of a fixture, form, parts).
    """
    lists = []
    count = 0
    for own_lamps, form, parts in lamps:
        linkings = [getattr(lamp, "light_linking", None) for lamp in own_lamps]
        if form in BUILT_IN or None in linkings:
            for part in parts:
                part.visible_shadow = False
            continue
        if count < MAX_LISTS:
            lists.append(bpy.data.collections.new("%s parts" % own_lamps[0].name))
        own = lists[count % MAX_LISTS]
        count += 1
        for part in parts:
            own.objects.link(part)
        for linking in linkings:
            linking.blocker_collection = own
    for own in lists:
        leave_out(own)


def add_glow(lens, entry, text, placement):
    """
    What the lens itself looks like. It only glows for the camera and, for
    shades, in reflections. The lamp in front of it does the lighting. A glowing
    tube has no lamp: it `shines` by itself.
    """
    old = lens.data.materials[0] if lens.data.materials else None
    picture = None
    if old is not None and old.node_tree is not None:
        picture = next((node.image for node in old.node_tree.nodes if node.type == "TEX_IMAGE" and node.image), None)
    material = bpy.data.materials.new(lens.name)
    nodes = Nodes(material)
    ray = nodes.add("ShaderNodeLightPath")
    shines = entry.get("shines", False)
    if entry["even"]:
        seen = 1.0 if shines else nodes.math("SUBTRACT", 1.0, ray.outputs["Is Diffuse Ray"])
        glow = entry["luminance"] / LUMENS_PER_WATT
        if picture is not None:
            glow = nodes.math("MULTIPLY", nodes.add("ShaderNodeTexImage", image=picture, extension="EXTEND").outputs[0], glow)
    else:
        seen = nodes.math("MINIMUM", nodes.math("ADD", ray.outputs["Is Camera Ray"], ray.outputs["Is Transmission Ray"]), 1.0)
        average = entry["lumens"] / LUMENS_PER_WATT / (math.pi * entry["area"])
        if text is None:
            glow = average
        else:
            # As bright as the beam is in the direction it is looked at from: glaring
            # below a downlight, almost dark from across the room.
            toward = nodes.add("ShaderNodeNewGeometry").outputs["Incoming"]
            turn = placement.to_3x3().transposed().to_euler("XYZ")
            local = nodes.add("ShaderNodeMapping", {"Vector": toward, "Rotation": turn}, vector_type="VECTOR").outputs[0]
            beam = beam_strength(nodes, text, entry["ies_lumens"], local, False)
            z = nodes.math("ABSOLUTE", nodes.add("ShaderNodeSeparateXYZ", {0: local}).outputs[2])
            glow = nodes.math("DIVIDE", nodes.math("MULTIPLY", beam, average / 4), nodes.math("MAXIMUM", z, 0.2))
            glow = nodes.math("ADD", glow, average * 0.01)
    level = nodes.value("Level", 1.0)
    tint = nodes.add("ShaderNodeRGB", label="Tint").outputs[0]
    strength = nodes.math("MULTIPLY", nodes.math("MULTIPLY", glow, seen), level)
    emission = nodes.add("ShaderNodeEmission", {"Color": tint, "Strength": strength})
    surface = nodes.add("ShaderNodeBsdfDiffuse", {"Color": (0.69, 0.67, 0.62, 1.0)})
    both = nodes.add("ShaderNodeAddShader", {0: emission.outputs[0], 1: surface.outputs[0]})
    nodes.add("ShaderNodeOutputMaterial", {"Surface": both.outputs[0]})
    # Keeps Blender from treating the lens as a second lamp.
    for_cycles(material, "emission_sampling", "FRONT" if shines else "NONE")
    lens.data.materials.clear()
    lens.data.materials.append(material)
    if old is not None and old.users == 0:
        bpy.data.materials.remove(old)


def add_lights(scene, data, files, objects, collections):
    parts = {}
    lamps = []
    for ob in objects:
        if ob.get("studio_id"):
            parts.setdefault(ob["studio_id"], []).append(ob)
    for entry in data["fixtures"] + data["runs"]:
        is_run = "litLength" in entry
        name = "Linear" if is_run else "Fixtures"
        collection = collections.get(name) or collections.setdefault(name, new_collection(scene, name))
        own = parts.get(entry["id"], [])
        parent = next((ob for ob in own if ob.type == "EMPTY"), None)
        meshes = [ob for ob in own if ob.type == "MESH"]
        if not entry["lumens"] > 0:
            continue
        if entry.get("luminance"):
            # No lamp in Blender shines to all sides along a line, but the tube itself does.
            for lens in meshes:
                if lens.get("studio_kind") == "lens":
                    add_glow(lens, {"even": True, "shines": True, "luminance": entry["luminance"]}, None, None)
            continue
        strip = entry.get("strip")
        places = entry.get("places") or [entry["position"]]
        if strip:
            # A long bar on cables shines like a strip.
            as_run = dict(entry, litLength=strip["length"], lensWidth=strip["width"], diffuse=False)
            own_lamps = [add_run_light(collection, as_run, files, parent)]
        elif is_run:
            own_lamps = [add_run_light(collection, entry, files, parent)]
        else:
            # A ring has lamps all around it, each with its share of the light.
            share = dict(entry, lumens=entry["lumens"] / len(places), candela=entry["candela"] / len(places))
            own_lamps = [add_fixture_light(collection, dict(share, position=place), files, parent) for place in places]
        lamps.append((own_lamps, "step" if is_run else entry["form"], meshes))
        if is_run:
            glow = {
                "even": False,
                "area": entry["lensWidth"] * entry["litLength"],
                "lumens": entry["lumens"],
            }
        elif entry["lens"]:
            glow = {
                "even": entry["lens"]["even"],
                "luminance": entry["lens"]["luminance"],
                "area": entry["lens"]["area"],
                "lumens": entry["lumens"],
            }
        else:
            continue
        text = None if is_run and entry["diffuse"] else files.get(entry["ies"])
        if text is not None:
            glow["ies_lumens"] = entry["ies"]["lumens"]
        for lens in meshes:
            if lens.get("studio_kind") == "lens":
                add_glow(lens, glow, text, own_lamps[0].matrix_world.copy())
    let_light_out(lamps)


def close_openings(scene, collection, fixtures):
    """
    Recessed fixtures leave openings in the ceiling. A house has their housings
    and a roof above it; without these lids the sun would shine right through.
    A recessed lamp sits partly above the ceiling, so its own light ignores them.
    """
    corners, faces = [], []
    for opening in (entry["opening"] for entry in fixtures if entry["opening"]):
        x, y, z = to_blender(opening["center"])
        half = opening["radius"] * 1.5
        faces.append(tuple(range(len(corners), len(corners) + 4)))
        corners += [(x + a * half, y + b * half, z + 0.002) for a, b in ((-1, -1), (1, -1), (1, 1), (-1, 1))]
    if not faces:
        return
    mesh = bpy.data.meshes.new("Ceiling openings, closed")
    mesh.from_pydata(corners, [], faces)
    lids = bpy.data.objects.new("Ceiling openings, closed", mesh)
    collection.objects.link(lids)
    lids.display_type = "WIRE"
    for ray in ("camera", "diffuse", "glossy", "transmission", "volume_scatter"):
        setattr(lids, "visible_" + ray, False)
    ignored = bpy.data.collections.new("Ceiling openings")
    ignored.objects.link(lids)
    for lamp in [ob for ob in scene.objects if ob.type == "LIGHT" and ob.data.type != "SUN"]:
        linking = getattr(lamp, "light_linking", None)
        # Other lamps hang below the ceiling and have a list of their own.
        if linking is not None and linking.blocker_collection is None:
            linking.blocker_collection = ignored
    leave_out(ignored)


def window_light(light, brightness):
    """
    Daylight comes from three sides: up from the ground, from the sky near the
    horizon and from high up. Light from high up lands on the floor near the
    window and light from the ground on the ceiling, so one plain lamp won't do.
    """
    nodes = Nodes(light)
    toward = nodes.add("ShaderNodeNewGeometry").outputs["Incoming"]
    rising = nodes.add("ShaderNodeSeparateXYZ", {0: toward}).outputs[2]
    local = nodes.add("ShaderNodeVectorTransform", {0: toward}, vector_type="NORMAL", convert_from="WORLD", convert_to="OBJECT")
    straight = nodes.math("ABSOLUTE", nodes.add("ShaderNodeSeparateXYZ", {0: local.outputs[0]}).outputs[2])
    # Clear glass lets less light through at a slant.
    slant = nodes.math("POWER", nodes.math("SUBTRACT", 1.0, nodes.math("MULTIPLY", straight, straight)), 1.5)
    glass = nodes.math("MINIMUM", 1.0, nodes.math("MULTIPLY", nodes.math("MULTIPLY", straight, 1.018), nodes.math("ADD", 1.0, slant)))
    ground = nodes.math("GREATER_THAN", rising, 0.0)
    height = nodes.math("ARCSINE", nodes.math("MAXIMUM", 0.0, nodes.math("MULTIPLY", rising, -1.0)))
    high = nodes.math("MINIMUM", 1.0, nodes.math("MAXIMUM", 0.0, nodes.math("DIVIDE", nodes.math("SUBTRACT", height, math.radians(8)), math.radians(52))))
    low = nodes.math("SUBTRACT", nodes.math("SUBTRACT", 1.0, high), ground)
    whole = None
    for name, share in (("ground", ground), ("low", low), ("high", high)):
        part = nodes.math("MULTIPLY", share, nodes.value("Share, " + name, 0.0))
        strength = nodes.math("MULTIPLY", nodes.math("MULTIPLY", part, glass), brightness[name] * math.pi)
        tint = nodes.add("ShaderNodeRGB", label="Color, " + name).outputs[0]
        shine = nodes.add("ShaderNodeEmission", {"Color": tint, "Strength": strength}).outputs[0]
        whole = shine if whole is None else nodes.add("ShaderNodeAddShader", {0: whole, 1: shine}).outputs[0]
    nodes.add("ShaderNodeOutputLight", {"Surface": whole})


def add_daylight(scene, data):
    """Sky light behind each window and the sun, both dark until a lighting scene sets them."""
    shines_in = any(item["sun"] for item in data["scenes"])
    if not data["windows"] and not shines_in:
        return
    collection = new_collection(scene, "Daylight")
    for index, window in enumerate(data["windows"], 1):
        light = bpy.data.lights.new("Sky %d" % index, "AREA")
        light.shape = "RECTANGLE"
        light.size = window["width"]
        light.size_y = window["height"]
        light.energy = 0.0
        window_light(light, data["windowBrightness"])
        placement = aimed(window["axis"], window["up"], to_blender(window["center"]))
        lamp = link_light(collection, "Sky through window %d" % index, light, placement)
        # Reflections show the view outside instead of a white sheet.
        lamp.visible_glossy = False
        lamp["studio_daylight"] = "sky"
        lamp["studio_window"] = window["id"]
    if shines_in:
        light = bpy.data.lights.new("Sun", "SUN")
        light.angle = math.radians(0.53)
        light.energy = 0.0
        lamp = link_light(collection, "Sun", light, aimed((0, -1, 0), (1, 0, 0), Vector((0, 0, data["room"]["height"] + 1))))
        lamp["studio_daylight"] = "sun"
        close_openings(scene, collection, data["fixtures"])


def average_color(parts):
    """Color of several lights together, each given as (lux, color)."""
    total = sum(lux for lux, _ in parts)
    if not total > 0:
        return (1.0, 1.0, 1.0)
    return tuple(sum(lux * color[i] for lux, color in parts) / total for i in range(3))


def set_daylight(scene, lighting):
    """Sun and sky at the time of one lighting scene. What gets through the glass is already counted."""
    for lamp in scene.objects:
        kind = lamp.get("studio_daylight")
        light = lamp.data
        if kind == "sky":
            parts = lighting["windows"].get(lamp["studio_window"]) or {}
            lux = sum(part["lux"] for part in parts.values())
            light.energy = lux * light.size * light.size_y / LUMENS_PER_WATT / light_units["AREA"]
            # Eevee knows only the lamp's own color; for Cycles each part of the sky has its own.
            shaded = scene.render.engine == "CYCLES"
            light.color = (1.0, 1.0, 1.0) if shaded else average_color([(part["lux"], part["color"]) for part in parts.values()])
            for name, part in parts.items():
                light.node_tree.nodes["Share, " + name].outputs[0].default_value = part["lux"] / lux if lux > 0 else 0.0
                light.node_tree.nodes["Color, " + name].outputs[0].default_value = (*part["color"], 1.0)
            lamp["lux"] = lux
        elif kind == "sun":
            sun = lighting["sun"]
            light.energy = sun["lux"] / LUMENS_PER_WATT if sun else 0.0
            if sun:
                light.color = sun["color"]
                across = (0.0, 1.0, 0.0) if abs(sun["axis"][1]) < 0.9 else (1.0, 0.0, 0.0)
                lamp.matrix_world = aimed(sun["axis"], across, lamp.matrix_world.translation.copy())
            lamp["lux"] = sun["lux"] if sun else 0.0


def plain_view(data, lighting):
    """Color and brightness for the windows when no picture was made: those of the light that comes in."""
    light = [0.0, 0.0, 0.0]
    count = 0
    for parts in lighting["windows"].values():
        for name, part in parts.items():
            count += 1
            for i in range(3):
                light[i] += part["lux"] * data["windowBrightness"][name] * part["color"][i]
    white = 1.8 * sum(w * c for w, c in zip(LUMA, light)) / max(1, count)
    return {"file": "", "white": white, "color": [c / count / white for c in light] if white > 0 else [0.0, 0.0, 0.0]}


def add_backdrop(scene, data, folder):
    """The view outside. It is seen through glass and in reflections but lights nothing by itself."""
    world = bpy.data.worlds.new("Outside")
    scene.world = world
    nodes = Nodes(world)
    pictures = {}
    for item in data["scenes"]:
        view = item["backdrop"] or plain_view(data, item)
        name = view["file"]
        if name and name not in pictures:
            try:
                pictures[name] = bpy.data.images.load(os.path.join(folder, name))
                pictures[name].pack()
            except RuntimeError:
                pictures[name] = None
                note("%s is missing, so the windows show a plain color." % name)
        picture = pictures.get(name)
        if picture is None:
            picture = bpy.data.images.new("Plain view, %s" % item["name"], 8, 4, float_buffer=True)
            picture.pixels = [*view["color"], 1.0] * 32
            picture.pack()
        # Pictures that no scene shows right now would be thrown away on saving.
        picture.use_fake_user = True
        scene["studio_view_%d" % item["number"]] = picture.name
        scene["studio_white_%d" % item["number"]] = view["white"]
    place = nodes.add("ShaderNodeTexCoord").outputs["Generated"]
    # The picture runs clockwise from north; Blender reads the other way around.
    flipped = nodes.add("ShaderNodeMapping", {"Vector": place, "Scale": (1.0, -1.0, 1.0)}).outputs[0]
    color = nodes.add("ShaderNodeTexEnvironment", {"Vector": flipped}, label="View outside").outputs[0]
    ray = nodes.add("ShaderNodeLightPath")
    seen = nodes.math("SUBTRACT", 1.0, ray.outputs["Is Diffuse Ray"])
    strength = nodes.math("MULTIPLY", seen, nodes.value("Brightness", 0.0))
    outside = nodes.add("ShaderNodeBackground", {"Color": color, "Strength": strength})
    # Looking in from outside, a dark ground shows the room better than a garden.
    dark = nodes.add("ShaderNodeBackground", {"Color": (0.028, 0.029, 0.031, 1.0), "Strength": nodes.value("Ground", 1.0)})
    from_outside = nodes.math("MULTIPLY", ray.outputs["Is Camera Ray"], nodes.value("Seen from outside", 0.0))
    mix = nodes.add("ShaderNodeMixShader", {0: from_outside, 1: outside.outputs[0], 2: dark.outputs[0]})
    nodes.add("ShaderNodeOutputWorld", {"Surface": mix.outputs[0]})
    for_cycles(world, "sampling_method", "NONE")


def set_backdrop(scene, lighting):
    """Shows the view outside of one lighting scene."""
    scene["studio_white"] = scene.get("studio_white_%d" % lighting["number"], 0.0)
    picture = bpy.data.images.get(scene.get("studio_view_%d" % lighting["number"], ""))
    if scene.world is not None and scene.world.node_tree is not None and picture is not None:
        node = scene.world.node_tree.nodes.get("View outside")
        if node is not None:
            node.image = picture


def shown_outside(white, gain):
    """
    How bright white outside is in the picture. Outdoors is balanced against the
    room as in the app: far brighter than the room it would be plain white, and
    far darker plain black.
    """
    real = max(1e-9, white * gain) / 0.45
    return 1.08 * 0.45 * real ** (0.21 if real > 1 else 0.32)


# Cameras ---------------------------------------------------------------------


def add_cameras(scene, data):
    collection = new_collection(scene, "Cameras")
    for view in [dict(data["camera"], name="")] + data["views"]:
        camera = bpy.data.cameras.new(view["name"] or "Current view")
        camera.sensor_fit = "VERTICAL"
        camera.angle = math.radians(view["fov"])
        camera.clip_start = 0.02
        camera.clip_end = 500
        ob = bpy.data.objects.new(view["name"] or "Current view", camera)
        position = to_blender(view["position"])
        direction = to_blender(view["target"]) - position
        ob.location = position
        ob.rotation_euler = direction.to_track_quat("-Z", "Y").to_euler()
        ob["studio_view"] = view["name"]
        collection.objects.link(ob)


def set_view(scene, data, name):
    """Looks through a saved camera and takes away whatever stands between it and the room."""
    view = by_name(data["views"], name, "view") if name else None
    wanted = view["name"] if view else ""
    camera = next((ob for ob in scene.objects if ob.type == "CAMERA" and ob.get("studio_view") == wanted), None)
    if camera is None:
        return
    scene.camera = camera
    looked_through = view or data["camera"]
    for ob in scene.objects:
        if ob.get("studio_hide"):
            ob.visible_camera = ob["studio_hide"] not in looked_through["hides"]
    if scene.world is not None and scene.world.node_tree is not None:
        node = scene.world.node_tree.nodes.get("Seen from outside")
        if node is not None:
            node.outputs[0].default_value = 1.0 if looked_through["outside"] else 0.0


# Lighting scene and exposure -------------------------------------------------


def set_lighting(scene, lighting):
    """Dims and colors every light for one lighting scene, and sets its time of day."""
    set_daylight(scene, lighting)
    set_backdrop(scene, lighting)
    for ob in scene.objects:
        state = lighting["lights"].get(ob.get("studio_id", ""))
        if state is None:
            continue
        if ob.type == "LIGHT":
            ob.data.energy = ob.get("watts_at_full", 0.0) * state["level"]
            ob.data.color = state["color"]
            ob["level"] = state["level"]
            ob["kelvin"] = state["cctK"]
        elif ob.type == "MESH" and ob.get("studio_kind") == "lens" and ob.data.materials:
            nodes = ob.data.materials[0].node_tree.nodes
            if "Level" in nodes and "Tint" in nodes:
                nodes["Level"].outputs[0].default_value = state["level"]
                nodes["Tint"].outputs[0].default_value = (*state["color"], 1.0)


def picture_gain(scene, data, lighting):
    """How bright the picture shows 1 cd/m2. The app's own setting when it is known."""
    active = next((item for item in data["scenes"] if item["active"]), lighting)
    exposure = data["exposure"]
    if exposure["fromApp"]:
        return exposure["fromApp"] * lighting["exposureGuess"] / active["exposureGuess"]
    gain = lighting["exposureGuess"]
    set_world(scene, {"Brightness": 0.0, "Ground": 0.0})
    try:
        camera_aspect = data["camera"]["aspect"]
        pixels = quick_render(scene, 160, max(1, round(160 / camera_aspect)), 24)
        lit = [value for value in (sum(w * c for w, c in zip(LUMA, pixel)) for pixel in pixels) if value > 0]
        if lit:
            # Averaging square roots keeps a few bright spots from darkening the picture.
            typical = (sum(math.sqrt(value) for value in lit) / len(lit)) ** 2 * LUMENS_PER_WATT
            # The app's own rule: a darker scene is only partly brightened, so it still looks darker.
            gain = 0.18 / (max(0.004, typical) ** 0.7 * 9**0.3)
    except Exception as error:
        print("The test picture failed: %s" % error)
    return gain * 2 ** exposure["stops"]


def is_lit(scene):
    """Whether any light is on. Moonlight doesn't count: it is too faint for a picture."""
    return any(
        ob["lux"] > MOONLIGHT if ob.get("studio_daylight") else ob.data.energy > 0
        for ob in scene.objects
        if ob.type == "LIGHT"
    )


def set_world(scene, values):
    if scene.world is None or scene.world.node_tree is None:
        return
    for name, value in values.items():
        node = scene.world.node_tree.nodes.get(name)
        if node is not None:
            node.outputs[0].default_value = value


def expose(scene, gain):
    """Exposure, and what depends on it: the view outside and how clean is clean enough."""
    factor = max(gain, 1e-6) * LUMENS_PER_WATT
    scene.view_settings.exposure = max(-32.0, min(32.0, math.log2(factor)))
    set_world(scene, {"Brightness": shown_outside(scene.get("studio_white", 0.0), gain) / factor, "Ground": 1.0 / factor})
    for ob in scene.objects:
        if ob.get("studio_kind") == "cut" and ob.data.materials:
            ob.data.materials[0].node_tree.nodes["Tone"].outputs[0].default_value = CUT_TONE / factor
    # Blender's own numbers are meant for pictures where white is 1.
    for_cycles(scene, "adaptive_threshold", max(0.0005, 0.01 / math.sqrt(factor)))
    for_cycles(scene, "sample_clamp_indirect", 10.0 / factor)
    for_cycles(scene, "sample_clamp_direct", 0.0)


# Render settings -------------------------------------------------------------


def use_graphics_card():
    """Switches Cycles to the graphics card when there is one. Your own choice is kept."""
    try:
        settings = bpy.context.preferences.addons["cycles"].preferences
    except KeyError:
        return False
    current = getattr(settings, "compute_device_type", "NONE")
    for kind in [current] if current != "NONE" else ["OPTIX", "CUDA", "HIP", "METAL", "ONEAPI"]:
        try:
            settings.compute_device_type = kind
            for refresh in ("refresh_devices", "get_devices"):
                if hasattr(settings, refresh):
                    getattr(settings, refresh)()
                    break
            cards = [device for device in settings.devices if device.type == kind]
        except Exception:
            continue
        if cards:
            if current == "NONE":
                for device in settings.devices:
                    device.use = device.type == kind
            return any(device.use for device in cards)
    attempt(settings, "compute_device_type", "NONE")
    return False


def set_quality(scene, data):
    """Applies WIDTH and SAMPLES when they are new. What you change in Blender itself stays otherwise."""
    if scene.get("studio_width") != WIDTH:
        scene["studio_width"] = WIDTH
        scene.render.resolution_x = WIDTH
        scene.render.resolution_y = max(2, round(WIDTH / data["camera"]["aspect"] / 2) * 2)
    if scene.get("studio_samples") != SAMPLES:
        scene["studio_samples"] = SAMPLES
        for_cycles(scene, "samples", SAMPLES)


def set_up_render(scene):
    render = scene.render
    render.resolution_percentage = 100
    render.film_transparent = False
    attempt(scene.display_settings, "display_device", "sRGB")
    if attempt(scene.view_settings, "view_transform", "AgX", "Filmic"):
        attempt(scene.view_settings, "look", "AgX - Medium High Contrast", "Medium High Contrast", "None")
    scene.view_settings.gamma = 1.0

    if not attempt(render, "engine", "CYCLES"):
        attempt(render, "engine", "BLENDER_EEVEE", "BLENDER_EEVEE_NEXT")
        note("Cycles is missing or switched off (Edit, Preferences, Add-ons), so beams have plain shapes and light is only roughly right.")
        return False
    card = use_graphics_card()
    for name, value in {
        "device": "GPU" if card else "CPU",
        "preview_samples": 64,
        "use_adaptive_sampling": True,
        "adaptive_min_samples": 16,
        "use_denoising": True,
        "denoiser": "OPENIMAGEDENOISE",
        "denoising_input_passes": "RGB_ALBEDO_NORMAL",
        "use_preview_denoising": True,
        "use_light_tree": True,
        # Pale rooms are lit by light that has bounced many times.
        "max_bounces": 12,
        "diffuse_bounces": 8,
        "glossy_bounces": 6,
        "transmission_bounces": 8,
        "transparent_max_bounces": 16,
        "caustics_reflective": False,
        "caustics_refractive": False,
        "blur_glossy": 0.5,
    }.items():
        for_cycles(scene, name, value)
    render.use_persistent_data = True
    return card


def show_in_viewports(scene, card):
    """Looks through the camera, with live rendering where the computer is up to it."""
    for window in bpy.context.window_manager.windows:
        if window.scene != scene:
            continue
        for area in window.screen.areas:
            if area.type != "VIEW_3D":
                continue
            space = area.spaces.active
            space.region_3d.view_perspective = "CAMERA"
            space.shading.show_backface_culling = True
            space.shading.color_type = "TEXTURE"
            space.shading.type = "RENDERED" if card else "SOLID"
            space.overlay.show_relationship_lines = False


def tell(title, lines):
    print("\n" + title)
    for line in lines:
        print("  " + line)
    if bpy.app.background or not bpy.context.window_manager.windows:
        return

    def draw(self, _context):
        for line in lines:
            self.layout.label(text=line)

    def show():
        # A message can only be shown once Blender's window is on screen.
        try:
            with bpy.context.temp_override(window=bpy.context.window_manager.windows[0]):
                bpy.context.window_manager.popup_menu(draw, title=title, icon="LIGHT")
        except Exception as error:
            print("The message could not be shown: %s" % error)

    bpy.app.timers.register(show, first_interval=0.3)


# Putting it together ---------------------------------------------------------


def build(folder, data, mark):
    scene = prepare_scene(data["room"]["name"] or "Room")
    card = set_up_render(scene)
    if scene.render.engine == "CYCLES":
        measure_light_units()
    show_scene(scene)
    objects = import_room(folder)
    collections = sort_objects(scene, objects)
    fix_panes(objects)
    paint_cuts(objects)
    add_lights(scene, data, IesFiles(folder), objects, collections)
    add_daylight(scene, data)
    add_backdrop(scene, data, folder)
    add_cameras(scene, data)
    scene[MARK] = mark
    return scene, card


def main(folder="", lighting="", view=""):
    """Builds the room, or only changes its lighting, view and quality when it is already open."""
    folder = find_folder(folder)
    if folder is None:
        tell("The room could not be opened", [
            "lights.json is not next to this script.",
            "Unzip the whole folder first, then open the script from there.",
            "You can also put the folder's address between the quotes after FOLDER near the top of the script.",
        ])
        return None
    if not os.path.isfile(os.path.join(folder, "scene.glb")):
        tell("The room could not be opened", ["scene.glb is missing from %s." % folder, "Unzip the whole folder again."])
        return None
    if bpy.app.version < (4, 2, 0):
        note("This script is made for Blender 4.2 or newer. Yours is %s, so parts may fail." % bpy.app.version_string)
    data, mark = read_kit(folder)
    chosen = by_name(data["scenes"], lighting, "lighting scene") if lighting else None
    chosen = chosen or next((item for item in data["scenes"] if item["active"]), data["scenes"][0])

    scene = next((item for item in bpy.data.scenes if item.get(MARK) == mark), None)
    if scene is None:
        scene, card = build(folder, data, mark)
    else:
        show_scene(scene)
        card = scene.render.engine == "CYCLES" and scene.cycles.device == "GPU"
    set_quality(scene, data)
    set_lighting(scene, chosen)
    set_view(scene, data, view)
    expose(scene, picture_gain(scene, data, chosen))
    if not is_lit(scene):
        note("Nothing is lit in this lighting scene, so the picture stays dark.")
    if not bpy.app.background:
        show_in_viewports(scene, card)
    for text in data["notes"]:
        note(text)
    tell("%s, %s" % (data["room"]["name"] or "Room", chosen["name"]), ["Press F12 to render."] + notes)
    return scene


def arguments():
    """Options after "--" on the command line, for example: -- --render picture.png --samples 64"""
    import argparse

    given = sys.argv[sys.argv.index("--") + 1 :] if "--" in sys.argv else []
    parser = argparse.ArgumentParser(prog="blender --python open_in_blender.py --")
    parser.add_argument("--folder", default="", help="folder with scene.glb and lights.json")
    parser.add_argument("--scene", default=LIGHTING_SCENE, help="lighting scene")
    parser.add_argument("--view", default=VIEW, help="saved view")
    parser.add_argument("--samples", type=int, default=SAMPLES)
    parser.add_argument("--width", type=int, default=WIDTH)
    parser.add_argument("--render", default="", help="picture to write, for example room.png")
    parser.add_argument("--save", default="", help=".blend file to write")
    return parser.parse_known_args(given)[0]


if __name__ == "__main__":
    options = arguments()
    SAMPLES, WIDTH = options.samples, options.width
    room = main(options.folder, options.scene, options.view)
    if room is not None and options.save:
        bpy.ops.wm.save_as_mainfile(filepath=os.path.abspath(options.save))
    if room is not None and options.render:
        room.render.filepath = os.path.abspath(options.render)
        room.render.image_settings.file_format = "PNG"
        bpy.ops.render.render(write_still=True, scene=room.name)
