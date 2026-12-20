import {
  AdditiveBlending, BufferAttribute, BufferGeometry, CanvasTexture, Color, DoubleSide,
  Group, InstancedMesh, LineSegments, LinearFilter,
  Matrix4, MeshBasicMaterial, Object3D, PerspectiveCamera, Plane, RGBAFormat,
  ShaderMaterial, Sprite, SpriteMaterial, RingGeometry, Vector2, Vector3, WebGLRenderTarget
} from 'three';

const UP = new Vector3(0, 1, 0);
const BIAS = new Matrix4().set(.5, 0, 0, .5, 0, .5, 0, .5, 0, 0, .5, .5, 0, 0, 0, 1);

export class WetRoads {
  constructor(renderer, scene, roads, neon = {value:0}) {
    this.renderer = renderer;
    this.scene = scene;
    this.camera = new PerspectiveCamera();
    this.materials = Array.from(roads);
    this.target = new WebGLRenderTarget(2, 2, {
      format: RGBAFormat,
      minFilter: LinearFilter,
      magFilter: LinearFilter,
      depthBuffer: true
    });
    this.reflectionMatrix = new Matrix4();
    this.clipPlane = new Plane(UP, 0);
    this.planeHeight = .012;
    this.uniforms = {
      nrscNeon: neon,
      nrscWet: { value: 0 },
      nrscRain: { value: 0 },
      nrscTexel: { value: new Vector2() },
      nrscReflection: { value: this.target.texture },
      nrscReflectionMatrix: { value: this.reflectionMatrix },
      nrscPlane: { value: .012 },
      nrscReflect: { value: 0 },
      nrscSeconds: { value: 0 },
      nrscRainHue: { value: new Color(0x9aafb8) }
    };
    for (const material of this.materials) this.patch(material);
    this.tick = 0;
    this.ready = false;
    this.deferFrames = 0;
    this.mirrorDirection = new Vector3();
    this.mirrorPosition = new Vector3();
    this.mirrorTarget = new Vector3();
  }

  patch(material) {
    material.onBeforeCompile = shader => {
      Object.assign(shader.uniforms, this.uniforms);
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', '#include <common>\nvarying vec3 wetWorld;')
        .replace('#include <worldpos_vertex>', `#include <worldpos_vertex>
          vec4 nrscVertex = vec4(transformed,1.0);
          #ifdef USE_INSTANCING
            nrscVertex = instanceMatrix * nrscVertex;
          #endif
          wetWorld = (modelMatrix * nrscVertex).xyz;`);
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', `#include <common>
          varying vec3 wetWorld;
          uniform float nrscNeon, nrscWet, nrscRain, nrscPlane, nrscReflect, nrscSeconds;
          uniform vec2 nrscTexel;
          uniform sampler2D nrscReflection;
          uniform mat4 nrscReflectionMatrix;
          uniform vec3 nrscRainHue;
          float wetHash(vec2 p){ return fract(sin(dot(p, vec2(89.7,163.5)))*43758.545); }
          float wetNoise(vec2 p){
            vec2 i=floor(p), f=fract(p); f=f*f*(3.-2.*f);
            return mix(mix(wetHash(i),wetHash(i+vec2(1.,0.)),f.x),mix(wetHash(i+vec2(0.,1.)),wetHash(i+1.),f.x),f.y);
          }
          float patches(){
            vec2 p=wetWorld.xz;
            float basin=wetNoise(p*.38)*.54+wetNoise(p*1.04+14.)*.29+wetNoise(p*3.5)*.13+wetNoise(p*10.5)*.04;
            return smoothstep(.56-nrscWet*.18,.61-nrscWet*.18,basin);
          }
          vec2 rippleSlope(vec2 p){
            float t=nrscSeconds;
            float a=sin(p.x*3.1+t*6.2)+sin(p.y*2.6-t*5.1);
            float b=sin(p.x*1.6-p.y*2.15+t*4.4);
            return vec2(cos(p.x*3.1+t*6.2)*a, cos(p.y*2.6-t*5.1)*a)*.16
              + vec2(1.6,-2.15)*cos(p.x*1.6-p.y*2.15+t*4.4)*b*.07;
          }`)
        .replace('#include <color_fragment>', `#include <color_fragment>
          float basin = nrscWet > .001 ? patches() : 0.;
          diffuseColor.rgb *= mix(vec3(.90),vec3(.43,.39,.64),nrscNeon);
          diffuseColor.rgb *= 1.0 - nrscWet * (.34 + basin * .34);`)
        .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
          roughnessFactor = mix(roughnessFactor - .32*nrscNeon, .46 - basin * .41, nrscWet);`)
        .replace('#include <opaque_fragment>', `
          if(nrscWet > .001){
            float puddle = basin;
            vec3 sight = normalize(cameraPosition - wetWorld);
            float fresnel = pow(1. - clamp(sight.y, 0., 1.), 2.85);
            vec4 projected = nrscReflectionMatrix * vec4(wetWorld.x, nrscPlane, wetWorld.z, 1.);
            float validProj = step(.01, projected.w);
            vec2 rawSt = projected.xy / max(.0001, projected.w);
            vec2 slopes = vec2(0.);
            if(puddle > .04 && nrscRain > .02 && distance(cameraPosition, wetWorld) < 36.)
              slopes = rippleSlope(wetWorld.xz * 1.85) * nrscRain;
            vec2 distorted = rawSt + slopes * (.0014 + .0016 * fresnel) * puddle;
            float edge = smoothstep(.0, .08, min(min(rawSt.x, rawSt.y), min(1. - rawSt.x, 1. - rawSt.y)));
            float grade = 1. - smoothstep(.32, 1.35, abs(wetWorld.y - nrscPlane));
            float sampleWeight = nrscReflect * edge * grade * validProj;
            vec2 margin = nrscTexel * 2.0;
            vec2 maxUv = vec2(1.0) - margin;
            vec2 st = clamp(distorted, margin, maxUv);
            vec2 blur = nrscTexel * (.75 + (1. - puddle) * 3.8 + fresnel * .45);
            vec3 mirrored = texture2D(nrscReflection, st).rgb * .40;
            mirrored += (
              texture2D(nrscReflection, clamp(st + blur, margin, maxUv)).rgb +
              texture2D(nrscReflection, clamp(st - blur, margin, maxUv)).rgb +
              texture2D(nrscReflection, clamp(st + vec2(blur.x, -blur.y), margin, maxUv)).rgb +
              texture2D(nrscReflection, clamp(st + vec2(-blur.x, blur.y), margin, maxUv)).rgb
            ) * .15;
            vec3 reflected = mix(nrscRainHue * .52, mirrored, sampleWeight);
            outgoingLight = mix(outgoingLight, reflected, nrscWet * (.035 + .91 * fresnel) * (.18 + .81 * puddle));
          }
          #include <opaque_fragment>`);
    };
    material.customProgramCacheKey = () => 'nrsc-rippled-puddles-v4';
    material.needsUpdate = true;
  }

  resize(width, height, quality) {
    const ratio = quality === 'high' ? .75 : quality === 'balanced' ? .55 : .36;
    const max = quality === 'high' ? 1080 : quality === 'balanced' ? 768 : 480;
    const w = Math.round(Math.min(max, width * ratio));
    this.target.setSize(Math.max(64, w), Math.max(64, Math.round(w * height / Math.max(1, width))));
    this.uniforms.nrscTexel.value.set(1 / this.target.width, 1 / this.target.height);
    this.ready = false;
    this.tick = 0;
  }

  update(camera, player, wet, color, elapsed, quality, temporaryObjects, rain) {
    this.uniforms.nrscRain.value = rain;
    this.uniforms.nrscWet.value = wet;
    this.uniforms.nrscSeconds.value = elapsed;
    this.uniforms.nrscRainHue.value.copy(color);
    if (this.deferFrames > 0) {
      this.deferFrames--;
      return;
    }
    if (wet < .025 || player.y > 25 && quality !== 'high') {
      this.uniforms.nrscReflect.value = 0;
      this.ready = false;
      return;
    }
    const interval = quality === 'performance' ? 3 : quality === 'balanced' ? 2 : 1;
    if (this.ready && ++this.tick % interval !== 0) return;

    const targetPlane = Math.abs(player.y) > .20 && player.x > 124 && player.x < 203 ?
      Math.round(Math.min(0, player.y) * 4) / 4 : .012;
    this.planeHeight = this.ready ? this.planeHeight + (targetPlane - this.planeHeight) * .25 : targetPlane;
    const planeHeight = this.planeHeight;

    const mirror = this.camera;
    const direction = camera.getWorldDirection(this.mirrorDirection);
    const position = this.mirrorPosition.copy(camera.position);
    if (position.y < planeHeight + .18) {
      this.uniforms.nrscReflect.value = 0;
      return;
    }

    const lookTarget = this.mirrorTarget.copy(position).add(direction);
    position.y = 2 * planeHeight - position.y;
    lookTarget.y = 2 * planeHeight - lookTarget.y;
    mirror.position.copy(position);
    mirror.up.set(0, 1, 0);
    mirror.lookAt(lookTarget);
    mirror.far = camera.far;
    mirror.near = camera.near;
    mirror.projectionMatrix.copy(camera.projectionMatrix);
    mirror.updateMatrixWorld(true);

    this.reflectionMatrix.copy(BIAS).multiply(mirror.projectionMatrix).multiply(mirror.matrixWorldInverse);
    this.uniforms.nrscPlane.value = planeHeight;
    this.clipPlane.set(UP, -planeHeight + .015);

    const renderer = this.renderer;
    const previous = renderer.getRenderTarget();
    const previousClipping = renderer.clippingPlanes;
    const shadow = renderer.shadowMap.needsUpdate;
    const hidden = temporaryObjects.map(o => [o, o.visible]);
    for (const o of temporaryObjects) o.visible = false;
    for (const material of this.materials) material.visible = false;
    this.uniforms.nrscReflection.value = null;
    this.uniforms.nrscReflect.value = 0;
    renderer.shadowMap.needsUpdate = false;
    renderer.clippingPlanes = [this.clipPlane];
    try {
      renderer.setRenderTarget(this.target);
      renderer.render(this.scene, mirror);
    } finally {
      renderer.clippingPlanes = previousClipping;
      renderer.setRenderTarget(previous);
      renderer.shadowMap.needsUpdate = shadow;
      for (const [o, visible] of hidden) o.visible = visible;
      for (const material of this.materials) material.visible = true;
      this.uniforms.nrscReflection.value = this.target.texture;
    }
    this.ready = true;
    this.uniforms.nrscReflect.value = 1;
  }
}

export class Rain {
  constructor(scene, nav) {
    this.nav = nav;
    this.maxDrops = 2300;
    const seeds = new Float32Array(this.maxDrops * 2 * 3);
    const geometry = new BufferGeometry();
    for (let i = 0; i < this.maxDrops; i++) {
      const phase = Math.random() * 32, lane = Math.random() * 32, depth = Math.random() * 32;
      seeds.set([phase, lane, depth, phase, lane, depth], i * 6);
    }
    geometry.setAttribute('position', new BufferAttribute(seeds, 3));
    this.streaks = new LineSegments(geometry, new ShaderMaterial({
      uniforms: { anchor: { value: new Vector3() }, seconds: { value: 0 }, strength: { value: 0 }, night: { value: 0 } },
      vertexShader: `uniform vec3 anchor;uniform float seconds;varying float intensity;
        void main(){
          float seed=fract(position.z*.781+position.x*.373);
          float end=mod(float(gl_VertexID),2.);
          vec3 size=vec3(32.,15.,32.);
          vec3 velocity=vec3(-1.9-seed,-11.5-seed*5.2,-.65);
          vec3 p=mod(position+velocity*seconds-anchor+size*.5,size)-size*.5+anchor;
          p-=end*velocity*(.014+seed*.015);
          float d=length(p-cameraPosition);
          intensity=(.31+.69*seed)*smoothstep(.45,2.3,d)*(1.-smoothstep(9.,19.,d))*(.35+.65*end);
          gl_Position=projectionMatrix*viewMatrix*vec4(p,1.);
        }`,
      fragmentShader: `uniform float strength,night;varying float intensity;
        void main(){gl_FragColor=vec4(mix(vec3(.63,.72,.79),vec3(.53,.62,.84),night),intensity*strength*.54);
        #include <colorspace_fragment>
        }`,
      transparent: true, depthWrite: false
    }));
    this.seconds = 0;
    this.streaks.frustumCulled = false;
    this.streaks.renderOrder = 8;
    this.ringMaterial = new MeshBasicMaterial({
      color: 0xbccfdb, transparent: true, opacity: 0, side: DoubleSide,
      depthWrite: false, blending: AdditiveBlending
    });
    this.rings = new InstancedMesh(new RingGeometry(.74, .93, 12).rotateX(-Math.PI / 2),
      this.ringMaterial, 105);
    this.rings.frustumCulled = false;
    this.rings.renderOrder = 7;
    this.splashes = Array.from({ length: 105 }, () => ({ t: Math.random(), x: 0, z: 0, rate: 1.7 + Math.random() }));
    this.dummy = new Object3D();
    this.anchor = new Vector3();
    this.running = false;
    scene.add(this.streaks, this.rings);
  }

  update(dt, strength, camera, player, quality, night) {
    this.streaks.visible = this.rings.visible = strength > .025;
    if (!this.streaks.visible) { this.running = false; return; }
    this.seconds += dt;
    const u = this.streaks.material.uniforms;
    u.anchor.value.copy(camera.position);
    u.seconds.value = this.seconds;
    u.strength.value = strength;
    u.night.value = night;
    this.active = quality === 'performance' ? 920 : quality === 'high' ? this.maxDrops : 1650;
    this.streaks.geometry.setDrawRange(0, this.active * 2);
    const count = quality === 'high' ? this.splashes.length : quality === 'balanced' ? 76 : 39;
    this.rings.count = count;
    this.ringMaterial.opacity = strength * .36;
    for (let i = 0; i < count; i++) {
      const splash = this.splashes[i];
      splash.t += dt * splash.rate;
      if (splash.t >= 1 || !this.running || Math.hypot(splash.x - player.x, splash.z - player.z) > 14) {
        splash.t %= 1;
        splash.x = player.x + (Math.random() - .5) * 24;
        splash.z = player.z + (Math.random() - .5) * 24;
      }
      const size = .006 + splash.t * .105;
      const valid = this.nav.inside(splash.x, splash.z) && !this.nav.blocks(splash.x, splash.z, .01);
      this.dummy.position.set(splash.x, valid ? this.nav.floor(splash.x, splash.z) + .013 : -15, splash.z);
      this.dummy.scale.setScalar(size * Math.min(1, (1 - splash.t) * 9));
      this.dummy.updateMatrix();
      this.rings.setMatrixAt(i, this.dummy.matrix);
    }
    this.rings.instanceMatrix.needsUpdate = true;
    this.running = true;
  }
}

/**
 * Lightweight drifting ground mist wisps for Foggy weather mode.
 * Surrounds the player with soft translucent fog layers that adapt to time-of-day fog tint.
 */
export class FogMist {
  constructor(scene, nav) {
    this.nav = nav;
    this.group = new Group();
    this.group.visible = false;

    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 128;
    const ctx = canvas.getContext('2d');
    const grad = ctx.createRadialGradient(64, 64, 4, 64, 64, 62);
    grad.addColorStop(0, 'rgba(255, 255, 255, 0.34)');
    grad.addColorStop(0.45, 'rgba(255, 255, 255, 0.16)');
    grad.addColorStop(0.8, 'rgba(255, 255, 255, 0.04)');
    grad.addColorStop(1, 'rgba(255, 255, 255, 0.0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 128, 128);
    const tex = new CanvasTexture(canvas);

    this.material = new SpriteMaterial({
      map: tex,
      color: 0xd0dce6,
      transparent: true,
      opacity: 0,
      depthWrite: false,
      fog: false
    });

    this.puffs = [];
    const total = 44;
    for (let i = 0; i < total; i++) {
      const sprite = new Sprite(this.material);
      sprite.renderOrder = 6;
      const scale = 9 + Math.random() * 11;
      sprite.scale.set(scale * 1.45, scale * 0.62, 1);
      this.group.add(sprite);
      this.puffs.push({
        sprite,
        ox: (Math.random() - 0.5) * 64,
        oz: (Math.random() - 0.5) * 64,
        height: 1.4 + Math.random() * 3.8,
        vx: 0.45 + Math.random() * 0.65,
        vz: (Math.random() - 0.5) * 0.45,
        bobPhase: Math.random() * Math.PI * 2
      });
    }
    this.elapsed = 0;
    scene.add(this.group);
  }

  update(dt, strength, player, fogColor, quality) {
    const active = strength > 0.03;
    this.group.visible = active;
    if (!active) return;

    this.elapsed += dt;
    this.material.color.copy(fogColor);
    this.material.opacity = strength * 0.34;
    const count = quality === 'performance' ? 22 : quality === 'high' ? this.puffs.length : 32;
    const span = 64;
    const half = span * 0.5;

    for (let i = 0; i < this.puffs.length; i++) {
      const p = this.puffs[i];
      p.sprite.visible = i < count;
      if (!p.sprite.visible) continue;
      p.ox += p.vx * dt;
      p.oz += p.vz * dt;
      // Wrap smoothly around player within a 64m x 64m box
      let dx = p.ox - player.x;
      let dz = p.oz - player.z;
      dx = ((dx + half) % span + span) % span - half;
      dz = ((dz + half) % span + span) % span - half;
      p.ox = player.x + dx;
      p.oz = player.z + dz;
      const y = player.y + p.height + Math.sin(this.elapsed * 0.45 + p.bobPhase) * 0.45;
      p.sprite.position.set(p.ox, y, p.oz);
    }
  }
}
