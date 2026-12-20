// Rebuild static packs from the original project's assets directory.
// Only the build step needs sharp. Serving, playing and testing require no packages.
import { createRequire } from 'node:module';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync, mkdirSync, copyFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { resolve, join } from 'node:path';
import { fileURLToPath } from 'node:url';
const sharp = createRequire(import.meta.url)('sharp');
const src = resolve(process.argv[2] || 'assets');
const site = fileURLToPath(new URL('../site/', import.meta.url));
const read = file => readFileSync(join(src, file));
const manifest = {};
mkdirSync(join(site,'packs'), {recursive:true});

function save(name, data, ext = 'bin') {
  const bytes = ext === 'bin' ? gzipSync(data,{level:9}) : data;
  const hash = createHash('sha256').update(bytes).digest('hex').slice(0,16);
  const url = 'packs/' + name + '.' + hash + '.' + ext;
  writeFileSync(join(site,url), bytes);
  manifest[name] = {url, bytes:bytes.length};
  console.log(name, bytes.length);
}

function parse(data) {
  const end = 20 + data.readUInt32LE(12);
  return {json:JSON.parse(data.subarray(20,end)), bin:data.subarray(end+8)};
}
function glb(json,bin) {
  json.buffers = [{byteLength:bin.length}];
  const str = Buffer.from(JSON.stringify(json));
  const len = (str.length+3)&~3;
  const out = Buffer.alloc(28+len+bin.length,32);
  for (const [i,n] of [0x46546c67,2,out.length,len,0x4e4f534a].entries()) out.writeUInt32LE(n,i*4);
  str.copy(out,20);
  out.writeUInt32LE(bin.length,20+len);
  out.writeUInt32LE(0x004e4942,24+len);
  bin.copy(out,28+len);
  return out;
}
function mapFrom(set) {
  return new Map([...set].sort((a,b)=>a-b).map((id,i)=>[id,i]));
}
function textures(material) {
  const p = material.pbrMetallicRoughness || {};
  return [p.baseColorTexture,p.metallicRoughnessTexture,material.normalTexture,
    material.occlusionTexture,material.emissiveTexture].filter(Boolean);
}
const cache = new Map();
async function transcode(g, data, avatar) {
  const tex = g.textures || [];
  for(const t of tex) {
    const image = g.images[t.source];
    const index = image.bufferView;
    const raw = data[index];
    const key = createHash('sha256').update(raw).digest('hex');
    let encoded = cache.get(key);
    if (!encoded) {
      const quality = avatar ? (t.source === 1 ? 93 : 91) : 83;
      encoded = await sharp(raw).webp({quality,alphaQuality:100,smartSubsample:true,effort:5}).toBuffer();
      cache.set(key,encoded);
    }
    if (encoded.length>=raw.length) continue;
    for(const ext of ['extensionsUsed','extensionsRequired']) {
      g[ext] ??= [];
      if (!g[ext].includes('EXT_texture_webp')) g[ext].push('EXT_texture_webp');
    }
    image.mimeType = 'image/webp';
    t.extensions = {EXT_texture_webp:{source:t.source}};
    delete t.source;
    data[index] = encoded;
  }
}
async function repack(g, bin, initialViews, avatar=false) {
  const data = initialViews.map(id=>{
    const v = bin.views[id];
    return bin.bytes.subarray(v.byteOffset||0,(v.byteOffset||0)+v.byteLength);
  });
  await transcode(g,data,avatar);
  const pieces = [];
  let offset = 0;
  g.bufferViews = data.map((part,i)=>{
    const v = {...bin.views[initialViews[i]],byteOffset:offset,byteLength:part.length};
    const pad = Buffer.alloc((-part.length)&3);
    pieces.push(part,pad);
    offset += part.length+pad.length;
    return v;
  });
  return glb(g,Buffer.concat(pieces));
}
const scene = parse(read('campus.glb'));
const specs = JSON.parse(read('foliage-views.json'));
const species = Object.keys(specs).map(Number);
const paired = new Map([[40,41],[42,43]]);
const detail = new Set([...species,...paired.values()]);
// A compact base map retains every object's transform, the architecture, and both exhibits.
// The detailed plant packs each contain ONE copy of each mesh, independent of population.
async function subset(ids,base) {
  const g = scene.json;
  const meshes = mapFrom(ids), matSet = new Set(), accSet = new Set();
  const json = {asset:g.asset,scene:0,scenes:base?g.scenes:[{nodes:[...meshes.values()]}],
    extensionsUsed:[...g.extensionsUsed], extensionsRequired:[...g.extensionsRequired], samplers:g.samplers};
  json.nodes = base ? g.nodes.map(n=>{
    if(n.mesh===undefined) return n;
    if(meshes.has(n.mesh)) return {...n,mesh:meshes.get(n.mesh)};
    const {mesh,...node}=n;
    return {...node,extras:{...node.extras,plantId:mesh}};
  }) : [...meshes.values()].map(mesh=>({mesh}));
  json.meshes = [...meshes.keys()].map(id=>{
    const m=structuredClone(g.meshes[id]);
    m.extras={...m.extras,sourceMesh:id};
    for(const p of m.primitives) {
      matSet.add(p.material); accSet.add(p.indices);
      for(const a of Object.values(p.attributes)) accSet.add(a);
    }
    return m;
  });
  const materials = mapFrom(matSet), accessors = mapFrom(accSet);
  for(const mesh of json.meshes) for(const p of mesh.primitives) {
    p.material=materials.get(p.material);
    p.indices=accessors.get(p.indices);
    for(const k in p.attributes) p.attributes[k]=accessors.get(p.attributes[k]);
  }
  json.materials=[...materials.keys()].map(i=>structuredClone(g.materials[i]));
  const maps=json.materials.flatMap(textures);
  const tex = mapFrom(new Set(maps.map(t=>t.index)));
  for(const t of maps) t.index=tex.get(t.index);
  if(tex.size) {
    json.textures=[...tex.keys()].map(i=>({...g.textures[i]}));
    const images=mapFrom(new Set(json.textures.map(t=>t.source)));
    json.images=[...images.keys()].map(i=>({...g.images[i]}));
    for(const t of json.textures) t.source=images.get(t.source);
  }
  json.accessors=[...accessors.keys()].map(i=>({...g.accessors[i]}));
  const refs=[...json.accessors,...(json.images||[])];
  const views=mapFrom(new Set(refs.map(a=>a.bufferView)));
  for(const a of refs) a.bufferView=views.get(a.bufferView);
  return repack(json,{views:g.bufferViews,bytes:scene.bin},[...views.keys()]);
}
save('campus',await subset(scene.json.meshes.map((_,i)=>i).filter(i=>!detail.has(i)),true));
const avatar=parse(read('field-explorer.glb'));
save('explorer',await repack(avatar.json,{views:avatar.json.bufferViews,bytes:avatar.bin},
  avatar.json.bufferViews.map((_,i)=>i),true));
for(const id of species) save('plant-'+id,await subset(paired.has(id)?[id,paired.get(id)]:[id],false));
for(const name of ['navigation','airspace']) save(name,read(name+'.bin'));
for(const name of ['foliage-views','tuft-blades','grass-blades','environment-0','environment-1','cosmic-sky'])
  save(name,read(name+'.webp'),'webp');
copyFileSync(join(src,'site-plan.webp'),join(site,'site-plan.webp'));
const code = '// Generated by tools/pack.mjs\nexport const packs = '+JSON.stringify(manifest,null,2)+
  ';\nexport const foliage = '+JSON.stringify(specs)+';\nexport const lamps = '+read('lamps.json').toString().trim()+';\n';
writeFileSync(join(site,'src/packs.js'),code);
