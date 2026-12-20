import { lamps } from './packs.js';
import { texture as fetchTexture } from './stream.js';
import {
  AdditiveBlending, BackSide, BoxGeometry, BufferAttribute, BufferGeometry,
  CanvasTexture, Color, DataTexture, DirectionalLight,
  RepeatWrapping, SRGBColorSpace, EquirectangularReflectionMapping,
  Fog, HemisphereLight, Mesh, MeshStandardMaterial, PMREMGenerator, PointLight,
  Points, PointsMaterial, RGBAFormat, ShaderMaterial, SphereGeometry,
  SpotLight, Sprite, SpriteMaterial, Vector3
} from 'three';

import { Streetlights } from './streetlights.js';

/**
 * Physically calibrated time-of-day sky & atmosphere presets inspired by
 * the sample NRSC Outreach Campus lighting palette (rich deep skies, clean
 * Rayleigh/Mie horizon glow, cool sky-bounce shadows, and crisp Dusk/Night contrast).
 */
export const HOURS = {
  dawn: {
    name: 'Dawn', clock: '06:15',
    sky: 0x2d69ad, horizon: 0xf0c294, skyGround: 0x5c6352,
    sun: 0xffe2b4, direction: [.78, .34, -.44], direct: 2.55,
    fill: 1.38, bounce: 0x9ec8f0, bouncePower: .50,
    ground: 0x6b6052, fog: 0xd8cdb8, near: 46, far: 210,
    glows: .22, night: 0, stars: 0, exposure: 1.05
  },
  afternoon: {
    name: 'Afternoon', clock: '14:20',
    sky: 0x13529c, horizon: 0xa6d0f1, skyGround: 0x58614e,
    sun: 0xfffaf0, direction: [-.46, .84, .46], direct: 3.10,
    fill: 1.48, bounce: 0xbfdcf7, bouncePower: .58,
    ground: 0x736c5e, fog: 0xc8dceb, near: 68, far: 285,
    glows: 0, night: 0, stars: 0, exposure: 1.06
  },
  dusk: {
    name: 'Dusk', clock: '18:34',
    sky: 0x101c38, horizon: 0xc66d5c, skyGround: 0x202229,
    sun: 0xff8b5e, direction: [-.90, .10, .42], direct: 1.55,
    fill: 1.05, bounce: 0x627ba8, bouncePower: .34,
    ground: 0x2b2934, fog: 0x3f4058, near: 38, far: 205,
    glows: .78, night: .38, stars: .40, exposure: 1.12
  },
  night: {
    name: 'Night', clock: '22:40',
    sky: 0x050b18, horizon: 0x132440, skyGround: 0x090f18,
    sun: 0x8bb4e8, direction: [.55, .66, -.62], direct: .66,
    fill: .68, bounce: 0x38547d, bouncePower: .24,
    ground: 0x18202e, fog: 0x0e182b, near: 30, far: 185,
    glows: 1, night: 1, stars: .94, exposure: 1.18
  },
  gta: {
    name: 'Neon Mode', clock: '19:08',
    sky: 0x291368, horizon: 0xff643f, skyGround: 0x261e46,
    sun: 0xff916c, direction: [-.678, .269, .705], direct: 2.14,
    fill: 1.32, bounce: 0x45d9ff, bouncePower: 1.48,
    ground: 0x6f386e, fog: 0x985e9d, near: 24, far: 198,
    glows: 1, night: .65, stars: .32, exposure: 1.12
  },
  cosmic: {
    name: 'Cosmic', clock: '00:40',
    sky: 0x0b0722, horizon: 0x2b204d, skyGround: 0x0c0b18,
    sun: 0xb6baff, direction: [.36, .52, -.72], direct: .68,
    fill: .76, bounce: 0x4b4280, bouncePower: .26,
    ground: 0x251e38, fog: 0x1e1936, near: 42, far: 225,
    glows: 1, night: 1, stars: 1, exposure: 1.16
  }
};

const vertex = /* glsl */`
varying vec3 vDirection;
void main(){
  vDirection = normalize(position);
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

const fragment = /* glsl */`
uniform vec3 skyColor, horizonColor, groundColor, lightColor, lightDirection;
uniform float neon, night, cloudiness, elapsed, cosmic, twilight, fogAmount;
uniform sampler2D galaxy;
varying vec3 vDirection;

float hash(vec2 x){ return fract(sin(dot(x, vec2(127.1, 311.7))) * 43758.5453123); }
float noise(vec2 x){
  vec2 a = floor(x), f = fract(x);
  f = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(hash(a), hash(a + vec2(1.0, 0.0)), f.x),
    mix(hash(a + vec2(0.0, 1.0)), hash(a + vec2(1.0, 1.0)), f.x),
    f.y
  );
}
float fbm(vec2 p){
  float v = 0.0, a = 0.52;
  for(int i = 0; i < 4; i++){
    v += a * noise(p);
    p *= 2.03;
    a *= 0.48;
  }
  return v;
}

void main(){
  vec3 d = normalize(vDirection);
  float h = d.y;
  float visible = smoothstep(-0.02, 0.14, h);
  float toward = max(dot(d, normalize(lightDirection)), 0.0001);

  // Smooth atmospheric zenith-to-horizon-to-ground gradient (inspired by sample SkyEnvironment).
  vec3 sky = h >= 0.0
    ? mix(horizonColor, skyColor, pow(max(h, 0.0001), 0.54))
    : mix(horizonColor, groundColor, clamp(-h * 4.5, 0.0, 1.0));

  // Twilight horizon glow band during Dawn and Dusk.
  float towardsHorizon = dot(normalize(d.xz + vec2(0.0001)), normalize(lightDirection.xz + vec2(0.0001))) * 0.5 + 0.5;
  float sunset = exp(-11.0 * abs(max(h, 0.0) - 0.085)) * (0.24 + 0.76 * pow(towardsHorizon, 2.0));
  sky = mix(sky, vec3(0.09, 0.08, 0.22), twilight * smoothstep(0.12, 0.65, max(h, 0.0)) * 0.45);
  sky += vec3(0.56, 0.14, 0.045) * twilight * sunset * (1.0 - fogAmount * 0.65);

  // Subtle galaxy / Milky Way texture at Night & Cosmic.
  vec2 uv = vec2(0.355 + atan(d.x, d.z) / 6.2831853, 0.5 + asin(clamp(d.y, -1.0, 1.0)) / 3.14159265);
  vec3 stars = texture2D(galaxy, uv).rgb;
  float starLight = max(stars.r, max(stars.g, stars.b));
  float skyClear = (1.0 - cloudiness * 0.90) * (1.0 - fogAmount * 0.85);
  sky += night * visible * skyClear * (
    vec3(0.68, 0.80, 1.15) * smoothstep(0.14, 0.58, starLight) * 0.55 +
    cosmic * (stars * 2.15 + vec3(0.016, 0.003, 0.042) * exp(-5.0 * max(h, 0.0)))
  );

  // Mie forward scattering halo + crisp sun disc / detailed moon.
  float mieHalo = pow(toward, 10.0) * 0.22 + pow(toward, 92.0) * 0.42;
  float sunDisc = smoothstep(0.9989, 0.9997, toward);
  float moonDetail = 0.84 + 0.16 * noise(d.xz * 690.0);
  float orb = mix(sunDisc * 2.6, sunDisc * 2.2 * moonDetail, night);
  float sunVis = (1.0 - cloudiness * 0.84) * (1.0 - fogAmount * 0.78);
  sky += lightColor * (mieHalo * mix(1.0, 0.35, night) + orb) * sunVis;

  // High-altitude drifting cirrus wisps + deeper overcast/rain cloud cover.
  if(h > 0.02 && (neon < .995 || cloudiness>.27)){
    vec2 p = d.xz / (h + 0.18) * 2.18 + vec2(elapsed * 0.0032, elapsed * 0.0014);
    float base = fbm(p * vec2(0.82, 1.25));
    float edge = fbm(p * vec2(0.82, 1.25) + lightDirection.xz * 0.09);
    float mask = smoothstep(0.44 - cloudiness * 0.19, 0.75 - cloudiness * 0.19, base)
      * smoothstep(0.02, 0.20, h) * (1.0 - smoothstep(0.70, 0.99, h) * (1.0 - cloudiness * 0.85));
    vec3 rim = mix(mix(horizonColor * 1.08, lightColor * 1.15, pow(toward, 4.0) * 0.60), vec3(1.0, 0.42, 0.24), twilight * towardsHorizon * 0.7);
    vec3 shade = mix(horizonColor * 0.62, vec3(0.14, 0.13, 0.24), twilight);
    vec3 cloudCol = mix(shade, rim, smoothstep(-0.06, 0.09, edge - base + 0.02)) * (1.0 - night * 0.88);
    sky = mix(sky, cloudCol, mask * (0.49 + cloudiness * 0.44) * (1.0 - cosmic * 0.65));
  }

  // The sunset is defined in angular coordinates so the bands are fixed
  // to the disc, including when the camera tilts or a reflection is drawn.
  if (neon > .002) {
    vec3 sunDir=normalize(lightDirection);
    float r=length(d-sunDir);
    float y=h-sunDir.y;
    float halo=exp(-5.1*r);
    vec3 retro=mix(vec3(1.,.18,.051),vec3(.72,.018,.24), smoothstep(.0,.24,h));
    retro=mix(retro,vec3(.128,.013,.37),smoothstep(.13,.51,h));
    retro=mix(retro,vec3(.014,.009,.116),smoothstep(.38,.88,h));
    float streak=fbm(d.xz / (max(.0,h)+.3)*vec2(1.4,3.1)+elapsed*.005);
    retro+=vec3(.28,.04,.09)*smoothstep(.44,.7,streak)*(1.-smoothstep(.26,.8,abs(h-.23)));
    retro+=vec3(.97,.29,.036)*halo*sunVis;
    float disc=1.-smoothstep(.103,.105,r);
    float band=fract((y+.102)*51.);
    float slits=smoothstep(.09,.16,band)*(1.-smoothstep(.82,.88,band));
    disc*=mix(slits,1.,smoothstep(-.058,.013,y));
    vec3 sorbet=mix(vec3(2.,.14,.05),vec3(3.,2.,.38),smoothstep(-.09,.064,y));
    retro=mix(retro,sorbet,disc*sunVis);
    retro+=stars*.5*smoothstep(.4,.7,h);
    retro=mix(groundColor,retro,smoothstep(-.16,.014,h));
    sky=mix(sky,retro,neon*(1.-.60*cloudiness-.24*fogAmount));
  }

  // Enveloping low-altitude horizon haze during Foggy weather.
  if(fogAmount > 0.01){
    float haze = exp(-max(h, 0.0) * 4.2) * fogAmount * 0.88;
    sky = mix(sky, horizonColor, haze);
  }

  gl_FragColor = vec4(max(vec3(0.0), sky), 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

const vector = xyz => new Vector3().fromArray(xyz).normalize();
const ROCKET_FUSELAGE_EMISSIVE = new Color(0x284366);
const ROCKET_NOZZLE_EMISSIVE = new Color(0x1b2b42);
const ROCKET_LIVERY_EMISSIVE = new Color(0x4d1712);

function makeGlowTexture(innerRgba, midRgba) {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const ctx = c.getContext('2d');
  const g = ctx.createRadialGradient(64, 64, 0, 64, 64, 64);
  g.addColorStop(0.0, innerRgba);
  g.addColorStop(0.28, midRgba);
  g.addColorStop(0.65, 'rgba(147, 197, 253, 0.06)');
  g.addColorStop(1.0, 'rgba(147, 197, 253, 0.0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 128, 128);
  return new CanvasTexture(c);
}

export class Lighting {
  static load(scene, renderer, campus, nav, core) {
    const panoramas = [0,1].map(i=>{
        const texture = core['environment-'+i];
        const c = document.createElement('canvas');
        c.width = 384; c.height = 192;
        const ctx = c.getContext('2d', { willReadFrequently: true });
        ctx.drawImage(texture.image, 0, 0, c.width, c.height);
        texture.dispose();
        return ctx.getImageData(0, 0, c.width, c.height).data;
    });
    const galaxy = new DataTexture(new Uint8Array([0,0,0,255]),1,1);
    galaxy.needsUpdate=true;
    return new Lighting(scene, renderer, campus, nav, galaxy, lamps, panoramas);
  }

  loadSky() {
    if(this.skyLoading) return;
    this.skyLoading=true;
    fetchTexture('cosmic-sky').then(map=>{
      map.colorSpace=SRGBColorSpace;
      map.wrapS=RepeatWrapping;
      const u=this.skyMaterial.uniforms.galaxy;
      u.value.dispose();
      u.value=map;
    }).catch(e=>{this.skyLoading=false; console.warn('Sky texture unavailable',e);});
  }

  constructor(scene, renderer, campus, nav, galaxy, heads, panoramas) {
    this.panoramas = panoramas;
    this.reflectors = campus.reflectors;
    this.rocketMaterials = campus.rocketMaterials || new Set();
    this.emissiveMaterials = campus.emissiveMaterials || [];
    this.farGround = campus.farGround || null;
    this.streetlights = new Streetlights(scene, heads, nav);
    this.localEnvironments = [];
    this.maps = new Map();
    this.glow = this.neon = 0;
    this.campus = campus;
    this.scene = scene;
    this.renderer = renderer;
    this.pmrem = new PMREMGenerator(renderer);

    // Primary Sun / Moon directional light with player-following texel-snapped shadows.
    this.sun = new DirectionalLight(0xfffaf0, 3.1);
    this.sun.castShadow = true;
    this.sun.shadow.bias = -.00022;
    this.sun.shadow.normalBias = .042;
    this.sun.shadow.camera.near = 2;
    this.sun.shadow.camera.far = 165;
    this.sun.shadow.radius = 2.25;
    scene.add(this.sun, this.sun.target);

    // Opposite atmospheric sky-bounce fill light (inspired by sample CampusLighting).
    this.bounce = new DirectionalLight(0xbfdcf7, 0.58);
    this.bounce.position.set(80, 42, -70);
    scene.add(this.bounce);

    this.ambient = new HemisphereLight(0xd6ecff, 0x736c5e, 1.48);
    scene.add(this.ambient);
    this.scene.fog = new Fog(0xc8dceb, 68, 285);

    this.direction = vector(HOURS.afternoon.direction);
    this.lightColor = new Color(HOURS.afternoon.sun);
    this.skyColor = new Color(HOURS.afternoon.sky);
    this.horizonColor = new Color(HOURS.afternoon.horizon);
    this.groundColor = new Color(HOURS.afternoon.skyGround);
    this.bounceColor = new Color(HOURS.afternoon.bounce);
    this.cloudiness = 0.14;
    this.fogAmount = 0;
    this.night = 0;
    this.wet = this.rain = 0;
    this.elapsed = 0;

    this.skyMaterial = new ShaderMaterial({
      vertexShader: vertex, fragmentShader: fragment, side: BackSide, depthWrite: false, fog: false,
      uniforms: {
        skyColor: { value: this.skyColor },
        horizonColor: { value: this.horizonColor },
        groundColor: { value: this.groundColor },
        lightColor: { value: this.lightColor },
        lightDirection: { value: this.direction },
        galaxy: { value: galaxy },
        neon: { value: 0 },
        cosmic: { value: 0 },
        twilight: { value: 0 },
        night: { value: 0 },
        cloudiness: { value: 0.14 },
        fogAmount: { value: 0 },
        elapsed: { value: 0 }
      }
    });
    this.sky = new Mesh(new SphereGeometry(410, 32, 20), this.skyMaterial);
    // Render the sky after opaque geometry for early depth rejection.
    this.sky.renderOrder = 100;
    this.sky.frustumCulled = false;
    this.sky.onBeforeRender = (_renderer, _scene, camera) => {
      this.sky.position.copy(camera.position);
      this.sky.updateMatrixWorld(true);
    };
    scene.add(this.sky);

    // Crisp 3D night starfield (inspired by sample SkyEnvironment).
    const starCount = 1150;
    const starPos = new Float32Array(starCount * 3);
    for (let i = 0; i < starCount; i++) {
      const theta = Math.random() * Math.PI * 2;
      const phi = Math.acos(0.08 + Math.random() * 0.92);
      const r = 385;
      starPos[i * 3] = r * Math.sin(phi) * Math.cos(theta);
      starPos[i * 3 + 1] = r * Math.cos(phi);
      starPos[i * 3 + 2] = r * Math.sin(phi) * Math.sin(theta);
    }
    const starGeo = new BufferGeometry();
    starGeo.setAttribute('position', new BufferAttribute(starPos, 3));
    this.starMat = new PointsMaterial({
      color: 0xe4f0ff,
      size: 1.7,
      sizeAttenuation: false,
      transparent: true,
      opacity: 0,
      depthWrite: false,
      fog: false
    });
    this.stars = new Points(starGeo, this.starMat);
    this.stars.frustumCulled = false;
    this.stars.renderOrder = -19;
    scene.add(this.stars);

    this.rocketGlowTex = makeGlowTexture('rgba(215, 236, 255, 0.85)', 'rgba(147, 197, 253, 0.36)');
    this.warmGlowTex = makeGlowTexture('rgba(255, 236, 196, 0.80)', 'rgba(255, 209, 140, 0.30)');
    this.floods = [];
    this.rocketAuras = [];
    this.glowMaterials = [];
    this.addRocket(-19.70, 6.30, .08, 12.88);
    this.addRocket(102.50, -16.45, 0, 10.65);
    // Reuse the nearest pair of spotlights and one accent light across pads.
    this.activeFloods = [this.floods[0].lamp,this.floods[1].lamp];
    this.wrap = this.floods[4].lamp;
    for(const entry of this.floods) {
      entry.original = entry.lamp.color.clone();
      entry.origin = entry.lamp.position.clone();
      entry.aim = entry.lamp.target?.position.clone();
      entry.neon = new Color(entry.warm || entry.origin.x < (entry.origin.x < 0 ? -19.7 : 102.5) ? 0xff188c : 0x1fddff);
      if (!this.activeFloods.includes(entry.lamp) && entry.lamp !== this.wrap) {
        entry.lamp.removeFromParent();
        entry.lamp.target?.removeFromParent();
      }
    }
    this.quality('balanced');
    this.conditions('afternoon', 'clear');
  }

  addRocket(x, z, y, height) {
    const housing = new MeshStandardMaterial({ color: 0x222b32, roughness: .38, metalness: .68 });
    // Sleek aerospace showcase lighting inspired by sample CampusLighting (ice-blue 0x93c5fd + crisp silver-white + warm gold base accent).
    const specs = [
      { color: 0x93c5fd, dx: -2.85, dz: -2.20, intensity: 560, targetY: .55, dist: 34, angle: .60, fixture: true, warm: false },
      { color: 0xeaf4ff, dx: 2.90, dz: -1.55, intensity: 620, targetY: .68, dist: 36, angle: .62, fixture: true, warm: false },
      { color: 0x93c5fd, dx: 0.45, dz: 3.30, intensity: 540, targetY: .58, dist: 34, angle: .60, fixture: true, warm: false },
      { color: 0xffd18c, dx: -2.10, dz: 2.45, intensity: 340, targetY: .28, dist: 24, angle: .66, fixture: true, warm: true }
    ];
    for (const { color, dx, dz, intensity, targetY, dist, angle, fixture, warm } of specs) {
      const lamp = new SpotLight(color, 0, dist, angle, .74, 1.65);
      lamp.position.set(x + dx, y + .28, z + dz);
      lamp.target.position.set(x, y + height * targetY, z);
      let glass = null;
      let halo = null;
      if (fixture) {
        const base = new Mesh(new BoxGeometry(.40, .24, .34), housing);
        base.position.copy(lamp.position).y -= .15;
        base.rotation.y = Math.atan2(-dx, -dz);
        base.castShadow = true;
        glass = new MeshStandardMaterial({ color: 0x627482, emissive: color, emissiveIntensity: 0 });
        const face = new Mesh(new BoxGeometry(.33, .055, .26), glass);
        face.position.copy(lamp.position);
        face.rotation.y = base.rotation.y;
        this.scene.add(base, face);

        const haloMat = new SpriteMaterial({
          map: warm ? this.warmGlowTex : this.rocketGlowTex,
          color,
          blending: AdditiveBlending,
          depthWrite: false,
          transparent: true,
          opacity: 0
        });
        halo = new Sprite(haloMat);
        halo.position.set(x + dx, y + .42, z + dz);
        halo.scale.setScalar(2.4);
        halo.renderOrder = 5;
        this.scene.add(halo);
      }
      this.scene.add(lamp, lamp.target);
      this.floods.push({ lamp, glass, halo, intensity, warm, isPoint: false });
    }

    // Mid-fuselage cool ice-blue wrap light (direct counterpart to sample's GSLV PointLight)
    // so the curved white fuselage gleams smoothly from all viewing angles at Dusk & Night.
    const wrapLight = new PointLight(0x93c5fd, 0, 32, 1.45);
    wrapLight.position.set(x + 1.2, y + height * 0.48, z + 2.2);
    this.scene.add(wrapLight);
    this.floods.push({ lamp: wrapLight, glass: null, halo: null, intensity: 46, isPoint: true });

    // Subtle soft atmospheric shine aura along the rocket silhouette (simulates UnrealBloom glow at zero FPS cost).
    const auraMat = new SpriteMaterial({
      map: this.rocketGlowTex,
      color: 0xbfe0ff,
      blending: AdditiveBlending,
      depthWrite: false,
      transparent: true,
      opacity: 0
    });
    const aura = new Sprite(auraMat);
    aura.position.set(x, y + height * 0.52, z);
    aura.scale.set(height * 0.56, height * 1.08, 1);
    aura.renderOrder = 4;
    this.scene.add(aura);
    this.rocketAuras.push(aura);
  }

  addBollard(x, z) {
    const metal = new MeshStandardMaterial({ color: 0x27312b, roughness: .62, metalness: .24 });
    const glow = new MeshStandardMaterial({ color: 0xbab191, emissive: 0xffcb83, emissiveIntensity: 0 });
    const post = new Mesh(new BoxGeometry(.115, .7, .115), metal);
    const cap = new Mesh(new BoxGeometry(.10, .14, .10), glow);
    post.position.set(x, .35, z);
    cap.position.set(x, .63, z);
    post.castShadow = true;
    this.scene.add(post, cap);
    this.glowMaterials.push(glow);
  }

  quality(level) {
    const mapSize = level === 'high' ? 1536 : level === 'performance' ? 768 : 1024;
    this.shadowSpan = level === 'high' ? 30 : 25;
    this.sun.shadow.mapSize.set(mapSize, mapSize);
    if (this.sun.shadow.map) this.sun.shadow.map.dispose();
    this.sun.shadow.map = null;
    const s = this.shadowSpan;
    Object.assign(this.sun.shadow.camera, { left: -s, right: s, top: s, bottom: -s });
    this.sun.shadow.camera.updateProjectionMatrix();
  }

  conditions(time, weather) {
    const previousTime = this.time;
    const previousWeather = this.weather;
    this.time = time;
    this.weather = weather;
    const hour = HOURS[time];
    if (hour.night > 0) this.loadSky();
    const isRain = weather === 'rain';
    const isFog = weather === 'fog';
    const isOvercast = weather === 'overcast';
    const mix = (base, mixColor, ratio) => new Color(base).lerp(new Color(mixColor), ratio);

    const nightSky = hour.night > .85;
    const skyTint = isFog
      ? (nightSky ? 0x1c283d : time === 'dusk' ? 0x625a6c : time === 'dawn' ? 0xc4b8a8 : 0xaebcc6)
      : isOvercast
        ? (nightSky ? 0x1b2436 : 0x768594)
        : (nightSky ? 0x1d283b : 0x6b7f90);
    const horizonTint = isFog
      ? (nightSky ? 0x24344d : time === 'dusk' ? 0x7e6d78 : time === 'dawn' ? 0xd8c6b2 : 0xc6d3db)
      : isOvercast
        ? (nightSky ? 0x263144 : 0x9aa8b4)
        : (nightSky ? 0x253245 : 0x8d9ea8);
    const fogTint = isFog
      ? (nightSky ? 0x1c2940 : time === 'dusk' ? 0x5c5568 : time === 'dawn' ? 0xd4c2ae : 0xc2d0d8)
      : isOvercast
        ? (nightSky ? 0x1b2538 : 0x9aa9b4)
        : (nightSky ? 0x1e2c40 : 0x8699a8);

    const skyMix = isFog ? .72 : isOvercast ? .58 : isRain ? .62 : 0;
    const horizonMix = isFog ? .78 : isOvercast ? .55 : isRain ? .64 : 0;
    const fogMix = isFog ? .84 : isOvercast ? .48 : isRain ? .56 : 0;

    this.target = {
      direction: vector(hour.direction),
      light: mix(hour.sun, 0xc8dae8, isRain ? .54 : isFog ? .50 : isOvercast ? .46 : 0),
      sky: mix(hour.sky, skyTint, skyMix),
      horizon: mix(hour.horizon, horizonTint, horizonMix),
      skyGround: new Color(hour.skyGround),
      ground: new Color(hour.ground),
      bounce: mix(hour.bounce, 0xb8c8d4, isFog || isOvercast || isRain ? .45 : 0),
      bouncePower: hour.bouncePower * (isFog ? 1.15 : isOvercast ? 1.08 : isRain ? .85 : 1),
      fog: mix(hour.fog, fogTint, fogMix),
      power: hour.direct * (isRain ? .28 : isFog ? .36 : isOvercast ? .44 : 1),
      fill: hour.fill * (isFog ? 1.12 : isOvercast ? 1.05 : isRain ? .92 : 1),
      near: isFog ? 4 : isRain ? 14 : isOvercast ? 30 : hour.near,
      far: isFog ? 58 : isRain ? 122 : isOvercast ? 162 : hour.far,
      exposure: hour.exposure * (isRain ? .97 : isFog ? 1.02 : isOvercast ? .99 : 1),
      glows: Math.min(1, hour.glows + (isFog && hour.night > .2 ? .15 : 0)),
      night: hour.night,
      stars: hour.stars * (isFog ? .12 : isOvercast ? .15 : isRain ? .08 : 1),
      wet: Number(isRain),
      fogAmount: isFog ? 1 : isRain ? .22 : isOvercast ? .14 : 0,
      cloudiness: isRain ? .94 : isOvercast ? .86 : isFog ? .74 : .16
    };
    this.scheduleEnvironment(previousTime, previousWeather);
  }

  scheduleEnvironment(previousTime, previousWeather) {
    const key = this.time + '/' + this.weather;
    const cached = this.maps.get(key);
    if (cached) {
      if (this.job) this.discardJob(this.job);
      this.maps.delete(key);
      this.maps.set(key, cached);
      this.applyEnvironment(cached);
      this.job = null;
      return;
    }
    const weatherOnly = previousTime === this.time && previousWeather && previousWeather !== this.weather &&
      this.localEnvironments.length;
    if (weatherOnly) {
      // Rain, fog and overcast retint the sky and wet roads directly. Rebuilding
      // the PMREM on that click is what froze the frame.
      if (this.job) this.discardJob(this.job);
      this.job = null;
      return;
    }
    if (!this.localEnvironments.length) {
      this.bakeEnvironment();
      return;
    }
    if (this.job) this.discardJob(this.job);
    this.job = {
      key, time: this.time, weather: this.weather, target: this.target,
      region: 0, row: 0, width: 384, height: 192, texels: null, maps: [], pending: null
    };
  }

  discardJob(job) {
    for (const map of job.maps) map.dispose();
    job.maps.length = 0;
    job.pending = null;
  }

  applyEnvironment(next) {
    this.localEnvironments = next;
    for (let region = 0; region < next.length; region++) {
      for (const material of this.reflectors[region]) material.envMap = next[region].texture;
    }
    this.scene.environment = next[1].texture;
  }

  remember(key, maps) {
    if (this.maps.has(key)) {
      this.maps.get(key).forEach(map => map.dispose());
      this.maps.delete(key);
    }
    this.maps.set(key, maps);
    while (this.maps.size > 8) {
      const oldest = this.maps.keys().next().value;
      this.maps.get(oldest).forEach(map => map.dispose());
      this.maps.delete(oldest);
    }
  }

  bakeEnvironment() {
    const key = this.time + '/' + this.weather;
    let next = this.maps.get(key);
    if (!next) {
      next = this.buildMaps();
      this.remember(key, next);
    } else {
      this.maps.delete(key);
      this.maps.set(key, next);
    }
    this.applyEnvironment(next);
    this.job = null;
  }

  toEnv(texels, width, height) {
    const tex = new DataTexture(texels, width, height, RGBAFormat);
    tex.colorSpace = SRGBColorSpace;
    tex.mapping = EquirectangularReflectionMapping;
    tex.needsUpdate = true;
    const env = this.pmrem.fromEquirectangular(tex);
    tex.dispose();
    return env;
  }

  paintRow(texels, row, width, height, time, target, panorama) {
    const hour = HOURS[time];
    if (hour.night > 0) this.loadSky();
    const isDark = hour.night > .18;
    const darkFactor = Math.max(hour.night, hour.glows * .65);
    const gain = time === 'gta' ? .40 : hour.night > .9 ? .22 : time === 'dusk' ? .60 : time === 'dawn' ? .76 : 1.08;
    const rgb = this.rowColor || (this.rowColor = new Color());
    const pixel = this.rowPixel || (this.rowPixel = new Color());
    const sunVector = this.rowSun || (this.rowSun = new Vector3());
    const nightRimA = this.rimA || (this.rimA = new Vector3(-.52, .44, .73).normalize());
    const nightRimB = this.rimB || (this.rimB = new Vector3(.66, .32, .68).normalize());
    const nightWarm = this.rimWarm || (this.rimWarm = new Vector3(.18, -.08, -.98).normalize());
    const t = target;
    const lat = (row / height - .5) * Math.PI;
    const alt = Math.sin(lat);
    const azRadius = Math.cos(lat);
    for (let col = 0; col < width; col++) {
      const i = (row * width + col) * 4;
      const src = ((height - 1 - row) * width + col) * 4;
      const az = (col / width - .5) * 2 * Math.PI;
      sunVector.set(Math.cos(az) * azRadius, alt, Math.sin(az) * azRadius);
      rgb.copy(t.horizon).lerp(alt > 0 ? t.sky : t.ground, Math.abs(alt) ** .46);
      const direct = Math.max(0, sunVector.dot(t.direction));
      const specBoost = (direct ** 52) * 1.25 + (direct ** 10) * .22;
      rgb.r += t.light.r * specBoost;
      rgb.g += t.light.g * specBoost;
      rgb.b += t.light.b * specBoost;
      if (isDark) {
        const rimA = Math.max(0, sunVector.dot(nightRimA)) ** 22;
        const rimB = Math.max(0, sunVector.dot(nightRimB)) ** 18;
        const warm = Math.max(0, sunVector.dot(nightWarm)) ** 14;
        rgb.r += darkFactor * (.76 * rimA + .62 * rimB + .65 * warm);
        rgb.g += darkFactor * (.96 * rimA + .82 * rimB + .48 * warm);
        rgb.b += darkFactor * (1.35 * rimA + 1.20 * rimB + .26 * warm);
      }
      if (time === 'gta') {
        const pink = Math.max(0, sunVector.dot(nightRimA)) ** 8;
        const blue = Math.max(0, sunVector.dot(nightRimB)) ** 8;
        rgb.multiplyScalar(.40);
        rgb.r += 1.38 * pink;
        rgb.g += .77 * blue;
        rgb.b += .39 * pink + 1.2 * blue;
      }
      const alpha = panorama[src + 3] / 255;
      if (alpha > 0) {
        pixel.setRGB(panorama[src] / 255, panorama[src + 1] / 255, panorama[src + 2] / 255, SRGBColorSpace).multiplyScalar(gain);
        rgb.lerp(pixel, alpha * (isDark ? .72 : .90));
      }
      rgb.convertLinearToSRGB();
      texels[i] = Math.min(255, 255 * rgb.r);
      texels[i + 1] = Math.min(255, 255 * rgb.g);
      texels[i + 2] = Math.min(255, 255 * rgb.b);
      texels[i + 3] = 255;
    }
  }

  buildMaps() {
    const width = 384, height = 192;
    const next = [];
    for (let region = 0; region < this.panoramas.length; region++) {
      const texels = new Uint8Array(width * height * 4);
      for (let row = 0; row < height; row++) {
        this.paintRow(texels, row, width, height, this.time, this.target, this.panoramas[region]);
      }
      next.push(this.toEnv(texels, width, height));
    }
    return next;
  }

  stepBake() {
    const job = this.job;
    if (!job) return;
    if (job.pending) {
      job.maps.push(this.toEnv(job.pending, job.width, job.height));
      job.pending = null;
      job.region++;
      job.row = 0;
      job.texels = null;
      if (job.region >= this.panoramas.length) {
        const maps = job.maps;
        job.maps = [];
        this.remember(job.key, maps);
        if (this.job === job) this.job = null;
        if (job.key === this.time + '/' + this.weather) this.applyEnvironment(maps);
      }
      return;
    }
    const { width, height } = job;
    if (!job.texels) job.texels = new Uint8Array(width * height * 4);
    const start = performance.now();
    while (job.row < height && performance.now() - start < 5) {
      this.paintRow(job.texels, job.row, width, height, job.time, job.target, this.panoramas[job.region]);
      job.row++;
    }
    if (job.row >= height) job.pending = job.texels;
  }

  update(dt, player) {
    this.stepBake();
    const t = this.target;
    const k = 1 - Math.exp(-3.35 * dt);
    const blend = (value, goal) => value + (goal - value) * k;
    this.elapsed += dt;
    this.direction.lerp(t.direction, k).normalize();
    this.lightColor.lerp(t.light, k);
    this.skyColor.lerp(t.sky, k);
    this.horizonColor.lerp(t.horizon, k);
    this.groundColor.lerp(t.skyGround, k);
    this.bounceColor.lerp(t.bounce, k);

    this.ambient.color.copy(this.horizonColor).lerp(this.skyColor, .46);
    this.ambient.groundColor.lerp(t.ground, k);
    this.sun.color.copy(this.lightColor);
    this.sun.intensity = blend(this.sun.intensity, t.power);
    this.ambient.intensity = blend(this.ambient.intensity, t.fill);

    // Opposite atmospheric bounce directional light (eliminates muddy shadow sides).
    this.bounce.color.copy(this.bounceColor);
    this.bounce.intensity = blend(this.bounce.intensity, t.bouncePower);
    this.neon = blend(this.neon,Number(this.time === 'gta'));
    if(Math.abs(this.neon - Math.round(this.neon)) < .0001) this.neon=Math.round(this.neon);
    this.campus.neon.value = this.neon;
    this.campus.dusk.value = Math.max(this.night,this.neon*.94);
    this.bounce.position.set(
      -this.direction.x * 85,
      Math.max(32, -this.direction.y * 85),
      -this.direction.z * 85
    );

    if (this.farGround) this.farGround.material.color.lerp(t.skyGround, k);

    this.scene.fog.color.lerp(t.fog, k);
    this.scene.fog.near = blend(this.scene.fog.near, t.near);
    this.scene.fog.far = blend(this.scene.fog.far, t.far);
    this.renderer.toneMappingExposure = blend(this.renderer.toneMappingExposure, t.exposure);

    const texel = (this.shadowSpan * 2) / this.sun.shadow.mapSize.x;
    const x = Math.round(player.x / texel) * texel;
    const z = Math.round(player.z / texel) * texel;
    this.sun.target.position.set(x, player.y + .5, z);
    this.sun.position.copy(this.sun.target.position).addScaledVector(this.direction, 62);
    this.sun.target.updateMatrixWorld();

    this.night = blend(this.night, t.night);
    this.rain = blend(this.rain, t.wet);
    this.wet += (t.wet - this.wet) * (1 - Math.exp(-dt * (t.wet ? 1.10 : .24)));
    this.cloudiness = blend(this.cloudiness, t.cloudiness);
    this.fogAmount = blend(this.fogAmount, t.fogAmount);
    this.glow = blend(this.glow, t.glows);

    const u = this.skyMaterial.uniforms;
    u.elapsed.value = this.elapsed;
    u.neon.value = this.neon;
    u.night.value = this.night;
    u.cosmic.value = blend(u.cosmic.value, Number(this.time === 'cosmic'));
    u.twilight.value = blend(u.twilight.value, this.time === 'dusk' ? 1 : this.time === 'dawn' ? .52 : 0);
    u.cloudiness.value = this.cloudiness;
    u.fogAmount.value = this.fogAmount;

    this.starMat.opacity = blend(this.starMat.opacity, t.stars);
    this.stars.visible = this.starMat.opacity > 0.01;
    this.stars.position.set(player.x, 0, player.z);

    this.streetlights.update(this.glow, player, this.wet, this.fogAmount, this.neon);

    // Rocket Dusk & Night showcase shine: ice-blue + silver-white uplights, wrap light, soft bloom aura & glossy sheen.
    const darkStrength = Math.max(this.night, this.glow * .88);
    const site = this.launch?.i ?? (player.x < 41.4 ? 0 : 1);
    for (let i=0;i<this.floods.length;i++) {
      const {glass, halo, original, neon} = this.floods[i];
      if (!glass) continue;
      glass.emissive.copy(original).lerp(neon,this.neon);
      glass.emissiveIntensity = 2.8*darkStrength;
      halo.visible = darkStrength > .02;
      halo.material.color.copy(glass.emissive);
      halo.material.opacity = darkStrength*(.58+this.fogAmount*.22);
      halo.scale.setScalar(2.25+this.fogAmount*1.4+this.neon*.65);
    }
    for (let i=0;i<2;i++) {
      const light = this.activeFloods[i], entry = this.floods[site*5+i];
      light.position.copy(entry.origin);
      light.target.position.copy(entry.aim);
      light.color.copy(entry.original).lerp(entry.neon,this.neon);
      light.intensity = entry.intensity*darkStrength*(.52-.30*this.neon);
      const aura = this.rocketAuras[i];
      aura.visible = darkStrength>.03;
      aura.material.opacity = darkStrength*(.21+this.fogAmount*.16);
      aura.position.y = (i===0 ? 6.77 : 5.54)+(i === this.launch?.i ? this.launch.height : 0);
    }
    const wrapEntry = this.floods[site*5+4];
    this.wrap.position.copy(wrapEntry.origin);
    if (this.launch) {
      this.wrap.position.set(site ? 102.5 : -19.7, 1.1+this.launch.height, site ? -16.45 : 6.3);
      this.wrap.color.setHex(0xff8526);
      this.wrap.intensity = this.launch.strength*(155+15*Math.sin(this.elapsed*24));
    } else {
      this.wrap.color.copy(wrapEntry.original).lerp(wrapEntry.neon,this.neon);
      this.wrap.intensity = 19*darkStrength;
    }

    for (const m of this.rocketMaterials) {
      const baseRough = m.userData.rocketBaseRoughness ?? .13;
      const role = m.userData.rocketRole;
      if (role === 'nozzle' || role === 'panel') {
        m.envMapIntensity = 2.55 + darkStrength * 1.65;
        m.roughness = Math.max(.075, baseRough - darkStrength * .05);
        m.emissive.copy(ROCKET_NOZZLE_EMISSIVE);
        m.emissiveIntensity = darkStrength * .14;
      } else if (role === 'livery') {
        m.envMapIntensity = 1.08 + darkStrength * .65;
        m.roughness = Math.max(.085, baseRough - darkStrength * .04);
        m.emissive.copy(ROCKET_LIVERY_EMISSIVE);
        m.emissiveIntensity = darkStrength * .26;
      } else {
        m.envMapIntensity = 1.25 + darkStrength * .78;
        m.roughness = Math.max(.085, baseRough - darkStrength * .045);
        m.emissive.copy(ROCKET_FUSELAGE_EMISSIVE);
        m.emissiveIntensity = darkStrength * .24;
      }
    }

    // Dynamic architectural LEDs, aviation beacon pulse, and exhibit screens.
    const beaconPulse = 0.55 + 0.45 * Math.sin(this.elapsed * 3.6);
    for (const entry of this.emissiveMaterials) {
      entry.mat.emissive.copy(entry.color);
      if (!entry.isBeacon) entry.mat.emissive.lerp(this.streetlights.ice,this.neon);
      if (entry.isBeacon) {
        entry.mat.emissiveIntensity = (0.35 + darkStrength * 2.4) * beaconPulse;
      } else if (entry.isScreen) {
        entry.mat.emissiveIntensity = 0.25 + darkStrength * 1.1;
      } else {
        entry.mat.emissiveIntensity = 0.12 + darkStrength * 2.4;
      }
    }
    for (const m of this.glowMaterials) m.emissiveIntensity = this.glow * 1.75;
  }
}
