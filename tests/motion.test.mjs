import assert from 'node:assert/strict';
import {test} from 'node:test';
import {Avatar} from '../site/src/avatar.js';
import {Player} from '../site/src/player.js';
import {Buggy} from '../site/src/buggy.js';
import {WHEEL_RADIUS} from '../site/src/roadster.js';
import {Vector3} from '../site/vendor/three.module.js';
import {rig} from './rig.mjs';

const flat={floor:()=>0,blocks:()=>false,inside:()=>true};
const spawn={x:0,z:0,yaw:0};
const move={x:0,z:1};
const rest={x:0,z:0};
const pos=(a,name)=>a.bones[name].getWorldPosition(new Vector3());

for(const jog of [false,true]) test((jog?'sprint':'walk')+' keeps the stance ankle planted on the shipped rig',()=>{
  const a=new Avatar(rig(),flat),p=new Player(flat,spawn);
  const contacts=[];
  let anchor=null,drift=0,n=0;
  for(let i=0;i<430;i++) {
    p.tick(.01,{...move,jog},0);
    a.update(p,.01,false);
    if(i<130) continue;
    if(a.step>=0) contacts.push(a.step);
    if(a.phase>(jog ? .066 : .15) && a.phase<(jog ? .133 : .33)) {
      const ankle=pos(a,'LeftFoot');
      anchor??=ankle;
      drift=Math.max(drift,anchor.distanceTo(ankle));
      n++;
    } else anchor=null;
  }
  assert.ok(n>8 && drift<.006,'mid-stance drift in metres: '+drift);
  assert.ok(contacts.length>=5 && contacts.every((item,i)=>!i || item!==contacts[i-1]));
  for(let i=0;i<145;i++) {p.tick(.01,rest,0);a.update(p,.01,false);}
  assert.equal(p.speed,0);
  for(const name of ['LeftFoot','RightFoot'])
    assert.ok(Math.abs(pos(a,name).y-a.ankle)<.001);
});

test('pivot, jump anticipation, takeoff, landing and selfie have finite poses',()=>{
  const a=new Avatar(rig(),flat),p=new Player(flat,spawn);
  let maxWindup=0,air=0,land=0,turn=0,oldYaw=0;
  for(let i=0;i<320;i++) {
    p.tick(.01,{x:0,z:i<105?-1:0,jump:i===75},0);
    a.update(p,.01,i>=220,{facing:0,yawOffset:.18,pitch:0});
    maxWindup=Math.max(maxWindup,p.preload);
    turn=Math.max(turn,Math.abs(p.facing-oldYaw));
    oldYaw=p.facing;
    air+=Number(!p.grounded);
    land=Math.max(land,a.compression);
    a.root.updateMatrixWorld(true);
    for(const bone of Object.values(a.bones)) assert.ok(bone.matrixWorld.elements.every(Number.isFinite));
  }
  assert.ok(maxWindup>.85 && air>45 && land>.2);
  assert.ok(turn<.093 && Math.abs(Math.abs(p.facing)-Math.PI)<.01);
  assert.ok(a.phone.visible && a.photoAmount>.995);
});
test('steering follows the control in reverse and suspension tracks all four wheels',()=>{
  const nav={...flat,floor:(x,z)=>.09*x-.03*z};
  for(const direction of [1,-1]) {
    const b=new Buggy(nav,spawn);
    b.occupied=true;
    for(let i=0;i<88;i++) b.tick(.01,{x:1,z:direction});
    b.present(1);
    assert.ok(b.yaw*direction<0);
    assert.ok(b.front[0].rotation.y<0 && b.front[1].rotation.y<b.front[0].rotation.y);
    assert.ok(Math.abs(b.roll)>.01);
    for(const wheel of b.wheels) {
      const p=wheel.getWorldPosition(new Vector3());
      assert.ok(Math.abs(p.y-WHEEL_RADIUS-nav.floor(p.x,p.z))<1e-5);
    }
    b.tick(.01,{x:0,z:-direction});
    assert.ok(b.braking);
    b.park();
    assert.equal(b.speed,0);
    assert.equal(b.wheelSteer,0);
  }
});
test('driver stays with the chassis and both hands follow the wheel while cornering',()=>{
  const b=new Buggy(flat,spawn);
  const a=new Avatar(rig(),flat),p=new Player(flat,spawn);
  p.driving=b.occupied=true;
  const pose={mount:b.body};
  for(let i=0;i<85;i++) {
    b.tick(.01,{x:i>45?-1:1,z:1});
    p.syncVehicle(b,.01);
    b.present(.75);
    a.update(p.sample(.75,pose),.01,false);
    for(const [name,side] of [['LeftHand',1],['RightHand',-1]]) {
      const wrist=b.helm.worldToLocal(pos(a,name));
      assert.ok(wrist.distanceTo(new Vector3(side*.206,.015,-.068))<.015);
    }
  }
  a.update(pose,.08,true,{yawOffset:0,pitch:.1});
  assert.ok(a.phone.visible);
});
test('a pedestrian cannot walk through the parked buggy',()=>{
  const p=new Player(flat,{...spawn,z:-3});
  p.vehicle=new Buggy(flat,spawn);
  for(let i=0;i<250;i++) p.tick(.01,move,0);
  assert.ok(p.z<-1.45 && p.vehicle.nearby(p));
});
