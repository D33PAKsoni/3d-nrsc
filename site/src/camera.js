import { launchHeight } from './exhibits.js';
import { MathUtils, PerspectiveCamera, Vector3 } from 'three';

const { clamp } = MathUtils;
const damp = (speed, dt) => 1 - Math.exp(-speed * dt);

// Pre-allocated scratch vectors for zero per-frame allocations.
const _fwd = new Vector3();
const _side = new Vector3();
const _desired = new Vector3();
const _out = new Vector3();
const _intended = new Vector3();
const _lookAt = new Vector3();
const _path = new Vector3();
const _dir = new Vector3();
const _sample = new Vector3();
const _shoulder = new Vector3();
const _chest = new Vector3();
const _poseDir = new Vector3();

export class FollowCamera {
  constructor(nav, spawn) {
    this.nav = nav;
    this.camera = new PerspectiveCamera(62, 1, 0.075, 460);
    this.pivot = new Vector3();
    this.distance = 4.30;
    this.photoOrbit = -.37;
    this.photoPitch = .055;
    this.photoZoom = 70;
    this.reset(spawn);
  }

  reset(spawn) {
    this.orbitHold=0;
    this.yaw = spawn.yaw;
    this.pitch = -.112;
    this.aimYaw = this.yaw;
    this.aimPitch = this.pitch;
    this.flight = this.launchBlend = this.drive = 0;
    this.photoAmount = 0;
    this.isReset = true;
    this.actualDistance = this.distance;
    this.currentFov = 62;
  }

  input(state, photo, dt = .016, player) {
    if (photo) {
      this.photoOrbit = clamp(this.photoOrbit - state.lookX * .0044, -1.38, 1.38);
      this.photoPitch = clamp(this.photoPitch + state.lookY * .004, -.45, .64);
      this.photoZoom = clamp(this.photoZoom + state.zoom * 3.2, 49, 85);
    } else {
      if(state.lookX || state.lookY) this.orbitHold=1.65;
      this.orbitHold=Math.max(0,this.orbitHold-dt);
      if(player?.driving && !this.orbitHold) {
        const angle=player.facing-this.aimYaw;
        this.aimYaw+=Math.atan2(Math.sin(angle),Math.cos(angle))*damp(4.6,dt);
        this.aimPitch+=(.16-this.aimPitch)*damp(3.2,dt);
      }
      this.aimYaw -= state.lookX * .0028;
      this.yaw += (this.aimYaw - this.yaw) * damp(49,dt);
      this.aimPitch = clamp(this.aimPitch + state.lookY * .0026, -1.14, 1.24);
      this.pitch += (this.aimPitch - this.pitch) * damp(49,dt);
      this.distance = clamp(this.distance + state.zoom * .37, 2.05, 7.8);
    }
  }

  setPhoto(active) {
    if (!active) return;
    this.photoFacing = this.yaw + Math.PI + .12;
    this.photoOrbit = -.32;
    this.photoPitch = .07;
    this.photoZoom = 70;
  }

  safeDistance(from, to) {
    _path.copy(to).sub(from);
    const length = _path.length();
    if (length < .14) return length;
    _dir.copy(_path).divideScalar(length);
    _shoulder.set(_dir.z, 0, -_dir.x).multiplyScalar(.15);
    for (let t = .16; t < length; t += .09) {
      _sample.copy(from).addScaledVector(_dir, t);
      if (this.nav.obscures(_sample.x, _sample.y, _sample.z, this.flight > .4) ||
          this.nav.obscures(_sample.x + _shoulder.x, _sample.y, _sample.z + _shoulder.z, this.flight > .4) ||
          this.nav.obscures(_sample.x - _shoulder.x, _sample.y, _sample.z - _shoulder.z, this.flight > .4)) {
        return Math.max(.22, t - .18);
      }
    }
    return length;
  }

  framing(heading) {
    return { facing: this.photoFacing ?? heading, yawOffset: this.photoOrbit, pitch: this.photoPitch };
  }

  update(player, photo, dt, lens, raised = 0, poseView = false, launch = null) {
    this.flight += ((player.flying ? 1 : 0) - this.flight) * damp(4.5,dt);
    this.drive += ((player.driving ? 1 : 0) - this.drive) * damp(3.4, dt);
    const sinY = Math.sin(this.yaw);
    const cosY = Math.cos(this.yaw);
    const pitch = clamp(this.pitch + this.flight*.23,-1.25,1.40);
    const cosP = Math.cos(pitch);
    _fwd.set(sinY, 0, cosY);
    _side.set(-cosY, 0, sinY);
    _desired.set(player.x, player.y + 1.32 - this.flight*.27 + this.drive*.39, player.z).addScaledVector(_side, .27);
    if (this.isReset) {
      this.pivot.copy(_desired);
    } else {
      const hBlend = damp(24, dt);
      const vBlend = damp(11, dt);
      this.pivot.x += (_desired.x - this.pivot.x) * hBlend;
      this.pivot.z += (_desired.z - this.pivot.z) * hBlend;
      this.pivot.y += (_desired.y - this.pivot.y) * vBlend;
    }
    _out.set(-_fwd.x * cosP, Math.sin(pitch), -_fwd.z * cosP);
    _intended.copy(this.pivot).addScaledVector(_out, this.distance + this.flight * 1.36 + this.drive * 1.31);
    const obstruction = this.safeDistance(this.pivot, _intended);
    if (this.isReset) this.actualDistance = obstruction;
    else if (obstruction < this.actualDistance) {
      this.actualDistance = Math.min(obstruction+.045, this.actualDistance + (obstruction-this.actualDistance)*damp(23,dt));
    } else {
      this.actualDistance += (obstruction - this.actualDistance) * damp(6.5, dt);
    }
    this.camera.position.copy(this.pivot).addScaledVector(_out, this.actualDistance);
    _lookAt.copy(this.pivot).addScaledVector(_fwd, .18 + this.drive * 1.5);
    _lookAt.y += this.flight * clamp(player.vy || 0, -6, 6) * .06;
    this.camera.lookAt(_lookAt);

    let targetFov = 62 + Math.min(player.speed / 6.4, 1) * 4.5;
    targetFov += this.flight * (3 + Math.min(player.speed/18,1)*4);
    targetFov += this.drive * (2.5 + Math.min(player.speed / 14, 1) * 3);
    const tracking = launch?.tracking && launch.age < 7 && !photo;
    this.launchBlend += ((tracking ? 1 : 0)-this.launchBlend) * damp(tracking ? 3.6 : 4.9, dt);
    if (this.launchBlend > .001 && launch?.site && !photo) {
      const site = launch.site;
      const t = Math.min(7, launch.age);
      const h = launchHeight(t);
      const a = this.launchBlend;
      // Frame the exhibit from the player's side. Back away as it climbs,
      // and keep looking at the tail of the smoke trail during the return.
      _dir.set(player.x-site.x,0,player.z-site.z).normalize();
      _intended.set(site.x, 2.45 + h*.12, site.z).addScaledVector(_dir, 11.3+Math.min(h*.6,9));
      _intended.x += _dir.z*2.2;
      _intended.z -= _dir.x*2.2;
      this.camera.position.lerp(_intended,a);
      _path.set(site.x,site.top*.47+h,site.z);
      _lookAt.lerp(_path,a);
      this.camera.lookAt(_lookAt);
      targetFov += a * 9;
    }
    if (photo && raised > .975 && poseView) {
      const angle = (this.photoFacing ?? player.facing) + this.photoOrbit - .56;
      _chest.set(player.x, player.y + 1.42, player.z);
      _poseDir.set(Math.sin(angle), .14 + this.photoPitch * .42, Math.cos(angle)).normalize();
      _intended.copy(_chest).addScaledVector(_poseDir, 1.85);
      const length = this.safeDistance(_chest, _intended);
      this.camera.position.copy(_chest).addScaledVector(_poseDir, length);
      this.camera.lookAt(_chest);
      targetFov = 55;
    } else if (photo && lens && raised > .975) {
      lens.getWorldPosition(this.camera.position);
      lens.getWorldQuaternion(this.camera.quaternion);
      targetFov = this.photoZoom;
    }
    this.currentFov = this.isReset ? targetFov : this.currentFov + (targetFov - this.currentFov) * damp(6.5, dt);
    if (Math.abs(this.camera.fov - this.currentFov) > .01) {
      this.camera.fov = this.currentFov;
      this.camera.updateProjectionMatrix();
    }
    this.isReset = false;
  }

  resize(width, height) {
    this.camera.aspect = width / Math.max(height, 1);
    this.camera.updateProjectionMatrix();
  }
}
