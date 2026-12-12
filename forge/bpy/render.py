import bpy, sys, os, json, math
from mathutils import Vector

argv = sys.argv[sys.argv.index('--') + 1:]
GLB, OUT = argv[0], argv[1]
SIZE = int(argv[2]) if len(argv) > 2 else 512
THREADS = int(argv[3]) if len(argv) > 3 else 4
VIEWS = argv[4].split(',') if len(argv) > 4 else ['front', 'side', 'back', '34']
SAMPLES = int(argv[5]) if len(argv) > 5 else 32
os.makedirs(OUT, exist_ok=True)
bpy.ops.wm.read_factory_settings(use_empty=True)
scn = bpy.context.scene
bpy.ops.import_scene.gltf(filepath=GLB)
objs = [o for o in scn.objects if o.type == 'MESH']
info = {'meshes': len(objs), 'tris': 0, 'materials': [], 'images': []}
pts = []
for o in objs:
    info['tris'] += sum(len(p.vertices) - 2 for p in o.data.polygons)
    pts += [o.matrix_world @ v.co for v in o.data.vertices]
    for m in o.data.materials:
        if m and m.name not in [x['name'] for x in info['materials']]:
            kinds = sorted({n.bl_idname for n in m.node_tree.nodes}) if m.use_nodes else []
            info['materials'].append({'name': m.name, 'nodes': kinds})
info['images'] = [(i.name, list(i.size)) for i in bpy.data.images]
mn = Vector([min(p[k] for p in pts) for k in range(3)])
mx = Vector([max(p[k] for p in pts) for k in range(3)])
c = (mn + mx) / 2
corners = [Vector((x, y, z)) for x in (mn.x, mx.x) for y in (mn.y, mx.y) for z in (mn.z, mx.z)]
diag = (mx - mn).length

w = bpy.data.worlds.new('w')
scn.world = w
w.use_nodes = True
nt = w.node_tree
nt.nodes.clear()
outn = nt.nodes.new('ShaderNodeOutputWorld')
lp = nt.nodes.new('ShaderNodeLightPath')
tc = nt.nodes.new('ShaderNodeTexCoord')
sep = nt.nodes.new('ShaderNodeSeparateXYZ')
nt.links.new(tc.outputs['Generated'], sep.inputs[0])
ramp = nt.nodes.new('ShaderNodeValToRGB')
ramp.color_ramp.elements[0].position = 0.35
ramp.color_ramp.elements[0].color = (0.16, 0.2, 0.26, 1)
ramp.color_ramp.elements[1].position = 0.65
ramp.color_ramp.elements[1].color = (1, 1, 1, 1)
mr = nt.nodes.new('ShaderNodeMapRange')
nt.links.new(sep.outputs['Z'], mr.inputs['Value'])
mr.inputs['From Min'].default_value = -1
mr.inputs['From Max'].default_value = 1
nt.links.new(mr.outputs['Result'], ramp.inputs['Fac'])
bg_light = nt.nodes.new('ShaderNodeBackground')
bg_light.inputs['Strength'].default_value = 0.75
nt.links.new(ramp.outputs['Color'], bg_light.inputs['Color'])
bg_cam = nt.nodes.new('ShaderNodeBackground')
g = (0x3a / 255) ** 2.2
bg_cam.inputs['Color'].default_value = (g, g, g, 1)
bg_cam.inputs['Strength'].default_value = 1.0
mix = nt.nodes.new('ShaderNodeMixShader')
nt.links.new(lp.outputs['Is Camera Ray'], mix.inputs['Fac'])
nt.links.new(bg_light.outputs['Background'], mix.inputs[1])
nt.links.new(bg_cam.outputs['Background'], mix.inputs[2])
nt.links.new(mix.outputs['Shader'], outn.inputs['Surface'])

scn.render.engine = 'CYCLES'
scn.cycles.device = 'CPU'
scn.cycles.samples = SAMPLES
scn.cycles.use_denoising = True
scn.render.threads_mode = 'FIXED'
scn.render.threads = THREADS
scn.render.resolution_x = scn.render.resolution_y = SIZE
scn.render.image_settings.file_format = 'JPEG'
scn.render.image_settings.quality = 90
scn.view_settings.view_transform = 'Standard'
scn.render.film_transparent = False

cam_data = bpy.data.cameras.new('cam')
cam_data.type = 'ORTHO'
cam = bpy.data.objects.new('cam', cam_data)
scn.collection.objects.link(cam)
scn.camera = cam
sun_data = bpy.data.lights.new('key', 'SUN')
sun_data.energy = 2.2
sun_data.angle = math.radians(8)
sun = bpy.data.objects.new('key', sun_data)
scn.collection.objects.link(sun)

DIRS = {'front': Vector((0, 1, 0)), 'side': Vector((1, 0, 0)), 'back': Vector((0, -1, 0)), '34': Vector((0.75, 0.6, 0.45)).normalized()}
for name, d in [(v, DIRS[v]) for v in VIEWS if v in DIRS]:
    up = Vector((0, 0, 1))
    right = (-d).cross(up).normalized()
    cup = right.cross(-d).normalized()
    xs = [(p - c).dot(right) for p in corners]
    ys = [(p - c).dot(cup) for p in corners]
    ext = max(max(xs) - min(xs), max(ys) - min(ys))
    cam_data.ortho_scale = ext * 1.12
    cc = c + right * (max(xs) + min(xs)) / 2 + cup * (max(ys) + min(ys)) / 2
    dist = diag * 2 + 1
    cam.location = cc + d * dist
    cam.rotation_euler = (-d).to_track_quat('-Z', 'Y').to_euler()
    cam_data.clip_start = 0.01
    cam_data.clip_end = dist * 3
    L = (d * dist + cup * 3 - right * 2).normalized()
    sun.rotation_euler = L.to_track_quat('Z', 'Y').to_euler()
    scn.render.filepath = os.path.join(OUT, f'{name}.jpg')
    bpy.ops.render.render(write_still=True)
json.dump(info, open(os.path.join(OUT, 'render.json'), 'w'), indent=1)
