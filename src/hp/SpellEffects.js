import * as T from 'three';
import featherUrl from './feather.svg?url';

const { lerp, smoothstep } = T.MathUtils;
const up = new T.Vector3(0, 1, 0);
const sphere = new T.SphereGeometry(1, 16, 10);
const box = new T.BoxGeometry(1, 1, 1);
const rod = new T.CylinderGeometry(0.65, 1, 1, 10);
const pos = (x, y, z) => new T.Vector3(x, y, z);
const basic = (color, opts) => new T.MeshBasicMaterial({ color, ...opts });
const surface = (color) => new T.MeshStandardMaterial({ color, roughness: 0.72 });

export class SpellEffects {
  root = new T.Group();
  prop = new T.Group();
  elapsed = Infinity;
  lit = false;
  burning = false;
  right = new T.Vector3();
  front = new T.Vector3();
  direction = new T.Vector3();
  target = pos(0, 0.82, 0);
  origin = pos(3.05, 1.33, -0.2);

  constructor(scene) {
    scene.add(this.root);
    this.root.add(this.prop);
    this.make(this.root, new T.CylinderGeometry(0.98, 1.11, 0.22, 12), surface(0x433559), [0, 0, 0]);
    const rim = this.make(this.root, new T.TorusGeometry(0.96, 0.028, 6, 48), basic(0xf6bf63), [0, 0.115, 0]);
    rim.rotation.x = Math.PI / 2;
    this.rod = this.make(this.root, rod, surface(0xdba764), [3.25, 1.19, -0.2], [0.046, 0.61, 0.046]);
    this.rod.rotation.z = 0.95;
    this.tip = this.make(this.root, sphere, basic(0xffe79c), this.origin.toArray(), [0.10, 0.10, 0.10]);
    this.light = new T.PointLight(0xffdb86, 0, 9, 1.5);
    this.light.position.copy(this.origin);
    this.root.add(this.light);
    this.bolt = this.make(this.root, rod, basic(0xff1c4f), [0, 0, 0]);
    this.boltTip = this.make(this.root, sphere, basic(0xffb3bb), [0, 0, 0], [0.095, 0.095, 0.095]);
    this.hit = this.make(this.root, new T.TorusGeometry(1, 0.055, 8, 40), basic(0xff427e, { transparent: true, depthWrite: false }), [0, 0.9, 0]);
    const dome = new T.SphereGeometry(1.19, 28, 14, 0, Math.PI * 2, 0, Math.PI / 2);
    this.shield = this.make(this.root, dome, basic(0x569aff, { transparent: true, opacity: 0.32, depthWrite: false, side: T.DoubleSide }), [0, 0.15, 0]);
    this.make(this.shield, dome, basic(0xa9dfff, { wireframe: true, transparent: true, opacity: 0.44, depthWrite: false }), [0, 0, 0]);
    this.fire = new T.Group();
    this.water = new T.Group();
    this.root.add(this.fire, this.water);
    for (let i = 0; i < 17; i++) {
      const flame = this.make(this.fire, new T.ConeGeometry(1, 2, 9), basic([0xf54c14, 0xffa127, 0xffeb80][i % 3]), [0, 0, 0]);
      flame.rotation.z = Math.sin(i * 2.4) * 0.27;
      this.make(this.water, sphere, basic([0x268cff, 0x72d5ff, 0xd4f9ff][i % 3]), [0, 0, 0]);
    }
    this.featherMap = new T.TextureLoader().load(featherUrl);
    this.featherMap.colorSpace = T.SRGBColorSpace;
    this.root.visible = false;
  }

  make(parent, geometry, material, position, scale = [1, 1, 1]) {
    const mesh = new T.Mesh(geometry, material);
    mesh.position.fromArray(position);
    mesh.scale.fromArray(scale);
    parent.add(mesh);
    return mesh;
  }

  release(root) {
    const geometries = new Set();
    const materials = new Set();
    root.traverse((o) => {
      if (o.geometry && ![sphere, box, rod].includes(o.geometry)) geometries.add(o.geometry);
      if (o.material) materials.add(o.material);
    });
    geometries.forEach((g) => g.dispose());
    materials.forEach((m) => m.dispose());
  }

  select(id) {
    this.id = id;
    this.elapsed = Infinity;
    this.release(this.prop);
    this.prop.clear();
    this.prop.position.set(0, 0.14, 0);
    this.prop.rotation.set(0, 0, 0);
    this.prop.scale.setScalar(1);
    const part = (g, color, position, scale) => this.make(this.prop, g, surface(color), position, scale);
    if (id === 'wingardium-leviosa') {
      this.make(this.prop, new T.PlaneGeometry(2.55, 1.12), basic(0xffffff, { map: this.featherMap, alphaTest: 0.4, side: T.DoubleSide, toneMapped: false }), [0, 0, 0]);
    } else if (id === 'accio') {
      part(box, 0xb7763c, [0, 0.43, 0], [0.97, 0.84, 0.76]);
      for (const x of [-0.35, 0.35]) part(box, 0xf0ce8d, [x, 0.43, 0], [0.12, 0.9, 0.81]);
      part(box, 0x543325, [0, 0.43, 0.388], [0.84, 0.12, 0.035]);
    } else if (id === 'expelliarmus' || id === 'stupefy') {
      part(rod, 0xb56946, [0, 0.62, 0], [0.32, 0.82, 0.32]);
      part(sphere, 0xffc995, [0, 1.16, 0], [0.21, 0.23, 0.2]);
      part(rod, 0xa56b43, [0.29, 0.79, 0], [0.085, 0.55, 0.085]).rotation.z = 1;
      this.disarmed = part(rod, 0xf9ce74, [0.52, 0.87, 0.08], [0.038, 0.6, 0.038]);
    } else if (id === 'incendio' || id === 'aguamenti') {
      part(new T.CylinderGeometry(0.56, 0.37, 0.34, 14), 0x93533e, [0, 0.17, 0], [1, 1, 1]);
      part(new T.TorusGeometry(0.53, 0.055, 8, 28), 0xeac47e, [0, 0.35, 0], [1, 1, 1]).rotation.x = Math.PI / 2;
    } else if (id === 'expecto-patronum') {
      const silver = basic(0xc6edff);
      const hare = (at, scale) => this.make(this.prop, sphere, silver, at, scale);
      hare([0, 0.47, 0], [0.49, 0.36, 0.27]);
      hare([0.42, 0.73, 0], [0.25, 0.24, 0.19]);
      hare([0.25, 1.03, -0.11], [0.092, 0.38, 0.064]).rotation.z = 0.34;
      hare([0.39, 1.06, 0.12], [0.085, 0.40, 0.068]).rotation.z = 0.19;
      hare([-0.43, 0.58, 0], [0.18, 0.17, 0.17]);
      hare([-0.16, 0.23, 0.18], [0.35, 0.16, 0.18]);
      hare([0.39, 0.27, 0.12], [0.24, 0.09, 0.12]);
      this.make(this.prop, sphere, basic(0x26496e), [0.52, 0.79, 0.15], [0.042, 0.042, 0.042]);
    } else {
      part(new T.OctahedronGeometry(0.46), 0xe5c393, [0, 0.57, 0], [1, 1.18, 1]);
    }
  }

  cast() {
    this.elapsed = 0;
    if (this.id === 'lumos') this.lit = true;
    if (this.id === 'nox') this.lit = false;
    if (this.id === 'incendio') this.burning = true;
    if (this.id === 'aguamenti') this.burning = false;
  }

  update(dt, time, player, camera) {
    this.elapsed += dt;
    const t = this.elapsed, id = this.id;
    this.right.setFromMatrixColumn(camera.matrixWorld, 0).setY(0).normalize();
    this.front.crossVectors(this.right, up);
    this.root.position.copy(player).setY(0.06).addScaledVector(this.right, -2.65).addScaledVector(this.front, 0.9);
    this.root.rotation.y = Math.atan2(-this.right.z, this.right.x);
    this.rod.visible = this.lit || ['lumos', 'nox', 'expelliarmus', 'stupefy', 'aguamenti'].includes(id);
    this.tip.visible = this.lit && (id !== 'lumos' || t > 0.09);
    this.light.intensity = this.tip.visible ? 26 : 0;
    this.fire.visible = this.burning && ['incendio', 'aguamenti'].includes(id);
    this.water.visible = id === 'aguamenti' && t < 2.3;
    this.shield.visible = id === 'protego' && t < 2.35;
    if (this.shield.visible) this.shield.scale.setScalar(0.8 + 0.2 * smoothstep(t, 0, 0.24));
    const block = id === 'protego';
    const projectile = block || id === 'expelliarmus' || id === 'stupefy';
    const travel = block ? 0.82 : 0.44;
    const impact = t - travel;
    this.bolt.visible = this.boltTip.visible = projectile && t < travel;
    if (this.bolt.visible) {
      this.target.set(block ? -0.98 : 0, block ? 0.82 : 1.01, 0.08);
      this.boltTip.position.copy(this.origin);
      if (block) this.boltTip.position.set(-3.7, 1.32, 0.1);
      this.boltTip.position.lerp(this.target, t / travel);
      this.direction.copy(this.target).sub(this.boltTip.position).normalize();
      this.bolt.quaternion.setFromUnitVectors(up, this.direction);
      this.bolt.scale.set(0.094, 0.72, 0.094);
      this.bolt.position.copy(this.boltTip.position).addScaledVector(this.direction, -0.30);
    }
    this.hit.visible = projectile && impact >= 0 && impact < 0.72;
    if (this.hit.visible) {
      this.hit.position.set(block ? -0.91 : 0, block ? 0.86 : 1.03, 0.45);
      this.hit.material.color.setHex(block ? 0xadeaff : 0xff3267);
      this.hit.material.opacity = 1 - impact / 0.72;
      this.hit.scale.setScalar(0.15 + impact * 1.85);
    }
    if (id === 'wingardium-leviosa') {
      const lift = smoothstep(t, 0, 1.05) * (1 - smoothstep(t, 3.45, 4.55));
      this.prop.position.set(lift * 0.28 * Math.sin(t < 4.55 ? t * 2 : 0), 0.42 + lift * (1.73 + 0.11 * Math.sin(time * 4)), 0.2);
      this.prop.rotation.set(-0.26 + lift * 0.27 * Math.sin(time * 1.7), lift * 0.52 * Math.sin(time * 1.4), 0.27 + lift * 0.24 * Math.sin(time * 2.1));
    } else if (id === 'accio') {
      const pull = Number.isFinite(t) ? smoothstep(t, 0.13, 1.04) : 0;
      this.prop.position.set(2.7 * pull, 0.14 + Math.sin(Math.PI * pull) * 0.82, -0.15 * pull);
      this.prop.rotation.y = pull * 0.65;
    } else if (id === 'expelliarmus') {
      const p = Number.isFinite(t) ? Math.min(1, Math.max(0, impact / 1.12)) : 0;
      this.disarmed.position.set(0.52 - 2.05 * p, 0.87 - 0.92 * p + Math.sin(Math.PI * p) * 1.27, 0.08 + p * 0.82);
      this.disarmed.rotation.z = 0.92 + p * 11.5;
    } else if (id === 'stupefy') {
      const fall = Number.isFinite(t) ? smoothstep(impact, 0.02, 0.6) : 0;
      this.prop.rotation.z = 1.51 * fall;
      this.prop.position.y = 0.14 + 0.16 * fall;
    } else if (id === 'expecto-patronum') {
      this.prop.visible = t < 3.6;
      const glide = smoothstep(t, 0, 3.6);
      this.prop.position.set(1.65 - 3.35 * glide, 0.53 + 0.38 * Math.sin(Math.min(t, 3.6) * 5.4) ** 2, 0.04);
      this.prop.scale.setScalar(1.34 * smoothstep(t, 0, 0.34) * (1 - smoothstep(t, 2.96, 3.6)));
    }
    if (id !== 'expecto-patronum') this.prop.visible = true;
    if (this.fire.visible) this.fire.children.forEach((m, i) => {
      const h = (i * 0.618 + time * 1.26) % 1;
      const a = i * 2.39996;
      m.position.set(Math.cos(a) * (0.40 - h * 0.27), 0.49 + h * 1.32, Math.sin(a) * (0.38 - h * 0.27));
      m.scale.set(0.22 * (1 - h), 0.21 + 0.31 * (1 - h), 0.23 * (1 - h));
    });
    if (this.water.visible) this.water.children.forEach((m, i) => {
      const f = (i / 17 + t * 2.3) % 1;
      m.position.set(lerp(this.origin.x, 0, f), lerp(this.origin.y, 0.48, f) + Math.sin(Math.PI * f) * 0.73, (f * f) * 0.12 * Math.sin(i * 2.4));
      m.scale.set(0.17, 0.065 + f * 0.058, 0.075 + f * 0.045);
    });
  }

  dispose() {
    this.featherMap.dispose();
    this.release(this.root);
    this.root.removeFromParent();
  }
}
