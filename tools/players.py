"""Build local player GLBs with Blender and Plumber. Run with --background."""
import argparse
import types
import sys
from pathlib import Path

import bpy
from mathutils import Matrix, Quaternion, Vector

args = argparse.ArgumentParser()
args.add_argument("game", type=Path)
args.add_argument("--plumber", type=Path, default=Path(".tools/plumber"))
args.add_argument("--output", type=Path, default=Path("assets"))
args.add_argument("--sourceio", type=Path)
options = args.parse_args(sys.argv[sys.argv.index("--") + 1:])
sys.path.insert(0, str(options.plumber.resolve().parent))
from plumber.api import GameFileSystem, import_mdl


def mount(root):
    paths = []
    for name in ("cstrike", "hl2"):
        folder = root / name
        if folder.is_dir():
            paths.append(("DIR", str(folder)))
            paths.extend(("VPK", str(f)) for f in folder.glob("*_dir.vpk")
                         if "sound" not in f.name)
    return GameFileSystem.from_search_paths("CS:S", paths)



def shared_library(fs):
    # Load just the pinned SourceIO library, without registering a Blender UI add-on.
    folder = options.sourceio or next(Path(".tools").glob("SourceIO-*"), None)
    if not folder or not (folder / "library").is_dir():
        raise FileNotFoundError("Extract SourceIO under .tools/SourceIO-<commit> or pass --sourceio.")
    package = types.ModuleType("SourceIO")
    package.__path__ = [str(folder.resolve())]
    sys.modules["SourceIO"] = package
    # Import the newer version first to satisfy SourceIO's circular v44/v49 imports.
    from SourceIO.library.models.mdl.v49.mdl_file import MdlV49
    from SourceIO.library.models.mdl.v44.mdl_file import MdlV44
    from SourceIO.library.utils import MemoryBuffer

    contents = fs.read_file_bytes("models/player/cs_player_shared.mdl")
    library = MdlV44.from_buffer(MemoryBuffer(bytes(contents)))
    return {desc.name.lower(): (desc, frames)
            for desc, frames in zip(library.anim_descs, library.animations) if frames}


def actions(rig, clips):
    # Shared clips already face Source +X. Keep the rig origin fixed and preserve
    # authored local bone transforms without adding a second root trajectory.
    sequences = {
        "idle": "@idle_lower", "crouch": "@crouch_idle_lower",
        "jump": "@jump", "death": "@death1",
        "fire": "stand_shoot_rifle_layer", "fire_small": "stand_shoot_pistol_layer",
        "fire_low": "crouch_shoot_rifle_layer",
    }
    for move, original in [("walk", "a_walk"), ("run", "a_run"), ("duck", "a_crouch_walk")]:
        for suffix, direction in [("", "n"), ("_back", "s"), ("_left", "w"), ("_right", "e")]:
            sequences[move + suffix] = original + direction
    for profile in ("pistol", "m4", "mp5", "awp", "m3s90", "knife", "gren", "c4", "elites"):
        sequences["hold_" + profile] = "@idle_upper_" + profile

    rig.animation_data_clear()
    for old in list(bpy.data.actions):
        bpy.data.actions.remove(old)
    bind = {}
    for joint in rig.pose.bones:
        matrix = joint.bone.matrix_local
        if joint.parent:
            matrix = joint.parent.bone.matrix_local.inverted() @ matrix
        bind[joint.name] = matrix.copy()
        joint.rotation_mode = "QUATERNION"

    for label, key in sequences.items():
        if key not in clips:
            print("Unavailable sequence:", key)
            continue
        desc, samples = clips[key]
        action = bpy.data.actions.new(label)
        rig.animation_data_create().action = action
        action.use_fake_user = True
        additive = label.startswith("fire")
        previous = {}
        # A representative upper-body pose is enough for each carried-object class.
        hold = label.startswith("hold_")
        frames = [0, 1] if hold else range(desc.frame_count)
        for frame in frames:
            index = desc.frame_count // 2 if hold else frame
            for joint in rig.pose.bones:
                rest = bind[joint.name]
                data = samples.get(joint.name)
                transform = rest
                if data is not None:
                    p, q = data["pos"][index], data["rot"][index]
                    rotation = Quaternion((q[3], *q[:3])).normalized()
                    location = Vector(p)
                    if additive:
                        rotation = rotation @ rest.to_quaternion()
                        location += rest.translation
                    transform = Matrix.LocRotScale(location, rotation, None)
                joint.matrix_basis = rest.inverted() @ transform
                rot = joint.rotation_quaternion
                if joint.name in previous and previous[joint.name].dot(rot) < 0:
                    rot.negate()
                previous[joint.name] = rot.copy()
                for prop in ("location", "rotation_quaternion"):
                    joint.keyframe_insert(data_path=prop, frame=1 + frame * 30 / desc.fps)
        rig.animation_data.action = None
    print("Baked shared motions:", len(bpy.data.actions), sorted(a.name for a in bpy.data.actions))


def export(fs, team, skins, clips):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    path = next((f"models/player/{skin}.mdl" for skin in skins
                 if fs.file_exists(f"models/player/{skin}.mdl")), None)
    if not path:
        raise FileNotFoundError(f"Missing player model for {team} in {options.game}")
    import_mdl(fs, path, material_simple_materials=True, mdl_import_animations=False)
    bpy.context.view_layer.update()
    rig = next(obj for obj in bpy.context.scene.objects if obj.type == "ARMATURE")
    if not any(obj.type == "MESH" for obj in bpy.context.scene.objects):
        raise RuntimeError(f"No meshes imported from {path}")
    if not bpy.data.images:
        raise RuntimeError(f"No materials resolved for {path}")
    actions(rig, clips)
    options.output.mkdir(parents=True, exist_ok=True)
    dest = options.output.resolve() / (team + ".glb")
    bpy.context.scene.render.fps = 30
    result = bpy.ops.export_scene.gltf(
        filepath=str(dest), export_format="GLB", export_yup=True,
        export_animations=True, export_animation_mode="ACTIONS",
        export_anim_single_armature=True, export_force_sampling=True, export_optimize_animation_size=True,
        export_frame_range=False, export_skins=True, export_image_format="AUTO")
    if "FINISHED" not in result:
        raise RuntimeError(f"Could not export {dest}")
    print(f"Built {dest} from {path} ({len(bpy.data.images)} images, {len(rig.data.bones)} bones)")



def props(fs):
    """Import third-person art, keeping Blender socket coordinates and embedded textures."""
    bpy.ops.wm.read_factory_settings(use_empty=True)
    directory = "models/weapons"
    profiles = {"pist": "pistol", "rif": "m4", "snip": "awp", "mach": "m4",
                "smg": "mp5", "shot": "m3s90", "eq": "gren", "knife": "knife", "c4": "c4"}
    aliases = {"glock18": "glock", "m3super90": "m3", "m249para": "m249",
               "sg552": "sg552", "fraggrenade": "hegrenade", "elite_single": "elite"}
    names = []
    for entry in fs.browse_directory(directory):
        if not entry.name.startswith("w_") or not entry.name.endswith(".mdl"):
            continue
        model = Path(entry.name).stem
        family, _, skin = model[2:].partition("_")
        if family not in profiles or skin.endswith(("_thrown", "_dropped", "_silencer")):
            continue
        if family == "eq" and not skin.endswith("grenade") and skin != "flashbang":
            continue
        if family == "c4" and skin or skin == "elite":
            continue
        key = model[2:] if family == "knife" else aliases.get(skin, skin or family)
        if key in names:
            continue
        path = f"{directory}/{entry.name}"
        if not fs.file_exists(path[:-4] + ".vvd"):
            continue
        old = set(bpy.data.objects)
        import_mdl(fs, path, material_simple_materials=True, mdl_import_animations=False)
        bpy.context.view_layer.update()
        added = set(bpy.data.objects) - old
        arm = next((o for o in added if o.type == "ARMATURE"), None)
        parts = [o for o in added if o.type == "MESH"]
        # CS:S world models use shared ValveBiped bone names for bone merging.
        joint = next((b for b in arm.data.bones if b.name.lower().endswith(
            ("weapon_bone", "r_hand"))), None) if arm else None
        if not joint or not parts:
            print("Skipping unbound art:", path)
            for obj in added:
                bpy.data.objects.remove(obj, do_unlink=True)
            continue
        anchor = bpy.data.objects.new("css_" + key, None)
        bpy.context.scene.collection.objects.link(anchor)
        anchor["asset"] = key
        anchor["socket"] = joint.name
        anchor["profile"] = "elites" if key == "elite" else profiles[family]
        space = (arm.matrix_world @ joint.matrix_local).inverted()
        for part in parts:
            transform = space @ part.matrix_world
            part.modifiers.clear()
            part.parent = anchor
            part.matrix_basis = transform
        effect = next((b for b in arm.data.bones if b.name.lower().endswith(".flash")), None)
        if effect:
            point = bpy.data.objects.new("fx_" + key, None)
            bpy.context.scene.collection.objects.link(point)
            point.parent = anchor
            point.location = space @ arm.matrix_world @ effect.head_local
            point["cosmeticFlash"] = True
        for obj in added:
            if obj.type != "MESH":
                bpy.data.objects.remove(obj, do_unlink=True)
        names.append(key)
    if not names:
        raise RuntimeError("No compatible world models in the selected CS:S folder")
    dest = options.output.resolve() / "gear.glb"
    result = bpy.ops.export_scene.gltf(
        filepath=str(dest), export_format="GLB", export_yup=True, export_extras=True,
        export_animations=False, export_skins=False, export_image_format="AUTO")
    if "FINISHED" not in result:
        raise RuntimeError(f"Could not export {dest}")
    print("Exported GLB props:", len(names), sorted(names))


game = mount(options.game.resolve())
library = shared_library(game)
export(game, "t", ["t_phoenix", "t_leet", "t_arctic"], library)
export(game, "ct", ["ct_urban", "ct_sas", "ct_gign"], library)
props(game)

