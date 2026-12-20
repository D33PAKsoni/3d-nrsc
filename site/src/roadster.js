// Original one-seat electric utility buggy. Metres, Y up, +Z at the nose.
// Batch the fixed parts once per finish. All four wheels share geometry.
import {
  BoxGeometry, BufferGeometry, CanvasTexture, CylinderGeometry, DataTexture,
  Float32BufferAttribute, Group, LatheGeometry, Mesh, MeshBasicMaterial,
  MeshStandardMaterial, PlaneGeometry, Quaternion, SRGBColorSpace, TorusGeometry,
  Vector2, Vector3, Euler
} from '../vendor/three.module.js';

export const WHEEL_RADIUS=.308, TRACK=1.234, BASE=1.56;
const pi=Math.PI, up=new Vector3(0,1,0);
const mat=(color,roughness,metalness=.05,emissive=0)=>
  new MeshStandardMaterial({color,roughness,metalness,emissive});

// Section is [z, half-width, bottom, top, chamfer]. Generate a creased shell.
function shell(rows) {
  const positions=[];
  const rings=rows.map(([z,x,b,t,e])=>[
    [-x+e,b,z],[x-e,b,z],[x,b+e,z],[x,t-e,z],
    [x-e,t,z],[-x+e,t,z],[-x,t-e,z],[-x,b+e,z]
  ]);
  for(let r=1;r<rings.length;r++) {
    const a=rings[r-1],b=rings[r];
    for(let i=0;i<8;i++) {
      const j=(i+1)%8;
      positions.push(...a[i],...a[j],...b[j],...a[i],...b[j],...b[i]);
    }
  }
  const a=rings[0],b=rings.at(-1);
  for(let i=1;i<7;i++) positions.push(...a[0],...a[i+1],...a[i],...b[0],...b[i],...b[i+1]);
  const geo=new BufferGeometry();
  geo.setAttribute('position',new Float32BufferAttribute(positions,3));
  geo.computeVertexNormals();
  return geo;
}

class Kit {
  constructor() {this.parts=new Map();}
  add(g,m,pos=[0,0,0],rot=null) {
    if(rot) g.applyQuaternion(rot.isQuaternion ? rot : new Quaternion().setFromEuler(new Euler(...rot)));
    g.translate(...pos);
    if(!this.parts.has(m)) this.parts.set(m,{p:[],n:[],i:[]});
    const {p,n,i}=this.parts.get(m);
    const offset=p.length/3,attrs=g.attributes;
    p.push(...attrs.position.array);
    n.push(...attrs.normal.array);
    const count=g.index?.count??attrs.position.count;
    for(let j=0;j<count;j++) i.push(offset+(g.index?g.index.array[j]:j));
    g.dispose();
  }
  box(m,size,pos,rot) {this.add(new BoxGeometry(...size),m,pos,rot);}
  rod(m,r,a,b,sides=8) {
    const from=new Vector3(...a),to=new Vector3(...b),axis=to.clone().sub(from);
    this.add(new CylinderGeometry(r,r,axis.length(),sides),m,from.lerp(to,.5).toArray(),
      new Quaternion().setFromUnitVectors(up,axis.normalize()));
  }
  tube(m,r,points) {
    for(let i=1;i<points.length;i++) this.rod(m,r,points[i-1],points[i]);
  }
  finish(parent) {
    for(const [material,{p,n,i}] of this.parts) {
      const g=new BufferGeometry();
      g.setAttribute('position',new Float32BufferAttribute(p,3));
      g.setAttribute('normal',new Float32BufferAttribute(n,3));
      g.setIndex(i);
      const mesh=new Mesh(g,material);
      mesh.castShadow=mesh.receiveShadow=true;
      parent.add(mesh);
    }
  }
}

function makeWheel(rubber,rim,graphite) {
  const wheel=new Group(),k=new Kit();
  // Rounded sidewalls and a recessed wheel centre. Local +X faces out.
  const profile=[[.153,-.09],[.20,-.115],[.26,-.113],[.287,-.088],[.293,-.064],
    [.293,.064],[.287,.088],[.26,.113],[.20,.115],[.153,.09],[.153,-.09]];
  k.add(new LatheGeometry(profile.map(v=>new Vector2(...v)),28),rubber,[0,0,0],[0,0,-pi/2]);
  for(let j=0;j<26;j++) {
    const a=j*2*pi/26;
    for(const s of [-1,1]) {
      const t=a+s*.028;
      k.box(rubber,[.102,.021,.046],[s*.05,.297*Math.cos(t),.297*Math.sin(t)],[t,s*.3,0]);
    }
  }
  k.rod(graphite,.168,[-.10,0,0],[.058,0,0],24);
  k.add(new TorusGeometry(.16,.012,6,28),rim,[.103,0,0],[0,pi/2,0]);
  k.add(new TorusGeometry(.241,.003,4,28),rubber,[.114,0,0],[0,pi/2,0]);
  k.rod(rim,.058,[.055,0,0],[.114,0,0],12);
  k.rod(graphite,.031,[.113,0,0],[.12,0,0],12);
  for(let j=0;j<6;j++) {
    const t=j*pi/3, c=Math.cos(t),s=Math.sin(t);
    k.box(rim,[.026,.13,.036],[.089,.10*c,.10*s],[t,0,.13]);
    k.rod(graphite,.007,[.113,.042*c,.042*s],[.12,.042*c,.042*s],6);
  }
  k.finish(wheel);
  return wheel;
}

function plate(parent) {
  if(typeof document==='undefined') return;
  const c=document.createElement('canvas');
  c.width=384;c.height=96;
  const ctx=c.getContext('2d');
  ctx.fillStyle='#005337';ctx.fillRect(0,0,384,96);
  ctx.strokeStyle=ctx.fillStyle='#f2f7e6';ctx.lineWidth=4;ctx.strokeRect(5,5,374,86);
  ctx.font='bold 63px sans-serif';ctx.textAlign='center';ctx.fillText('NRSC  01',192,71);
  const map=new CanvasTexture(c);map.colorSpace=SRGBColorSpace;map.anisotropy=4;
  const panel=new Mesh(new PlaneGeometry(.34,.085),new MeshStandardMaterial({map,roughness:.45}));
  panel.position.set(0,.57,-1.114); panel.rotation.y=pi;parent.add(panel);
}

function underbody(parent) {
  const data=new Uint8Array(64*64*4);
  for(let i=0;i<4096;i++) {
    const r=(((i%64)-31.5)/32)**2+((Math.floor(i/64)-31.5)/32)**2;
    data[4*i+3]=Math.round(183*Math.max(0,1-r)**1.8);
  }
  const map=new DataTexture(data,64,64); map.needsUpdate=true;
  const m=new Mesh(new PlaneGeometry(2.28,3.62),new MeshBasicMaterial({
    map,transparent:true,depthWrite:false,polygonOffset:true,polygonOffsetFactor:-2
  }));
  m.rotation.x=-pi/2;
  m.position.y=.014;
  parent.add(m);
}

export function buildBuggy(vehicle) {
  const paint=mat(0xf36c19,.265,.39),pearl=mat(0xffefd1,.33,.24);
  const black=mat(0x212932,.42,.52),alloy=mat(0xc4cbd0,.26,.82);
  const rubber=mat(0x1c2024,.9,.01),seat=mat(0x333e43,.82);
  const head=vehicle.head=mat(0xe8fafc,.17,.3,0xfff6dd);
  const tail=vehicle.tail=mat(0xb5090b,.23,.18,0xfe160a);
  const amber=mat(0xff961a,.22,.08,0xf65b02);amber.emissiveIntensity=.4;
  const body=vehicle.body=new Group(), b=new Kit();
  vehicle.group.add(body);
  underbody(vehicle.group);
  b.add(shell([[-1.09,.32,.235,.48,.07],[-.66,.425,.195,.52,.065],
    [.43,.43,.195,.34,.052],[1.105,.315,.27,.53,.066]]),black);
  b.box(rubber,[.76,.041,.91],[0,.315,.174]);
  // Curved rear shoulders, vented battery cover, dashboard and raked bonnet.
  b.add(shell([[-1.10,.413,.41,.692,.061],[-.94,.472,.403,.751,.085],
    [-.61,.472,.34,.846,.065],[-.39,.44,.36,.787,.058]]),paint);
  b.add(shell([[.415,.43,.55,.894,.065],[.63,.468,.45,.86,.08],
    [.985,.433,.424,.757,.055],[1.135,.366,.478,.681,.043]]),paint);
  b.add(shell([[.366,.395,.715,.894,.042],[.455,.44,.681,.917,.061],
    [.53,.42,.69,.89,.054]]),black);
  b.box(black,[.74,.184,.052],[0,.554,1.12]);
  for(let i=0;i<5;i++) b.box(alloy,[.28,.008,.015],[0,.477+.029*i,1.148]);
  b.box(black,[.77,.158,.035],[0,.572,-1.088]);
  b.box(black,[.57,.038,.31],[0,.793,-.81],[-.267,0,0]);
  for(let i=0;i<6;i++) b.box(seat,[.465,.021,.018],[0,.784+i*.012,-.935+i*.044],[-.267,0,0]);
  b.box(black,[.363,.105,.02],[0,.568,-1.101]);
  plate(body);
  // Single sculpted bucket, stitched centre pads and bolsters.
  b.add(shell([[-.411,.24,.39,.615,.045],[-.172,.293,.417,.601,.033],
    [.078,.288,.447,.629,.048],[.126,.235,.489,.60,.038]]),seat);
  b.box(black,[.55,.638,.095],[0,.89,-.373],[-.147,0,0]);
  for(let i=0;i<6;i++) b.box(seat,[.367,.077,.066],[0,.696+i*.082,-.304-i*.012],[-.14,0,0]);
  b.box(black,[.308,.176,.137],[0,1.267,-.438],[-.13,0,0]);
  b.box(seat,[.281,.145,.055],[0,1.268,-.382],[-.13,0,0]);
  for(const s of [-1,1]) {
    b.box(seat,[.087,.577,.15],[s*.222,.88,-.29],[-.15,-s*.21,0]);
    b.box(paint,[.012,.514,.012],[s*.18,.885,-.224],[-.15,0,0]);
    b.box(seat,[.09,.105,.447],[s*.245,.621,-.117],[0,0,s*.25]);
    b.box(black,[.101,.019,.16],[s*.119,.378,.542],[.33,0,0]);
    b.rod(black,.03,[s*.412,.287,-.47],[s*.412,.309,.46]);
    b.box(alloy,[.179,.037,.697],[s*.51,.254,0]);
    for(let i=-4;i<=4;i++) b.box(black,[.139,.014,.029],[s*.509,.273,i*.073]);
    b.tube(black,.028,[[s*.444,.63,-.52],[s*.519,.382,-.28],[s*.519,.382,.274],[s*.419,.704,.463]]);
    b.tube(paint,.017,[[s*.473,.729,-.447],[s*.513,.496,-.248],[s*.515,.478,.27],[s*.449,.739,.44]]);
    // Tubular rollover hoop with diagonal braces and visible fasteners.
    b.tube(black,.032,[[s*.392,.507,-.405],[s*.418,1.43,-.561],[s*.338,1.574,-.584],[s*.252,1.613,-.59],[0,1.613,-.59]]);
    b.rod(black,.025,[s*.41,1.352,-.55],[s*.356,.685,-.996]);
    b.rod(alloy,.036,[s*.408,1.225,-.528],[s*.411,1.295,-.539]);
    b.rod(black,.013,[s*.388,.86,.432],[s*.536,1.049,.399]);
    b.box(black,[.167,.096,.067],[s*.552,1.055,.395],[0,-s*.29,0]);
    b.box(alloy,[.146,.074,.009],[s*.562,1.056,.361],[0,-s*.29,0]);
    b.box(pearl,[.055,.006,.377],[s*.082,.814,.805],[.287,0,0]);
    b.box(pearl,[.055,.006,.172],[s*.082,.727,1.057],[.46,0,0]);
    b.box(black,[.207,.133,.05],[s*.266,.581,1.14],[0,s*.16,0]);
    b.rod(alloy,.057,[s*.243,.584,1.154],[s*.243,.584,1.178],16);
    b.rod(head,.044,[s*.243,.584,1.178],[s*.243,.584,1.186],16);
    b.box(head,[.189,.016,.014],[s*.267,.652,1.157],[0,s*.16,0]);
    b.box(amber,[.032,.075,.018],[s*.338,.578,1.155]);
    b.box(tail,[.15,.056,.019],[s*.285,.594,-1.114]);
    b.box(amber,[.041,.056,.021],[s*.373,.594,-1.109]);
    b.box(pearl,[.148,.014,.013],[s*.28,.541,-1.111]);
    for(const ax of [-1,1]) {
      const z=ax*BASE/2, x=s*TRACK/2;
      // Split mudguards over the knobby tyres, with an exposed arched lip.
      const path=[];
      for(let i=-4;i<=4;i++) {
        const a=i*.2618;
        const y=WHEEL_RADIUS+.423*Math.cos(a),az=z+.423*Math.sin(a);
        path.push([x+s*.142,y,az]);
        if(i!==4) {
          const mid=a+.1309;
          b.box(black,[.342,.035,.12],[x-s*.027,WHEEL_RADIUS+.416*Math.cos(mid),z+.416*Math.sin(mid)],[mid,0,0]);
          b.box(paint,[.296,.018,.119],[x-s*.021,WHEEL_RADIUS+.434*Math.cos(mid),z+.434*Math.sin(mid)],[mid,0,0]);
        }
      }
      b.tube(black,.016,path);
      b.rod(black,.035,[0,.322,z],[x,.322,z]);
      for(const d of [-1,1]) b.rod(alloy,.015,[s*.255,.245,z+d*.172],[x,.30,z]);
      b.rod(alloy,.024,[s*.363,.595,z],[s*.541,.275,z]);
      for(let j=0;j<5;j++)
        b.add(new TorusGeometry(.047,.008,4,10),paint,[s*(.416+j*.019),.499-j*.034,z],[pi/2,0,s*.51]);
      b.rod(black,.022,[s*.297,.266,ax*.928],[s*.297,.375,ax*1.204]);
      b.rod(alloy,.012,[s*.316,.278,ax*.925],[s*.316,.38,ax*1.204]);
    }
  }
  for(const ax of [-1,1]) {
    b.tube(black,.039,[[-.455,.432,ax*1.113],[-.338,.365,ax*1.207],[.338,.365,ax*1.207],[.455,.432,ax*1.113]]);
    b.box(alloy,[.471,.095,.038],[0,.312,ax*1.18],[-ax*.44,0,0]);
  }
  b.rod(black,.022,[-.411,1.325,-.546],[.411,1.325,-.546]);
  b.box(tail,[.269,.025,.022],[0,1.323,-.569]);
  b.rod(black,.031,[0,.778,.476],[0,1.039,.262]);
  b.box(black,[.26,.116,.095],[0,.94,.42],[-.26,0,0]);
  b.box(alloy,[.21,.075,.014],[0,.95,.37],[-.26,0,0]);
  b.finish(body);
  const helm=vehicle.helm=new Group();
  helm.position.set(0,1.039,.262);
  helm.rotation.order='XYZ';helm.rotation.x=.65;
  body.add(helm);
  const h=new Kit();
  h.add(new TorusGeometry(.171,.017,7,28),rubber);
  for(const angle of [0,pi,-pi/2]) h.box(alloy,[.125,.032,.016],[.098*Math.cos(angle),.098*Math.sin(angle),0],[0,0,angle]);
  h.rod(black,.055,[0,0,-.029],[0,0,.029],12);
  h.box(paint,[.019,.031,.035],[0,.17,0]);
  h.finish(helm);
  const wheel=makeWheel(rubber,alloy,black);
  for(const ax of [1,-1]) for(const side of [1,-1]) {
    const hub=new Group(),spin=new Group(),tyre=wheel.clone();
    hub.position.set(side*TRACK/2,WHEEL_RADIUS,ax*BASE/2);
    tyre.rotation.y=side<0?pi:0;
    spin.add(tyre);hub.add(spin);vehicle.group.add(hub);
    vehicle.wheels.push(spin);
    if(ax>0) vehicle.front.push(hub);
  }
}
