import {takeDownloads, download} from './early.js';
import { GLTFLoader } from '../vendor/loaders/GLTFLoader.js';
import { Texture, Group } from 'three';
import { packs } from './packs.js';

const loader = new GLTFLoader();
export async function texture(name,raw) {
  const data=raw || await download(name,null,'low');
  const url=URL.createObjectURL(new Blob([data],{type:'image/webp'}));
  const image=new Image();
  try {
    image.src=url;
    await image.decode();
    const tex=new Texture(image);
    tex.needsUpdate=true;
    return tex;
  } finally { URL.revokeObjectURL(url); }
}
export async function loadCore(progress) {
  const entries=await Promise.all(takeDownloads(progress).map(async ([name,task])=>{
    const data=await task;
    if(packs[name].url.endsWith('.webp')) return [name,await texture(name,data)];
    return [name, name==='campus'||name==='explorer' ? await loader.parseAsync(data,'') : data];
  }));
  return Object.fromEntries(entries);
}

// One outstanding low-priority request. Re-rank after each install so movement
// across the map never leaves a long queue of irrelevant scenery behind.
export class DetailStream {
  constructor(root) {
    this.root=root;
    this.jobs=[];
    this.resident=new Map();
    this.nextScan=0;
  }
  register(name,points,radius,install,source) {
    this.jobs.push({name,points,radius,install,source,retryAfter:0});
  }
  addProp(spec) {
    const {x,y,z,yaw,scale,radius}=spec;
    this.register(spec.id,[spec],radius,model=>{
      const group=new Group();
      group.position.set(x,y,z);
      group.rotation.y=yaw;
      group.scale.setScalar(scale);
      group.add(model.scene);
      model.scene.traverse(item=>{
        if(item.isMesh) item.receiveShadow=item.castShadow=true;
      });
      this.root.add(group);
      this.resident.set(spec,group);
    },spec);
  }
  trim(pose) {
    for(const [spec,group] of this.resident) {
      if(Math.hypot(pose.x-spec.x,pose.z-spec.z)<spec.radius*2.4+12) continue;
      group.removeFromParent();
      const resources=new Set();
      group.traverse(item=>{
        if(!item.isMesh) return;
        resources.add(item.geometry);
        for(const mat of [item.material].flat()) {
          resources.add(mat);
          for(const texture of Object.values(mat)) if(texture?.isTexture) resources.add(texture);
        }
      });
      for(const resource of resources) {
        if(resource.isTexture) resource.image?.close?.();
        resource.dispose();
      }
      this.resident.delete(spec);
      this.addProp(spec);
    }
  }
  update(pose,quality,now) {
    if(this.busy || now<this.nextScan) return;
    this.nextScan=now+300;
    this.trim(pose);
    if(!this.jobs.length) return;
    const factor=quality==='high'?1.4:quality==='performance' ? .64:1;
    const saver=navigator.connection?.saveData;
    let candidate=null, best=Infinity;
    for(const job of this.jobs) {
      if(now<job.retryAfter) continue;
      const r=job.radius*factor*(saver ? .58 : 1);
      for(const p of job.points) {
        const d=(pose.x-p.x)**2+(pose.z-p.z)**2+Math.max(0,pose.y-p.y-5)**2;
        if(d<r*r && d<best) { candidate=job;best=d; }
      }
    }
    if(candidate) this.fetch(candidate);
  }
  async fetch(job) {
    this.busy=true;
    try {
      const data=await download(job.name,null,'low',job.source);
      // Yield the main thread before parsing and instancing.
      await new Promise(resolve=>globalThis.requestIdleCallback?
        requestIdleCallback(()=>resolve(),{timeout:550}):setTimeout(resolve,35));
      const model=await loader.parseAsync(data,'');
      job.install(model);
      this.jobs.splice(this.jobs.indexOf(job),1);
    } catch(error) {
      // Keep the card visible through missing packs, transient network errors and retries.
      job.retryAfter=performance.now()+45000;
      console.warn('Optional scenery unavailable',job.name,error);
    } finally { this.busy=false; }
  }
}
