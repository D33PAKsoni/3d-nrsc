import assert from 'node:assert/strict';
import { asset } from './assets.mjs';
import { test } from 'node:test';
import { CodeReader, nearby, EXHIBITS } from '../site/src/codes.js';
import { Input } from '../site/src/input.js';
import { Navigation, SPAWN } from '../site/src/navigation.js';
import { Player } from '../site/src/player.js';

const nav = new Navigation(asset('navigation.bin'),asset('airspace.bin'));
function advance(p,steps,keys={},yaw=SPAWN.yaw) {
  for (let i=0;i<steps;i++) p.tick(.01,{x:0,z:0,...keys},yaw);
}
const code = c => (/[0-9]/.test(c)?'Digit':'Key')+c.toUpperCase();

test('code reader accepts sequential top row and keypad digits, tracks overlapping prefixes and expires', () => {
  const reader = new CodeReader();
  const feed=(s,delay=0)=>[...s].map((k,i)=>reader.push(code(k),delay+i*100)).at(-1);
  assert.equal(feed('554321'),'launch');
  assert.equal(feed('NNODRONEZONE'),'flight');
  assert.equal(feed('5431'),null);
  assert.equal(feed('54'),'typing');
  assert.equal(feed('321',3200),null);
  assert.equal([...'54321'].map((d,i)=>reader.push('Numpad'+d,5000+100*i)).at(-1),'launch');
});

test('entering the flight code never invokes reset, strafes or changes altitude, including keyboard repeat', () => {
  const actions=[],keys=[];
  const input=Object.assign(Object.create(Input.prototype),{
    started:true, photo:false, keys:new Set(), codes:new CodeReader(),
    events:{cheat:a=>actions.push(a),key:a=>keys.push(a)}
  });
  Object.defineProperty(input,'locked',{value:false});
  input.clear();
  const send=(c,down=true,repeat=false)=>input.key({code:code(c),repeat,preventDefault(){}},down);
  for(const c of 'nodronezone') {
    send(c);send(c,true,true);
    const state=input.consume();
    assert.equal(state.x,0);assert.equal(state.lift,0);
    send(c,false);
  }
  assert.deepEqual(keys,[]);assert.deepEqual(actions,['flight']);
  send('d');assert.equal(input.consume().x,1);send('d',false);
  send('r'); assert.deepEqual(keys,['KeyR']);
  input.setPhoto(true);
  for(const c of '54321')send(c);
  assert.deepEqual(actions,['flight']);
});

test('both rocket exhibits require a stationary player on the ground within five metres',()=>{
  const p = new Player(nav,SPAWN);
  assert.equal(nearby(p),-1);
  advance(p,320,{z:1});assert.equal(nearby(p),-1);
  advance(p,30);assert.equal(nearby(p),1);
  assert.ok(!nav.blocks(p.x,p.z));
  p.tick(.01,{x:0,z:0,jump:true},0);
  assert.equal(nearby(p),-1);
  const {x,z}=EXHIBITS[0];
  const west = new Player(nav,{x:x+3,z,yaw:0});
  assert.equal(nav.blocks(west.x,z),false);
  assert.equal(nearby(west),0);
  west.flying=true;assert.equal(nearby(west),-1);
});

test('flight takes off, hovers, climbs, accelerates, descends and resets on the actual map',()=>{
  const p=new Player(nav,SPAWN);
  assert.equal(p.toggleFlight(),true);
  advance(p,170);assert.ok(p.y>2&&!p.grounded);
  const hover=p.y;
  advance(p,80);assert.ok(Math.abs(hover-p.y)<.001);
  advance(p,120,{lift:1});assert.ok(p.y>hover+4);
  advance(p,130,{x:1,jog:true},0);
  assert.ok(p.speed>17 && p.x<SPAWN.x-18);
  advance(p,150);
  assert.ok(p.toggleFlight());
  advance(p,350);assert.ok(p.grounded&&!p.flying);
  assert.equal(p.y,nav.floor(p.x,p.z));
  p.toggleFlight();advance(p,20);p.reset();
  assert.equal(p.x,SPAWN.x);assert.equal(p.sample(.4).flying,false);
});

test('roof clearance protects the walkable parking area and permits overflight',()=>{
  const p=new Player(nav,{x:161,z:-26.6,yaw:0});
  assert.ok(!nav.blocks(161,0));assert.ok(nav.airFloor(161,0)>20);
  assert.ok(!new Player(nav,{x:161,z:0,yaw:0}).toggleFlight());
  assert.ok(p.toggleFlight());
  advance(p,150,{z:1},0);assert.ok(p.z<-22);
  advance(p,420,{lift:1,jog:true},0);
  advance(p,290,{z:1},0);assert.ok(p.z>-5);
  assert.equal(p.toggleFlight(),false);
  advance(p,700,{lift:-1});
  assert.equal(p.flying, false);
  assert.equal(p.onRoof, true);
  assert.ok(p.y > 18);
  assert.ok(Math.abs(p.y - nav.deck(p.x, p.z)) < .5);
});

test('a flat roof is a floor you can walk and take off from', () => {
  const p = new Player(nav, { x: 180, z: -10, yaw: 0 });
  assert.ok(nav.deck(180, -10) > 18);
  p.flying = true;
  p.grounded = false;
  p.y = 30;
  advance(p, 500, { lift: -1 });
  assert.equal(p.onRoof, true);
  assert.equal(p.grounded, true);
  assert.ok(Math.abs(p.y - nav.deck(180, -10)) < .35);
  const start = p.z;
  advance(p, 140, { z: 1 });
  assert.equal(p.onRoof, true);
  assert.ok(p.z > start + 1);
  assert.ok(p.y > 18);
  assert.equal(p.toggleFlight(), true);
  advance(p, 90);
  assert.equal(p.flying, true);
  assert.ok(p.y > p.nav.deck(p.x, p.z));
});

test('flight respects altitude limits and the campus edge, then lands with Q',()=>{
  const p=new Player(nav,SPAWN);
  p.toggleFlight();advance(p,900,{jog:true,lift:1});
  assert.equal(p.y,72);
  advance(p,980,{x:1,jog:true},0);
  assert.ok(nav.inside(p.x,p.z,.59));assert.ok(p.x<nav.minX+1);
  advance(p,1800,{lift:-1});assert.ok(!p.flying && p.grounded);
});

test('walking all the way up to the garden plinth still permits flight',()=>{
  const p=new Player(nav,SPAWN);
  advance(p,625,{z:1});
  advance(p,35);
  assert.equal(nearby(p),1);
  assert.ok(p.toggleFlight());
  advance(p,140);
  assert.ok(p.flying && p.y>2);
});
