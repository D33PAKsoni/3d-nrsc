import {
  AdditiveBlending, Color, BoxGeometry, CanvasTexture, InstancedMesh, MeshBasicMaterial,
  Object3D, PlaneGeometry, PointLight, Sprite, SpriteMaterial
} from 'three';

function falloff(halo) {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const ctx = c.getContext('2d'), g = ctx.createRadialGradient(64, 64, 0, 64, 64, 64);
  for (const [t, a] of (halo ? [[0, .98], [.05, .63], [.21, .13], [.48, .035], [1, 0]] : [[0, .78], [.22, .60], [.52, .26], [.8, .07], [1, 0]]))
    g.addColorStop(t, 'rgba(255,255,255,' + a + ')');
  ctx.fillStyle = g; ctx.fillRect(0, 0, 128, 128);
  return new CanvasTexture(c);
}

export class Streetlights {
  constructor(scene, heads, nav) {
    this.heads = heads;
    this.ice = new Color(0x28efff);
    this.pink = new Color(0xff269a);
    this.amber = new Color(0xffcf92);
    this.tint = new Color();
    const tmp = new Object3D();
    this.lenses = new MeshBasicMaterial({ color: 0x999d91, toneMapped: false });
    const panels = this.panels = new InstancedMesh(new BoxGeometry(1, 1, 1), this.lenses, heads.length);
    this.spill = new MeshBasicMaterial({
      color: 0xffce8e, map: falloff(false), transparent: true,
      depthWrite: false, blending: AdditiveBlending, polygonOffset: true, polygonOffsetFactor: -1
    });
    const pools = new InstancedMesh(new PlaneGeometry(1, 1).rotateX(-Math.PI / 2), this.spill, heads.length);
    pools.renderOrder = 1;
    this.halo = new SpriteMaterial({ map: falloff(true), color: 0xffdb9c, blending: AdditiveBlending, depthWrite: false, transparent: true });
    this.halos = [];
    heads.forEach(([x, y, z, w, d], i) => {
      panels.setColorAt(i,this.tint);
      pools.setColorAt(i,this.tint);
      tmp.position.set(x, y, z); tmp.scale.set(w, .025, d); tmp.updateMatrix(); panels.setMatrixAt(i, tmp.matrix);
      const floor = nav.floor(x, z);
      tmp.position.set(x, floor + .025, z); tmp.scale.set((y - floor) * 1.62, 1, (y - floor) * 1.56); tmp.updateMatrix(); pools.setMatrixAt(i, tmp.matrix);
      const glow = new Sprite(this.halo.clone()); glow.position.set(x, y - .045, z); glow.scale.setScalar(1.84); glow.renderOrder = 5;
      this.halos.push(glow); scene.add(glow);
    });
    scene.add(panels, pools);
    this.pools = pools;
    this.dynamic = Array.from({ length: 3 }, () => {
      const light = new PointLight(0xffcf92, 0, 16, 2); scene.add(light); return light;
    });
    this._topIdx = new Int32Array(3);
    this._topDist = new Float64Array(3);
  }

  update(amount, player, wet, fogAmount = 0, neon = 0) {
    if (this.lastNeon !== neon) {
      this.lastNeon = neon;
      for (let i=0;i<this.heads.length;i++) {
        const tint = i%2 ? this.pink : this.ice;
        this.tint.set(0xffffff).lerp(tint,neon);
        this.panels.setColorAt(i,this.tint);
        this.pools.setColorAt(i,this.tint);
        this.halos[i].material.color.copy(this.amber).lerp(tint,neon);
      }
      this.panels.instanceColor.needsUpdate = this.pools.instanceColor.needsUpdate = true;
      this.spill.color.set(0xffce8e).lerp(this.tint.set(0xffffff),neon);
    }
    this.lenses.color.setRGB(.33 + amount * 2.2, .34 + amount * 1.35, .29 + amount * .56);
    // In fog, streetlights cast a wider, softer atmospheric halo.
    const haloScale = 1.84 + 1.47*neon + fogAmount * 1.35;
    this.halo.opacity = amount * (.84 + fogAmount * .12);
    this.spill.opacity = amount * (.18 + .13 * wet + .2 * neon);
    const active = amount > .025;
    this.pools.visible = active;
    for (let i = 0; i < this.halos.length; i++) {
      this.halos[i].visible = active;
      this.halos[i].material.opacity = this.halo.opacity;
      if (active) this.halos[i].scale.setScalar(haloScale);
    }
    if (!active) {
      for (let i = 0; i < this.dynamic.length; i++) this.dynamic[i].intensity = 0;
      return;
    }
    // Allocation-free O(N) top-3 nearest lamp lookup.
    const topIdx = this._topIdx;
    const topDist = this._topDist;
    topDist[0] = topDist[1] = topDist[2] = Infinity;
    topIdx[0] = topIdx[1] = topIdx[2] = 0;
    const px = player.x, pz = player.z;
    for (let i = 0; i < this.heads.length; i++) {
      const h = this.heads[i];
      const dx = h[0] - px, dz = h[2] - pz;
      const d2 = dx * dx + dz * dz;
      if (d2 < topDist[2]) {
        if (d2 < topDist[0]) {
          topDist[2] = topDist[1]; topIdx[2] = topIdx[1];
          topDist[1] = topDist[0]; topIdx[1] = topIdx[0];
          topDist[0] = d2; topIdx[0] = i;
        } else if (d2 < topDist[1]) {
          topDist[2] = topDist[1]; topIdx[2] = topIdx[1];
          topDist[1] = d2; topIdx[1] = i;
        } else {
          topDist[2] = d2; topIdx[2] = i;
        }
      }
    }
    for (let i = 0; i < this.dynamic.length; i++) {
      const lamp = this.dynamic[i];
      const [x, y, z] = this.heads[topIdx[i]];
      lamp.position.set(x, y - .12, z);
      lamp.color.copy(this.amber).lerp(topIdx[i]%2 ? this.pink : this.ice,neon);
      lamp.intensity = amount * (120 + neon * 150) * Math.max(0, 1 - Math.max(0, Math.sqrt(topDist[i]) - 17) / 15);
    }
  }
}
