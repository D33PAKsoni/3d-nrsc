export const SPAWN = { x: 107.1, z: -25.35, yaw: -0.43 };

export class Navigation {
  constructor(buffer, air) {
    const header = new DataView(buffer);
    if (header.getUint32(0, false) !== 0x4e415631) throw new Error('Invalid navigation data.');
    this.width = header.getUint32(4, true);
    this.depth = header.getUint32(8, true);
    this.minX = header.getFloat32(12, true);
    this.minZ = header.getFloat32(16, true);
    this.cell = header.getFloat32(20, true);
    this.maxX = this.minX + this.width * this.cell;
    this.maxZ = this.minZ + this.depth * this.cell;
    const count = this.width * this.depth;
    this.heights = new Int16Array(buffer, 24, count);
    this.obstacles = new Uint8Array(buffer, 24 + count * 2, count);
    this.roofs = air ? new Uint8Array(air, 0, count) : null;
  }

  inside(x, z, margin = 0) {
    return x >= this.minX + margin && x < this.maxX - margin &&
      z >= this.minZ + margin && z < this.maxZ - margin;
  }

  index(x, z) {
    return Math.floor((z - this.minZ) / this.cell) * this.width +
      Math.floor((x - this.minX) / this.cell);
  }

  floor(x, z) {
    const u = Math.max(0, Math.min(this.width - 1.001, (x - this.minX) / this.cell - 0.5));
    const v = Math.max(0, Math.min(this.depth - 1.001, (z - this.minZ) / this.cell - 0.5));
    const row = Math.floor(v);
    const col = Math.floor(u);
    const i = row * this.width + col;
    const a = u - col;
    const b = v - row;
    return (
      (this.heights[i] * (1 - a) + this.heights[i + 1] * a) * (1 - b) +
      (this.heights[i + this.width] * (1 - a) + this.heights[i + this.width + 1] * a) * b
    ) * 0.001;
  }

  blocks(x, z, radius = 0.29) {
    if (!this.inside(x, z, radius + 0.12)) return true;
    const d = radius * Math.SQRT1_2;
    const data = this.obstacles;
    return !!(data[this.index(x,z)] || data[this.index(x+radius,z)] || data[this.index(x-radius,z)] ||
      data[this.index(x,z+radius)] || data[this.index(x,z-radius)] ||
      data[this.index(x+d,z+d)] || data[this.index(x-d,z+d)] ||
      data[this.index(x-d,z-d)] || data[this.index(x+d,z-d)]);
  }

  roofHeight(x, z) {
    if (!this.roofs || !this.inside(x, z)) return 0;
    return (this.roofs[this.index(x, z)] || 0) * 0.25;
  }

  // Flat roof decks are standable. Walls, rockets and tree crowns fail the
  // neighbourhood test, and open ground returns 0.
  deck(x, z) {
    if (!this.roofs || !this.inside(x, z, 0.4)) return 0;
    const ground = this.floor(x, z);
    const h = this.roofHeight(x, z);
    if (h < ground + 2.4) return 0;
    let agree = 0;
    let min = h;
    let max = h;
    for (let row = -1; row <= 1; row++) {
      for (let col = -1; col <= 1; col++) {
        const sx = x + col * 0.75;
        const sz = z + row * 0.75;
        if (!this.inside(sx, sz)) return 0;
        const sample = this.roofHeight(sx, sz);
        if (sample) {
          min = Math.min(min, sample);
          max = Math.max(max, sample);
        }
        if (sample && Math.abs(sample - h) <= 0.6) agree++;
      }
    }
    if (agree < 7 || max - min > 1.4) return 0;
    return h;
  }

  // Conservative terrain clearance for a flying body and its landing zone.
  airFloor(x, z) {
    if (!this.inside(x, z, .6)) return Infinity;
    const floor = this.floor(x, z);
    let top = floor;
    const center = this.index(x, z);
    for (let row = -1; row <= 1; row++) {
      const offset = center + row * this.width;
      for (let col = -1; col <= 1; col++) {
        const i = offset + col;
        const height = this.roofs?.[i] || 0;
        const mask = this.obstacles[i];
        if (height) top = Math.max(top, height * .25);
        if (mask) top = Math.max(top, mask >= 10 ? (mask - 5) * .25 : floor + mask * .68);
      }
    }
    // Use the same footprint as on foot so standing beside a plinth
    // never prevents a vertical takeoff due to a larger collision radius.
    if (top === floor && this.blocks(x,z)) top = floor + .5;
    return top;
  }

  obscures(x, y, z, flying = false) {
    if (!this.inside(x, z)) return false;
    const floor = this.floor(x, z);
    const deck = this.deck(x, z);
    if (deck && y >= deck - 0.25) return false;
    if (y < floor + 0.12) return true;
    if (flying && this.roofs && this.roofHeight(x, z) > y && y > floor + 0.2) return true;
    const obstacle = this.obstacles[this.index(x, z)];
    const ceiling = obstacle >= 10 ? (obstacle - 5) * 0.25 : floor + obstacle * 0.68;
    return obstacle > 0 && y < ceiling + 0.18;
  }
}

export function zoneAt(x, z) {
  if (x > 207) return z < -32 ? 'Concept gate' : 'Concept wing';
  if (x > 112) return 'Main complex';
  if (x > 50) return x < 84 && z > -20 ? 'Solar field' : 'Exhibit gardens';
  if (x > 27 && x < 50 && z < -29) return 'Shed row';
  if (Math.hypot(x + 19.7, z - 6.3) < 13) return 'West rocket courtyard';
  return 'West outreach';
}
