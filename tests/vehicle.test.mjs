import assert from 'node:assert/strict';
import { asset } from './assets.mjs';
import { test } from 'node:test';
import { Buggy, BUGGY_SPAWN } from '../site/src/buggy.js';
import { Navigation } from '../site/src/navigation.js';
import { Player } from '../site/src/player.js';

const nav = new Navigation(asset('navigation.bin'), asset('airspace.bin'));

test('the mini buggy spawns on open ground, accelerates and steers', () => {
  assert.equal(nav.blocks(BUGGY_SPAWN.x, BUGGY_SPAWN.z, 0.72), false);
  const buggy = new Buggy(nav, BUGGY_SPAWN);
  assert.equal(buggy.group.name, 'Mini buggy');
  assert.equal(buggy.wheels.length, 4);
  const origin = buggy.z;
  for (let i = 0; i < 200; i++) buggy.tick(.01, { x: 0, z: 1, jog: false });
  assert.ok(buggy.speed > 5, `expected speed above 5, got ${buggy.speed}`);
  assert.ok(buggy.z > origin + 4);
  assert.equal(nav.blocks(buggy.x, buggy.z, 0.4), false);
  const yaw = buggy.yaw;
  for (let i = 0; i < 40; i++) buggy.tick(.01, { x: 1, z: 1, jog: true });
  assert.notEqual(buggy.yaw, yaw);
  const seat = buggy.seat();
  assert.ok(Math.hypot(seat.x - buggy.x, seat.z - buggy.z) < 1);
  assert.ok(Math.abs(seat.y - buggy.y) < 1);
});

test('the buggy will not drive into a blocked building cell', () => {
  assert.equal(nav.blocks(150, -28, 0.72), false);
  assert.equal(nav.blocks(150, -16, 0.72), true);
  const buggy = new Buggy(nav, { x: 150, z: -28, yaw: 0 });
  for (let i = 0; i < 500; i++) buggy.tick(.01, { x: 0, z: 1, jog: true });
  assert.equal(nav.blocks(buggy.x, buggy.z, 0.45), false);
  assert.ok(buggy.z < -18, `expected the wall to stop the buggy, z=${buggy.z}`);
});

test('the seated player follows the buggy and can step back onto the ground', () => {
  const buggy = new Buggy(nav, BUGGY_SPAWN);
  const player = new Player(nav, { x: BUGGY_SPAWN.x, z: BUGGY_SPAWN.z + 1.2, yaw: 0 });
  assert.equal(buggy.nearby(player), true);
  player.driving = true;
  buggy.occupied = true;
  for (let i = 0; i < 80; i++) {
    buggy.tick(.01, { x: 0, z: 1, jog: false });
    player.syncVehicle(buggy, .01);
  }
  assert.ok(player.speed > 2);
  assert.equal(player.grounded, true);
  assert.equal(player.flying, false);
  const spot = buggy.exitSpot();
  assert.equal(nav.blocks(spot.x, spot.z), false);
  player.driving = false;
  player.x = spot.x;
  player.z = spot.z;
  player.y = nav.floor(spot.x, spot.z);
  assert.ok(Math.hypot(player.x - buggy.x, player.z - buggy.z) > 1);
});
