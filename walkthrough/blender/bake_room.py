# Bake an AnyCloset walkthrough export (room.glb + lighting.json) with Cycles.
# Usage, from the extracted package or from walkthrough/:
#   blender -b --python bake_room.py -- INPUT_DIR OUTPUT_DIR [--spp 32] [--res 1024]
# Optional: --preview-only  --no-solidify  --floor-res 1024  --layers sky,spots
# Needs Blender 4.2. HDRI: ../hdri/meadow_2_1k.hdr (CC0 Poly Haven meadow_2) or WALKTHROUGH_HDRI.
import bpy, sys, os, math, json, time, shutil
import numpy as np
from mathutils import Vector, Matrix

BAKE_OF = {
    'floor': 'floor',
    'wall': 'shell', 'ceiling': 'shell', 'skirting': 'shell', 'shell': 'shell',
    'cabinet': 'props', 'furniture': 'props', 'door': 'props', 'window': 'props', 'emitter': 'props',
}

def args_after_dd():
    argv = sys.argv
    if '--' in argv:
        argv = argv[argv.index('--') + 1:]
    else:
        argv = []
    opts = {'spp': 32, 'res': 1024, 'floor_res': None, 'preview_only': False, 'no_solidify': False, 'layers': ('sun', 'sky', 'spots')}
    pos = []
    i = 0
    while i < len(argv):
        a = argv[i]
        if a == '--spp':
            opts['spp'] = int(argv[i + 1]); i += 2
        elif a == '--res':
            opts['res'] = int(argv[i + 1]); i += 2
        elif a == '--floor-res':
            opts['floor_res'] = int(argv[i + 1]); i += 2
        elif a == '--preview-only':
            opts['preview_only'] = True; i += 1
        elif a == '--no-solidify':
            opts['no_solidify'] = True; i += 1
        elif a == '--layers':
            opts['layers'] = tuple(x for x in argv[i + 1].split(',') if x in ('sun', 'sky', 'spots'))
            i += 2
        else:
            pos.append(a); i += 1
    if len(pos) < 2:
        print('usage: blender -b --python bake_room.py -- INPUT_DIR OUTPUT_DIR [--spp 32] [--res 1024] [--floor-res N] [--preview-only] [--no-solidify]')
        sys.exit(2)
    if opts['floor_res'] is None:
        opts['floor_res'] = opts['res']
    return pos[0], pos[1], opts

def yup_to_blender(x, y, z):
    return Vector((x, -z, y))

def role_of(obj):
    if 'role' in obj.keys():
        return str(obj['role'])
    name = obj.name.lower()
    for key in ('floor', 'ceiling', 'skirting', 'wall', 'glass', 'emitter', 'door', 'window', 'furniture', 'cabinet', 'shell'):
        if name.startswith(key):
            return key
    return ''

def bsdf(mat):
    if not mat or not getattr(mat, 'use_nodes', False) or not mat.node_tree:
        return None
    for n in mat.node_tree.nodes:
        if n.type == 'BSDF_PRINCIPLED':
            return n
    return None

def set_sock(node, names, value):
    for name in names:
        if name in node.inputs:
            sock = node.inputs[name]
            tree = sock.id_data
            for link in list(sock.links):
                tree.links.remove(link)
            sock.default_value = value
            return True
    return False

def find_hdri(root, input_dir):
    cands = []
    env = os.environ.get('WALKTHROUGH_HDRI')
    if env:
        cands.append(env)
    cands += [
        os.path.join(root, 'hdri', 'meadow_2_1k.hdr'),
        os.path.join(os.path.dirname(input_dir), 'hdri', 'meadow_2_1k.hdr'),
        os.path.join(input_dir, 'meadow_2_1k.hdr'),
    ]
    for c in cands:
        if c and os.path.isfile(c):
            return c
    return None

def clear_scene():
    bpy.ops.wm.read_factory_settings(use_empty=True)

def import_glb(path):
    bpy.ops.import_scene.gltf(filepath=path)
    meshes = [o for o in bpy.context.scene.objects if o.type == 'MESH']
    if not meshes:
        raise RuntimeError('glTF contained no meshes')
    bpy.ops.object.select_all(action='DESELECT')
    for o in meshes:
        o.select_set(True)
    bpy.context.view_layer.objects.active = meshes[0]
    bpy.ops.object.parent_clear(type='CLEAR_KEEP_TRANSFORM')
    bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
    print('IMPORTED', len(meshes), 'meshes', flush=True)
    return [o for o in bpy.context.scene.objects if o.type == 'MESH']

def linearize_images():
    # Editor textures are authored for a linear renderer (no sRGB decode). Match that in the bake.
    for img in bpy.data.images:
        try:
            img.colorspace_settings.name = 'Non-Color'
        except Exception:
            pass

def kill_fake_emission(obj):
    role = role_of(obj)
    if role not in ('wall', 'ceiling', 'floor', 'skirting', 'shell'):
        return
    for m in obj.data.materials:
        node = bsdf(m)
        if not node:
            continue
        set_sock(node, ('Emission Strength',), 0.0)

def setup_glass(obj):
    for m in obj.data.materials:
        if not m:
            continue
        m.name = 'glass'
        node = bsdf(m)
        if not node:
            continue
        set_sock(node, ('Transmission Weight', 'Transmission'), 1.0)
        set_sock(node, ('Roughness',), 0.04)
        set_sock(node, ('Alpha',), 1.0)
        set_sock(node, ('IOR',), 1.45)
        try:
            m.blend_method = 'HASHED'
            m.shadow_method = 'NONE'
        except Exception:
            pass
        try:
            obj.visible_shadow = False
        except Exception:
            pass

def setup_emitter(obj):
    for m in obj.data.materials:
        if not m:
            continue
        m.name = 'emitter'
        node = bsdf(m)
        if not node:
            continue
        set_sock(node, ('Emission Strength',), 8.0)
        set_sock(node, ('Emission Color', 'Emission'), (1.0, 0.95, 0.88, 1.0))

def ensure_uv0(obj):
    me = obj.data
    if not me.uv_layers:
        me.uv_layers.new(name='UVMap')
    else:
        me.uv_layers[0].name = 'UVMap'
    for m in me.materials:
        if not m or not m.use_nodes:
            continue
        for n in m.node_tree.nodes:
            if n.type == 'UVMAP':
                n.uv_map = 'UVMap'

def solidify_walls(meshes, center, enabled):
    if not enabled:
        return
    for obj in list(meshes):
        if role_of(obj) != 'wall':
            continue
        bpy.ops.object.select_all(action='DESELECT')
        obj.select_set(True)
        bpy.context.view_layer.objects.active = obj
        # Flip if the plane faces out of the room, so thickness grows outward.
        me = obj.data
        me.update()
        nsum = Vector((0, 0, 0))
        c = Vector((0, 0, 0))
        for p in me.polygons:
            nsum += p.normal
            c += p.center
        if len(me.polygons):
            c /= len(me.polygons)
            if nsum.length > 1e-8 and nsum.normalized().dot((center - c).normalized()) < 0:
                bpy.ops.object.mode_set(mode='EDIT')
                bpy.ops.mesh.select_all(action='SELECT')
                bpy.ops.mesh.flip_normals()
                bpy.ops.object.mode_set(mode='OBJECT')
        mod = obj.modifiers.new('reveal', 'SOLIDIFY')
        mod.thickness = 0.08
        mod.offset = -1
        mod.use_even_offset = True
        try:
            bpy.ops.object.modifier_apply(modifier=mod.name)
            print('SOLIDIFY', obj.name, flush=True)
        except Exception as e:
            print('SOLIDIFY_SKIP', obj.name, e, flush=True)
            obj.modifiers.remove(mod)

def unique_materials(obj):
    for i, m in enumerate(list(obj.data.materials)):
        if m:
            obj.data.materials[i] = m.copy()

def join_group(objs, name):
    if not objs:
        return None
    bpy.ops.object.select_all(action='DESELECT')
    for o in objs:
        ensure_uv0(o)
        o.select_set(True)
    bpy.context.view_layer.objects.active = objs[0]
    if len(objs) > 1:
        bpy.ops.object.join()
    o = bpy.context.view_layer.objects.active
    o.name = name
    unique_materials(o)
    return o

def unwrap_lightmap(obj, kind):
    me = obj.data
    if 'LM' in me.uv_layers:
        lm = me.uv_layers['LM']
    else:
        lm = me.uv_layers.new(name='LM')
    me.uv_layers.active = lm
    bpy.ops.object.select_all(action='DESELECT')
    obj.select_set(True)
    bpy.context.view_layer.objects.active = obj
    bpy.ops.object.mode_set(mode='EDIT')
    bpy.ops.mesh.select_all(action='SELECT')
    if kind == 'floor':
        bpy.ops.uv.cube_project(cube_size=1.0, correct_aspect=True, scale_to_bounds=True)
    else:
        bpy.ops.uv.smart_project(angle_limit=math.radians(66), island_margin=0.004, area_weight=0.0, scale_to_bounds=True)
        try:
            bpy.ops.uv.pack_islands(margin=0.004)
        except TypeError:
            bpy.ops.uv.pack_islands()
    bpy.ops.object.mode_set(mode='OBJECT')

def bake_group(obj, name, res, spp, out_dir):
    sc = bpy.context.scene
    sc.cycles.samples = spp
    sc.cycles.use_denoising = False
    im = bpy.data.images.new('lm_' + name, res, res, float_buffer=True, alpha=False)
    try:
        im.colorspace_settings.name = 'Non-Color'
    except Exception:
        pass
    for m in obj.data.materials:
        if not m or not m.node_tree:
            continue
        nt = m.node_tree
        for node in list(nt.nodes):
            if node.name == 'BAKE_TARGET':
                nt.nodes.remove(node)
        n = nt.nodes.new('ShaderNodeTexImage')
        n.image = im
        n.name = 'BAKE_TARGET'
        for node in nt.nodes:
            node.select = False
        n.select = True
        nt.nodes.active = n
    obj.data.uv_layers.active = obj.data.uv_layers['LM']
    bpy.ops.object.select_all(action='DESELECT')
    obj.select_set(True)
    bpy.context.view_layer.objects.active = obj
    t0 = time.time()
    bpy.ops.object.bake(type='DIFFUSE', pass_filter={'DIRECT', 'INDIRECT'}, margin=8, use_clear=True)
    raw = os.path.join(out_dir, 'lm_%s_raw.exr' % name)
    im.filepath_raw = raw
    im.file_format = 'OPEN_EXR'
    im.save()
    print('BAKED', name, res, 'spp', spp, 'in', round(time.time() - t0), 's', flush=True)
    return raw


def neutralize_albedo(objs):
    # White-room bounce, so the viewer can recolor walls and the floor without rebaking.
    for obj in objs:
        for m in obj.data.materials:
            if not m or (m.name or '').startswith('glass'):
                continue
            node = bsdf(m)
            if not node:
                continue
            set_sock(node, ('Base Color',), (0.82, 0.82, 0.82, 1.0))


def tag_material_names(obj, role):
    prefix = {'floor': 'floor', 'wall': 'wall', 'ceiling': 'ceiling', 'skirting': 'wall'}.get(role, 'prop')
    for m in obj.data.materials:
        if m and not m.name.startswith(prefix):
            m.name = prefix + '_' + m.name[:48]


def export_glb(joined, glass, path):
    bpy.ops.object.select_all(action='DESELECT')
    for o in list(joined.values()) + list(glass):
        if o and o.name in bpy.context.scene.objects:
            o.select_set(True)
    if not joined:
        return
    bpy.context.view_layer.objects.active = list(joined.values())[0]
    bpy.ops.export_scene.gltf(
        filepath=path, use_selection=True, export_format='GLB',
        export_texcoords=True, export_normals=True, export_materials='EXPORT',
        export_apply=True, export_yup=True)
    print('EXPORTED', path, flush=True)

def denoise(raw_paths, out_dir):
    sc = bpy.context.scene
    sc.render.engine = 'CYCLES'
    sc.use_nodes = True
    sc.view_settings.view_transform = 'Standard'
    sc.view_settings.look = 'None'
    sc.view_settings.exposure = 0
    sc.view_settings.gamma = 1
    tree = sc.node_tree
    for kind, raw in raw_paths:
        if not os.path.isfile(raw):
            continue
        for n in list(tree.nodes):
            tree.nodes.remove(n)
        im = bpy.data.images.load(raw)
        img_node = tree.nodes.new('CompositorNodeImage')
        img_node.image = im
        den = tree.nodes.new('CompositorNodeDenoise')
        try:
            den.use_hdr = True
        except Exception:
            pass
        try:
            den.prefilter = 'ACCURATE'
        except Exception:
            pass
        comp = tree.nodes.new('CompositorNodeComposite')
        tree.links.new(img_node.outputs[0], den.inputs[0])
        tree.links.new(den.outputs[0], comp.inputs[0])
        sc.render.resolution_x, sc.render.resolution_y = im.size
        sc.render.resolution_percentage = 100
        sc.render.image_settings.file_format = 'HDR'
        sc.render.filepath = os.path.join(out_dir, 'lm_%s.hdr' % kind)
        bpy.ops.render.render(write_still=True)
        print('DENOISED', kind, flush=True)

def hdri_sun(image):
    W, H = image.size
    arr = np.array(image.pixels[:], dtype=np.float32).reshape(H, W, 4)[:, :, :3]
    lum = arr[:, :, 0] * 0.2126 + arr[:, :, 1] * 0.7152 + arr[:, :, 2] * 0.0722
    thr = max(float(lum.max()) * 0.45, 2.0)
    mask = lum >= thr
    if int(mask.sum()) < 8:
        idx = np.unravel_index(int(lum.argmax()), lum.shape)
        rows = np.array([idx[0]]); cols = np.array([idx[1]])
    else:
        rows, cols = np.nonzero(mask)
    w = lum[rows, cols].astype(np.float64)
    w = w / max(w.sum(), 1e-8)
    u = ((cols + 0.5) / W * w).sum()
    v = ((rows + 0.5) / H * w).sum()
    theta = (v - 0.5) * math.pi
    phi = (u - 0.5) * 2 * math.pi
    d = Vector((-math.cos(phi) * math.cos(theta), math.sin(phi) * math.cos(theta), math.sin(theta)))
    if d.length < 1e-8:
        d = Vector((0, 1, 0.4))
    CL = 30.0
    excess = np.clip(arr - CL, 0, None)
    m = excess.mean(2) > 0
    energy, color = 6.0, (1.0, 0.97, 0.9)
    if m.any():
        rr, cc = np.nonzero(m)
        vv = (rr + 0.5) / H
        th = (vv - 0.5) * math.pi
        dOm = (2 * math.pi / W) * (math.pi / H) * np.cos(th)
        E = (excess[rr, cc] * dOm[:, None]).sum(0)
        energy = float(max(E.mean() * 2.2, 1.5))
        mx = float(E.max()) if float(E.max()) > 1e-6 else 1.0
        color = (float(E[0] / mx), float(E[1] / mx), float(E[2] / mx))
    return d.normalized(), energy, color

def build_world(hdri_path, want_toward_sun):
    sc = bpy.context.scene
    world = bpy.data.worlds.new('WalkWorld')
    sc.world = world
    world.use_nodes = True
    nt = world.node_tree
    nt.nodes.clear()
    out = nt.nodes.new('ShaderNodeOutputWorld')
    bg = nt.nodes.new('ShaderNodeBackground')
    env = nt.nodes.new('ShaderNodeTexEnvironment')
    env.image = bpy.data.images.load(hdri_path, check_existing=True)
    tc = nt.nodes.new('ShaderNodeTexCoord')
    mp = nt.nodes.new('ShaderNodeMapping')
    nt.links.new(tc.outputs['Generated'], mp.inputs['Vector'])
    nt.links.new(mp.outputs['Vector'], env.inputs['Vector'])
    nt.links.new(env.outputs['Color'], bg.inputs['Color'])
    nt.links.new(bg.outputs['Background'], out.inputs['Surface'])
    bg.inputs['Strength'].default_value = 1.0
    d0, energy, color = hdri_sun(env.image)
    # Mapping rotation R makes the environment appear rotated by -R (Blender generated coords).
    best_R, best_dot = 0.0, -1e9
    want = want_toward_sun.normalized() if want_toward_sun is not None else None
    if want is not None:
        for sign in (1.0, -1.0):
            caz = math.atan2(d0.y, d0.x)
            waz = math.atan2(want.y, want.x)
            R = sign * (caz - waz)
            d = Matrix.Rotation(-R, 3, 'Z') @ d0
            score = d.x * want.x + d.y * want.y
            if score > best_dot:
                best_dot, best_R = score, R
        mp.inputs['Rotation'].default_value[2] = best_R
        print('HDRI yaw', round(math.degrees(best_R), 1), 'align', round(best_dot, 3), 'sunE', round(energy, 2), flush=True)
    return env, mp, bg, energy, color

def clamp_world(bg_node, env_node):
    nt = bg_node.id_data
    for link in list(bg_node.inputs['Color'].links):
        nt.links.remove(link)
    vm = nt.nodes.new('ShaderNodeVectorMath')
    vm.operation = 'MINIMUM'
    vm.inputs[1].default_value = (80.0, 80.0, 80.0)
    nt.links.new(env_node.outputs['Color'], vm.inputs[0])
    nt.links.new(vm.outputs['Vector'], bg_node.inputs['Color'])

def add_sun(direction_into_room, energy, color):
    sun = bpy.data.lights.new('WindowSun', 'SUN')
    sun.energy = energy
    sun.angle = math.radians(0.9)
    sun.color = color
    ob = bpy.data.objects.new('WindowSun', sun)
    bpy.context.scene.collection.objects.link(ob)
    ob.rotation_euler = direction_into_room.normalized().to_track_quat('-Z', 'Y').to_euler()
    return ob

SPOT_ENERGY = 420.0

def add_portals(lighting):
    # Area portals on the window holes. Without them Cycles barely finds the
    # sky from inside a closet, and the walls we look at bake near black.
    for i, w in enumerate(lighting.get('windows') or []):
        wall = w.get('wall') or 'left'
        width = float(w.get('width') or 100) * 0.01
        height = float(w.get('height') or 100) * 0.01
        sill = float(w.get('sill') or 80) * 0.01
        cx = float(w.get('cx') or 0) * 0.01
        cz = float(w.get('cz') or 0) * 0.01
        cy = sill + height * 0.5
        into = {'left': Vector((1, 0, 0)), 'right': Vector((-1, 0, 0)), 'back': Vector((0, -1, 0)), 'front': Vector((0, 1, 0))}.get(wall)
        if into is None or width < 0.05 or height < 0.05:
            continue
        L = bpy.data.lights.new('portal%d' % i, 'AREA')
        L.shape = 'RECTANGLE'
        L.size = width
        L.size_y = height
        try:
            L.cycles.is_portal = True
        except Exception:
            print('NO_PORTAL_SUPPORT', flush=True)
            return
        ob = bpy.data.objects.new('portal%d' % i, L)
        bpy.context.scene.collection.objects.link(ob)
        ob.location = yup_to_blender(cx, cy, cz)
        ob.rotation_euler = into.to_track_quat('-Z', 'Z').to_euler()
        print('PORTAL', wall, round(width, 2), round(height, 2), flush=True)

def add_spots(spots):
    obs = []
    for i, s in enumerate(spots or []):
        if not isinstance(s, dict) or 'x' not in s:
            continue
        L = bpy.data.lights.new('spot%d' % i, 'SPOT')
        L.energy = SPOT_ENERGY
        L.color = (1.0, 0.96, 0.90)
        L.spot_size = float(s.get('angle') or (math.pi / 3))
        L.spot_blend = 0.8
        L.shadow_soft_size = 0.06
        ob = bpy.data.objects.new('spot%d' % i, L)
        bpy.context.scene.collection.objects.link(ob)
        ob.location = yup_to_blender(s['x'] * 0.01, s['y'] * 0.01, s['z'] * 0.01)
        obs.append(ob)
    return obs

def largest_window_ray(lighting):
    wins = lighting.get('windows') or []
    if not wins:
        return None
    wins = sorted(wins, key=lambda w: float(w.get('width') or 0) * float(w.get('height') or 0), reverse=True)
    dl = wins[0].get('daylight') or {}
    pos, tgt = dl.get('pos'), dl.get('target')
    if not pos or not tgt:
        return None
    a = yup_to_blender(pos['x'] * 0.01, pos['y'] * 0.01, pos['z'] * 0.01)
    b = yup_to_blender(tgt['x'] * 0.01, tgt['y'] * 0.01, tgt['z'] * 0.01)
    ray = b - a
    if ray.length < 1e-6:
        return None
    return ray.normalized()

def render_exterior(path, meshes):
    sc = bpy.context.scene
    sc.render.engine = 'CYCLES'
    sc.cycles.device = 'CPU'
    cam_data = bpy.data.cameras.new('envcam')
    cam_data.type = 'PANO'
    cam_data.panorama_type = 'EQUIRECTANGULAR'
    cam = bpy.data.objects.new('envcam', cam_data)
    sc.collection.objects.link(cam)
    sc.camera = cam
    hidden = []
    for o in meshes:
        hidden.append((o, o.hide_render))
        o.hide_render = True
    sc.cycles.samples = 1
    sc.view_settings.view_transform = 'AgX'
    try:
        sc.view_settings.look = 'AgX - Medium High Contrast'
    except Exception:
        pass
    sc.view_settings.exposure = 0.4
    sc.render.resolution_x = 2048
    sc.render.resolution_y = 1024
    sc.render.resolution_percentage = 100
    sc.render.image_settings.file_format = 'JPEG'
    sc.render.image_settings.quality = 86
    sc.render.filepath = path
    bpy.ops.render.render(write_still=True)
    for o, prev in hidden:
        o.hide_render = prev
    sc.view_settings.view_transform = 'Standard'
    sc.view_settings.exposure = 0
    print('EXTERIOR', path, flush=True)

def render_previews(out_dir, walk, meshes):
    sc = bpy.context.scene
    cam_data = bpy.data.cameras.new('preview')
    cam_data.lens = 28
    cam = bpy.data.objects.new('preview', cam_data)
    sc.collection.objects.link(cam)
    sc.camera = cam
    sc.cycles.samples = max(8, min(24, int(sc.cycles.samples)))
    sc.view_settings.view_transform = 'AgX'
    sc.view_settings.exposure = -0.4
    sc.render.resolution_x = 960
    sc.render.resolution_y = 540
    sc.render.image_settings.file_format = 'PNG'
    shots = []
    start = (walk or {}).get('start') or {}
    if start.get('pos') and start.get('look'):
        shots.append(('start', start['pos'], start['look']))
    pts = ((walk or {}).get('tour') or {}).get('points') or []
    looks = ((walk or {}).get('tour') or {}).get('look') or []
    if len(pts) >= 3:
        shots.append(('tour', pts[len(pts) // 3], looks[len(pts) // 3] if looks else pts[0]))
    os.makedirs(out_dir, exist_ok=True)
    for name, pos, look in shots:
        cam.location = yup_to_blender(*pos)
        target = yup_to_blender(*look)
        cam.rotation_euler = (target - cam.location).to_track_quat('-Z', 'Y').to_euler()
        sc.render.filepath = os.path.join(out_dir, 'preview_' + name + '.png')
        bpy.ops.render.render(write_still=True)
        print('PREVIEW', name, flush=True)

def copy_viewer(root, out):
    viewer = os.path.join(root, 'viewer')
    vendor = os.path.join(root, 'vendor', 'three')
    if not os.path.isdir(viewer):
        print('NO_VIEWER_TEMPLATE', viewer, flush=True)
        return
    os.makedirs(out, exist_ok=True)
    for name in ('index.html', 'main.js', 'photo.js'):
        src = os.path.join(viewer, name)
        if os.path.isfile(src):
            shutil.copy(src, os.path.join(out, name))
    dest = os.path.join(out, 'vendor', 'three')
    if os.path.isdir(dest):
        shutil.rmtree(dest)
    if os.path.isdir(vendor):
        shutil.copytree(vendor, dest)
    pt = os.path.join(root, 'vendor', 'pathtracer')
    if os.path.isdir(pt):
        pdest = os.path.join(out, 'vendor', 'pathtracer')
        if os.path.isdir(pdest):
            shutil.rmtree(pdest)
        shutil.copytree(pt, pdest)

def main():
    input_dir, output_dir, opts = args_after_dd()
    input_dir = os.path.abspath(input_dir)
    output_dir = os.path.abspath(output_dir)
    root = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
    glb_path = os.path.join(input_dir, 'room.glb')
    light_path = os.path.join(input_dir, 'lighting.json')
    if not os.path.isfile(glb_path):
        raise SystemExit('missing ' + glb_path)
    lighting = json.load(open(light_path, encoding='utf-8')) if os.path.isfile(light_path) else {}
    clear_scene()
    meshes = import_glb(glb_path)
    linearize_images()
    for o in meshes:
        r = role_of(o)
        print('ROLE', o.name, r, flush=True)
        if r == 'glass' or (o.data.materials and o.data.materials[0] and o.data.materials[0].name.startswith('glass')):
            setup_glass(o)
        elif r == 'emitter':
            setup_emitter(o)
        else:
            kill_fake_emission(o)
    walk = lighting.get('walkthrough') or {}
    room = walk.get('room') or {}
    rmin = room.get('min') or [0, 0, 0]
    rmax = room.get('max') or [4, 2.7, 4]
    center = yup_to_blender((rmin[0] + rmax[0]) / 2, (rmin[1] + rmax[1]) / 2, (rmin[2] + rmax[2]) / 2)
    solidify_walls(meshes, center, not opts['no_solidify'])
    meshes = [o for o in bpy.context.scene.objects if o.type == 'MESH']

    hdri = find_hdri(root, input_dir)
    ray = largest_window_ray(lighting)
    energy, color = 6.0, (1.0, 0.96, 0.88)
    if hdri:
        env, mp, bg, energy, color = build_world(hdri, (-ray) if ray is not None else None)
        os.makedirs(os.path.join(output_dir, 'assets'), exist_ok=True)
        render_exterior(os.path.join(output_dir, 'assets', 'exterior.jpg'), meshes)
        clamp_world(bg, env)
    else:
        print('NO_HDRI — sun and spots only', flush=True)
        world = bpy.data.worlds.new('WalkWorld')
        bpy.context.scene.world = world
        world.use_nodes = True
        bg = world.node_tree.nodes['Background']
        bg.inputs['Color'].default_value = (0.55, 0.7, 0.85, 1)
        bg.inputs['Strength'].default_value = 0.4
    if ray is not None:
        add_sun(ray, energy, color)
        print('SUN ray', tuple(round(v, 3) for v in ray), 'energy', round(energy, 2), flush=True)
    spots = ((lighting.get('lights') or {}).get('spots')) or []
    # spots in the sidecar are {x,y,z}; the shared cone lives under lights.spot
    spot_desc = (lighting.get('lights') or {}).get('spot') or {}
    add_spots([dict(s, angle=spot_desc.get('angle')) for s in spots])
    add_portals(lighting)

    sc = bpy.context.scene
    sc.render.engine = 'CYCLES'
    sc.cycles.device = 'CPU'
    sc.cycles.samples = opts['spp']
    sc.cycles.max_bounces = 8
    sc.cycles.diffuse_bounces = 5
    sc.cycles.glossy_bounces = 3
    sc.cycles.transmission_bounces = 8
    sc.cycles.sample_clamp_indirect = 8
    try:
        sc.cycles.use_fast_gi = False
    except Exception:
        pass
    sc.render.bake.margin = 8
    try:
        sc.render.bake.margin_type = 'EXTEND'
    except Exception:
        pass

    if opts['preview_only']:
        render_previews(os.path.join(output_dir, 'preview'), walk, meshes)
        print('PREVIEW_ONLY', flush=True)
        return

    groups = {'floor': [], 'shell': [], 'props': []}
    glass = []
    for o in meshes:
        r = role_of(o)
        if r == 'glass' or (o.data.materials and any(m and m.name.startswith('glass') for m in o.data.materials)):
            glass.append(o)
            continue
        tag_material_names(o, r)
        g = BAKE_OF.get(r)
        if not g:
            g = 'props'
        groups[g].append(o)
    joined = {}
    for g, objs in groups.items():
        if not objs:
            print('EMPTY', g, flush=True)
            continue
        joined[g] = join_group(objs, 'LM_' + g)
        unwrap_lightmap(joined[g], g)
    assets = os.path.join(output_dir, 'assets')
    os.makedirs(assets, exist_ok=True)
    export_glb(joined, glass, os.path.join(assets, 'room.glb'))
    neutralize_albedo(list(joined.values()))

    sun_obj = bpy.data.objects.get('WindowSun')
    spot_objs = [o for o in bpy.context.scene.objects if o.type == 'LIGHT' and o.name.startswith('spot')]
    layers = opts['layers']
    res_of = {'floor': opts['floor_res'], 'shell': opts['res'], 'props': opts['res']}
    raws = []
    bake_t0 = time.time()
    for layer in layers:
        if sun_obj:
            sun_obj.data.energy = energy if layer == 'sun' else 0.0
        for ob in spot_objs:
            ob.data.energy = SPOT_ENERGY if layer == 'spots' else 0.0
        try:
            # Portals carry this through the window holes. Strength 4 left the
            # interior walls near black because almost no sky samples found the room.
            bg.inputs['Strength'].default_value = 6.0 if layer == 'sky' else 0.0
        except Exception:
            pass
        for g, obj in joined.items():
            raws.append((g + '_' + layer, bake_group(obj, g + '_' + layer, res_of[g], opts['spp'], assets)))
    denoise(raws, assets)
    conv = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'hdr_to_ktx2.py')
    ktx_names = []
    for name, _exr in raws:
        hdr = os.path.join(assets, 'lm_%s.hdr' % name)
        ktx = os.path.join(assets, 'lm_%s.ktx2' % name)
        if not os.path.isfile(hdr):
            print('MISSING', hdr, flush=True)
            continue
        import subprocess
        subprocess.check_call(['python3', conv, hdr, ktx])
        ktx_names.append(name)
        for junk in (hdr, os.path.join(assets, 'lm_%s_raw.exr' % name)):
            if os.path.isfile(junk):
                os.remove(junk)
    # A --layers rerun keeps maps it did not bake, so sun can stay while sky is redone.
    for g in ('floor', 'shell', 'props'):
        for layer in ('sun', 'sky', 'spots'):
            name = g + '_' + layer
            if name not in ktx_names and os.path.isfile(os.path.join(assets, 'lm_%s.ktx2' % name)):
                ktx_names.append(name)
    print('BAKE_SECONDS', round(time.time() - bake_t0), flush=True)

    sun_dir = None
    if ray is not None:
        sun_dir = [round(ray.x, 4), round(ray.z, 4), round(-ray.y, 4)]
    env_yaw = 0.0
    try:
        env_yaw = float(mp.inputs['Rotation'].default_value[2])
    except Exception:
        pass
    spot_out = []
    for s in spots:
        if not isinstance(s, dict) or 'x' not in s:
            continue
        spot_out.append({
            'pos': [s['x'] * 0.01, s['y'] * 0.01, s['z'] * 0.01],
            'color': [1.0, 0.96, 0.9],
            'angle': float(spot_desc.get('angle') or (math.pi / 3)),
            'intensity': 2.2
        })
    scene = {
        'units': 'm',
        'up': 'Y',
        'room': walk.get('room'),
        'colliders': walk.get('colliders') or [],
        'eye': walk.get('eye') or 1.6,
        'start': walk.get('start'),
        'tour': walk.get('tour'),
        'exposure': 1.05,
        'toneMapping': 'aces',
        'worldRotDeg': 0,
        'bgScale': 1.0,
        'mapColorSpace': 'linear',
        'layers': ['sun', 'sky', 'spots'],
        'lightmaps': ktx_names,
        'encoding': 'ktx2-rgba16f-zstd',
        'mix': {
            'wall': '#f3f0ea',
            'floor': 'oak',
            'sun': 1.0,
            'sky': 0.9,
            'spots': 1.0,
            'presets': {
                'room': {'sun': 1.0, 'sky': 0.9, 'spots': 1.0, 'he': 'חדר'},
                'day': {'sun': 1.25, 'sky': 1.0, 'spots': 0.3, 'he': 'אור יום'},
                'evening': {'sun': 0.12, 'sky': 0.38, 'spots': 1.45, 'he': 'ערב'},
                'studio': {'sun': 0.22, 'sky': 1.15, 'spots': 0.2, 'he': 'סטודיו'}
            }
        },
        'pathtrace': {
            'sunDir': sun_dir,
            'sunColor': [color[0], color[1], color[2]] if isinstance(color, tuple) else list(color),
            'sunIntensity': 3.2,
            'envYaw': env_yaw,
            'spots': spot_out,
            'hdri': 'meadow_2_1k.hdr'
        },
        'bake': {
            'spp': opts['spp'], 'res': opts['res'], 'floorRes': opts['floor_res'],
            'device': 'CPU', 'seconds': round(time.time() - bake_t0),
            'layers': list(layers), 'neutralAlbedo': 0.82
        }
    }
    json.dump(scene, open(os.path.join(assets, 'scene.json'), 'w', encoding='utf-8'), indent=2)
    copy_viewer(root, output_dir)
    print('DONE', output_dir, flush=True)

if __name__ == '__main__':
    main()
