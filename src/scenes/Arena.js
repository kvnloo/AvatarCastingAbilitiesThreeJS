import * as T from 'three';

export const arenas = {
  palace: { name: 'Royal Palace Courtyard', light: 0xffc999, sky: [0x542e60, 0xff9e64], fog: 0xb76962, floor: 0x836163 },
  coast: { name: 'Wulong Forest', light: 0xffe4ac, sky: [0x355c75, 0xf2b995], fog: 0xba9e82, floor: 0x8b775f },
  north: { name: 'Northern Water Tribe', light: 0xb3dcff, sky: [0x121f4d, 0x608baf], fog: 0x547c9c, floor: 0x8cb5ca },
  rumble: { name: 'Earth Rumble Arena', light: 0xffcb86, sky: [0x30203a, 0xbb795a], fog: 0x936049, floor: 0xb08958 },
  catacombs: { name: 'Ba Sing Se Catacombs', light: 0xb2ffd5, sky: [0x091830, 0x235c55], fog: 0x193b42, floor: 0x3c615b }
};

export class Arena {
  constructor(id) {
    this.spec = arenas[id];
    this.root = new T.Group();
    this.geometries = new Map();
    this.materials = new Map();
    this.reactive = [];
    this.t = 0;
    const [zenith, horizon] = this.spec.sky;
    const sky = new T.Mesh(new T.SphereGeometry(93, 32, 16), new T.ShaderMaterial({
      side: T.BackSide, depthWrite: false,
      uniforms: { zenith: { value: new T.Color(zenith) }, horizon: { value: new T.Color(horizon) } },
      vertexShader: 'varying vec3 v; void main(){v=position; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}',
      fragmentShader: `varying vec3 v; uniform vec3 zenith,horizon;
        void main(){gl_FragColor=vec4(mix(horizon,zenith,smoothstep(-.05,.48,normalize(v).y)),1.);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
        }`
    }));
    sky.frustumCulled = false;
    sky.renderOrder = -100;
    this.root.add(sky);
    this.sky = sky;
    this.box(0, -0.27, 0, 32, 0.5, 29, this.spec.floor);
    this.builders[id]();
  }

  mesh(kind, x, y, z, w, h, d, color, glow = false) {
    if (!this.geometries.has(kind)) {
      const shape = {
        box: () => new T.BoxGeometry(1, 1, 1),
        tower: () => new T.CylinderGeometry(0.34, 0.5, 1, 7),
        crystal: () => new T.OctahedronGeometry(0.5),
        roof: () => new T.ConeGeometry(0.707, 1, 4, 1, false, Math.PI / 4),
        orb: () => new T.SphereGeometry(0.5, 16, 10),
        ring: () => new T.TorusGeometry(0.5, 0.015, 5, 40),
        stone: () => new T.DodecahedronGeometry(0.5)
      }[kind]();
      this.geometries.set(kind, shape);
    }
    const key = `${color}/${glow}`;
    if (!this.materials.has(key)) this.materials.set(key, new T.MeshStandardMaterial({
      color, flatShading: true, roughness: 0.83, emissive: glow ? color : 0, emissiveIntensity: glow ? 0.85 : 0
    }));
    const mesh = new T.Mesh(this.geometries.get(kind), this.materials.get(key));
    mesh.position.set(x, y, z);
    mesh.scale.set(w, h, d);
    mesh.receiveShadow = kind === 'box';
    this.root.add(mesh);
    return mesh;
  }

  box(...args) { return this.mesh('box', ...args); }

  mark(element, mesh) {
    this.reactive.push({ element, mesh, y: mesh.position.y, scale: mesh.scale.clone(), impulse: 0 });
    return mesh;
  }

  brazier(x, z, color = 0xffa646) {
    this.mesh('tower', x, 0.48, z, 0.64, 0.96, 0.64, 0x302735);
    this.mesh('tower', x, 0.98, z, 1.15, 0.25, 1.15, 0x514050).rotation.x = Math.PI;
    this.mark('fire', this.mesh('crystal', x, 1.34, z, 0.51, 1.04, 0.51, color, true));
  }

  water(x, z, w, d, color) {
    this.box(x, 0.016, z, w + 0.22, 0.09, d + 0.22, 0xa3bdc7);
    this.box(x, 0.068, z, w, 0.02, d, color);
    for (let i = 0; i < 4; i++) {
      const pulse = this.mesh('ring', x, 0.085 + i * 0.003, z, w * (0.3 + i * 0.17), d * (0.3 + i * 0.17), 0.3, 0x73bfda, true);
      pulse.rotation.x = -Math.PI / 2;
      this.mark('water', pulse);
    }
  }

  rock(x, z, s = 1, color = this.spec.floor) {
    const rock = this.mesh('stone', x, s * 0.36, z, s, s * 0.8, s, color);
    rock.rotation.set(0.2, x, 0.15);
    this.mark('earth', rock);
  }

  emblem(x, y, z, color, size = 1) {
    this.mesh('ring', x, y, z, size, size, size, color, true);
    this.mesh('crystal', x, y, z, size * 0.43, size * 0.7, 0.07, color, true);
  }

  builders = {
    palace: () => {
      this.mesh('orb', -21, 14, -52, 7, 7, 7, 0xffac66, true).material.fog = false;
      for (let x = -14; x <= 14; x += 2) for (let z = -11; z <= 11; z += 2) {
        const n = (Math.abs(x * 31 + z * 17) % 5);
        this.box(x, -0.022, z, 1.965, 0.04, 1.965, [0xa97e6d, 0x916467, 0x9f726a, 0x987275, 0x8d6461][n]);
      }
      for (const x of [-13, 0, 13]) {
        const h = x === 0 ? 5 : 3.3;
        this.box(x, h / 2, -11, 10, h, 4.2, 0x8b3036);
        for (let dx = -4; dx <= 4; dx += 2) {
          this.box(x + dx, h / 2, -8.8, 0.42, h, 0.44, 0x492738);
          if (dx !== 0) this.box(x + dx + 0.62, h * 0.58, -8.84, 0.86, 1.48, 0.09, 0xd9975c, true);
        }
        this.mesh('roof', x, h + 0.85, -11, 12, 1.9, 6, 0x472936);
        this.box(x, h + .03, -11, 12.5, .16, 6.3, 0xc48849);
        this.mesh('roof', x, h + 2.12, -11, 7.8, 1.45, 4.3, 0x623141);
        this.emblem(x, h * .66, -8.71, 0xf1ac54, 1.38);
      }
      for (const x of [-14, 14]) for (let z = -7; z <= 8; z += 3) {
        this.box(x, .65, z, .36, 1.3, .36, 0x773945);
        this.box(x, .95, z + 1.3, .21, .15, 2.6, 0xb47a55);
      }
      for (const x of [-6, 6]) for (const z of [-5, 4]) this.brazier(x, z);
    },
    coast: () => {
      this.box(0, -.33, 0, 149, .04, 149, 0x417d82);
      this.mesh('orb', 20, 13, -55, 10, 10, 10, 0xffc48e, true).material.fog = false;
      for (let i = 0; i < 30; i++) {
        const a = (i / 29) * Math.PI * 1.24 + Math.PI * .88;
        const r = 27 + (i % 5) * 3;
        const h = 7 + (i * 29 % 26);
        const rock = this.mesh('tower', Math.cos(a) * r, h / 2 - 1, Math.sin(a) * r, 4 + i % 5, h, 5, i % 2 ? 0x776560 : 0x8d7669);
        rock.rotation.z = ((i % 7) - 3) * .06;
        this.mesh('stone', rock.position.x - h * .025, h - 1, rock.position.z, 4.5, 2.3, 4.3, 0x8a8868);
      }
      for (let i = 0; i < 18; i++) this.rock(Math.sin(i * 2.4) * (6 + i % 7), Math.cos(i * 2.4) * (4 + i % 6), 1 + i % 4 * 0.65);
      this.water(-10, 0, 4, 14, 0x3c8590);
    },
    north: () => {
      this.mesh('orb', 11, 19, -55, 6, 6, 6, 0xe9f5ff, true).material.fog = false;
      for (let i = 0; i < 40; i++) {
        const x = (i * 71 % 89) - 44;
        const y = 7 + (i * 37 % 40);
        this.mesh('orb', x, y, -71, .10 + (i % 4) * .06, .17, .12, 0xc5e1ff, true).material.fog = false;
      }
      this.water(-8.4, 0, 5, 23, 0x366f9d);
      this.water(9.8, 0, 6, 23, 0x366f9d);
      for (let i = -4; i <= 4; i++) {
        const x = i * 4.15;
        const h = 3.4 + (4 - Math.abs(i)) * 1.05;
        this.box(x, h / 2, -11.7, 3.65, h, 4, 0x8dc3dd);
        this.box(x, h - .3, -11.7, 4.03, .4, 4.36, 0xcde8ef);
        this.mesh('roof', x, h + 1.23, -11.7, 4.05, 2.55, 4.65, 0x9cd0e7);
        for (const dx of [-1, 0, 1]) this.box(x + dx, h * .64, -9.67, .34, 1.35, .07, 0x78d9ec, true);
        this.mesh('tower', x, h - 1.8, -14.2, 3.5, h + 3.0, 3.5, 0x5e99c5);
      }
      for (const z of [-6, 4]) {
        this.box(-8.4, .22, z, 5.8, .42, 1.55, 0xaed6e7);
        this.box(9.8, .22, z, 6.8, .42, 1.55, 0xaed6e7);
        for (const x of [-5.6, 6.3]) this.brazier(x, z, 0x92e8ff);
      }
      this.emblem(0, 4.5, -9.64, 0xd2f5ff, 1.75);
    },
    rumble: () => {
      this.box(0, -.035, 0, 13, .08, 8.5, 0x947451);
      for (const x of [-6.52, 6.52]) this.box(x, .014, 0, .19, .026, 8.65, 0xf0c884);
      for (const z of [-4.24, 4.24]) this.box(0, .014, z, 13.1, .026, .19, 0xf0c884);
      for (let i = 0; i < 6; i++) {
        this.box(0, .4 + i * .62, -6.3 - i * 1.01, 30, .8, 1.76, i % 2 ? 0x6d492f : 0x7c593d);
        for (let j = 0; j < 12; j++) {
          const x = j * 2.25 - 12.4 + (i % 2) * .7;
          const y = 1.08 + i * .62;
          this.mesh('orb', x, y, -6.3 - i * 1.01, .42, .54, .43, [0x493c37, 0x5c4840, 0x536040][(i + j) % 3]);
        }
      }
      for (const x of [-12.5, -7, 7, 12.5]) {
        this.box(x, 3.2, -8, .25, 6.4, .25, 0x433124);
        this.box(x, 4.8, -7.9, 1.95, 2.85, .1, 0x6c7941);
        this.emblem(x, 5, -7.82, 0xd6c385, .94);
        this.brazier(x, -4.85);
      }
      for (let i = 0; i < 10; i++) this.rock((i % 2 ? -1 : 1) * (6.8 + i * .28), -3.8 + i * .88, .8 + i % 3 * .25);
    },
    catacombs: () => {
      this.water(0, -4.55, 29, 1.7, 0x286b70);
      for (let i = 0; i < 36; i++) {
        const x = (i * 61 % 43) - 21;
        const z = -7 - (i * 29 % 15);
        const y = 1.15 + i % 6 * .62;
        const hue = [0x4bd798, 0x245c50, 0x32987b, 0x3d8a8c][i % 4];
        const c = this.mesh('crystal', x, y, z, 1.6 + i % 3, y * 3.7, 1.3 + i % 3, hue, i % 3 === 0);
        c.rotation.set(.14 * (i % 4), i, .16 * (i % 5 - 2));
      }
      for (let i = -4; i <= 4; i++) {
        this.mesh('stone', i * 5.6, 7.8 + i % 2, -15, 9, 11, 8, 0x243736);
        this.mesh('crystal', i * 4.3, 8.7, -8.2, 1.7, 7.5, 1.85, 0x407263);
      }
      for (const x of [-7, -5.6, 5.6, 7]) this.rock(x, 1, 1.2, 0x618772);
    }
  };

  cast(element, position) {
    const targets = this.reactive.filter((prop) => prop.element === element);
    const nearest = targets.reduce((best, p) => Math.min(best, p.mesh.position.distanceToSquared(position)), Infinity);
    for (const prop of targets) if (prop.mesh.position.distanceToSquared(position) <= nearest + 9) prop.impulse = 1;
  }

  update(dt) {
    this.t += dt;
    for (const p of this.reactive) {
      p.impulse = Math.max(0, p.impulse - dt * 0.75);
      const wave = Math.sin(this.t * 3 + p.mesh.position.x + p.scale.x);
      if (p.element === 'fire') {
        p.mesh.rotation.y += dt * (1.25 + p.impulse * 7);
        p.mesh.scale.y = p.scale.y * (1 + wave * .18 + p.impulse * .9);
      } else if (p.element === 'water') {
        p.mesh.scale.copy(p.scale).multiplyScalar(1 + wave * (.09 + p.impulse * .21));
      } else {
        p.mesh.position.y = p.y + p.impulse * (0.6 + .3 * wave);
      }
    }
  }

  dispose() {
    this.root.removeFromParent();
    this.sky.geometry.dispose();
    this.sky.material.dispose();
    for (const resource of [...this.geometries.values(), ...this.materials.values()]) resource.dispose();
  }
}
