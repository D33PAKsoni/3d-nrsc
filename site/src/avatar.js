import {
  Matrix4, Color, Euler, Group, Mesh, MeshStandardMaterial, BufferAttribute,
  Quaternion, Shape, ExtrudeGeometry, Vector3
} from '../vendor/three.module.js';
import { angleBlend, strideAt } from './player.js';

const up = new Vector3(0, 1, 0);
const forward = new Vector3(0, 0, 1);
const right = new Vector3(1, 0, 0);
const TAU = 2 * Math.PI;
const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
const smooth = t => t * t * (3 - 2 * t);
const damp = (a, b, speed, dt) => a + (b - a) * (1 - Math.exp(-speed * dt));
const angleDelta = (a, b) => Math.atan2(Math.sin(b - a), Math.cos(b - a));

// Pre-allocated scratch math objects to eliminate per-frame GC allocations.
const _v1 = new Vector3();
const _v2 = new Vector3();
const _v3 = new Vector3();
const _v4 = new Vector3();
const _v5 = new Vector3();
const _v6 = new Vector3();
const _legTarget = new Vector3();
const _legPole = new Vector3();
const _handTarget = new Vector3();
const _armPole = new Vector3();
const _q1 = new Quaternion();
const _q2 = new Quaternion();
const _q3 = new Quaternion();
const _q4 = new Quaternion();
const _e1 = new Euler(0, 0, 0, 'YXZ');
const _m1 = new Matrix4();

function cloth(color, roughness = 0.88) {
  return new MeshStandardMaterial({ color, roughness });
}

function roundedBox(width, height, depth, edge) {
  const x = width / 2 - edge;
  const y = height / 2 - edge;
  const s = new Shape();
  s.moveTo(-x, -y);
  s.lineTo(x, -y);
  s.lineTo(x, y);
  s.lineTo(-x, y);
  s.closePath();
  return new ExtrudeGeometry(s, {
    depth: depth - edge * 2, bevelEnabled: true,
    bevelSegments: 3, bevelSize: edge, bevelThickness: edge, steps: 1
  }).translate(0, 0, -(depth - edge * 2) / 2);
}

function mesh(parent, geometry, material, position) {
  const part = new Mesh(geometry, material);
  part.position.fromArray(position);
  part.castShadow = true;
  part.receiveShadow = true;
  parent.add(part);
  return part;
}

function accessories(bones) {
  // Keep only the handset for selfie mode.
  const phone = new Group();
  mesh(phone, roundedBox(.073, .137, .012, .004), cloth(0x242a27, .37), [0, 0, 0]);
  const screen = new MeshStandardMaterial({
    color: new Color(0x354638), roughness: 0.19, metalness: 0.25,
    emissive: new Color(0x51624e), emissiveIntensity: 0.47
  });
  mesh(phone, roundedBox(.060, .122, .004, .002), screen, [0, 0, -0.007]);
  mesh(phone, roundedBox(.020, .024, .005, .002), cloth(0x111916, .38), [-.019, .047, .008]);
  phone.visible = false;
  // Across the palm: thumb on one long edge, four fingertips on the other.
  bones.RightHand.add(phone);
  phone.position.set(.007, .099, .026);
  phone.quaternion.setFromRotationMatrix(new Matrix4().makeBasis(up, right, new Vector3(0, 0, -1)));
  return phone;
}

// Mesh regions of the supplied skinned explorer. A material mask keeps the
// original normal detail but prevents pigment bleeding across garment seams.
function tailor(body) {
  const geo = body.geometry;
  const count = geo.attributes.position.count;
  const fabric = new Float32Array(count);
  if (count === 8882) {
    fabric.fill(1,5700,7863);  // jacket
    fabric.fill(2,5700,5876);  // cuffs
    fabric.fill(2,6166,6456);  // collar and shirt
    fabric.fill(3,6456,6608);  // silk tie
    fabric.fill(4,5876,5992);  // buttons
    fabric.fill(4,6731,6854);
    fabric.fill(4,7763,7863);
    fabric.fill(5,3594,4596);  // trousers
    fabric.fill(6,4596,4996);  // belt
    fabric.fill(7,4996,5700);  // shoes
  }
  geo.setAttribute('panelId',new BufferAttribute(fabric,1));
}

function fabricShader(shader) {
  shader.vertexShader = shader.vertexShader
    .replace('#include <common>', '#include <common>\nattribute float panelId; varying float clothId;')
    .replace('#include <begin_vertex>','#include <begin_vertex>\nclothId=panelId;');
  shader.fragmentShader=shader.fragmentShader
    .replace('#include <common>','#include <common>\nvarying float clothId;')
    .replace('#include <map_fragment>',`#include <map_fragment>
      if(clothId>.5) {
        vec2 grain = vMapUv*vec2(800.,1000.);
        float aa = 1.-smoothstep(.2,.85,length(fwidth(grain)));
        float weave = 1.+.065*aa*sin(grain.x*6.28)*cos(grain.y*6.28);
        vec3 wool = vec3(.38,.095,.038);
        if(clothId<1.5) {
          float dye = diffuseColor.r > diffuseColor.g*2.4 ? clamp(diffuseColor.r/.48,.64,1.36) : .93;
          diffuseColor.rgb=wool*dye*weave;
        } else if(clothId<2.5) diffuseColor.rgb=vec3(.80,.84,.82)*weave;
        else if(clothId<3.5) {
          float stripe = smoothstep(.78,.85,fract(22.*(vMapUv.y+vMapUv.x*.8)));
          diffuseColor.rgb=mix(vec3(.009,.042,.058),vec3(.04,.16,.19),stripe)*weave;
        } else if(clothId<4.5) diffuseColor.rgb=vec3(.175,.105,.04);
        else if(clothId<5.5) diffuseColor.rgb=vec3(.032,.054,.084)*weave;
        else if(clothId<6.5) diffuseColor.rgb=vec3(.044,.021,.014);
        else diffuseColor.rgb=vec3(.039,.022,.017)*(.88+diffuseColor.r*1.4);
      }`)
    .replace('#include <roughnessmap_fragment>',`#include <roughnessmap_fragment>
      if(clothId>.5) roughnessFactor = clothId>5.5 ? .45 : (abs(clothId-4.) < .1 ? .29 : .79);`)
    .replace('#include <metalnessmap_fragment>',`#include <metalnessmap_fragment>
      if(clothId>.5) metalnessFactor=abs(clothId-4.)<.1 ? .54 : 0.;`);
}

export class Avatar {
  constructor(model, nav) {
    this.model = model;
    this.nav = nav;
    this.root = new Group();
    this.root.add(model);
    const bones = {};
    model.traverse(object => {
      if (object.isBone) bones[object.name] = object;
      if (object.isMesh) {
        object.castShadow = !object.material.transparent;
        object.receiveShadow = true;
        if (object.isSkinnedMesh) object.frustumCulled = false;
        const m = object.material;
        m.envMapIntensity = .64;
        if (m.map) m.map.anisotropy = 8;
        if (m.normalScale) m.normalScale.multiplyScalar(.86);
        if (m.transparent) { m.alphaTest = .18; m.depthWrite = false; }
        if(!m.transparent) {
          tailor(object);
          this.face = object;
        }
        // Preserve the original textures with soft grazing light for the silhouette.
        m.customProgramCacheKey = () => m.transparent ? 'explorer-optics' : 'explorer-wool';
        m.onBeforeCompile = shader => {
          if(!m.transparent) fabricShader(shader);
          shader.fragmentShader = shader.fragmentShader.replace('#include <opaque_fragment>', `
            float edge = pow(1. - max(0.,dot(normal,normalize(vViewPosition))),3.2);
            outgoingLight += edge * (.026 + diffuseColor.rgb*.15) * vec3(.75,.91,1.);
            #include <opaque_fragment>`);
        };
      }
    });
    for (const id of ['Hips', 'Spine', 'Spine1', 'Spine2', 'Head', 'LeftHand', 'RightHand', 'LeftFoot', 'RightFoot']) {
      if (!bones[id]) throw new Error(`The character rig is missing ${id}.`);
    }
    this.bones = bones;
    this.model.updateMatrixWorld(true);
    this.bind = new Map(Object.values(bones).map(b => [b, {
      local: b.quaternion.clone(), world: b.getWorldQuaternion(new Quaternion())
    }]));
    this.legs = ['Left', 'Right'].map(s => this.chain(s + 'UpLeg', s + 'Leg', s + 'Foot'));
    this.arms = ['Left', 'Right'].map(s => this.chain(s + 'Arm', s + 'ForeArm', s + 'Hand'));
    this.phone = accessories(bones);
    this.lens = new Group();
    this.lens.name = 'Handset front camera';
    this.lens.position.set(-.014, .055, -.014);
    this.phone.add(this.lens);
    this.grip = [];
    for (const name of ['Index', 'Middle', 'Ring', 'Pinky', 'Thumb']) {
      const joints = Array.from({ length: 4 }, (_, i) => bones['RightHand' + name + (i + 1)]);
      const x = joints[0].position.x;
      const pinky = name === 'Pinky' ? .007 : 0;
      const targets = name === 'Thumb' ? [[.061, .052, .010], [.055, .061, .036], [.031, .066, .043]] :
        [[x, .136 - pinky, .015], [x, .144 - pinky, .039], [x, .114 - pinky, .040]];
      this.grip.push({ joints, targets: targets.map(v => new Vector3(...v)) });
    }
    this.handsetInverse = this.phone.quaternion.clone().invert();
    this.resetStride();
    this.hipBase = bones.Hips.position.clone();
    this.ankle = bones.LeftFoot.getWorldPosition(new Vector3()).y;
    this.fingers = ['Left','Right'].map(side => ['Index','Middle','Ring','Pinky'].map(name =>
      [1,2,3].map(n=>bones[side+'Hand'+name+n])));
    this.photoAmount = 0;
    this.poseAge = 0;
    this.lastStep = -1;
    this._footOut = { z: 0, lift: 0, roll: 0 };
  }

  resetStride() {
    this.plants=[0,1].map(()=>({
      anchor:new Vector3(),lastPosition:new Vector3(),locked:false,last:1,yaw:0
    }));
    this.wasMoving=false;
    this.settleTime=1;

    this.headTurn=0;
    this.pivot=0;
    this.airSide=1;
    this.wasAir=false;
    this.slope = [0, 0];
    this.phase = 0;
    this.weight = 0;
    this.speed = 0;
    this.running = 0;
    this.air = this.flight = this.lean = this.compression = 0;
    this.lastStep = -1;
    this.turnBank = 0;
    this.visualY = null;
    this.visualFacing = null;
  }

  chain(first, mid, end) {
    const [a, b, c] = [this.bones[first], this.bones[mid], this.bones[end]];
    return { a, b, c, lengthA: b.position.length(), lengthB: c.position.length() };
  }

  tilt(bone, x, y, z) {
    _e1.set(x, y, z, 'YXZ');
    _q1.setFromEuler(_e1);
    bone.quaternion.copy(this.bind.get(bone).local).multiply(_q1);
  }

  aim(bone, child, toward) {
    bone.quaternion.copy(this.bind.get(bone).local);
    bone.parent.getWorldQuaternion(_q1);
    // Capture the target before reusing the same vector during the finger solve.
    _v2.copy(toward).normalize().applyQuaternion(_q1.invert());
    _v1.copy(child.position).applyQuaternion(bone.quaternion).normalize();
    _q2.setFromUnitVectors(_v1, _v2);
    bone.quaternion.premultiply(_q2);
    bone.updateWorldMatrix(false, false);
  }

  solve(chain, target, pole) {
    chain.a.getWorldPosition(_v3);
    _v4.copy(target).sub(_v3);
    const d = clamp(_v4.length(), .07, chain.lengthA + chain.lengthB - .005);
    _v4.normalize();
    const projection = (d * d + chain.lengthA ** 2 - chain.lengthB ** 2) / (2 * d);
    const bend = Math.sqrt(Math.max(.0001, chain.lengthA ** 2 - projection ** 2));
    _v5.copy(pole).addScaledVector(_v4, -pole.dot(_v4)).normalize();
    _v6.copy(_v4).multiplyScalar(projection).addScaledVector(_v5, bend);
    this.aim(chain.a, chain.b, _v6);
    _v4.multiplyScalar(d).sub(_v6);
    this.aim(chain.b, chain.c, _v4);
  }

  orient(bone, pitch = 0, yaw = 0, roll = 0) {
    bone.parent.getWorldQuaternion(_q1).invert();
    _e1.set(pitch, yaw, roll, 'YXZ');
    _q2.setFromEuler(_e1);
    _q3.copy(this.root.quaternion).multiply(_q2).multiply(this.bind.get(bone).world);
    bone.quaternion.copy(_q1.multiply(_q3));
  }

  footPath(phase,stride,run) {
    // The ankle travels at exactly minus the root speed in stance. Recovery
    // folds the calf first, swings the knee through and then extends the shin.
    const out=this._footOut;
    const stance=Math.min(.605-.359*run,.95/stride);
    const reach=stride*stance*.5;
    const offset=.064+.064*run;
    const heel=-.205+.15*run, toe=.57+.37*run;
    const heelRise=-.067*Math.sin(heel);
    const toeRise=.204*Math.sin(toe)+.085*(1-Math.cos(toe));
    const toeDrive=a=>.116*Math.sin(a)+.18*(1-Math.cos(a));
    out.stance=stance;
    if(phase<stance) {
      const u=phase/stance;
      out.roll=heel*(1-smooth(Math.min(1,u*4.6)))+
        toe*smooth(clamp((u-.58)/.42,0,1));
      out.shift=toeDrive(Math.max(0,out.roll));
      out.z=reach-offset-stride*phase+out.shift;
      out.lift=out.roll<0 ? -.067*Math.sin(out.roll) :
        .204*Math.sin(out.roll)+.085*(1-Math.cos(out.roll));
    } else {
      const u=(phase-stance)/(1-stance);
      const t=smooth(u);
      const arc=Math.sin(Math.PI*u)**2;
      const fold=arc*(1+.68*Math.cos(Math.PI*u));
      out.z=reach*(2*t-1)-offset+toeDrive(toe)*(1-t)-run*.115*fold;
      out.z-=stride*(1-stance)*u*(1-u)*(1-2*u)*Math.exp(-11*u*(1-u));
      out.shift=0;
      out.roll=toe*(1-t)+heel*t+fold*(.12+.39*run)-.12*arc;
      out.lift=toeRise*(1-t)+heelRise*t+fold*(.047+.285*run);
    }
    return out;
  }

  plantFoot(i,phase,step,target,weight,player) {
    const state=this.plants[i];
    const contact=player.grounded && !player.flying && phase<step.stance &&
      this.photoAmount<.1 && weight>.16;
    const yaw=this.visualFacing;
    if(!contact || phase<state.last) state.locked=false;
    state.last=phase;
    if(!contact) return 0;
    if(!state.locked) {
      state.anchor.copy(target);
      state.yaw=yaw;
      state.anchor.x-=Math.sin(yaw)*step.shift*weight;
      state.anchor.z-=Math.cos(yaw)*step.shift*weight;
      state.locked=true;
    }
    // World-space contact through mid-stance. Ease off for toe roll, pivots,
    // sudden changes of direction and the last short step when stopping.
    const dyaw=angleDelta(yaw,state.yaw);
    const dx=state.anchor.x+Math.sin(state.yaw)*step.shift*weight-target.x;
    const dz=state.anchor.z+Math.cos(state.yaw)*step.shift*weight-target.z;
    const drift=Math.hypot(dx,dz);
    const lock=smooth(clamp((weight-.16)/.57,0,1))*
      (1-smooth(clamp((phase/step.stance-.71)/.29,0,1)))*
      (1-smooth(clamp((Math.abs(dyaw)-.21)/.69,0,1)))*
      (1-smooth(clamp((drift-.095)/.18,0,1)));
    target.x+=dx*lock;
    target.z+=dz*lock;
    return dyaw*lock;
  }

  sit(player,photoDirection) {
    const root = this.root;
    if(player.mount) {
      root.position.set(0,.155,-.208);
      player.mount.localToWorld(root.position);
      player.mount.getWorldQuaternion(root.quaternion);
    }
    const { Hips, Spine, Spine1, Spine2, Head } = this.bones;
    const lean = player.steer || 0;
    Hips.position.copy(this.hipBase);
    Hips.position.y -= .47;
    Hips.position.z += .03;
    this.tilt(Hips, -.109, 0, -lean * .09);
    this.tilt(Spine, .208, lean*.15, -lean*.16);
    this.tilt(Spine1, .06, 0, 0);
    this.tilt(Spine2,-.014+.01*Math.sin(this.poseAge*1.9),0,0);
    this.orient(Head, -.035, lean*.45 - this.photoAmount*.33, 0);
    root.updateMatrixWorld(true);
    for (const [i, chain] of this.legs.entries()) {
      const side = i === 0 ? 1 : -1;
      _legTarget.set(side * .119, .324, .597);
      root.localToWorld(_legTarget);
      _legPole.copy(forward).addScaledVector(right, side * .16).applyQuaternion(root.quaternion);
      this.solve(chain, _legTarget, _legPole);
      this.orient(chain.c, -.056, side * .05);
      this.tilt(this.bones[i === 0 ? 'LeftToeBase' : 'RightToeBase'], 0, 0, 0);
    }
    for (const [i, chain] of this.arms.entries()) {
      const side = i === 0 ? 1 : -1;
      // Keep each palm on the rim as it rotates in the tilted steering plane.
      const wheelTurn=lean*1.4;
      _handTarget.set(side*.206,.015,-.068).applyAxisAngle(forward,wheelTurn);
      _handTarget.applyAxisAngle(right,.65).add(_v1.set(0,.884,.47));
      if(i===1 && this.photoAmount>.001)
        _handTarget.lerp(_v1.set(-.33,1.133+(photoDirection?.pitch||0)*.19,.428),this.photoAmount);
      root.localToWorld(_handTarget);
      _armPole.set(side * .32, -.15, -.35).applyQuaternion(root.quaternion);
      this.solve(chain, _handTarget, _armPole);
      this.orient(chain.c, -.85, side * -.2, side * -.55);
      chain.c.parent.getWorldQuaternion(_q1);
      _q2.copy(root.quaternion).multiply(_q3.setFromAxisAngle(right,.65));
      _q4.copy(_q1).invert().multiply(_q2);
      _q1.copy(_q4).invert();
      chain.c.quaternion.premultiply(_q4.multiply(_q3.setFromAxisAngle(forward,wheelTurn)).multiply(_q1));
      for (const fingers of this.fingers[i]) {
        for (let k=0;k<3;k++) this.tilt(fingers[k],k===0 ? .59 : k===1 ? 1.22 : .91,0,0);
      }
    }
    this.selfieGrip(photoDirection,1.105);
    this.step = -1;
  }

  update(player, dt, photo, photoDirection) {
    const root = this.root;
    this.photoAmount = damp(this.photoAmount, photo ? 1 : 0, 8, dt);

    // Smooth vertical height to filter micro-steps on navigation grid seams.
    if (this.visualY === null || Math.abs(player.y - this.visualY) > .6) this.visualY = player.y;
    else this.visualY = clamp(damp(this.visualY, player.y, player.grounded ? 16 : 28, dt), player.y - .14, player.y + .14);

    const targetFacing = angleBlend(player.facing, photoDirection?.facing ?? player.facing, this.photoAmount);
    if (this.visualFacing === null || player.driving) this.visualFacing = targetFacing;
    else {
      const turnErr = angleDelta(this.visualFacing, targetFacing);
      this.visualFacing = angleBlend(this.visualFacing, targetFacing, 1 - Math.exp(-24 * dt));
      const desiredBank = clamp((player.turnRate||0)*(.014+.027*this.running)+turnErr*.11,-.22,.22)*
        this.weight*(1-this.photoAmount);
      this.turnBank = damp(this.turnBank, desiredBank, 9, dt);
    }

    root.position.set(player.x, this.visualY, player.z);
    root.rotation.set(0, this.visualFacing, 0);
    root.updateMatrix();

    this.poseAge += dt;
    if (player.driving) { this.sit(player,photoDirection); return; }
    if (this.face?.morphTargetDictionary?.mouthSmile !== undefined) {
      this.face.morphTargetInfluences[this.face.morphTargetDictionary.mouthSmile] = .08 + .44*this.photoAmount;
    }
    this.lean=damp(this.lean,clamp((player.push||0)*.010,-.092,.12),12,dt);
    this.compression=damp(this.compression,player.landing,27,dt);
    this.flight=damp(this.flight,player.flying && !photo ? 1 : 0,7,dt);
    const fly=this.flight, glide=fly*smooth(clamp(player.speed/10,0,1));
    const climb=clamp((player.vy||0)/8,-.65,.7);
    const pivot=clamp(Math.abs(player.turnRate||0)/5,0,1)*(1-clamp(player.speed/1.5,0,1));
    this.pivot=damp(this.pivot,pivot,16,dt);
    this.headTurn=damp(this.headTurn,clamp((player.turnRate||0)*.052,-.38,.38),16,dt);
    this.speed=damp(this.speed,player.speed,21,dt);
    this.weight=damp(this.weight,clamp(this.speed/.95,0,1),player.speed>.2?16:12,dt);
    this.air=damp(this.air,player.grounded ? 0 : 1,player.grounded?23:17,dt);
    this.running=damp(this.running,clamp((this.speed-1.82)/3.82,0,1)*(1-fly),15,dt);
    const run=smooth(this.running);
    const w=this.weight*(1-this.air)*(1-this.photoAmount);
    const pivotWeight=this.pivot*(1-this.air)*(1-this.photoAmount);
    const stride=strideAt(Math.min(player.speed,this.speed+.45));
    const phase=this.phase=player.gait%1;
    if(!player.grounded && !this.wasAir) this.airSide=phase<.5?-1:1;
    this.wasAir=!player.grounded;
    const gather=player.preload||0;
    const wave = Math.sin((phase-.04)*TAU)*w;
    const rotation = Math.cos((phase-.015)*TAU)*w;
    const idle = Math.sin(this.poseAge*1.05)*(1-w)*(1-this.air);
    const air = this.air*(1-fly);
    const breath = Math.sin(this.poseAge * 2.0);
    const { Hips, Spine, Spine1, Spine2, Head } = this.bones;

    // Weight moves over the standing leg. The shoulder girdle turns
    // opposite the pelvis, keeping the head stable through each step.
    const verticalBob=-Math.cos(phase*TAU*2-.56-run*1.02)*w*(.022+.016*run);
    Hips.position.copy(this.hipBase);
    Hips.position.x += wave*(.026-run*.008) + .012*idle;
    Hips.position.y += .004*breath - .019 - (.036+run*.023)*w - this.compression*.14 - gather*.084 -
      air*.035 + verticalBob + fly*(.02+.038*breath);
    this.tilt(Hips, run*w*.035, -rotation*(.13+.055*run), -wave*.048-this.turnBank*.5-idle*.015);
    this.tilt(Spine, w*(.081+.154*run)+this.lean+this.compression*.17+gather*.17+air*.12+glide*.24+fly*climb*.4,
      rotation*(.146+.065*run)+this.headTurn*.29, wave*.034-this.turnBank*.5+idle*.014);
    this.tilt(Spine1, -.017+breath*.012+run*w*.035+glide*.17, rotation*(.062+run*.035), wave*.014);
    this.tilt(Spine2, -.018, rotation*.023, 0);

    const photoYaw = photoDirection ? clamp(photoDirection.yawOffset, -.66, .66) * this.photoAmount : 0;
    this.orient(Head, -.015 + breath * .010 - (photoDirection?.pitch ?? 0) * .48 * this.photoAmount,
      photoYaw + (this.headTurn+.045*idle)*(1-this.photoAmount), wave*.01-this.photoAmount*.04-this.turnBank*.28);
    root.updateMatrixWorld(true);
    const legTarget = _legTarget, legPole = _legPole, handTarget = _handTarget, armPole = _armPole;

    // On release the raised foot comes down first. The support foot takes a
    // smaller closing step, so both shoes don't slide to idle in unison.
    const moving=player.speed>.045 || Math.abs(player.turnRate)>.5;
    this.settleTime+=dt;
    if(!moving && this.wasMoving && this.weight>.24 && this.air<.04) {
      this.settleTime=0;
      this.firstFoot=this.plants[0].lastPosition.y>this.plants[1].lastPosition.y ? 0 : 1;
    }
    if(moving || photo || !player.grounded || gather>0) this.settleTime=1;
    this.wasMoving=moving;
    const settling=this.settleTime<.33;
    const ground=(x,z)=>player.onRoof ? this.nav.deck?.(x,z)||player.support||player.y : this.nav.floor(x,z);
    for (const [i, chain] of this.legs.entries()) {
      const side = i === 0 ? 1 : -1;
      const p = (phase + i * .5) % 1;
      const step = this.footPath(p, stride, run);
      const lead=side*this.airSide;
      const tuck=smooth(clamp((player.vy+3.7)/5.5,0,1));
      const z=step.z*w + air*(lead*(.055+.18*tuck)-.06) + fly*(side*.05-.2)-glide*.4
        + side*.042*(1-w)*(1-this.air);
      const lateral=side*(.105-run*w*.016+this.air*.016+pivotWeight*.022);
      legTarget.set(lateral,0,z);
      root.localToWorld(legTarget);
      const yawLock=this.plantFoot(i,p,step,legTarget,w,player);

      const plant=this.plants[i];
      const progress=clamp((this.settleTime-(i===this.firstFoot?0:.145))/.18,0,1);
      const mix=smooth(progress);
      let lift=0;
      if(settling) {
        legTarget.set(side*.105,0,side*.042);
        root.localToWorld(legTarget);
        lift=Math.sin(progress*Math.PI)**2 * Math.min(.052,
          .31*Math.hypot(legTarget.x-plant.lastPosition.x,legTarget.z-plant.lastPosition.z));
        legTarget.lerp(plant.lastPosition,1-mix);
      }
      const floor=ground(legTarget.x,legTarget.z);
      const footYaw=this.visualFacing+yawLock+side*.055;
      const front=ground(legTarget.x+.17*Math.sin(footYaw),legTarget.z+.17*Math.cos(footYaw));
      const slopePitch=clamp(Math.atan2(floor-front,.17),-.30,.24);
      plant.pitch=damp(plant.pitch||0,player.grounded?slopePitch:0,18,dt);
      this.slope[i]=damp(this.slope[i],player.grounded ? clamp(floor-this.visualY,-.17,.21):0,27,dt);
      const airLift=air*(.028+(.17-.035*lead)*tuck)+fly*(i===0 ? .064 : .13)+glide*.11;
      const pivotLift=pivotWeight*.079*Math.max(0,Math.sin((p-.5)*TAU))**2;
      legTarget.y=this.visualY+this.ankle+this.slope[i]+step.lift*w+airLift+pivotLift;
      let roll=step.roll*w;
      if(settling) {
        const rest=this.visualY+this.ankle+this.slope[i];
        legTarget.y=plant.lastPosition.y+(rest-plant.lastPosition.y)*mix+lift;
        roll=plant.lastRoll*(1-mix);
      } else {
        plant.lastPosition.copy(legTarget);
        plant.lastRoll=roll;
      }
      legPole.copy(forward).addScaledVector(right, side * .09).applyQuaternion(root.quaternion);
      this.solve(chain, legTarget, legPole);
      this.orient(chain.c,roll+air*(.24-.18*lead)*tuck+fly*.37+plant.pitch*(1-this.air),side*.055+yawLock);
      this.tilt(this.bones[i===0 ? 'LeftToeBase' : 'RightToeBase'], -Math.max(0,roll)*.42,0,0);
    }

    // Natural arm swing with clean clearance outside the hips/jacket.
    for (const [i, chain] of this.arms.entries()) {
      const side = i === 0 ? 1 : -1;
      const swing=-Math.cos((phase+i*.5-.015+.035*run)*TAU)*w;
      const flightSwing=-side*this.airSide*air;
      const back=clamp(-swing,0,1);
      const upper=-.095-.20*run*w+swing*(.41+.35*run)+.39*flightSwing-
        .28*gather+.032*idle+.032*breath*(1-w);
      const flex=.355+.14*w+.84*run*w+.14*back+.26*air+.16*this.compression;
      const lower=upper+flex;
      // Drive from the moving shoulder socket. Keep a soft elbow even at full extension.
      chain.a.getWorldPosition(handTarget);
      root.worldToLocal(handTarget);
      handTarget.x+=side*(.089+.024*back-.035*run*Math.max(0,swing)+.086*air);
      handTarget.y-=.952*(chain.lengthA*Math.cos(upper)+chain.lengthB*Math.cos(lower));
      handTarget.z+=.95*(chain.lengthA*Math.sin(upper)+chain.lengthB*Math.sin(lower));
      if (fly > .001) {
        _v1.set(side*(.46+.1*glide), .98 + .08*glide - climb*.08, -.24 - .16*glide);
        handTarget.lerp(_v1,fly);
      }
      const selfieHand = i === 1;
      if (this.photoAmount > .001) {
        if (selfieHand) {
          const angle = -.28 + (photoDirection?.yawOffset ?? 0) * .51;
          _v1.set(-.19 + Math.sin(angle) * .38, 1.56 + (photoDirection?.pitch ?? 0) * .24, .49 * Math.cos(angle));
        } else {
          _v1.set(.235, .945, .025);
        }
        handTarget.lerp(_v1, this.photoAmount);
      }

      root.localToWorld(handTarget);
      armPole.set(side * (.30 + run * .10), -.34 - run * .08, -.86 + run * .12).applyQuaternion(root.quaternion);
      this.solve(chain, handTarget, armPole);
      this.orient(chain.c,
        .305-lower*.91+fly*.35,
        -.06*side, side*(-.49 + fly*.78 + .06*swing)
      );
      for (const fingers of this.fingers[i]) {
        for(let k=0;k<3;k++) this.tilt(fingers[k], (k===1 ? .53 : .28) + (k===1 ? .65 : .48)*run,0,0);
      }
    }

    this.selfieGrip(photoDirection,1.53);
    this.step = -1;
    const half = Math.floor(phase * 2);
    if (this.lastStep!==-1 && this.lastStep!==half && player.grounded && w>.48 && player.speed>.32) this.step = half;
    this.lastStep = half;
  }

  selfieGrip(photoDirection,eye) {
    const root=this.root;
    if (this.photoAmount > .001) {
      const wrist = this.bones.RightHand;
      wrist.getWorldPosition(_v1);
      _v2.set(.005, eye - (photoDirection?.pitch ?? 0) * .09, .035);
      root.localToWorld(_v2);
      _q1.setFromRotationMatrix(_m1.lookAt(_v1, _v2, up));
      wrist.parent.getWorldQuaternion(_q2).invert().multiply(_q1).multiply(this.handsetInverse);
      wrist.quaternion.slerp(_q2, this.photoAmount);
    }

    const wrist = this.bones.RightHand;
    for (const { joints, targets } of this.grip) {
      for (let j = 0; j < 3; j++) {
        const joint = joints[j];
        const rest = this.bind.get(joint).local;
        if (this.photoAmount < .002) continue;
        _v1.copy(targets[j]);
        wrist.localToWorld(_v1);
        joint.getWorldPosition(_v2);
        this.aim(joint, joints[j + 1], _v1.sub(_v2));
        joint.quaternion.slerp(rest, 1 - this.photoAmount);
      }
    }

    this.phone.visible = this.photoAmount > .08;
  }
}
