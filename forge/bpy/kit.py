import bpy, bmesh, math, random
from mathutils import Vector, Matrix, Euler

_N = [0]
_RNG = random.Random(7)


def _nm(n):
    _N[0] += 1
    return f"{n}_{_N[0]:03d}"


def _srgb_to_lin(c):
    return c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4


def col(c):
    if isinstance(c, str):
        h = c.lstrip('#')
        c = tuple(int(h[i:i + 2], 16) / 255 for i in (0, 2, 4))
    c = tuple(c)[:3]
    return tuple(_srgb_to_lin(max(0.0, min(1.0, float(v)))) for v in c) + (1.0,)


def _sock(node, name, kind=None, out=False):
    socks = node.outputs if out else node.inputs
    for s in socks:
        if s.name == name and (kind is None or s.type == kind):
            return s
    raise KeyError(name)


def _mix(nt, fac, a, b):
    m = nt.nodes.new('ShaderNodeMix')
    m.data_type = 'RGBA'
    fs = _sock(m, 'Factor', 'VALUE')
    if isinstance(fac, (int, float)):
        fs.default_value = fac
    else:
        nt.links.new(fac, fs)
    for nm_, v in (('A', a), ('B', b)):
        s = _sock(m, nm_, 'RGBA')
        if isinstance(v, tuple):
            s.default_value = v
        else:
            nt.links.new(v, s)
    return _sock(m, 'Result', 'RGBA', out=True)


def _math(nt, op, a, b=0.0, clamp=False):
    n = nt.nodes.new('ShaderNodeMath')
    n.operation = op
    n.use_clamp = clamp
    for i, v in enumerate((a, b)):
        if isinstance(v, (int, float)):
            n.inputs[i].default_value = v
        else:
            nt.links.new(v, n.inputs[i])
    return n.outputs[0]


def _maprange(nt, v, fmin, fmax, tmin=0.0, tmax=1.0):
    n = nt.nodes.new('ShaderNodeMapRange')
    n.clamp = True
    nt.links.new(v, n.inputs['Value'])
    n.inputs['From Min'].default_value = fmin
    n.inputs['From Max'].default_value = fmax
    n.inputs['To Min'].default_value = tmin
    n.inputs['To Max'].default_value = tmax
    return n.outputs['Result']


def material(name='mat', color=(0.5, 0.5, 0.5), metallic=0.0, rough=0.5, wear=0.0, edge_color=None, edge_metallic=None,
             dirt=0.3, dirt_color=(0.12, 0.1, 0.08), grunge=0.15, grain=0.0, grain_color=None, emission=None,
             emission_strength=0.0, edge_width=0.012):
    rough = float(rough)
    metallic = float(metallic)
    m = bpy.data.materials.new(_nm(name))
    m.use_nodes = True
    nt = m.node_tree
    b = nt.nodes['Principled BSDF']
    base = col(color)
    cur = base
    tc = nt.nodes.new('ShaderNodeTexCoord')
    if grunge > 0:
        nz = nt.nodes.new('ShaderNodeTexNoise')
        nz.inputs['Scale'].default_value = 9.0
        nz.inputs['Detail'].default_value = 4.0
        nt.links.new(tc.outputs['Object'], nz.inputs['Vector'])
        f = _maprange(nt, nz.outputs['Fac'], 0.3, 0.7)
        dark = tuple(v * (1 - 0.55 * grunge) for v in base[:3]) + (1.0,)
        light = tuple(min(1.0, v * (1 + 0.45 * grunge)) for v in base[:3]) + (1.0,)
        cur = _mix(nt, f, dark, light)
    if grain > 0:
        mp = nt.nodes.new('ShaderNodeMapping')
        mp.inputs['Scale'].default_value = (40.0, 2.0, 40.0)
        nt.links.new(tc.outputs['Object'], mp.inputs['Vector'])
        wv = nt.nodes.new('ShaderNodeTexWave')
        wv.inputs['Scale'].default_value = 1.5
        wv.inputs['Distortion'].default_value = 6.0
        nt.links.new(mp.outputs['Vector'], wv.inputs['Vector'])
        gc = col(grain_color) if grain_color else tuple(v * 0.55 for v in base[:3]) + (1.0,)
        cur = _mix(nt, _math(nt, 'MULTIPLY', wv.outputs['Fac'], grain), cur, gc)
    ao = nt.nodes.new('ShaderNodeAmbientOcclusion')
    ao.inputs['Distance'].default_value = 0.08
    ao.samples = 8
    cav = _maprange(nt, ao.outputs['AO'], 0.35, 0.95, 1.0, 0.0)
    nz2 = nt.nodes.new('ShaderNodeTexNoise')
    nz2.inputs['Scale'].default_value = 22.0
    nz2.inputs['Detail'].default_value = 6.0
    nt.links.new(tc.outputs['Object'], nz2.inputs['Vector'])
    if dirt > 0:
        d = _math(nt, 'MULTIPLY', cav, _maprange(nt, nz2.outputs['Fac'], 0.3, 0.65, 0.4, 1.0))
        cur = _mix(nt, _math(nt, 'MULTIPLY', d, dirt, clamp=True), cur, col(dirt_color))
    edge = None
    if wear > 0:
        bv = nt.nodes.new('ShaderNodeBevel')
        bv.samples = 8
        bv.inputs['Radius'].default_value = edge_width
        geo = nt.nodes.new('ShaderNodeNewGeometry')
        dp = nt.nodes.new('ShaderNodeVectorMath')
        dp.operation = 'DOT_PRODUCT'
        nt.links.new(bv.outputs['Normal'], dp.inputs[0])
        nt.links.new(geo.outputs['Normal'], dp.inputs[1])
        e = _maprange(nt, _sock(dp, 'Value', out=True), 0.985, 0.85)
        e = _math(nt, 'MULTIPLY', e, _maprange(nt, nz2.outputs['Fac'], 0.35, 0.6, 0.3, 1.0))
        edge = _math(nt, 'MULTIPLY', e, min(1.0, wear * 1.4), clamp=True)
        ec = col(edge_color) if edge_color is not None else tuple(min(1.0, v * 1.8 + 0.08) for v in base[:3]) + (1.0,)
        cur = _mix(nt, edge, cur, ec)
    if isinstance(cur, tuple):
        b.inputs['Base Color'].default_value = cur
    else:
        nt.links.new(cur, b.inputs['Base Color'])
    r = rough
    if dirt > 0:
        r = _math(nt, 'ADD', _math(nt, 'MULTIPLY', cav, 0.25 * dirt), rough, clamp=True)
    if edge is not None:
        r = _math(nt, 'SUBTRACT', r, _math(nt, 'MULTIPLY', edge, 0.25), clamp=True)
    if isinstance(r, float):
        b.inputs['Roughness'].default_value = r
    else:
        nt.links.new(r, b.inputs['Roughness'])
    if edge is not None and edge_metallic is not None and edge_metallic != metallic:
        mm = _math(nt, 'ADD', _math(nt, 'MULTIPLY', edge, edge_metallic - metallic), metallic, clamp=True)
        nt.links.new(mm, b.inputs['Metallic'])
    else:
        b.inputs['Metallic'].default_value = metallic
    if emission is not None and emission_strength > 0:
        b.inputs['Emission Color'].default_value = col(emission)
        b.inputs['Emission Strength'].default_value = emission_strength
    m['kit'] = True
    return m


def mat_metal(color=(0.55, 0.56, 0.6), rough=0.4, wear=0.5, dirt=0.5):
    return material('metal', color, metallic=1.0, rough=rough, wear=wear, dirt=dirt, grunge=0.2)


def mat_paint(color=(0.6, 0.15, 0.1), wear=0.5, dirt=0.4, metal_under=(0.7, 0.7, 0.72), rough=0.55):
    return material('paint', color, metallic=0.1, rough=rough, wear=wear, edge_color=metal_under, edge_metallic=1.0,
                    dirt=dirt, grunge=0.25)


def mat_brass(color=(0.78, 0.6, 0.25), wear=0.4, dirt=0.5):
    return material('brass', color, metallic=1.0, rough=0.35, wear=wear, dirt=dirt, dirt_color=(0.15, 0.12, 0.04), grunge=0.2)


def mat_wood(color=(0.45, 0.25, 0.12), dirt=0.4):
    return material('wood', color, rough=0.7, wear=0.25, dirt=dirt, grunge=0.15, grain=0.6)


def mat_leather(color=(0.35, 0.2, 0.12), dirt=0.4):
    return material('leather', color, rough=0.75, wear=0.3, dirt=dirt, grunge=0.3)


def mat_bone(color=(0.86, 0.8, 0.64), dirt=0.6):
    return material('bone', color, rough=0.6, wear=0.3, dirt=dirt, dirt_color=(0.3, 0.2, 0.1), grunge=0.3)


def mat_rubber(color=(0.08, 0.08, 0.09)):
    return material('rubber', color, rough=0.85, wear=0.15, dirt=0.2, grunge=0.1)


def mat_cloth(color=(0.5, 0.42, 0.3), dirt=0.4):
    return material('cloth', color, rough=0.9, wear=0.0, dirt=dirt, grunge=0.35)


def mat_glow(color=(1.0, 0.5, 0.1), strength=2.5):
    return material('glow', color, rough=0.3, wear=0.0, dirt=0.0, grunge=0.1, emission=color, emission_strength=strength)


def mat_crystal(color=(0.55, 0.85, 1.0), glow=0.6):
    return material('crystal', color, rough=0.15, wear=0.8, edge_color=(0.95, 1.0, 1.0), dirt=0.0, grunge=0.25,
                    emission=color, emission_strength=glow)


_DEF = []


def default_mat():
    if not _DEF:
        _DEF.append(mat_metal((0.5, 0.5, 0.52)))
    return _DEF[0]


_AX = {'X': (1, 0, 0), '+X': (1, 0, 0), '-X': (-1, 0, 0), 'Y': (0, 1, 0), '+Y': (0, 1, 0), '-Y': (0, -1, 0),
       'Z': (0, 0, 1), '+Z': (0, 0, 1), '-Z': (0, 0, -1)}


def _axvec(axis):
    if isinstance(axis, str):
        return Vector(_AX[axis.upper()])
    return Vector(axis).normalized()


def _axis_mat(axis):
    d = _axvec(axis)
    if abs(d.z) > 0.9999:
        return Matrix.Identity(4) if d.z > 0 else Matrix.Rotation(math.pi, 4, 'X')
    return d.to_track_quat('Z', 'Y').to_matrix().to_4x4()


def _perp(axis):
    d = _axvec(axis)
    ref = Vector((0, 0, 1)) if abs(d.z) < 0.9 else Vector((1, 0, 0))
    u = d.cross(ref).normalized()
    v = d.cross(u).normalized()
    return u, v


def _make(bm, name, mat, loc, rot):
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    bm.free()
    ob = bpy.data.objects.new(name, me)
    bpy.context.scene.collection.objects.link(ob)
    ob.location = Vector(loc)
    ob.rotation_euler = Euler([math.radians(a) for a in rot], 'XYZ')
    me.materials.append(mat if mat is not None else default_mat())
    return ob


def _add_bevel(ob, width, segments=1, angle=40):
    if width and width > 0:
        md = ob.modifiers.new('bevel', 'BEVEL')
        md.width = width
        md.segments = max(1, int(segments))
        md.limit_method = 'ANGLE'
        md.angle_limit = math.radians(angle)
        md.use_clamp_overlap = True
    return ob


def bevel(obj, width=0.005, segments=1, angle=40):
    return _add_bevel(obj, width, segments, angle)


def box(size=(0.1, 0.1, 0.1), loc=(0, 0, 0), rot=(0, 0, 0), mat=None, bevel=0.0, segments=1, name='box'):
    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=1.0)
    bmesh.ops.scale(bm, vec=Vector(size), verts=bm.verts)
    return _add_bevel(_make(bm, _nm(name), mat, loc, rot), bevel, segments)


def bevel_box(size=(0.1, 0.1, 0.1), loc=(0, 0, 0), rot=(0, 0, 0), mat=None, bevel=0.006, segments=2, name='bbox'):
    return box(size, loc, rot, mat, bevel, segments, name)


def taper_box(size=(0.1, 0.1, 0.1), end_scale=(0.5, 0.5), axis='Y', end_shift=(0.0, 0.0), loc=(0, 0, 0), rot=(0, 0, 0),
              mat=None, bevel=0.0, name='taper'):
    a = {'X': 0, 'Y': 1, 'Z': 2}[axis.upper().strip('+')]
    o = [i for i in range(3) if i != a]
    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=1.0)
    bmesh.ops.scale(bm, vec=Vector(size), verts=bm.verts)
    for v in bm.verts:
        if v.co[a] > 0:
            for k, i in enumerate(o):
                v.co[i] = v.co[i] * end_scale[k] + end_shift[k]
    bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=1e-6)
    return _add_bevel(_make(bm, _nm(name), mat, loc, rot), bevel, 1)


def cyl(radius=0.05, depth=0.2, loc=(0, 0, 0), rot=(0, 0, 0), axis='Y', verts=16, mat=None, r2=None, bevel=0.0, name='cyl'):
    bm = bmesh.new()
    bmesh.ops.create_cone(bm, cap_ends=True, cap_tris=False, segments=max(3, int(verts)), radius1=radius,
                          radius2=radius if r2 is None else r2, depth=depth)
    bmesh.ops.transform(bm, matrix=_axis_mat(axis), verts=bm.verts)
    return _add_bevel(_make(bm, _nm(name), mat, loc, rot), bevel, 1)


def cone(r1=0.05, r2=0.0, depth=0.1, loc=(0, 0, 0), rot=(0, 0, 0), axis='Y', verts=12, mat=None, name='cone'):
    return cyl(r1, depth, loc, rot, axis, verts, mat, r2=r2, name=name)


def sphere(radius=0.05, loc=(0, 0, 0), rot=(0, 0, 0), scale=(1, 1, 1), segments=12, rings=8, mat=None, name='sphere'):
    bm = bmesh.new()
    bmesh.ops.create_uvsphere(bm, u_segments=max(3, int(segments)), v_segments=max(2, int(rings)), radius=radius)
    bmesh.ops.scale(bm, vec=Vector(scale), verts=bm.verts)
    return _make(bm, _nm(name), mat, loc, rot)


def ico(radius=0.05, loc=(0, 0, 0), rot=(0, 0, 0), subdiv=1, scale=(1, 1, 1), mat=None, name='ico'):
    bm = bmesh.new()
    bmesh.ops.create_icosphere(bm, subdivisions=max(1, int(subdiv)), radius=radius)
    bmesh.ops.scale(bm, vec=Vector(scale), verts=bm.verts)
    return _make(bm, _nm(name), mat, loc, rot)


def lathe(profile, axis='Y', segments=16, loc=(0, 0, 0), rot=(0, 0, 0), mat=None, closed=False, cap=True, name='lathe'):
    segments = max(3, int(segments))
    bm = bmesh.new()
    rings = []
    for r, h in profile:
        if r <= 1e-7:
            rings.append([bm.verts.new((0, 0, h))])
        else:
            rings.append([bm.verts.new((r * math.cos(2 * math.pi * i / segments), r * math.sin(2 * math.pi * i / segments), h))
                          for i in range(segments)])
    pairs = list(zip(rings[:-1], rings[1:]))
    if closed:
        pairs.append((rings[-1], rings[0]))
    for a, b in pairs:
        if len(a) == 1 and len(b) == 1:
            continue
        for i in range(segments):
            j = (i + 1) % segments
            if len(a) == 1:
                bm.faces.new((a[0], b[i], b[j]))
            elif len(b) == 1:
                bm.faces.new((a[i], a[j], b[0]))
            else:
                bm.faces.new((a[i], a[j], b[j], b[i]))
    if not closed and cap:
        for ring in (rings[0], rings[-1]):
            if len(ring) > 2:
                try:
                    bm.faces.new(ring)
                except ValueError:
                    pass
    bmesh.ops.transform(bm, matrix=_axis_mat(axis), verts=bm.verts)
    return _make(bm, _nm(name), mat, loc, rot)


def extrude_profile(points, thickness=0.02, loc=(0, 0, 0), rot=(0, 0, 0), plane='YZ', mat=None, bevel=0.0, name='plate'):
    t = thickness / 2
    bm = bmesh.new()

    def P(a, b, s):
        if plane == 'YZ':
            return (s, a, b)
        if plane == 'XY':
            return (a, b, s)
        return (a, s, b)
    v0 = [bm.verts.new(P(a, b, -t)) for a, b in points]
    v1 = [bm.verts.new(P(a, b, t)) for a, b in points]
    n = len(points)
    bm.faces.new(list(reversed(v0)))
    bm.faces.new(v1)
    for i in range(n):
        j = (i + 1) % n
        bm.faces.new((v0[i], v0[j], v1[j], v1[i]))
    return _add_bevel(_make(bm, _nm(name), mat, loc, rot), bevel, 1)


def tube(points, radius=0.01, verts=8, smooth=True, radii=None, mat=None, caps=True, name='tube'):
    cu = bpy.data.curves.new(_nm(name), 'CURVE')
    cu.dimensions = '3D'
    cu.bevel_depth = radius
    cu.bevel_resolution = max(0, int(verts) // 4 - 1)
    cu.use_fill_caps = caps
    cu.resolution_u = 5 if smooth else 1
    pts = [Vector(p) for p in points]
    if smooth:
        sp = cu.splines.new('BEZIER')
        sp.bezier_points.add(len(pts) - 1)
        for i, p in enumerate(pts):
            bp = sp.bezier_points[i]
            bp.co = p
            bp.handle_left_type = bp.handle_right_type = 'AUTO'
            bp.radius = radii[i] if radii else 1.0
    else:
        sp = cu.splines.new('POLY')
        sp.points.add(len(pts) - 1)
        for i, p in enumerate(pts):
            sp.points[i].co = (p.x, p.y, p.z, 1.0)
            sp.points[i].radius = radii[i] if radii else 1.0
    ob = bpy.data.objects.new(cu.name, cu)
    bpy.context.scene.collection.objects.link(ob)
    bpy.context.view_layer.update()
    dg = bpy.context.evaluated_depsgraph_get()
    me = bpy.data.meshes.new_from_object(ob.evaluated_get(dg))
    mob = bpy.data.objects.new(cu.name + 'm', me)
    bpy.context.scene.collection.objects.link(mob)
    bpy.data.objects.remove(ob)
    me.materials.clear()
    me.materials.append(mat if mat is not None else default_mat())
    return mob


def cable(points, radius=0.008, sag=0.0, verts=6, mat=None, name='cable'):
    pts = [Vector(p) for p in points]
    if sag and len(pts) > 1:
        out = [pts[0]]
        for a, b in zip(pts[:-1], pts[1:]):
            out.append((a + b) / 2 - Vector((0, 0, sag)))
            out.append(b)
        pts = out
    return tube([tuple(p) for p in pts], radius, verts, True, mat=mat or mat_rubber(), name=name)


def ring(radius=0.05, width=0.02, thickness=0.006, loc=(0, 0, 0), rot=(0, 0, 0), axis='Y', verts=16, mat=None, name='ring'):
    w = width / 2
    prof = [(radius, -w), (radius + thickness, -w), (radius + thickness, w), (radius, w)]
    return lathe(prof, axis, verts, loc, rot, mat, closed=True, name=name)


def torus(major=0.05, minor=0.01, loc=(0, 0, 0), rot=(0, 0, 0), axis='Y', verts=16, minor_verts=6, mat=None, name='torus'):
    prof = [(major + minor * math.cos(2 * math.pi * k / minor_verts), minor * math.sin(2 * math.pi * k / minor_verts))
            for k in range(minor_verts)]
    return lathe(prof, axis, verts, loc, rot, mat, closed=True, name=name)


def barrel(length=0.4, radius=0.02, loc=(0, 0, 0), rot=(0, 0, 0), axis='Y', bore=0.6, verts=12, muzzle=0.0, mat=None, name='barrel'):
    L = length / 2
    rb = radius * bore
    depth = min(length * 0.3, radius * 4)
    prof = [(0, -L), (radius, -L)]
    if muzzle > 0:
        prof += [(radius, L - length * 0.08), (radius * (1 + muzzle), L - length * 0.07), (radius * (1 + muzzle), L)]
    else:
        prof += [(radius, L)]
    prof += [(rb, L), (rb, L - depth), (0, L - depth)]
    return lathe(prof, axis, verts, loc, rot, mat, name=name)


def barrel_cluster(n=6, cluster_radius=0.05, barrel_radius=0.018, length=0.6, loc=(0, 0, 0), axis='Y', mat=None,
                   plate_mat=None, plates=(0.12, 0.88), verts=10, name='cluster'):
    d = _axvec(axis)
    u, v = _perp(axis)
    c = Vector(loc)
    objs = []
    for i in range(n):
        a = 2 * math.pi * i / n
        p = c + cluster_radius * (math.cos(a) * u + math.sin(a) * v)
        objs.append(barrel(length, barrel_radius, tuple(p), axis=axis, verts=verts, mat=mat, name=name + '_b'))
    objs.append(cyl(cluster_radius * 0.55, length * 0.98, tuple(c), axis=axis, verts=verts, mat=plate_mat or mat))
    for f in plates:
        p = c + d * (length * (f - 0.5))
        objs.append(cyl(cluster_radius + barrel_radius * 1.5, length * 0.05, tuple(p), axis=axis, verts=max(verts, 12),
                        mat=plate_mat or mat, bevel=0.002))
    return objs


def grip(height=0.12, depth=0.045, width=0.034, angle=15, loc=(0, 0, 0), rot=(0, 0, 0), grooves=3, mat=None, bevel=0.004, name='grip'):
    h, dd = height, depth / 2
    pts = [(dd, 0.0)]
    g = max(0, int(grooves))
    for i in range(g):
        z0 = -h * (0.12 + 0.76 * i / max(1, g))
        z1 = -h * (0.12 + 0.76 * (i + 0.5) / max(1, g))
        pts += [(dd, z0), (dd - depth * 0.12, z1)]
    pts += [(dd, -h * 0.9), (dd * 0.8, -h), (-dd * 1.15, -h), (-dd * 1.2, -h * 0.85), (-dd, 0.0)]
    t = math.tan(math.radians(angle))
    pts = [(y + z * t, z) for y, z in pts]
    return extrude_profile(pts, width, loc, rot, 'YZ', mat, bevel, name)


def scope(length=0.2, radius=0.018, loc=(0, 0, 0), axis='Y', mat=None, lens_mat=None, mounts=True, name='scope'):
    L = length / 2
    r = radius
    prof = [(0, -L), (r * 1.4, -L), (r * 1.4, -L + 0.16 * length), (r, -L + 0.28 * length), (r, L - 0.3 * length),
            (r * 1.6, L - 0.12 * length), (r * 1.6, L), (0, L)]
    objs = [lathe(prof, axis, 14, loc, mat=mat, name=name)]
    lm = lens_mat or mat_glow((0.3, 0.8, 1.0), 1.5)
    d = _axvec(axis)
    c = Vector(loc)
    objs.append(cyl(r * 1.45, 0.004, tuple(c + d * (L + 0.001)), axis=axis, verts=14, mat=lm))
    objs.append(cyl(r * 1.25, 0.004, tuple(c - d * (L + 0.001)), axis=axis, verts=14, mat=lm))
    if mounts:
        down = Vector((0, 0, -1))
        for f in (-0.22, 0.2):
            p = c + d * (length * f) + down * (r * 1.3)
            objs.append(box((r * 1.6, r * 1.6, r * 1.6), tuple(p), mat=mat, bevel=0.002))
    return objs


def canister(radius=0.02, length=0.08, loc=(0, 0, 0), axis='Y', glow_mat=None, cap_mat=None, verts=10, name='cell'):
    d = _axvec(axis)
    c = Vector(loc)
    gm = glow_mat or mat_glow((1.0, 0.5, 0.1), 2.5)
    cm = cap_mat or mat_metal((0.3, 0.3, 0.32))
    objs = [cyl(radius, length * 0.8, loc, axis=axis, verts=verts, mat=gm, name=name)]
    for s in (-1, 1):
        objs.append(cyl(radius * 1.15, length * 0.14, tuple(c + d * (s * length * 0.43)), axis=axis, verts=verts, mat=cm, bevel=0.0015))
    return objs


def rivet_ring(radius=0.05, count=8, loc=(0, 0, 0), axis='Y', size=0.005, mat=None, name='rivet'):
    u, v = _perp(axis)
    c = Vector(loc)
    m = mat or mat_metal((0.6, 0.6, 0.62))
    return [sphere(size, tuple(c + radius * (math.cos(2 * math.pi * i / count) * u + math.sin(2 * math.pi * i / count) * v)),
                   segments=6, rings=4, mat=m, name=name) for i in range(count)]


def rivet_line(start, end, count=5, size=0.005, mat=None, name='rivet'):
    a, b = Vector(start), Vector(end)
    m = mat or mat_metal((0.6, 0.6, 0.62))
    return [sphere(size, tuple(a.lerp(b, i / max(1, count - 1))), segments=6, rings=4, mat=m, name=name) for i in range(count)]


def spike(base_radius=0.01, length=0.05, loc=(0, 0, 0), direction=(0, 0, 1), sides=6, mat=None, name='spike'):
    bm = bmesh.new()
    bmesh.ops.create_cone(bm, cap_ends=True, cap_tris=False, segments=max(3, int(sides)), radius1=base_radius, radius2=0.0, depth=length)
    bmesh.ops.translate(bm, vec=Vector((0, 0, length / 2)), verts=bm.verts)
    bmesh.ops.transform(bm, matrix=_axis_mat(direction), verts=bm.verts)
    return _make(bm, _nm(name), mat, loc, (0, 0, 0))


def teeth_row(start, end, count=6, size=0.012, direction=(0, 0, -1), mat=None, name='tooth'):
    a, b = Vector(start), Vector(end)
    m = mat or mat_bone()
    return [spike(size * 0.45, size, tuple(a.lerp(b, i / max(1, count - 1))), direction, 4, m, name) for i in range(count)]


def crystal(length=0.15, radius=0.025, loc=(0, 0, 0), direction=(0, 0, 1), sides=6, tip=0.3, base_tip=0.12, mat=None, name='crystal'):
    prof = [(0, 0), (radius, length * base_tip), (radius, length * (1 - tip)), (0, length)]
    ob = lathe(prof, 'Z', sides, (0, 0, 0), mat=mat or mat_crystal(), name=name)
    ob.data.transform(_axis_mat(direction))
    ob.location = Vector(loc)
    return ob


def crystal_cluster(loc=(0, 0, 0), count=5, length=0.15, radius=0.025, spread=30, direction=(0, 0, 1), seed=1, mat=None, name='crystals'):
    rng = random.Random(seed)
    d = _axvec(direction)
    u, v = _perp(direction)
    m = mat or mat_crystal()
    out = []
    for i in range(count):
        a = math.radians(spread) * (0 if i == 0 else rng.uniform(0.4, 1.0))
        ph = rng.uniform(0, 2 * math.pi)
        dd = (d * math.cos(a) + (u * math.cos(ph) + v * math.sin(ph)) * math.sin(a)).normalized()
        s = 1.0 if i == 0 else rng.uniform(0.45, 0.8)
        out.append(crystal(length * s, radius * (0.6 + 0.4 * s), loc, tuple(dd), mat=m, name=name))
    return out


def gear(radius=0.04, teeth=12, thickness=0.012, loc=(0, 0, 0), rot=(0, 0, 0), axis='X', tooth_depth=0.25, mat=None, name='gear'):
    pts = []
    ri = radius * (1 - tooth_depth)
    for i in range(teeth):
        a0 = 2 * math.pi * i / teeth
        st = 2 * math.pi / teeth
        for f, r in ((0.0, ri), (0.15, radius), (0.5, radius), (0.65, ri)):
            a = a0 + st * f
            pts.append((r * math.cos(a), r * math.sin(a)))
    g = extrude_profile(pts, thickness, (0, 0, 0), plane='XY', mat=mat or mat_brass(), name=name)
    g.data.transform(_axis_mat(axis))
    g.location = Vector(loc)
    g.rotation_euler = Euler([math.radians(a) for a in rot], 'XYZ')
    hub = cyl(radius * 0.3, thickness * 1.6, loc, rot, axis=axis, verts=10, mat=mat or mat_brass())
    return [g, hub]


def bone(length=0.2, radius=0.012, loc=(0, 0, 0), rot=(0, 0, 0), axis='Y', mat=None, name='bone'):
    L = length / 2
    r = radius
    prof = [(0, -L), (r * 1.6, -L + 0.03 * length), (r * 2.0, -L + 0.1 * length), (r * 1.2, -L + 0.22 * length), (r, 0),
            (r * 1.2, L - 0.22 * length), (r * 2.0, L - 0.1 * length), (r * 1.6, L - 0.03 * length), (0, L)]
    return lathe(prof, axis, 8, loc, rot, mat or mat_bone(), name=name)


def wrap(radius=0.02, length=0.1, loc=(0, 0, 0), axis='Y', turns=6, thickness=0.005, mat=None, name='wrap'):
    d = _axvec(axis)
    u, v = _perp(axis)
    c = Vector(loc)
    n = max(8, int(turns * 8))
    pts = []
    for i in range(n + 1):
        t = i / n
        a = 2 * math.pi * turns * t
        pts.append(tuple(c + d * (length * (t - 0.5)) + (radius + thickness * 0.6) * (math.cos(a) * u + math.sin(a) * v)))
    return tube(pts, thickness, 4, smooth=False, mat=mat or mat_leather(), name=name)


def vents(size=(0.06, 0.004, 0.03), count=4, gap=0.01, loc=(0, 0, 0), rot=(0, 0, 0), along='Y', mat=None, name='vent'):
    d = _axvec(along)
    c = Vector(loc)
    step = (size[{'X': 0, 'Y': 1, 'Z': 2}[along.upper().strip('+-')]] + gap)
    return [box(size, tuple(c + d * (step * (i - (count - 1) / 2))), rot, mat, name=name) for i in range(count)]


def _apply_mods(ob):
    bpy.context.view_layer.update()
    dg = bpy.context.evaluated_depsgraph_get()
    me = bpy.data.meshes.new_from_object(ob.evaluated_get(dg))
    ob.modifiers.clear()
    old = ob.data
    ob.data = me
    if old.users == 0:
        bpy.data.meshes.remove(old)
    return ob


def copy(obj, loc=None, rot=None):
    n = obj.copy()
    n.data = obj.data.copy()
    bpy.context.scene.collection.objects.link(n)
    if loc is not None:
        n.location = Vector(loc)
    if rot is not None:
        n.rotation_euler = Euler([math.radians(a) for a in rot], 'XYZ')
    return n


def mirror(obj, axis='X'):
    i = {'X': 0, 'Y': 1, 'Z': 2}[axis.upper()]
    s = Matrix.Identity(4)
    s[i][i] = -1
    n = copy(obj)
    n.matrix_world = s @ obj.matrix_world
    return n


def array(obj, count=3, offset=(0, 0.05, 0)):
    out = [obj]
    for i in range(1, count):
        out.append(copy(obj, tuple(Vector(obj.location) + Vector(offset) * i)))
    return out


def radial(obj, count=6, axis='Y', center=(0, 0, 0)):
    out = [obj]
    c = Vector(center)
    for i in range(1, count):
        R = Matrix.Rotation(2 * math.pi * i / count, 4, _axvec(axis))
        n = copy(obj)
        n.matrix_world = Matrix.Translation(c) @ R @ Matrix.Translation(-c) @ obj.matrix_world
        out.append(n)
    return out


def boolean(target, cutter, op='DIFFERENCE'):
    md = target.modifiers.new('bool', 'BOOLEAN')
    md.operation = op
    md.solver = 'EXACT'
    md.object = cutter
    _apply_mods(target)
    bpy.data.objects.remove(cutter)
    return target


def join(objs, name='joined'):
    objs = [o for o in objs if o is not None]
    for o in objs:
        _apply_mods(o)
    with bpy.context.temp_override(active_object=objs[0], selected_editable_objects=objs, selected_objects=objs):
        bpy.ops.object.join()
    objs[0].name = _nm(name)
    return objs[0]


def slice_along(obj, axis='Y', cuts=6):
    _apply_mods(obj)
    i = {'X': 0, 'Y': 1, 'Z': 2}[axis.upper()]
    bm = bmesh.new()
    bm.from_mesh(obj.data)
    lo = min(v.co[i] for v in bm.verts)
    hi = max(v.co[i] for v in bm.verts)
    no = Vector((0, 0, 0))
    no[i] = 1
    for k in range(1, cuts + 1):
        co = Vector((0, 0, 0))
        co[i] = lo + (hi - lo) * k / (cuts + 1)
        geom = list(bm.verts) + list(bm.edges) + list(bm.faces)
        bmesh.ops.bisect_plane(bm, geom=geom, plane_co=co, plane_no=no)
    bm.to_mesh(obj.data)
    bm.free()
    return obj


def deform(obj, mode='BEND', amount=30.0, axis='Z', cuts=8):
    if cuts:
        long_ax = max(range(3), key=lambda k: obj.dimensions[k])
        slice_along(obj, 'XYZ'[long_ax], cuts)
    md = obj.modifiers.new('deform', 'SIMPLE_DEFORM')
    md.deform_method = mode.upper()
    md.deform_axis = axis.upper()
    md.angle = math.radians(amount) if mode.upper() in ('BEND', 'TWIST') else 0
    if mode.upper() in ('TAPER', 'STRETCH'):
        md.factor = amount
    _apply_mods(obj)
    return obj


def subsurf(obj, levels=1):
    md = obj.modifiers.new('subsurf', 'SUBSURF')
    md.levels = levels
    md.render_levels = levels
    return obj


def solidify(obj, thickness=0.005):
    md = obj.modifiers.new('solidify', 'SOLIDIFY')
    md.thickness = thickness
    return obj


def flat(obj):
    obj['flat'] = True
    return obj


def panel_lines(obj, axis='Y', count=3, positions=None, width=0.005, grow=0.0015, mat=None):
    _apply_mods(obj)
    i = {'X': 0, 'Y': 1, 'Z': 2}[axis.upper()]
    ws = [obj.matrix_world @ v.co for v in obj.data.vertices]
    lo = min(p[i] for p in ws)
    hi = max(p[i] for p in ws)
    mn = Vector([min(p[k] for p in ws) for k in range(3)])
    mx = Vector([max(p[k] for p in ws) for k in range(3)])
    pos = positions or [(k + 1) / (count + 1) for k in range(count)]
    m = mat or material('seam', (0.06, 0.06, 0.07), rough=0.8, dirt=0.0, grunge=0.0)
    out = []
    for f in pos:
        src = copy(obj)
        _apply_mods(src)
        bm = bmesh.new()
        bm.from_mesh(src.data)
        for v in bm.verts:
            v.co += v.normal * grow
        bm.to_mesh(src.data)
        bm.free()
        src.data.materials.clear()
        src.data.materials.append(m)
        size = (mx - mn) * 2 + Vector((0.05, 0.05, 0.05))
        size[i] = width
        cen = (mx + mn) / 2
        cen[i] = lo + (hi - lo) * f
        slab = box(tuple(size), tuple(cen))
        out.append(boolean(src, slab, 'INTERSECT'))
    return out


SOCKETS = {}


def socket(name, loc):
    key = str(name).strip().lower()
    SOCKETS[key] = tuple(float(v) for v in loc)[:3]
    return SOCKETS[key]
