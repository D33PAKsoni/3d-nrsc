import { BoxGeometry, InstancedMesh, MeshBasicMaterial, Object3D } from 'three';

// A lightweight backdrop, outside the walkable boundary. All facades and
// stepped rooftops share one instanced draw call and a world-space window grid.
export function buildDistrict(campus) {
  let seed = 2026;
  const rand = () => ((seed = Math.imul(1664525,seed)+1013904223 >>> 0)/4294967296);
  const blocks = [];
  for(let x=-255;x<=440;x+=19) for(let z=-247;z<=247;z+=19) {
    const distance = Math.hypot(Math.max(0,Math.abs(x-93)-146),Math.max(0,Math.abs(z-1.5)-45.5));
    if(distance < 25 || distance>193 || rand()<.32) continue;
    const w=7+rand()*8, d=7+rand()*9;
    const h=5+Math.floor(rand()**2*(distance<63 ? 3 : 10))*3.2;
    blocks.push([x,h*.5-2.4,z,w,h,d]);
    if(h>13) blocks.push([x,h-1.1,z,w*.65,3.2,d*.57]);
  }
  const m = new MeshBasicMaterial({ color:0xffffff });
  m.onBeforeCompile = shader => {
    shader.uniforms.dusk = campus.dusk;
    shader.uniforms.neon = campus.neon;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 facade; varying vec3 face; varying vec2 block;')
      .replace('#include <project_vertex>', `#include <project_vertex>
        facade = (instanceMatrix*vec4(position,1.)).xyz;
        face = normal;
        block = vec2(fract(instanceMatrix[3].x*.729+instanceMatrix[3].z*.432),position.y);
      `);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform float dusk,neon; varying vec3 facade; varying vec3 face; varying vec2 block;')
      .replace('#include <opaque_fragment>',`
        vec2 grid=vec2((facade.x+facade.z)*.48,facade.y*.315);
        vec2 f=fract(grid);
        float hash=fract(sin(dot(floor(grid),vec2(12.71,92.83)))*5281.);
        float light=step(.21,f.x)*step(.24,f.y)*step(f.y,.82)*(1.-abs(face.y));
        float side=.76+face.x*.16-face.z*.12+face.y*.18;
        vec3 day=mix(vec3(.30,.33,.34),vec3(.64,.55,.46),block.x)*side;
        vec3 night=mix(vec3(.016,.024,.065),vec3(.095,.025,.114),neon*block.x)*side;
        vec3 sign=mix(vec3(.023,.68,1.),vec3(1.,.019,.32),step(.46,block.x));
        vec3 lamp=mix(vec3(.97,.64,.26),sign,neon*.87);
        vec3 wall=mix(day,night,dusk);
        vec3 pane=mix(vec3(.1,.18,.23),lamp*step(.66,hash),dusk);
        outgoingLight=mix(wall,pane,light*.82);
        outgoingLight+=sign*neon*step(.478,block.y)*(1.-abs(face.y))*.72;
        outgoingLight*=.68+.32*smoothstep(-2.,8.,facade.y);
        #include <opaque_fragment>`);
  };
  m.customProgramCacheKey = ()=>'perimeter-windows';
  const district = new InstancedMesh(new BoxGeometry(1,1,1),m,blocks.length);
  const dummy = new Object3D();
  blocks.forEach(([x,y,z,w,h,d],i)=>{
    dummy.position.set(x,y,z); dummy.scale.set(w,h,d); dummy.updateMatrix();
    district.setMatrixAt(i,dummy.matrix);
  });
  district.name='Surrounding neighbourhood';
  campus.root.add(district);
}

export function perimeterTrees(cards) {
  const trees = new InstancedMesh(cards.geometry,cards.material,450);
  const tmp = new Object3D();
  for(let i=0;i<450;i++) {
    const x = (i * 31.867)%321 - 67;
    const z = (i%2 ? -1 : 1)*(50+Math.sin(i*13.31)**2*12);
    if(i<345) tmp.position.set(x,-2.35,z);
    else tmp.position.set(i%2 ? 246+9*Math.cos(i)**2 : -59-12*Math.cos(i)**2,-2.35,(i*23.568)%121-60);
    tmp.rotation.y=i*2.4;
    tmp.scale.setScalar(.77+Math.cos(i*13.86)**2*.75);
    tmp.updateMatrix();
    trees.setMatrixAt(i,tmp.matrix);
  }
  return trees;
}
