import {
  AdditiveBlending, CanvasTexture, Color, CylinderGeometry, DoubleSide, Group,
  InstancedMesh, Mesh, MeshBasicMaterial, MeshStandardMaterial, Object3D,
  PlaneGeometry, ShaderMaterial, SRGBColorSpace, Vector3
} from 'three';
import { EXHIBITS, nearby } from './codes.js';

const clamp = t => Math.max(0, Math.min(1, t));
const curve = t => clamp(t) ** 2 * (3 - 2 * clamp(t));

// The west model is baked into Sector A with unrelated red and steel details.
// Split triangles in world space, keeping the original UVs, normals and transforms.
export function splitExhibits(gltf) {
  const groups = EXHIBITS.map(site => {
    const group = new Group();
    group.name = site.name + ' • moving exhibit';
    return group;
  });
  const point = new Vector3();
  gltf.scene.updateMatrixWorld(true);
  gltf.scene.traverse(obj => {
    if (!obj.isMesh) return;
    const id = gltf.parser.associations.get(obj)?.meshes;
    if (id !== 0 && id !== 13) return;
    const west = id === 0;
    const name = obj.material.name;
    if (west ? !/^(BlackStructuralSteel|PSLV_White|ISRO_Red)$/.test(name) :
      !/^(Steel_DarkGrey|Rocket_Nozzle|Rocket_ISRO_Livery|Steel_Galvanized|White_Painted)$/.test(name)) return;
    const siteIndex = west ? 0 : 1;
    const site = EXHIBITS[siteIndex], geo = obj.geometry;
    const moving = [], fixed = [], index = geo.index.array;
    const mask = new Uint8Array(geo.attributes.position.count);
    for (let i = 0; i < mask.length; i++) {
      point.fromBufferAttribute(geo.attributes.position,i).applyMatrix4(obj.matrixWorld);
      mask[i] = Math.hypot(point.x-site.x, point.z-site.z) < 1.02 &&
        point.y > (west ? 1.17 : name === 'Steel_DarkGrey' ? 1.41 : 1.15);
    }
    for (let i = 0; i < index.length; i += 3) {
      const a = index[i], b = index[i+1], c = index[i+2];
      (mask[a] && mask[b] && mask[c] ? moving : fixed).push(a,b,c);
    }
    if (!moving.length) return;
    const part = new Mesh(geo.clone().setIndex(moving),obj.material);
    part.name = name;
    part.applyMatrix4(obj.matrixWorld);
    part.castShadow = part.receiveShadow = true;
    groups[siteIndex].add(part);
    if (!fixed.length) obj.visible = false;
    else geo.setIndex(fixed);
  });
  return groups;
}

function livery(site, group) {
  // A wrap painted onto the cylindrical upper barrel of the west exhibit.
  const c = document.createElement('canvas');
  c.width = 1024; c.height = 512;
  const g = c.getContext('2d');
  g.fillStyle = '#142432'; g.textAlign = 'center'; g.font = 'bold 54px sans-serif';
  for (let x = 128; x < c.width; x += 256) {
    for (let i = 0; i < 5; i++) g.fillText('INDIA'[i], x, 168 + i * 56);
    g.fillStyle = '#fe8328'; g.fillRect(x-45, 44, 90, 17);
    g.fillStyle = '#038766'; g.fillRect(x-45, 78, 90, 17);
    g.fillStyle = '#142432'; g.beginPath(); g.arc(x, 69, 7, 0, Math.PI*2); g.fill();
  }
  g.fillRect(0, 4, 1024, 8); g.fillRect(0, 478, 1024, 4);
  for(let x=0;x<1024;x+=16) g.fillRect(x, 491, 5, 6);
  const map = new CanvasTexture(c); map.colorSpace = SRGBColorSpace; map.anisotropy = 4;
  const r = .404;
  const band = new Mesh(new CylinderGeometry(r,r,1.88,64,1,true),
    new MeshStandardMaterial({map, alphaTest:.44, roughness:.46, polygonOffset:true, polygonOffsetFactor:-2}));
  band.position.set(site.x,7.78,site.z);
  band.rotation.y = .38;
  group.add(band);
}

const plume = {
  vertexShader: `varying vec2 vUv;
    void main(){ vUv=uv;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.); }`,
  fragmentShader: `varying vec2 vUv; uniform float age;
    void main(){
      float v=vUv.y;
      float f=.85+.15*cos(38.*v-age*29.+sin(vUv.x*62.832+age*8.));
      vec3 flame=mix(vec3(1.,.09,.008),vec3(1.,.68,.21),smoothstep(.1,.88,v));
      flame=mix(flame,vec3(1.,.96,.78),smoothstep(.76,1.,v));
      gl_FragColor=vec4(flame, smoothstep(.01,.72,v)*f);
      #include <colorspace_fragment>
    }`,
  transparent:true, depthWrite:false, blending:AdditiveBlending, side:DoubleSide
};

function smokeSheet() {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const g = c.getContext('2d');
  for (let i=0;i<45;i++) {
    const angle = i * 2.4, radius = 35*Math.sqrt(i/45);
    const x=64+radius*Math.cos(angle), y=64+radius*Math.sin(angle);
    const s=g.createRadialGradient(x,y,0,x,y,25);
    s.addColorStop(0,'rgba(255,255,255,.42)'); s.addColorStop(1,'rgba(255,255,255,0)');
    g.fillStyle = s; g.fillRect(x-25,y-25,50,50);
  }
  return new CanvasTexture(c);
}

export function launchHeight(t) {
  const seconds = Math.max(0,t-1.65);
  return seconds * seconds * (1.78 + .30 * seconds);
}

export class Exhibits {
  constructor(scene, gltf, lighting) {
    this.lighting = lighting;
    this.groups = splitExhibits(gltf);
    this.groups.forEach((group,i) => { if(i===0) livery(EXHIBITS[i],group); scene.add(group); });
    this.fire = new Mesh(new CylinderGeometry(.43,.025,1,32,1,true).translate(0,-.5,0),
      new ShaderMaterial({...plume, uniforms:{ age:{value:0} }}));
    this.fire.material.forceSinglePass = true;
    this.cloud = new InstancedMesh(new PlaneGeometry(1,1), new MeshBasicMaterial({
      map:smokeSheet(), color:0xe8e5e1, transparent:true, depthWrite:false
    }), 132);
    this.cloud.frustumCulled = false;
    this.tmp = new Object3D();
    this.tint = new Color();
    scene.add(this.fire,this.cloud);
    this.reset();
  }

  reset() {
    this.active = -1;
    this.age = 0;
    this.tracking = false;
    this.fire.visible = this.cloud.visible = false;
    this.groups.forEach(group => { group.position.y = 0; group.visible = true; });
    this.lighting.launch = null;
  }

  start(player) {
    if (this.active >= 0) return 'Launch in progress';
    const i = nearby(player);
    if (i < 0) return 'Stand still on the ground within 5 m of a rocket';
    this.active = i;
    this.age = 0;
    this.tracking = true;
    this.site = EXHIBITS[i];
    return this.site.name + ' · Ignition';
  }

  update(dt, camera, quality) {
    if (this.active < 0) return;
    const t = this.age += dt, site = this.site;
    if (t >= 12) { this.reset(); return; }
    const height = launchHeight(t), bottom = site.bottom + height;
    const group = this.groups[this.active];
    group.position.y = height;
    group.visible = height < 360;
    const strength = curve((t-.55)*1.55);
    this.lighting.launch = { i:this.active, height, strength };
    this.fire.visible = strength > 0 && group.visible;
    this.fire.material.uniforms.age.value = t;
    this.fire.position.set(site.x,bottom+.055,site.z);
    this.fire.scale.set(strength, (.72 + Math.min(4.6,height)) * strength * (1+.06*Math.sin(t*42)), strength);
    this.cloud.visible = t < 10;
    if (!this.cloud.visible) return;
    const tmp = this.tmp;
    let count = 0;
    const stride = quality === 'performance' ? 2 : 1;
    for (let i=0;i<132;i+=stride) {
      const trail = i >= 56;
      const birth = trail ? 1.81 + (i-56)*.082 : .48 + i*.043;
      const a = (t-birth)/(trail ? 2.7 : 3.9);
      if (a <= 0 || a >= 1) continue;
      const theta = i * 2.39996;
      const spread = trail ? a * 1.15 : .24 + (3.3 + 2*Math.sin(i*23)**2) * Math.sqrt(a);
      const size = (trail ? 1.25 + a*4.4 : .46 + a*3.6) * (1-curve((a-.57)/.43));
      tmp.position.set(site.x+Math.sin(theta)*spread-a*a*1.9,
        trail ? Math.max(.36,launchHeight(birth)-.85+a*2) : .35+Math.cos(i*17)**2*.4+a*a*2.5,
        site.z+Math.cos(theta)*spread);
      tmp.scale.setScalar(size);
      tmp.quaternion.copy(camera.quaternion);
      tmp.rotateZ(theta+.52*a);
      tmp.updateMatrix();
      this.cloud.setMatrixAt(count,tmp.matrix);
      const glow = (1-a)*strength*(trail ? .36 : .78)*clamp(1-height*.08);
      this.tint.setRGB(.64+glow,.62+.32*glow,.63+.1*glow).multiplyScalar(1-this.lighting.night*.61);
      this.cloud.setColorAt(count++,this.tint);
    }
    this.cloud.count = count;
    this.cloud.visible = count > 0;
    this.cloud.instanceMatrix.needsUpdate = true;
    if (count) this.cloud.instanceColor.needsUpdate = true;
    this.cloud.material.opacity = .68*(1-curve((t-7.7)/2.3));
  }
}
