import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { packs, foliage } from '../site/src/packs.js';
import { scenery } from '../site/src/scenery.js';
import { asset } from './assets.mjs';
function documentOf(name) {
  const data=asset(name),v=new DataView(data);
  assert.equal(v.getUint32(0,true),0x46546c67);
  assert.equal(v.getUint32(8,true),data.byteLength);
  const json=JSON.parse(new TextDecoder().decode(new Uint8Array(data,20,v.getUint32(12,true))));
  for(const view of json.bufferViews) {
    assert.ok((view.byteOffset||0)+view.byteLength<=json.buffers[0].byteLength);
  }
  return json;
}
test('every published pack matches its declared URL and transfer size',()=>{
  for(const entry of [...Object.values(packs),...scenery]) {
    const bytes=readFileSync(new URL('../site/'+entry.url,import.meta.url));
    assert.equal(bytes.length,entry.bytes);
    assert.ok(entry.url.includes(createHash('sha256').update(bytes).digest('hex').slice(0,16)));
  }
});
test('base scene retains both rockets, and foliage is stored in separate packs',()=>{
  const g=documentOf('campus');
  for(const i of [0,13]) assert.equal(g.meshes[i].extras.sourceMesh,i);
  for(const id of Object.keys(foliage)) {
    assert.ok(!g.meshes.some(m=>m.extras.sourceMesh===Number(id)));
    assert.ok(g.nodes.some(n=>n.extras?.plantId===Number(id)));
    assert.equal(documentOf('plant-'+id).meshes[0].extras.sourceMesh,Number(id));
  }
  assert.ok(documentOf('explorer').skins[0].joints.length>50);
});
test('critical asset requests are shared, decoded and independent of optional scenery',async()=>{
  const requested=[];
  globalThis.document={getElementById:()=>null};
  const original=globalThis.fetch;
  globalThis.fetch=async url=>{
    requested.push(url);
    return new Response(readFileSync(new URL('../site/'+url,import.meta.url)));
  };
  try {
    const {takeDownloads}=await import('../site/src/early.js');
    let count=0;
    const jobs=takeDownloads((loaded,total)=>{assert.ok(loaded>=count && loaded<=total);count=loaded;});
    for(const [name,task] of jobs) {
      const data=await task;
      assert.ok(data.byteLength>0);
      if(packs[name].url.endsWith('.bin')) assert.deepEqual(data,asset(name));
    }
    assert.equal(new Set(requested).size,requested.length);
    assert.ok(!requested.some(path=>/plant-|prop-|cosmic/.test(path)));
    assert.equal(count,jobs.reduce((n,[key])=>n+packs[key].bytes,0));
  } finally {globalThis.fetch=original;delete globalThis.document;}
});
