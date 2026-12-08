"""Bake the merged campus into a portable height grid and collision mask.

Run with Python, NumPy and Pillow from the project directory after replacing the campus GLB.
"""
from pathlib import Path
import json
import math
import struct
import numpy as np
from PIL import Image, ImageDraw

ASSETS = Path(__file__).resolve().parents[1] / 'assets'
X, Z, STEP, WIDTH, HEIGHT = -53, -44, .2, 1460, 455
data = (ASSETS / 'campus.glb').read_bytes()
json_size = struct.unpack_from('<I', data, 12)[0]
gltf = json.loads(data[20:20+json_size])
binary = memoryview(data)[28+json_size:]
dtype = {5121:'u1',5123:'<u2',5125:'<u4',5126:'<f4'}

def accessor(index, dimensions):
    a = gltf['accessors'][index]
    v = gltf['bufferViews'][a['bufferView']]
    return np.frombuffer(binary, dtype[a['componentType']], a['count']*(1 if a['type']=='SCALAR' else dimensions),
                         v.get('byteOffset',0)+a.get('byteOffset',0)).reshape(-1, dimensions)

def transform(node):
    if 'matrix' in node:
        return np.array(node['matrix']).reshape(4,4).T
    x,y,z,w = node.get('rotation',[0,0,0,1])
    rot = np.array([[1-2*y*y-2*z*z,2*x*y-2*z*w,2*x*z+2*y*w],
                    [2*x*y+2*z*w,1-2*x*x-2*z*z,2*y*z-2*x*w],
                    [2*x*z-2*y*w,2*y*z+2*x*w,1-2*x*x-2*y*y]])
    m = np.eye(4)
    m[:3,:3] = rot * node.get('scale',[1,1,1])
    m[:3,3] = node.get('translation',[0,0,0])
    return m

heights = np.full((HEIGHT,WIDTH), -.045, dtype='f4')
heights[40:412,825:1296] = -1.61
surface_bias = .006
obstacles = Image.new('L', (WIDTH,HEIGHT))
draw = ImageDraw.Draw(obstacles)
plan = Image.new('RGB', (WIDTH,HEIGHT), '#6b7954')
plan_layers = {}
plan_draws = {}
markers = {'west-rocket':[-19.7,6.3],'solar-court':[74,0],
           'garden-rocket':[102.75,-16.7],'main-complex':[161,2],
           'concept-wing':[220,2], 'shed-row':[38,-35]}
colors = {'road':'#515b56','building':'#bcb9a1','solar':'#436578',
          'walk':'#8c8b73','grass':'#6e805a','soil':'#856d51','wall':'#a39e82'}
for layer in colors:
    plan_layers[layer] = Image.new('L', (WIDTH,HEIGHT))
    plan_draws[layer] = ImageDraw.Draw(plan_layers[layer])
foliage = Image.new('L', (WIDTH,HEIGHT))
foliage_draw = ImageDraw.Draw(foliage)

def plan_paint(triangle, layer):
    paint(triangle, plan_draws[layer], 255)


def coords(x,z):
    return (x-X)/STEP-.5, (z-Z)/STEP-.5

def paint(triangle, canvas, color, outline=False):
    points = [coords(x,z) for x,y,z in triangle]
    canvas.polygon(points,fill=color)
    if outline:
        canvas.line(points+[points[0]],fill=color,width=2)

def terrain(tri):
    q = np.array([coords(x,z) for x,y,z in tri])
    a,b,c = q
    ab,ac = b-a,c-a
    det = ab[0]*ac[1]-ab[1]*ac[0]
    if abs(det)<1e-7:
        return
    l,t = np.maximum(0,np.floor(q.min(0)).astype(int))
    r,f = np.minimum([WIDTH-1,HEIGHT-1],np.ceil(q.max(0)).astype(int))
    zz,xx = np.ogrid[t:f+1,l:r+1]
    d,e = xx-a[0],zz-a[1]
    u,v = (d*ac[1]-e*ac[0])/det,(ab[0]*e-ab[1]*d)/det
    valid = (u>=-1e-5)&(v>=-1e-5)&(u+v<=1.00001)
    area = heights[t:f+1,l:r+1]
    y = tri[0,1]+u*(tri[1,1]-tri[0,1])+v*(tri[2,1]-tri[0,1])
    np.maximum(area,np.where(valid,y+surface_bias,-2.0),out=area)

def footprint(x0,z0,x1,z1,value):
    draw.rectangle([coords(x0,z0),coords(x1,z1)],fill=value)

def tree(x,z,r):
    draw.ellipse([coords(x-r,z-r),coords(x+r,z+r)],fill=4)

def walk(i,parent):
    n = gltf['nodes'][i]
    w = parent @ transform(n)
    for child in n.get('children',[]):
        walk(child,w)
    if 'mesh' not in n:
        return
    index=n['mesh']
    if index in range(28,44):
        if index in [30,31,32,33,34,35,40,42]:
            x,_,z=w[:3,3]
            scale=np.linalg.norm(w[:3,0])
            tree(x,z,(.21 if index in [32,33,34,35,42] else .35)*scale)
            r=scale*(1.6 if index in [32,33,34,35,42] else 2.4)
            foliage_draw.ellipse([coords(x-r,z-r),coords(x+r,z+r)],fill=100)
        return
    if index in (47,48):
        return
    mesh=gltf['meshes'][index]
    for p in mesh['primitives']:
        mat=gltf['materials'][p['material']]['name'].lower()
        vs=accessor(p['attributes']['POSITION'],3) @ w[:3,:3].T + w[:3,3]
        faces=vs[accessor(p['indices'],3)]
        is_road='asphalt' in mat
        walkable = ((index in [0,7,11,12,45]) and (is_road or any(term in mat for term in
                    ('grass','pavers','redinterlocking','paver','laterite','gravel','tiledeck','porchtile','concrete_pad','concretetrim','bedding','stilt_floor'))))
        if index==5:
            walkable='granite' in mat or 'concrete' in mat or 'pavers' in mat
        for f in faces:
            nrm = np.cross(f[1]-f[0],f[2]-f[0])
            if walkable and nrm[1]>1e-7 and f[:,1].max() < (3.0 if index==5 else .94):
                terrain(f)
                color=('road' if is_road else 'grass' if 'grass' in mat else
                       'soil' if 'laterite' in mat else 'walk')
                if not (index==45 and f[:,1].max()<-1.54):
                    plan_paint(f,color)
    # Building shells and column lines are intentionally continuous across doorway thresholds.
    structural = (index in [1,2,3,6,7,8,9,10,15,22,23,24,44])
    for p in mesh['primitives']:
        mat=gltf['materials'][p['material']]['name'].lower()
        vs=accessor(p['attributes']['POSITION'],3) @ w[:3,:3].T + w[:3,3]
        faces=vs[accessor(p['indices'],3)]
        if structural:
            if index in [6,7,8,9] and any(s in mat for s in ['sign','steel','mullion','curb','rocket','stainless','glass','stilt_floor','pvc_pipe']):
                continue
            if index==44 and 'limestone' in mat:
                continue
            for f in faces:
                lo, hi = f[:,1].min(), f[:,1].max()
                if hi > .74:
                    plan_paint(f,'building')
                # Allow walking through B1's underground stilt parking: only stamp obstacles that
                # actually intersect stilt/ground walking height (columns, ground walls, bollards),
                # never the overhead stilt ceiling or upper floors!
                if index in [6,7,8,9,10]:
                    if lo < 1.15 and hi > -1.35:
                        # Skip wide ceiling slabs in mesh 7
                        if index == 7 and lo > 1.0:
                            continue
                        paint(f,draw,min(200,max(10,math.ceil(max(hi, 0.5)*4+7))),True)
                elif hi > .74:
                    paint(f,draw,min(200,max(10,math.ceil(hi*4+7))),True)
        elif index==0:
            if mat=='solarpanelarray':
                for f in faces:
                    plan_paint(f,'solar')
            elif mat in ['b2_creamplaster','whiteplaster','terracottaorange','darkconcretebase','b3_corrugatedroof','darkgreyplaster','plaingreyplaster','maingatesteel','algaegreenchainlink','algaegreensteel','blackgranite']:
                for f in faces:
                    lo, hi = f[:,1].min(), f[:,1].max()
                    if hi > .78 and lo < 2.1 and not (mat=='b3_corrugatedroof' and hi < 4.0):
                        paint(f,draw,min(200,max(10,math.ceil(hi*4+7))),True)
                        if mat not in ['algaegreenchainlink','algaegreensteel']:
                            plan_paint(f,'building')
        elif index in [13,14,16,17,18,19,20,21,25,26,46]:
            for f in faces:
                lo,hi=f[:,1].min(),f[:,1].max()
                if index==20 and 'solar_pv_top' in mat:
                    plan_paint(f,'solar')
                if index==20 and 'footing' not in mat:
                    continue
                if index==26 or index==46 or (.22<hi and lo<1.22):
                    paint(f,draw, max(4,min(175,math.ceil(hi*4+5))),True)
                    if index in [26,46]:
                        plan_paint(f,'wall')

for i in gltf['scenes'][0]['nodes']:
    walk(i,np.eye(4))

# B1's underground stilt parking (x=149..184, z=-23..25) is now walkable between stilt columns.
# Exterior of the narrow concept wing remains available to walk around.
footprint(214.2,-22.4,225.8,26.4,75)
# Gate bars still leave geometric gaps, but the gate is closed in game.
footprint(227.2,-42.53,233.8,-42.15,16)
# Main sectors lie on a common platform.
mask=np.asarray(obstacles,dtype='u1')
nav=ASSETS/'navigation.bin'
nav.write_bytes(struct.pack('<4sII3f',b'NAV1',WIDTH,HEIGHT,X,Z,STEP)+
                np.rint(heights*1000).astype('<i2').tobytes()+mask.tobytes())
for layer in ['soil','grass','walk','road','building','solar','wall']:
    plan.paste(colors[layer],(0,0,WIDTH,HEIGHT),plan_layers[layer])
plan.paste('#2c513a',(0,0,WIDTH,HEIGHT),foliage)
plan.resize((730,228),Image.Resampling.LANCZOS).save(ASSETS/'site-plan.webp',quality=91)
print(f'{nav.name}: {WIDTH} × {HEIGHT} grid at {STEP:g} m')
