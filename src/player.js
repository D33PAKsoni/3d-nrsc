export const SPEED = { walk: 1.85, jog: 6.4, jump: 4.28 };
const GRAVITY = 14.5;
const STEP_LIMIT = 0.34;
const RADIUS = 0.29;

function moveToward(current, target, limit) {
  return current + Math.max(-limit, Math.min(limit, target - current));
}

export function angleBlend(a, b, amount) {
  return a + Math.atan2(Math.sin(b - a), Math.cos(b - a)) * amount;
}

export class Player {
  constructor(nav, spawn) {
    this.nav = nav;
    this.spawn = spawn;
    this.reset();
  }

  reset() {
    const { x, z, yaw } = this.spawn;
    this.x = x;
    this.z = z;
    this.y = this.nav.floor(x, z);
    this.vx = this.vy = this.vz = 0;
    this.facing = yaw;
    this.speed = 0;
    this.grounded = true;
    this.coyote = 0.1;
    this.jumpBuffer = this.landing = 0;
    this.airTime = 0;
    this.travel = 0;
    this.previous = {};
    this.savePose();
  }

  savePose() {
    for (const key of ['x', 'y', 'z', 'facing', 'speed', 'vy', 'travel', 'landing']) this.previous[key] = this[key];
  }

  sample(alpha, pose = {}) {
    for (const key of ['x', 'y', 'z', 'speed', 'vy', 'travel', 'landing']) {
      pose[key] = this.previous[key] + (this[key] - this.previous[key]) * alpha;
    }
    pose.facing = angleBlend(this.previous.facing, this.facing, alpha);
    pose.grounded = this.grounded;
    return pose;
  }

  tick(dt, controls, yaw) {
    this.savePose();
    const n = Math.max(1, Math.hypot(controls.x, controls.z));
    const walkSpeed = controls.jog ? SPEED.jog : SPEED.walk;
    const targetX = (Math.sin(yaw) * controls.z - Math.cos(yaw) * controls.x) * walkSpeed / n;
    const targetZ = (Math.cos(yaw) * controls.z + Math.sin(yaw) * controls.x) * walkSpeed / n;
    const active = controls.x !== 0 || controls.z !== 0;
    const a = !this.grounded ? 7.5 : active ? (controls.jog ? 15.5 : 11.5) : 16.5;
    const deltaX = targetX - this.vx;
    const deltaZ = targetZ - this.vz;
    const ratio = Math.min(1, a * dt / Math.max(1e-6, Math.hypot(deltaX, deltaZ)));
    this.vx += deltaX * ratio;
    this.vz += deltaZ * ratio;
    if (active) {
      const turnRate = controls.jog ? 10.5 : 9.5;
      this.facing = angleBlend(this.facing, Math.atan2(targetX, targetZ), 1 - Math.exp(-turnRate * dt));
    }

    this.jumpBuffer = controls.jump ? 0.135 : Math.max(0, this.jumpBuffer - dt);
    this.coyote = this.grounded ? 0.105 : Math.max(0, this.coyote - dt);
    if (this.jumpBuffer > 0 && this.coyote > 0) {
      this.vy = SPEED.jump;
      this.grounded = false;
      this.airTime = 0;
      this.coyote = this.jumpBuffer = 0;
    }

    const oldX = this.x;
    const oldZ = this.z;
    const floor = this.nav.floor(oldX, oldZ);
    const dx = this.vx * dt;
    const dz = this.vz * dt;
    const walkable = (x, z) => !this.nav.blocks(x, z, RADIUS) &&
      this.nav.floor(x, z) <= Math.max(this.y, floor) + STEP_LIMIT;
    if (walkable(this.x + dx, this.z + dz)) {
      this.x += dx;
      this.z += dz;
    } else {
      if (walkable(this.x + dx, this.z)) this.x += dx;
      else this.vx = 0;
      if (walkable(this.x, this.z + dz)) this.z += dz;
      else this.vz = 0;
    }
    const distance = Math.hypot(this.x - oldX, this.z - oldZ);
    this.speed = distance / dt;
    if (this.grounded) this.travel += distance;
    const ground = this.nav.floor(this.x, this.z);
    const slopeSnap = STEP_LIMIT;
    this.landing = moveToward(this.landing, 0, dt * 4.6);
    if (this.grounded && ground >= this.y - slopeSnap) {
      this.y = ground;
      this.vy = 0;
      return;
    }
    this.grounded = false;
    this.airTime += dt;
    this.vy -= GRAVITY * dt;
    this.y += this.vy * dt;
    if (this.y <= ground && this.vy <= 0) {
      if (this.vy < -1.65) this.landing = Math.min(1, -this.vy * 0.15);
      this.y = ground;
      this.vy = 0;
      this.grounded = true;
      this.airTime = 0;
    }
  }
}
