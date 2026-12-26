"""Build Orion's tunnel kit. See README.md for export and review commands."""
import json
from math import cos, sin, pi, tau
import os
from pathlib import Path
import random
import struct
import subprocess
import tempfile

import bpy
from mathutils import Vector as V, Quaternion as Q
from mathutils.bvhtree import BVHTree

D = Path(__file__).resolve().parent
path = D.parent / 'raw/cavern.glb'
path.parent.mkdir(exist_ok=True)
bpy.ops.wm.read_factory_settings(use_empty=True)
tmp = tempfile.TemporaryDirectory(dir=D)
subprocess.run(['python3', str(D/'atlas.py'), tmp.name], check=True)


def material(name, sheet=None, emit=False):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    m.use_backface_culling = True
    t = m.node_tree
    new, link = t.nodes.new, t.links.new
    bs = t.nodes.get('Principled BSDF').inputs

    def img(k):
        a = new('ShaderNodeTexImage')
        a.image = bpy.data.images.load(str(Path(tmp.name)/(sheet+k+'.jpg')), check_existing=True)
        if k != 'B':
            a.image.colorspace_settings.name = 'Non-Color'
        return a.outputs[0]

    if sheet:
        base = img('B')
        link(base, bs[0])
    if emit:
        bs['Emission Strength'].default_value = 1.6
        bs['Roughness'].default_value = .23
        if sheet:
            link(base, bs['Emission Color'])
        else:
            bs[0].default_value = bs['Emission Color'].default_value = (1,1,1,1)
    else:
        n = new('ShaderNodeNormalMap')
        link(img('N'), n.inputs[1])
        link(n.outputs[0], bs['Normal'])
        s = new('ShaderNodeSeparateColor')
        link(img('O'), s.inputs[0])
        link(s.outputs[1], bs['Roughness'])
        link(s.outputs[2], bs['Metallic'])
        group = bpy.data.node_groups.new('glTF Material Output', 'ShaderNodeTree')
        group.interface.new_socket(name='Occlusion', in_out='INPUT', socket_type='NodeSocketFloat')
        g = new('ShaderNodeGroup')
        g.node_tree = group
        link(s.outputs[0], g.inputs[0])
    return m


rock = material('Cavern', 'rock')
survey = material('Survey', 'trim')
crystal = material('EMIT_CRYSTAL', 'trim', emit=True)
lamp = material('EMIT_LAMP', 'trim', emit=True)
mark = material('EMIT_MARK', emit=True)
yellow, black, steel, hazard, label, vents, panel = range(7)
X, Y, Z = (1,0,0), (0,1,0), (0,0,1)
rng = random.Random(512)
rand = rng.uniform
verts, faces, mats, uv, smooth = [], [], [], [], []
square = [(0,0), (1,0), (1,1), (0,1)]
budgets = {}


def face(ids, m, coords=None, soft=False):
    faces.append(ids)
    smooth.append(soft)
    mats.append(survey if isinstance(m, int) else m)
    if coords is None:
        a, b, c = [verts[j] for j in ids[:3]]
        u = (b-a).normalized()
        v = u.cross(c-a).cross(u).normalized()
        axes = [[verts[j].dot(d) for j in ids] for d in (u,v)]
        coords = zip(*[[(x-min(row))/max(.000001, max(row)-min(row)) for x in row] for row in axes])
    for u,v in coords:
        if m == lamp:
            u, v = .754+.242*u, .004+.242*v
        if m == crystal:
            u, v = .01+.98*u, .506+.483*v
        if isinstance(m, int):
            u, v = (m%4+.025+.95*u)/4, (.025+.95*v+1-m//4)/4
        uv.extend((u,v))


def finish(name, limit, groups=1):
    # Topological islands can also meet where two surfaces cross.
    tree = BVHTree.FromPolygons(verts, faces, epsilon=.0001)
    links = list(range(len(verts)))

    def root(a):
        while a != links[a]:
            a = links[a]
        return a

    for f in faces:
        for a in f:
            links[root(a)] = root(f[0])
    for i,j in tree.overlap(tree):
        links[root(faces[i][0])] = root(faces[j][0])
    islands = {}
    for i,v in enumerate(verts):
        islands.setdefault(root(i), []).append(v)
    print('CHECK', name, 'groups', len(islands), 'expected', groups)
    if len(islands) != groups:
        print('ISLANDS', [(len(g), tuple(round(x,2) for x in sum(g,V())/len(g))) for g in islands.values()])
    assert len(islands) == groups
    mesh = bpy.data.meshes.new(name)
    mesh.from_pydata(verts, [], faces)
    mesh.update()
    keys = list(dict.fromkeys(mats))
    for m in keys:
        mesh.materials.append(m)
    for f,m,s in zip(mesh.polygons, mats, smooth):
        f.material_index = keys.index(m)
        f.use_smooth = s
    mesh.uv_layers.new().data.foreach_set('uv', uv)
    ob = bpy.data.objects.new(name, mesh)
    bpy.context.collection.objects.link(ob)
    budgets[name] = limit
    for arr in (verts, faces, mats, smooth, uv):
        arr.clear()


def loft(rows, m, soft=False, mapping=None, caps=None, fractured=False):
    k = len(verts)
    n = len(rows[0])
    for row in rows:
        assert len(row) == n
        verts.extend(V(p) for p in row)
    bands = m if isinstance(m, list) else [m]*(len(rows)-1)
    assert len(bands) == len(rows)-1
    bottom, top = caps or (bands[0], bands[-1])
    def end(ids, material, coords=None):
        if not fractured:
            face(ids, material, coords)
            return
        center = sum((verts[i] for i in ids), V())/n
        normal = (verts[ids[0]]-center).cross(verts[ids[1]]-center).normalized()
        index = len(verts)
        verts.append(center-.8*normal)
        def uv_at(j):
            return (.5+.18*cos(tau*j/n),.5+.18*sin(tau*j/n))
        for i,a in enumerate(ids):
            face([ids[i-1],a,index],material,[uv_at(i-1),uv_at(i),(.5,.5)])
    end(list(range(k,k+n))[::-1], bottom)
    for j,band in enumerate(bands):
        for i in range(n):
            a,b = k+i, k+(i+1)%n
            face([a,b,b+n,a+n], band, mapping(j,i) if mapping else square, soft)
        k += n
    cap_uv = [(.005+.155*(1+cos(tau*i/n))*.5, .83+.12*sin(tau*i/n))
              for i in range(n)] if top == crystal else None
    end(list(range(k,k+n)), top, cap_uv)


def stone(rows, phase=0, fractured=False):
    # Advance by actual ring spacing in units of local circumference.
    n = len(rows[0])
    v = [phase]
    prev, last = None, 0
    for row in rows:
        center = sum(row,V())/n
        width = sum((p-row[i-1]).length for i,p in enumerate(row))
        if prev is not None:
            v.append(v[-1]+(center-prev).length*2/(width+last))
        prev, last = center, width
    loft(rows, rock, True, lambda j,i: [((i+x)/n, v[j+y]) for x,y in square], fractured=fractured)


def foot(h):
    n = 14
    rows = []
    for z,r in [(-.044,.26), (.02,.31), (.09,.255), (.14,.16)]:
        row = []
        for i in range(n):
            a = tau*i/n
            w = r*rand(.8,1.18)
            row.append(V((w*cos(a), .83*w*sin(a), z+rand(-.019,.019)))*h)
        rows.append(row)
    stone(rows)


for variant,h in enumerate((14,20,28)):
    foot(h)
    for j in range((6,8,9)[variant]):
        a = variant*1.6 + (2.4, 2.94, 1.82)[variant]*j
        lean = ((.13,.265,.07)[variant] if j == 0 else (.31,.11,.22)[variant]+j*.073) + rand(-.09,.09)
        q = Q(Z,a) @ Q(Y,lean) @ Q(Z,rand(0,tau))
        base = V((cos(a),sin(a),0))*h*(.018*j)
        length = h*(1 if not j else rand(.75,.97)-.05*j)
        w = h*((.113,.137,.094)[variant] if not j else rand(.049,.092))
        n = 6
        outline = [(w*cos(i*tau/n), w*.78*sin(i*tau/n)) for i in range(n)]
        rows = []
        for layer,(z,r) in enumerate([(0,.87), (.26,1), (.355,.98), (.82,.83), (1,(.39,.57,.23)[(j+variant)%3])]):
            row = []
            for x,y in outline:
                dz = rand(-.046,.046)*length if layer==2 else (.57*x if layer==4 else 0)
                row.append(base + q @ V((x*r, y*r, z*length+dz)))
            rows.append(row)
        def prism_uv(k,i):
            if k < 2:
                return [((i+x)/n, (.03,.46,.62)[k+y]) for x,y in square]
            return [((i+x)/n, (.015,.79,.99)[k-2+y]) for x,y in square]
        loft(rows, [rock, rock, crystal, crystal], mapping=prism_uv)

    factor = h/max(p.z for p in verts)
    for p in verts:
        p *= factor
    finish('crystal_'+str(variant),900)


for variant,h in enumerate((18,28,40)):
    n = 14
    rows = []
    phase = variant*2.3
    ridges = [rand(.83,1.17) for _ in range(n)]
    for j in range(36):
        t = j/35
        r = (.31,.26,.235)[variant]*(1-t)**(.76+variant*.14)+.012
        r *= 1+.068*sin(t*(27+variant*4)+phase)+.053*sin(t*55)+rand(-.054,.054)
        if j < 4:
            r += .067*(1-j/4)
        row = []
        for i in range(n):
            a = tau*i/n + t*.54
            radius = r * (ridges[i] + .13*sin(a*3+phase+t*9) + rand(-.063,.063)
                          + .105*cos(a*2+phase+t*26))
            x = radius*cos(a) + (.06-variant*.055)*t + .024*sin(phase+t*8)
            y = radius*sin(a)*.87 + .038*sin(t*6)
            z = t*1.04-.04 + (sin(a*2+phase+t*7)*.017+rand(-.009,.009))*(1-t)
            row.append(V((x,y,z))*h)
        rows.append(row)
    stone(rows,variant*.32)
    # A second growth, partly swallowed by the main column.
    rows = []
    for j in range(12):
        t = j/11
        row = []
        for i in range(8):
            a = tau*i/8
            r = (.108*(1-t)+.006)*rand(.79,1.14)*(1+.16*sin(18*t+phase+a))
            x = .176+.074*t+r*cos(a)+.014*sin(t*7+phase)
            z = (.53,.31,.65)[variant]*t-.025 + .013*cos(a+phase+t*6)
            p = V((x, r*sin(a)+.024*sin(5*t), z))
            row.append(Q(Z,(-.59,3.79,-1.96)[variant])@p*h)
        rows.append(row)
    stone(rows,.32)
    finish('spike_'+str(variant),1200)


def arch(lo, hi, count, phase):
    n = 14
    rows = []
    for j in range(count+1):
        a = lo+(hi-lo)*j/count
        row = []
        bury = 64*max(0,-a,a-pi)
        t = min(pi,max(0,a))
        root = max(0,1-min(t,pi-t)*5)
        depth = 5.1 + sin(t*11+phase)*.81 + .64*cos(t*27) + rand(-.64,.64) + root*1.9
        for i in range(n):
            b = i*tau/n
            r = depth*(1+.11*sin(3*b+t*10)+rand(-.11,.11))
            radius = max(58.14,59.0+depth+r*cos(b))
            y = r*sin(b) + 1.2*sin(t*8+phase)
            offset = .9*sin(b*2+t*14)+rand(-.56,.56)
            if j in (0,count):
                offset = 0 if bury else rand(-.89,.89)+1.42*cos(b)
            elif (lo > 0 and j == 1) or (hi < pi and j == count-1):
                offset += 1.42*cos(b)
            row.append(V((radius*cos(t)-offset*sin(t), y, radius*sin(t)+offset*cos(t)-bury)))
        rows.append(row)
    stone(rows,phase,True)


arch(-12/64, pi+12/64, 85, .32)
finish('rib_0',2500)
arch(-12/64, .72, 22, 2.25)
arch(.72+pi*25/180, pi+12/64, 57, 2.25)
finish('rib_1',2500,2)


def box(p,d,m,q=Q(),cut=.24,cap=None):
    x,y,z = [a*.5 for a in d]
    b = min(x*cut,y*cut,z*.29)
    rows = []
    for h,s in [(-z,b),(-z+b,0),(z-b,0),(z,b)]:
        a,c = x-s,y-s
        corners = [(-a+b,-c),(a-b,-c),(a,-c+b),(a,c-b),
                   (a-b,c),(-a+b,c),(-a,c-b),(-a,-c+b)]
        rows.append([V(p)+q@V((u,v,h)) for u,v in corners])
    loft(rows,m,caps=(m,cap if cap is not None else m))


def lathe(p,profile,m,n=10,axis=Z):
    q = V(Z).rotation_difference(V(axis).normalized())
    rows = [[V(p)+q@V((r*cos(i*tau/n),r*sin(i*tau/n),z)) for i in range(n)] for z,r in profile]
    def wrap(j,i):
        if isinstance(m,list) and m[j] == hazard:
            return [((i+x)/n, y) for x,y in square]
        return square
    loft(rows,m,True,wrap)


def rod(a,b,r,m,n=7):
    d = V(b)-V(a)
    lathe(a,[(0,r),(d.length,r)],m,n,d)


# Three telescoping legs, cross braces, swivel yoke and sealed lens.
for i in range(3):
    q = Q(Z, tau*i/3)
    def leg(d,h):
        return q@V((0,d,h))
    rod(leg(1.01,.06),leg(.49,.96),.061,steel)
    rod(leg(.55,.84),leg(.15,1.53),.094,yellow)
    rod(leg(.57,.81),leg(.52,.9),.11,black)
    rod(leg(.72,.54),leg(.06,.79),.032,black,5)
    lathe(leg(1.01,0),[(0,.16),(.07,.15),(.16,.083)],black,7)
lathe((0,0,0),[(.67,.069),(.73,.12),(.87,.1),(1.31,.13),(1.35,.27),(1.55,.27),
               (1.6,.135),(1.83,.135),(1.88,.22)], [black,yellow,steel,black,black,yellow,steel,black])
box((0,0,1.89),(1.69,.19,.14),yellow)
for s in (-1,1):
    box((s*.78,0,2.22),(.135,.178,.79),yellow)
    lathe((s*.67,0,2.56),[(0,.15),(.201,.154),(.221,.113),(.259,.113)], [black,steel,black],10,(s,0,0))
q = Q(X,pi/2-.19)
for z,w,h,d,m,cap in [(-.19,1.24,.78,.42,black,black),(.015,1.42,.96,.32,yellow,panel),
                       (.172,1.30,.84,.142,black,black),(.24,1.16,.7,.065,steel,lamp)]:
    box(V((0,0,2.56))+q@V((0,0,z)),(w,h,d),m,q,cap=cap)
for s in (-1,1):
    box(V((0,0,2.56))+q@V((s*.316,0,-.402)),(.56,.65,.064),black,
        q@Q(Y,pi),cap=vents if s<0 else label)
# Handle clears the back of the heatsink even when tilted.
for s in (-1,1):
    box((s*.31,.185,2.986),(.082,.098,.316),black)
box((0,.185,3.13),(.701,.115,.091),black)
# Lens faces forward (-Z after axis conversion).
for p in verts:
    p.x, p.y = -p.x, -p.y
finish('lamp',1500)

# Continuous light pipe with hazard collars.
lathe((0,0,0),[(0,.68),(.12,.68),(.21,.58),(.26,.43),(.62,.43),(.72,.315),
                (2.64,.315),(2.72,.397),(2.92,.397),(3.01,.29),(8.34,.29),
                (8.39,.365),(8.71,.365),(8.92,.31),(9,.23)],
      [black,steel,black,yellow,steel,hazard,black,black,steel,mark,black,yellow,black,steel],14)
for i in range(4):
    q = Q(Z,i*pi/2)
    box(q@V((.37,0,.41)),(.46,.19,.68),black,q)
finish('marker',700)

bpy.ops.export_scene.gltf(filepath=str(path),export_yup=True,export_image_format='AUTO',
                          export_cameras=False,export_lights=False)
raw = path.read_bytes()
doc = json.loads(raw[20:20+struct.unpack_from('<I',raw,12)[0]])
print('FILE', len(raw), [m['name'] for m in doc['materials']])
assert len(doc['nodes']) == len(doc['scenes'][0]['nodes']) == 10
for node in doc['nodes']:
    assert set(node) == {'mesh','name'}
    ps = doc['meshes'][node['mesh']]['primitives']
    count = sum(doc['accessors'][p['indices']]['count']//3 for p in ps)
    pos = [doc['accessors'][p['attributes']['POSITION']] for p in ps]
    bounds = [tuple(round(f(a[k][i] for a in pos),3) for i in range(3)) for k,f in [('min',min),('max',max)]]
    print('RESULT',node['name'],count,len(ps),bounds)
    if count > budgets[node['name']]:
        raise ValueError('Over budget: '+node['name'])

bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.gltf(filepath=str(path))
scene = bpy.context.scene
objects = list(scene.objects)
scene.render.engine = 'CYCLES'
scene.cycles.samples = 3
scene.cycles.use_denoising = True
scene.cycles.max_bounces = 2
scene.render.resolution_x = int(os.getenv('WIDTH','1600'))
scene.render.resolution_percentage = 100
scene.render.image_settings.file_format = 'JPEG'
scene.render.image_settings.quality = 92
scene.world = bpy.data.worlds.new('Void')
scene.world.use_nodes = True
scene.world.node_tree.nodes['Background'].inputs[0].default_value = (.027,.042,.067,1)
for direction,energy,col in [((.4,-.6,1),5,(1,.9,.78)),((-.5,.9,.4),4,(.48,.7,1)),((-.6,-.4,-1),1.3,(.55,.7,1))]:
    bpy.ops.object.light_add(type='SUN')
    o = bpy.context.object
    o.rotation_euler = V(direction).to_track_quat('Z','Y').to_euler()
    o.data.energy = energy
    o.data.color = col
    o.data.angle = .14
bpy.ops.object.camera_add()
cam = scene.camera = bpy.context.object
cam.data.type = 'ORTHO'
cam.data.clip_end = 1000


def review(tag,eye,items,aspect=.625):
    q = V(eye).to_track_quat('Z','Y')
    cam.rotation_euler = q.to_euler()
    cam.location = q@V((0,0,300))
    cam.data.ortho_scale = 16*max(1,aspect)
    scene.render.resolution_y = int(scene.render.resolution_x*aspect)
    for o in objects:
        o.hide_render = o.name not in items
        if o.hide_render:
            continue
        x,y,size,angle = items[o.name]
        o.scale = (size,)*3
        o.rotation_mode = 'XYZ'
        o.rotation_euler = (0,0,angle)
        center = sum((V(c) for c in o.bound_box),V())/8
        o.location = q@V((x,y,0))-o.rotation_euler.to_quaternion()@center*size
    scene.render.filepath = str(D/'renders'/(tag+'.jpg'))
    bpy.ops.render.render(write_still=True)


review('crystals',(.25,-1,.28),{f'crystal_{i}':((i-1)*5.25,0,4.39/h,(0,.27,1.12)[i]) for i,h in enumerate((14,20,28))},.35)
review('spikes',(.4,-1,.21),{f'spike_{i}':((i-1)*5.3,0,5.77/h,0) for i,h in enumerate((18,28,40))},.44)
review('arches',(.12,-1,.085),{'rib_0':(0,4.35,.096,0),'rib_1':(0,-4.35,.096,0)},1.125)
review('survey',(.42,-1,.24),{'lamp':(-2.65,0,2.55,pi),'marker':(4.3,0,.98,0)})
review('reverse',(-.62,1,.35),{'lamp':(-2.65,0,2.55,pi),'marker':(4.3,0,.98,0)})

review('shoulder',(-.48,-1,.29),{'rib_1':(-5.25,-2.61,.156,0)},.55)
