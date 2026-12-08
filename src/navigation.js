export const SPAWN = { x: 107.1, z: -25.35, yaw: -0.43 };

export class Navigation {
  static async load(url) {
    const response = await fetch(url);
    if (!response.ok) throw new Error('The campus navigation data could not be loaded.');
    return new Navigation(await response.arrayBuffer());
  }

  constructor(buffer) {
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
    const diagonal = radius * Math.SQRT1_2;
    for (const [u, v] of [
      [0, 0], [radius, 0], [-radius, 0], [0, radius], [0, -radius],
      [diagonal, diagonal], [diagonal, -diagonal], [-diagonal, diagonal], [-diagonal, -diagonal]
    ]) {
      if (this.obstacles[this.index(x + u, z + v)] > 0) return true;
    }
    return false;
  }

  obscures(x, y, z) {
    if (!this.inside(x, z)) return false;
    const floor = this.floor(x, z);
    if (y < floor + 0.12) return true;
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
