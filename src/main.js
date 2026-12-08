import {
  ACESFilmicToneMapping, CanvasTexture, Color, Mesh, MeshBasicMaterial, PCFSoftShadowMap,
  PlaneGeometry, Scene, SRGBColorSpace, WebGLRenderer
} from 'three';
import { GLTFLoader } from '../vendor/loaders/GLTFLoader.js';
import { Avatar } from './avatar.js';
import { FollowCamera } from './camera.js';
import { Campus } from './campus.js';
import { Input } from './input.js';
import { HOURS, Lighting } from './lighting.js';
import { Navigation, SPAWN, zoneAt } from './navigation.js';
import { Player } from './player.js';
import { FogMist, Rain, WetRoads } from './weather.js';

const $ = id => document.getElementById(id);
const scene = new Scene();
scene.background = new Color(0xc8dceb);

const QUALITY = {
  performance: { scale: 0.80, ratio: 1, shadowEvery: 1 },
  balanced: { scale: 1, ratio: 1, shadowEvery: 1 },
  high: { scale: 1, ratio: 1.5, shadowEvery: 1 }
};

let renderer, player, camera, avatar, campus, lighting, wetRoads, rain, fogMist, nav, contact, input;
let quality = 'balanced';
let time = 'afternoon';
let weather = 'clear';
let active = false;
let photo = false;
let capturePending = false;
let poseView = false;
let last = 0;
let frameNumber = 0;
let pixelBudget = 1;
let frameAverage = 1 / 60;
let smoothDt = 1 / 60;
let settledFrames = 0;
let accumulator = 0;
let pendingJump = false;
let toastTimer;

function notify(message) {
  const status = $('status');
  status.textContent = message;
  status.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { status.hidden = true; }, 2650);
}

function settings() {
  const panel = $('conditions');
  panel.hidden = !panel.hidden;
  $('settings-button').setAttribute('aria-expanded', String(!panel.hidden));
}

function changeConditions(nextTime, nextWeather) {
  if (time === nextTime && weather === nextWeather) return;
  time = nextTime;
  weather = nextWeather;
  $('condition-title').textContent = HOURS[time].name;
  $('clock').textContent = HOURS[time].clock;
  for (const button of document.querySelectorAll('[data-time]')) {
    button.setAttribute('aria-pressed', String(button.dataset.time === time));
  }
  for (const button of document.querySelectorAll('[data-weather]')) {
    button.setAttribute('aria-pressed', String(button.dataset.weather === weather));
  }
  lighting.conditions(time, weather);
}

function setPhoto(value) {
  if (!active || photo === value) return;
  photo = value;
  poseView = false;
  $('pose-view').setAttribute('aria-pressed', 'false');
  input.setPhoto(value);
  camera.setPhoto(value);
  if (value) {
    player.vx = player.vz = 0;
    player.speed = 0;
  }
  $('photo').setAttribute('aria-pressed', String(value));
  $('photo-controls').hidden = !value;
  $('photo-guides').hidden = !value;
  document.body.classList.toggle('selfie', value);
  $('look-prompt').hidden = value || input.locked;
  renderer.domElement.focus();
}

function takePhoto() {
  if (!photo || capturePending || avatar.photoAmount < .975) return;
  capturePending = true;
}

function savePhoto() {
  capturePending = false;
  const flash = $('flash');
  flash.classList.add('firing');
  setTimeout(() => flash.classList.remove('firing'), 65);
  renderer.domElement.toBlob(blob => {
    if (!blob) {
      notify('The camera could not capture this frame.');
      return;
    }
    const link = document.createElement('a');
    link.href = URL.createObjectURL(blob);
    link.download = `NRSC-selfie-${new Date().toISOString().replace(/[:.]/g, '-')}.png`;
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(link.href), 3000);
    notify('Selfie saved as PNG');
  }, 'image/png');
}

function reset() {
  if (!active) return;
  setPhoto(false);
  player.reset();
  accumulator = 0;
  pendingJump = false;
  avatar.resetStride();
  camera.reset(SPAWN);
  input.clear();
  renderer.domElement.focus();
  notify('Returned to the exhibit gardens');
}

function resize() {
  const width = window.innerWidth;
  const height = window.innerHeight;
  const profile = QUALITY[quality];
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, profile.ratio) * profile.scale * pixelBudget);
  renderer.setSize(width, height);
  camera.resize(width, height);
  wetRoads?.resize(width, height, quality);
}

function contactShadow() {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 64;
  const ctx = canvas.getContext('2d');
  const gradient = ctx.createRadialGradient(32, 32, 2, 32, 32, 31);
  gradient.addColorStop(0, 'rgba(0,0,0,0.58)');
  gradient.addColorStop(.38, 'rgba(0,0,0,0.26)');
  gradient.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, 64, 64);
  const mesh = new Mesh(new PlaneGeometry(1.12, 1.12),
    new MeshBasicMaterial({
      map: new CanvasTexture(canvas), transparent: true, depthWrite: false,
      polygonOffset: true, polygonOffsetFactor: -2, color: 0x1c2922, opacity: .76
    }));
  mesh.rotation.x = -Math.PI / 2;
  scene.add(mesh);
  return mesh;
}

function updateHUD() {
  const { x, z } = player;
  const zone = zoneAt(x, z);
  if ($('zone').textContent !== zone) $('zone').textContent = zone;
  const pin = $('pin');
  pin.style.left = `${100 * (x - nav.minX) / (nav.maxX - nav.minX)}%`;
  pin.style.top = `${100 * (z - nav.minZ) / (nav.maxZ - nav.minZ)}%`;
  pin.style.transform = `translate(-50%,-50%) rotate(${Math.PI - camera.yaw}rad)`;
}

const pose = {};
function tick(now) {
  requestAnimationFrame(tick);
  if (!active) return;
  const elapsed = Math.max(.001, (now - (last || now - 16)) / 1000);
  // Clamp frame delta to avoid large multi-substep bursts that look like stutters.
  const dt = Math.min(.04, elapsed);
  smoothDt += (dt - smoothDt) * .25;
  frameAverage += (Math.min(elapsed, .12) - frameAverage) * .055;
  // Only adjust dynamic pixel budget when character is idle so walking never hitches on canvas resize.
  if (quality === 'balanced' && player.speed < .05 && ++settledFrames >= 120) {
    settledFrames = 0;
    const budget = frameAverage > .034 ? Math.max(.72, pixelBudget - .08) :
      frameAverage < .018 ? Math.min(1, pixelBudget + .05) : pixelBudget;
    if (Math.abs(budget - pixelBudget) > .01) { pixelBudget = budget; resize(); }
  }
  last = now;
  const controls = input.consume();
  camera.input(controls, photo);
  pendingJump ||= controls.jump;
  accumulator += dt;
  const step = 1 / 100;
  const motion = photo ? { x: 0, z: 0, jump: false, jog: false } : controls;
  while (accumulator >= step) {
    motion.jump = pendingJump && !photo;
    pendingJump = false;
    player.tick(step, motion, camera.yaw);
    accumulator -= step;
  }
  player.sample(accumulator / step, pose);
  const framing = camera.framing(pose.facing);
  avatar.update(pose, smoothDt, photo, framing);
  camera.update(pose, photo, smoothDt, avatar.lens, avatar.photoAmount, poseView && !capturePending);
  $('capture').disabled = photo && avatar.photoAmount < .975;
  const ground = nav.floor(pose.x, pose.z);
  contact.position.set(pose.x, ground + .018, pose.z);
  contact.material.opacity = .74 - Math.min(.58, Math.abs(pose.y - ground) * 1.10);
  lighting.update(dt, pose);
  rain.update(dt, lighting.rain, camera.camera, pose, quality, lighting.night);
  fogMist.update(dt, lighting.fogAmount, pose, scene.fog.color, quality);
  campus.update(camera.camera, pose, quality);
  renderer.shadowMap.needsUpdate = frameNumber % QUALITY[quality].shadowEvery === 0;
  if (capturePending) wetRoads.ready = false;
  wetRoads.update(camera.camera, pose, lighting.wet, scene.fog.color, lighting.elapsed, quality, [rain.streaks, rain.rings, fogMist.group, contact], lighting.rain);
  if (capturePending) {
    const width = window.innerWidth, height = window.innerHeight;
    const original = renderer.getPixelRatio();
    const longest = Math.max(width, height);
    const scale = Math.min(3072, Math.max(1920, longest * original)) / longest;
    try {
      renderer.setDrawingBufferSize(Math.round(width * scale), Math.round(height * scale), 1);
      renderer.render(scene, camera.camera);
      savePhoto();
    } finally {
      renderer.setDrawingBufferSize(width, height, original);
    }
  } else renderer.render(scene, camera.camera);
  if (frameNumber % 4 === 0) updateHUD();
  frameNumber++;
}

function bindEvents() {
  $('settings-button').onclick = settings;
  $('settings-button').setAttribute('aria-expanded', 'true');
  $('photo').onclick = () => setPhoto(!photo);
  $('exit-photo').onclick = () => setPhoto(false);
  $('capture').onclick = takePhoto;
  $('pose-view').onclick = () => {
    poseView = !poseView;
    $('pose-view').setAttribute('aria-pressed', String(poseView));
  };
  $('return').onclick = reset;
  $('times').onclick = event => {
    const next = event.target.closest('[data-time]')?.dataset.time;
    if (next) changeConditions(next, weather);
  };
  $('weather').onclick = event => {
    const next = event.target.closest('[data-weather]')?.dataset.weather;
    if (next) changeConditions(time, next);
  };
  $('quality').onchange = event => {
    quality = event.target.value;
    pixelBudget = 1; settledFrames = 0;
    lighting.quality(quality);
    resize();
    renderer.shadowMap.needsUpdate = true;
  };
  window.addEventListener('resize', resize);
  document.addEventListener('visibilitychange', () => { last = 0; accumulator = 0; smoothDt = 1 / 60; input.clear(); });
  input = new Input(renderer.domElement, {
    lock: locked => { $('look-prompt').hidden = locked || !active || photo; },
    key: code => {
      if (code === 'KeyF') setPhoto(!photo);
      if (code === 'KeyC') takePhoto();
      if (code === 'KeyR') reset();
      if (code === 'Escape' && photo) setPhoto(false);
    }
  });
  $('enter').onclick = () => {
    $('loading').hidden = true;
    active = input.started = true;
    renderer.domElement.focus();
    input.lock();
    $('look-prompt').hidden = input.locked;
  };
}

async function start() {
  try {
    const canvas = document.createElement('canvas');
    const context = canvas.getContext('webgl2', { antialias: true, powerPreference: 'high-performance', alpha: false });
    if (!context) throw new Error('WebGL 2 is required. Open the game in an up-to-date browser with graphics acceleration enabled.');
    renderer = new WebGLRenderer({ canvas, context, antialias: true, alpha: false });
    renderer.domElement.tabIndex = 0;
    renderer.domElement.setAttribute('aria-label', 'Campus game view');
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = PCFSoftShadowMap;
    renderer.shadowMap.autoUpdate = false;
    renderer.shadowMap.needsUpdate = true;
    renderer.toneMapping = ACESFilmicToneMapping;
    renderer.outputColorSpace = SRGBColorSpace;
    $('viewport').appendChild(renderer.domElement);
    $('progress').value = 12;
    const gltf = new GLTFLoader();
    const [[level, model], navigation] = await Promise.all([
      Promise.all([
        gltf.loadAsync('assets/campus.glb', event => {
          if (event.total) $('progress').value = Math.min(68, 12 + event.loaded / event.total * 56);
        }),
        gltf.loadAsync('assets/field-explorer.glb')
      ]),
      Navigation.load('assets/navigation.bin')
    ]);
    $('load-text').textContent = 'Preparing lighting and character…';
    $('progress').value = 78;
    nav = navigation;
    player = new Player(nav, SPAWN);
    camera = new FollowCamera(nav, SPAWN);
    campus = await Campus.load(level, renderer);
    avatar = new Avatar(model.scene, nav);
    scene.add(campus.root, avatar.root);
    contact = contactShadow();
    lighting = await Lighting.load(scene, renderer, campus, nav);
    wetRoads = new WetRoads(renderer, scene, campus.roads);
    rain = new Rain(scene, nav);
    fogMist = new FogMist(scene, nav);
    resize();
    bindEvents();
    camera.update(player, false, .016);
    avatar.update(player, .016, false);
    campus.update(camera.camera, player, quality);
    lighting.update(1.0, player);
    updateHUD();
    renderer.render(scene, camera.camera);
    $('progress').hidden = true;
    $('load-text').textContent = 'Explore the campus in third person.';
    $('enter').hidden = false;
    requestAnimationFrame(tick);

    if (new URLSearchParams(location.search).has('diagnostics')) {
      window.nrsc = {
        player, camera, avatar, campus, lighting, wetRoads, fogMist, nav, scene, renderer,
        get f() { return frameNumber; }, get photo() { return photo; }, get weather() { return weather; },
        get time() { return time; }
      };
    }
  } catch (error) {
    console.error(error);
    $('load-text').textContent = `The campus could not open. ${error.message}`;
    $('progress').hidden = true;
  }
}

start();
