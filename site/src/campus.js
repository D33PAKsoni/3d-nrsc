import { DetailStream } from './stream.js';
import { foliage } from './packs.js';
import { buildDistrict, perimeterTrees } from './district.js';
import {
  Color, DoubleSide, Group, InstancedMesh, Matrix4,
  Mesh, MeshLambertMaterial, MeshStandardMaterial, PlaneGeometry, RepeatWrapping,
  SRGBColorSpace, Vector3
} from 'three';
import { mergeGeometries } from '../vendor/utils/BufferGeometryUtils.js';

const toYUp = new Matrix4().makeRotationX(Math.PI / 2);

function foliageCard(id, spec, texture, count) {
  const planes = [0, 1].map(view => {
    const geom = new PlaneGeometry(spec.size, spec.size).rotateY(view * Math.PI / 2);
    geom.translate(...spec.center);
    const uv = geom.attributes.uv;
    const col = spec.cell % 4;
    const row = Math.floor(spec.cell / 4) * 2 + view;
    for (let i = 0; i < 4; i++) {
      uv.setXY(i, (col + .002 + uv.getX(i) * .996) / 4, 1 - (row + .002 + (1 - uv.getY(i)) * .996) / 8);
    }
    return geom;
  });
  const geometry = mergeGeometries(planes);
  for (const p of planes) p.dispose();
  const material = new MeshLambertMaterial({ map: texture, side: DoubleSide, alphaTest: .28 });
  material.onBeforeCompile = shader => {
    // Silhouettes retain the photographed crown's own shading as the light moves.
    shader.vertexShader = shader.vertexShader.replace('#include <beginnormal_vertex>',
      '#include <beginnormal_vertex>\nobjectNormal=vec3(0.,1.,0.);');
    shader.fragmentShader = shader.fragmentShader.replace('#include <normal_fragment_begin>',
      '#include <normal_fragment_begin>\nnormal*=faceDirection;');
  };
  const batch = new InstancedMesh(geometry, material, count);
  batch.name = 'Landscape view ' + id;
  batch.frustumCulled = false;
  batch.castShadow = false;
  batch.receiveShadow = true;
  return batch;
}

function grassMaterial(material, detail) {
  material.roughness = .94;
  material.onBeforeCompile = shader => {
    shader.uniforms.turfBlades = { value: detail };
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec2 turfPosition;')
      .replace('#include <project_vertex>', '#include <project_vertex>\nturfPosition=(modelMatrix*vec4(transformed,1.)).xz;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec2 turfPosition; uniform sampler2D turfBlades;')
      .replace('#include <map_fragment>', `#include <map_fragment>
        vec2 p=turfPosition;
        vec3 fine=texture2D(turfBlades,p*.77).rgb;
        vec3 mid=texture2D(turfBlades,mat2(.81,-.59,.59,.81)*p*.31).rgb;
        float patches=.90+.12*sin(p.x*.38+sin(p.y*.31))+.055*cos(p.y*.75+p.x*.42);
        diffuseColor.rgb=mix(diffuseColor.rgb*.62,(fine*.76+mid*.24)*1.25,.86)*patches;`);
  };
  material.customProgramCacheKey = () => 'metric-turf';
}

function architecturalDetail(material, isPaver) {
  material.onBeforeCompile = shader => {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 archWorld;')
      .replace('#include <worldpos_vertex>', `#include <worldpos_vertex>
        vec4 archV = vec4(transformed, 1.0);
        #ifdef USE_INSTANCING
          archV = instanceMatrix * archV;
        #endif
        archWorld = (modelMatrix * archV).xyz;`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
        varying vec3 archWorld;
        float archHash(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
        float archNoise(vec2 p){
          vec2 i = floor(p), f = fract(p); f = f * f * (3. - 2. * f);
          return mix(mix(archHash(i), archHash(i + vec2(1., 0.)), f.x),
                     mix(archHash(i + vec2(0., 1.)), archHash(i + 1.), f.x), f.y);
        }`)
      .replace('#include <color_fragment>', `#include <color_fragment>
        vec2 archCoord = ${isPaver ? 'archWorld.xz' : 'vec2(archWorld.x + archWorld.z, archWorld.y)'};
        float micro = archNoise(archCoord * ${isPaver ? '5.4' : '4.2'}) * .62 + archNoise(archCoord * ${isPaver ? '16.0' : '13.5'}) * .38;
        float macro = archNoise(archCoord * .42) * 2. - 1.;
        float groundAO = ${isPaver ? '1.0' : 'mix(.86, 1.0, smoothstep(-.05, .85, archWorld.y))'};
        diffuseColor.rgb *= (.94 + (micro - .5) * .11 + macro * .035) * groundAO;`)
      .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
        vec2 rCoord = ${isPaver ? 'archWorld.xz' : 'vec2(archWorld.x + archWorld.z, archWorld.y)'};
        float rVar = archNoise(rCoord * 3.1) - .5;
        roughnessFactor = clamp(roughnessFactor + rVar * .10, .18, .96);`);
  };
  material.customProgramCacheKey = () => isPaver ? 'nrsc-arch-paver' : 'nrsc-arch-wall';
}

export class Campus {
  static load(gltf, renderer, nav, core) {
    const atlas=core['foliage-views'], spec=foliage, grass=core['grass-blades'], tuft=core['tuft-blades'];
    atlas.colorSpace = grass.colorSpace = tuft.colorSpace = SRGBColorSpace;
    tuft.flipY = true;
    grass.wrapS = grass.wrapT = RepeatWrapping;
    grass.anisotropy = atlas.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
    return new Campus(gltf, renderer, atlas, spec, grass, tuft,nav);
  }

  constructor(gltf, renderer, atlas, specs, grass, tuft, nav) {
    this.root = new Group();
    this.neon = { value:0 };
    this.dusk = { value:0 };
    this.edgeLights = [];
    this.root.add(gltf.scene);
    this.roads = new Set();
    this.reflectors = [new Set(), new Set()];
    this.rocketMaterials = new Set();
    this.emissiveMaterials = [];
    this.plants = [];
    this.stream = new DetailStream(this.root);
    this.detailed = new Set();
    this.lastUpdateX = Infinity;
    this.lastUpdateZ = Infinity;
    this.lastQuality = null;

    const nodes = [];
    const architecture = new Set();
    const maxAniso = Math.min(8, renderer.capabilities.getMaxAnisotropy());
    gltf.scene.updateMatrixWorld(true);
    gltf.scene.traverse(obj => {
      const assoc = gltf.parser.associations.get(obj);
      const id = obj.userData.plantId ?? gltf.parser.json.meshes[assoc?.meshes]?.extras?.sourceMesh;
      if (specs[id] && assoc.nodes !== undefined) {
        const stem = id === 40 || id === 42;
        const transform = obj.matrixWorld.clone();
        if (stem) transform.multiply(toYUp);
        nodes.push({ id, transform });
      }
      if (!obj.isMesh) return;
      const m = obj.material;
      const name = m.name || '';
      obj.receiveShadow = true;
      obj.castShadow = !m.transparent && !/asphalt|grass$|soil|pavers|roadline/i.test(name);
      if (architecture.has(m) && id !== 13) return;
      architecture.add(m);
      const region = id === 0 || id === 13 ? 0 : 1;
      m.envMapIntensity = .78;

      if (id === 48) {
        m.map = tuft;
        m.alphaTest = .28;
        m.roughness = .95;
        m.color.setRGB(.73, .78, .66);
      }

      if (/^(RoadLineWhite|Road_WhiteLine|road_line_white|BlueAccentTrim|yellow_canopy_steel|AlgaeGreenSteel|brise_soleil|Curb_Yellow|BlackYellowCurb)$/i.test(name)) {
        const line = /line/i.test(name);
        this.edgeLights.push({material:m, strength:line ? .39:.67,
          color:new Color(line ? 0x00cef0 : 0xff1162)});
      }

      const isRoad = /^asphalt(?:_?road)?$/i.test(name);
      if (isRoad) this.roads.add(m);
      if (/^(LawnGrass|Monument_Grass|grass)$/i.test(name)) grassMaterial(m, grass);

      if(isRoad) {
        m.roughness = .83;
        m.envMapIntensity = .49;
      }
      const isGlass = /glass|skylight/i.test(name) && !/solar/i.test(name);
      const isSolar = /solarpanel|solar_pv_top|solar glass|solar cells/i.test(name);
      const isRocket = /PSLV_White|Rocket_ISRO_Livery|Rocket_Nozzle|^rocket_white$|ISRO_Red|rocket_panel|rocket_relief_dark/i.test(name);
      const isBrightMetal = /stainless|brushed_stainless|aluminum_silver|aluminium|brise_soleil|corrugated_silver/i.test(name);
      const isMetal = /steel|metal|alumin|bronze|graphite|mullion|galvanized|pipe|corrugated|yellow_canopy/i.test(name);
      const isPolished = /granite|globe_glossy|plaque|signboard|nrsc_orange/i.test(name);

      if (isRocket) {
        const isNozzle = /nozzle/i.test(name);
        const isPanel = /panel|relief/i.test(name);
        const isRedLivery = /ISRO_Red|Rocket_ISRO_Livery/i.test(name);
        // Calibrate rocket materials so white aerospace paint stays luminous white & glossy at Dusk/Night,
        // while nozzles and metallic panels catch razor-sharp titanium specular highlights.
        if (isNozzle) {
          m.metalness = .92;
          m.roughness = .14;
          m.envMapIntensity = 2.55;
          m.userData.rocketRole = 'nozzle';
        } else if (isPanel) {
          m.metalness = .82;
          m.roughness = .16;
          m.envMapIntensity = 2.35;
          m.userData.rocketRole = 'panel';
        } else if (isRedLivery) {
          m.metalness = .24;
          m.roughness = .14;
          m.envMapIntensity = 1.95;
          m.userData.rocketRole = 'livery';
        } else {
          // Gloss aerospace white fuselage (moderate metalness preserves clean white albedo under uplights).
          m.metalness = .28;
          m.roughness = .13;
          m.envMapIntensity = 2.25;
          m.userData.rocketRole = 'fuselage';
        }
        m.userData.rocketBaseRoughness = m.roughness;
        this.rocketMaterials.add(m);
        this.reflectors[region].add(m);
      } else if (isGlass) {
        const isDots = /dots/i.test(name);
        m.metalness = isDots ? .46 : .64;
        m.roughness = isDots ? .11 : .07;
        m.envMapIntensity = isDots ? 1.75 : 2.15;
        if (m.transparent) {
          m.opacity = Math.max(.76, m.opacity);
          m.depthWrite = false;
        }
        if (!isDots) m.color.lerp(new Color(0x7fa2b5), .18);
        this.reflectors[region].add(m);
      } else if (isSolar) {
        m.metalness = .52;
        m.roughness = .12;
        m.envMapIntensity = 1.85;
        this.reflectors[region].add(m);
      } else if (isBrightMetal || (id === 13 && /steel/i.test(name))) {
        if (id === 13 && /steel/i.test(name)) obj.material = m.clone();
        const coating = obj.material;
        coating.metalness = Math.max(coating.metalness, .86);
        coating.roughness = Math.min(coating.roughness, .18);
        coating.envMapIntensity = 1.95;
        this.reflectors[region].add(coating);
      } else if (isMetal) {
        m.metalness = Math.max(m.metalness, .70);
        m.roughness = Math.min(m.roughness, .28);
        m.envMapIntensity = 1.50;
        this.reflectors[region].add(m);
      } else if (isPolished) {
        m.metalness = Math.max(m.metalness, .26);
        m.roughness = Math.min(m.roughness, .15);
        m.envMapIntensity = 1.60;
        this.reflectors[region].add(m);
      } else if (!isRoad && !m.transparent) {
        const isPaver = /paver|tile|curb|courtyard|brick|gravel|concrete_pad|stilt_floor/i.test(name);
        const isWall = /plaster|wall|concrete|render|precast|terracotta|limestone|stone|limewash|band/i.test(name);
        if (isPaver || isWall) {
          if (isPaver) {
            m.roughness = Math.min(m.roughness, .74);
            m.envMapIntensity = .88;
          }
          architecturalDetail(m, isPaver);
        }
      }

      // Dynamic night-glowing architectural LEDs, aviation beacons, and exhibit screens.
      if (/LEDLight|Aviation_Beacon_Red|space_screen/i.test(name)) {
        const isBeacon = /beacon/i.test(name);
        const isScreen = /screen/i.test(name);
        this.emissiveMaterials.push({
          mat: m,
          color: isBeacon ? new Color(0xff2a2a) : isScreen ? new Color(0x7cc8ff) : new Color(0xfff1d0),
          isBeacon,
          isScreen
        });
      }

      if (m.transparent) m.depthWrite = false;
      for (const tex of [m.map, m.normalMap, m.roughnessMap]) {
        if (tex) tex.anisotropy = maxAniso;
      }
    });

    const species = new Map();
    for (const { id, transform } of nodes) {
      if (!species.has(id)) species.set(id, []);
      species.get(id).push(transform);
    }
    // Match the existing coconut palms in the exhibition garden.
    const accents = [[107.42,-17.9,1.02],[96.6,-19.45,1.14],[90.7,-19.98,.89],
      [107.35,-2.45,1.02],[107.25,9.8,.94],[107.7,20.64,1.05],
      [-26.4,10.1,1.15],[-14.1,12.8,1.04],[-28.2,17.4,.96]];
    if (nav) for (const [x,z] of accents) {
      for(let u=-2;u<=2;u++) for(let v=-2;v<=2;v++) {
        if(u*u+v*v>3) continue;
        const i=nav.index(x+u*nav.cell,z+v*nav.cell);
        nav.obstacles[i]=Math.max(4,nav.obstacles[i]);
        if(nav.roofs) nav.roofs[i]=Math.max(28,nav.roofs[i]);
      }
    }
    const palms = accents.map(([x,z,s],i) =>
      new Matrix4().makeRotationY(i*2.4).scale(new Vector3(s,s,s)).setPosition(x,0,z));
    species.get(34)?.push(...palms);
    for (const [id, items] of species) {
      const spec = specs[id];
      const cards = foliageCard(id, spec, atlas, items.length);
      this.addBatch(cards, items, id, true);
      if (id === 30) this.root.add(perimeterTrees(cards));
    }
    for (const card of this.plants) {
      const {id,points,transforms} = card;
      const short = id<30 || id>=36 && id<=38 || id===47;
      this.stream.register('plant-'+id,points,short ? 13 : 24, model=>{
        const items = id===40 || id===42 ?
          transforms.map(m=>m.clone().multiply(new Matrix4().makeRotationX(-Math.PI/2))) : transforms;
        model.scene.traverse(obj=>{
          if(!obj.isMesh) return;
          const m=obj.material;
          if(m.color && m.color.g>m.color.r) m.envMapIntensity=.68;
          const batch=new InstancedMesh(obj.geometry,m,items.length);
          batch.name=obj.name;
          batch.castShadow=!m.transparent;
          batch.receiveShadow=true;
          batch.visible=false;
          this.addBatch(batch,items,id,false);
          this.plants.at(-1).near=card.near;
        });
        this.detailed.add(id);
        this.lastQuality=null;
      });
    }
    this.farGround = new Mesh(new PlaneGeometry(1300, 1300), new MeshStandardMaterial({ color: 0x515744, roughness: 0.96, metalness: 0 }));
    this.farGround.rotation.x = -Math.PI / 2;
    this.farGround.position.set(93, -2.3, 1);
    this.farGround.receiveShadow = true;
    this.root.add(this.farGround);
    buildDistrict(this);
    // Once batched, the source map's remaining transforms are stationary.
    gltf.scene.updateMatrixWorld(true);
    gltf.scene.traverse(o => {o.matrixAutoUpdate=false;});
  }

  addBatch(batch, transforms, id, far) {
    this.root.add(batch);
    this.plants.push({
      batch, far, id, transforms, points: transforms.map(m => new Vector3().setFromMatrixPosition(m)),
      near: [], lastIndices: [], spare: []
    });
  }

  update(camera, player, quality) {
    if (this.neon.value !== this.lastNeon) {
      for (const edge of this.edgeLights) {
        edge.material.emissive.copy(edge.color);
        edge.material.emissiveIntensity=edge.strength*this.neon.value;
      }
      this.lastNeon = this.neon.value;
    }
    // Throttle foliage LOD scans to movement > 0.65m or quality changes to eliminate per-frame spikes.
    const movedSq = (player.x - this.lastUpdateX) ** 2 + (player.z - this.lastUpdateZ) ** 2 + (player.y-this.lastUpdateY)**2;
    if (quality === this.lastQuality && movedSq < 0.42) return;
    this.lastUpdateX = player.x;
    this.lastUpdateY = player.y;
    this.lastUpdateZ = player.z;
    this.lastQuality = quality;

    for (const group of this.plants) {
      const { batch, far, id, transforms, points, near } = group;
      const short = id < 30 || id >= 36 && id <= 38 || id === 47;
      const limit = (short ? 4.55 : 12.3) * (quality === 'high' ? 1.50 : quality === 'performance' ? .61 : 1.02);
      const ready = this.detailed.has(id);
      const indices = group.spare; indices.length = 0;
      for (let i = 0; i < points.length; i++) {
        const p = points[i];
        const d = (player.x - p.x) ** 2 + (player.z - p.z) ** 2 +
          Math.max(0,player.y-p.y-(short ? 1 : 6))**2;
        const threshold = limit * (near[i] ? 1.11 : 1);
        near[i] = ready && d < threshold * threshold;
        if (far === near[i]) continue;
        if (far && (id === 47 && d > 68 ** 2 || short && d > 165 ** 2)) continue;
        indices.push(i);
      }
      if (indices.length !== group.lastIndices.length || indices.some((v, i) => v !== group.lastIndices[i])) {
        indices.forEach((v, i) => batch.setMatrixAt(i, transforms[v]));
        batch.instanceMatrix.needsUpdate = true;
        if(!far && indices.length) {
          batch.count = indices.length;
          batch.computeBoundingSphere();
        }
        group.spare = group.lastIndices;
        group.lastIndices = indices;
      }
      batch.visible = !!indices.length;
      batch.count = indices.length;
    }
  }
}
