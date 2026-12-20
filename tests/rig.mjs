import { Bone, Group } from '../site/vendor/three.module.js';
import { asset } from './assets.mjs';

// Reconstruct the shipped bind pose without WebGL or a mocked IK solver.
export function rig() {
  const data=asset('explorer');
  const size=new DataView(data).getUint32(12,true);
  const source=JSON.parse(new TextDecoder().decode(new Uint8Array(data,20,size)));
  const nodes=source.nodes.map(n=>{
    const obj=new Bone();
    obj.name=n.name;
    if(n.translation) obj.position.fromArray(n.translation);
    if(n.rotation) obj.quaternion.fromArray(n.rotation);
    if(n.scale) obj.scale.fromArray(n.scale);
    return obj;
  });
  source.nodes.forEach((n,i)=>n.children?.forEach(c=>nodes[i].add(nodes[c])));
  const root=new Group();
  for(const i of source.scenes[0].nodes) root.add(nodes[i]);
  root.updateMatrixWorld(true);
  return root;
}
