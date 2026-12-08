import {
  Matrix4, Color, Euler, Group, Mesh, MeshStandardMaterial,
  Quaternion, Shape, ExtrudeGeometry, Vector3
} from 'three';
import { angleBlend } from './player.js';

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
        if (object.material.normalScale) object.material.normalScale.multiplyScalar(0.68);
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
    this.ankle = bones.LeftFoot.getWorldPosition(new Vector3()).y + 0.008;
    this.photoAmount = 0;
    this.poseAge = 0;
    this.lastStep = -1;
    this._footOut = { z: 0, lift: 0, roll: 0 };
  }

  resetStride() {
    this.lastTravel = null;
    this.slope = [0, 0];
    this.phase = 0;
    this.weight = 0;
    this.speed = 0;
    this.running = 0;
    this.air = 0;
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
    _v1.copy(child.position).applyQuaternion(bone.quaternion).normalize();
    _v2.copy(toward).normalize().applyQuaternion(_q1.invert());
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

  footPath(phase, speed, rate, running) {
    // Keep stance >= 0.50 even at full jog so strides stay grounded and fluid without hoppy double-air gaps.
    const stance = .60 - running * .10;
    const reach = Math.min(.56, speed * stance / (rate * 2));
    const out = this._footOut;
    if (phase < stance) {
      const step = phase / stance;
      const heelStrike = -.12 * (1 - running * .45) * Math.max(0, 1 - step * 4.5);
      const toePush = Math.max(0, (step - .66) / .34) * (.22 + running * .14);
      const roll = heelStrike + toePush;
      out.z = reach * (1 - step * 2);
      out.lift = .062 * Math.max(0, Math.sin(roll));
      out.roll = roll;
      return out;
    }
    const step = (phase - stance) / (1 - stance);
    const toeOff = .22 + running * .14;
    const startLift = .062 * Math.sin(toeOff);
    const blend = smooth(step);
    const strikeAngle = -.12 * (1 - running * .45);
    // Natural low clearance while walking (~6 cm), smooth athletic arc while jogging (~17 cm).
    const arc = Math.sin(step * Math.PI);
    out.z = reach * (blend * 2 - 1);
    out.lift = startLift * (1 - blend) + (arc * arc) * (.060 + running * .115);
    out.roll = toeOff * (1 - blend) + strikeAngle * blend - .09 * arc;
    return out;
  }

  update(player, dt, photo, photoDirection) {
    const root = this.root;
    this.photoAmount = damp(this.photoAmount, photo ? 1 : 0, 8, dt);

    // Smooth vertical height to filter micro-steps on navigation grid seams.
    if (this.visualY === null || Math.abs(player.y - this.visualY) > .6) this.visualY = player.y;
    else this.visualY = clamp(damp(this.visualY, player.y, player.grounded ? 16 : 28, dt), player.y - .14, player.y + .14);

    const targetFacing = angleBlend(player.facing, photoDirection?.facing ?? player.facing, this.photoAmount);
    if (this.visualFacing === null) this.visualFacing = targetFacing;
    else {
      const turnErr = angleDelta(this.visualFacing, targetFacing);
      this.visualFacing = angleBlend(this.visualFacing, targetFacing, 1 - Math.exp(-14 * dt));
      const desiredBank = clamp(turnErr * (0.14 + this.running * 0.14), -0.11, 0.11) * this.weight * (1 - this.photoAmount);
      this.turnBank = damp(this.turnBank, desiredBank, 9, dt);
    }

    root.position.set(player.x, this.visualY, player.z);
    root.rotation.set(0, this.visualFacing, 0);
    root.updateMatrixWorld(true);

    this.poseAge += dt;
    this.speed = damp(this.speed, player.speed, 10.5, dt);
    this.weight = damp(this.weight, clamp(this.speed / .50, 0, 1), 10, dt);
    this.air = damp(this.air, player.grounded ? 0 : 1, 13, dt);

    const targetRun = clamp((this.speed - 2.35) / 3.25, 0, 1);
    this.running = damp(this.running, targetRun, 8, dt);
    const run = smooth(this.running);

    const w = this.weight * (1 - this.air) * (1 - this.photoAmount);
    // Stride length calibrated to speed; phase advances smoothly from actual travel without stuttering.
    const stride = 1.42 + run * 1.18;
    const rawDistance = Math.max(0, player.travel - (this.lastTravel ?? player.travel));
    this.lastTravel = player.travel;
    const rate = Math.max(.001, this.speed / stride);
    if (!photo) {
      if (rawDistance > 1e-5) {
        // Blend realized travel with damped speed*dt to absorb uneven frame intervals without foot sliding.
        const smoothDist = Math.min(rawDistance * 1.35, (rawDistance * .65 + this.speed * dt * .35));
        this.phase = (this.phase + smoothDist / stride) % 1;
      } else if (w < 0.08) {
        // Gently relax toward neutral stance when standing still.
        const nearestRest = Math.round(this.phase * 2) / 2;
        this.phase = (damp(this.phase, nearestRest, 7, dt) + 1) % 1;
      }
    }
    const phase = this.phase;

    const wave = Math.sin(phase * TAU) * w;
    const breath = Math.sin(this.poseAge * 2.0);
    const { Hips, Spine, Spine1, Spine2, Head } = this.bones;

    // Biomechanically accurate hip bob: lowest at heel strike (phase=0, 0.5), gentle glide at mid-stance.
    // Small amplitude eliminates the vertical hopping/bouncing look while keeping locomotion alive.
    const bobPhase = phase * TAU * 2 - run * .55;
    const verticalBob = -Math.cos(bobPhase) * w * (.009 + run * .007);

    Hips.position.copy(this.hipBase);
    Hips.position.x += wave * (.010 + run * .004);
    Hips.position.y += .004 * breath - .014 - (.014 + run * .018) * w - player.landing * .075 -
      this.air * .035 + verticalBob;

    this.tilt(Hips, run * w * .045, wave * (.075 + run * .035), -wave * (.022 + run * .012) - this.turnBank * .55);
    this.tilt(Spine, w * (.025 + .145 * run) + player.landing * .085 + this.air * .085, -wave * (.095 + run * .048), wave * .022 - this.turnBank * .45);
    this.tilt(Spine1, -.016 + breath * .012 + run * w * .032, -wave * (.048 + run * .028), wave * .014);
    this.tilt(Spine2, -.014, -wave * .020, 0);

    const photoYaw = photoDirection ? clamp(photoDirection.yawOffset, -.66, .66) * this.photoAmount : 0;
    this.orient(Head, -.015 + breath * .010 - (photoDirection?.pitch ?? 0) * .48 * this.photoAmount,
      photoYaw, wave * .010 - this.photoAmount * .04);
    root.updateMatrixWorld(true);

    const legTarget = _legTarget, legPole = _legPole, handTarget = _handTarget, armPole = _armPole;

    // Smooth continuous leg IK.
    for (const [i, chain] of this.legs.entries()) {
      const side = i === 0 ? 1 : -1;
      const p = (phase + i * .5) % 1;
      const step = this.footPath(p, this.speed, rate, run);
      const z = step.z * w + (i === 0 ? .12 : -.18) * this.air;
      const lateral = side * (.108 - run * w * .012 + this.air * .016);
      legTarget.set(lateral, 0, z);
      root.localToWorld(legTarget);
      const floor = this.nav.floor(legTarget.x, legTarget.z);
      this.slope[i] = damp(this.slope[i], player.grounded ? clamp(floor - this.visualY, -.18, .18) : 0, 11, dt);
      const slope = this.slope[i];
      const airLift = this.air * (i === 0 ? .14 : .24) * (player.vy > 0 ? 1.0 : .75);
      legTarget.set(lateral, this.ankle + slope + step.lift * w + airLift, z);
      root.localToWorld(legTarget);
      legPole.copy(forward).addScaledVector(right, side * .09).applyQuaternion(root.quaternion);
      this.solve(chain, legTarget, legPole);
      this.orient(chain.c, -step.roll * w + this.air * (i === 0 ? .12 : .22), side * .03);
    }

    // Natural arm swing with clean clearance outside the hips/jacket.
    for (const [i, chain] of this.arms.entries()) {
      const side = i === 0 ? 1 : -1;
      const swing = -Math.cos((phase + i * .5) * TAU) * w;
      const idleSway = Math.sin(this.poseAge * 1.45 + i * .45) * .012 * (1 - w);
      const fwdSwing = Math.max(0, swing);
      const backSwing = Math.max(0, -swing);

      const walkX = side * (.234 - fwdSwing * .018 + .004 * breath * (1 - w));
      const walkY = .925 + .004 * breath * (1 - w) + (swing * swing) * .036 + fwdSwing * .020;
      const walkZ = .024 + idleSway + swing * .22;

      const runX = side * (.244 - fwdSwing * .036 + backSwing * .014);
      const runY = 1.075 + fwdSwing * .082 + backSwing * .024;
      const runZ = .082 + swing * .27;

      handTarget.set(
        walkX + (runX - walkX) * run + side * this.air * .065,
        walkY + (runY - walkY) * run + this.air * .10,
        walkZ + (runZ - walkZ) * run + this.air * .09
      );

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
        .05 - swing * (.12 + run * .07) + this.photoAmount * (selfieHand ? -.58 : 0),
        -.06 * side,
        -side * (1.36 - run * .12 - this.photoAmount * (selfieHand ? .68 : 0))
      );
    }

    if (this.photoAmount > .001) {
      const wrist = this.bones.RightHand;
      wrist.getWorldPosition(_v1);
      _v2.set(.005, 1.53 - (photoDirection?.pitch ?? 0) * .09, .035);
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
        if (this.photoAmount < .002) { joint.quaternion.copy(rest); continue; }
        _v1.copy(targets[j]);
        wrist.localToWorld(_v1);
        joint.getWorldPosition(_v2);
        this.aim(joint, joints[j + 1], _v1.sub(_v2));
        joint.quaternion.slerp(rest, 1 - this.photoAmount);
      }
    }

    root.updateMatrixWorld(true);
    this.phone.visible = this.photoAmount > .08;
    this.step = -1;
    const half = Math.floor(phase * 2);
    if (this.lastStep !== half && player.grounded && w > .48) this.step = half;
    this.lastStep = half;
  }
}
