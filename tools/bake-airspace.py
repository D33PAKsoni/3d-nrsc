"""Rebuild the overhead clearance grid for the supplied campus. Requires numpy and Pillow."""
from pathlib import Path
import numpy as np
from PIL import Image, ImageDraw
import json, struct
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

# Store the upper surface of structures in quarter metres. Project triangles
# low-to-high so roofs override walls. Ground navigation remains independent.
grid = Image.new('L', (WIDTH, HEIGHT))
draw = ImageDraw.Draw(grid)
layers = [[] for _ in range(256)]
def collect(i, parent):
    node = gltf['nodes'][i]
    m = parent @ transform(node)
    for child in node.get('children', []):
        collect(child, m)
    mesh = node.get('mesh')
    if mesh is None or 28 <= mesh <= 43 or mesh >= 47:
        return
    for p in gltf['meshes'][mesh]['primitives']:
        v = accessor(p['attributes']['POSITION'], 3) @ m[:3,:3].T + m[:3,3]
        f = v[accessor(p['indices'], 3)]
        for t in f[f[:,:,1].max(axis=1) > 1.05]:
            layers[min(255, int(np.ceil(t[:,1].max()*4)))].append(
                [((x-X)/STEP,(z-Z)/STEP) for x,y,z in t])
for node in gltf['scenes'][0]['nodes']:
    collect(node, np.eye(4))
for h, layer in enumerate(layers):
    for points in layer:
        draw.polygon(points, fill=h)
(ASSETS/'airspace.bin').write_bytes(grid.tobytes())
