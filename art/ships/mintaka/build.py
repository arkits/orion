import bpy,bmesh,math,os,sys,subprocess,json,struct
from mathutils import Vector as V, Matrix, Euler
from math import sin,cos,pi,sqrt,atan2
from collections import defaultdict
D=os.path.dirname(os.path.abspath(__file__))
os.chdir(D)
out=os.path.abspath('../../../public/models/mintaka')
os.makedirs(os.path.dirname(out),exist_ok=True)
os.makedirs('renders',exist_ok=True)
bpy.ops.wm.read_factory_settings(use_empty=True)
scene=bpy.context.scene
if 'fast' not in sys.argv or not os.path.exists('paint.png'):subprocess.run(['/usr/bin/python3',D+'/paint.py'],check=True)
def mat(name,color,glow=0,alpha=1):
    m=bpy.data.materials.new(name);m.use_nodes=True
    bs=m.node_tree.nodes.get('Principled BSDF')
    bs.inputs['Base Color'].default_value=(*color,1)
    bs.inputs['Roughness'].default_value=.18
    bs.inputs['Alpha'].default_value=alpha
    if glow:bs.inputs['Emission Color'].default_value=(*color,1);bs.inputs['Emission Strength'].default_value=glow
    if alpha<1:m.surface_render_method='BLENDED'
    return m
paint=mat('Ceramic / titanium',(1,1,1));nt=paint.node_tree;bs=nt.nodes.get('Principled BSDF')
def tex(name,raw=False):
    n=nt.nodes.new('ShaderNodeTexImage');n.image=bpy.data.images.load(D+'/'+name+'.png')
    if raw:n.image.colorspace_settings.name='Non-Color'
    return n.outputs[0]
link=nt.links.new
link(tex('paint'),bs.inputs['Base Color'])
normal=nt.nodes.new('ShaderNodeNormalMap');link(tex('normal',True),normal.inputs[1]);link(normal.outputs[0],bs.inputs['Normal'])
sep=nt.nodes.new('ShaderNodeSeparateColor');link(tex('orm',True),sep.inputs[0]);link(sep.outputs[1],bs.inputs['Roughness']);link(sep.outputs[2],bs.inputs['Metallic'])
group=bpy.data.node_groups.new('glTF Material Output','ShaderNodeTree')
group.interface.new_socket(name='Occlusion',in_out='INPUT',socket_type='NodeSocketFloat')
node=nt.nodes.new('ShaderNodeGroup');node.node_tree=group;link(sep.outputs[0],node.inputs[0])
link(tex('light'),bs.inputs['Emission Color']);bs.inputs['Emission Strength'].default_value=1.4
glass=mat('GLASS',(.09,.23,.29),0,.23)
white=mat('EMIT_WHITE',(.84,.94,1),4);lime=mat('EMIT_ACCENT',(.65,1,.04),3)
engine=mat('EMIT_ENGINE',(.52,.85,1),6)
nav=[mat('NAV_RED',(1,.01,.02),5),mat('NAV_GREEN',(.02,1,.15),5)]
tail=mat('NAV_WHITE',(1,1,1),6)
screens=[mat('SCREEN_'+s,(.012,.043,.049),.5) for s in ['LEFT','CENTER','RIGHT']]
pivots={'hull':(0,0,0),'interior':(0,0,0),'gear':(0,0,0),'ramp':(0,-5.5,-.92),'door_0':(0,1,.2)}
data=defaultdict(list);parent='hull';lod=False
def mesh(v,f,c,b=0,keep=False,uv=False):
    if lod and (not keep or parent!='hull'):return
    data[parent,0 if lod else round(b,4)].append((list(map(V,v)),f,c,uv))
def solid(a,z,c,b=0,k=False):
    n=len(a)
    mesh(a+z,[list(reversed(range(n))),list(range(n,2*n))]+[[i,(i+1)%n,(i+1)%n+n,i+n] for i in range(n)],c,b,k)
def plate(points,z,h,c,b=.025,k=False):
    solid([(x,y,z) for x,y in points],[(x,y,z+h) for x,y in points],c,b,k)
def box(p,d,c,b=.012,r=(0,0,0),k=False):
    x,y,z=[i/2 for i in d];m=Euler(r).to_matrix()
    a=[V(p)+m@V((i*x,j*y,l*z)) for l in [-1,1] for i,j in [(-1,-1),(1,-1),(1,1),(-1,1)]]
    solid(a[:4],a[4:],c,min(b,min(d)*.28),k)
def beam(a,z,w,c,b=.01,k=False):
    v=V(z)-V(a);box((V(z)+V(a))/2,(w,w,v.length+w*.2),c,b,v.to_track_quat('Z','Y').to_euler(),k)
def rod(a,z,r,c,n=16,k=False):
    q=(V(z)-V(a)).to_track_quat('Z','Y')
    ring=[q@V((r*cos(2*pi*i/n),r*sin(2*pi*i/n),0)) for i in range(n)]
    solid([V(a)+v for v in ring],[V(z)+v for v in ring],c,min(.007,r/6),k)
def badge(p,u,v,t,k=False):
    a=V(u)/2;b=V(v)/2
    mesh([V(p)-a-b,V(p)+a-b,V(p)+a+b,V(p)-a+b],[[0,1,2,3]],t,0,k,True)
def octo(x,y,z,w,h,r):
    return [(x+i,y,z+j) for i,j in [(-w+r,-h),(w-r,-h),(w,-h+r),(w,h-r),(w-r,h),(-w+r,h),(-w,h-r),(-w,-h+r)]]
def pod(x,y1,y2,z,w,h,c,b=.04,k=False,t=1):
    solid(octo(x,y1,z,w,h,min(w,h)*.35),octo(x,y2,z,w*t,h*t,min(w,h)*.35*t),c,b,k)
def parts():
    global parent
    parent='hull'
    # Pressure vessel and chin
    box((0,-.32,-1.09),(3.48,10.36,.28),1,.08,k=True)
    box((0,-2.27,1.55),(3.16,6.58,.24),0,.07,k=True)
    for s in [-1,1]:
        box((s*1.69,-2.25,.25),(.22,6.5,2.55),1,.05,k=True)
        box((s*1.69,2.87,-.35),(.22,3.76,1.35),1,.04,k=True)
        for i in range(4):
            y=-4.68+i*1.63
            box((s*1.59,y,1.44),(.49,1.59,.49),2 if i==2 else 7,.055,(0,s*.69,0),True)
            box((s*1.76,y,-.9),(.52,1.59,.55),3,.05,(0,s*.69,0),True)
        for y,w,h in [(-5.35,.17,2.55),(-3.45,.14,2.5),(.85,.2,2.45)]:
            box((s*1.53,y,.25),(.18,w,h),4,.025)
    solid(octo(0,4.52,-.43,1.77,.78,.31),octo(0,10.45,-.72,.29,.2,.09),1,.055,True)
    for s in [-1,1]:
        for a,b in [(4.72,6.7),(6.76,9.43),(9.49,10.49)]:
            def section(y):
                t=(y-4.52)/5.97;w=1.78-1.48*t;z=.37-.87*t
                return [(s*x,y,h) for x,h in [(.035,z),(.035,z+.095),(w*.84,z+.095),(w+.07,z-.24),(w+.07,z-.55),(w-.12,z-.6),(w-.15,z-.31),(w*.75,z)]]
            solid(section(a),section(b),2 if s<0 or a>9 else 0,.025,True)
        beam((s*1.65,4.74,-.64),(s*.33,10.3,-.78),.135,4,.015)
        beam((s*1.62,4.95,-.54),(s*1.33,6.1,-.6),.063,white)
    pod(0,10.31,10.58,-.701,.366,.27,3,.028,True,.8)
    pod(0,10.57,10.606,-.701,.23,.123,1,.01,True)
    box((0,10.61,-.69),(.3,.034,.046),white)
    badge((.556,5.68,.302),(.86,0,0),(0,1,-.87/5.97),14)
    for j in range(3):
        y=7.07+j*.2
        badge((-.405,y,.47-.87*(y-4.52)/5.97),(.648,.124,-.124*.87/5.97),(0,.111,-.111*.87/5.97),1)
    # Windshield, side glazing, canopy bows
    for s in [-1,1]:
        a=(s*1.46,1,1.63);b=(s*1.16,2.8,1.43);c=(s*1.68,4.83,.38)
        for p,q in [(a,b),(b,c),(a,(s*1.73,1,.26)),((s*1.73,1,.26),c)]:
            beam(p,q,.112,1,.022,True)
        mesh([a,b,c,(s*1.73,1,.26)],[[0,1,3],[1,2,3]],glass,0,True)
    for y,w,z in [(1,1.47,1.64),(2.8,1.16,1.43),(4.83,1.69,.38)]:
        beam((-w,y,z),(w,y,z),.11,1,.02,True)
    mesh([(-1.46,1,1.63),(1.46,1,1.63),(1.16,2.8,1.43),(-1.16,2.8,1.43),(-1.68,4.83,.38),(1.68,4.83,.38)],[[0,1,2,3],[3,2,5,4]],glass,0,True)
    # Dorsal cooling cassette
    for s in [-1,1]:
        box((s*.68,-.85,1.72),(1.27,3.24,.13),1,.034,k=True)
        for j in range(18):
            y=.59-j*.17
            box((s*.68,y,1.819),(1.09,.065,.18),4,.014,(.44,0,0))
        for x in [.19,1.17]:
            rod((s*x,-2.54,1.87),(s*x,.79,1.87),.046,6)
            for y in [-2.4,-1.54,-.68,.18,.7]:box((s*x,y,1.86),(.14,.09,.16),3)
    box((0,-4,1.7),(2.81,2.69,.11),2,.03,k=True)
    badge((0,-4,1.757),(2.55,0,0),(0,2.45,0),8,True)
    for idx,s in enumerate([-1,1]):
        x=s*3.23
        # Root bridge and swept outer skis
        def wing(pts,z,h,c,b=.04,k=True):plate([(s*i,j) for i,j in pts],z,h,c,b,k)
        wing([(1.43,-5.24),(4.42,-5.7),(6.47,4.69),(5.89,5.47),(4.22,1.34),(2.77,1.33),(2.77,2.35),(1.45,3.42)],-.56,.92,1,.09)
        wing([(1.62,-2.6),(3.88,-1.6),(4.02,1.11),(2.75,1.12),(2.75,2.42),(1.65,3.29)],.32,.25,0,.05)
        wing([(3.65,-5.5),(4.46,-5.43),(6.57,4.86),(6.26,6.3),(5.46,5.4),(4.13,.55)],-.48,1.02,3,.07)
        def blade(y,x1,x2,z,h):
            return [(s*x,y,v) for x,v in [(x1,z),(x1+.13,z+h),(x2-.13,z+h),(x2,z+h*.54),(x2,z-.19),(x1+.09,z-.24)]]
        rows=[(-5.43,3.84,4.64,.32,.47),(-2.36,4.03,5.23,.41,.52),(.64,4.38,5.86,.45,.49),(4.78,5.34,6.59,.21,.43),(7.24,6.01,6.37,-.17,.18)]
        for j,(a,b) in enumerate(zip(rows,rows[1:])):
            end=list(b);end[0]-=.05
            solid(blade(*a),blade(*end),2 if (s<0 or j in [1,3]) else 0,.044,True)
        wing([(5.24,3.7),(6.54,4.78),(6.36,7.27),(5.96,7.27)],-.42,.29,1)
        beam((s*6.58,4.7,.18),(s*6.46,6.19,-.06),.088,nav[idx])
        beam((s*5.52,5,.26),(s*6.03,7.19,-.06),.074,lime)
        for j in range(9):
            y=-1.98+j*.235
            box((s*(4.62+j*.043),y,.941),(.79,.113,.07),1,.016,(0,0,-s*.12))
        # Diagonal racing bands on the pitched blade skin
        for j in range(3):
            y=3.28+.21*j
            a=(y-.64)/4.09
            cx=s*(5.12+.845*a)
            z=.94-.3*a+.008
            badge((cx,y,z),(.926,s*.24,-s*.24*.3/4.09),(s*.027,.123,-.123*.3/4.09),1)
        for j in range(3):
            y=1.51+.31*j
            a=(y-.64)/4.09
            cx=s*(5.04+.845*a+.068*j)
            z=.94-.3*a
            rod((cx,y,z-.025),(cx,y,z+.014),.113,1,24)
        # Square core, ceramic jackets, scoop
        pod(x,-6.59,.37,.13,1.37,1.39,1,.105,True)
        for j,(a,b) in enumerate([(-6.27,-4.91),(-4.82,-2.14),(-2.05,-.81)]):
            pod(x,a,b,.13,1.44,1.46,2 if (j==1 and s>0) else 0 if j!=2 else 3,.068,True)
            box((x,(a+b)/2,1.607),(1.75,b-a-.12,.085),2 if j==1 and s>0 else 1,.022,k=True)
        if s<0:
            for j in range(11):
                box((x,-4.56+j*.212,1.711),(1.39,.117,.15),3,.022,(.41,0,0))
            for dx in [-.76,.76]:box((x+dx,-3.466,1.69),(.074,2.43,.105),4)
        else:
            box((x,-3.49,1.658),(1.26,1.94,.041),1,.011,k=True)
            box((x,-3.49,1.694),(1.18,1.85,.079),2,.018,k=True)
            badge((x,-4.12,1.735),(.98,0,0),(0,.23,0),15)
            for dx in [-.44,.44]:
                for y in [-3.76,-2.82]:box((x+dx,y,1.744),(.105,.24,.045),4)
            box((x,-3.23,1.744),(.59,.17,.045),1)
        for j in range(4):
            y=-4.34+j*.61
            box((s*4.693,y,-.379),(.081,.56,.96),3,.02)
            for h in range(4):box((s*4.745,y,-.65+h*.18),(.061,.43,.061),1)
        badge((s*4.68,-5.55,.1),(0,s*1.12,0),(0,0,1.37),9)
        badge((x,-5.59,1.652),(1.48,0,0),(0,1.13,0),12)
        for j in range(8):box((x,-1.91+j*.135,1.67),(1.46,.057,.085),4)
        pod(x,-.73,1.34,.13,1.46,1.44,2 if s<0 else 0,.065,True,.82)
        pod(x,1.31,1.43,.13,1.09,1.03,3,.02,True)
        pod(x,1.42,1.48,.13,.99,.94,1,.009,True)
        for j in range(12):box((x,1.49,-.63+j*.138),(1.76,.065,.052),3,.01,(.35,0,0))
        for i in [-1,1]:
            box((x+i*.58,1.515,.13),(.058,.135,1.72),4)
            box((x+i*.87,1.515,.13),(.046,.055,1.12),lime)
        # Nested throat, adjustable nozzle petals and hydraulic actuators
        for y,w,c in [(-6.68,1.33,3),(-6.81,1.24,4),(-6.95,1.14,1),(-7.02,1.03,engine),(-7.08,.91,3),(-7.13,.81,engine)]:
            pod(x,y,y+.16,.13,w,w,c,.025,True)
        for j in range(4):
            def local(u,y,v):return (x+u*cos(j*pi/2)-v*sin(j*pi/2),y,.13+u*sin(j*pi/2)+v*cos(j*pi/2))
            for i in range(-2,3):
                u=i*.385
                def flap(y,v,w):return [local(u+a*w,y,v+h) for a,h in [(-1,0),(1,0),(.76,.17),(-.76,.17)]]
                solid(flap(-6.51,1.26,.187),flap(-8.03+.09*abs(i),1.02,.17),3 if i%2 else 4,.023,True)
                rod(local(u,-6.37,1.49),local(u,-7.51,1.26),.049,1,10)
                rod(local(u,-6.39,1.5),local(u,-7,1.387),.072,6,12)
            beam(local(-.89,-7.73,.975),local(.89,-7.73,.975),.049,engine)
        for j in range(-3,4):box((x,-7.17,.13+.204*j),(1.53,.099,.079),1,.016)
        pod(x,-7.239,-7.125,.13,.38,.38,3,.021)
        pod(x,-7.25,-7.22,.13,.223,.223,1,.008)
        box((x,-7.26,.13),(.24,.03,.041),lime)
        # Canted keels
        def fin(xx,z,y,w):return [(s*(xx+a),y+b,z) for a,b in [(-.095,0),(.095,0),(.095,w),(-.095,w)]]
        solid(fin(4.05,1.11,-6.3,3.55),fin(4.83,2.68,-5.86,1.36),1,.04,True)
        solid(fin(4.83,2.68,-5.86,1.36),fin(4.99,2.99,-5.76,.98),2,.026,True)
        box((s*4.97,-5.72,2.96),(.12,.13,.085),tail)
        # Wing repeaters, ordnance, belly lift fans
        gx=s*2.27
        pod(gx,1.32,3.76,-.11,.45,.47,3,.04,True,.68)
        for y,l,r,c in [(3.58,1.92,.168,1),(3.76,.37,.24,4),(4.24,.095,.208,6),(5.26,.36,.21,3),(5.61,.025,.14,1)]:
            rod((gx,y,-.11),(gx,y+l,-.11),r,c,20,True)
        for i in range(6):rod((gx,4.55+i*.1,-.11),(gx,4.59+i*.1,-.11),.187,4)
        mx=s*5.1
        box((mx,1.86,-.6),(.25,2.1,.29),3)
        rod((mx,.23,-.89),(mx,3.59,-.89),.205,0,24,True)
        rod((mx,3.45,-.89),(mx,3.82,-.89),.17,1,24)
        rod((mx,3.21,-.89),(mx,3.33,-.89),.215,2)
        for j in [-1,1]:beam((mx,.9,-.89),(mx+j*.47,.32,-.89),.11,3)
        for y in [-4.2,-.64]:
            for r,z,c in [(.9,-1.37,3),(.77,-1.42,1),(.64,-1.45,engine),(.54,-1.47,1),(.26,-1.5,4)]:rod((x,y,z),(x,y,z+.16),r,c,32)
            for i in range(12):
                a=i*pi/6;box((x+.43*cos(a),y+.43*sin(a),-1.48),(.43,.08,.054),3,.012,(0,0,a+.32))
    if lod:
        box((0,-5.49,.28),(3.15,.12,2.53),3,.02,k=True)
        return
    for i in range(5):
        y=-4.43+i*1.98
        box((0,y,-1.265),(2.64,1.93,.137),3 if i%2 else 7,.035)
        box((0,y,-1.342),(1.99,1.61,.05),1)
        if i==1:badge((0,y,-1.37),(-1.88,0,0),(0,1.49,0),12)
        else:
            for x in [-.48,.48]:box((x,y,-1.379),(.9,1.49,.071),7 if i!=3 else 2)
        for x in [-1.46,1.46]:rod((x,y-.95,-1.29),(x,y+.95,-1.29),.09,4)
    # Articulated legs
    for i,(x,y,z) in enumerate([(-3.22,-2.63,-1.24),(3.22,-2.63,-1.24),(0,5.5,-1.07)]):
        parent='gear_'+str(i);pivots[parent]=(x,y,z)
        box((x,y,-2.405),(.86,1.51,.15),1,.042)
        box((x,y,-2.286),(.73,1.2,.14),4,.038)
        for s in [-1,1]:
            rod((x+s*.2,y-.25,z),(x+s*.2,y+.2,-2.27),.095,4)
            rod((x+s*.2,y-.25,z),(x+s*.2,y-.03,-1.85),.15,3)
            beam((x+s*.2,y-.57,-2.22),(x+s*.2,y+.33,z),.11,2)
        for yy,zz in [(.2,-2.19),(-.25,z)]:
            rod((x-.39,y+yy,zz),(x+.39,y+yy,zz),.146,3)
        box((x,y,z),(.89,1.14,.24),1,.043)
    parent='ramp'
    angle=atan2(1.56,2.1);length=math.hypot(1.56,2.1)
    def step(x,y,z,w,l,h,c):box((x,-5.5-y*cos(angle)-z*sin(angle),-.92-y*sin(angle)+z*cos(angle)),(w,l,h),c,.012,(angle,0,0))
    solid([(x,y,z) for x in [-1.23] for y,z in [(-5.5,-.92),(-7.6,-2.48),(-7.35,-2.48),(-5.425,-1.045)]],[(x,y,z) for x in [1.23] for y,z in [(-5.5,-.92),(-7.6,-2.48),(-7.35,-2.48),(-5.425,-1.045)]],3,.009)
    for i in range(15):step(0,.11+i*.17,.009,1.86,.09,.02,1)
    for s in [-1,1]:
        step(s*1.12,length/2-.02,.043,.17,length-.04,.105,4)
        for j in range(5):step(s*1.12,.22+j*.51,.105,.07,.23,.018,lime)
        parent='hull'
        box((s*1.4,-5.49,.27),(.34,.22,2.45),3,.034)
        box((s*1.39,-5.61,.38),(.058,.045,1.86),white)
        parent='ramp'
    parent='interior'
    # Cabin panels
    for i in range(8):
        y=-5.06+i*.808
        box((0,y,-.945),(2.96,.79,.05),3)
        box((0,y,1.394),(2.93,.78,.087),7)
        for s in [-1,1]:
            box((s*.93,y,1.326),(.31,.77,.105),1)
            box((s*.93,y,1.265),(.13,.64,.025),white)
            box((s*.67,y,-.906),(.034,.76,.015),2)
            box((s*1.53,y,.23),(.125,.785,2.26),7)
            for z in [-.76,1.18]:box((s*1.36,y,z),(.29,.8,.25),3,.03,(0,.73,0))
    for s in [-1,1]:
        for j in range(3):rod((s*(1.19+.087*j),-5.43,1.16-j*.075),(s*(1.19+.087*j),.98,1.16-j*.075),.049,6 if j==0 else 4)
        for y in [-5.31,-3.48,-.29,.82]:
            box((s*1.39,y,.2),(.19,.13,2.1),1)
            beam((s*1.39,y,.93),(s*1.08,y,1.32),.14,3)
            box((s*1.28,y,.49),(.04,.07,.65),lime)
        for y in [-3.48,.82]:box((0,y,1.268),(2.64,.15,.16),3)
        box((s*1.1,1,.22),(.97,.14,2.35),7,.025)
        box((s*.67,.89,.14),(.13,.15,2.1),1)
        box((s*.67,.806,.38),(.042,.024,1.31),lime)
    box((0,1,1.349),(3.03,.18,.259),3)
    parent='door_0'
    box((0,1,.157),(1.26,.097,2.154),1,.026)
    for s in [-1,1]:
        box((0,1+s*.053,.13),(1.13,.035,1.87),0)
        box((-.45,1+s*.08,.13),(.116,.027,1.82),2)
    badge((.07,.921,.49),(.67,0,0),(0,0,.61),13)
    box((.33,.905,-.19),(.26,.075,.14),3)
    parent='interior'
    # Locker, tool board, berth, galley
    for i in range(2):
        y=-4.91+i*.83
        box((-1.21,y,.11),(.51,.796,1.87),3,.045)
        box((-.938,y,.11),(.065,.716,1.75),2 if i==0 else 0)
        for j in range(6):box((-.9,y,.63+j*.04),(.02,.44,.019),1)
        box((-.888,y-.21,.09),(.05,.068,.36),1)
        badge((-.9,y,-.39),(0,.48,0),(0,0,.48),12)
    box((1.34,-4.44,.14),(.26,1.6,1.82),1)
    for i in range(6):
        y=-5.03+.232*i
        for z in [-.11,.47]:box((1.155,y,z),(.14,.19,.13),4)
        rod((1.09,y,-.29),(1.09,y,.61),.047,6)
        rod((1.09,y,-.33),(1.09,y,-.01),.066,2)
        box((1.09,y,.64),(.14,.17,.15 if i%2 else .081),3)
        if i%2:rod((1.09,y,.64),(1.09,y,.836),.041,4)
        else:rod((1.01,y,.64),(1.16,y,.64),.071,4)
        for j in range(3):rod((1.09,y,-.27+j*.084),(1.09,y,-.247+j*.084),.071,1)
    box((-1.14,-1.9,-.43),(.79,2.53,.19),3,.06)
    box((-1.12,-1.9,-.238),(.73,2.39,.21),7,.057)
    box((-1.1,-1.08,-.073),(.61,.48,.15),0,.04)
    for y in [-2.73,-2.43]:
        box((-1.1,y,-.112),(.74,.28,.057),5)
    for y in [-2.91,-.9]:
        rod((-1.42,y,.77),(-.79,y,-.44),.031,4)
    for s in [-1,1]:
        for i in range(4):
            y=-2.93+i*.728
            box((s*1.24,y,.88),(.47,.69,.56),3,.032)
            box((s*.993,y,.88),(.064,.63,.48),0)
            box((s*.95,y,.74),(.034,.28,.057),1)
            box((s*1.15,y,.581),(.12,.56,.027),white)
    for y in [-2.87,-2.04,-1.21]:
        box((1.21,y,-.46),(.56,.8,.89),3)
        for j in range(3):
            box((.9,y,-.71+.28*j),(.076,.73,.237),7)
            box((.852,y,-.65+.28*j),(.043,.28,.046),1)
    box((1.16,-2.04,.005),(.69,2.55,.079),4)
    box((1.3,-1.51,.31),(.37,1.05,.54),1)
    badge((1.109,-1.51,.31),(0,-.94,0),(0,0,.45),11)
    for y in [-3,-2.68,-2.36]:rod((1.2,y,.05),(1.2,y,.33),.107,6)
    for y in [-3,-2.68,-2.36]:
        for z,r,h,c in [(.32,.117,.048,1),(.37,.082,.032,4),(.12,.111,.036,2)]:
            rod((1.2,y,z),(1.2,y,z+h),r,c)
    for i in range(8):
        box((-1.11,-2.922+i*.109,-.085),(.717,.134,.109),5,.035)
    box((-1.11,-2.8,-.024),(.705,.084,.019),2)
    for i in range(8):
        y=-5.06+i*.808
        for x in [-.492,.492]:
            box((x,y,-.915),(.134,.224,.018),1,.005)
            box((x,y,-.905),(.082,.153,.016),4,.004)
    # Pilot chair
    box((0,2.63,-.706),(.46,.65,.43),3,.05)
    box((0,2.66,-.532),(.78,.77,.18),1,.045)
    box((0,2.666,-.46),(.59,.64,.105),5,.028)
    box((0,2.3,.015),(.75,.18,1.17),3,.049,(.13,0,0))
    for i in range(6):box((0,2.424-i*.019,-.29+.138*i),(.56,.15,.128),5,.03)
    box((0,2.2,.679),(.46,.26,.31),1,.065)
    for s in [-1,1]:
        box((s*.354,2.38,.11),(.113,.23,.93),2,.027,(.13,0,0))
        box((s*.48,2.92,-.334),(.24,.89,.29),1,.028)
        box((s*.48,2.87,-.17),(.211,.53,.06),5)
        box((s*1.32,3.69,-.314),(.42,1.94,1.05),3,.055)
        badge((s*1.32,3.35,.216),(.35,0,0),(0,.85,0),11)
    box((0,4.19,-.27),(2.76,.85,1.025),1,.054)
    box((0,4.08,.232),(2.75,.73,.15),3,.036)
    for s in [-1,1]:
        box((s*.67,4.09,.323),(.82,.28,.059),1)
        for j in range(9):
            box((s*(.36+j*.077),4.09,.354),(.046,.19,.028),4 if j!=2 else 2)
    for i in [-1,0,1]:
        a=-i*.42;rot=Euler((-.0,0,a)).to_matrix();origin=V((i*.665,3.72-abs(i)*.14,.067))
        def control(x,y,z,d,c):box(origin+rot@V((x,y,z)),d,c,.012,(0,0,a))
        control(0,0,0,(.683,.17,.48),3)
        control(0,-.085,0,(.634,.035,.421),1)
        badge(origin+rot@V((0,-.105,.014)),rot@V((.566,0,0)),(0,0,.332),screens[i+1])
        for j in range(8):control(-.238+j*.068,-.117,-.178,(.049,.028,.027),lime if j==3 else 4)
        for s in [-1,1]:control(s*.302,-.123,.116,(.025,.033,.045),white)
        control(0,-.018,.255,(.685,.28,.04),1)
    for s in [-1,1]:
        rod((s*.445,3.19,-.26),(s*.405,3.31,.091),.044,4)
        box((s*.405,3.31,.084),(.109 if s>0 else .25,.13,.24 if s>0 else .127),1,.032,(-.26,0,0))
        box((s*.405,3.243,.132),(.063,.04,.053),2)
        rod((s*.405,3.294,.162 if s>0 else .129),(s*.405,3.294,.205 if s>0 else .158),.031,lime)
def assemble():
    parents={}
    for name,p in pivots.items():
        if lod and name!='hull':continue
        o=bpy.data.objects.new(name,None);scene.collection.objects.link(o);o.location=p;parents[name]=o
        if name.startswith('gear_'):o.parent=parents['gear']
    for (name,b),objects in data.items():
        verts=[];faces=[];ts=[];mats=[]
        for vs,fs,t,uv in objects:
            l=len(verts);verts.extend([v-V(pivots[name]) for v in vs])
            for f in fs:
                faces.append([l+i for i in f]);ts.append((t,uv))
        me=bpy.data.meshes.new(name);me.from_pydata(verts,[],faces)
        obj=bpy.data.objects.new(name+' / skin',me);scene.collection.objects.link(obj);obj.parent=parents[name]
        bm=bmesh.new();bm.from_mesh(me);bmesh.ops.recalc_face_normals(bm,faces=list(bm.faces));bm.to_mesh(me);bm.free()
        me.update()
        uvmap=me.uv_layers.new().data
        for f,(t,uv) in zip(me.polygons,ts):
            if lod and type(t)!=int:t=0 if t in [engine,white] else 1
            m=paint if type(t)==int else t
            if m not in mats:mats.append(m);me.materials.append(m)
            f.material_index=mats.index(m)
            axis=max(range(3),key=lambda i:abs(f.normal[i]))
            ax,ay=[(1,2),(0,2),(0,1)][axis]
            points=[(verts[i][ax],verts[i][ay]) for i in f.vertices]
            low=[min(v[i] for v in points) for i in [0,1]];size=[max(v[i] for v in points)-low[i] for i in [0,1]]
            for j,l in enumerate(f.loop_indices):
                if uv:u,v=[(0,0),(1,0),(1,1),(0,1)][j]
                else:u,v=[.5+((points[j][i]-low[i])/max(.0001,size[i])-.5)*(1 if size[i]>.48 else .63) for i in [0,1]]
                if not uv and f.normal[axis]*[1,-1,1][axis]<0:u=1-u
                if type(t)==int:u,v=(t%4+.007+.986*u)/4,(3-t//4+.007+.986*v)/4
                uvmap[l].uv=(u,v)
        if b:
            mod=obj.modifiers.new('milled radii','BEVEL');mod.width=b;mod.segments=2 if b>=.025 else 1;mod.harden_normals=True;mod.limit_method='ANGLE';mod.angle_limit=.48
            for f in me.polygons:f.use_smooth=True
            mod=obj.modifiers.new('face weighting','WEIGHTED_NORMAL');mod.keep_sharp=True
    for pivot in parents.values():
        children=[o for o in pivot.children if o.type=='MESH']
        if len(children)<2:continue
        bpy.ops.object.select_all(action='DESELECT')
        for o in children:o.select_set(True)
        bpy.context.view_layer.objects.active=children[0]
        bpy.ops.object.convert(target='MESH');bpy.ops.object.join()
    bpy.context.view_layer.update()
def export(path):
    bpy.ops.export_scene.gltf(filepath=path,export_format='GLB',export_yup=True,export_apply=True,export_image_format='AUTO',export_cameras=False,export_lights=False)
def sidecar():
    anchors={}
    def anchor(id,x,y,z,**kw):anchors[id]=dict(pos=[x,z,-y],**kw)
    anchor('seat',0,2.66,-.41);anchor('camera',0,2.66,.74);anchor('seatExit',.86,2,-.92);anchor('rampFoot',0,-7.6,-2.48);anchor('bed',-1.12,-1.9,-.13)
    for i,s in enumerate([-1,1]):
        anchor('thruster_main_'+str(i),s*3.23,-8.03,.13,dir=[0,0,1],radius=1)
        for j,y in enumerate([-4.2,-.64]):anchor('thruster_vtol_'+str(2*i+j),s*3.23,y,-1.53,dir=[0,-1,0],radius=.63)
        anchor('gun_'+str(i),s*2.27,5.64,-.11,dir=[0,0,-1]);anchor('missile_'+str(i),s*5.1,3.84,-.89,dir=[0,0,-1])
        anchor('headlight_'+str(i),s*1.5,5.55,-.57,dir=[0,0,-1])
    for i,y in enumerate([-4.52,-2.3,.16,2.98]):anchor('light_'+str(i),0,y,1.09,color='#eef6ff',intensity=.84)
    walk=[]
    def area(id,x,u,z,v,h=-.92):walk.append(dict(id=id,min=[x,z],max=[u,v],floor=h,height=2.1,axis='z'))
    area('cockpit',.66,1.13,-2.34,-1.48);area('crossing',-1.13,1.13,-1.91,-1.31);area('door',-.31,.31,-1.72,-.2);area('cabin',-.42,.48,-.58,3.82);area('airlock',-.56,.66,3.46,5.81);area('ramp',-.76,.76,5.5,7.6,[-.92,-2.48])
    dg=bpy.context.evaluated_depsgraph_get()
    coords=[o.matrix_world@V(v) for o in [ob.evaluated_get(dg) for ob in scene.objects if ob.type=='MESH'] for v in o.bound_box]
    pts=[(x,z,-y) for x,y,z in coords]
    bounds={key:[round(fn(p[i] for p in pts),4) for i in range(3)] for key,fn in [('min',min),('max',max)]}
    json.dump(dict(id='mintaka',name='MINTAKA',bounds=bounds,groundY=-2.48,anchors=anchors,ramp=dict(closedAngle=-pi/2-atan2(1.56,2.1)),doors={'door_0':dict(slide=[1.32,0,0],pos=[0,.2,-1])},walk=walk),open(out+'.json','w'),indent=2)
def render(views,width):
    scene.render.engine='CYCLES';scene.cycles.samples=4 if width<1600 else 5;scene.cycles.use_denoising=True;scene.cycles.max_bounces=3
    scene.render.resolution_x=width;scene.render.resolution_y=int(width*.625);scene.render.resolution_percentage=100;scene.render.image_settings.file_format='JPEG';scene.render.image_settings.quality=94
    scene.world=bpy.data.worlds.new('Dusk');scene.world.use_nodes=True;scene.world.node_tree.nodes.get('Background').inputs[0].default_value=(.135,.163,.225,1)
    def light(kind,p,target,energy,color,size):
        d=bpy.data.lights.new(kind,kind);o=bpy.data.objects.new(kind,d);scene.collection.objects.link(o);o.location=p;o.rotation_euler=(V(target)-V(p)).to_track_quat('-Z','Y').to_euler();d.energy=energy;d.color=color
        if kind=='AREA':d.size=size
        elif kind=='SUN':d.angle=size
        else:d.shadow_soft_size=size
    light('SUN',(-6,4,9),(0,0,0),4.4,(1,.91,.81),.12)
    light('AREA',(8,-7,5),(0,0,0),2400,(.65,.8,1),8)
    light('AREA',(-3,1,-9),(0,0,0),940,(.68,.75,1),9)
    for y in [-4.52,-2.3,.16,2.98]:light('POINT',(0,y,1.03),(0,0,0),20 if y<2 else 5,(.88,.94,1),.42)
    cam=bpy.data.cameras.new('Review');o=bpy.data.objects.new('Review',cam);scene.collection.objects.link(o);scene.camera=o;cam.clip_start=.025
    for name,p,target,lens in views:
        o.location=p;o.rotation_euler=(V(target)-V(p)).to_track_quat('-Z','Y').to_euler()
        cam.type='PERSP' if lens>0 else 'ORTHO'
        if lens>0:cam.lens=lens
        else:cam.ortho_scale=-lens
        scene.render.filepath=D+'/renders/'+name+'.jpg';bpy.ops.render.render(write_still=True)
views=[('front',(-16,24,13),(0,.7,0),42),('rear',(16,-23,9),(0,-.9,0),43),('pilot',(0,2.66,.74),(0,4.2,.21),13),('cabin',(.05,-3.79,.74),(-.15,-.14,.05),15),('airlock',(-.13,-5.98,.55),(.3,-2.61,.08),14),('side',(-30,0,1),(0,1,0),-22),('top',(0,1,30),(0,1,0),-33),('belly',(13,21,-13),(0,.9,0),40)]
parts();assemble()
if 'fast' in sys.argv:
    sidecar();export(out+'.glb');render(views,800)
else:
    sidecar();export(out+'.glb')
    if 'exportonly' not in sys.argv:render(views[2:5] if 'clearance' in sys.argv else views,1600)
    bpy.ops.object.select_all(action='SELECT');bpy.ops.object.delete()
    data.clear();lod=True
    paint=mat('Flight ceramic',(1,1,1));nt=paint.node_tree
    nt.links.new(tex('distance'),nt.nodes.get('Principled BSDF').inputs['Base Color'])
    parts();assemble();export(out+'_lod.glb')
    bpy.ops.object.select_all(action='SELECT');bpy.ops.object.delete()
    bpy.ops.wm.read_factory_settings(use_empty=True);scene=bpy.context.scene
    bpy.ops.import_scene.gltf(filepath=out+'.glb')
    render([('reimport',(14,23,12),(0,.6,.1),41)],1600)
