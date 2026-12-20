// Cheats share the regular gameplay keyboard. Consume only valid prefixes,
// leaving normal actions alone as soon as a character breaks the sequence.
const commands = new Map([['54321', 'launch'], ['nodronezone', 'flight']]);
export class CodeReader {
  constructor() { this.clear(); }
  clear() { this.prefix = ''; this.last = -Infinity; }
  push(code, now) {
    if (/^(Shift|CapsLock)/.test(code)) return null;
    if (now - this.last > 2500) this.clear();
    this.last = now;
    const match = /^(?:Key|Digit|Numpad)([A-Z0-9])$/.exec(code);
    if (!match) { this.clear(); return null; }
    this.prefix += match[1].toLowerCase();
    while (this.prefix) {
      for (const [sequence, action] of commands) {
        if (sequence === this.prefix) { this.clear(); return action; }
        if (sequence.startsWith(this.prefix)) return 'typing';
      }
      this.prefix = this.prefix.slice(1);
    }
    return null;
  }
}

export const EXHIBITS = [
  { name: 'West courtyard', x: -19.70, z: 6.30, bottom: 1.18, top: 12.88 },
  { name: 'Exhibit gardens', x: 102.50, z: -16.45, bottom: 1.18, top: 10.65 }
];
export const launchRange = 5;
export function nearby(player) {
  if (!player.grounded || player.windup > 0 || player.driving || player.flying || player.speed > .18) return -1;
  return EXHIBITS.findIndex(site => Math.hypot(player.x - site.x, player.z - site.z) <= launchRange);
}
