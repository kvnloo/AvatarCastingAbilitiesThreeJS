import { AdditiveBlending, BoxGeometry, Color, CylinderGeometry, Group, Mesh, MeshBasicMaterial, PointLight, SphereGeometry, TorusGeometry, Vector3 } from 'three';

const up = new Vector3(0,1,0);
const lit = (hex, strength = 1) => new MeshBasicMaterial({ color: new Color(hex).multiplyScalar(strength) });
const metal = lit('#293b4e');
const rim = lit('#42677b');
const cyan = lit('#36b5fa', 2);
const amber = lit('#ff722f', 2);
export function buildArena() {
  const group = new Group();
  const mesh = (g, m, x=0,y=0,z=0, parent=group) => {
    const item = new Mesh(g,m); item.position.set(x,y,z); parent.add(item); return item;
  };
  const box = (w,h,d,x,y,z,m=metal,parent=group) => mesh(new BoxGeometry(w,h,d),m,x,y,z,parent);
  box(16,0.3,19,0,-0.15,-3,lit('#172430'));
  for (let i=-7; i<=7; i++) box(0.015,0.01,19,i,0,-3,metal);
  for (let i=-12; i<=6; i++) box(16,0.01,0.018,0,0.01,i,metal);
  box(15,6.5,0.35,0,3.12,-10,lit('#111c2b'));
  for (let x=-7; x<=7; x+=2) {
    box(0.25,6.5,0.55,x,3.2,-9.8);
    box(0.04,4.8,0.03,x+0.18,2.9,-9.49,rim);
    box(1.12,0.07,0.03,x+0.65,4.55,-9.49,cyan);
  }
  for (const x of [-4,4]) {
    box(0.42,0.35,10,x,0.16,-4);
    box(0.025,0.02,10,x,0.35,-4,cyan);
  }
  const ring = mesh(new TorusGeometry(2.38,0.018,8,96),rim,0,0.025,-1.3);
  ring.rotation.x = -Math.PI/2;
  const remotes = [-1.34,0,1.34].map((x,i) => {
    const body = new Group(); group.add(body); body.position.set(x,1.58,-0.78);
    mesh(new SphereGeometry(0.29,22,12),rim,0,0,0,body);
    mesh(new SphereGeometry(0.23,22,12),metal,0,0,0.08,body);
    const wrap = mesh(new TorusGeometry(0.29,0.031,8,32),cyan,0,0,0,body);
    wrap.rotation.y = 0.34 + i*0.32;
    mesh(new SphereGeometry(0.087,14,10),amber,0,0,0.28,body);
    return body;
  });
  const crate = new Group(); group.add(crate);
  box(0.71,0.72,0.7,0,0,0,lit('#3c515d'),crate);
  for (const x of [-0.26,0.26]) box(0.075,0.73,0.73,x,0,0,rim,crate);
  for (const y of [-0.245,0.245]) box(0.65,0.08,0.72,0,y,0,metal,crate);
  box(0.26,0.075,0.02,0,0,0.357,amber,crate);
  const reticle = mesh(new TorusGeometry(0.52,0.015,8,48),cyan); reticle.rotation.x = -Math.PI/2;
  const cylinder = new CylinderGeometry(1,1,1,16);
  const hilt = mesh(cylinder,metal);
  const collar = mesh(cylinder,rim);
  const core = mesh(cylinder,lit('#e5faff',4));
  const halo = mesh(cylinder,new MeshBasicMaterial({ color: new Color('#067efd').multiplyScalar(3), transparent:true, opacity:0.38, blending:AdditiveBlending, depthWrite:false }));
  const ghost = mesh(cylinder,new MeshBasicMaterial({ color: '#63c7e2', transparent:true, opacity:0.22, depthWrite:false }));
  const flash = mesh(new SphereGeometry(1,18,12),amber);
  const bolt = mesh(cylinder,amber);
  const signal = mesh(new TorusGeometry(0.45,0.035,8,48),amber);
  const light = new PointLight('#67baff', 0, 4); group.add(light);
  flash.visible = bolt.visible = signal.visible = false;
  return { group, remotes, crate, reticle, hilt, collar, core, halo, ghost, flash, bolt, signal, light };
}

const axis = new Vector3();
export function segment(mesh, base, tip, radius) {
  axis.subVectors(tip,base);
  mesh.position.copy(base).lerp(tip,0.5);
  mesh.scale.set(radius,axis.length(),radius);
  mesh.quaternion.setFromUnitVectors(up,axis.normalize());
}
