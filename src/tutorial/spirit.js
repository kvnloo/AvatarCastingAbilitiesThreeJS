import { AdditiveBlending, AnimationMixer, BackSide, CircleGeometry, Color, Group, LoopRepeat, Mesh, MeshBasicMaterial, NormalBlending, ShaderMaterial, SkinnedMesh, Vector3 } from 'three';
import { clone } from 'three/addons/utils/SkeletonUtils.js';
import { LAYER } from '../core/Layers.js';
import { TrackedPose } from '../animation/TrackedPose.js';
import { toAvatarSpace } from '../pose/PoseSource.js';
import { MATCHED } from './lesson.js';

/** Beside his Aang in the rig's frame (+x = screen right when he faces the camera), a little toward the camera. */
const OFFSET = new Vector3(1.25, 0, 0.35);
/** The authored form is noise-free: barely filter it, so the spirit lands on each key pose. */
const SMOOTHING = 0.05;
const FADE = 0.35; // seconds
const UP = new Vector3(0, 1, 0);

/**
 * Which spirit bones show which scored joint. Keys are avatar-space landmarks (TrackedPose: 11/13/15 are the
 * avatar's right arm); a bone shows the worst of its joints. Unlisted bones (fingers, toes) take their parent's.
 */
const BONE_JOINTS = {
  RightArm: [11, 13], RightForeArm: [13, 15], RightHand: [15], LeftArm: [12, 14], LeftForeArm: [14, 16], LeftHand: [16],
  RightUpLeg: [25], RightLeg: [25, 27], RightFoot: [27], LeftUpLeg: [26], LeftLeg: [26, 28], LeftFoot: [28]
};
const shortName = (bone) => bone.name.split(':').pop().replace(/^mixamorig/i, '');
/** matchScore keys are player-space landmarks; the spirit is in avatar space, which swaps left and right. */
const toAvatar = (i) => (i % 2 ? i + 1 : i - 1);

/**
 * Per-bone glow from per-joint match (lesson.matchScore joints, player space): +1 matched (brighter),
 * below MATCHED down to −1 (warm pulse), 0 unscored. Returns values in `bones` order.
 */
export function limbGlow(bones, joints) {
  const score = {};
  for (const [key, value] of Object.entries(joints ?? {})) score[toAvatar(Number(key))] = value;
  const own = (bone) => {
    const ids = BONE_JOINTS[shortName(bone)]?.filter((i) => score[i] !== undefined);
    if (!ids) return undefined;
    if (!ids.length) return 0;
    const worst = Math.min(...ids.map((i) => score[i]));
    return Math.max(-1, Math.min(1, (worst - MATCHED) / (1 - MATCHED)));
  };
  return bones.map((bone) => {
    for (let b = bone; b?.isBone; b = b.parent) {
      const v = own(b);
      if (v !== undefined) return v;
    }
    return 0;
  });
}

/** A ghost pose (tutorial space = player space) as the pose sample TrackedPose drives the player's Aang with. */
export function spiritSample(points, at) {
  const player = {
    world: points.map(([x, y, z]) => ({ x, y, z, visibility: 1 })),
    image: points.map(() => ({ x: 0.5, y: 0.5, z: 0, visibility: 1 }))
  };
  return { at, smoothing: SMOOTHING, follow: 1, ...toAvatarSpace(player) };
}

const vertexShader = /* glsl */ `
#include <common>
#include <skinning_pars_vertex>
uniform float uLimb[BONES];
varying vec3 vNormal;
varying vec3 vView;
varying vec2 vUv;
varying float vLimb;
varying float vY;
void main() {
  vUv = uv;
  #include <skinbase_vertex>
  #include <beginnormal_vertex>
  #include <skinnormal_vertex>
  #include <defaultnormal_vertex>
  #include <begin_vertex>
  #include <skinning_vertex>
  #include <project_vertex>
  vNormal = normalize(transformedNormal);
  vView = -mvPosition.xyz;
  vLimb = dot(skinWeight, vec4(uLimb[int(skinIndex.x)], uLimb[int(skinIndex.y)], uLimb[int(skinIndex.z)], uLimb[int(skinIndex.w)]));
  vY = (modelMatrix * vec4(transformed, 1.0)).y;
}`;

const fragmentShader = /* glsl */ `
uniform vec3 uCore;
uniform vec3 uRim;
uniform vec3 uWarn;
uniform float uOpacity;
uniform float uTime;
uniform sampler2D uMap;
varying vec3 vNormal;
varying vec3 vView;
varying vec2 vUv;
varying float vLimb;
varying float vY;
void main() {
  float facing = abs(dot(normalize(vNormal), normalize(vView)));
  float fresnel = pow(1.0 - facing, 2.0);
  float good = clamp(vLimb, 0.0, 1.0);
  float bad = clamp(-vLimb, 0.0, 1.0);
  // His own atlas, as light: the arrow, face and robe folds still read through the glow.
  float detail = dot(texture2D(uMap, vUv).rgb, vec3(0.299, 0.587, 0.114));
  float flow = 0.5 + 0.5 * sin(vY * 14.0 - uTime * 2.0);
  vec3 glow = uCore * (0.25 + 0.45 * detail + 0.12 * flow) + uRim * fresnel * 2.2;
  glow *= 1.0 + 0.45 * good;
  float pulse = 0.5 + 0.5 * sin(uTime * 6.0);
  glow = mix(glow, uWarn * (0.55 + 0.6 * pulse), bad * 0.9);
  // Premultiplied: the glow is added and cover dims the arena behind, so the blue holds against the warm fire light.
  float cover = clamp(0.3 + 0.55 * fresnel + 0.3 * bad, 0.0, 0.9);
  gl_FragColor = vec4(glow * uOpacity, cover * uOpacity);
}`;

// Halo: a back-face shell pushed out along the view-space normal, added on top, so the spirit
// carries a soft blue light around its silhouette instead of reading as a flat cut-out.
const haloVertexShader = /* glsl */ `
#include <common>
#include <skinning_pars_vertex>
uniform float uInflate;
varying float vRim;
void main() {
  #include <skinbase_vertex>
  #include <beginnormal_vertex>
  #include <skinnormal_vertex>
  #include <defaultnormal_vertex>
  #include <begin_vertex>
  #include <skinning_vertex>
  #include <project_vertex>
  vec3 n = normalize(transformedNormal);
  mvPosition.xyz += n * uInflate;
  gl_Position = projectionMatrix * mvPosition;
  vRim = 1.0 - abs(dot(n, normalize(-mvPosition.xyz)));
}`;

const haloFragmentShader = /* glsl */ `
uniform vec3 uRim;
uniform float uOpacity;
uniform float uTime;
varying float vRim;
void main() {
  float shimmer = 0.85 + 0.15 * sin(uTime * 3.1);
  float a = pow(vRim, 1.6) * 0.55 * uOpacity * shimmer;
  gl_FragColor = vec4(uRim * a, a);
}`;

const auraShader = {
  vertexShader: /* glsl */ `varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
  fragmentShader: /* glsl */ `
uniform vec3 uCore; uniform vec3 uRim; uniform float uOpacity; uniform float uTime; varying vec2 vUv;
void main() {
  float r = length(vUv - 0.5) * 2.0;
  float ring = smoothstep(0.78, 0.9, r) * (1.0 - smoothstep(0.9, 1.0, r));
  float pool = pow(1.0 - smoothstep(0.0, 0.95, r), 1.5) * 0.45;
  float breathe = 0.85 + 0.15 * sin(uTime * 1.6);
  float a = uOpacity * (ring * 0.35 + pool) * breathe;
  gl_FragColor = vec4(mix(uCore, uRim, ring) * a, a * 0.45);
}`
};

/**
 * The spirit Aang: a clone of the player's Aang (same mesh, rig, idle clip and TrackedPose path) glowing
 * blue beside him, doing the current tutorial form so he can follow it like a mirror. It casts and receives
 * no shadow and stays out of the depth prepass and contact shadows (VFX layer only).
 */
export class SpiritAang {
  constructor(character) {
    this.character = character;
    this.root = new Group();
    this.root.name = 'SpiritAang';
    this.opacity = 0;
    this.time = 0;
    this.model = clone(character.model);
    this.model.traverse((node) => { if (node.isMesh) node.castShadow = node.receiveShadow = false; });
    this.root.add(this.model);

    // The clone may have been taken mid-animation; TrackedPose reads the player's bind snapshot by bone name.
    const { bones, rest, axes } = character.sitting;
    const mine = new Map();
    this.model.traverse((node) => { if (node.isBone) mine.set(node.name, node); });
    this.pose = new TrackedPose({
      bones: new Map([...bones].map(([short, bone]) => [short, mine.get(bone.name)])),
      rest: new Map([...rest].map(([bone, value]) => [mine.get(bone.name), value])),
      axes
    }, this.root);
    this.mixer = new AnimationMixer(this.model);
    for (const clip of character.model.animations.slice(0, 1)) this.mixer.clipAction(clip).setLoop(LoopRepeat, Infinity).play();

    this.uniforms = {
      uCore: { value: new Color(0x2f7bff) }, uRim: { value: new Color(0x9af0ff) }, uWarn: { value: new Color(0xff9440) },
      uOpacity: { value: 0 }, uTime: { value: 0 }, uMap: { value: character.albedo }
    };
    this.skins = [];
    for (const mesh of this.meshes) {
      const limbs = new Float32Array(mesh.skeleton.bones.length);
      const material = new ShaderMaterial({
        name: 'SpiritAang', vertexShader, fragmentShader, defines: { BONES: limbs.length },
        uniforms: { ...this.uniforms, uLimb: { value: limbs } },
        transparent: true, depthWrite: false, blending: NormalBlending, premultipliedAlpha: true
      });
      // Depth-only twin drawn first, so only the spirit's front surface glows (no inside-out overlap).
      const depth = new SkinnedMesh(mesh.geometry, new MeshBasicMaterial({ colorWrite: false, transparent: true }));
      depth.bind(mesh.skeleton, mesh.bindMatrix);
      mesh.add(depth);
      mesh.material = material;
      for (const [node, order] of [[depth, 20], [mesh, 21]]) {
        node.renderOrder = order;
        node.castShadow = node.receiveShadow = false;
        node.frustumCulled = false;
        node.layers.set(LAYER.VFX);
      }
      const halo = new SkinnedMesh(mesh.geometry, new ShaderMaterial({
        name: 'SpiritAangHalo', vertexShader: haloVertexShader, fragmentShader: haloFragmentShader,
        uniforms: { ...this.uniforms, uInflate: { value: 0.035 } },
        side: BackSide, transparent: true, depthWrite: false, blending: AdditiveBlending
      }));
      halo.bind(mesh.skeleton, mesh.bindMatrix);
      halo.renderOrder = 22;
      halo.castShadow = halo.receiveShadow = false;
      halo.frustumCulled = false;
      halo.layers.set(LAYER.VFX);
      mesh.add(halo);
      this.skins.push({ mesh, depth, halo, limbs, glow: new Float32Array(limbs.length) });
    }

    this.aura = new Mesh(new CircleGeometry(0.64, 48), new ShaderMaterial({
      ...auraShader, uniforms: this.uniforms, transparent: true, depthWrite: false, blending: NormalBlending, premultipliedAlpha: true
    }));
    this.aura.rotation.x = -Math.PI / 2;
    this.aura.position.y = 0.015;
    this.aura.layers.set(LAYER.VFX);
    this.root.add(this.aura);
    this.root.visible = false;
  }

  /** The spirit's skinned meshes (shared geometry with the player's Aang; never the depth twins). */
  get meshes() {
    const out = [];
    this.model.traverse((node) => { if (node.isSkinnedMesh && node.material?.colorWrite !== false && node.material?.name !== 'SpiritAangHalo') out.push(node); });
    return out;
  }

  /**
   * @param {number} dt wall seconds
   * @param {{ points: number[][], joints: Record<number, number> | null } | null} guide Tutorial.guide(): the
   *   ghost pose to perform and how well he matches it per joint; null hides the spirit.
   */
  update(dt, guide, now = performance.now()) {
    this.time += dt;
    this.opacity += ((guide ? 1 : 0) - this.opacity) * Math.min(1, dt / FADE * 3);
    this.root.visible = this.opacity > 0.01;
    if (!this.root.visible) return;
    const player = this.character.root;
    this.root.position.copy(OFFSET).applyAxisAngle(UP, player.rotation.y).add(player.position);
    this.root.position.y = 0;
    this.root.rotation.y = player.rotation.y;

    this.pose.restore();
    this.mixer.update(dt);
    this.pose.apply(guide ? spiritSample(guide.points, now) : null, dt);

    this.uniforms.uOpacity.value = this.opacity;
    this.uniforms.uTime.value = this.time;
    const ease = Math.min(1, dt * 6);
    for (const { mesh, limbs, glow } of this.skins) {
      const target = limbGlow(mesh.skeleton.bones, guide?.joints);
      for (let i = 0; i < limbs.length; i++) limbs[i] = glow[i] += (target[i] - glow[i]) * ease;
    }
  }

  dispose() {
    this.root.removeFromParent();
    this.mixer.stopAllAction();
    for (const { mesh, depth, halo } of this.skins) { mesh.material.dispose(); depth.material.dispose(); halo?.material.dispose(); }
    this.aura.geometry.dispose();
    this.aura.material.dispose();
  }

  /** Dev hot swap (src/dev/hotSwap.js): the rebuilt spirit takes the old one's place in the scene. */
  hotRestore(prev) {
    prev.root.parent?.add(this.root);
    prev.dispose();
  }
}

