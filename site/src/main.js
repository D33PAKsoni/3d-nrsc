import { Sound } from './sound.js';
import { Exhibits } from './exhibits.js';
import { nearby, EXHIBITS } from './codes.js';
import {
  ACESFilmicToneMapping, CanvasTexture, Color, Mesh, MeshBasicMaterial, PCFSoftShadowMap,
  PlaneGeometry, Scene, SRGBColorSpace, WebGLRenderer
} from 'three';
import { loadCore } from './stream.js';
import { Avatar } from './avatar.js';
import { FollowCamera } from './camera.js';
import { Campus } from './campus.js';
import { Input } from './input.js';
import { HOURS, Lighting } from './lighting.js';
import { Navigation, SPAWN, zoneAt } from './navigation.js';
import { Player } from './player.js';
import { Buggy, BUGGY_SPAWN } from './buggy.js';
import { FogMist, Rain, WetRoads } from './weather.js';

const $ = id => document.getElementById(id);
const sound = new Sound();
const scene = new Scene();
scene.background = new Color(0xc8dceb);

const QUALITY = {
  performance: { scale: 0.78, ratio: 1, shadowEvery: 2 },
  balanced: { scale: 1, ratio: 1, shadowEvery: 1 },
  high: { scale: 1, ratio: 1.5, shadowEvery: 1 }
};

let exhibits, renderer, player, camera, avatar, campus, lighting, wetRoads, rain, fogMist, nav, contact, input, buggy;
let quality = 'balanced';
let time = 'afternoon', previousTime = 'afternoon';
let weather = 'clear';
let active = false;
let photo = false;
let capturePending = false;
let poseView = false;
let last = 0;
let frameNumber = 0;
let pixelBudget = 1;
let frameAverage = 1 / 60;
let sinceResize = 0;
let reflectionExclusions;
let settledFrames = 0;
let accumulator = 0;
let pendingJump = false;
let toastTimer;
let lastFlight = false;
let landingCue = '';
let wasGrounded = true;
let wasLanding = 0;
const silent = { x:0, z:0, jump:false, jog:false, lift:0, interact:false };

function notify(message) {
  const status = $('status');
  status.textContent = message;
  status.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { status.hidden = true; }, 2650);
}

function settings() {
  if (!active || photo) return;
  document.body.classList.remove('hide-hud');
  const panel = $('conditions');
  panel.hidden = !panel.hidden;
  if (!panel.hidden) input.clear();
  if (!panel.hidden && input.locked) document.exitPointerLock();
  if (panel.hidden) renderer.domElement.focus();
  $('settings-button').setAttribute('aria-expanded', String(!panel.hidden));
}

function changeConditions(nextTime, nextWeather) {
  if (time === nextTime && weather === nextWeather) return;
  const becomingRain = nextWeather === 'rain' && weather !== 'rain';
  if (time !== 'gta') previousTime = time;
  time = nextTime;
  $('quick-time').textContent = HOURS[time].name;
  document.body.classList.toggle('neon',time === 'gta');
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
  if (becomingRain && wetRoads) wetRoads.deferFrames = 3;
}

function setPhoto(value) {
  if (!active || photo === value) return;
  photo = value;
  if (value) exhibits.tracking = false;
  else capturePending = false;
  poseView = false;
  $('pose-view').setAttribute('aria-pressed', 'false');
  input.setPhoto(value);
  camera.setPhoto(value);
  if(value && player.driving) camera.photoFacing=player.facing;
  if (value) {
    player.vx = player.vz = 0;
    player.speed = 0;
    if (player.flying) { player.takeoff = 0; player.vy = 0; player.descending = false; }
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
  document.body.classList.remove('hide-hud');
  player.driving = false;
  document.body.classList.remove('driving');
  player.reset();
  buggy?.reset();
  camera.reset(SPAWN);
  exhibits.reset();
  sound.stopLaunch();
  lastFlight = false;
  updateHUD();
  accumulator = 0;
  pendingJump = false;
  avatar.resetStride();
  input.clear();
  renderer.domElement.focus();
  notify('Returned to the exhibit gardens');
}

function resize() {
  const width = Math.max(1,window.innerWidth);
  const height = Math.max(1,window.innerHeight);
  const profile = QUALITY[quality];
  const cap = quality === 'performance' ? 1260000 : quality === 'high' ? 5500000 : 2650000;
  const scale = Math.min(window.devicePixelRatio || 1, profile.ratio, Math.sqrt(cap/(width*height))) * profile.scale * pixelBudget;
  renderer.setDrawingBufferSize(width,height,scale);
  camera.resize(width, height);
  wetRoads?.resize(width, height, quality);
  if(!active && lighting && input) renderer.render(scene,camera.camera);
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

function enterBuggy() {
  if (photo || player.flying || !player.grounded || player.driving) return;
  player.driving = true;
  buggy.occupied = true;
  player.syncVehicle(buggy,0);
  player.savePose();
  pendingJump=false;
  avatar.resetStride();
  camera.orbitHold=0;
  player.vx = player.vz = player.vy = 0;
  document.body.classList.add('driving');
  sound.cue('engine');
  notify('Electric buggy · WASD to drive, Shift to boost, E to step out');
  updateHUD();
}

function leaveBuggy() {
  const spot = buggy.exitSpot();
  if(!spot) return notify("Drive to an open area to step out");
  player.driving = false;
  buggy.park();
  avatar.resetStride();
  player.steer=0;
  player.x = spot.x;
  player.z = spot.z;
  player.y = nav.floor(spot.x, spot.z);
  player.support = player.y;
  player.vx = player.vz = player.speed = 0;
  player.grounded = true;
  player.onRoof = false;
  player.savePose();
  document.body.classList.remove('driving');
  sound.cue('clunk');
  updateHUD();
}

function cheat(action) {
  if (!active || photo) return;
  if (player.driving) {
    notify(action === 'launch' ? 'Step out of the buggy before the launch' : 'Step out of the buggy before flying');
    return;
  }
  if (action === 'launch') {
    const before = exhibits.active;
    notify(exhibits.start(player));
    if(before < 0 && exhibits.active >= 0) sound.cue('launch');
  } else {
    if (!player.toggleFlight()) {
      notify(player.flying ? 'Move above open ground to land' : 'Move into an open area to take off');
      return;
    }
    exhibits.tracking = false;
    pendingJump = false;
    if(!player.descending) sound.cue('flight');
    notify(player.descending ? 'Landing' : 'Flight enabled · Space to rise, Q to descend');
  }
  updateHUD();
}

function updateHUD() {
  const flying = player.flying;
  if (lastFlight && !flying) notify('Landed · Flight off');
  lastFlight = flying;
  document.body.classList.toggle('airborne',flying);
  const index = nearby(player);
  const ready = index >= 0 && exhibits.active < 0;
  const hud = $('action-info');
  const buggyNear = buggy && buggy.nearby(player);
  hud.hidden = !(flying || ready || exhibits.active >= 0 || player.driving || player.onRoof || buggyNear);
  let cue = '';
  if (player.driving) {
    cue = 'Buggy  ·  ' + Math.round(Math.abs(buggy.speed)*3.6) + ' km/h  ·  E to step out';
  } else if (flying) {
    const above = Math.max(0,player.y-nav.floor(player.x,player.z));
    const roofBelow = (nav.deck?.(player.x, player.z) || 0) > 0;
    cue = (player.descending ? 'Landing' : 'Flight') + '  ·  ' + above.toFixed(1) + ' m' +
      (player.clearToLand() || roofBelow ? '  ·  Q to land' : '  ·  Find a roof or open ground');
  } else if (player.onRoof) {
    cue = 'On the roof  ·  Walk the deck  ·  Flight code to leave';
  } else if (buggyNear) {
    cue = 'Electric buggy  ·  Press E to drive';
  } else if (exhibits.active >= 0) {
    const seconds = exhibits.age;
    cue = seconds < 1.65 ? 'Ignition  ·  T−' + (1.65-seconds).toFixed(1) :
      seconds < 7 ? 'Liftoff  ·  T+' + (seconds-1.65).toFixed(1) :
      'Exhibit returns in ' + Math.ceil(12-seconds) + ' s';
  } else if (ready) cue = 'Rocket nearby  ·  Type 54321 to launch';
  if (cue !== landingCue) { hud.textContent = cue; landingCue = cue; }
  const { x, z } = player;
  const zone = zoneAt(x, z);
  if ($('zone').textContent !== zone) $('zone').textContent = zone;
  const pin = $('pin');
  pin.style.left = `${100 * (x - nav.minX) / (nav.maxX - nav.minX)}%`;
  pin.style.top = `${100 * (z - nav.minZ) / (nav.maxZ - nav.minZ)}%`;
  pin.style.transform = `translate(-50%,-50%) rotate(${Math.PI - camera.yaw}rad)`;
  const marker = $('buggy-pin');
  if (marker && buggy) {
    marker.style.left = `${100 * (buggy.x - nav.minX) / (nav.maxX - nav.minX)}%`;
    marker.style.top = `${100 * (buggy.z - nav.minZ) / (nav.maxZ - nav.minZ)}%`;
  }
}

const pose = {};
function tick(now) {
  requestAnimationFrame(tick);
  if (!active) return;
  const elapsed = Math.max(.001, (now - (last || now - 16)) / 1000);
  // Clamp frame delta to avoid large multi-substep bursts that look like stutters.
  const dt = Math.min(.08, elapsed);
  frameAverage += (Math.min(elapsed, .1) - frameAverage) * .047;
  // Hysteresis and long resize intervals avoid oscillation on refresh-rate boundaries.
  sinceResize += dt;
  settledFrames = player.speed < .05 ? settledFrames+1 : 0;
  if (quality === 'balanced' && frameNumber>52 && !photo && sinceResize>2.8 && exhibits.active < 0) {
    const slow = frameAverage > .026 && (settledFrames>20 || frameAverage>.032);
    const budget = slow ? Math.max(.68,pixelBudget-.105) :
      (frameAverage<.018 && settledFrames>90 && sinceResize>7) ? Math.min(1,pixelBudget+.06) : pixelBudget;
    if(Math.abs(budget-pixelBudget)>.005) { pixelBudget=budget; sinceResize=0; resize(); }
  }
  last = now;
  const controls = input.consume();
  camera.input(controls, photo, dt,player);
  if (controls.x || controls.z || controls.jump || Math.abs(controls.lookX)+Math.abs(controls.lookY)>5) exhibits.tracking = false;
  pendingJump ||= controls.jump;
  if (controls.interact && !photo) {
    if (player.driving) leaveBuggy();
    else if (buggy.nearby(player)) enterBuggy();
  }
  accumulator += dt;
  const step = 1 / 100;
  const motion = photo ? silent : controls;
  while (accumulator >= step) {
    motion.jump = pendingJump && !photo && !player.driving;
    pendingJump = false;
    if (player.driving) {
      buggy.tick(step, motion);
      player.syncVehicle(buggy, step);
    } else player.tick(step, motion, camera.yaw);
    accumulator -= step;
  }
  if (wasGrounded && !player.grounded && !player.flying && !player.driving && player.vy > 1) sound.cue('jump');
  if (player.landing > .45 && wasLanding < .15) sound.cue('land');
  wasGrounded = player.grounded;
  wasLanding = player.landing;
  player.sample(accumulator / step, pose);
  buggy.present(player.driving ? accumulator / step : 1);
  const framing = camera.framing(pose.facing);
  pose.mount=pose.driving ? buggy.body : null;
  avatar.update(pose, dt, photo, framing);
  if (avatar.step !== -1 && !photo && !pose.flying && !pose.driving) sound.step(pose.speed, lighting.rain);
  sound.ambience({ rain: lighting.rain, flying: pose.flying, driving: !!pose.driving, speed: pose.driving ? buggy.speed : pose.speed });
  buggy.setLights(lighting.night, lighting.neon);
  camera.update(pose, photo, dt, avatar.lens, avatar.photoAmount, poseView && !capturePending, exhibits);
  exhibits.update(dt,camera.camera,quality);
  if(photo && $('capture').disabled !== (avatar.photoAmount < .975)) $('capture').disabled = avatar.photoAmount < .975;
  const ground = pose.onRoof ? pose.support : nav.floor(pose.x, pose.z);
  contact.position.set(pose.x, ground + .018, pose.z);
  contact.visible = !pose.driving && pose.y - ground < 2.7;
  contact.material.opacity = .74 * Math.exp(-1.85 * Math.abs(pose.y - ground));
  lighting.update(dt, pose);
  rain.update(dt, lighting.rain, camera.camera, pose, quality, lighting.night);
  fogMist.update(dt, lighting.fogAmount, pose, scene.fog.color, quality);
  campus.update(camera.camera, pose, quality);
  if(frameNumber>2) campus.stream.update(pose,quality,now);
  const resting = pose.speed < .01 && pose.grounded && !photo && exhibits.active<0 && settledFrames>25;
  const shadowInterval = resting && quality !== 'high' ? 4 : QUALITY[quality].shadowEvery;
  renderer.shadowMap.needsUpdate = renderer.shadowMap.needsUpdate || capturePending || frameNumber % shadowInterval === 0;
  if (capturePending) wetRoads.ready = false;
  wetRoads.update(camera.camera, pose, lighting.wet, scene.fog.color, lighting.elapsed, quality, reflectionExclusions, lighting.rain);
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
  $('sound').onchange = () => {
    sound.toggle();
    $('sound').checked = sound.enabled;
    renderer.domElement.focus();
  };
  $('settings-button').onclick = settings;
  $('settings-button').setAttribute('aria-expanded', 'false');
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
    if (next) { changeConditions(next, weather); renderer.domElement.focus(); }
  };
  $('weather').onclick = event => {
    const next = event.target.closest('[data-weather]')?.dataset.weather;
    if (next) { changeConditions(time, next); renderer.domElement.focus(); }
  };
  $('quality').onchange = event => {
    quality = event.target.value;
    pixelBudget = 1; settledFrames = sinceResize = 0;
    lighting.quality(quality);
    renderer.domElement.focus();
    resize();
    renderer.shadowMap.needsUpdate = true;
  };
  window.addEventListener('resize', resize);
  document.addEventListener('visibilitychange', () => { last = 0; accumulator = 0; pendingJump = false; input.clear(); });
  input = new Input(renderer.domElement, {
    cheat,
    lock: locked => {
      $('look-prompt').hidden = locked || !active || photo;
      if (locked && !$('conditions').hidden) settings();
    },
    key: code => {
      if (code === 'Tab') settings();
      if (code === 'KeyG') changeConditions(time === 'gta' ? previousTime : 'gta', weather);
      if (code === 'Escape' && !photo && !$('conditions').hidden) settings();
      if (code === 'KeyH' && !photo) document.body.classList.toggle('hide-hud');
      if (code === 'KeyF') setPhoto(!photo);
      if (code === 'KeyC') takePhoto();
      if (code === 'KeyR') reset();
      if (code === 'Escape' && photo) setPhoto(false);
    }
  });
  $('enter-neon').onclick = () => { changeConditions('gta',weather); $('enter').click(); };
  $('enter').onclick = () => {
    sound.unlock();
    document.body.classList.remove('intro');
    $('loading').hidden = true;
    active = input.started = true;
    // Load future prop metadata only once gameplay begins.
    import('./scenery.js').then(({scenery})=>{
      for(const spec of scenery) campus.stream.addProp(spec);
    }).catch(e=>console.warn('Optional scenery could not load',e));
    renderer.domElement.focus();
    input.lock();
    $('look-prompt').hidden = input.locked;
  };
}

const nextPaint=()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
function stage(title,amount,detail='') {
  $('progress').value=amount;
  $('load-text').textContent=title;
  $('meter').textContent=detail || Math.floor(amount)+'%';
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
    stage('Downloading the campus',5);
    const core=await loadCore((bytes,size)=>{
      const progress=5+72*bytes/size;
      stage('Downloading the campus', progress, (bytes/1e6).toFixed(1)+' / '+(size/1e6).toFixed(1)+' MB');
    });
    const {campus:level,explorer:model}=core;
    nav = new Navigation(core.navigation,core.airspace);
    stage('Preparing the character and gardens',80);
    await nextPaint();
    player = new Player(nav, SPAWN);
    camera = new FollowCamera(nav, SPAWN);
    campus = Campus.load(level,renderer,nav,core);
    avatar = new Avatar(model.scene, nav);
    scene.add(campus.root, avatar.root);
    contact = contactShadow();
    stage("Setting up daylight",88);
    await nextPaint();
    lighting = Lighting.load(scene,renderer,campus,nav,core);
    exhibits = new Exhibits(scene, level, lighting);
    buggy = new Buggy(nav, BUGGY_SPAWN);
    player.vehicle=buggy;
    scene.add(buggy.group);
    wetRoads = new WetRoads(renderer, scene, campus.roads, campus.neon);
    rain = new Rain(scene, nav);
    rain.streaks.visible = rain.rings.visible = false;
    fogMist = new FogMist(scene, nav);
    reflectionExclusions = [rain.streaks, rain.rings, fogMist.group, contact];
    bindEvents();
    camera.update(player, false, .016);
    avatar.update(player, .016, false);
    campus.update(camera.camera, player, quality);
    lighting.update(1.0, player);
    const mark = document.createElement('span');
    mark.id = 'buggy-pin';
    mark.className = 'buggy-dot';
    mark.title = 'Electric buggy';
    $('minimap').append(mark);
    EXHIBITS.forEach(site => {
      const dot = document.createElement('span');
      dot.className = 'site-dot';
      dot.title = site.name;
      dot.style.left = 100*(site.x-nav.minX)/(nav.maxX-nav.minX)+'%';
      dot.style.top = 100*(site.z-nav.minZ)/(nav.maxZ-nav.minZ)+'%';
      $('minimap').append(dot);
    });
    updateHUD();
    stage('Drawing the first view',96);
    await nextPaint();
    resize();
    await nextPaint();
    performance.mark('campus-ready');
    $('loading').classList.add('ready');
    $('loadbar').hidden=true;
    $('load-text').textContent = 'Explore the campus in third person.';
    $('enter').hidden = $('enter-neon').hidden = false;
    requestAnimationFrame(tick);

    if (new URLSearchParams(location.search).has('diagnostics')) {
      window.nrsc = {
        player, camera, avatar, exhibits, campus, lighting, wetRoads, fogMist, nav, scene, renderer, buggy,
        get f() { return frameNumber; }, get photo() { return photo; }, get weather() { return weather; },
        get time() { return time; }
      };
    }
  } catch (error) {
    console.error(error);
    $('load-text').textContent = `The campus could not open. ${error.message}`;
    $('loadbar').hidden=true;
    $('retry').hidden=false;
    $('retry').onclick=()=>location.reload();
  }
}

start();
