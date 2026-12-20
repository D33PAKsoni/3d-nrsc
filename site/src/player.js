export const SPEED = { walk: 1.72, jog: 6.35, jump: 4.28 };
const GRAVITY = 14.5;
const STEP_LIMIT = 0.34;
const RADIUS = 0.29;

function moveToward(current, target, limit) {
  return current + Math.max(-limit, Math.min(limit, target - current));
}

export function angleBlend(a, b, amount) {
  return a + Math.atan2(Math.sin(b - a), Math.cos(b - a)) * amount;
}

const clamp01 = x => Math.min(1,Math.max(0,x));
export function strideAt(speed) {
  // Full gait cycle, metres per left-to-left contact. Preserve a finite
  // stride at low speeds so the feet don't chatter against a wall.
  const walking=1.12+.44*clamp01(speed/SPEED.walk);
  return walking + 2.08*clamp01((speed-SPEED.walk)/(SPEED.jog-SPEED.walk));
}

const POSE_KEYS = ['gait','turnRate','push','preload','x', 'y', 'z', 'facing', 'speed', 'vy', 'travel', 'landing', 'support', 'steer'];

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
    this.flying = this.descending = false;
    this.takeoff = 0;
    this.grounded = true;
    this.onRoof = false;
    this.driving = false;
    this.steer = 0;
    this.coyote = 0.1;
    this.jumpBuffer = this.landing = 0;
    this.airTime = 0;
    this.travel = 0;
    this.gait=.25;
    this.push=this.turnRate=this.preload=this.windup=0;
    this.turnSign=1;
    this.support = this.y;
    this.previous = {};
    this.savePose();
  }

  savePose() {
    for (const key of POSE_KEYS) this.previous[key] = this[key];
  }

  sample(alpha, pose = {}) {
    for (const key of POSE_KEYS) {
      if (key === 'facing') continue;
      pose[key] = this.previous[key] + (this[key] - this.previous[key]) * alpha;
    }
    pose.facing = angleBlend(this.previous.facing, this.facing, alpha);
    pose.grounded = this.grounded;
    pose.flying = this.flying;
    pose.onRoof = this.onRoof;
    pose.driving = this.driving;
    return pose;
  }

  clearToLand() {
    return this.nav.airFloor(this.x, this.z) <= this.nav.floor(this.x, this.z) + .03 &&
      !this.nav.blocks(this.x, this.z);
  }

  canTakeOff() {
    const deck = this.nav.deck?.(this.x, this.z) || 0;
    if (this.onRoof && deck && this.y >= deck - 0.45) return true;
    return this.clearToLand();
  }

  toggleFlight() {
    if (this.driving || this.windup > 0) return false;
    if (this.flying) {
      if (!this.clearToLand()) return false;
      this.descending = !this.descending;
      this.takeoff = 0;
    } else {
      if (!this.canTakeOff()) return false;
      this.windup=this.preload=0;
      this.flying = true;
      this.grounded = false;
      this.onRoof = false;
      this.takeoff = .61;
      this.vy = Math.max(this.vy, 1.5);
      this.jumpBuffer = this.coyote = this.landing = this.airTime = 0;
    }
    return true;
  }

  land(surface, roof) {
    this.y = surface;
    this.support = surface;
    this.vy = 0;
    this.grounded = true;
    this.flying = false;
    this.descending = false;
    this.onRoof = roof;
    this.landing = .75;
    this.vx = this.vz = this.speed = 0;
    this.airTime = 0;
  }

  fly(dt, controls, yaw) {
    const x = this.descending ? 0 : controls.x;
    const z = this.descending ? 0 : controls.z;
    const wish = Math.max(1, Math.hypot(x, z));
    const top = controls.jog ? 18 : 8;
    const alpha = 1 - Math.exp(-(x || z ? 5.5 : 9) * dt);
    this.vx += ((Math.sin(yaw) * z - Math.cos(yaw) * x) * top / wish - this.vx) * alpha;
    this.vz += ((Math.cos(yaw) * z + Math.sin(yaw) * x) * top / wish - this.vz) * alpha;
    if (x || z) this.facing = angleBlend(this.facing, yaw - Math.atan2(x, z), 1 - Math.exp(-7.2 * dt));
    const nx = this.x + this.vx * dt, nz = this.z + this.vz * dt;
    const canPass = (a, b) => this.nav.airFloor(a, b) <= this.y + .035;
    if (!this.descending && canPass(nx, this.z)) this.x = nx;
    else this.vx = 0;
    if (!this.descending && canPass(this.x, nz)) this.z = nz;
    else this.vz = 0;
    this.speed = Math.hypot(this.vx, this.vz);
    this.takeoff = Math.max(0, this.takeoff - dt);
    const lift = this.descending ? -1 : controls.lift || 0;
    const climb = lift ? lift * (controls.jog ? 10 : 5.2) : this.takeoff ? 3.6 : 0;
    this.vy += (climb - this.vy) * (1 - Math.exp(-8 * dt));
    const ground = this.nav.floor(this.x, this.z);
    const deck = this.nav.deck?.(this.x, this.z) || 0;
    if (lift < 0 && deck > ground + 2 && this.y < deck + 8) {
      const drag = Math.max(0, 1 - 3.2 * dt);
      this.vx *= drag;
      this.vz *= drag;
    }
    const rawClearance = this.nav.airFloor(this.x, this.z);
    const clearance = Number.isFinite(rawClearance) ? rawClearance : ground;
    this.y += this.vy * dt;
    if (this.y > 72) { this.y = 72; this.vy = Math.min(0, this.vy); }

    // Only a deck already under the body is a floor. The same roof seen from
    // the parking level below stays a ceiling.
    if (deck > ground + 2 && this.y >= deck - 0.2) {
      if (this.y <= deck) {
        this.y = deck;
        if (lift < 0 && this.vy <= 0.25) this.land(deck, true);
        else this.vy = Math.max(0, this.vy);
      }
      this.support = deck;
      return;
    }

    const blocked = clearance > ground + .03;
    const minimum = blocked ? clearance + .24 : ground;
    if (this.y <= minimum) {
      this.y = minimum;
      this.vy = Math.max(0, this.vy);
      if (lift < 0 && !blocked && this.clearToLand()) this.land(ground, false);
    }
    this.support = ground;
  }

  syncVehicle(buggy, dt) {
    this.savePose();
    const seat = buggy.seat();
    const dx = seat.x - this.x;
    const dz = seat.z - this.z;
    this.x = seat.x;
    this.y = seat.y;
    this.z = seat.z;
    this.facing = seat.yaw;
    this.vx = buggy.speed * Math.sin(buggy.yaw);
    this.vz = buggy.speed * Math.cos(buggy.yaw);
    this.vy = 0;
    this.speed = Math.abs(buggy.speed);
    this.steer = buggy.wheelSteer;
    this.turnRate=this.push=this.preload=this.windup=this.jumpBuffer=0;
    this.grounded = true;
    this.flying = false;
    this.onRoof = false;
    this.descending = false;
    this.support = this.nav.floor(buggy.x, buggy.z);
    this.travel += Math.hypot(dx, dz);
    this.landing = moveToward(this.landing, 0, dt * 4.6);
  }

  tick(dt, controls, yaw) {
    this.savePose();
    if (this.driving) return;
    if (this.flying) return this.fly(dt, controls, yaw);
    const n = Math.max(1, Math.hypot(controls.x, controls.z));
    const walkSpeed = controls.jog ? SPEED.jog : SPEED.walk;
    const targetX = (Math.sin(yaw) * controls.z - Math.cos(yaw) * controls.x) * walkSpeed / n;
    const targetZ = (Math.cos(yaw) * controls.z + Math.sin(yaw) * controls.x) * walkSpeed / n;
    const active = controls.x !== 0 || controls.z !== 0;
    const oldFacing=this.facing, oldSpeed=this.speed;
    if(active) {
      const desired=Math.atan2(targetX,targetZ);
      let error=Math.atan2(Math.sin(desired-this.facing),Math.cos(desired-this.facing));
      // Keep an exact reversal on the same side throughout the pivot.
      if(Math.abs(error)>Math.PI-.025) error=this.turnSign*Math.abs(error);
      else if(Math.abs(error)>.06) this.turnSign=Math.sign(error);
      const cap=this.grounded ? 9.2-2.7*clamp01(this.speed/SPEED.jog) : 4.8;
      const angularStep=error*(1-Math.exp(-14*dt));
      this.facing+=Math.max(-cap*dt,Math.min(cap*dt,angularStep));
    }
    const alignment=active ? (Math.sin(this.facing)*targetX+Math.cos(this.facing)*targetZ)/walkSpeed : 1;
    const reversal=active && this.vx*targetX+this.vz*targetZ<0;
    const drive=this.grounded?clamp01((alignment+.09)/.95):1;
    const dxWish=targetX*drive-this.vx, dzWish=targetZ*drive-this.vz;
    // Bank through curves, brake before reversing and keep momentum in a jump.
    const acceleration=!this.grounded ? (active ? 4.6 : 1.3) :
      !active ? 10.4+this.speed*1.15 : reversal ? 20.5 :
      alignment<.75 ? 16.5 : controls.jog ? 10.2 : this.speed>SPEED.walk ? 13.5 : 8.7;
    const ratio=Math.min(1,acceleration*dt/Math.max(1e-6,Math.hypot(dxWish,dzWish)));
    this.vx+=dxWish*ratio;
    this.vz+=dzWish*ratio;

    this.jumpBuffer=controls.jump ? .135 : Math.max(0,this.jumpBuffer-dt);
    this.coyote=this.grounded ? .105 : Math.max(0,this.coyote-dt);
    if(this.jumpBuffer>0 && this.coyote>0 && !this.windup) {
      this.windup=this.grounded ? .08 : dt;
      this.coyote=this.jumpBuffer=0;
    }
    if(this.windup>0) {
      this.windup=Math.max(0,this.windup-dt);
      this.preload=Math.sin(Math.PI*.72*(1-this.windup/.08));
      if(this.windup<1e-6) {
        this.windup=this.coyote=0;
        this.vy=SPEED.jump;
        this.grounded=false;
        this.airTime=0;
      }
    } else this.preload=moveToward(this.preload,0,dt*15);

    const oldX = this.x;
    const oldZ = this.z;
    const floorHere = this.onRoof ? (this.nav.deck?.(oldX, oldZ) || this.y) : this.nav.floor(oldX, oldZ);
    const dx = this.vx * dt;
    const dz = this.vz * dt;
    const surfaceAt = (x, z) => this.onRoof ? (this.nav.deck?.(x, z) || 0) : this.nav.floor(x, z);
    const walkable = (x, z) => {
      if (this.onRoof) {
        if (!this.nav.inside(x, z, RADIUS)) return false;
        const deck = surfaceAt(x, z);
        return deck > 0 && deck <= Math.max(this.y, floorHere) + STEP_LIMIT && deck >= this.y - STEP_LIMIT;
      }
      if(this.vehicle && this.y<this.vehicle.y+1.32 && this.vehicle.contains(x,z,RADIUS)) {
        // Allow walking out if landing close to a parked vehicle.
        if(!this.vehicle.contains(oldX,oldZ,RADIUS) ||
          Math.hypot(x-this.vehicle.x,z-this.vehicle.z)<=Math.hypot(oldX-this.vehicle.x,oldZ-this.vehicle.z)) return false;
      }
      return !this.nav.blocks(x, z, RADIUS) &&
        this.nav.floor(x, z) <= Math.max(this.y, floorHere) + STEP_LIMIT;
    };
    const blocked=!walkable(this.x+dx,this.z+dz);
    if (!blocked) {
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
    if(this.grounded) {
      this.travel+=distance;
      if(blocked && active && this.speed>.25 &&
        (this.vx===0 && Math.abs(targetX)>.1 || this.vz===0 && Math.abs(targetZ)>.1)) {
        // Face along a wall instead of running diagonally into it.
        this.facing=angleBlend(oldFacing,Math.atan2(this.vx,this.vz),1-Math.exp(-10*dt));
      }
      const turn=this.facing-oldFacing;
      const pivot=Math.abs(turn)*.155*(1-clamp01(this.speed/1.35));
      this.gait+=distance/strideAt(this.speed)+pivot;
    }
    const blend=1-Math.exp(-13*dt);
    this.turnRate+=((this.facing-oldFacing)/dt-this.turnRate)*blend;
    this.push+=((this.grounded ? Math.max(-14,Math.min(12,(this.speed-oldSpeed)/dt)) : 0)-this.push)*blend;
    const deck = this.onRoof ? (this.nav.deck?.(this.x, this.z) || 0) : 0;
    const ground = deck || this.nav.floor(this.x, this.z);
    if (this.onRoof && !deck) {
      this.onRoof = false;
      this.grounded = false;
    }
    const slopeSnap = STEP_LIMIT;
    this.landing = moveToward(this.landing, 0, dt * 4.6);
    if (this.grounded && ground >= this.y - slopeSnap) {
      this.y = ground;
      this.support = ground;
      this.vy = 0;
      this.onRoof = !!deck;
      return;
    }
    this.grounded = false;
    this.airTime += dt;
    this.vy -= GRAVITY * dt;
    this.y += this.vy * dt;
    if (this.y <= ground && this.vy <= 0) {
      if (this.vy < -1.65) {
        this.landing = Math.min(1, -this.vy * 0.15);
        // Complete the aerial half-step at the next heel strike.
        this.gait=Math.floor(this.gait*2+1)*.5;
        this.previous.gait=this.gait;
      }
      this.y = ground;
      this.support = ground;
      this.vy = 0;
      this.grounded = true;
      this.onRoof = !!deck;
      this.airTime = 0;
    } else this.support = this.onRoof ? (deck || this.support) : this.nav.floor(this.x, this.z);
  }
}
