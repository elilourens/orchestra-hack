import bpy, bmesh, sys, os, json, math, time, traceback, builtins
import numpy as np

argv = sys.argv[sys.argv.index('--') + 1:]
JOB = json.load(open(argv[0]))
SCRIPT, OUT, KIT = JOB['script'], JOB['out'], JOB['kit']
KIND = JOB.get('kind', 'weapon')
THREADS = int(JOB.get('threads', 4))
TRI_MAX = int(JOB.get('triMax', 8000))
TRI_TARGET = int(JOB.get('triTarget', 7600))
TEX_COLOR = int(JOB.get('texColor', 512))
TEX_AUX = int(JOB.get('texAux', 256))
ALLOWED_MODULES = {'bpy', 'bmesh', 'math', 'random', 'mathutils', 'itertools', 'functools', 'collections', 'colorsys', 'numpy'}
BLOCKED_BUILTINS = {'open', 'exec', 'eval', 'compile', 'input', 'breakpoint', 'exit', 'quit', 'help', 'memoryview', 'globals', 'vars', 'locals'}
os.makedirs(OUT, exist_ok=True)
res = {'ok': False, 'warnings': [], 'stats': {}, 'timing': {}, 'sockets': {}, 'kind': KIND}
t0 = time.time()


def done():
    res['timing']['total_s'] = round(time.time() - t0, 2)
    with open(os.path.join(OUT, 'result.json.tmp'), 'w') as f:
        json.dump(res, f, indent=1)
    os.replace(os.path.join(OUT, 'result.json.tmp'), os.path.join(OUT, 'result.json'))


def fail(stage, e):
    res['error'] = f'{stage}: {type(e).__name__}: {e}'
    tb = [l for l in traceback.format_exc().splitlines() if 'driver.py' not in l]
    res['traceback'] = '\n'.join(tb[-30:])
    done()
    sys.exit(0)


def guarded_import(name, globals=None, locals=None, fromlist=(), level=0):
    if level != 0 or name.split('.')[0] not in ALLOWED_MODULES:
        raise ImportError(f'module {name!r} is not available in the weapon sandbox')
    return builtins.__import__(name, globals, locals, fromlist, level)


def script_namespace(kit_ns):
    safe = {k: v for k, v in vars(builtins).items() if k not in BLOCKED_BUILTINS and not k.startswith('_')}
    safe['__import__'] = guarded_import
    safe['__build_class__'] = builtins.__build_class__
    safe['__name__'] = '__forge__'
    ns = {k: v for k, v in kit_ns.items() if not k.startswith('_') and k not in ('SOCKETS', 'default_mat')}
    ns['__builtins__'] = safe
    ns['__name__'] = '__forge__'
    return ns


bpy.ops.wm.read_factory_settings(use_empty=True)
scn = bpy.context.scene
scn.render.engine = 'CYCLES'
kit_ns = {'__name__': '__forge_kit__'}
try:
    with open(KIT) as f:
        exec(compile(f.read(), 'kit.py', 'exec'), kit_ns)
except Exception as e:
    fail('kit', e)
try:
    with open(SCRIPT) as f:
        code = f.read()
    exec(compile(code, 'model_script.py', 'exec'), script_namespace(kit_ns))
except Exception as e:
    fail('script', e)
res['sockets'] = {k: [round(float(c), 4) for c in v] for k, v in kit_ns.get('SOCKETS', {}).items()}
res['timing']['script_s'] = round(time.time() - t0, 2)

try:
    vl = bpy.context.view_layer
    for ob in list(scn.objects):
        if ob.type in ('CURVE', 'FONT', 'SURFACE', 'META'):
            vl.update()
            dg = bpy.context.evaluated_depsgraph_get()
            me = bpy.data.meshes.new_from_object(ob.evaluated_get(dg))
            n = bpy.data.objects.new(ob.name + '_m', me)
            n.matrix_world = ob.matrix_world.copy()
            scn.collection.objects.link(n)
            bpy.data.objects.remove(ob)
    for ob in list(scn.objects):
        if ob.type != 'MESH' or ob.hide_render or ob.hide_get() or len(ob.data.polygons) == 0:
            bpy.data.objects.remove(ob)
    meshes = [o for o in scn.objects if o.type == 'MESH']
    if not meshes:
        raise RuntimeError('the script produced no visible mesh objects')
    res['stats']['parts'] = len(meshes)
    vl.update()
    dg = bpy.context.evaluated_depsgraph_get()
    for ob in meshes:
        me = bpy.data.meshes.new_from_object(ob.evaluated_get(dg))
        mw = ob.matrix_world.copy()
        ob.modifiers.clear()
        ob.parent = None
        ob.data = me
        me.transform(mw)
        ob.matrix_world.identity()
        bm = bmesh.new()
        bm.from_mesh(me)
        if mw.determinant() < 0:
            bmesh.ops.reverse_faces(bm, faces=bm.faces)
        bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=1e-6)
        bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
        bm.to_mesh(me)
        bm.free()
        if not me.materials or all(m is None for m in me.materials):
            me.materials.clear()
            me.materials.append(kit_ns['default_mat']())
            res['warnings'].append(f'{ob.name}: had no material, default metal used')
        if ob.get('flat'):
            for p in me.polygons:
                p.use_smooth = False
            ob['flat_done'] = True
    meshes = [o for o in scn.objects if o.type == 'MESH' and len(o.data.polygons)]
    for ob in meshes:
        if not ob.get('flat_done'):
            ob.data.shade_smooth()
            ob.data.set_sharp_from_angle(angle=math.radians(40))
    with bpy.context.temp_override(active_object=meshes[0], selected_editable_objects=meshes, selected_objects=meshes):
        bpy.ops.object.join()
    obj = meshes[0]
    obj.name = KIND
    me = obj.data
    tris = sum(len(p.vertices) - 2 for p in me.polygons)
    res['stats']['tris_raw'] = tris
    if tris > TRI_MAX:
        md = obj.modifiers.new('dec', 'DECIMATE')
        md.ratio = TRI_TARGET / tris
        vl.update()
        dg = bpy.context.evaluated_depsgraph_get()
        nm = bpy.data.meshes.new_from_object(obj.evaluated_get(dg))
        obj.modifiers.clear()
        obj.data = nm
        me = nm
        res['warnings'].append(f'{tris} triangles is over the {TRI_MAX} budget: decimated to ~{TRI_TARGET} (shapes may be damaged)')
    me.validate()
    bm = bmesh.new()
    bm.from_mesh(me)
    bmesh.ops.triangulate(bm, faces=bm.faces, quad_method='BEAUTY', ngon_method='BEAUTY')
    bm.to_mesh(me)
    bm.free()
    res['stats']['tris'] = len(me.polygons)
    res['stats']['verts'] = len(me.vertices)
    co = np.array([v.co[:] for v in me.vertices])
    mn, mx = co.min(0), co.max(0)
    res['stats']['bbox_min'] = [round(float(x), 4) for x in mn]
    res['stats']['bbox_max'] = [round(float(x), 4) for x in mx]
    dims = mx - mn
    res['stats']['dims'] = [round(float(x), 4) for x in dims]
    if dims.max() < 0.08:
        res['warnings'].append(f'object is tiny (largest dimension {dims.max():.3f} m)')
    if dims.max() > 4:
        res['warnings'].append(f'object is huge (largest dimension {dims.max():.2f} m)')
    if KIND == 'weapon' and dims[1] < max(dims[0], dims[2]) * 0.8:
        res['warnings'].append(f'longest axis is not Y (dims x={dims[0]:.2f} y={dims[1]:.2f} z={dims[2]:.2f}); weapons should lie along Y with the business end at +Y')
    if KIND == 'character':
        if dims[2] < max(dims[0], dims[1]):
            res['warnings'].append(f'the character is not standing upright along Z (dims x={dims[0]:.2f} y={dims[1]:.2f} z={dims[2]:.2f})')
        if not 1.4 <= dims[2] <= 2.2:
            res['warnings'].append(f'character height {dims[2]:.2f} m is outside 1.4-2.2 m')
        if abs(float(mn[2])) > 0.05:
            res['warnings'].append(f'the feet should touch the ground plane z=0 (lowest point z={float(mn[2]):.2f})')
    front = co[co[:, 1] > mx[1] - 0.02]
    res['stats']['front'] = [round(float(front[:, 0].mean()), 4), round(float(mx[1]), 4), round(float(front[:, 2].mean()), 4)]
    mats = [m for m in me.materials if m]
    res['stats']['materials_before_bake'] = len(mats)
except Exception as e:
    fail('finalize', e)
res['timing']['finalize_s'] = round(time.time() - t0, 2)

try:
    vl.objects.active = obj
    obj.select_set(True)
    if len(obj.data.uv_layers):
        bl = obj.data.uv_layers.new(name='bake')
        obj.data.uv_layers.active = bl
    bpy.ops.object.mode_set(mode='EDIT')
    bpy.ops.mesh.select_all(action='SELECT')
    bpy.ops.uv.smart_project(angle_limit=math.radians(60), island_margin=0.004, area_weight=0.0, correct_aspect=True, scale_to_bounds=False)
    bpy.ops.uv.pack_islands(rotate=True, margin=0.004)
    bpy.ops.object.mode_set(mode='OBJECT')
except Exception as e:
    fail('uv', e)

scn.cycles.device = 'CPU'
scn.render.threads_mode = 'FIXED'
scn.render.threads = THREADS
scn.render.bake.margin = 4
scn.render.bake.use_clear = True


def principled(m):
    for n in m.node_tree.nodes:
        if n.type == 'BSDF_PRINCIPLED':
            return n
    return None


def new_img(name, size, noncolor):
    img = bpy.data.images.new(name, size, size, alpha=False, float_buffer=False)
    img.colorspace_settings.name = 'Non-Color' if noncolor else 'sRGB'
    return img


any_emit = False
emit_strength = 0.0
for m in mats:
    if not m.use_nodes:
        m.use_nodes = True
    b = principled(m)
    if b is None:
        res['warnings'].append(f'material {m.name} has no Principled BSDF; baked as grey')
        continue
    s = b.inputs['Emission Strength']
    if s.is_linked or s.default_value > 0:
        if b.inputs['Emission Color'].is_linked or any(c > 0.001 for c in b.inputs['Emission Color'].default_value[:3]):
            any_emit = True
            emit_strength = max(emit_strength, s.default_value if not s.is_linked else 2.0)

CH = [('color', TEX_COLOR, False, 'Base Color', 24), ('rough', TEX_AUX, True, 'Roughness', 8), ('metal', TEX_AUX, True, 'Metallic', 8)]
if any_emit:
    CH.append(('emit', TEX_AUX, False, 'Emission Color', 4))
imgs = {}
try:
    tb = time.time()
    for ch, size, noncolor, sock_name, spp in CH:
        img = new_img('bake_' + ch, size, noncolor)
        imgs[ch] = img
        scn.cycles.samples = spp
        undo = []
        for m in mats:
            nt = m.node_tree
            out = next((n for n in nt.nodes if n.type == 'OUTPUT_MATERIAL' and n.is_active_output), None) or \
                next((n for n in nt.nodes if n.type == 'OUTPUT_MATERIAL'), None)
            if out is None:
                out = nt.nodes.new('ShaderNodeOutputMaterial')
            b = principled(m)
            em = nt.nodes.new('ShaderNodeEmission')
            em.inputs['Strength'].default_value = 1.0
            if b is None:
                em.inputs['Color'].default_value = (0.5, 0.5, 0.5, 1) if ch == 'color' else ((0.6,) * 3 + (1,) if ch == 'rough' else (0, 0, 0, 1))
            else:
                src = b.inputs[sock_name]
                strength_zero = ch == 'emit' and not b.inputs['Emission Strength'].is_linked and b.inputs['Emission Strength'].default_value <= 0
                if strength_zero:
                    em.inputs['Color'].default_value = (0, 0, 0, 1)
                elif src.is_linked:
                    nt.links.new(src.links[0].from_socket, em.inputs['Color'])
                else:
                    v = src.default_value
                    em.inputs['Color'].default_value = tuple(v) if hasattr(v, '__len__') else (v, v, v, 1)
            old = [l.from_socket for l in out.inputs['Surface'].links]
            nt.links.new(em.outputs['Emission'], out.inputs['Surface'])
            tex = nt.nodes.new('ShaderNodeTexImage')
            tex.image = img
            for n in nt.nodes:
                n.select = False
            tex.select = True
            nt.nodes.active = tex
            undo.append((m, out, old, em, tex))
        bpy.ops.object.bake(type='EMIT', margin=4, use_clear=True)
        for m, out, old, em, tex in undo:
            nt = m.node_tree
            nt.nodes.remove(em)
            nt.nodes.remove(tex)
            if old:
                nt.links.new(old[0], out.inputs['Surface'])
    res['timing']['bake_s'] = round(time.time() - tb, 2)
except Exception as e:
    fail('bake', e)

try:
    px_r = np.array(imgs['rough'].pixels[:]).reshape(-1, 4)
    px_m = np.array(imgs['metal'].pixels[:]).reshape(-1, 4)
    mr = np.zeros_like(px_r)
    mr[:, 1] = px_r[:, 0]
    mr[:, 2] = px_m[:, 0]
    mr[:, 3] = 1
    img_mr = new_img('bake_mr', TEX_AUX, True)
    img_mr.pixels[:] = mr.ravel()
    save = {'color': imgs['color'], 'mr': img_mr}
    if any_emit:
        save['emit'] = imgs['emit']
    for k, img in save.items():
        img.filepath_raw = os.path.join(OUT, f'tex_{k}.png')
        img.file_format = 'PNG'
        img.save()
    if 'bake' in obj.data.uv_layers:
        for nm_ in [l.name for l in obj.data.uv_layers if l.name != 'bake']:
            obj.data.uv_layers.remove(obj.data.uv_layers[nm_])
    if len(obj.data.uv_layers):
        obj.data.uv_layers.active_index = 0
        obj.data.uv_layers[0].active_render = True
    fm = bpy.data.materials.new(f'{KIND}_atlas')
    fm.use_nodes = True
    nt = fm.node_tree
    b = nt.nodes['Principled BSDF']
    tc = nt.nodes.new('ShaderNodeTexImage'); tc.image = save['color']
    nt.links.new(tc.outputs['Color'], b.inputs['Base Color'])
    tm = nt.nodes.new('ShaderNodeTexImage'); tm.image = img_mr
    sp = nt.nodes.new('ShaderNodeSeparateColor')
    nt.links.new(tm.outputs['Color'], sp.inputs['Color'])
    nt.links.new(sp.outputs['Green'], b.inputs['Roughness'])
    nt.links.new(sp.outputs['Blue'], b.inputs['Metallic'])
    if any_emit:
        te = nt.nodes.new('ShaderNodeTexImage'); te.image = save['emit']
        nt.links.new(te.outputs['Color'], b.inputs['Emission Color'])
        b.inputs['Emission Strength'].default_value = min(3.0, max(1.0, emit_strength * 0.6))
    me.materials.clear()
    me.materials.append(fm)
    for p in me.polygons:
        p.material_index = 0
    for o in list(scn.objects):
        if o is not obj:
            bpy.data.objects.remove(o)
    glb = os.path.join(OUT, 'model.glb')
    bpy.ops.export_scene.gltf(filepath=glb, export_format='GLB', use_selection=False, export_apply=True, export_yup=True,
                              export_image_format='JPEG', export_jpeg_quality=90, export_materials='EXPORT',
                              export_animations=False, export_cameras=False, export_lights=False)
    res['stats']['glb_bytes'] = os.path.getsize(glb)
    res['stats']['emissive'] = any_emit
    res['ok'] = True
except Exception as e:
    fail('export', e)
done()
