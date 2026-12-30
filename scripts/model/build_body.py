#!/usr/bin/env python3
"""Build the atlas surface model from Blender Human Base Meshes."""

import argparse
import json
import math
import sys
from pathlib import Path

import bmesh
import bpy
from mathutils import Matrix, Vector

HARD_MAX_BYTES = 10 * 1024 * 1024
HARD_MAX_TRIANGLES = 250_000
SCRIPT_VERSION = "2"
FRONT_ROTATIONS = {
    "-y": 0.0,
    "+x": -math.pi / 2,
    "+y": math.pi,
    "-x": math.pi / 2,
}


def parse_args():
    argv = sys.argv[sys.argv.index("--") + 1 :] if "--" in sys.argv else []
    parser = argparse.ArgumentParser()
    parser.add_argument("--object", required=True, dest="object_name")
    parser.add_argument("--output", required=True, type=Path)
    parser.add_argument("--target-height", type=float, default=5.6)
    parser.add_argument("--max-triangles", type=int, default=180_000)
    parser.add_argument("--front", choices=FRONT_ROTATIONS, default="-y")
    parser.add_argument("--stats", type=Path)
    args = parser.parse_args(argv)
    if args.target_height <= 0:
        parser.error("--target-height must be positive")
    if not 1 <= args.max_triangles <= HARD_MAX_TRIANGLES:
        parser.error(f"--max-triangles must be between 1 and {HARD_MAX_TRIANGLES}")
    return args


def fail(message):
    raise SystemExit(message)


def bounds(mesh):
    if not mesh.vertices:
        fail("source mesh is empty")
    minimum = Vector((math.inf, math.inf, math.inf))
    maximum = Vector((-math.inf, -math.inf, -math.inf))
    for vertex in mesh.vertices:
        for axis in range(3):
            minimum[axis] = min(minimum[axis], vertex.co[axis])
            maximum[axis] = max(maximum[axis], vertex.co[axis])
    return minimum, maximum


def triangle_count(mesh):
    mesh.calc_loop_triangles()
    return len(mesh.loop_triangles)


def apply_modifier(obj, name):
    bpy.context.view_layer.objects.active = obj
    obj.select_set(True)
    result = bpy.ops.object.modifier_apply(modifier=name)
    if "FINISHED" not in result:
        fail(f"could not apply modifier: {name}")


def prepare_object(object_name, front, target_height):
    source = bpy.data.objects.get(object_name)
    if source is None:
        choices = ", ".join(sorted(obj.name for obj in bpy.data.objects if obj.type == "MESH"))
        fail(f"object not found: {object_name}; mesh objects: {choices}")
    if source.type != "MESH":
        fail(f"object is not a mesh: {object_name}")

    bpy.ops.object.select_all(action="DESELECT")
    source.hide_set(False)
    source.hide_viewport = False
    source.hide_render = False
    source.select_set(True)
    bpy.context.view_layer.objects.active = source

    depsgraph = bpy.context.evaluated_depsgraph_get()
    evaluated = source.evaluated_get(depsgraph)
    mesh = bpy.data.meshes.new_from_object(evaluated, preserve_all_data_layers=False, depsgraph=depsgraph)
    if mesh is None:
        fail(f"could not evaluate mesh: {object_name}")
    mesh.transform(source.matrix_world)

    obj = bpy.data.objects.new("HumanSurface", mesh)
    mesh.name = "HumanSurface"
    bpy.context.scene.collection.objects.link(obj)
    bpy.data.objects.remove(source, do_unlink=True)
    for other in list(bpy.data.objects):
        if other != obj:
            bpy.data.objects.remove(other, do_unlink=True)

    obj.animation_data_clear()
    obj.data.materials.clear()
    while obj.data.uv_layers:
        obj.data.uv_layers.remove(obj.data.uv_layers[0])
    for attribute in list(obj.data.color_attributes):
        obj.data.color_attributes.remove(attribute)

    obj.data.transform(Matrix.Rotation(FRONT_ROTATIONS[front], 4, "Z"))
    minimum, maximum = bounds(obj.data)
    height = maximum.z - minimum.z
    if height <= 0:
        fail("source mesh has no height")
    scale = target_height / height
    center = (minimum + maximum) / 2
    obj.data.transform(Matrix.Translation((-center.x, -center.y, -minimum.z)))
    obj.data.transform(Matrix.Scale(scale, 4))
    obj.data.transform(Matrix.Translation((0, 0, -2.75)))
    obj.data.validate(clean_customdata=True)
    obj.data.update()
    return obj


def simplify_and_triangulate(obj, max_triangles):
    triangles = triangle_count(obj.data)
    if triangles > max_triangles:
        modifier = obj.modifiers.new("AtlasDecimate", "DECIMATE")
        modifier.ratio = max_triangles / triangles
        modifier.use_collapse_triangulate = True
        apply_modifier(obj, modifier.name)

    mesh = obj.data
    editable = bmesh.new()
    editable.from_mesh(mesh)
    bmesh.ops.triangulate(editable, faces=list(editable.faces))
    editable.to_mesh(mesh)
    editable.free()
    mesh.validate(clean_customdata=True)
    mesh.update()
    triangles = triangle_count(mesh)
    if triangles > HARD_MAX_TRIANGLES:
        fail(f"model has {triangles} triangles; hard limit is {HARD_MAX_TRIANGLES}")
    return triangles


def export_glb(obj, output):
    output = output.expanduser().resolve()
    output.parent.mkdir(parents=True, exist_ok=True)
    bpy.ops.object.select_all(action="DESELECT")
    obj.select_set(True)
    bpy.context.view_layer.objects.active = obj
    result = bpy.ops.export_scene.gltf(
        filepath=str(output),
        export_format="GLB",
        use_selection=True,
        export_materials="NONE",
        export_texcoords=False,
        export_normals=True,
        export_tangents=False,
        export_animations=False,
        export_skins=False,
        export_morph=False,
        export_cameras=False,
        export_lights=False,
        export_yup=True,
    )
    if "FINISHED" not in result or not output.is_file():
        fail("GLB export failed")
    if output.stat().st_size > HARD_MAX_BYTES:
        output.unlink()
        fail(f"GLB exceeds {HARD_MAX_BYTES} bytes")
    return output


def build_stats(obj, output, triangles, source_object, front):
    minimum, maximum = bounds(obj.data)
    # Blender glTF export maps (X, Y, Z) to (X, Z, -Y).
    gltf_min = [minimum.x, minimum.z, -maximum.y]
    gltf_max = [maximum.x, maximum.z, -minimum.y]
    return {
        "script_version": SCRIPT_VERSION,
        "blender_version": bpy.app.version_string,
        "source_object": source_object,
        "source_front": front,
        "output": str(output),
        "output_bytes": output.stat().st_size,
        "vertices": len(obj.data.vertices),
        "triangles": triangles,
        "bounds": {
            "min": [round(value, 6) for value in gltf_min],
            "max": [round(value, 6) for value in gltf_max],
        },
    }


if __name__ == "__main__":
    args = parse_args()
    human = prepare_object(args.object_name, args.front, args.target_height)
    triangle_total = simplify_and_triangulate(human, args.max_triangles)
    output_path = export_glb(human, args.output)
    stats = build_stats(human, output_path, triangle_total, args.object_name, args.front)
    rendered = json.dumps(stats, ensure_ascii=False, indent=2)
    if args.stats:
        args.stats.expanduser().resolve().write_text(rendered + "\n", encoding="utf-8")
    print(rendered)
