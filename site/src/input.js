import { CodeReader } from './codes.js';
const movement = new Set([
  'KeyW', 'KeyA', 'KeyS', 'KeyD', 'ArrowUp', 'ArrowLeft', 'ArrowDown', 'ArrowRight',
  'Space', 'KeyE', 'KeyQ', 'ShiftLeft', 'ShiftRight'
]);

export class Input {
  constructor(canvas, events) {
    this.canvas = canvas;
    this.events = events;
    this.keys = new Set();
    this.codes = new CodeReader();
    this.lookX = 0;
    this.lookY = 0;
    this.zoom = 0;
    this.jump = false;
    this.interact = false;
    this.dragging = false;
    this.started = false;
    this.photo = false;
    document.addEventListener('keydown', event => this.key(event, true));
    document.addEventListener('keyup', event => this.key(event, false));
    window.addEventListener('blur', () => this.clear());
    document.addEventListener('visibilitychange', () => { if (document.hidden) this.clear(); });
    document.addEventListener('pointerlockchange', () => {
      if (!this.locked) this.clear();
      events.lock(this.locked);
    });
    document.addEventListener('pointerlockerror', () => events.lock(false));
    document.addEventListener('mousemove', event => {
      if (this.started && (this.locked || this.dragging)) {
        this.lookX += event.movementX ?? 0;
        this.lookY += event.movementY ?? 0;
      }
    });
    canvas.addEventListener('pointerdown', event => {
      if (!this.started || event.button !== 0) return;
      this.dragging = true;
      this.dragX = event.clientX;
      this.dragY = event.clientY;
      if (!this.photo && !this.locked) this.lock();
    });
    // Pointer events supply deltas in browsers that omit movementX during a drag.
    canvas.addEventListener('pointermove', event => {
      if (!this.dragging || this.locked) return;
      if (event.movementX === undefined) this.lookX += event.clientX - this.dragX;
      if (event.movementY === undefined) this.lookY += event.clientY - this.dragY;
      this.dragX = event.clientX;
      this.dragY = event.clientY;
    });
    window.addEventListener('pointerup', () => { this.dragging = false; });
    canvas.addEventListener('wheel', event => {
      if (!this.started) return;
      event.preventDefault();
      this.zoom += Math.sign(event.deltaY);
    }, { passive: false });
  }

  get locked() {
    return document.pointerLockElement === this.canvas;
  }

  lock() {
    if (!this.canvas.requestPointerLock) return;
    try {
      const promise = this.canvas.requestPointerLock();
      promise?.catch(() => this.events.lock(false));
    } catch {
      this.events.lock(false);
    }
  }

  setPhoto(active) {
    this.clear();
    this.photo = active;
    if (active && this.locked) document.exitPointerLock();
  }

  clear() {
    this.keys.clear();
    this.codes.clear();
    this.zoom = 0;
    this.jump = false;
    this.interact = false;
    this.dragging = false;
    this.lookX = this.lookY = 0;
  }

  key(event, down) {
    if (!this.started) return;
    const { code } = event;
    if (!down) { this.keys.delete(code); return; }
    if (event.ctrlKey || event.metaKey || event.altKey || event.isComposing ||
        event.target?.closest?.('input:not([type=checkbox]),textarea,[contenteditable=true]')) {
      this.codes.clear();
      return;
    }
    if (!this.locked && event.target?.closest?.('select,button,summary,input') &&
        ['Space','Enter','ArrowUp','ArrowDown','ArrowLeft','ArrowRight'].includes(code)) return;
    if (event.repeat) { if (movement.has(code)) event.preventDefault(); return; }
    if (!this.photo) {
      if (code === 'Tab') event.preventDefault();
      const action = this.codes.push(code, performance.now());
      if (action) {
        event.preventDefault();
        if (action !== 'typing') this.events.cheat(action);
        return;
      }
    }
    if (movement.has(code)) {
      event.preventDefault();
      this.keys.add(code);
      if (code === 'Space') this.jump = true;
      if (code === 'KeyE') this.interact = true;
    } else this.events.key(code);
  }

  consume() {
    const pressed = (a, b) => Number(this.keys.has(a) || this.keys.has(b));
    const state = {
      x: pressed('KeyD', 'ArrowRight') - pressed('KeyA', 'ArrowLeft'),
      z: pressed('KeyW', 'ArrowUp') - pressed('KeyS', 'ArrowDown'),
      lift: pressed('Space', 'KeyE') - Number(this.keys.has('KeyQ')),
      jog: this.keys.has('ShiftLeft') || this.keys.has('ShiftRight'),
      jump: this.jump, interact: this.interact, lookX: this.lookX, lookY: this.lookY, zoom: this.zoom
    };
    this.jump = false;
    this.interact = false;
    this.lookX = this.lookY = this.zoom = 0;
    return state;
  }
}
