import { Group } from '../vendor/three.module.js';
import { angleBlend } from './player.js';
import { buildBuggy, WHEEL_RADIUS, BASE, TRACK } from './roadster.js';

const clamp=(x,lo,hi)=>Math.min(hi,Math.max(lo,x));
export const BUGGY_SPAWN = { x: 110.4, z: -21.2, yaw: 0.15 };

export class Buggy {
  constructor(nav, spawn = BUGGY_SPAWN) {
    this.nav = nav;
    this.spawn = spawn;
    this.group = new Group();
    this.group.name = 'Mini buggy';
    this.wheels = [];
    this.front = [];
    buildBuggy(this);
    this.reset();
  }

  reset() {
    this.x = this.spawn.x;
    this.z = this.spawn.z;
    this.y = this.nav.floor(this.x, this.z);
    this.yaw = this.spawn.yaw;
    this.speed = 0;
    this.wheelSpin = 0;
    this.wheelSteer = 0;
    this.occupied = false;
    this.braking=false;
    this.roll=this.pitch=this.heave=0;
    this.rollV=this.pitchV=this.heaveV=0;
    this.heights=new Float32Array(4);
    this.suspension(.01,0,0,true);
    this.save();
    this.present(1);
  }

  save() {
    const p=this.previous??={heights:new Float32Array(4)};
    p.x=this.x;p.y=this.y;p.z=this.z;p.yaw=this.yaw;
    p.spin=this.wheelSpin;p.steer=this.wheelSteer;
    p.pitch=this.pitch;p.roll=this.roll;p.heave=this.heave;
    p.heights.set(this.heights);
  }

  seat() {
    const s = Math.sin(this.yaw);
    const c = Math.cos(this.yaw);
    const lz = -.208;
    return {
      x: this.x + lz * s,
      y: this.y + .155 + this.heave,
      z: this.z + lz * c,
      yaw: this.yaw
    };
  }

  nearby(player) {
    if (!player || player.windup>0 || player.driving || player.flying || !player.grounded) return false;
    return Math.hypot(player.x - this.x, player.z - this.z) < 2.6 && Math.abs(player.y - this.y) < 1.5;
  }

  exitSpot() {
    const s = Math.sin(this.yaw);
    const c = Math.cos(this.yaw);
    const options = [[c, -s], [-c, s], [-s, -c], [s, c]];
    for (const dist of [1.35, 1.85, 2.35]) {
      for (const [rx, rz] of options) {
        const x = this.x + rx * dist;
        const z = this.z + rz * dist;
        if (dist<1.6 && Math.abs(rx*s+rz*c)>.5) continue;
        if (this.nav.inside(x,z,.4) && !this.nav.blocks(x,z,.29) &&
            Math.abs(this.nav.floor(x,z)-this.y)<.42) return {x,z};
      }
    }
    return null;
  }

  contains(x,z,r) {
    const c=Math.cos(this.yaw),s=Math.sin(this.yaw);
    const dx=x-this.x,dz=z-this.z;
    return Math.abs(dx*c-dz*s)<.74+r && Math.abs(dx*s+dz*c)<1.19+r;
  }

  fits(x,z,y,yaw=this.yaw) {
    if(!this.nav.inside(x,z,.76)) return false;
    const sx=Math.sin(yaw),sz=Math.cos(yaw);
    for(const offset of [-.66,0,.66]) {
      const a=x+sx*offset,b=z+sz*offset;
      if(this.nav.blocks(a,b,.735)) return false;
      const h=this.nav.floor(a,b);
      if(h>y+.35 || h<y-.48) return false;
    }
    return true;
  }

  suspension(dt,accel,corner,instant=false) {
    const c=Math.cos(this.yaw),s=Math.sin(this.yaw),h=this.heights;
    for(let i=0;i<4;i++) {
      const v=this.wheels[i].parent.position;
      const road=this.nav.floor(this.x+v.x*c+v.z*s,this.z-v.x*s+v.z*c);
      h[i]=clamp(road-this.y,-.26,.26);
    }
    const spring=(key,target)=>{
      const velocity=key+'V';
      if(instant) {this[key]=target;this[velocity]=0;return;}
      this[velocity]+=((target-this[key])*264-23*this[velocity])*dt;
      this[key]+=this[velocity]*dt;
    };
    spring('pitch',clamp((h[2]+h[3]-h[0]-h[1])/(2*BASE)-accel*.0035,-.19,.19));
    spring('roll',clamp((h[0]+h[2]-h[1]-h[3])/(2*TRACK)+corner*.005,-.175,.175));
    spring('heave',(h[0]+h[1]+h[2]+h[3])*.25);
  }

  park() {
    this.occupied=false;
    this.speed=this.wheelSteer=0;
    this.braking=false;
    this.suspension(.01,0,0,true);
    this.save();
    this.present();
  }

  tick(dt, controls) {
    this.save();
    const oldSpeed=this.speed;
    const throttle = controls.z || 0;
    const steerInput = controls.x || 0;
    const boost = controls.jog ? 1 : 0;
    const forward = throttle >= 0;
    const top = throttle === 0 ? 0 : forward ? 9.4 + boost * 5.2 : -3.6;
    const delta = top - this.speed;
    const braking = throttle !== 0 && Math.sign(throttle) !== Math.sign(this.speed || throttle);
    const rate = !throttle ? 5.5 : braking ? 14 : 7.2;
    const step = Math.min(Math.abs(delta), rate * dt);
    this.speed += Math.sign(delta || 1) * (delta === 0 ? 0 : step);
    if (!throttle && Math.abs(this.speed) < 0.05) this.speed = 0;

    // Bicycle model with speed-sensitive steering. Reverse naturally changes
    // the yaw rate, while the front wheels still point where the driver steers.
    const aim=-steerInput*.51/(1+.016*this.speed**2);
    this.wheelSteer+=(aim-this.wheelSteer)*(1-Math.exp(-10*dt));
    const yawRate=this.speed*Math.tan(this.wheelSteer)/BASE;
    const mid=this.yaw+yawRate*dt*.5;
    const nextYaw=this.yaw+yawRate*dt;
    const dx=Math.sin(mid)*this.speed*dt, dz=Math.cos(mid)*this.speed*dt;
    if(this.fits(this.x+dx,this.z+dz,this.y,nextYaw)) {
      this.yaw=nextYaw;
      this.x+=dx;this.z+=dz;
      this.wheelSpin+=this.speed*dt/WHEEL_RADIUS;
    } else this.speed=0;
    this.braking=braking || (Math.abs(oldSpeed)>.5 && Math.abs(this.speed)<Math.abs(oldSpeed)-.04);
    this.y=this.nav.floor(this.x,this.z);
    this.suspension(dt,clamp((this.speed-oldSpeed)/dt,-16,10),this.speed*yawRate);
  }

  present(alpha = 1) {
    const p = this.previous || this;
    const blend = this.occupied ? alpha : 1;
    const x = p.x + (this.x - p.x) * blend;
    const y = p.y + (this.y - p.y) * blend;
    const z = p.z + (this.z - p.z) * blend;
    const yaw = angleBlend(p.yaw, this.yaw, blend);
    const spin = p.spin + (this.wheelSpin - p.spin) * blend;
    const steer = p.steer + (this.wheelSteer - p.steer) * blend;
    this.group.position.set(x, y, z);
    this.group.rotation.y = yaw;
    const mix=key=>p[key]+(this[key]-p[key])*blend;
    this.body.rotation.set(mix('pitch'),0,mix('roll'));
    this.body.position.y=mix('heave');
    for(let i=0;i<4;i++) {
      const wheel=this.wheels[i],hub=wheel.parent;
      wheel.rotation.x=spin;
      hub.position.y=WHEEL_RADIUS+p.heights[i]+(this.heights[i]-p.heights[i])*blend;
      // Inner wheel describes a smaller radius (Ackermann steering).
      if(i<2) hub.rotation.y=Math.atan2(BASE*Math.tan(steer),BASE-hub.position.x*Math.tan(steer));
    }
    this.helm.rotation.z=steer*1.4;
  }

  setLights(night, neon) {
    this.head.emissiveIntensity = 0.28 + night * 0.85 + neon * 1.15;
    this.tail.emissiveIntensity = (this.braking ? 3.2 : .35) + night*.7 + neon*.45;
  }
}
