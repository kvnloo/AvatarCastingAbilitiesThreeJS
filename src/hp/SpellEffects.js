import * as T from 'three';
import featherUrl from './feather.svg?url';

const ZERO = new T.Vector3();
const CENTER = new T.Vector3(0, 1.14, 0);
const castColors = [0xffdc88, 0xe4d4aa, 0xc7a9ff, 0xffc278, 0xff454f, 0xff4c61, 0xa6b4ff, 0xff792b, 0x56dfff, 0xc8efff];
const material = (color) => new T.MeshStandardMaterial({ color, roughness: 0.65 });

export class SpellEffects {
  root = new T.Group();
  prop = new T.Group();
  flare = new T.PointLight(0xffd48e, 0, 9);
  position = new T.Vector3();
  endpoint = new T.Vector3();
  origin = new T.Vector3();
  elapsed = Infinity;
  lit = false;
  burning = false;

  constructor(scene) {
    scene.add(this.root);
    this.root.add(this.prop, this.flare);
    this.base = this.mesh(new T.CylinderGeometry(0.95, 1.12, 0.27, 8), 0x2a2449, this.root);
    this.rune = this.mesh(new T.TorusGeometry(0.94, 0.022, 6, 40), 0xd4a75f, this.root);
    this.rune.rotation.x = Math.PI / 2;
    this.rune.position.y = 0.15;
    this.rune.material.emissive.setHex(0x74521f);
    this.ring = new T.Mesh(new T.TorusGeometry(1, 0.025, 6, 56), new T.MeshBasicMaterial({ transparent: true, depthWrite: false }));
    this.dome = new T.Mesh(new T.SphereGeometry(0.92, 24, 12, 0, Math.PI * 2, 0, Math.PI / 2), new T.MeshBasicMaterial({ color: 0x99bbff, wireframe: true, transparent: true, depthWrite: false }));
    this.dome.position.y = 0.2;
    this.root.add(this.ring, this.dome);
    this.orb = this.mesh(new T.IcosahedronGeometry(0.18, 2), 0xfff4bf, this.root);
    this.orb.material.emissive.setHex(0xeac474);
    this.geometry = new T.BufferGeometry();
    this.geometry.setAttribute('position', new T.BufferAttribute(new Float32Array(144 * 3), 3));
    this.dust = new T.Points(this.geometry, new T.PointsMaterial({ size: 0.09, transparent: true, depthWrite: false, blending: T.AdditiveBlending }));
    this.dust.frustumCulled = false;
    this.root.add(this.dust);
    this.root.visible = false;
  }

  mesh(geometry, color, parent) {
    const mesh = new T.Mesh(geometry, material(color)); parent.add(mesh); return mesh;
  }

  select(id) {
    this.id = id;
    this.elapsed = Infinity;
    this.prop.position.set(0, 0.38, 0);
    this.prop.rotation.set(0, 0, 0);
    for (const mesh of [...this.prop.children]) {
      this.prop.remove(mesh); mesh.geometry.dispose(); mesh.material.dispose();
    }
    this.disarmed = null;
    if (id === 'wingardium-leviosa') {
      this.featherMap ??= new T.TextureLoader().load(featherUrl);
      this.featherMap.colorSpace = T.SRGBColorSpace;
      this.prop.add(new T.Mesh(new T.PlaneGeometry(1.83, 0.76), new T.MeshBasicMaterial({
        map: this.featherMap, alphaTest: 0.4, side: T.DoubleSide, toneMapped: false,
      })));
    } else if (id === 'accio') {
      const box = this.mesh(new T.BoxGeometry(0.66, 0.57, 0.56), 0xb67b4a, this.prop);
      const slat = this.mesh(new T.BoxGeometry(0.72, 0.10, 0.60), 0xdbc98c, this.prop);
      slat.position.y = 0.19; box.rotation.y = 0.06;
    } else if (id === 'expelliarmus' || id === 'stupefy') {
      this.mesh(new T.CylinderGeometry(0.26, 0.35, 0.64, 6), 0x843e4d, this.prop);
      this.mesh(new T.IcosahedronGeometry(0.19, 1), 0xe9c8ae, this.prop).position.y = 0.49;
      this.disarmed = this.mesh(new T.CylinderGeometry(0.025, 0.04, 0.55, 7), 0xffac68, this.prop);
    } else if (id === 'incendio' || id === 'aguamenti') {
      this.mesh(new T.CylinderGeometry(0.42, 0.23, 0.30, 12), 0x995935, this.prop);
      this.mesh(new T.TorusGeometry(0.41, 0.045, 6, 24), 0xe9b876, this.prop).rotation.x = Math.PI / 2;
    } else {
      this.mesh(new T.OctahedronGeometry(0.4), 0x6964a5, this.prop).material.emissive.setHex(0x281b52);
    }
  }

  cast(index, tip, camera) {
    this.elapsed = 0;
    const { id } = this;
    if (id === 'lumos') this.lit = true;
    if (id === 'nox') this.lit = false;
    if (id === 'aguamenti') this.burning = false;
    if (id === 'incendio') this.burning = true;
    this.origin.set(2 * tip[0] - 1, 1 - 2 * tip[1], 0.55).unproject(camera);
    const ray = this.origin.sub(camera.position).normalize();
    this.origin.copy(camera.position).addScaledVector(ray, camera.position.distanceTo(this.root.position) - 0.9).sub(this.root.position);
    this.dust.material.color.setHex(castColors[index]);
    this.ring.material.color.setHex(castColors[index]);
  }

  update(dt, time, player) {
    this.root.position.set(player.x - 0.82, 0.04, player.z + 1.50);
    this.elapsed += dt;
    const e = Math.max(0, this.elapsed - 0.20), id = this.id;
    const charging = this.elapsed < 0.20;
    const active = e < 2.0;
    const flame = this.burning && (id === 'incendio' || id === 'aguamenti');
    if (id === 'wingardium-leviosa') {
      const t = Math.min(e, 4.2);
      const lift = Math.sin(Math.PI * t / 4.2) ** 2;
      this.prop.position.set(0.24 * lift * Math.sin(t * 2.1), 0.55 + lift * (1.50 + 0.12 * Math.sin(t * 5.4)), 0);
      this.prop.rotation.set(-0.20 + lift * 0.23 * Math.sin(t * 1.8), 0.17 + lift * 0.54 * Math.sin(t * 1.55), -0.15 + lift * 0.30 * Math.sin(t * 2.4));
    }
    if (id === 'accio') this.prop.position.z = active ? Math.sin(Math.PI * Math.min(1, e / 2) ** 0.58) * 2.3 : 0;
    if (id === 'expelliarmus' && this.disarmed) {
      const p = Math.min(1, e / 0.9);
      this.disarmed.position.set(0.34 + p * 1.7, 0.28 + Math.sin(p * Math.PI) * 0.95 - p * 0.65, p * 0.5);
      this.disarmed.rotation.z = -1 + p * 13;
      if (!Number.isFinite(e)) this.disarmed.position.set(0.34, 0.28, 0);
    }
    if (id === 'stupefy') {
      this.prop.rotation.z = active ? -0.48 * Math.sin(Math.PI * e / 2) : 0;
      this.prop.rotation.y = active ? 0 : time * 0.7;
    }
    this.dome.visible = id === 'protego' && active && !charging;
    this.dome.material.opacity = active ? Math.min(0.58, (2 - e) * 0.7) : 0;
    this.ring.visible = active && !charging && ['stupefy', 'protego', 'nox', 'aguamenti'].includes(id);
    if (this.ring.visible) {
      this.ring.position.set(0, id === 'protego' ? 0.68 : 0.22, 0);
      this.ring.rotation.set(id === 'protego' ? 0 : Math.PI / 2, 0, 0);
      this.ring.scale.setScalar(id === 'nox' ? Math.max(0.05, 0.88 - e * 2) : 0.15 + e * 1.05);
      this.ring.material.opacity = Math.max(0, 1 - e * (id === 'nox' ? 2 : 0.65));
    }
    this.orb.visible = charging || this.lit || (active && ['protego', 'stupefy'].includes(id));
    if (this.orb.visible) {
      this.orb.position.copy(charging || this.lit ? this.origin : this.endpoint.set(0, 1.07, 3.4 - Math.min(e, 0.7) * 4.3));
      this.orb.scale.setScalar(charging ? 0.30 + 3 * this.elapsed : this.lit ? 0.85 : Math.max(0.15, 1 - e * 0.48));
    }
    this.flare.position.copy(this.lit ? this.origin : CENTER);
    this.flare.intensity = this.lit ? 9 : charging ? 7 : active ? 4 * (2 - e) : flame ? 4 : 0;
    this.dust.visible = (active && !charging) || flame;
    if (!this.dust.visible) return;
    const points = this.geometry.attributes.position;
    const pulse = Math.min(e / 2, 1);
    const start = this.origin;
    this.dust.material.opacity = flame ? 0.8 : (1 - pulse) * 0.92;
    this.dust.material.size = id === 'stupefy' ? 0.16 : id === 'expelliarmus' ? 0.044 : 0.09;
    for (let i = 0; i < points.count; i++) {
      const q = i / points.count, a = i * 2.39996, s = Math.sin(a), c = Math.cos(a);
      let x, y, z;
      if (flame && (id === 'incendio' && (!active || i >= 64) || id === 'aguamenti')) {
        const h = (q + time * (0.6 + q * 0.3)) % 1;
        x = s * (0.28 - h * 0.22); y = 0.55 + h * 0.98; z = c * (0.29 - h * 0.24);
      } else if (id === 'expecto-patronum') {
        // A silver hare silhouette assembled from the mist, then carried forward.
        const part = i % 4;
        x = q * 1.1 - 0.52; y = 0.85 + s * 0.28; z = 0.24 * c - pulse * 1.1;
        if (part === 0) { x = 0.44 + s * 0.17; y = 1.14 + c * 0.16; }
        if (part === 1 || part === 2) { x = 0.39 + (part === 1 ? -0.08 : 0.06) + q * 0.085; y = 1.22 + q * 0.45; }
      } else if (id === 'aguamenti' || id === 'expelliarmus' || id === 'incendio') {
        const u = (q + e * (id === 'expelliarmus' ? 3 : 0.9)) % 1;
        x = start.x * (1 - u) + s * 0.095; z = start.z * (1 - u) + c * 0.15;
        y = start.y * (1 - u) + u * 0.45 + Math.sin(u * Math.PI) * (id === 'aguamenti' ? 0.82 : id === 'incendio' ? 0.31 : 0.14);
      } else if (id === 'wingardium-leviosa' || id === 'accio') {
        x = start.x * (1 - q) + 0.035 * s; y = T.MathUtils.lerp(start.y, this.prop.position.y, q) + 0.11 * Math.sin(q * 15 - e * 7); z = T.MathUtils.lerp(start.z, this.prop.position.z, q);
      } else {
        const r = (id === 'nox' ? Math.max(0, 0.7 - e * 1.7) : 0.10 + e * (id === 'stupefy' ? 1.4 : 0.62)) * q;
        const center = ['lumos', 'nox'].includes(id) ? start : ZERO;
        x = center.x + r * c; y = center.y + (center === ZERO ? 0.58 : 0) + r * Math.sin(a * 0.7) * 0.57; z = center.z + r * s;
      }
      points.setXYZ(i, x, y, z);
    }
    points.needsUpdate = true;
  }

  dispose() {
    this.featherMap?.dispose();
    this.root.traverse((o) => { o.geometry?.dispose(); o.material?.dispose(); });
    this.root.removeFromParent();
  }
}
