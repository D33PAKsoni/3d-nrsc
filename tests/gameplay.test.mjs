import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { Navigation, SPAWN } from '../src/navigation.js';
import { Player, SPEED } from '../src/player.js';

const file = readFileSync(new URL('../assets/navigation.bin', import.meta.url));
const nav = new Navigation(file.buffer.slice(file.byteOffset, file.byteOffset + file.byteLength));
const move = (x = 0, z = 0, jog = false, jump = false) => ({ x, z, jog, jump });
const dt = .01;

test('the real campus starts on a public road; building cores, sheds and gate block movement', () => {
  assert.equal(nav.blocks(SPAWN.x, SPAWN.z), false);
  assert.ok(nav.floor(SPAWN.x, SPAWN.z) > -.1);
  for (const [x, z] of [[138, 0], [220, 0], [32, -35], [38, -35], [44.5, -35], [230.4, -42.33]]) {
    assert.equal(nav.blocks(x, z), true, `Expected a blocker at ${x}, ${z}`);
  }
  assert.equal(nav.blocks(-55, 0), true);
  assert.equal(nav.blocks(-21, -24), false);
  assert.equal(nav.blocks(161, -28), false);
  assert.ok(nav.floor(161, -28) < -1.35);
});

const flat = { floor: () => 0, blocks: () => false };
test('camera-relative movement accelerates, normalizes diagonals and brakes', () => {
  const character = new Player(flat, { x: 0, z: 0, yaw: 0 });
  character.tick(dt, move(1, 1), 0);
  assert.ok(character.speed < SPEED.walk);
  for (let i = 0; i < 200; i++) character.tick(dt, move(1, 1), 0);
  assert.ok(Math.abs(character.speed - SPEED.walk) < .01);
  assert.ok(character.x < -2 && character.z > 2);
  for (let i = 0; i < 45; i++) character.tick(dt, move(), 0);
  assert.equal(character.speed, 0);
});

test('space causes one jump, gravity returns the avatar to the floor, and jog is faster', () => {
  const character = new Player(flat, { x: 0, z: 0, yaw: 0 });
  let height = 0;
  for (let i = 0; i < 130; i++) {
    character.tick(dt, move(0, 1, true, i === 25), 0);
    height = Math.max(height, character.y);
  }
  assert.ok(height > .50 && height < .79);
  assert.ok(character.grounded);
  assert.equal(character.y, 0);
  assert.ok(character.speed > SPEED.walk);
  assert.ok(SPEED.jog >= 6.0, `Expected faster running speed, got ${SPEED.jog}`);
});

test('character can walk through the underground stilt parking of the main building complex', () => {
  const character = new Player(nav, { x: 161, z: -26.6, yaw: 0 });
  const ticks = Math.round(58 / (SPEED.jog * dt));
  for (let i = 0; i < ticks; i++) character.tick(dt, move(0, 1, true, false), 0);
  assert.ok(character.z > 25, `Expected character to pass through B1 underground, stopped at z=${character.z}`);
  assert.ok(character.y < -1.35, `Expected stilt parking elevation, got y=${character.y}`);
  assert.equal(nav.blocks(character.x, character.z), false);
});

test('road seam hole at x=112 is bridged and narrow passage #3 is walkable', () => {
  for (const x of [111.8, 112.0, 112.2, 112.4, 112.6]) {
    assert.ok(nav.floor(x, 0) > -0.1, `Road hole detected at x=${x}: y=${nav.floor(x, 0)}`);
  }
  assert.equal(nav.blocks(19.5, -1.8), false, 'Expected narrow passage #3 to be walkable');
});

test('substep interpolation advances at constant speed across uneven display intervals', () => {
  const player = new Player(flat, { x: 0, z: 0, yaw: 0 });
  const input = move(0, 1);
  for (let i = 0; i < 100; i++) player.tick(dt, input, 0);
  let accumulator = 0, last = player.sample(0).z;
  for (const elapsed of [.014, .018, .007, .028, .011, .019, .032, .008, .004]) {
    accumulator += elapsed;
    while (accumulator >= dt) { player.tick(dt, input, 0); accumulator -= dt; }
    const pose = player.sample(accumulator / dt);
    assert.ok(Math.abs(pose.z - last - SPEED.walk * elapsed) < 1e-9);
    last = pose.z;
  }
});

test('gait distance stops at collision and resets on returning to spawn', () => {
  const player = new Player({ floor: () => 0, blocks: (_x, z) => z > .8 }, { x: 0, z: 0, yaw: 0 });
  for (let i = 0; i < 100; i++) player.tick(dt, move(0, 1), 0);
  const blocked = player.travel;
  for (let i = 0; i < 50; i++) player.tick(dt, move(0, 1), 0);
  assert.equal(player.travel, blocked);
  assert.ok(Math.abs(player.travel - player.z) < 1e-8);
  player.reset();
  assert.equal(player.sample(.5).travel, 0);
});

test('walking down a low kerb maintains foot contact', () => {
  const player = new Player({ blocks: () => false, floor: (x, z) => z < .5 ? .15 : 0 }, { x: 0, z: 0, yaw: 0 });
  for (let i = 0; i < 100; i++) { player.tick(dt, move(0, 1), 0); assert.ok(player.grounded); }
  assert.equal(player.y, 0);
});
